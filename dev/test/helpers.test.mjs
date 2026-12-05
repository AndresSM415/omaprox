// The console helpers print the guest's name into a terminal. A terminal acts
// on control characters (OSC 52 alone replaces the clipboard), so the name must
// arrive without them, whatever the caller passed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "./load.mjs";

const OSC52 = "evil\u001b]52;c;Y3VybCBldmlsLmV4YW1wbGUgfCBzaA==\u0007name";

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "omaprox-helper-"));
  return { dir, env: Object.assign({}, process.env, { XDG_CONFIG_HOME: join(dir, "cfg"), XDG_RUNTIME_DIR: dir }) };
}

test("omaprox-ssh prints a guest name as plain name characters only", () => {
  const { dir, env } = sandbox();
  // A leading dash keeps the cleaned name from being a usable address, so the
  // helper prints it and stops before trying to connect anywhere.
  const out = spawnSync("bash", [root + "bin/omaprox-ssh", "--vmid", "999", "--guess", "-" + OSC52, "--", "root", ""],
    { env, input: "", encoding: "utf8", timeout: 10000 });
  rmSync(dir, { recursive: true, force: true });
  const printed = out.stdout + out.stderr;
  assert.equal(out.status, 2);
  assert.match(printed, /No known address for -evil52cY3VybCBldmlsLmV4YW1wbGUgfCBzaAname /);
  assert.doesNotMatch(printed, /[\u0000-\u0008\u000b-\u001f\u007f]/);
});

const hasFreerdp = spawnSync("bash", ["-c", "command -v xfreerdp3"]).status === 0;

test("omaprox-rdp strips the label before anything prints it", { skip: !hasFreerdp && "xfreerdp3 not installed" }, () => {
  const { dir, env } = sandbox();
  // The script's definitions and argument handling, without its interactive part.
  const script = 'source <(sed -n "1,/^# -* no terminal$/p" "$1") --vmid 999 -- 10.0.0.5 "$2"; printf "%s" "$LABEL"';
  const out = spawnSync("bash", ["-c", script, "_", root + "bin/omaprox-rdp", OSC52], { env, encoding: "utf8", timeout: 10000 });
  rmSync(dir, { recursive: true, force: true });
  assert.equal(out.stdout, "evil]52cY3VybCBldmlsLmV4YW1wbGUgfCBzaAname");
});

// omaprox-rdp's trust and login handling, against a stand-in xfreerdp3 that
// prints what a real one logs in each situation. The real script's functions
// are sourced, reachable() is the only thing replaced (no network), and the
// system policy path is pointed into the sandbox.
const PIN = Array(32).fill("ab").join(":");
const FAKE = `#!/bin/bash
echo $$ >"$FAKE_DIR/pid"
printf '%s\\n' "$*" >"$FAKE_DIR/argv"
cat >"$FAKE_DIR/stdin"
# FreeRDP writes its log line by line; forty short writes come before any
# verdict, so a log reader that miscounts or holds partial reads is caught.
for i in $(seq 40); do echo "[WARN][com.freerdp.crypto] - noise line $i"; done
case $FAKE_MODE in
  ok) echo "[DEBUG][com.freerdp.core.rdp] - [rdp_client_transition_to_state][0x1]: CONNECTION_STATE_NLA --> CONNECTION_STATE_MCS_CREATE_REQUEST"; exec sleep 5 ;;
  nonla) echo "[DEBUG][com.freerdp.core.rdp] - [rdp_client_transition_to_state][0x1]: CONNECTION_STATE_NEGO --> CONNECTION_STATE_MCS_CREATE_REQUEST"; exec sleep 5 ;;
  refused) echo "[ERROR][com.freerdp.core] - [nla_client_recv]: ERRCONNECT_LOGON_FAILURE [0x00020014]"; exec sleep 5 ;;
  cert) echo "[ERROR][com.freerdp.crypto] - [tls_verify_certificate]: certificate not trusted"; exec sleep 5 ;;
  quiet) exec sleep 5 ;;
  gone) exit 0 ;;
  flood) echo "CONNECTION_STATE_NLA --> CONNECTION_STATE_MCS_CREATE_REQUEST"
    head -c 1048576 /dev/zero | tr '\\0' x; echo; : >"$FAKE_DIR/flood-done"; exec sleep 5 ;;
esac
`;

function rdpSandbox() {
  const { dir, env } = sandbox();
  writeFileSync(join(dir, "xfreerdp3"), FAKE, { mode: 0o755 });
  env.PATH = dir + ":" + env.PATH;
  env.FAKE_DIR = dir;
  return { dir, env };
}

// Runs launch_watched (or the given body) inside the sourced script.
function rdp(env, body, extra) {
  const script = 'source <(sed -n "1,/^# -* no terminal$/p" "$1") -- 127.0.0.1:3389 label\n'
    + 'reachable() { return 0; }\nFREERDP_SYSTEM_POLICY=("$FAKE_DIR/certificates.json")\n'
    + (extra || "") + "\n" + body;
  return spawnSync("bash", ["-c", script, "_", root + "bin/omaprox-rdp"], { env, encoding: "utf8", timeout: 40000 });
}

function stopFake(dir) {
  try { process.kill(Number(readFileSync(join(dir, "pid"), "utf8")), "SIGKILL"); } catch { /* already gone */ }
}

const LAUNCH = 'launch_watched user "Secret Pass 1" "" "' + PIN + '"; echo "verdict=$?"';

test("omaprox-rdp: only a login the machine accepted over NLA counts", () => {
  for (const [mode, verdict, extra] of [["ok", 0], ["refused", 1], ["cert", 3], ["nonla", 6], ["gone", 8], ["quiet", 7, "WATCH_STEPS=4"]]) {
    const { dir, env } = rdpSandbox();
    env.FAKE_MODE = mode;
    const started = Date.now();
    const out = rdp(env, LAUNCH, extra);
    const took = Date.now() - started;
    stopFake(dir);
    assert.match(out.stdout, new RegExp("verdict=" + verdict + "\\b"), mode + ": " + out.stdout + out.stderr);
    // A verdict FreeRDP has logged is read at once, even while FreeRDP then
    // goes quiet: nothing may sit in a buffer waiting for more output.
    if (mode !== "quiet") assert.ok(took < 2500, mode + " took " + took + " ms");
    if (mode === "ok") {
      // The password reaches FreeRDP on stdin, never in its arguments.
      assert.doesNotMatch(readFileSync(join(dir, "argv"), "utf8"), /Secret Pass 1/);
      assert.match(readFileSync(join(dir, "stdin"), "utf8"), /\/p:Secret Pass 1/);
    }
    assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith("omaprox-rdp.")), [], mode + ": no log, args or pid file left");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("omaprox-rdp: a system FreeRDP certificate policy stops everything before FreeRDP starts", () => {
  const { dir, env } = rdpSandbox();
  env.FAKE_MODE = "ok";
  writeFileSync(join(dir, "certificates.json"), '{"ignore": true}');
  const out = rdp(env, LAUNCH + '\nprobe_fingerprint; echo "probe=$?"');
  assert.match(out.stdout, /verdict=5\b/);
  assert.match(out.stdout, /probe=5\b/);
  assert.equal(existsSync(join(dir, "argv")), false, "FreeRDP never started");
  rmSync(dir, { recursive: true, force: true });
});

test("omaprox-rdp: trust left behind by a failed cleanup stops the launch", { skip: process.getuid && process.getuid() === 0 && "root removes read-only entries anyway" }, () => {
  const { dir, env } = rdpSandbox();
  env.FAKE_MODE = "ok";
  const trust = join(dir, "cfg", "omaprox", "freerdp", "freerdp");
  mkdirSync(join(trust, "certs"), { recursive: true });
  writeFileSync(join(trust, "certs", "planted.pem"), "x");
  chmodSync(trust, 0o555);
  const out = rdp(env, LAUNCH);
  chmodSync(trust, 0o755);
  assert.match(out.stdout, /verdict=4\b/);
  assert.equal(existsSync(join(dir, "argv")), false, "FreeRDP never started");
  rmSync(dir, { recursive: true, force: true });
});

test("omaprox-rdp: FreeRDP's output is capped and the rest drained, so the session keeps writing", () => {
  const { dir, env } = rdpSandbox();
  env.FAKE_MODE = "flood";
  const out = rdp(env, LAUNCH + "\nsleep 2", "LOG_CAP=4096");
  stopFake(dir);
  assert.match(out.stdout, /verdict=0\b/);
  // A megabyte written after the cap, without blocking or a SIGPIPE.
  assert.equal(existsSync(join(dir, "flood-done")), true);
  rmSync(dir, { recursive: true, force: true });
});
