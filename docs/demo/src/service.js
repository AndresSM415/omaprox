// What Service.qml is in the plugin: it keeps the answers and the selection, and
// leaves every decision to the plugin's modules. Only this file and the drawing
// are the page's own.
import * as Cluster from "omaprox/cluster/cluster.mjs";
import * as Health from "omaprox/cluster/health.mjs";
import * as Config from "omaprox/guest/config.mjs";
import * as Graphs from "omaprox/history/history.mjs";
import * as Notify from "omaprox/notify/notify.mjs";
import * as Power from "omaprox/power/power.mjs";
import * as Settings from "omaprox/settings/settings.mjs";
import * as Views from "omaprox/views.mjs";
import * as Fake from "./cluster.js";

export const HOST = "atlas.lan";
const TICK_MS = 1600;

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
export const changed = () => listeners.forEach((fn) => fn());
export const onNews = { fn: () => {} };

export const S = {
  settings: {}, guests: [], nodes: [], storages: [], configs: {}, memo: {}, open: false,
  selectedKey: "", filter: "", filtering: false, setup: "", settingKey: Settings.ALL[0].key, power: true,
  question: null, task: null, sent: {}, flash: "", range: "Hour", history: null, last: null,
};

export const setting = (key) => Settings.current(Settings.byKey(key), S.settings);
export const guestBy = (key) => S.guests.find((g) => Cluster.guestKey(g) === key) || null;
export const nodeBy = (name) => S.nodes.find((n) => n.name === name) || null;
export const selectedGuest = () => guestBy(S.selectedKey);
export const selectedNode = () => (S.selectedKey.startsWith("node/") ? nodeBy(S.selectedKey.slice(5)) : null);

/** The same state Service.modelState() hands to the views. */
export function model() {
  const mem = setting("memWarnPercent") / 100;
  const all = Object.fromEntries(S.guests.map((g) => [Cluster.guestKey(g), true]));
  return {
    guests: S.guests, nodes: S.nodes, storages: S.storages, configs: S.configs, alarmMemo: S.memo, selectedKey: S.selectedKey,
    selectedGuest: selectedGuest(), selectedNode: selectedNode(), guestStatus: null,
    nodeStatus: selectedNode() ? { key: S.selectedKey, data: Fake.nodeStatus(S.selectedKey.slice(5)) } : null,
    consoleAddress: selectedGuest() ? (S.configs[S.selectedKey] || {}).address || selectedGuest().name + ".lan" : "",
    thresholds: { memWarn: mem, memClear: mem - Health.ALARM_CLEAR_BAND, storageWarn: setting("storageWarnPercent") / 100 },
    showTemplates: false, runningFirst: setting("runningFirst"), hideStopped: setting("hideStopped"), graphs: setting("graphs") !== "Off",
    filter: S.filter, powerGuests: S.power ? all : {}, powerNode: S.power, powerTask: S.task, wake: null, nodeGoing: "",
  };
}

export const rows = () => Views.buildRows(model());
export const alarms = () => Health.alarmCount(model());
export const running = () => Cluster.runningCount(S.guests);

export function refresh() {
  const split = Cluster.splitResources(Fake.resources(), { showTemplates: false });
  Object.assign(S, { guests: split.guests, nodes: split.nodes, storages: split.storages });
  for (const g of S.guests) {
    const key = Cluster.guestKey(g);
    S.configs[key] = S.configs[key] || Config.readConfig(g.type, Fake.config(Fake.guest(key)));
  }
  S.memo = Health.updateAlarmMemo(model());
  const seen = Notify.compare(S.last, { guests: S.guests, nodes: S.nodes, storages: S.storages, full: S.memo, expected: S.sent, now: Date.now(), maxGapMs: 60000 });
  S.last = seen.next;
  if (seen.news.length && setting("notifications") && !S.open) Notify.messages(seen.news).forEach((m) => onNews.fn(m));
  look();
  changed();
}

/** The graphs of the open page, asked for as History.qml does. */
export function look() {
  const guest = selectedGuest(), node = selectedNode(), show = setting("graphs");
  if ((!guest && !node) || show === "Off") return;
  const h = S.history;
  if (h && h.key === S.selectedKey && h.range === S.range && h.show === show && Date.now() - h.at < 20000) return;
  const built = Graphs.buildCharts(Fake.history(S.selectedKey, Graphs.RANGES[S.range].frame), { isNode: !guest, isVm: !!guest && guest.type === "qemu", range: S.range, show });
  S.history = { key: S.selectedKey, range: S.range, show, at: Date.now(), ...built };
}

export function select(key) {
  Object.assign(S, { selectedKey: key, question: null, range: setting("graphRange") });
  look();
  changed();
}

let flashTimer;
export function flash(text) {
  S.flash = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { S.flash = ""; changed(); }, 2600);
  changed();
}

export function save(def, value) {
  S.settings = Settings.changed(S.settings, def, value);
  if (def.key === "graphRange") S.range = setting("graphRange");
  refresh();
}

/** Asks first when the plugin would, and otherwise does it. */
export function power(key, action, view) {
  const guest = guestBy(key), node = key.startsWith("node/") ? nodeBy(key.slice(5)) : null;
  if (S.task || (!guest && !node)) return;
  if (node) { S.question = { key, action, view, name: node.name, ask: Power.nodeQuestion(action, node, S.guests, true), since: Date.now() }; changed(); return; }
  if (!Power.powerActions(guest, false, view === "list" ? "list" : "guest").includes(action)) return;
  if (Power.powerNeedsConfirm(action)) { S.question = { key, action, view, name: guest.name, ask: Power.powerWords(action).ask, since: Date.now() }; changed(); return; }
  run(key, guest.name, action);
}

export function answer(yes) {
  const q = S.question;
  if (!q || (yes && Date.now() - q.since < 400)) return;
  S.question = null;
  if (!yes) return changed();
  if (q.key.startsWith("node/")) return flash("Not in the demo: it would take the page down with it");
  run(q.key, q.name, q.action);
}

function run(key, name, action) {
  S.task = { key, action };
  if (action !== "start" && action !== "resume") S.sent = { ...S.sent, [key]: Date.now() };
  changed();
  setTimeout(() => {
    const frozen = action === "suspend" || action === "resume";
    if (!frozen) Fake.setPower(key, action !== "shutdown");
    S.task = null;
    flash(frozen ? "This one only works on a real VM" : name + " " + Power.powerWords(action).done);
    refresh();
  }, 1700);
}

export function start() {
  refresh();
  refresh();
  setInterval(() => { if (document.hidden) return; Fake.tick(TICK_MS / 1000); refresh(); }, TICK_MS);
}
