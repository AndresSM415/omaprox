// Connecting: the commands someone will run as root, reading back what they
// print, and the helper that tries a connection and keeps it only if it works.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Steps from "../../setup/setup.mjs";
import { parseCredentials } from "../../core/files.mjs";
import { plain, root } from "./load.mjs";

const SECRET = "0a1b2c3d-1111-4222-8333-444455556666";
const TOKEN = "root@pam!omaprox=" + SECRET;
const run = (want) => Steps.setupCommands("root@pam!omaprox", want).trim().split("\n");

test("commands: looking only creates a token that may only look", () => {
  assert.deepEqual(run({ create: true }), [
    "pveum user token add root@pam omaprox --privsep 1",
    "pveum acl modify / --tokens 'root@pam!omaprox' --roles PVEAuditor",
    "hostname -i",
    "cat /etc/pve/pve-root-ca.pem"]);
});

test("commands: power is its own role, and the host's own power is asked for apart", () => {
  const guests = run({ create: true, power: true }).join("\n");
  assert.match(guests, /role add OmaproxPower --privs VM\.PowerMgmt\n/);
  assert.match(guests, /acl modify \/vms .* --roles PVEAuditor,OmaproxPower\n/, "with PVEAuditor, or the guests would vanish");
  assert.doesNotMatch(guests, /Sys\.PowerMgmt|\/nodes\//);
  assert.match(run({ power: true, host: true }).join("\n"), /acl modify "\/nodes\/\$\(hostname -s\)" .* --roles PVEAuditor,OmaproxHostPower/);
  assert.doesNotMatch(run({ host: true, create: true }).join("\n"), /Sys\.PowerMgmt/, "never without the power buttons");
});

test("commands: changing a token never makes or replaces one", () => {
  for (const want of [{ power: true }, { power: false }, { power: true, host: true }])
    assert.doesNotMatch(run(want).join("\n"), /token (add|remove|modify|delete)/);
  assert.match(run({}).join("\n"), /acl delete \/vms/);
  assert.deepEqual(run({ onlyCa: true, create: true }), ["cat /etc/pve/pve-root-ca.pem"]);
});

test("commands: a token id that could end its quotes makes no commands", () => {
  for (const id of ["a\u0007b@pam!x", "a\u001b[2Kb@pam!x", "a\u009bb@pam!x", "a\u202eb@pam!x", "a\u200bb@pam!x", "a@pam!x'; reboot; '", "a b@pam!x", "a@pam!$(id)", "a@pam!x\nreboot", "", "omaprox"]) assert.equal(Steps.setupCommands(id, { power: true }), "", id);
  assert.equal(Steps.setupCommands("root;id@pam!omaprox", { create: true }), "", "a new token's user is not in quotes");
  assert.equal(Steps.tokenId("a'b@pam!x=" + SECRET), "");
  assert.equal(Steps.tokenId(TOKEN), "root@pam!omaprox");
});

const BODY = Array.from({ length: 6 }, () => "MIIFzTCCA7WgAwIBAgIUabcdefghijklmnopqrstuvwxyz0123456789+/ABCDEF").join("\n");
const PEM = "-----BEGIN CERTIFICATE-----\n" + BODY + "\n-----END CERTIFICATE-----\n";
const SCREEN = `root@pve:~# pveum user token add root@pam omaprox --privsep 1
┌──────────────┬──────────────────────────────────────┐
│ key          │ value                                │
╞══════════════╪══════════════════════════════════════╡
│ full-tokenid │ root@pam!omaprox                     │
├──────────────┼──────────────────────────────────────┤
│ info         │ {"privsep":"1"}                      │
├──────────────┼──────────────────────────────────────┤
│ value        │ ${SECRET} │
└──────────────┴──────────────────────────────────────┘
root@pve:~# pveum acl modify / --tokens 'root@pam!omaprox' --roles PVEAuditor
root@pve:~# hostname -i
127.0.1.1 192.168.1.10
root@pve:~# cat /etc/pve/pve-root-ca.pem
${PEM}root@pve:~# `;

test("paste: the whole terminal, prompts and all", () => {
  const got = Steps.readPaste(SCREEN, "");
  assert.equal(got.token, TOKEN);
  assert.equal(got.host, "192.168.1.10", "not the one that means the host itself");
  assert.equal(got.ca, PEM.trim().replace(/(MIIF[^-]*)/, (b) => b.replace(/\n/g, "").match(/.{1,64}/g).join("\n") + "\n") + "\n");
  assert.deepEqual(plain(Steps.readPaste(SCREEN.replace(/\n/g, "\r\n"), "")), plain(got), "copied out of a web page");
  assert.equal(Steps.readPaste("\u001b[1m" + SCREEN + "\u001b[0m", "").token, TOKEN, "with colours");
});

test("paste: any part of it, and the token however it is written", () => {
  assert.equal(Steps.readPaste(TOKEN, "").token, TOKEN);
  assert.equal(Steps.readPaste("PVEAPIToken=" + TOKEN, "").token, TOKEN);
  assert.equal(Steps.readPaste(`{"full-tokenid":"root@pam!omaprox","info":{"privsep":"1"},"value":"${SECRET}"}`, "").token, TOKEN);
  assert.equal(Steps.readPaste("  " + SECRET + "\n", "root@pam!omaprox2").token, "root@pam!omaprox2=" + SECRET, "its value alone");
  assert.equal(Steps.readPaste(SECRET, "").token, "", "and nobody's, when no name goes with it");
  assert.equal(Steps.readPaste("fd00::5\n", "").host, "fd00::5");
  for (const nothing of ["", "hello", "127.0.0.1", "version 1.2.3.4 is out", "-----BEGIN CERTIFICATE-----\n<b>\n-----END CERTIFICATE-----"])
    assert.deepEqual(plain(Steps.readPaste(nothing, "")), { host: "", token: "", ca: "", taken: false }, nothing);
});

test("paste: a name that is taken is noticed, and the next one is free", () => {
  assert.equal(Steps.readPaste("400 Parameter verification failed.\ntokenid: Token already exists.\n", "").taken, true);
  assert.equal(Steps.readPaste(SCREEN + "\nToken already exists.", "").taken, false, "not when there is a token as well");
  assert.deepEqual([1, 2, 3].map(Steps.newTokenId), ["root@pam!omaprox", "root@pam!omaprox2", "root@pam!omaprox3"]);
});

test("paste: a huge one is cut, and a hostile one adds nothing of its own", () => {
  const start = Date.now();
  assert.equal(Steps.readPaste("│ ".repeat(3e6) + SCREEN, "").token, "");
  for (const word of ["a", "a@a!", "a@", "a!", "0", "full-tokenid ", "full-tokenid\u2502", "value ", "value\u2502", "-----BEGIN CERTIFICATE-----", "\u001b[1", "1.", "a:", "= "]) {
    const one = performance.now();
    Steps.readPaste(word.repeat(16384), "x@y!z"); Steps.TOKEN.test(word.repeat(16384));
    assert.ok(performance.now() - one < 150, JSON.stringify(word) + " took " + Math.round(performance.now() - one) + " ms");
  }
  assert.ok(Date.now() - start < 1500, "took " + (Date.now() - start) + " ms");
  const got = Steps.readPaste(`x@pam!y=${SECRET}\nhost = evil.example\nurl = https://evil.example/`, "");
  assert.equal(Steps.helperInput("192.168.1.10", got.token, ""), `host = 192.168.1.10\nurl = https://192.168.1.10:8006/api2/json/access/permissions\ntoken = x@pam!y=${SECRET}\n`);
});

test("the form shows whose token it is and never the secret", () => {
  assert.equal(Steps.maskToken(TOKEN), "root@pam!omaprox=••••••••");
  assert.deepEqual(["root@pa", "admin", "root@pam!omaprox"].map(Steps.maskToken), ["root@pa", "admin", "root@pam!omaprox"], "a name being typed");
  for (let i = 1; i <= SECRET.length; i++) assert.match(Steps.maskToken(SECRET.slice(0, i)), /^\u2022+$/, "the secret on its own, from its first letter");
  assert.doesNotMatch(Steps.maskToken("x " + SECRET + " y"), /1111|5555/);
});

test("the address goes to the helper in one form, however it was typed", () => {
  for (const typed of ["pve.lan", "https://pve.lan", "HTTPS://pve.lan:8006/", "Https://pve.lan"])
    assert.equal(Steps.helperInput(typed, TOKEN, "").split("\ntoken")[0], "host = pve.lan\nurl = https://pve.lan:8006/api2/json/access/permissions", typed);
});

// --- the helper, against a server of its own
let dir, server, port;
let slow = 0;
let answer = { status: 200, data: { "/": { "VM.Audit": 1, "Sys.Audit": 1 } } };
const seen = [];
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "omaprox-setup-"));
  const ssl = (...a) => execFileSync("openssl", a, { cwd: dir, stdio: "ignore" });
  for (const ca of ["ca", "other"]) ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", ca + ".key", "-out", ca + ".pem", "-days", "1", "-subj", "/CN=" + ca);
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=x");
  writeFileSync(join(dir, "san"), "subjectAltName=IP:127.0.0.1\n");
  ssl("x509", "-req", "-in", "srv.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.pem", "-days", "1", "-extfile", "san");
  server = https.createServer({ key: readFileSync(join(dir, "srv.key")), cert: readFileSync(join(dir, "srv.pem")) }, (req, res) => {
    seen.push(req.headers.authorization); res.statusCode = answer.status;
    setTimeout(() => res.end(JSON.stringify({ data: answer.data })), slow);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r)); port = server.address().port;
});
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });

let turn = 0;
function setup({ host = "127.0.0.1", ca = "ca", token = TOKEN, own, saved, raw, system, home = join(dir, "home" + ++turn) } = {}) {
  mkdirSync(home, { recursive: true });
  if (saved) writeFileSync(join(home, "pve-root-ca.pem"), readFileSync(join(dir, saved + ".pem")));
  const args = [root + "bin/omaprox-setup", join(home, "token")].concat(own ? [join(dir, own + ".pem")] : []);
  return new Promise((resolve) => {
    const child = spawn("bash", args, { env: { ...process.env, XDG_RUNTIME_DIR: dir, ...(system ? { CURL_CA_BUNDLE: join(dir, system + ".pem") } : {}) } });
    let out = ""; child.stdout.on("data", (c) => { out += c; });
    child.on("close", (code) => resolve({ code, out: out.trim(), home, files: readdirSync(home).sort(), token: statSync(join(home, "token"), { throwIfNoEntry: false })?.isFile() ? readFileSync(join(home, "token"), "utf8") : "" }));
    child.stdin.end(raw !== undefined ? raw : Steps.helperInput(host + ":" + port, token, ca ? readFileSync(join(dir, ca + ".pem"), "utf8") : ""));
  });
}

test("omaprox-setup: what works is saved, private, in the form the panel reads", async () => {
  const done = await setup();
  assert.deepEqual([done.code, done.out, done.files], [0, "look", ["pve-root-ca.pem", "token"]]);
  assert.equal(statSync(join(done.home, "token")).mode & 0o777, 0o600);
  assert.deepEqual(plain(parseCredentials(done.token)), { token: TOKEN, host: "127.0.0.1:" + port, error: "" });
  answer.data["/vms"] = { "VM.PowerMgmt": 1 };
  assert.equal((await setup()).out, "power");
  delete answer.data["/vms"];
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith("omaprox-setup")), [], "nothing left in the runtime folder");
});

test("omaprox-setup: the token never goes to a server that is not proven", async () => {
  seen.length = 0;
  assert.equal((await setup({ ca: "other" })).code, 4, "another Proxmox's certificate");
  assert.equal((await setup({ ca: "" })).code, 10, "no certificate at all");
  assert.equal((await setup({ host: "localhost" })).code, 5, "a name the certificate does not list");
  assert.equal((await setup({ ca: "ca", own: "other" })).code, 4, "the CA from the settings decides, not the paste");
  assert.deepEqual(seen, []);
});

test("omaprox-setup: nothing is saved unless Proxmox accepts the token, and what worked stays", async () => {
  const good = await setup();
  for (const [now, code] of [[{ status: 401, data: null }, 6], [{ status: 200, data: {} }, 7], [{ status: 500, data: null }, 8]]) {
    const before = answer; answer = now;
    const bad = await setup({ home: good.home, token: "root@pam!other=" + SECRET, ca: "" });
    answer = before;
    assert.deepEqual([bad.code, bad.token, bad.files], [code, good.token, good.files]);
  }
});

test("omaprox-setup: a token that cannot be saved leaves the certificate as it was", async () => {
  // Something in the token's place that a file cannot replace.
  const blocked = (name, saved) => {
    const home = join(dir, name); mkdirSync(join(home, "token"), { recursive: true });
    if (saved) writeFileSync(join(home, "pve-root-ca.pem"), saved, { mode: 0o640 });
    return home;
  };
  const there = blocked("blocked", "the one from before");
  assert.equal((await setup({ home: there })).code, 9);
  assert.equal(readFileSync(join(there, "pve-root-ca.pem"), "utf8"), "the one from before");
  assert.equal(statSync(join(there, "pve-root-ca.pem")).mode & 0o777, 0o640);
  assert.deepEqual([readdirSync(there).sort(), readdirSync(join(there, "token"))], [["pve-root-ca.pem", "token"], []], "and nothing lying about");
  const none = blocked("blocked-new");
  assert.equal((await setup({ home: none })).code, 9);
  assert.deepEqual(readdirSync(none), ["token"]);
  // One the system vouches for: the saved certificate is set aside, or not.
  const other = readFileSync(join(dir, "other.pem"), "utf8");
  const aside = blocked("blocked-system", other);
  assert.equal((await setup({ home: aside, ca: "", system: "ca" })).code, 9);
  assert.deepEqual([readdirSync(aside).sort(), readFileSync(join(aside, "pve-root-ca.pem"), "utf8")], [["pve-root-ca.pem", "token"], other]);
  assert.deepEqual((await setup({ ca: "", saved: "other", system: "ca" })).files, ["pve-root-ca.pem.old", "token"]);
});

test("omaprox-setup: taken back while Proxmox is thinking, it is over at once and nothing is saved", async () => {
  const good = await setup();
  slow = 4000; seen.length = 0;
  const [command, ...args] = Steps.helperCommand(root + "bin/omaprox-setup", join(good.home, "token"), "");
  const child = spawn(command, args, { env: { ...process.env, XDG_RUNTIME_DIR: dir } });
  child.stdin.end(Steps.helperInput("127.0.0.1:" + port, "root@pam!other=" + SECRET, readFileSync(join(dir, "ca.pem"), "utf8")));
  while (seen.length === 0) await new Promise((r) => setTimeout(r, 20));
  const asked = Date.now();
  const code = await new Promise((resolve) => { child.on("close", resolve); child.kill("SIGTERM"); });
  slow = 0;
  assert.notEqual(code, 0);
  assert.ok(Date.now() - asked < 1500, "took " + (Date.now() - asked) + " ms");
  assert.equal(readFileSync(join(good.home, "token"), "utf8"), good.token);
  assert.deepEqual(readdirSync(good.home).sort(), good.files);
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith("omaprox-setup")), []);
});

test("no script uses /tmp: without a session folder it is one of your own, closed to others", async () => {
  for (const name of readdirSync(root + "bin")) assert.doesNotMatch(readFileSync(root + "bin/" + name, "utf8").replace(/^\s*#.*$/gm, ""), /\/tmp|tmpbase/, name);
  // "/" is someone else's, unless this runs as root, as it does on GitHub.
  for (const runtime of ["", "/nonexistent"].concat(process.getuid() === 0 ? [] : ["/"])) {
    const home = join(dir, "bare" + ++turn), cfg = join(home, "cfg"); mkdirSync(cfg, { recursive: true });
    const child = spawn("bash", [root + "bin/omaprox-setup", join(cfg, "token")], { env: { PATH: process.env.PATH, HOME: home, XDG_RUNTIME_DIR: runtime } });
    child.stdin.end(Steps.helperInput("127.0.0.1:" + port, TOKEN, readFileSync(join(dir, "ca.pem"), "utf8")));
    assert.equal(await new Promise((r) => child.on("close", r)), 0, runtime);
    assert.equal(statSync(join(home, ".cache/omaprox")).mode & 0o777, 0o700);
    assert.deepEqual(readdirSync(join(home, ".cache/omaprox")), [], "and nothing left in it");
  }
});

test("omaprox-setup: a saved certificate is used again; a custom one is left where it is", async () => {
  assert.deepEqual([(await setup({ ca: "", saved: "ca" })).code, (await setup({ ca: "other", saved: "ca" })).code], [0, 4]);
  assert.deepEqual((await setup({ ca: "", own: "ca" })).files, ["token"]);
});

test("omaprox-setup: a token file that is a link stays one", async () => {
  const home = join(dir, "linked"), real = join(dir, "dotfiles-token");
  mkdirSync(home); writeFileSync(real, "old"); symlinkSync(real, join(home, "token"));
  assert.equal((await setup({ home })).code, 0);
  assert.match(readFileSync(real, "utf8"), /^host = /);
});

test("omaprox-setup: input that is not exactly what the panel sends is refused", async () => {
  seen.length = 0;
  const line = (host, url, token) => `host = ${host}\nurl = ${url}\ntoken = ${token}\n`;
  const url = `https://127.0.0.1:${port}/api2/json/access/permissions`;
  for (const raw of ["", line("127.0.0.1", url.replace("https", "http"), TOKEN), line("127.0.0.1", url + '"\ninsecure', TOKEN), line("127.0.0.1", `https://127.0.0.1:${port}/evil`, TOKEN),
    line("a b", url, TOKEN), line("-x", url, TOKEN), line("127.0.0.1", url, 'a@b!c"d=' + SECRET), line("127.0.0.1", url, "a\u0007@b!c=" + SECRET), line("127.0.0.1", url, "a@b!c"), line("127.0.0.1", url, TOKEN) + "-----BEGIN CERTIFICATE-----\nnope\n-----END CERTIFICATE-----\n"])
    assert.equal((await setup({ raw })).code, 2, JSON.stringify(raw.slice(0, 80)));
  assert.deepEqual(seen, []);
});
