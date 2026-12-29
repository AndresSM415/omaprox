// The console helpers print the guest's name into a terminal. A terminal acts
// on control characters (OSC 52 alone replaces the clipboard), so the name must
// arrive without them, whatever the caller passed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "./load.mjs";
import { validAddress } from "../../core/address.mjs";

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
  locked) echo "[ERROR][com.freerdp.core] - [nla_client_recv]: ERRCONNECT_ACCOUNT_LOCKED_OUT [0x00020018]"; exec sleep 5 ;;
  expired) echo "[ERROR][com.freerdp.core] - [nla_client_recv]: ERRCONNECT_PASSWORD_EXPIRED [0x0002000E]"; exec sleep 5 ;;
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
  for (const [mode, verdict, extra] of [["ok", 0], ["refused", 1], ["locked", 9], ["expired", 9], ["cert", 3], ["nonla", 6], ["gone", 8], ["quiet", 7, "WATCH_STEPS=4"]]) {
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

// omaprox-wake with stand-ins for the network tools: `ip` answers as told, and
// `perl` writes down what it was asked to send instead of sending it.
function wake(args, { route = "10.0.0.9 dev eth0 src 10.0.0.2 uid 1000", addr = "2: eth0    inet 10.0.0.2/24 brd 10.0.0.255 scope global eth0" } = {}) {
  const { dir, env } = sandbox();
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/ip"), `#!/bin/bash\ncase "$*" in *"route get"*) echo '${route}' ;; *"addr show"*) echo '${addr}' ;; esac\n`);
  writeFileSync(join(dir, "bin/perl"), `#!/bin/bash\nprintf '%s ' "\${@: -2}" >${dir}/sent\n`);
  writeFileSync(join(dir, "bin/getent"), "#!/bin/bash\n[[ $2 == pve.lan ]] && echo '10.0.0.9 STREAM pve.lan'\n");
  for (const f of ["ip", "perl", "getent"]) chmodSync(join(dir, "bin", f), 0o755);
  env.PATH = join(dir, "bin") + ":" + env.PATH;
  const store = join(dir, "cfg/omaprox/wake");
  const run = (a) => spawnSync("bash", [root + "bin/omaprox-wake", ...a], { env, encoding: "utf8", timeout: 10000 }).status;
  const statuses = (Array.isArray(args[0]) ? args : [args]).map(run);
  const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : null);
  const result = { status: statuses[statuses.length - 1], statuses, sent: read(join(dir, "sent")), store: read(store),
    left: existsSync(join(dir, "cfg/omaprox")) ? readdirSync(join(dir, "cfg/omaprox")) : [] };
  rmSync(dir, { recursive: true, force: true });
  return result;
}
const MAC = "a1:b2:c3:00:00:01";

test("omaprox-wake sends to the shared network's broadcast address", () => {
  assert.deepEqual([wake(["--", "10.0.0.9", MAC]).status, wake(["--", "10.0.0.9", MAC]).sent], [0, MAC + " 10.0.0.255 "]);
  assert.equal(wake(["--", "pve.lan", MAC]).sent, MAC + " 10.0.0.255 ", "a name is looked up");
  assert.equal(wake(["--", "gone.lan", MAC]).status, 3);
});

test("omaprox-wake sends nothing when the host is not on this network", () => {
  for (const net of [{ route: "10.0.0.9 via 172.16.0.1 dev eth0 src 172.16.0.5 uid 1000" },
    { route: "10.0.0.9 dev tailscale0 table 52 src 100.64.0.5 uid 1000", addr: "5: tailscale0    inet 100.64.0.5/32 scope global tailscale0" }]) {
    const out = wake(["--", "10.0.0.9", MAC], net);
    assert.deepEqual([out.status, out.sent], [4, null], net.route);
  }
});

test("omaprox-wake --near only says whether the host is on this network", () => {
  const near = wake(["--near", "--", "10.0.0.9"]);
  assert.deepEqual([near.status, near.sent, near.store], [0, null, null]);
  assert.equal(wake(["--near", "--", "10.0.0.9"], { route: "10.0.0.9 via 172.16.0.1 dev eth0 src 172.16.0.5 uid 1000" }).status, 4, "from somewhere else");
  assert.equal(wake(["--near", "--", "-x"]).status, 2);
});

test("omaprox-wake refuses anything but a host, a network card address and a node name", () => {
  for (const bad of [["--", "-x", MAC], ["--", "a b", MAC], ["--", "10.0.0.9", "$(id)"], ["--", "10.0.0.9", MAC + "\nx"],
    ["--", "10.0.0.9", ""], ["--remember", "--", "pve", MAC, "a/b"], ["--remember", "--", "pve\n1 = x", MAC, "pve"], []]) {
    const out = wake(bad);
    assert.deepEqual([out.status, out.sent, out.store], [2, null, null], JSON.stringify(bad));
  }
});

test("omaprox-wake keeps one line a host, and forgets only that one", () => {
  const keep = (host, mac) => ["--remember", "--", host, mac, "pve"];
  const two = wake([keep("10.0.0.9", MAC), keep("pve.lan", MAC), keep("10.0.0.9", "a1:b2:c3:00:00:02")]);
  assert.deepEqual(two.statuses, [0, 0, 0]);
  assert.equal(two.store, `pve.lan = ${MAC} pve\n10.0.0.9 = a1:b2:c3:00:00:02 pve\n`);
  assert.deepEqual(two.left, ["wake"], "no temporary file left behind");
  assert.equal(wake([keep("10.0.0.9", MAC), keep("pve.lan", MAC), ["--forget", "--", "10.0.0.9"]]).store, `pve.lan = ${MAC} pve\n`);
  assert.equal(wake(["--forget", "--", "10.0.0.9"]).status, 0, "nothing to forget is fine");
});

// The whole of omaprox-rdp as the bar runs it, with a keyring that writes down
// what it is asked and a terminal that only says it was opened.
function fromTheBar(mode, args = []) {
  const { dir, env } = rdpSandbox();
  env.FAKE_MODE = mode;
  writeFileSync(join(dir, "secret-tool"), `#!/bin/bash\necho "$1" >>"$FAKE_DIR/keyring"\ncase $1 in lookup) echo saved-password ;; search) echo "attribute.username = alice" >&2 ;; esac\n`, { mode: 0o755 });
  writeFileSync(join(dir, "setsid"), `#!/bin/bash\n[[ $1 == uwsm-app ]] && { printf '%s\\n' "\${@: -1}" >"$FAKE_DIR/terminal"; exit 0; }\nexec /usr/bin/setsid "$@"\n`, { mode: 0o755 });
  writeFileSync(join(dir, "timeout"), `#!/bin/bash\n[[ $* == *"/dev/tcp"* ]] && exit 0\nexec /usr/bin/timeout "$@"\n`, { mode: 0o755 });
  mkdirSync(join(env.XDG_CONFIG_HOME, "omaprox"), { recursive: true });
  writeFileSync(join(env.XDG_CONFIG_HOME, "omaprox/rdp-certs"), `10.0.0.5 = ${PIN}\n`);
  spawnSync("bash", [root + "bin/omaprox-rdp", "--vmid", "201", ...args, "--", "10.0.0.5", "win11"], { env, input: "", encoding: "utf8", timeout: 20000 });
  stopFake(dir);
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");
  const result = { keyring: read("keyring"), terminal: read("terminal"), stdin: read("stdin") };
  rmSync(dir, { recursive: true, force: true });
  return result;
}

const noPolicy = !existsSync("/etc/FreeRDP/certificates.json") && !existsSync("/etc/FreeRDP/settings-defaults-client.json");

test("omaprox-rdp: a locked account keeps the saved password, a wrong one does not", { skip: !noPolicy && "a system FreeRDP policy is present" }, () => {
  const locked = fromTheBar("locked");
  assert.doesNotMatch(locked.keyring, /clear/, "the password may be right");
  assert.match(locked.terminal, /omaprox-rdp/, "the terminal says what happened");
  assert.match(fromTheBar("refused").keyring, /clear/);
});

test("omaprox-rdp: the rdpUser setting is an offer, never a second login name", { skip: !noPolicy && "a system FreeRDP policy is present" }, () => {
  assert.deepEqual(fromTheBar("ok", ["--user", "bob"]).stdin.match(/^\/u:.*$/gm), ["/u:alice"], "the saved password goes with its own name");
  assert.match(fromTheBar("gone", ["--user", "bob"]).terminal, /--vmid 201 --user bob -- 10\.0\.0\.5 win11/, "and the terminal can still offer it");
});

// omaprox-ssh with a stand-in ssh that writes down its arguments and fails the
// way it is told to.
function ssh(host, says, answer = "n\n") {
  const { dir, env } = sandbox();
  mkdirSync(join(dir, "home/.ssh"), { recursive: true });
  writeFileSync(join(dir, "home/.ssh/id_ed25519.pub"), "ssh-ed25519 AAAA test\n");
  writeFileSync(join(dir, "ssh"), `#!/bin/bash\nprintf '%s\\n' "$*" >>"$FAKE_DIR/calls"\nprintf '%b\\n' "$SAYS" >&2\nexit 255\n`, { mode: 0o755 });
  Object.assign(env, { PATH: dir + ":" + env.PATH, FAKE_DIR: dir, SAYS: says, HOME: join(dir, "home") });
  const out = spawnSync("bash", [root + "bin/omaprox-ssh", "--", "root", host], { env, input: answer, encoding: "utf8", timeout: 10000 });
  const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
  rmSync(dir, { recursive: true, force: true });
  return { text: out.stdout + out.stderr, status: out.status, calls };
}

test("omaprox-ssh: a machine that is off is said to be, and is not offered a key", () => {
  const off = ssh("10.0.0.5", "ssh: connect to host 10.0.0.5 port 22: No route to host\\033]52;c;eA==\\007");
  assert.match(off.text, /Cannot connect to 10\.0\.0\.5:\n\s+ssh: connect to host 10\.0\.0\.5 port 22: No route to host/);
  assert.doesNotMatch(off.text, /Install it now|\u001b|\u0007/);
  assert.deepEqual([off.status, off.calls.length], [1, 1], "and nothing more is tried");
  assert.match(ssh("10.0.0.5", "root@10.0.0.5: Permission denied (publickey,password).").text, /Install it now|Installing your public key/);
});

test("omaprox-ssh: ports and IPv6 addresses reach ssh the way it takes them", () => {
  const last = (host) => ssh(host, "Permission denied (password).").calls.at(-1);
  assert.equal(last("10.0.0.5"), "-t -- root@10.0.0.5");
  assert.equal(last("nas.lan:2222"), "-t -p 2222 -- root@nas.lan");
  assert.equal(last("[fd00::1]:2222"), "-t -p 2222 -- root@fd00::1");
  assert.equal(last("[fd00::1]"), "-t -- root@fd00::1");
  assert.equal(last("fd00::1"), "-t -- root@fd00::1");
  assert.match(ssh("nas.lan:2222", "REMOTE HOST IDENTIFICATION HAS CHANGED").text, /ssh-keygen -R \S*nas\.lan\S*2222/);
});

test("omaprox-ssh: a test connection forwards nothing", () => {
  const first = ssh("10.0.0.5", "Permission denied (password).").calls[0];
  for (const flag of ["-a", "-x", "ClearAllForwardings=yes", "BatchMode=yes", "StrictHostKeyChecking=yes"]) assert.ok(first.includes(flag), flag + " in: " + first);
});

test("omaprox-rdp: a password keeps the spaces at its ends", () => {
  const { dir, env } = rdpSandbox();
  const out = rdp(env, 'VMID=""; ask "" "" >/dev/null 2>&1 <<<$\'\\nbob\\n  pass word  \\n\\n\'; printf "[%s][%s]" "$USERNAME" "$PASSWORD"');
  rmSync(dir, { recursive: true, force: true });
  assert.equal(out.stdout, "[bob][  pass word  ]", out.stderr);
});

test("omaprox-rdp: an IPv6 address is one address, and is dialled whole", () => {
  const { dir, env } = rdpSandbox();
  const settled = (address) => spawnSync("bash", ["-c", 'source <(sed -n "1,/^# -* no terminal$/p" "$1") -- "$2" label\n'.replace("\\n", "\n")
    + 'timeout() { printf " dials %s" "${@: -1}"; }; printf "%s" "$ADDRESS"; reachable', "_", root + "bin/omaprox-rdp", address], { env, encoding: "utf8", timeout: 10000 }).stdout;
  assert.equal(settled("fd00::5"), "[fd00::5] dials /dev/tcp/fd00::5/3389");
  assert.equal(settled("[fd00::5]"), "[fd00::5] dials /dev/tcp/fd00::5/3389");
  assert.equal(settled("[fd00::5]:3390"), "[fd00::5]:3390 dials /dev/tcp/fd00::5/3390");
  assert.equal(settled("win.lan:3390"), "win.lan:3390 dials /dev/tcp/win.lan/3390");
  rmSync(dir, { recursive: true, force: true });
});

test("omaprox-forget clears an IPv6 address under the name omaprox-rdp gave it", () => {
  const { dir, env } = sandbox();
  const pins = join(env.XDG_CONFIG_HOME, "omaprox/rdp-certs");
  mkdirSync(join(env.XDG_CONFIG_HOME, "omaprox"), { recursive: true });
  writeFileSync(pins, `[fd00::5] = ${PIN}\n10.0.0.5 = ${PIN}\n`);
  writeFileSync(join(dir, "secret-tool"), "#!/bin/bash\nexit 1\n", { mode: 0o755 });
  env.PATH = dir + ":" + env.PATH;
  spawnSync("bash", [root + "bin/omaprox-forget", "pve:8006", "105", "fd00::5"], { env, timeout: 10000 });
  assert.equal(readFileSync(pins, "utf8"), `10.0.0.5 = ${PIN}\n`);
  rmSync(dir, { recursive: true, force: true });
});

// What the prompts save, for a guest 101 of the server a:8006.
function answers(helper, files, input, name = "web", server = "a:8006") {
  const { dir, env } = helper === "rdp" ? rdpSandbox() : sandbox();
  const cfg = join(env.XDG_CONFIG_HOME, "omaprox");
  mkdirSync(cfg, { recursive: true });
  for (const f in files) writeFileSync(join(cfg, f), files[f]);
  let out;
  if (helper === "rdp") {
    out = spawnSync("bash", ["-c", 'source <(sed -n "1,/^# -* no terminal$/p" "$1") --server "$2" --vmid 101 -- "" "$3"\nset_schema() { :; }; attribute() { return 1; }\n'
      + 'WEBPAGE=$(lookup_webpage) || WEBPAGE=$(old_in "$WEBPAGES_FILE") || WEBPAGE=""; ask "" ""; echo "goes to $ADDRESS"', "_", root + "bin/omaprox-rdp", server, name], { env, input, encoding: "utf8", timeout: 10000 });
  } else {
    writeFileSync(join(dir, "ssh"), "#!/bin/bash\necho \"goes to ${@: -1}\"\nexit 0\n", { mode: 0o755 });
    Object.assign(env, { PATH: dir + ":" + env.PATH, HOME: dir });
    out = spawnSync("bash", [root + "bin/omaprox-ssh", "--server", server, "--vmid", "101", "--guess", name, "--", "root", ""], { env, input, encoding: "utf8", timeout: 10000 });
  }
  const read = (f) => (existsSync(join(cfg, f)) ? readFileSync(join(cfg, f), "utf8") : "");
  const result = { text: out.stdout + out.stderr, addresses: read("addresses"), webpages: read("webpages") };
  rmSync(dir, { recursive: true, force: true });
  return result;
}

for (const helper of ["ssh", "rdp"]) {
  const rest = helper === "rdp" ? "bob\npw\n\n" : ""; // the user, the password and the domain
  const other = "b:8006/101/web = 10.0.0.2\na:8006/102/x = 10.0.0.3\n";
  test(`omaprox-${helper}: answers are saved for one guest of one server`, { skip: helper === "rdp" && !hasFreerdp && "xfreerdp3 not installed" }, () => {
    const first = answers(helper, { addresses: other }, "10.0.0.1\n" + rest + "http://a.lan\n");
    assert.equal(first.addresses, other + "a:8006/101/web = 10.0.0.1\n");
    assert.equal(first.webpages, "a:8006/101/web = http://a.lan\n");
    assert.doesNotMatch(first.text, /10\.0\.0\.2/, "another server's guest 101 is not even offered");
  });
  test(`omaprox-${helper}: an old answer is offered, never used by itself`, { skip: helper === "rdp" && !hasFreerdp && "xfreerdp3 not installed" }, () => {
    for (const old of ["101 = 10.0.0.9\n", "a:8006/101/before = 10.0.0.9\n"]) {
      const files = { addresses: other + old, webpages: old.replace("10.0.0.9", "http://old.lan") };
      const kept = answers(helper, files, "\n" + rest + "\n");
      assert.match(kept.text, /maybe on another machine: 10\.0\.0\.9/, old);
      assert.equal(kept.addresses, other + "a:8006/101/web = 10.0.0.9\n", "enter keeps it, now under this guest");
      assert.equal(kept.webpages, "a:8006/101/web = http://old.lan\n");
      const changed = answers(helper, files, "10.0.0.1\n" + rest + "-\n");
      assert.equal(changed.addresses, other + "a:8006/101/web = 10.0.0.1\n");
      assert.equal(changed.webpages, "a:8006/101/web = -\n");
    }
  });
}

test("omaprox-ssh: an old \"no page\" is not asked about again", () => {
  const out = answers("ssh", { addresses: "a:8006/101/web = 10.0.0.1\n", webpages: "101 = -\n" }, "");
  assert.doesNotMatch(out.text, /Web page|Address or hostname/);
  assert.match(out.text, /goes to .*10\.0\.0\.1/);
});

test("the helpers refuse a server that is not a host", () => {
  for (const args of [["omaprox-ssh", "--server", "a b", "--vmid", "1", "--", "root", "h"], ["omaprox-rdp", "--server", "a=b", "--vmid", "1", "--", "h", "x"], ["omaprox-forget", "a/b", "1"]]) {
    const { dir, env } = sandbox();
    const out = spawnSync("bash", [root + "bin/" + args[0], ...args.slice(1)], { env, input: "", encoding: "utf8", timeout: 10000 });
    rmSync(dir, { recursive: true, force: true });
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /not a host/);
  }
});

test("omaprox-forget drops one guest's answers, not the same number's on another server", () => {
  const { dir, env } = sandbox();
  const cfg = join(env.XDG_CONFIG_HOME, "omaprox");
  mkdirSync(cfg, { recursive: true });
  writeFileSync(join(cfg, "addresses"), "101 = 1.1.1.1\na:8006/101/web = 1.1.1.2\na:8006/101/before = 1.1.1.3\nb:8006/101/web = 1.1.1.4\na:8006/1011/x = 1.1.1.5\n");
  spawnSync("bash", [root + "bin/omaprox-forget", "a:8006", "101"], { env, timeout: 10000 });
  assert.equal(readFileSync(join(cfg, "addresses"), "utf8"), "b:8006/101/web = 1.1.1.4\na:8006/1011/x = 1.1.1.5\n");
  rmSync(dir, { recursive: true, force: true });
});

test("omaprox-rdp: Ctrl-C while connecting ends the connection and leaves nothing behind", async () => {
  const { dir, env } = rdpSandbox();
  env.FAKE_MODE = "quiet";
  const script = 'source <(sed -n "1,/^# -* no terminal$/p" "$1") -- 127.0.0.1:3389 label\n'
    + 'reachable() { return 0; }\nFREERDP_SYSTEM_POLICY=("$FAKE_DIR/certificates.json")\n' + LAUNCH;
  // detached: a process group of its own, which is what a terminal's Ctrl-C goes to.
  const child = spawn("bash", ["-c", script, "_", root + "bin/omaprox-rdp"], { env, detached: true, stdio: "ignore" });
  const ended = new Promise((resolve) => child.on("close", resolve));
  const until = async (check) => { for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50)); };
  await until(() => existsSync(join(dir, "stdin")) && readFileSync(join(dir, "stdin"), "utf8") !== "");
  const session = Number(readFileSync(join(dir, "pid"), "utf8"));
  process.kill(-child.pid, "SIGINT");
  assert.equal(await ended, 130);
  const alive = () => { try { process.kill(session, 0); return true; } catch { return false; } };
  await until(() => !alive());
  assert.equal(alive(), false, "FreeRDP is gone");
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith("omaprox-rdp.")), []);
  rmSync(dir, { recursive: true, force: true });
});

test("the scripts and the panel agree on what an address is, in any language", () => {
  const strings = ["pve.lan", "a_b-c.d", "10.0.0.5:22", "[fd00::1]:3390", "fd00::1", "-a", "a-", "a b", "a/b", "a@b", "$x", "::1]", "a:123456",
    "\u00e9.lan", "1.2.3.4\u00b2", "\uff41bc", "\u0663", "stra\u00dfe", "\ufb01.lan", "a\u200b", ""];
  const langs = ["C.UTF-8"].concat(spawnSync("locale", ["-a"], { encoding: "utf8" }).stdout.split("\n").filter((l) => /^[a-z]{2}_.*utf-?8$/i.test(l)).slice(0, 3));
  for (const file of ["omaprox-ssh", "omaprox-rdp"]) for (const lang of langs) {
    const out = spawnSync("bash", ["-c", `eval "$(grep -E '^ADDR_[A-Z0-9_]+=' "$1")"; eval "$(sed -n '/^valid_address() {/,/^}/p' "$1")"; shift; for s; do valid_address "$s" && printf 1 || printf 0; done`,
      "_", root + "bin/" + file, ...strings], { env: Object.assign({}, process.env, { LC_ALL: lang }), encoding: "utf8" }).stdout;
    assert.equal(out, strings.map((s) => (validAddress(s) ? 1 : 0)).join(""), file + " under " + lang);
  }
});
