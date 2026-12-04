// Custom console templates, run the way Service.runInTerminal runs them:
// `bash -c <rendered script> omaprox <args…>`. Hostile values in every place a
// template can put a placeholder must arrive as exactly one literal argument
// (or, inside single quotes, not expand at all), and never run anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "./load.mjs";

const Api = load("Api.js");

const hostile = [
  '"; touch PWNED; "',
  "'; touch PWNED; '",
  "$(touch PWNED)",
  "`touch PWNED`",
  "a b   c",
  "*",
  "x\ntouch PWNED",
  "-oProxyCommand=touch PWNED",
];

function run(template, name) {
  const dir = mkdtempSync(join(tmpdir(), "omaprox-tpl-"));
  const { script, args } = Api.renderCommand(template, { name });
  const out = spawnSync("bash", ["-c", script, "omaprox", ...args], { cwd: dir, encoding: "utf8" });
  const created = readdirSync(dir);
  rmSync(dir, { recursive: true, force: true });
  return { stdout: out.stdout, created };
}

test("a bare placeholder is one literal argument", () => {
  for (const name of hostile) {
    const { stdout, created } = run("printf '[%s]' {name}", name);
    assert.equal(stdout, "[" + name + "]", JSON.stringify(name));
    assert.deepEqual(created, [], "nothing ran for " + JSON.stringify(name));
  }
});

test("a placeholder inside the template's own double quotes stays data", () => {
  for (const name of hostile) {
    const { stdout, created } = run('printf "[%s]" "{name}"', name);
    assert.equal(stdout, "[" + name + "]", JSON.stringify(name));
    assert.deepEqual(created, []);
  }
});

test("a placeholder inside a word keeps the word whole", () => {
  for (const name of hostile) {
    const { stdout, created } = run("printf '[%s]' user@{name}:22", name);
    assert.equal(stdout, "[user@" + name + ":22]", JSON.stringify(name));
    assert.deepEqual(created, []);
  }
});

test("a placeholder inside single quotes does not expand, and runs nothing", () => {
  for (const name of hostile) {
    const { stdout, created } = run("printf '[%s]' '{name}'", name);
    assert.equal(stdout, "[${1}]");
    assert.deepEqual(created, []);
  }
});
