// The console helpers print the guest's name into a terminal. A terminal acts
// on control characters (OSC 52 alone replaces the clipboard), so the name must
// arrive without them, whatever the caller passed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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
