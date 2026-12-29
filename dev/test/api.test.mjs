import { test } from "node:test";
import assert from "node:assert/strict";
import * as Address from "../../core/address.mjs";
import * as Transport from "../../core/transport.mjs";
import * as Files from "../../core/files.mjs";
import * as Format from "../../core/format.mjs";
import * as NodePage from "../../cluster/node.mjs";
import * as GuestConfig from "../../guest/config.mjs";
import * as Permissions from "../../power/permissions.mjs";
import * as Power from "../../power/power.mjs";
import * as Wake from "../../wake/wake.mjs";
import * as Console from "../../console/console.mjs";
import * as Web from "../../console/web.mjs";
import { plain } from "./load.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";


test("credentials: the line Proxmox prints, on its own", () => {
  const c = Files.parseCredentials("root@pam!omaprox=0f2c-11\n");
  assert.equal(c.token, "root@pam!omaprox=0f2c-11");
  assert.equal(c.error, "");
});

test("credentials: key = value forms, quotes, comments and a pasted prefix", () => {
  const c = Files.parseCredentials([
    "# comment",
    "host = 'pve01.lan'",
    "token: PVEAPIToken=user@pve!t=abc",
  ].join("\n"));
  assert.equal(c.host, "pve01.lan");
  assert.equal(c.token, "user@pve!t=abc");
});

test("credentials: id and secret on separate lines are joined", () => {
  const c = Files.parseCredentials("tokenid = root@pam!x\nsecret = s3cret");
  assert.equal(c.token, "root@pam!x=s3cret");
});

test("credentials: a token without its !name part is reported", () => {
  assert.match(Files.parseCredentials("token = root@pam=abc").error, /!name/);
});

test("host: scheme and port are filled in, an explicit one is kept", () => {
  assert.equal(Address.normalizeHost("pve01.lan"), "https://pve01.lan:8006");
  assert.equal(Address.normalizeHost("https://pve01.lan:443/"), "https://pve01.lan:443");
  assert.equal(Address.normalizeHost("[fd00::1]"), "https://[fd00::1]:8006");
  assert.equal(Address.hostAuthority("https://pve01.lan:8006"), "pve01.lan");
});

test("host label: a name is shortened to its first label, an address never is", () => {
  assert.equal(Address.hostLabel("pve01.home.lan"), "pve01");
  assert.equal(Address.hostLabel("10.0.20.2"), "10.0.20.2");
});

test("hostError: only plainly-a-host HTTPS hosts are usable", () => {
  for (const ok of ["pve01.lan", "10.0.0.1:8006", "https://pve01.lan:8006/", "https://[fd00::1]:8006", ""])
    assert.equal(Address.hostError(ok), "", ok);
  for (const bad of ["http://pve01.lan", "ftp://x", "pve.lan/api2", "user@pve.lan", "https://a@b", "pve.lan?x=1"])
    assert.notEqual(Address.hostError(bad), "", bad);
});

test("validAddress: hostnames and IP literals, never options, lines or markup", () => {
  for (const ok of ["pve01.lan", "10.0.0.5", "10.0.0.5:3390", "win_11", "fd00::5", "[fd00::5]:3389"])
    assert.equal(Address.validAddress(ok), true, ok);
  for (const bad of ["", "-oProxyCommand=sh", "10.0.0.5\n/drive:home,/home/u", "<img src=x>", "a b", "a@b", "a/b", "a'b", ".lan"])
    assert.equal(Address.validAddress(bad), false, JSON.stringify(bad));
});

test("ipLiteral: in-range IPv4 and IPv6 only", () => {
  assert.equal(Address.ipLiteral("192.168.1.9"), true);
  assert.equal(Address.ipLiteral("fd00::12"), true);
  assert.equal(Address.ipLiteral("999.1.1.1"), false);
  assert.equal(Address.ipLiteral("pve01.lan"), false);
});

const agent = (...ips) => ({ result: [
  { name: "lo", "ip-addresses": [{ "ip-address": "127.0.0.1" }] },
  { name: "eth0", "ip-addresses": ips.map((ip) => ({ "ip-address": ip })) },
] });

test("agent address: first routable IP literal; loopback, link-local and junk skipped", () => {
  assert.equal(GuestConfig.readAgentAddress(agent("169.254.1.1", "fe80::1", "10.0.0.8")), "10.0.0.8");
  assert.equal(GuestConfig.readAgentAddress(agent("10.0.0.7\n/drive:home,/home/u", "10.0.0.9")), "10.0.0.9");
  assert.equal(GuestConfig.readAgentAddress(agent("-oProxyCommand=x", "<b>x</b>")), "");
  assert.equal(GuestConfig.readAgentAddress(null), "");
});

test("resolveAddress: override, typed, config, agent, then the name; invalid sources skipped", () => {
  const g = { vmid: 101, name: "win11" };
  const cfg = { address: "10.0.0.2" };
  assert.deepEqual(plain(Console.resolveAddress(g, cfg, "10.0.0.3", { 101: "10.0.0.1" }, {})), { address: "10.0.0.1", known: true });
  assert.deepEqual(plain(Console.resolveAddress(g, cfg, "10.0.0.3", {}, {})), { address: "10.0.0.2", known: true });
  assert.deepEqual(plain(Console.resolveAddress(g, null, "10.0.0.3", {}, {})), { address: "10.0.0.3", known: true });
  assert.deepEqual(plain(Console.resolveAddress(g, cfg, "172.17.0.1", {}, { "pve:8006/101/win11": "10.0.0.4" }, "pve:8006")), { address: "10.0.0.4", known: true },
    "an address typed at the prompt is not overruled by the one it replaced");
  assert.deepEqual(plain(Console.resolveAddress(g, null, "", null, { "pve:8006/101/win11": "10.0.0.4" }, "pve:8006")), { address: "10.0.0.4", known: true });
  assert.deepEqual(plain(Console.resolveAddress(g, null, "", { 101: "x\n/drive:a" }, { "pve:8006/101/win11": "-o" }, "pve:8006")), { address: "win11", known: false });
});

test("a typed address is for one guest of one server, and an old one means asking", () => {
  const stored = Console.parseAddressStore("a:8006/101/web = 10.0.0.1\nb:8006/101/db = 10.0.0.2\n102 = 10.0.0.3\n");
  const on = (server, vmid, name, agent = "", overrides = {}) => plain(Console.resolveAddress({ vmid, name }, null, agent, overrides, stored, server));
  assert.deepEqual(on("a:8006", 101, "web"), { address: "10.0.0.1", known: true });
  assert.deepEqual(on("b:8006", 101, "db"), { address: "10.0.0.2", known: true }, "the same number on another server is another machine");
  assert.deepEqual(on("c:8006", 101, "web"), { address: "web", known: false });
  assert.deepEqual(on("c:8006", 101, "web", "10.0.0.9"), { address: "10.0.0.9", known: true }, "another server's answer is no reason to ask");
  assert.deepEqual(on("a:8006", 101, "new", "10.0.0.9"), { address: "new", known: false }, "a number used again asks");
  assert.deepEqual(on("a:8006", 102, "x"), { address: "x", known: false }, "saved without a server: asks");
  assert.deepEqual(on("a:8006", 102, "x", "", { 102: "10.0.0.5" }), { address: "10.0.0.5", known: true }, "shell.json still decides");
  assert.equal(Address.serverKey("https://PVE.lan/"), "pve.lan:8006");
  assert.equal(Address.serverKey("pve.lan:8006"), "pve.lan:8006");
  assert.equal(Address.serverKey("fd00::1"), "[fd00::1]:8006");
});

test("URLs: node names are encoded, deep links point at the right guest", () => {
  assert.equal(NodePage.nodeStatusUrl("pve", "a/b"), "https://pve:8006/api2/json/nodes/a%2Fb/status");
  assert.equal(GuestConfig.guestStatusUrl("pve", "n1", "qemu", 101), "https://pve:8006/api2/json/nodes/n1/qemu/101/status/current");
  assert.equal(Web.webUiGuestUrl("pve", "lxc", 102), "https://pve:8006/#v1:0:=lxc%2F102");
});

test("web pages: host:port is a destination, other schemes are refused", () => {
  assert.equal(Web.normalizeWebUrl("nas.lan:5000"), "https://nas.lan:5000");
  assert.equal(Web.normalizeWebUrl("http://router.lan"), "http://router.lan");
  assert.equal(Web.normalizeWebUrl("javascript:alert(1)"), "");
  assert.equal(Web.normalizeWebUrl("file:///etc/passwd"), "");
  assert.equal(Web.normalizeWebUrl("-"), "");
  assert.equal(Web.guestWebUrl("pve", { type: "qemu", vmid: 5 }, ""), "https://pve:8006/#v1:0:=qemu%2F5");
});

test("curl config: HTTPS only, always verified, values quoted", () => {
  const cfg = Transport.curlConfig('u@pam!t=1"x', 'https://pve:8006/a"\nb', { caCert: "/ca dir/c\"a.pem" });
  assert.match(cfg, /^proto = "=https"$/m);
  assert.doesNotMatch(cfg, /insecure/);
  assert.match(cfg, /^cacert = "\/ca dir\/c\\"a\.pem"$/m);
  assert.match(cfg, /^header = "Authorization: PVEAPIToken=u@pam!t=1\\"x"$/m);
  // The line break in the URL is dropped, so it cannot start an option of its own.
  assert.match(cfg, /^url = "https:\/\/pve:8006\/a\\"b"$/m);
  assert.doesNotMatch(Transport.curlConfig("t", "https://x", {}), /^cacert/m);
});

test("curl command: -q comes first, so ~/.curlrc is never read", () => {
  const [shell, flag, script] = Transport.curlGet();
  assert.equal(shell, "bash");
  assert.equal(flag, "-c");
  assert.equal(script, 'set -o pipefail; curl -q -K - | head -c "$1"');
});

test("responses: data, auth failures, errors and garbage all come back in one shape", () => {
  assert.deepEqual(plain(Transport.parseResponse('{"data":[1]}\n200')), { ok: true, auth: false, status: 200, data: [1], error: "" });
  assert.equal(Transport.parseResponse("\n401").auth, true);
  assert.match(Transport.parseResponse("\n403").error, /permission/);
  assert.equal(Transport.parseResponse('{"errors":{"vmid":"bad"}}\n400').error, "vmid: bad");
  assert.equal(Transport.parseResponse("<html>\n502").error, "HTTP 502");
  assert.equal(Transport.parseResponse("not json").error, "unparseable response");
});

test("config: Windows only for w* QEMU ostypes; a container's static address", () => {
  assert.equal(GuestConfig.readConfig("qemu", { ostype: "win11" }).windows, true);
  assert.equal(GuestConfig.readConfig("qemu", { ostype: "l26" }).windows, false);
  assert.equal(GuestConfig.readConfig("lxc", { ostype: "win11" }).windows, false);
  assert.equal(GuestConfig.readConfig("lxc", { net0: "name=eth0,bridge=vmbr0,ip=10.0.0.20/24,gw=10.0.0.1" }).address, "10.0.0.20");
  assert.equal(GuestConfig.readConfig("lxc", { net0: "name=eth0,ip=dhcp" }).address, "");
  assert.equal(GuestConfig.readConfig("qemu", { agent: "enabled=1,fstrim_cloned_disks=1" }).agent, true);
  assert.equal(GuestConfig.osLabel("qemu", "win10"), "Windows 10");
  assert.equal(GuestConfig.osLabel("lxc", "debian"), "Debian");
});

test("address store: key = value lines, comments and junk ignored", () => {
  assert.deepEqual(plain(Console.parseAddressStore("pve.lan:8006/101/web = 10.0.0.5\n[fd00::1]:8006/7/a.b-c=x\na/b/c = d\n/1/x = y\n")),
    { "pve.lan:8006/101/web": "10.0.0.5", "[fd00::1]:8006/7/a.b-c": "x" });
  assert.deepEqual(plain(Console.parseAddressStore("# x\n101 = 10.0.0.5\nnot a line\n102=host.lan\n")), { 101: "10.0.0.5", 102: "host.lan" });
});

test("command templates: each value quoted for where it sits, unknown placeholders kept", () => {
  const out = Console.renderCommand("ssh {guestUser}@{address} {nope} \"{name}\" 'pct enter {vmid}'",
    { guestUser: "ro'ot", address: "10.0.0.5", name: "win11", vmid: 101 });
  assert.equal(out.error, "");
  assert.equal(out.script, "ssh 'ro'\\''ot'@'10.0.0.5' {nope} \"win11\" 'pct enter 101'");
  assert.equal(Console.renderCommand("x {rdpUser}", {}).script, "x ''");
  assert.notEqual(Console.renderCommand("x {name}", { name: "; rm -rf ~" }).error, "");
  assert.equal(Console.shellQuote("it's"), "'it'\\''s'");
});

test("local files: one stat for all of them, parsed by path; FIFOs and garbage are not regular files", () => {
  const cmd = plain(Files.statCommand(["/a b/token", "-odd"]));
  assert.deepEqual(cmd.slice(0, 4), ["env", "LC_ALL=C", "stat", "-L"], "%F is translated, so stat runs in the C locale");
  assert.deepEqual(cmd.slice(-3), ["--", "/a b/token", "-odd"], "paths after --");
  const parsed = Files.parseFileStat([
    "/a b/token\u001fregular file\u001f120\u001f1796.5\u001f77\u001f600",
    "/x/ca\u001fregular empty file\u001f0\u001f1.0\u001f8\u001f644",
    "/x/fifo\u001ffifo\u001f0\u001f1.0\u001f9\u001f644",
    "not a stat line", "/x/bad\u001fregular file\u001f-3\u001f1\u001f1\u001f644", "",
  ].join("\n"));
  assert.deepEqual(Object.keys(parsed).sort(), ["/a b/token", "/x/ca", "/x/fifo"]);
  assert.equal(parsed["/a b/token"].regular, true);
  assert.equal(parsed["/a b/token"].mode, 0o600);
  assert.equal(parsed["/x/ca"].regular, true);
  assert.equal(parsed["/x/fifo"].regular, false);
});

test("local files: a real stat reads a regular file as one under a translated locale", () => {
  const dir = mkdtempSync(join(tmpdir(), "omaprox-locale-"));
  const file = join(dir, "token");
  writeFileSync(file, "host = pve\n");
  const cmd = Files.statCommand([file]);
  // A system without the locale falls back to C and passes either way; one with
  // it (fr_FR prints "fichier" for %F) is the case this guards.
  const env = { ...process.env, LANG: "fr_FR.UTF-8", LC_ALL: "fr_FR.UTF-8" };
  const out = spawnSync(cmd[0], cmd.slice(1), { encoding: "utf8", env });
  assert.equal(Files.parseFileStat(out.stdout)[file]?.regular, true);
  rmSync(dir, { recursive: true, force: true });
});

// GNU gettext honours LANGUAGE under any locale but C, so stat's file types can
// be translated without a translated locale installed, only coreutils' own
// catalogue. Each language is tried until one actually translates %F; if none
// does on this machine, the test says so instead of passing on nothing.
function translatingEnv(file) {
  for (const lang of ["C.UTF-8", "en_US.UTF-8"]) {
    for (const language of ["fr", "de", "es", "pt_BR", "ja"]) {
      const env = { ...process.env, LC_ALL: "", LANG: lang, LANGUAGE: language };
      const raw = spawnSync("stat", ["-L", "--printf=%F", "--", file], { encoding: "utf8", env });
      if (raw.status === 0 && raw.stdout !== "regular file") return { env, word: raw.stdout };
    }
  }
  return null;
}

test("local files: a translated system still has its files read as files", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "omaprox-language-"));
  const file = join(dir, "token");
  writeFileSync(file, "host = pve\n");
  const found = translatingEnv(file);
  if (!found) {
    rmSync(dir, { recursive: true, force: true });
    t.skip("no translated coreutils catalogue on this machine");
    return;
  }
  const cmd = Files.statCommand([file]);
  const out = spawnSync(cmd[0], cmd.slice(1), { encoding: "utf8", env: found.env });
  rmSync(dir, { recursive: true, force: true });
  assert.equal(Files.parseFileStat(out.stdout)[file]?.regular, true,
    "stat called a regular file " + JSON.stringify(found.word) + " and the plugin did not recognise it");
});

test("local files: a real stat notices a rewrite by rename, and reads stop at the cap", () => {
  const dir = mkdtempSync(join(tmpdir(), "omaprox-files-"));
  const file = join(dir, "store");
  writeFileSync(file, "101 = 10.0.0.5\n");
  const stat = () => {
    const cmd = Files.statCommand([file, join(dir, "missing")]);
    return Files.parseFileStat(spawnSync(cmd[0], cmd.slice(1), { encoding: "utf8" }).stdout);
  };
  const first = stat();
  assert.equal(first[join(dir, "missing")], undefined, "a missing file has no entry");
  writeFileSync(join(dir, "store.new"), "101 = 10.0.0.5\n");
  renameSync(join(dir, "store.new"), file);
  assert.notEqual(stat()[file].signature, first[file].signature, "same size, new inode");
  writeFileSync(file, "x".repeat(10000));
  const read = Files.boundedRead(file, 4096);
  const out = spawnSync(read[0], read.slice(1), { encoding: "utf8" });
  assert.equal(out.stdout.length, 4097, "max + 1 bytes, so over the cap shows");
  assert.equal(Files.utf8Length("é"), 2);
  rmSync(dir, { recursive: true, force: true });
});

test("permissions: the guest's own entry is authoritative, even when empty", () => {
  const perms = { "/vms": { "VM.PowerMgmt": 1 }, "/vms/101": { "VM.PowerMgmt": 0 }, "/vms/102": {} };
  assert.equal(Permissions.hasPrivilege(perms, 101, "", "VM.PowerMgmt"), true, "held at its own path, propagate bit aside");
  assert.equal(Permissions.hasPrivilege(perms, 102, "", "VM.PowerMgmt"), false, "an empty own entry means none (NoAccess)");
  assert.equal(Permissions.hasPrivilege(perms, 103, "", "VM.PowerMgmt"), true, "inherited from /vms");
});

test("permissions: only propagating entries above the guest count", () => {
  assert.equal(Permissions.hasPrivilege({ "/vms": { "VM.PowerMgmt": 0 } }, 5, "", "VM.PowerMgmt"), false);
  assert.equal(Permissions.hasPrivilege({ "/": { "VM.PowerMgmt": 1 } }, 5, "", "VM.PowerMgmt"), true);
  assert.equal(Permissions.hasPrivilege({ "/": { "VM.PowerMgmt": true } }, 5, "", "VM.PowerMgmt"), true);
  assert.equal(Permissions.hasPrivilege({ "/pool/lab": { "VM.PowerMgmt": 1 } }, 5, "lab", "VM.PowerMgmt"), true);
  assert.equal(Permissions.hasPrivilege({ "/pool/lab": { "VM.PowerMgmt": 1 } }, 5, "", "VM.PowerMgmt"), false, "not in the pool");
  assert.equal(Permissions.hasPrivilege({ "/vms": { "VM.Audit": 1 } }, 5, "", "VM.PowerMgmt"), false, "PVEAuditor alone");
  assert.equal(Permissions.hasPrivilege(null, 5, "", "VM.PowerMgmt"), false);
});

test("permissions: one guest's exact answer, as Proxmox works it out", () => {
  assert.equal(Permissions.permissionsUrl("pve", Permissions.guestPath(100)), "https://pve:8006/api2/json/access/permissions?path=%2Fvms%2F100");
  // The number is the propagate flag: 0 still means the privilege is held.
  assert.equal(Permissions.holdsAt({ "/vms/100": { "VM.PowerMgmt": 0 } }, Permissions.guestPath(100), "VM.PowerMgmt"), true);
  // What a PVEAuditor token gets back, measured.
  const auditor = { "/vms/100": { "VM.Audit": 1, "Sys.Audit": 1, "Datastore.Audit": 1 } };
  assert.equal(Permissions.holdsAt(auditor, Permissions.guestPath(100), "VM.PowerMgmt"), false);
  // NoAccess on the guest: Proxmox leaves the path out. The list can only
  // guess from /vms; the exact answer is a plain no.
  assert.equal(Permissions.hasPrivilege({ "/vms": { "VM.PowerMgmt": 1 } }, 100, "", "VM.PowerMgmt"), true);
  assert.equal(Permissions.holdsAt({}, Permissions.guestPath(100), "VM.PowerMgmt"), false);
  assert.equal(Permissions.holdsAt({ "/vms/101": { "VM.PowerMgmt": 1 } }, Permissions.guestPath(100), "VM.PowerMgmt"), false, "another guest");
  for (const bad of [null, undefined, [], "x", { "/vms/100": "VM.PowerMgmt" }, { "/vms/100": null }])
    assert.equal(Permissions.holdsAt(bad, Permissions.guestPath(100), "VM.PowerMgmt"), false, JSON.stringify(bad));
  assert.equal(Permissions.holdsAt({ "/vms/100": { toString: 1 } }, Permissions.guestPath(100), "constructor"), false);
});

test("permissions: a node's power is a privilege of its own, on its own path", () => {
  assert.equal(Permissions.permissionsUrl("pve", Permissions.nodePath("pve")),
    "https://pve:8006/api2/json/access/permissions?path=%2Fnodes%2Fpve");
  const host = { "/nodes/pve": { "Sys.Audit": 1, "Sys.PowerMgmt": 1 } };
  assert.equal(Permissions.holdsAt(host, Permissions.nodePath("pve"), "Sys.PowerMgmt"), true);
  assert.equal(Permissions.holdsAt(host, Permissions.nodePath("pve2"), "Sys.PowerMgmt"), false, "another node");
  // What a token that may power every guest gets back about the node.
  assert.equal(Permissions.holdsAt({ "/nodes/pve": { "Sys.Audit": 1 } }, Permissions.nodePath("pve"), "Sys.PowerMgmt"), false);
});

test("node power: two commands, two fixed bodies, and only on a plain node name", () => {
  assert.equal(Power.nodePowerUrl("pve.lan", "pve", "reboot"), "https://pve.lan:8006/api2/json/nodes/pve/status");
  assert.equal(Power.nodePowerBody("reboot"), "command=reboot");
  assert.equal(Power.nodePowerBody("shutdown"), "command=shutdown");
  for (const bad of ["start", "suspend", "stopall", "reboot&x=1", "constructor", "__proto__", ""]) {
    assert.equal(Power.nodePowerBody(bad), "", bad);
    assert.equal(Power.nodePowerUrl("pve.lan", "pve", bad), "", bad);
  }
  for (const node of ["..", "a/b", "-x", "pve x", ""])
    assert.equal(Power.nodePowerUrl("pve.lan", node, "reboot"), "", JSON.stringify(node));
  assert.match(Transport.curlConfig("t", "https://pve/x", { method: "POST", body: Power.nodePowerBody("reboot") }),
    /^data = "command=reboot"$/m);
});

test("power URLs: only known actions on plain guests become URLs", () => {
  assert.equal(Power.powerUrl("pve", "n1", "qemu", 202, "start"), "https://pve:8006/api2/json/nodes/n1/qemu/202/status/start");
  assert.equal(Power.powerUrl("pve", "n_1.lan", "lxc", "105", "shutdown"), "https://pve:8006/api2/json/nodes/n_1.lan/lxc/105/status/shutdown");
  // A node that is not a plain name gets no URL at all, encoded or not.
  assert.equal(Power.powerUrl("pve", "n 1", "lxc", "105", "shutdown"), "");
  for (const bad of ["delete", "stop", "constructor", "__proto__", "start/../../x", ""])
    assert.equal(Power.powerUrl("pve", "n1", "qemu", 202, bad), "", bad);
  assert.equal(Power.powerUrl("pve", "n1", "storage", 202, "start"), "");
  assert.equal(Power.powerUrl("pve", "n1", "qemu", "202/../1", "start"), "");
  assert.equal(Permissions.permissionsUrl("pve"), "https://pve:8006/api2/json/access/permissions");
  assert.equal(Power.taskStatusUrl("pve", "n1", "UPID:n1:0001:qmstart:202:root@pam!t:"),
    "https://pve:8006/api2/json/nodes/n1/tasks/UPID%3An1%3A0001%3Aqmstart%3A202%3Aroot%40pam!t%3A/status");
});

test("curl config: a POST has an empty body; a GET has no method line", () => {
  const post = Transport.curlConfig("t", "https://pve/x", { method: "POST" });
  assert.match(post, /^request = "POST"$/m);
  assert.match(post, /^data = ""$/m);
  assert.match(post, /^proto = "=https"$/m);
  assert.doesNotMatch(Transport.curlConfig("t", "https://pve/x", {}), /^(request|data) =/m);
});

test("power: a task id is followed only if it is a UPID for the node the action went to", () => {
  const ok = "UPID:pve:00253A31:0B8AD0A6:66C4F1F3:qmstart:100:root@pam!omaprox:";
  assert.equal(Power.validUpid(ok, "pve"), true);
  assert.equal(Power.validUpid(ok, "pve2"), false, "another node's task");
  for (const bad of ["", null, 42, "UPID:pve:1:2:3:qmstart:100:root@pam", "UPID:pve:00:00:00:qm/start:100:root@pam:",
    "UPID:pve:00:00:00:qmstart:../..:root@pam:", "UPID:pve:zz:00:00:qmstart:100:root@pam:", "x".repeat(300),
    "UPID:pve:00:00:00:qmstart:100:root@pam:extra:", "UPID:pve:00:00:00:qmstart:100:root pam:"]) {
    assert.equal(Power.validUpid(bad, "pve"), false, JSON.stringify(bad));
  }
  assert.equal(Power.validUpid(ok.replace(":pve:", ":..:"), ".."), false, "the node itself must be a plain name");
});

test("power: a node that is not a plain name gets no URL", () => {
  assert.notEqual(Power.powerUrl("pve.lan", "pve", "qemu", 101, "start"), "");
  for (const node of ["..", ".", "a/b", "pve%2f..", "-x", "pve x", ""]) {
    assert.equal(Power.powerUrl("pve.lan", node, "qemu", 101, "start"), "", JSON.stringify(node));
  }
});

test("wake: the address comes from the answering node's own field, and only an address does", () => {
  assert.equal(Address.hostName("https://pve.lan:8006/"), "pve.lan");
  assert.equal(Address.hostName("192.168.1.9"), "192.168.1.9");
  assert.equal(Wake.nodeWakeUrl("pve", "n1"), "https://pve:8006/api2/json/nodes/n1/config?property=wakeonlan");
  assert.equal(Wake.nodeWakeUrl("pve", ".."), "");
  assert.equal(Wake.answeringNode([{ type: "cluster", name: "lab" }, { type: "node", name: "a", local: 0 },
    { type: "node", name: "b", local: 1 }]), "b");
  for (const bad of [null, {}, [], [null], [{ type: "node", name: "../x", local: 1 }]])
    assert.equal(Wake.answeringNode(bad), "", JSON.stringify(bad));
  const mac = "a1:b2:c3:00:00:01";
  assert.equal(Wake.wakeAddress({ wakeonlan: "A1:B2:C3:00:00:01" }), mac);
  assert.equal(Wake.wakeAddress({ wakeonlan: "bind-interface=vmbr0,mac=" + mac + ",broadcast-address=10.0.0.255" }), mac);
  for (const bad of [null, {}, { wakeonlan: "" }, { wakeonlan: "$(id)" }, { wakeonlan: mac + ":02" }, { wakeonlan: mac + "\nx" }])
    assert.equal(Wake.wakeAddress(bad), "", JSON.stringify(bad));
});

test("wake: the store reads back what the helper writes, and skips what is not that", () => {
  const store = Wake.parseWakeStore("# note\npve.lan = A1:B2:C3:00:00:01 pve\n10.0.0.9 = nonsense pve\n10.0.0.8 = a1:b2:c3:00:00:02 a/b\n");
  assert.deepEqual(plain(store), { "pve.lan": { mac: "a1:b2:c3:00:00:01", name: "pve" } });
  assert.equal(store["constructor"], undefined);
});

test("hosts: a bare IPv6 address gets its brackets", () => {
  assert.equal(Address.apiBase("fd00::1"), "https://[fd00::1]:8006/api2/json");
  assert.equal(Address.apiBase("https://[fd00::1]:8443/"), "https://[fd00::1]:8443/api2/json");
  assert.equal(Address.hostAuthority("fd00::1"), "[fd00::1]");
  assert.equal(Address.hostError("fd00::1"), "");
  assert.equal(Address.apiBase("pve.lan:8443"), "https://pve.lan:8443/api2/json");
});

test("responses: a long error message is cut and cleaned", () => {
  const long = Transport.parseResponse(JSON.stringify({ message: "x\u001b]52;" + "y".repeat(5e6) }) + "\n500").error;
  assert.equal(long.length, 255);
  assert.doesNotMatch(long, /[\u0000-\u001f]/);
});

test("power: a task of any user Proxmox allows is followed", () => {
  const task = (user) => Power.validUpid("UPID:pve:0001:0002:0003:qmstart:101:" + user + ":", "pve");
  for (const user of ["john+pve@ldap!omaprox", "jöhn@ad!omaprox", "o'neil@ad!x", "root@pam!omaprox"]) assert.equal(task(user), true, user);
  for (const user of ["a b@pam", "a/b@pam", "a\n@pam", "a\u0007@pam", ""]) assert.equal(task(user), false, JSON.stringify(user));
});

test("guest agent: no address that means this computer, however it is written", () => {
  const says = (ip) => GuestConfig.readAgentAddress({ result: [{ name: "eth0", "ip-addresses": [{ "ip-address": ip }] }] });
  for (const ip of ["0.0.0.0", "127.0.0.1", "::", "::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1", "169.254.1.1", "fe80::1", "FEBF::1"]) assert.equal(says(ip), "", ip);
  for (const ip of ["10.0.0.5", "fd00::1", "2001:db8::1", "::ffff:10.0.0.5"]) assert.equal(says(ip), ip);
});

test("guest config: an OS type that is not one is still text", () => {
  for (const t of ["constructor", "__proto__", "toString"]) assert.equal(typeof GuestConfig.readConfig("lxc", { ostype: t }).osLabel, "string", t);
  assert.ok(GuestConfig.readConfig("lxc", { ostype: "x".repeat(5e6), features: "y".repeat(5e6) }).features.length <= Format.MAX_TEXT);
});

test("settings: ~ in a path means the home folder", () => {
  assert.equal(Files.expandHome("~/pve/token", "/home/me"), "/home/me/pve/token");
  for (const p of ["/etc/~/x", "~other/x", "", "a/~"]) assert.equal(Files.expandHome(p, "/home/me"), p);
});

test("answers: a field of the wrong shape is nothing, and never takes the answer with it", () => {
  const odd = JSON.parse('{"toString": null, "valueOf": null}');
  for (const v of [odd, [odd], null, undefined, {}, []]) assert.deepEqual([Format.textOf(v), Format.numberOf(v), Format.cleanText(v)], ["", 0, ""]);
  assert.deepEqual([Format.textOf(7), Format.numberOf("7"), Format.numberOf("1e999")], ["7", 7, 0]);
  assert.equal(Transport.parseResponse(JSON.stringify({ errors: { vmid: odd } }) + "\n400").error, "vmid: ");
  assert.equal(GuestConfig.readAgentAddress({ result: [null, odd, { name: odd, "ip-addresses": [null, odd, { "ip-address": odd }, { "ip-address": "10.0.0.5" }] }] }), "10.0.0.5");
  assert.equal(GuestConfig.readConfig("qemu", { ostype: odd, agent: odd, onboot: odd, cores: odd }).osLabel, "vm");
  assert.equal(Wake.wakeAddress({ wakeonlan: odd }) + Wake.answeringNode([{ type: "node", local: 1, name: odd }]), "");
});

test("answers: only the two lists that grow with the cluster may be large", () => {
  assert.match(Transport.curlConfig("t", "https://pve/x", {}), /^max-filesize = 262144$/m);
  assert.deepEqual(Transport.curlGet().slice(3), ["_", "262144"]);
  assert.match(Transport.curlConfig("t", "https://pve/x", { maxBytes: Transport.MAX_LIST_BYTES }), /^max-filesize = 2097152$/m);
  assert.deepEqual(Transport.curlGet(Transport.MAX_LIST_BYTES).slice(3), ["_", "2097152"]);
});

test("consoles: a VM without a name opens, one with an unsafe name still does not", () => {
  const opens = (name) => Console.consoleValueError({ vmid: 105, node: "pve", name: Console.consoleName({ vmid: 105, name }),
    address: Console.resolveAddress({ vmid: 105, name }, null, "", {}, {}).address });
  assert.equal(opens("VM 105"), "", "what Proxmox calls it");
  assert.equal(opens("vm 105"), "", "what splitResources calls it");
  assert.equal(Console.consoleName({ vmid: 105, name: "VM 105" }), "vm105");
  assert.equal(Console.consoleName({ vmid: 105, name: "web-01" }), "web-01");
  for (const name of ["VM 106", "VM 105; id", "VM  105", "a b"]) assert.notEqual(opens(name), "", name);
});
