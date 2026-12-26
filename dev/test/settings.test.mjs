// The settings page: what it shows is what is in use, and saving one setting
// touches nothing else in the bar entry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as Settings from "../../settings/settings.mjs";
import { plain, root } from "./load.mjs";

const def = (key) => Settings.ALL.find((d) => d.key === key);

test("settings: every one on the page is in the manifest, with the same default", () => {
  const widget = JSON.parse(readFileSync(root + "manifest.json", "utf8")).barWidget;
  for (const d of Settings.ALL) {
    const known = widget.schema.find((s) => s.key === d.key);
    assert.ok(known, d.key);
    const fallback = d.kind === "switch" ? (d.fallback ? "On" : "Off") : d.fallback;
    assert.deepEqual([known.defaultValue, widget.defaults[d.key]], [fallback, fallback], d.key);
    if (d.min) assert.deepEqual([known.min, known.max], [d.min, d.max], d.key);
  }
  const missing = widget.schema.map((s) => s.key).filter((k) => !def(k));
  assert.deepEqual(missing.sort(), ["caCert", "credentialsPath", "host", "lxcConsoleCommand", "rdpCommand", "vmConsoleCommand"], "left out on purpose");
});

test("settings: shown as the service reads them", () => {
  const now = (key, value) => Settings.current(def(key), value === undefined ? {} : { [key]: value });
  assert.deepEqual([now("refreshIntervalSec"), now("refreshIntervalSec", "30"), now("refreshIntervalSec", 1), now("refreshIntervalSec", 9999), now("refreshIntervalSec", "x")], [10, 30, 5, 300, 10]);
  assert.deepEqual([now("smoothMeters"), now("smoothMeters", "Off"), now("smoothMeters", true), now("showTemplates", "on"), now("showTemplates", "no")], [true, false, true, true, false]);
  assert.deepEqual([now("leftClick"), now("leftClick", "Page"), now("leftClick", "Sideways")], ["Session", "Page", "Session"]);
  assert.deepEqual([now("nodeSshUser"), now("nodeSshUser", " admin "), now("nodeSshUser", ""), now("rdpUser")], ["root", "admin", "root", ""]);
  assert.equal(Settings.current(def("nodeSshUser"), null), "root");
  for (const d of Settings.ALL) for (const odd of [{ toString: null }, [], {}]) assert.equal(Settings.current(d, { [d.key]: odd }), d.fallback, d.key);
  assert.equal(Settings.ownCommands({ rdpCommand: { toString: null } }), "");
});

test("settings: a value set by hand is one of the choices, in its place", () => {
  assert.deepEqual(plain(Settings.choices(def("refreshIntervalSec"), 15).map((c) => c.label)), ["5s", "10s", "15s", "30s", "60s"]);
  assert.deepEqual(plain(Settings.choices(def("memWarnPercent"), 90).map((c) => c.label)), ["80%", "90%", "95%"]);
  assert.deepEqual(plain(Settings.choices(def("leftClick"), "Page")), [{ value: "Session", label: "opens it" }, { value: "Page", label: "shows page" }]);
  const turn = (now, by) => Settings.neighbour(def("refreshIntervalSec"), now, by);
  assert.deepEqual([turn(15, 1), turn(15, -1), turn(60, 1), turn(5, -1), turn(60, -99)], [30, 10, 60, 5, 5]);
});

test("settings: saving one keeps all the rest, and a default leaves no trace", () => {
  const entry = { id: "x", addresses: { 204: "10.0.0.4" }, rdpCommand: "remmina", refreshIntervalSec: 15, later: [1] };
  const rest = { addresses: { 204: "10.0.0.4" }, rdpCommand: "remmina", later: [1] };
  assert.deepEqual(plain(Settings.changed(entry, def("refreshIntervalSec"), 30)), { ...rest, refreshIntervalSec: 30 });
  assert.deepEqual(plain(Settings.changed(entry, def("refreshIntervalSec"), 10)), rest);
  assert.deepEqual(plain(Settings.changed({}, def("showTemplates"), true)), { showTemplates: "On" });
  assert.deepEqual(plain(Settings.changed({ showTemplates: "On" }, def("showTemplates"), false)), {});
  assert.deepEqual(plain(Settings.changed({ nodeSshUser: "admin" }, def("nodeSshUser"), "  ")), {});
  assert.deepEqual(plain(Settings.changed(undefined, def("rdpUser"), " John Doe ")), { rdpUser: "John Doe" });
});

test("settings: a name that the helpers would refuse is refused here, with the reason", () => {
  for (const bad of ["-oProxyCommand=x", "a b", "a\tb", "x".repeat(65)]) assert.notEqual(Settings.textProblem(def("nodeSshUser"), bad), "", bad);
  for (const good of ["root", "", "debian", "svc.admin", "user@ad"]) assert.equal(Settings.textProblem(def("nodeSshUser"), good), "", good);
  assert.equal(Settings.textProblem(def("rdpUser"), "John Doe"), "");
  assert.notEqual(Settings.textProblem(def("rdpUser"), "John\nDoe"), "");
});

test("settings: console commands are named, never offered", () => {
  assert.equal(Settings.ownCommands({}), "");
  assert.equal(Settings.ownCommands({ rdpCommand: "remmina", lxcConsoleCommand: "x", vmConsoleCommand: " " }), "containers, Windows");
  assert.equal(Settings.ALL.some((d) => /Command$/.test(d.key)), false);
});
