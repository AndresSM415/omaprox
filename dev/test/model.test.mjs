import { test } from "node:test";
import assert from "node:assert/strict";
import * as Format from "../../core/format.mjs";
import * as Rows from "../../core/rows.mjs";
import * as Cluster from "../../cluster/cluster.mjs";
import * as Health from "../../cluster/health.mjs";
import * as GuestPage from "../../guest/page.mjs";
import * as Power from "../../power/power.mjs";
import * as Views from "../../views.mjs";
import { plain } from "./load.mjs";


const thresholds = { memWarn: 0.9, memClear: 0.84 };

function guest(over) {
  return Object.assign({
    vmid: 100, name: "g", node: "pve", type: "lxc", status: "running", lock: "",
    hastate: "", template: false, cpu: 0.05, maxcpu: 2, mem: 1e9, maxmem: 4e9,
    disk: 1e9, maxdisk: 8e9, uptime: 3600, netin: 0, netout: 0,
  }, over);
}

function node(over) {
  return Object.assign({
    kind: "node", name: "pve", status: "online", cpu: 0.1, maxcpu: 8,
    mem: 8e9, maxmem: 32e9, disk: 1e10, maxdisk: 1e11, uptime: 86400,
  }, over);
}

function state(over) {
  return Object.assign({ guests: [], nodes: [], configs: {}, thresholds, alarmMemo: {}, filter: "" }, over);
}

test("formatting: compact and long forms", () => {
  assert.equal(Format.shortBytes(0), "0");
  assert.equal(Format.shortBytes(1536), "1.5K");
  assert.equal(Format.formatBytes(10 * 1024 ** 3), "10.0 GB");
  assert.equal(Format.formatPercent(0), "0%");
  assert.equal(Format.formatPercent(0.051), "5.1%");
  assert.equal(Format.formatPercent(0.5), "50%");
  assert.equal(Format.formatPercent(-1), "—");
  assert.equal(Format.formatUptime(42 * 86400), "42d");
  assert.equal(Format.formatUptime(3 * 3600 + 120), "3h 2m");
  assert.equal(Format.formatUptimeLong(0), "—");
  assert.equal(Format.formatUptimeLong(86400 + 60), "1d 1m");
});

test("memory: a VM sitting at its ceiling has no balloon driver, so it reports nothing", () => {
  assert.equal(Health.memoryReported({ type: "lxc", mem: 4, maxmem: 4 }), true);
  assert.equal(Health.memoryReported({ type: "qemu", mem: 4e9, maxmem: 4e9 }), false);
  assert.equal(Health.memoryReported({ type: "qemu", mem: 2e9, maxmem: 4e9 }), true);
  assert.equal(Health.memoryReported({ type: "qemu", mem: 0, maxmem: 0 }), false);
});

test("health: running, HA error, memory pressure, stopped with autostart", () => {
  assert.equal(Health.guestHealth(guest(), null, thresholds, false).alarming, false);
  assert.equal(Health.guestHealth(guest({ hastate: "error" }), null, thresholds, false).reason, "HA error");
  const full = Health.guestHealth(guest({ mem: 3.8e9 }), null, thresholds, false);
  assert.equal(full.alarming, true);
  assert.match(full.reason, /memory/);
  assert.equal(Health.guestHealth(guest({ type: "qemu", mem: 4e9 }), null, thresholds, false).alarming, false,
    "a VM without a balloon driver must not alarm");
  assert.equal(Health.guestHealth(guest({ status: "stopped" }), { onboot: true }, thresholds, false).reason, "stopped, autostart on");
  assert.equal(Health.guestHealth(guest({ status: "stopped" }), { onboot: false }, thresholds, false).alarming, false);
});

test("health: an alarming guest clears only below the hysteresis band", () => {
  const hovering = guest({ mem: 3.5e9 }); // 87.5%: under the warn line, over the clear line
  assert.equal(Health.guestHealth(hovering, null, thresholds, false).alarming, false);
  assert.equal(Health.guestHealth(hovering, null, thresholds, true).alarming, true);
});

test("nodes: offline or out of memory is an alarm", () => {
  assert.equal(Health.nodeHealth(node(), thresholds).alarming, false);
  assert.equal(Health.nodeHealth(node({ status: "offline" }), thresholds).reason, "node is offline");
  assert.equal(Health.nodeHealth(node({ mem: 31e9 }), thresholds).alarming, true);
});

test("splitResources: nodes and guests apart, templates hidden unless asked, sorted", () => {
  const raw = [
    { type: "qemu", vmid: 201, name: "b", node: "pve", status: "running" },
    { type: "node", node: "pve2", status: "online" },
    { type: "lxc", vmid: 102, name: "a", node: "pve", status: "stopped" },
    { type: "qemu", vmid: 900, name: "tpl", node: "pve", template: 1 },
    { type: "storage", storage: "local" },
    { type: "node", node: "pve1", status: "online" },
  ];
  const split = Cluster.splitResources(raw, { showTemplates: false });
  assert.deepEqual(plain(split.nodes.map((n) => n.name)), ["pve1", "pve2"]);
  assert.deepEqual(plain(split.guests.map((g) => g.vmid)), [102, 201]);
  assert.equal(Cluster.splitResources(raw, { showTemplates: true }).guests.length, 3);
  assert.equal(Cluster.splitResources(null, {}).guests.length, 0);
});

test("overview: sections in order, headers on first rows only, contiguous indexes", () => {
  const s = state({
    guests: [guest({ vmid: 101 }), guest({ vmid: 102, type: "qemu", name: "vm" })],
    nodes: [node()],
  });
  const rows = Views.buildRows(s);
  assert.deepEqual(plain(rows.map((r) => r.sectionTitle).filter((t) => t !== "")),
    ["NODES", "CONTAINERS  ·  1", "VIRTUAL MACHINES  ·  1"]);
  assert.deepEqual(plain(rows.map((r) => r.index)), [...Array(rows.length).keys()]);
  assert.deepEqual(plain(Rows.sectionStarts(rows)), [0, 1, 2]);
});

test("overview: an alarming guest is listed under NEEDS ATTENTION as a copy", () => {
  const s = state({ guests: [guest({ vmid: 101, mem: 3.9e9 })], nodes: [node()] });
  const rows = Views.buildRows(s);
  assert.equal(rows[0].sectionTitle, "NEEDS ATTENTION");
  assert.equal(rows[0].key, "alert/lxc/101");
  assert.equal(rows[0].trailing, "pve");
  const listed = rows.find((r) => r.key === "lxc/101");
  assert.notEqual(listed.trailing, "pve", "editing the alert copy must not change the listed row");
  assert.equal(Health.alarmCount(s), 1);
  assert.deepEqual(plain(Health.updateAlarmMemo(s)), { "lxc/101": true });
});

test("overview: an empty cluster says so", () => {
  const rows = Views.buildRows(state({ emptyMessage: "No guests on this cluster" }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "note");
});

test("search: matches name, vmid and node; says when nothing matches", () => {
  const s = state({ guests: [guest({ vmid: 101, name: "frigate" }), guest({ vmid: 205, name: "backups" })] });
  assert.deepEqual(plain(Views.buildRows(Object.assign({}, s, { filter: "fri" })).map((r) => r.vmid)), [101]);
  assert.deepEqual(plain(Views.buildRows(Object.assign({}, s, { filter: "205" })).map((r) => r.vmid)), [205]);
  const none = Views.buildRows(Object.assign({}, s, { filter: "zzz" }));
  assert.equal(none[0].key, "no-match");
});

test("guest view: a VM's empty disk is shown as allocation, the address says where it came from", () => {
  const vm = guest({ vmid: 204, type: "qemu", disk: 0, maxdisk: 64e9 });
  const rows = Views.buildRows(state({ guests: [vm], selectedGuest: vm, consoleAddress: "10.0.0.5", addressPinned: true }));
  const disk = rows.find((r) => r.key === "qemu/204/disk");
  assert.equal(disk.kind, "kv");
  assert.match(disk.value, /allocated/);
  assert.equal(rows.find((r) => r.key === "qemu/204/addr").value, "10.0.0.5  ·  set at the prompt");
});

test("guest view: a guest that disappeared says so", () => {
  const rows = GuestPage.buildGuestView(state({ selectedGuest: null }));
  assert.equal(rows[0].key, "gone");
});

test("summary line: zero counts are left out", () => {
  assert.equal(Cluster.clusterSummary([guest(), guest(), guest({ status: "stopped" })]), "2 up  ·  1 down");
  assert.equal(Cluster.clusterSummary([]), "No guests");
  assert.equal(Cluster.runningCount([guest(), guest({ status: "stopped" })]), 1);
});

test("cluster strings lose control and bidi characters where they enter", () => {
  const split = Cluster.splitResources([
    { type: "qemu", vmid: 5, name: "evil\u001b]52;c;Zm9v\u0007name\u202egnp\u061c\u2028.exe", node: "p\u202eve", status: "running\u0000" },
    { type: "qemu", vmid: 6, name: "x", node: "pve\u001b[31m", status: "running" },
    { type: "node", node: "pve\u009b2J", status: "online" },
  ], {});
  assert.equal(split.guests[0].name, "evil]52;c;Zm9vnamegnp.exe");
  assert.equal(split.guests[0].node, "pve");
  assert.equal(split.guests.length, 1, "what is left of the second one's node is not a node name");
  assert.equal(split.guests[0].status, "running");
  assert.equal(split.nodes[0].name, "pve2J");
});

test("one response lists at most 2000 guests, lowest vmids first, and says which cap was hit", () => {
  const raw = [];
  for (let i = 2500; i > 0; i--) raw.push({ type: "lxc", vmid: i, name: "g" + i, node: "pve", status: "stopped" });
  const split = Cluster.splitResources(raw, {});
  assert.equal(split.guests.length, 2000);
  assert.equal(split.guests[0].vmid, 1);
  assert.equal(split.guests[1999].vmid, 2000);
  assert.equal(split.guestsLeftOut, 500);
  assert.equal(split.nodesLeftOut, 0);
  const note = Views.buildRows(state({ guests: split.guests, guestsLeftOut: 500 })).find((r) => r.key === "left-out").name;
  assert.match(note, /500 guests past the first 2000/);
  assert.match(note, /not in the counts above/);
  assert.doesNotMatch(note, /nodes/, "only the cap that was hit");
  const one = Cluster.splitResources([{ type: "lxc", vmid: 1 }], {});
  assert.equal(one.guestsLeftOut + one.nodesLeftOut, 0);
  assert.equal(Views.buildRows(state({ guests: one.guests })).find((r) => r.key === "left-out"), undefined);
});

test("the caps hold while a response is read: past the cut, records are never built", () => {
  // Ascending vmids: once the first 4000 have been held and cut back to 2000,
  // every later guest sorts after the last one kept and is skipped unbuilt.
  let built = 0;
  const kept = Cluster.lowest(2000, (a, b) => a.vmid - b.vmid);
  for (let i = 1; i <= 50000; i++) kept.offer({ vmid: i }, () => { built++; return { vmid: i }; });
  const result = kept.result();
  assert.equal(built, 4000);
  assert.equal(result.items.length, 2000);
  assert.equal(result.leftOut, 48000);
  assert.equal(result.items[1999].vmid, 2000);
});

test("runningFirst: turned-off guests go last in their section and in a search, the rest stays put", () => {
  const guests = [[101, "lxc", "stopped"], [102, "lxc", "running"], [103, "lxc", "paused"], [104, "lxc", "running"], [201, "qemu", "stopped"], [202, "qemu", "running"]]
    .map(([vmid, type, status]) => guest({ vmid, type, status, name: "g" + vmid }));
  const order = (over) => plain(Views.buildRows(state({ guests, ...over })).filter((r) => r.kind === "guest" && !r.key.startsWith("alert/")).map((r) => r.vmid));
  assert.deepEqual(order({}), [101, 102, 103, 104, 201, 202]);
  assert.deepEqual(order({ runningFirst: true }), [102, 103, 104, 101, 202, 201]);
  assert.deepEqual(order({ runningFirst: true, filter: "g" }), [102, 103, 104, 202, 101, 201]);
  assert.deepEqual(guests.map((g) => g.vmid), [101, 102, 103, 104, 201, 202], "the guests themselves are left as they are");
});

test("hideStopped: off guests leave the sections, not the alerts and not a search", () => {
  const guests = [guest({ vmid: 1, name: "a" }), guest({ vmid: 2, name: "b", status: "stopped" }), guest({ vmid: 3, name: "c", status: "stopped", template: true }), guest({ vmid: 4, name: "d", type: "qemu", status: "stopped" })];
  const rows = (over) => plain(Views.buildRows(state({ guests, hideStopped: true, ...over })));
  assert.deepEqual(rows({}).map((r) => r.key), ["lxc/1", "lxc/3"]);
  assert.deepEqual(rows({}).map((r) => r.sectionTitle).filter(Boolean), ["CONTAINERS  ·  2 OF 3"]);
  assert.deepEqual(rows({ configs: { "lxc/2": { onboot: true } } }).map((r) => r.key), ["alert/lxc/2", "lxc/1", "lxc/3"]);
  assert.deepEqual(rows({ filter: "b" }).map((r) => r.key), ["lxc/2"]);
  assert.match(rows({ guests: [guests[1], guests[3]] })[0].name, /^All 2 are turned off/);
});

test("storage: over its warning it is an alert, counted, and clears a little below", () => {
  const disk = (used) => ({ key: "storage/pve/hdd", name: "hdd", node: "pve", shared: false, disk: used * 1e12, maxdisk: 1e12 });
  const at = (used, over) => state({ storages: [disk(used)], nodes: [node()], thresholds: { ...thresholds, storageWarn: 0.85 }, ...over });
  assert.equal(Health.alarmCount(at(0.84)), 0);
  assert.equal(Health.alarmCount(at(0.85)), 1);
  assert.deepEqual(plain(Health.updateAlarmMemo(at(0.86))), { "storage/pve/hdd": true });
  assert.equal(Health.alarmCount(at(0.84, { alarmMemo: { "storage/pve/hdd": true } })), 1);
  assert.equal(Health.alarmCount(at(0.82, { alarmMemo: { "storage/pve/hdd": true } })), 0);
  assert.equal(Health.alarmCount(at(0.99, { thresholds: { ...thresholds, storageWarn: 0 } })), 0, "turned off");
  const [row] = plain(Views.buildRows(at(0.9)));
  assert.deepEqual([row.key, row.name, row.guest, row.detail.split("  ")[0], row.section], ["alert/storage/pve/hdd", "hdd", null, "90% full", "NEEDS ATTENTION"]);
});

test("tags: read, searched, and named in the result", () => {
  assert.deepEqual(plain(Cluster.tagsOf("nvr;community-script")), ["nvr", "community-script"]);
  assert.deepEqual([Cluster.tagsOf(null), Cluster.tagsOf(";;"), Cluster.tagsOf({}), Cluster.tagsOf("a;".repeat(99)).length].map(plain), [[], [], [], Cluster.MAX_TAGS]);
  const guests = [guest({ vmid: 1, name: "frigate", tags: ["community-script", "nvr"] }), guest({ vmid: 2, name: "nvr-old", tags: [] }), guest({ vmid: 3, name: "plain" })];
  const found = (filter) => plain(Views.buildRows(state({ guests, filter }))).map((r) => r.name);
  assert.deepEqual(found("nvr"), ["frigate", "nvr-old"]);
  assert.deepEqual(found("#nvr"), ["frigate"]);
  assert.deepEqual(found("#NV"), ["frigate"]);
  assert.match(found("#nope")[0], /^Nothing matches/);
  assert.match(Views.buildRows(state({ guests, filter: "#nvr" }))[0].detail, /#nvr$/);
  assert.equal(plain(GuestPage.buildGuestView(state({ guests, selectedGuest: guests[0] }))).find((r) => r.title === "Tags").value, "community-script, nvr");
});

test("the caps keep the lowest entries whatever order the response uses", () => {
  // Descending is the worst case for the selection: every guest is lower than
  // the last one kept, so each is built, but no more than 4000 are ever held.
  const raw = [];
  for (let i = 30000; i > 0; i--) raw.push({ type: "qemu", vmid: i, node: "pve", status: "running" });
  for (let i = 0; i < 400; i++) raw.push({ type: "node", node: "n" + String(1000 - i), status: "online" });
  // Shuffled with a fixed seed, so a failure reproduces.
  let seed = 7;
  for (let i = raw.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [raw[i], raw[j]] = [raw[j], raw[i]];
  }
  const split = Cluster.splitResources(raw, {});
  assert.deepEqual(plain(split.guests.map((g) => g.vmid)), Array.from({ length: 2000 }, (_, i) => i + 1));
  assert.equal(split.guestsLeftOut, 28000);
  assert.equal(split.nodes.length, 200);
  // Names sort as text, so "n1000" comes first.
  assert.equal(split.nodes[0].name, "n1000");
  assert.equal(split.nodes[1].name, "n601");
  assert.equal(split.nodes[199].name, "n799");
  assert.equal(split.nodesLeftOut, 200);
  assert.equal(Cluster.splitResources([null, 3, "x", { type: "lxc", vmid: 9, node: "pve" }], {}).guests.length, 1);
});

test("splitResources keeps the pool, which permissions inherit through", () => {
  const split = Cluster.splitResources([{ type: "qemu", vmid: 5, node: "pve", pool: "lab" }, { type: "lxc", vmid: 6, node: "pve" }], {});
  assert.deepEqual(plain(split.guests.map((g) => g.pool)), ["lab", ""]);
});

test("power actions: what each state offers in the list and the guest view", () => {
  const vm = (over) => guest(Object.assign({ type: "qemu" }, over));
  assert.deepEqual(plain(Power.powerActions(vm(), false, "list")), ["shutdown", "reboot"]);
  assert.deepEqual(plain(Power.powerActions(vm(), false, "guest")), ["shutdown", "reboot", "suspend"]);
  assert.deepEqual(plain(Power.powerActions(guest(), false, "guest")), ["shutdown", "reboot"], "no suspend for a container");
  assert.deepEqual(plain(Power.powerActions(vm({ status: "stopped" }), false, "list")), ["start"]);
  assert.deepEqual(plain(Power.powerActions(vm(), true, "guest")), ["resume"]);
  assert.deepEqual(plain(Power.powerActions(vm(), true, "list")), []);
  assert.deepEqual(plain(Power.powerActions(vm({ lock: "backup" }), false, "guest")), []);
  assert.equal(Power.powerNeedsConfirm("shutdown"), true);
  assert.equal(Power.powerNeedsConfirm("start"), false);
  assert.equal(Power.powerNeedsConfirm("resume"), false);
});

test("guest rows: power only for allowed guests, and a running action takes over the row", () => {
  const s = state({ guests: [guest({ vmid: 101 }), guest({ vmid: 102 })], powerGuests: { "lxc/101": true } });
  const rows = Views.buildRows(s);
  assert.deepEqual(plain(rows.find((r) => r.vmid === 101).powerActions), ["shutdown", "reboot"]);
  assert.deepEqual(plain(rows.find((r) => r.vmid === 102).powerActions), [], "a read-only guest offers nothing");
  const busy = Views.buildRows(Object.assign({}, s, { powerTask: { key: "lxc/101", action: "shutdown" } }));
  const row = busy.find((r) => r.vmid === 101);
  assert.equal(row.detail, "shutting down…");
  assert.equal(row.led, "busy");
  assert.deepEqual(plain(row.powerActions), []);
});

test("guest view: a POWER row for allowed guests, resume while paused", () => {
  const vm = guest({ vmid: 204, type: "qemu" });
  const base = { guests: [vm], selectedGuest: vm, powerGuests: { "qemu/204": true } };
  const power = (over) => Views.buildRows(state(Object.assign({}, base, over))).find((r) => r.kind === "power");
  assert.deepEqual(plain(power({}).actions.map((a) => a.id)), ["shutdown", "reboot", "suspend"]);
  assert.equal(power({}).sectionTitle, "POWER");
  const paused = power({ guestStatus: { key: "qemu/204", data: { status: "running", qmpstatus: "paused" } } });
  assert.deepEqual(plain(paused.actions.map((a) => a.id)), ["resume"]);
  const running = power({ powerTask: { key: "qemu/204", action: "reboot" } });
  assert.equal(running.pending, "rebooting…");
  assert.equal(running.actions.length, 0);
  assert.equal(power({ powerGuests: {} }), undefined, "read-only: no POWER section");
});

test("node power: online nodes offer reboot and shut down, and the question counts the guests", () => {
  const node = { name: "pve", status: "online", uptime: 5000 };
  assert.deepEqual(plain(Power.nodePowerActions(node)), ["shutdown", "reboot"], "in the order a guest has them");
  assert.deepEqual(plain(Power.nodePowerActions({ name: "pve", status: "offline" })), []);
  assert.deepEqual(plain(Power.nodePowerActions(null)), []);
  const guests = [guest({ vmid: 1 }), guest({ vmid: 2 }), guest({ vmid: 3, status: "stopped" }), guest({ vmid: 4, node: "pve2" })];
  assert.equal(Power.nodeQuestion("shutdown", node, guests),
    "The 2 guests running on it stop too. Nothing here can turn the host back on.");
  assert.match(Power.nodeQuestion("reboot", node, guests.slice(0, 1)), /^The guest running on it stops too\. Only guests set to start/);
  assert.match(Power.nodeQuestion("reboot", node, []), /^No guest is running on it\./);
});

test("node power: under way until the node is back with a fresh uptime", () => {
  const sent = { key: "node/pve", action: "reboot", uptime: 5000, at: 1000 };
  const node = (uptime, name) => ({ name: name || "pve", status: "online", uptime });
  assert.equal(Power.nodeGoing(sent, node(5000), 2000), "reboot", "down: the last figures stay");
  assert.equal(Power.nodeGoing(sent, node(5060), 61000), "reboot", "still stopping its guests");
  assert.equal(Power.nodeGoing(sent, node(12), 90000), "", "back up");
  assert.equal(Power.nodeGoing(sent, node(5000), 1000 + 600000), "", "given up on after ten minutes");
  assert.equal(Power.nodeGoing(sent, node(5000, "pve2"), 2000), "", "another node");
  assert.equal(Power.nodeGoing(null, node(5000), 2000), "");
});

test("node view: a POWER row only when the token may power the node", () => {
  const node = { name: "pve", status: "online", cpu: 0.1, maxcpu: 4, mem: 1, maxmem: 2, disk: 1, maxdisk: 2, uptime: 5000 };
  const power = (over) => Views.buildRows(state(Object.assign({ nodes: [node], selectedNode: node }, over))).find((r) => r.kind === "power");
  assert.equal(power({}), undefined, "guest rights alone show nothing here");
  const row = power({ powerNode: true });
  assert.equal(row.guestKey, "node/pve");
  assert.deepEqual(plain(row.actions.map((a) => a.id)), ["shutdown", "reboot"]);
  assert.equal(power({ powerNode: true, nodeGoing: "shutdown" }).pending, "shutting down…");
  assert.equal(power({ powerNode: true, powerTask: { key: "node/pve", action: "reboot" } }).actions.length, 0);
});

test("wake: a host that is off leads the overview and takes over its own page", () => {
  const node = { name: "pve", status: "online", cpu: 0.1, maxcpu: 4, mem: 1, maxmem: 2, disk: 1, maxdisk: 2, uptime: 5000 };
  const wake = (over) => Object.assign({ name: "pve", waking: false, problem: "" }, over);
  const rows = Views.buildRows(state({ guests: [guest()], nodes: [node], wake: wake() }));
  assert.equal(rows[0].key, "wake");
  assert.equal(rows[0].selectable, true);
  assert.deepEqual(plain(rows[0].actions), [{ id: "wake", label: "Turn on" }]);
  assert.equal(rows[0].pending, "pve is not answering");
  const waking = Views.buildRows(state({ guests: [guest()], wake: wake({ waking: true }) }))[0];
  assert.equal(waking.actions.length, 0, "no second press while waking");
  assert.equal(waking.selectable, true, "the cursor stays on it");
  assert.equal(Views.buildRows(state({ guests: [guest()], wake: wake({ problem: "why" }) }))[0].pending, "why");
  assert.deepEqual(plain(Views.buildRows(state({ guests: [], nodes: [], wake: wake() })).map((r) => r.key)), ["wake"],
    "after a restart with the host off, that is all there is");
  const page = (over) => Views.buildRows(state(Object.assign({ nodes: [node], selectedNode: node }, over))).filter((r) => r.kind === "power");
  assert.deepEqual(plain(page({ wake: wake(), powerNode: true }).map((r) => r.key)), ["wake"], "instead of shut down");
  assert.equal(page({ wake: wake({ name: "pve2" }) }).length, 0, "another host's page");
  assert.equal(page({ nodeGoing: "reboot" })[0].pending, "rebooting…", "restarting, so nothing to turn on");
});

test("splitResources: no text from the cluster is longer than the cap", () => {
  const wide = "w".repeat(5e6);
  const split = Cluster.splitResources([{ type: "qemu", vmid: 1, name: wide, node: wide, status: wide, lock: wide, pool: wide },
    { type: "node", node: wide, status: wide }], {});
  for (const v of [...Object.values(split.guests[0]), ...Object.values(split.nodes[0])])
    if (typeof v === "string") assert.ok(v.length <= Format.MAX_TEXT, v.length + " characters");
});

test("alerts: a node inside the clearing band is in the list as well as in the count", () => {
  const node = { name: "pve", status: "online", cpu: 0.1, maxcpu: 4, mem: 87, maxmem: 100, disk: 1, maxdisk: 2, uptime: 9 };
  const s = state({ nodes: [node], thresholds: { memWarn: 0.9, memClear: 0.84 }, alarmMemo: { "node/pve": true } });
  assert.equal(Health.alarmCount(s), 1);
  assert.equal(Views.buildRows(s).filter((r) => r.key === "alert/node/pve").length, 1);
  assert.equal(Views.buildRows(Object.assign({}, s, { alarmMemo: {} })).filter((r) => r.key === "alert/node/pve").length, 0);
});

test("power: a template offers nothing, and the host's question knows about waking it", () => {
  assert.deepEqual(plain(Power.powerActions(guest({ status: "stopped", template: true }), false, "list")), []);
  const node = { name: "pve", status: "online" };
  assert.match(Power.nodeQuestion("shutdown", node, [], true), /only works on its own network\.$/);
  assert.match(Power.nodeQuestion("shutdown", node, [], false), /Nothing here can turn the host back on\.$/);
});

test("splitResources: nothing without a proper vmid and node name gets in", () => {
  const entry = (vmid, node) => ({ type: "qemu", vmid, node, name: "x", status: "running" });
  const split = Cluster.splitResources([entry(101, "pve"), entry("102", "pve-2.lan"), entry(103, ".."), entry(104, "a/b"), entry(105), entry(1.5, "pve"),
    entry(-5, "pve"), entry(0, "pve"), entry(1e21, "pve"), entry("7;x", "pve"), { type: "node", node: "..", status: "online" }, { type: "node", node: "pve", status: "online" }], {});
  assert.deepEqual(plain(split.guests.map((g) => g.vmid)), [101, 102]);
  assert.deepEqual(plain(split.nodes.map((n) => n.name)), ["pve"]);
});

test("guests: moving to another node leaves a guest the same guest", () => {
  const before = guest({ vmid: 105, node: "pve1" }), after = guest({ vmid: 105, node: "pve2" });
  assert.equal(Cluster.guestKey(before), Cluster.guestKey(after));
  // A node may be called anything, "node" included, and a guest's key still never looks like a node's.
  assert.notEqual(Cluster.guestKey(guest({ node: "node" })).indexOf("node/"), 0);
});

test("splitResources: one guest a vmid", () => {
  const raw = [105, 104, 105].map((vmid, i) => ({ type: "qemu", vmid, node: "pve" + i, name: "g" + i, status: "running" }));
  assert.deepEqual(plain(Cluster.splitResources(raw, {}).guests.map((g) => g.name)), ["g1", "g0"]);
});

test("caches: what was kept about a guest goes with it", () => {
  const guests = [guest({ vmid: 101, name: "web" }), guest({ vmid: 102, name: "new" })];
  const cache = { "lxc/101": { guestName: "web" }, "lxc/102": { guestName: "old" }, "lxc/103": { guestName: "gone" }, "node/pve": { allowed: true } };
  assert.deepEqual(Object.keys(Cluster.forgetGone(cache, guests)), ["lxc/101", "node/pve"]);
  const kept = { "lxc/101": { guestName: "web" }, "lxc/102": "10.0.0.2" };
  assert.equal(Cluster.forgetGone(kept, guests), kept, "nothing gone: the same object, so nothing is drawn again");
});

test("a page whose guest or node is gone says so, and never becomes the list", () => {
  const s = (selectedKey, over) => Views.buildRows(state(Object.assign({ guests: [guest()], nodes: [node()], selectedKey }, over))).map((r) => r.key);
  assert.deepEqual(plain(s("lxc/999")), ["gone"]);
  assert.deepEqual(plain(s("node/pve9")), ["gone"]);
  assert.ok(s("").includes("lxc/100"));
  assert.ok(s("lxc/999", { filter: "g" }).includes("lxc/100"), "search still reaches everything");
  assert.deepEqual(plain(s("lxc/999", { guests: [], nodes: [] })), ["empty"], "no answer is not an empty cluster");
});
