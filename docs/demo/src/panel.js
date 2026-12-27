// Panel.qml, drawn in HTML: the same rows, the same keys, the same clicks.
import * as Cluster from "omaprox/cluster/cluster.mjs";
import * as Console from "omaprox/console/console.mjs";
import * as Web from "omaprox/console/web.mjs";
import { formatBytes, formatPercent } from "omaprox/core/format.mjs";
import * as Graphs from "omaprox/history/history.mjs";
import * as Power from "omaprox/power/power.mjs";
import * as Settings from "omaprox/settings/settings.mjs";
import * as Steps from "omaprox/setup/setup.mjs";
import * as Service from "./service.js";
import { S } from "./service.js";
import { icon } from "./icons.js";

const ICON = { terminal: "\uf120", rdp: "\uf108", start: "\uf04b", resume: "\uf04b", shutdown: "\uf011", reboot: "\uf01e", suspend: "\uf04c", yes: "\uf00c", no: "\uf00d" };
const POWER_KEYS = { start: "s", shutdown: "s", reboot: "R", suspend: "z", resume: "z" };
const esc = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export const MARK = '<svg class="mark" viewBox="0 0 100 100" aria-hidden="true"><path d="M50 8 94 32 50 56 6 32Z" fill="currentColor"/><path d="M10 50 50 72 90 50M10 68 50 90 90 68" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

let root, list, openWindow, cursor = "", rows = [], choice = "look", back = "";
/** Told which guest the panel is on, for the page to follow. */
export const onCursor = { fn: () => {}, last: "" };
/** The guest or host the panel is on: the open page's, or the cursor's. */
export const here = () => (!S.open || S.setup ? "" : inPage() ? S.selectedKey : cursor.replace(/^alert\//, ""));

/** Fingers and no mouse: they need a way back, and cannot right click. */
export const touch = matchMedia("(pointer: coarse)").matches;
const BACK = touch ? "" : "  ·  H TO GO BACK";

const inPage = () => S.selectedKey !== "" && !S.filter;
const guestOf = (row) => (row && row.guest ? row.guest : null);
const current = () => (inPage() ? Service.selectedGuest() : guestOf(rows.find((r) => r.key === cursor)));

function setCursor(key) {
  if (cursor === key) return;
  cursor = key;
  if (S.question && S.question.view === "list" && !key.endsWith(S.question.key)) S.question = null;
  render();
}

// ------------------------------------------------------------------ actions

export function setOpen(open) {
  if (S.open === open) return;
  Object.assign(S, { open, setup: "", filter: "", filtering: false, question: null });
  if (open) S.selectedKey = "";
  cursor = "";
  Service.changed();
}

export function enter(key) {
  back = key;
  cursor = "";
  Object.assign(S, { filter: "", filtering: false, setup: "" });
  Service.select(key.replace(/^alert\//, ""));
  list.scrollTop = 0;
}

export function goBack() {
  if (S.question) return void Service.answer(false);
  if (S.setup) { S.setup = ""; return Service.changed(); }
  if (S.filtering || S.filter) { Object.assign(S, { filter: "", filtering: false }); return Service.changed(); }
  if (S.selectedKey) { Service.select(""); cursor = back; return Service.changed(); }
  setOpen(false);
}

export function search(text) {
  Object.assign(S, { filtering: true, filter: text, setup: "" });
  Service.changed();
  setCursor((rows.find((r) => r.kind === "guest") || {}).key || "");
}

export function setup(tab) {
  Object.assign(S, { setup: tab, filter: "", filtering: false });
  Service.changed();
}

/** What `t` and a right click do: a shell, or a remote desktop. */
export function session(target) {
  const guest = target && target.vmid ? target : null;
  if (guest && guest.status !== "running") return Service.flash(guest.name + " is not running");
  const node = guest ? null : target;
  if (!guest && !node) return Service.flash("Nothing selected");
  const config = guest ? S.configs[Cluster.guestKey(guest)] : null;
  if (config && config.windows) return openWindow({ kind: "rdp", title: guest.name + "  ·  VM " + guest.vmid, name: guest.name });
  const template = !guest ? "ssh -t root@{node}" : guest.type === "lxc" ? Console.DEFAULT_LXC_CONSOLE : Console.DEFAULT_VM_CONSOLE;
  const values = { node: guest ? guest.node : node.name, vmid: guest ? guest.vmid : "", nodeUser: "root", guestUser: "root", address: guest ? guest.name + ".lan" : "" };
  openWindow({ kind: "ssh", name: guest ? guest.name : node.name, title: guest ? guest.name + "  ·  " + (guest.type === "lxc" ? "LXC " : "VM ") + guest.vmid : node.name + "  ·  node",
    command: template.replace(/\{(\w+)\}/g, (_, name) => values[name]) });
}

function openWeb() {
  const guest = current(), node = Service.selectedNode();
  if (guest || node) Service.flash("Opens " + (guest ? Web.webUiGuestUrl(Service.HOST, guest.type, guest.vmid) : Web.webUiNodeUrl(Service.HOST, node.name)).replace("https://", ""));
}

function act(name) {
  const guest = current(), node = Service.selectedNode(), view = inPage() ? "guest" : "list";
  const key = guest ? Cluster.guestKey(guest) : node ? S.selectedKey : "";
  if (key) Service.power(key, name, view);
}

/** One key, as the panel takes it. False for one it has no use for. */
export function key(k) {
  if (S.filtering) {
    if (k === "Escape") return goBack(), true;
    if (k === "Enter") { if (cursor) enter(cursor); return true; }
    if (k === "ArrowDown" || k === "ArrowUp") return move(k === "ArrowDown" ? 1 : -1), true;
    if (k === "Backspace") return search(S.filter.slice(0, -1)), true;
    return k.length === 1 ? (search(S.filter + k), true) : false;
  }
  if (S.question) {
    const q = S.question;
    Service.answer(k === "y" || (k === "Enter" && !q.key.startsWith("node/")) || (k === "s" && q.action === "shutdown"));
    return true;
  }
  if (k === "Escape" || (k === "h" && !S.setup) || (k === "ArrowLeft" && !S.setup)) return goBack(), true;
  if (S.setup) return setupKey(k);
  if (k === "j" || k === "ArrowDown") return inPage() ? list.scrollBy({ top: 60 }) : move(1), true;
  if (k === "k" || k === "ArrowUp") return inPage() ? list.scrollBy({ top: -60 }) : move(-1), true;
  if (k === "Enter" || k === "l" || k === "ArrowRight") { if (!inPage() && cursor) enter(cursor); return true; }
  if (k === "/") return search(""), true;
  if (k === "e") return setup("settings"), true;
  if (k === "o") return openWeb(), true;
  if (k === "r") return Service.refresh(), Service.flash("Refreshed"), true;
  if (k === "c") { const g = current(); if (g) Service.flash("Copied " + ((S.configs[Cluster.guestKey(g)] || {}).address || g.name + ".lan")); return true; }
  if (k === "g" && inPage()) { S.range = Graphs.nextRange(S.range); Service.look(); Service.changed(); return true; }
  if (k === "t") { const row = rows.find((r) => r.key === cursor); session(current() || Service.selectedNode() || (row && row.kind === "node" ? Service.nodeBy(row.name) : null)); return true; }
  if (k === "s" || k === "R" || k === "z") {
    const guest = current(), node = Service.selectedNode();
    const can = guest ? Power.powerActions(guest, false, inPage() ? "guest" : "list") : node ? Power.nodePowerActions(node) : [];
    const name = can.find((a) => POWER_KEYS[a] === k);
    if (name) act(name); else if (!guest && !node) Service.flash("Nothing selected");
    return true;
  }
  return false;
}

function setupKey(k) {
  if (k === "Tab") return setup(S.setup === "settings" ? "connection" : "settings"), true;
  if (S.setup === "connection") {
    if (k === "1" || k === "2") { choice = k === "1" ? "look" : "power"; S.power = k === "2"; Service.changed(); return true; }
    return false;
  }
  const at = Settings.ALL.findIndex((d) => d.key === S.settingKey), def = Settings.ALL[at];
  if (k === "j" || k === "ArrowDown" || k === "k" || k === "ArrowUp") {
    S.settingKey = Settings.ALL[Math.max(0, Math.min(Settings.ALL.length - 1, at + (k === "j" || k === "ArrowDown" ? 1 : -1)))].key;
    Service.changed();
    reveal(list.querySelector(".set.here"));
    return true;
  }
  if ((k === "h" || k === "ArrowLeft" || k === "l" || k === "ArrowRight" || k === "Enter") && def.kind !== "text") {
    const now = Service.setting(def.key);
    Service.save(def, k === "Enter" && def.kind === "switch" ? !now : Settings.neighbour(def, now, k === "h" || k === "ArrowLeft" ? -1 : 1));
    return true;
  }
  return false;
}

function move(by) {
  const stops = rows.filter((r) => r.selectable && (r.kind === "guest" || r.kind === "node"));
  if (!stops.length) return;
  const at = stops.findIndex((r) => r.key === cursor);
  setCursor(stops[at < 0 ? 0 : Math.max(0, Math.min(stops.length - 1, at + by))].key);
  reveal(kept.get(cursor));
}

/** Scrolls the panel to something in it. Only the panel: the page stays put. */
export function reveal(el) {
  if (!el || !list.contains(el)) return;
  const box = list.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (r.top < box.top) list.scrollTop -= box.top - r.top;
  else if (r.bottom > box.bottom) list.scrollTop += r.bottom - box.bottom;
}

// ------------------------------------------------------------------ drawing

const button = (id, glyph, label, extra = "") => `<button class="act" data-act="${id}" title="${esc(label)}" aria-label="${esc(label)}" ${extra}>${icon(glyph)}</button>`;
const meter = (key, share, level) => `<span class="meter ${level}"><i data-meter="${esc(key)}" style="--at:${(Math.max(0, Math.min(1, share)) * 100).toFixed(1)}%"></i></span>`;

const DRAW = {
  guest(row) {
    const here = row.key === cursor, own = row.key.replace(/^alert\//, "");
    const asks = here && S.question && S.question.view === "list" && S.question.key === own;
    const right = asks ? `<span class="ask">${Power.powerWords(S.question.action).label.toLowerCase()}?</span>` + button("yes", ICON.yes, "Confirm (Enter)", 'data-hot=""') + button("no", ICON.no, "Cancel (Esc)")
      : here && row.powerActions && row.powerActions.length ? row.powerActions.map((a) => button("power:" + a, ICON[a], Power.powerWords(a).label + " " + row.name + "  (" + POWER_KEYS[a] + ")")).join("")
      : `<span class="trail">${esc(row.trailing)}</span>`;
    return (row.guest ? button("session", row.console === "rdp" ? ICON.rdp : ICON.terminal, (row.console === "rdp" ? "Remote desktop to " : "Console on ") + row.name, row.console === "none" ? "disabled" : "") : "<span></span>")
      + `<span class="led ${esc(row.led)}"></span><span class="vmid">${row.vmid || ""}</span>`
      + `<span class="who"><b class="${row.alarming ? "bad" : row.state === "running" ? "" : "off"}">${esc(row.name)}</b><small>${esc(row.detail)}</small></span><span class="right">${right}</span>`;
  },
  node: (row) => `<div class="line"><b>${esc(row.name)}</b><small>${esc(row.detail)}</small></div>`
    + row.meters.map((m) => `<div class="bar-line"><em>${m.label}</em>${meter(m.key, m.percent, m.level)}<small>${esc(m.text)}</small></div>`).join(""),
  meter: (row) => `<div class="line"><b>${esc(row.title)}</b><small class="lit">${esc(row.value)}</small></div>${meter(row.key, row.percent, row.level)}<small>${esc(row.detail)}</small>`,
  kv: (row) => `<em>${esc(row.title)}</em><span class="${row.tone === "dim" ? "dim" : ""}">${esc(row.value)}</span>`,
  note: (row) => `<span class="dim">${esc(row.name)}</span>`,
  power(row) {
    const q = S.question && S.question.view !== "list" ? S.question : null;
    if (row.pending) return `<span class="dim">${esc(row.pending)}</span>`;
    return `<div class="buttons">${row.actions.map((a) => `<button data-act="power:${a.id}" class="${q && q.action === a.id ? "on" : ""}">${icon(ICON[a.id])}${esc(a.label)}</button>`).join("")}</div>`
      + (q ? `<p>${esc(q.ask)}</p><div class="buttons"><button data-act="yes" class="on">${esc(Power.powerWords(q.action).label)}</button><button data-act="no">Cancel</button></div>` : "");
  },
  history: () => charts(),
};

function charts() {
  const h = S.history && S.history.key === S.selectedKey ? S.history : null;
  const say = (c, v) => (v === null || v === undefined ? "—" : c.bytes ? formatBytes(v) + "/s" : formatPercent(v));
  // Where it was off, at least three pixels wide, as history/Chart.qml has it.
  const bands = !h ? "" : Graphs.offBands(h.off).map(([from, to]) => {
    const wide = Math.max(3, (to - from) * 370), x = Math.max(0, Math.min(370 - wide, ((from + to) / 2) * 370 - wide / 2));
    return `<rect class="off" x="${x.toFixed(1)}" y="0" width="${wide.toFixed(1)}" height="40"/>`;
  }).join("");
  return `<div class="buttons small">${Graphs.RANGE_NAMES.map((r) => `<button data-act="range:${r}" class="${S.range === r ? "on" : ""}">${r.toLowerCase()}</button>`).join("")}</div>`
    + (h ? h.charts.map((c, n) => `<div class="chart" data-chart="${n}"><div class="line"><b>${c.title}</b><small>${c.lines.map((l, i) => `${c.lines.length > 1 ? `<u class="s${i}"></u>${l.label} ` : ""}<span data-now="${i}">${say(c, Graphs.lastOf(l.points))}</span>`).join("&ensp;")}&ensp;<span class="faint">peak ${say(c, c.peak)}</span></small></div>`
      + `<svg viewBox="0 0 370 40" preserveAspectRatio="none">${bands}${c.lines.map((l, i) => {
        const runs = Graphs.stretches(l.points, c.top).map((run) => run.map(([x, y]) => (x * 370).toFixed(1) + " " + (1 + y * 38).toFixed(1)));
        return (i === 0 ? runs.map((r) => `<path class="wash" d="M${r[0].split(" ")[0]} 40L${r.join("L")}L${r[r.length - 1].split(" ")[0]} 40Z"/>`).join("") : "") + runs.map((r) => `<path class="s${i}" d="M${r.join("L")}"/>`).join("");
      }).join("")}</svg><small class="top">${say(c, c.top)}</small><span class="hair"></span></div>`).join("")
      + `<div class="line axis"><small>${Graphs.RANGES[h.range].from}</small><small class="when"></small><small>now</small></div>` : "");
}

function settingsPage() {
  const def = Settings.byKey(S.settingKey);
  return tabs() + Settings.GROUPS.map((g) => `<h4>${g.title}</h4>` + g.rows.map((d) => {
    const now = Service.setting(d.key);
    const control = d.kind === "switch" ? `<button class="switch ${now ? "on" : ""}" role="switch" aria-checked="${now}" aria-label="${esc(d.label)}" data-act="flip:${d.key}"></button>`
      : d.kind === "pick" ? Settings.choices(d, now).map((c) => `<button data-act="pick:${d.key}:${esc(c.value)}" class="${c.value === String(now) ? "on" : ""}">${esc(c.label)}</button>`).join("")
      : `<span class="field">${esc(now || d.empty || "")}</span>`;
    return `<div class="set ${d.key === S.settingKey ? "here" : ""}" data-set="${d.key}"><span>${esc(d.label)}</span><span class="buttons small">${control}</span></div>`;
  }).join("")).join("") + `<p class="help">${esc(def.help)}</p>`;
}

const tabs = () => `<div class="tabs"><button data-act="tab:settings" class="${S.setup === "settings" ? "on" : ""}">Settings</button><button data-act="tab:connection" class="${S.setup === "connection" ? "on" : ""}">Connection</button></div>`;

function connectionPage() {
  const commands = Steps.setupCommands(Steps.newTokenId(1), { create: true, power: choice === "power" }).trim();
  return tabs() + `<div class="choices"><button data-act="choose:look" class="${choice === "look" ? "on" : ""}"><b>Look only</b><small>See every guest and host. The token cannot change anything.</small></button>`
    + `<button data-act="choose:power" class="${choice === "power" ? "on" : ""}"><b>Power buttons</b><small>Also start, shut down, reboot and suspend guests.</small></button></div>`
    + `<p>1.  Run this on Proxmox, as root</p><pre>${esc(commands)}</pre><p>2.  Copy everything it printed, and paste it here</p><p>3.  Connect. It is only saved if it works</p>`;
}

function hero() {
  const guest = Service.selectedGuest(), node = Service.selectedNode(), bad = Service.alarms();
  if (S.setup) return ["Omaprox", S.setup === "settings" ? "HOW OMAPROX BEHAVES" : "WHAT THE TOKEN MAY DO", "SETUP"];
  if (S.filtering) return ["Search", rows.filter((r) => r.kind === "guest").length + " MATCHING  ·  ESC TO LEAVE SEARCH", bad ? bad + (bad === 1 ? " ALERT" : " ALERTS") : ""];
  if (guest) return [guest.name, (guest.type === "lxc" ? "LXC " : "QEMU ") + guest.vmid + "  ·  " + guest.node.toUpperCase() + BACK, guest.status.toUpperCase()];
  if (node) return [node.name, "NODE  ·  " + node.status.toUpperCase() + BACK, node.status.toUpperCase()];
  return ["homelab", Cluster.clusterSummary(S.guests).toUpperCase() + "  ·  " + S.nodes.length + " NODES", bad ? bad + (bad === 1 ? " ALERT" : " ALERTS") : "ALL WELL"];
}

function legend() {
  if (S.question) return "⏎/y" + (S.question.action === "shutdown" ? "/s " : " ") + Power.powerWords(S.question.action).label.toLowerCase() + "   n/esc cancel";
  if (S.setup === "settings") return "tab connection   j/k move   h/l change   esc back";
  if (S.setup) return "1/2 choose   tab settings   esc back";
  if (S.filtering) return "⏎ open   esc leave";
  if (inPage()) return "h back   t console   o web   c copy   s start/stop   R reboot" + (Service.setting("graphs") === "Off" ? "" : "   g hour/day/week");
  return "j/k move   ⏎ stats   t console   o web   s start/stop   R reboot   / search   e settings";
}

const kept = new Map();
export function render() {
  if (!root) return;
  root.classList.toggle("open", S.open);
  root.inert = !S.open;
  rows = Service.rows();
  if (cursor && !inPage() && !rows.some((r) => r.key === cursor)) cursor = "";
  if (onCursor.last !== here()) onCursor.fn((onCursor.last = here()));
  const [title, meta, badge] = hero();
  put(root.querySelector("header"), (touch && (inPage() || S.setup || S.filtering) ? '<button class="back-to" data-act="back" aria-label="Back to the list">‹</button>' : MARK) + `<div><h3>${esc(title)}</h3><small>${esc(meta)}</small></div>${badge ? `<span class="badge">${esc(badge)}</span>` : ""}`);
  put(root.querySelector(".status"), S.filtering ? `<span class="find">${S.filter ? esc(S.filter) : '<span class="dim">Name, id, node or #tag</span>'}<i class="caret"></i></span>` : S.flash ? `<span class="dim">${esc(S.flash)}</span>` : "");
  put(root.querySelector("footer"), legend().split(/ {3,}/).map((h) => `<span>${esc(h).replace(/ (?=\S)/g, "&nbsp;")}</span>`).join(" "));
  if (S.setup) { kept.clear(); put(list, `<div class="page">${S.setup === "settings" ? settingsPage() : connectionPage()}</div>`); return; }

  // By key, so that a meter glides to its new figure instead of starting over.
  if (!kept.size) { list.textContent = ""; list.shown = null; }
  const seen = new Set();
  rows.forEach((row, at) => {
    let el = kept.get(row.key);
    if (!el) { el = document.createElement("div"); el.dataset.row = row.key; kept.set(row.key, el); }
    seen.add(row.key);
    el.className = "row " + row.kind + (row.key === cursor ? " here" : "") + (row.sectionTitle && at > 0 ? " first" : "");
    if (row.sectionTitle) el.dataset.title = row.sectionTitle; else delete el.dataset.title;
    // Drawn again only when it says something else: an open graph keeps its hover.
    put(el, (row.sectionTitle ? `<h4>${esc(row.sectionTitle)}</h4>` : "") + `<div class="in">${DRAW[row.kind](row)}</div>`);
    if (list.children[at] !== el) list.insertBefore(el, list.children[at] || null);
  });
  for (const [k, el] of kept) if (!seen.has(k)) { el.remove(); kept.delete(k); }
}

function put(el, html) {
  if (el.shown === html) return;
  const before = new Map([...el.querySelectorAll("[data-meter]")].map((m) => [m.dataset.meter, m.style.getPropertyValue("--at")]));
  el.innerHTML = html;
  el.shown = html;
  if (!Service.setting("smoothMeters")) return;
  for (const m of el.querySelectorAll("[data-meter]")) {
    const now = m.style.getPropertyValue("--at"), old = before.get(m.dataset.meter);
    if (old && old !== now) { m.style.setProperty("--at", old); void m.offsetWidth; m.style.setProperty("--at", now); }
  }
}

// ------------------------------------------------------------------- wiring

function clicked(event) {
  const el = event.target.closest("[data-act]"), rowEl = event.target.closest("[data-row]"), set = event.target.closest("[data-set]");
  if (rowEl && !inPage() && !S.setup) setCursor(rowEl.dataset.row);
  if (set) S.settingKey = set.dataset.set;
  if (el) {
    const [id, a, b] = el.dataset.act.split(":");
    const row = rowEl && rows.find((r) => r.key === rowEl.dataset.row);
    if (id === "back") goBack();
    else if (id === "session") session(guestOf(row));
    else if (id === "power") act(a);
    else if (id === "yes" || id === "no") Service.answer(id === "yes");
    else if (id === "range") { S.range = a; Service.look(); Service.changed(); }
    else if (id === "tab") setup(a);
    else if (id === "choose") { choice = a; S.power = a === "power"; Service.changed(); }
    else if (id === "flip") Service.save(Settings.byKey(a), !Service.setting(a));
    else if (id === "pick") Service.save(Settings.byKey(a), typeof Service.setting(a) === "number" ? Number(b) : b);
    return;
  }
  if (set) return Service.changed();
  if (rowEl && !inPage()) {
    const row = rows.find((r) => r.key === rowEl.dataset.row);
    if (S.question) return Service.answer(false);
    if (row && row.selectable && (row.kind === "guest" || row.kind === "node")) enter(row.key);
  }
}

function hover(event) {
  const chart = event.target.closest(".chart");
  root.querySelectorAll(".chart .hair").forEach((h) => { h.style.left = ""; });
  const when = root.querySelector(".axis .when"), h = S.history;
  if (!chart || !h || !h.charts.length) { if (when) when.textContent = ""; return; }
  const box = chart.querySelector("svg").getBoundingClientRect(), count = h.charts[0].lines[0].points.length;
  const at = Math.max(0, Math.min(count - 1, Math.round(((event.clientX - box.left) / box.width) * (count - 1))));
  root.querySelectorAll(".chart").forEach((el, n) => {
    el.querySelector(".hair").style.left = (at / (count - 1)) * 100 + "%";
    h.charts[n].lines.forEach((l, i) => { const v = l.points[at]; el.querySelector(`[data-now="${i}"]`).textContent = v === null ? (h.off[at] ? "off" : "—") : h.charts[n].bytes ? formatBytes(v) + "/s" : formatPercent(v); });
  });
  // A point stands for the time up to it: a minute in an hour's graph, an hour in a week's.
  const to = (h.end - (count - 1 - at) * h.step) * 1000, long = h.step >= 300, clock = { hour: "2-digit", minute: "2-digit" };
  when.textContent = new Date(long ? to - h.step * 1000 : to).toLocaleString("en-GB", h.range === "Week" ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" })
    + (long ? "–" + new Date(to).toLocaleTimeString("en-GB", clock) : "")
    + (!h.off[at] ? "" : h.charts[0].lines[0].points[at] === null ? " · off" : " · partly off");
}

export function mount(el, onWindow) {
  root = el;
  openWindow = onWindow;
  root.innerHTML = '<header></header><div class="status" aria-live="polite"></div><div class="list"></div><footer></footer>';
  list = root.querySelector(".list");
  // A right click, or a finger held on a row. iPhones have no event for that, and
  // other phones send contextmenu too, and a click when the finger is lifted.
  let held = false, finger = 0, from = null;
  const lift = () => { clearTimeout(finger); from = null; };
  const into = (target) => {
    const el = target.closest("[data-row]"), row = el && rows.find((r) => r.key === el.dataset.row);
    if (!row || inPage() || S.setup) return;
    setCursor(row.key);
    session(guestOf(row) || (row.kind === "node" ? Service.nodeBy(row.name) : null));
  };
  root.addEventListener("pointerdown", (event) => {
    lift();
    held = false;
    if (event.pointerType === "mouse") return;
    if (inPage()) return hover(event);
    if (event.target.closest("[data-act]")) return;
    from = [event.clientX, event.clientY];
    finger = setTimeout(() => { held = true; navigator.vibrate?.(12); into(event.target); }, 450);
  });
  root.addEventListener("pointermove", (event) => { if (from && Math.hypot(event.clientX - from[0], event.clientY - from[1]) > 10) lift(); });
  for (const type of ["pointerup", "pointercancel"]) root.addEventListener(type, lift);
  root.addEventListener("click", (event) => { if (held) held = false; else clicked(event); });
  root.addEventListener("contextmenu", (event) => { event.preventDefault(); if (!held) into(event.target); });
  root.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse" && !inPage() && !S.setup) {
      const el = event.target.closest(".row.guest, .row.node");
      if (el) setCursor(el.dataset.row);
    }
    if (inPage()) hover(event);
  });
  Service.onChange(render);
}

export const rowElement = (key) => kept.get(key) || null;
export const point = (key) => setCursor(key);
