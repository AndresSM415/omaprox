// Custom console templates, rendered by Console.renderCommand and run with bash the
// way Service.runInTerminal runs them. Each value is quoted for where it sits
// in the template, and the cluster's values must be plain names before
// anything is rendered at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Console from "../../console/console.mjs";


// Values a setting could hold (guestUser is the user's own): quoting alone has
// to keep each one literal wherever the template puts it.
const hostile = [
  '"; touch PWNED; "',
  "'; touch PWNED; '",
  "$(touch PWNED)",
  "`touch PWNED`",
  "a b   c",
  "*",
  "x\ntouch PWNED",
  "\\",
  "$HOME",
];
const cluster = { vmid: "101", name: "win11", node: "pve", host: "10.0.0.2", address: "10.0.0.5" };

function run(template, values, files) {
  const dir = mkdtempSync(join(tmpdir(), "omaprox-tpl-"));
  for (const f of files || []) writeFileSync(join(dir, f), "");
  const rendered = Console.renderCommand(template, Object.assign({}, cluster, values));
  assert.equal(rendered.error, "");
  const out = spawnSync("bash", ["-c", rendered.script, "omaprox"], { cwd: dir, encoding: "utf8" });
  const created = readdirSync(dir).filter((f) => !(files || []).includes(f));
  rmSync(dir, { recursive: true, force: true });
  return { stdout: out.stdout, created };
}

for (const [where, template, wrap] of [
  ["bare", "printf '[%s]' {guestUser}", (v) => v],
  ["inside the template's double quotes", 'printf "[%s]" "{guestUser}"', (v) => v],
  ["inside a word", "printf '[%s]' x{guestUser}y", (v) => "x" + v + "y"],
  ["inside single quotes, as an ssh remote command is written", "printf '[%s]' 'pct enter {guestUser}'", (v) => "pct enter " + v],
]) {
  test("a value " + where + " is one literal argument and runs nothing", () => {
    for (const value of hostile) {
      const { stdout, created } = run(template, { guestUser: value });
      assert.equal(stdout, "[" + wrap(value) + "]", JSON.stringify(value));
      assert.deepEqual(created, [], "nothing ran for " + JSON.stringify(value));
    }
  });
}

test("an empty value stays an empty argument, so the ones after it keep their place", () => {
  assert.equal(run("printf '[%s]' {rdpUser} {address}", { rdpUser: "" }).stdout, "[][10.0.0.5]");
  assert.equal(run('printf "[%s]" "{rdpUser}"', { rdpUser: "" }).stdout, "[]");
});

test("the rest of the template is the user's: its globbing, $1 and $( ) behave as plain bash", () => {
  assert.equal(run("printf '[%s]' f* {vmid}", {}, ["f1", "f2"]).stdout, "[f1][f2][101]");
  assert.equal(run("printf '<%s>' $(echo a b)", {}).stdout, "<a><b>");
  assert.equal(run("printf '[%s]' \"$1\"", {}).stdout, "[]");
});

test("the default container command runs as written", () => {
  const rendered = Console.renderCommand("ssh -t {nodeUser}@{node} pct enter {vmid}", Object.assign({ nodeUser: "root" }, cluster));
  const out = spawnSync("bash", ["-c", "ssh() { printf '[%s]' \"$@\"; }; " + rendered.script], { encoding: "utf8" });
  assert.equal(out.stdout, "[-t][root@pve][pct][enter][101]");
});

test("cluster values that are not plain ids, names or addresses stop the launch", () => {
  for (const [key, value] of [["name", "x;y"], ["name", "a b"], ["name", "$(id)"], ["name", 'x"y'], ["name", "-rf"],
    ["name", "${HOME}"], ["node", "pve`id`"], ["vmid", "101;id"], ["address", "10.0.0.5;id"], ["host", "a b"]]) {
    const rendered = Console.renderCommand("echo {" + key + "}", Object.assign({}, cluster, { [key]: value }));
    assert.notEqual(rendered.error, "", key + "=" + JSON.stringify(value));
    assert.equal(rendered.script, "");
  }
  assert.equal(Console.consoleValueError(cluster), "");
  assert.equal(Console.consoleValueError({ address: "", host: "[fd00::1]" }), "");
});
