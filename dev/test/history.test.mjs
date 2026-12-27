// The graphs: what is drawn of what Proxmox kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Graphs from "../../history/history.mjs";
import * as Settings from "../../settings/settings.mjs";
import { plain } from "./load.mjs";

const END = 1798349400;
const samples = (span, step, make) => Array.from({ length: Math.floor(span / step) }, (_, i) => END - span + step * (i + 1)).map((t, i) => ({ time: t, ...make(i, t) }));
const guest = { isNode: false, isVm: false, range: "Hour", show: "CPU and memory" };
const steady = () => ({ cpu: 0.04, mem: 1e9, maxmem: 4e9, netin: 2000, netout: 1000, diskread: 0, diskwrite: 5 });

test("history: where it is asked for", () => {
  const host = "pve.lan";
  assert.equal(Graphs.historyUrl(host, { node: "pve", type: "lxc", vmid: 101 }, null, "Hour"), "https://pve.lan:8006/api2/json/nodes/pve/lxc/101/rrddata?timeframe=hour&cf=AVERAGE");
  assert.equal(Graphs.historyUrl(host, null, { name: "pve" }, "Week"), "https://pve.lan:8006/api2/json/nodes/pve/rrddata?timeframe=week&cf=AVERAGE");
  assert.deepEqual([Graphs.historyUrl(host, null, null, "Hour"), Graphs.historyUrl(host, null, { name: "pve" }, "../x")], ["", ""]);
  assert.deepEqual(["Hour", "Day", "Week", "?"].map(Graphs.nextRange), ["Day", "Week", "Hour", "Hour"]);
});

test("history: CPU and memory, or everything, for a guest and for a host", () => {
  const ids = (data, want) => plain(Graphs.buildCharts(data, { ...guest, ...want }).charts.map((c) => c.id));
  assert.deepEqual(ids(samples(3600, 60, steady)), ["cpu", "mem"]);
  assert.deepEqual(ids(samples(3600, 60, steady), { show: "All" }), ["cpu", "mem", "net", "disk"]);
  const host = () => ({ cpu: 0.2, memused: 8, memtotal: 32, netin: 1, netout: 1, iowait: 0.01 });
  assert.deepEqual(ids(samples(3600, 60, host), { show: "All", isNode: true }), ["cpu", "mem", "net", "io"]);
  assert.deepEqual(["Off", "CPU and memory", "All"].map(Graphs.chartCount), [0, 2, 4]);
  const vm = () => ({ cpu: 0.2, mem: 4.01e9, maxmem: 4e9 });
  assert.deepEqual(ids(samples(3600, 60, vm), { isVm: true }), ["cpu"], "a VM that does not report its memory");
  assert.deepEqual(ids(samples(3600, 60, (i) => (i < 30 ? {} : i < 33 ? { ...vm(), mem: 2e9 } : vm())), { isVm: true }), ["cpu"], "nor does it for having just started");
  assert.deepEqual(ids(samples(3600, 60, (i) => ({ ...vm(), mem: i < 5 ? 4e9 : 3e9 })), { isVm: true }), ["cpu", "mem"], "one that does, and was full once");
});

test("history: as many points as fit, and never more than were kept", () => {
  const count = (range, span, step) => Graphs.buildCharts(samples(span, step, steady), { ...guest, range }).charts[0].lines[0].points;
  for (const [range, span, step, want] of [["Hour", 3600, 60, 60], ["Day", 86400, 60, 144], ["Week", 604800, 1800, 168], ["Day", 86400, 1800, 48], ["Week", 604800, 10800, 56]]) {
    const points = count(range, span, step);
    assert.equal(points.length, want, range + " every " + step);
    assert.ok(points.every((v) => v !== null), "no holes that are not there: " + range + " every " + step);
    assert.ok(Math.abs(points[3] - 0.04) < 1e-9);
  }
});

test("history: time it was off is a gap, and is not drawn across", () => {
  const { charts, end, step } = Graphs.buildCharts(samples(3600, 60, (i) => (i >= 20 && i < 30 ? {} : steady())), guest);
  const points = charts[0].lines[0].points;
  assert.deepEqual([points.filter((v) => v === null).length, points[19] === null, points[20], points[30] === null], [10, false, null, false]);
  assert.deepEqual([end, step], [END, 60]);
  const runs = Graphs.stretches(points, charts[0].top);
  assert.equal(runs.length, 2);
  assert.ok(runs.flat().every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
  assert.equal(Graphs.stretches([null, 0.1, null], 1)[0].length, 2, "one point alone still shows");
  assert.deepEqual([Graphs.lastOf([1, 2, null]), Graphs.lastOf([1, null, null, null]), Graphs.lastOf([])], [2, null, null], "off now is not the last figure it had");
});

test("history: time it was off is marked, also when it is shorter than a point", () => {
  const off = (range, span, step, down) => { const b = Graphs.buildCharts(samples(span, step, (i, t) => (down(i, t) ? {} : steady())), { ...guest, range }); return [b.off.flatMap((v, i) => (v ? [i] : [])), b.charts[0].lines[0].points]; };
  const [half, points] = off("Week", 604800, 1800, (i) => i === 101);
  assert.deepEqual([half, points[50] !== null], [[50], true], "half of an hour: the line goes on, the mark says so");
  assert.deepEqual(off("Day", 86400, 60, (i) => i >= 703 && i < 706)[0], [70], "three minutes of a day");
  assert.deepEqual(off("Hour", 3600, 60, () => false)[0], []);
  assert.deepEqual(off("Hour", 3600, 60, (i) => i === 59)[0], [], "the newest is not in yet");
  assert.deepEqual(off("Hour", 3600, 60, (i) => i >= 57)[0], [57, 58, 59], "off now");
  assert.deepEqual(plain(Graphs.offBands([false, true, true, false, true])), [[0.125, 0.625], [0.875, 1]]);
  assert.deepEqual([plain(Graphs.offBands([])), plain(Graphs.offBands([true, true]))], [[], [[0, 1]]]);
});

test("history: a guest that never ran, or is new", () => {
  assert.deepEqual(plain(Graphs.buildCharts(samples(3600, 60, () => ({})), guest).charts), []);
  const fresh = Graphs.buildCharts(samples(3600, 60, steady).slice(-5), guest).charts[0].lines[0].points;
  assert.deepEqual([fresh.length, fresh.filter((v) => v !== null).length, fresh[59] !== null, fresh[0]], [60, 5, true, null]);
});

test("history: each chart has a round top above all of it", () => {
  assert.deepEqual([0, 0.004, 0.11, 0.26, 0.7, 1].map((v) => Graphs.topOf("fit", v)), [0.1, 0.1, 0.25, 0.5, 1, 1]);
  assert.equal(Graphs.topOf("all", 0.01), 1);
  assert.deepEqual([0, 1500, 3000, 900000].map((v) => Graphs.topOf("bytes", v)), [1024, 2048, 5120, 1024 * 1000]);
  for (const v of [1e3, 1e6, 1e9, 1e12, 1e300]) assert.ok(Graphs.topOf("bytes", v) > 0 && isFinite(Graphs.topOf("bytes", v)));
});

test("history: an answer that is anything else draws nothing, quickly", () => {
  const start = Date.now();
  for (const junk of [null, "x", {}, [], [null, 1, "a"], [{ time: "x" }], [{ time: END }], [{ time: NaN, cpu: 1 }, { time: Infinity, cpu: 1 }],
    [{ time: 1, cpu: "9" }, { time: 2, cpu: [] }], [{ time: 1e300, cpu: 1 }, { time: 1, cpu: 1 }], Array.from({ length: 60000 }, (_, i) => ({ time: i % 7, cpu: { toString: null }, mem: -1, maxmem: 0 }))])
    for (const range of ["Hour", "Day", "Week", "nope"]) {
      const built = Graphs.buildCharts(junk, { ...guest, range, show: "All" });
      for (const c of built.charts) { assert.ok(c.lines[0].points.length <= 168); assert.ok(c.top > 0); }
    }
  assert.ok(Date.now() - start < 1500);
  const wild = Graphs.buildCharts(samples(3600, 60, (i) => ({ cpu: i % 2 ? 50 : 0.1, mem: 9e99, maxmem: 1 })), guest).charts;
  assert.ok(wild.every((c) => c.peak <= 1), "a share is never more than all of it");
});

test("settings: the graphs' choices are read as they are written", () => {
  const now = (key, value) => Settings.current(Settings.byKey(key), { [key]: value });
  assert.deepEqual([now("graphs"), now("graphs", "All"), now("graphs", "Off"), now("graphs", "all of it")], ["CPU and memory", "All", "Off", "CPU and memory"]);
  assert.deepEqual([now("graphRange", "Week"), now("graphRange", "Year")], ["Week", "Hour"]);
  assert.deepEqual(plain(Settings.choices(Settings.byKey("graphs"), "All").map((c) => c.label)), ["off", "CPU, memory", "all"]);
  assert.equal(Settings.neighbour(Settings.byKey("graphRange"), "Day", 1), "Week");
});
