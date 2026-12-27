// Desktop messages: what is news, and all that is not.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Cluster from "../../cluster/cluster.mjs";
import * as Notify from "../../notify/notify.mjs";
import { plain } from "./load.mjs";

const g = (vmid, status, over) => ({ vmid, name: "g" + vmid, node: "pve1", type: "lxc", status, lock: "", template: false, ...over });
const n = (name, status = "online") => ({ kind: "node", name, status });
const s = (over) => ({ key: "storage/pve1/hdd", name: "hdd", node: "pve1", shared: false, disk: 87e9, maxdisk: 100e9, ...over });

// Feeds answers ten seconds apart and collects the names that were news.
function run(answers, { step = 10000, from = 1e12, expected = {} } = {}) {
  let last = null, now = from;
  const told = [];
  for (const a of answers) {
    now += a.wait || step;
    const seen = Notify.compare(last, { guests: a.guests || [], nodes: a.nodes || [], storages: a.storages || [], full: a.full || {}, expected: a.expected || expected, now, maxGapMs: 60000 });
    last = seen.next;
    told.push(seen.news.map((x) => x.name).join(","));
  }
  return told;
}
const on = { guests: [g(1, "running")] }, off = { guests: [g(1, "stopped")] };

test("notify: a guest that stops is news on the second answer that says so, and once", () => {
  assert.deepEqual(run([on, off, off, off]), ["", "", "g1", ""]);
  assert.deepEqual(run([on, off, on, on]), ["", "", "", ""], "a reboot caught in the middle");
  assert.deepEqual(run([off, off, off]), ["", "", ""], "off from the start");
  assert.deepEqual(run([on, { guests: [] }, { guests: [] }]), ["", "", ""], "deleted, or moved out of sight");
  assert.deepEqual(run([{ guests: [g(1, "running", { template: true })] }, { guests: [g(1, "stopped", { template: true })] }, { guests: [g(1, "stopped", { template: true })] }]), ["", "", ""]);
});

test("notify: one that keeps crashing is told once in ten minutes", () => {
  const crash = [on, off, off];
  assert.deepEqual(run([...crash, ...crash, ...crash]).filter(Boolean), ["g1"]);
  assert.deepEqual(run([...crash, ...Array(60).fill(on), off, off]).filter(Boolean), ["g1", "g1"]);
});

test("notify: what was turned off from the panel is not news, nor are guests of a host that was", () => {
  const expected = { "lxc/1": 1e12 };
  assert.deepEqual(run([on, off, off], { expected }), ["", "", ""]);
  assert.deepEqual(run([on, off, off], { expected: { "node/pve1": 1e12 } }), ["", "", ""]);
  assert.deepEqual(run([on, off, off], { expected: { "lxc/2": 1e12, "node/pve2": 1e12 } }), ["", "", "g1"]);
  assert.deepEqual(run([on, off, off], { expected: { "lxc/1": 1e12 - Notify.EXPECTED_MS } }), ["", "", "g1"], "an hour ago explains nothing");
});

test("notify: once it has come up again, what was done to it before explains nothing", () => {
  const up = (uptime) => ({ guests: [g(1, "running", { uptime })] }), expected = { "lxc/1": 1e12 };
  assert.deepEqual(run([up(500), off, off, up(5), up(15), off, off], { expected }), ["", "", "", "", "", "", "g1"], "shut down from here, started, and crashed");
  assert.deepEqual(run([up(500), up(510), up(4), up(14), off, off], { expected }), ["", "", "", "", "", "g1"], "a restart too quick to be seen");
  assert.deepEqual(run([up(500), up(510), up(520), off, off], { expected }), ["", "", "", "", ""], "a shutdown that takes its time");
  assert.deepEqual(run([up(500), up(510), off, off], { expected: { "node/pve1": 1e12 } }), ["", "", "", ""]);
  assert.deepEqual(run([up(500), off, off, up(5), off, off], { expected: { "node/pve1": 1e12 } }).at(-1), "g1", "after its host was restarted");
});

test("notify: a server that makes up guests is not listened to for long", () => {
  let last = null, now = 1e12, told = 0, most = 0;
  for (let i = 0; i < 90; i++) {
    const guests = (n, status) => Array.from({ length: 2000 }, (_, k) => g(n * 2000 + k, status));
    for (const status of ["running", "stopped", "stopped"]) { now += 1000; const seen = Notify.compare(last, { guests: guests(i, status), nodes: [], storages: [], full: {}, expected: {}, now, maxGapMs: 60000 }); last = seen.next; told += seen.news.length; }
    most = Math.max(most, Object.keys(last.told).length);
  }
  assert.deepEqual([told, most], [Notify.MAX_TOLD, Notify.MAX_TOLD]);
});

test("notify: nothing about what happened while nobody was asking", () => {
  assert.deepEqual(run([on, { ...off, wait: 3600000 }, off, off]), ["", "", "", ""], "asleep, locked or away");
  assert.deepEqual(run([on, on, { ...off, wait: 59000 }, off]), ["", "", "", "g1"]);
});

test("notify: a backup or a move is waited out, a pause is not a stop", () => {
  const locked = { guests: [g(1, "stopped", { lock: "backup" })] };
  assert.deepEqual(run([on, locked, locked, locked, on]), ["", "", "", "", ""]);
  assert.deepEqual(run([on, locked, off, off]), ["", "", "", "g1"], "still off when it is over");
  assert.deepEqual(run([on, { guests: [g(1, "paused")] }, { guests: [g(1, "unknown")] }, off, off]), ["", "", "", "", "g1"]);
});

test("notify: hosts and storage", () => {
  assert.deepEqual(run([{ nodes: [n("a"), n("b")] }, { nodes: [n("a"), n("b", "offline")] }, { nodes: [n("a"), n("b", "offline")] }]), ["", "", "b"]);
  const fine = { storages: [s()] }, full = { storages: [s()], full: { "storage/pve1/hdd": true } };
  assert.deepEqual(run([fine, full, full]), ["", "hdd", ""], "over the line");
  assert.deepEqual(run([full, full]), ["", ""], "full since before");
});

test("notify: the words, one message a kind however many there are", () => {
  const news = (kind, count) => Array.from({ length: count }, (_, i) => ({ kind, name: "x" + i, detail: "Container " + i + " on pve" }));
  assert.deepEqual(plain(Notify.messages(news("guest", 1))), [{ headline: "Stopped: x0", body: "Container 0 on pve is no longer running." }]);
  assert.deepEqual(plain(Notify.messages(news("guest", 7))), [{ headline: "Stopped: 7 guests", body: "No longer running: x0, x1, x2, x3, x4 and 2 more" }]);
  assert.equal(Notify.messages([...news("guest", 500), ...news("node", 9), ...news("storage", 3), ...news("host", 1)]).length, 4);
  assert.deepEqual(plain(Notify.messages([])), []);
});

test("notify: a name from the server is text and stays in its place", () => {
  for (const name of ["--exec", "-u", "<b>x</b><img src=file:///etc/passwd>", "&lt;", "x".repeat(5000), "https://evil.example/x", "http:\\\\evil", "\"onclick=\""]) {
    for (const kind of ["guest", "node", "storage", "host"]) for (const many of [1, 3]) {
      const [m] = Notify.messages(Array.from({ length: many }, () => ({ kind, name, detail: (kind === "storage" ? "87% used on " : "Container 1 on ") + name })));
      const c = Notify.command(m);
      assert.match(m.headline, /^[A-Z][a-z ]+: /); assert.doesNotMatch(m.body, /^-/);
      assert.doesNotMatch(m.headline + m.body, /[<>&"]|:\/|\/\//);
      assert.ok(m.headline.length + m.body.length < 600);
      assert.deepEqual(plain(c.slice(-4)), ["--exec", "omarchy-shell", "io.github.andressm415.omaprox", "open"]);
      assert.equal(c.length, 15);
    }
  }
});

test("the cluster answer: storages, a shared one once, and only what is there", () => {
  const raw = [{ type: "storage", storage: "local", node: "a", status: "available", disk: 1, maxdisk: 10 }, { type: "storage", storage: "local", node: "b", status: "available", disk: 1, maxdisk: 10 },
    { type: "storage", storage: "nas", node: "a", status: "available", shared: 1, disk: 9, maxdisk: 10 }, { type: "storage", storage: "nas", node: "b", status: "available", shared: 1, disk: 9, maxdisk: 10 },
    { type: "storage", storage: "gone", node: "a", status: "unknown", disk: 0, maxdisk: 0 }, { type: "storage", storage: "../x", node: "a", status: "available", disk: 1, maxdisk: 2 }];
  assert.deepEqual(plain(Cluster.splitResources(raw, {}).storages.map((x) => x.key)), ["storage/a/local", "storage/b/local", "storage/nas"]);
  const twice = [...raw, ...raw, { type: "node", node: "a", status: "online" }, { type: "node", node: "b" }, { type: "node", node: "a", status: "offline" }];
  assert.deepEqual([plain(Cluster.splitResources(twice, {}).storages.map((x) => x.key)), plain(Cluster.splitResources(twice, {}).nodes.map((x) => x.name))], [["storage/a/local", "storage/b/local", "storage/nas"], ["a", "b"]]);
  const many = Array.from({ length: 5000 }, (_, i) => ({ type: "storage", storage: "s" + i, node: "a", status: "available", disk: 1, maxdisk: 2 }));
  assert.equal(Cluster.splitResources(many, {}).storages.length, Cluster.MAX_STORAGES);
});
