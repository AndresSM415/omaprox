// The real request path for a power action: Transport.curlConfig on stdin to the
// constant Transport.curlGet() command, exactly as Service.qml's Request runs it,
// against a local HTTPS server standing in for Proxmox. Uses openssl, bash and
// curl, which CI's runners and Omarchy both have.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Transport from "../../core/transport.mjs";
import * as Permissions from "../../power/permissions.mjs";
import * as Power from "../../power/power.mjs";

const TOKEN = "omaprox@pve!test=11111111-2222-3333-4444-555555555555";
const UPID = "UPID:pve:00001234:0000ABCD:65000000:qmstart:202:omaprox@pve!test:";

let dir;
let server;
let host;
const seen = [];

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "omaprox-mock-"));
  // A CA and a certificate for 127.0.0.1, made for this run and thrown away.
  const openssl = (args) => execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
  openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem",
    "-days", "1", "-subj", "/CN=Omaprox mock CA"]);
  openssl(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=127.0.0.1"]);
  writeFileSync(join(dir, "san.ext"), "subjectAltName=IP:127.0.0.1\n");
  openssl(["x509", "-req", "-in", "srv.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
    "-out", "srv.pem", "-days", "1", "-extfile", "san.ext"]);

  server = https.createServer({ key: readFileSync(join(dir, "srv.key")), cert: readFileSync(join(dir, "srv.pem")) },
    (req, res) => {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, auth: req.headers.authorization,
          length: req.headers["content-length"], body });
        res.setHeader("Content-Type", "application/json");
        if (req.method === "POST" && req.url.endsWith("/qemu/202/status/start"))
          return res.end(JSON.stringify({ data: UPID }));
        if (req.method === "GET" && req.url.includes("/tasks/"))
          return res.end(JSON.stringify({ data: { status: "stopped", exitstatus: "OK" } }));
        if (req.method === "GET" && req.url.endsWith("/access/permissions"))
          return res.end(JSON.stringify({ data: { "/vms/202": { "VM.PowerMgmt": 1 } } }));
        // No Content-Length, so nothing says beforehand how much is coming.
        if (req.url.endsWith("/big")) { res.write('{"data":"'); res.write("x".repeat(300 * 1024)); return res.end('"}'); }
        res.statusCode = 404;
        res.end("{}");
      });
    });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  host = "127.0.0.1:" + server.address().port;
});

after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

// What Service.qml's Request does, asynchronously so the server above can answer.
function request(url, options) {
  return new Promise((resolve) => {
    const [shell, ...args] = Transport.curlGet(options && options.maxBytes);
    const child = spawn(shell, args);
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("close", (code) => resolve({ code, response: Transport.parseResponse(out) }));
    child.stdin.end(Transport.curlConfig(TOKEN, url, options));
  });
}

test("a power action is a POST with an empty body and the token header, and returns its task", async () => {
  const before = seen.length;
  const { code, response } = await request(Power.powerUrl(host, "pve", "qemu", 202, "start"),
    { caCert: join(dir, "ca.pem"), method: "POST" });
  assert.equal(code, 0);
  assert.equal(response.ok, true);
  assert.equal(response.data, UPID);
  const sent = seen[before];
  assert.equal(sent.method, "POST");
  assert.equal(sent.url, "/api2/json/nodes/pve/qemu/202/status/start");
  assert.equal(sent.auth, "PVEAPIToken=" + TOKEN);
  assert.equal(sent.length, "0");
  assert.equal(sent.body, "");
});

test("a node action is a POST whose whole body is its one command", async () => {
  const before = seen.length;
  const { code } = await request(Power.nodePowerUrl(host, "pve", "shutdown"),
    { caCert: join(dir, "ca.pem"), method: "POST", body: Power.nodePowerBody("shutdown") });
  assert.equal(code, 0);
  const sent = seen[before];
  assert.equal(sent.method, "POST");
  assert.equal(sent.url, "/api2/json/nodes/pve/status");
  assert.equal(sent.body, "command=shutdown");
});

test("the task is polled at its encoded UPID until Proxmox says it stopped", async () => {
  const before = seen.length;
  const { response } = await request(Power.taskStatusUrl(host, "pve", UPID), { caCert: join(dir, "ca.pem") });
  assert.equal(seen[before].method, "GET");
  assert.equal(seen[before].url, "/api2/json/nodes/pve/tasks/" + encodeURIComponent(UPID) + "/status");
  assert.equal(response.data.status, "stopped");
  assert.equal(response.data.exitstatus, "OK");
});

test("the permissions answer feeds the privilege check", async () => {
  const { response } = await request(Permissions.permissionsUrl(host), { caCert: join(dir, "ca.pem") });
  assert.equal(Permissions.hasPrivilege(response.data, 202, "", "VM.PowerMgmt"), true);
  assert.equal(Permissions.hasPrivilege(response.data, 203, "", "VM.PowerMgmt"), false);
});

test("without the CA, curl refuses before anything reaches the server", async () => {
  const before = seen.length;
  const { code } = await request(Power.powerUrl(host, "pve", "qemu", 202, "start"), { method: "POST" });
  assert.equal(code, 60);
  assert.equal(seen.length, before, "no request, so no token, reached the server");
});

test("an answer over its limit is not read, and one that may be large is", async () => {
  const stopped = await request("https://" + host + "/big", { caCert: join(dir, "ca.pem") });
  assert.ok(stopped.code === 63 || stopped.code === 23, "curl exited " + stopped.code);
  const listed = await request("https://" + host + "/big", { caCert: join(dir, "ca.pem"), maxBytes: Transport.MAX_LIST_BYTES });
  assert.equal(listed.code, 0);
  assert.equal(listed.response.data.length, 300 * 1024);
});
