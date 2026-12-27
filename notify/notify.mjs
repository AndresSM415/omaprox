// What is worth a desktop message: what went down between two answers.
import { RUNNING, STOPPED, guestKey } from "../cluster/cluster.mjs";
import { formatBytes, formatPercent } from "../core/format.mjs";

// The same guest, host or storage is not mentioned again for this long, so one
// that keeps crashing is one message and not a stream of them.
export var REPEAT_MS = 600000;

// And all together no more than this many in that time, whatever a server says.
export var MAX_MESSAGES = 6;

// How long something Omaprox was told to do explains a guest that is off.
export var EXPECTED_MS = 900000;

/** @param {Record<string, number>} times @param {number} now @param {number} keepMs @returns {Record<string, number>} */
export function recent(times, now, keepMs) {
  /** @type {Record<string, number>} */
  var out = {}
  for (var key in times) if (now - times[key] < keepMs) out[key] = times[key]
  return out
}

// Compares an answer with the one before it. `last` is what this returned for
// that one, or null. The first answer, and one after a gap (the laptop slept,
// the screen was locked, the host was away), only sets the starting point:
// what happened meanwhile is on the panel, and is not news.
//
// A guest or host counts as down when two answers in a row say so. A reboot can
// leave a guest off for a second, and one answer can fall right there. A guest
// that is locked is being backed up, moved or the like, so it is not judged
// until that is over.
//
//   expected   what was turned off or restarted from here, and when, by key
/** @param {NotifyState|null} last @param {{guests: Guest[], nodes: PveNode[], storages: Storage[], full: Record<string, boolean>, expected: Record<string, number>, now: number, maxGapMs: number}} seen @returns {{next: NotifyState, news: NewsItem[]}} */
export function compare(last, seen) {
  var from = last && seen.now - last.at <= seen.maxGapMs ? last : null
  /** @type {NotifyState} */
  var next = { at: seen.now, up: {}, off: {}, full: {}, told: recent(last ? last.told : {}, seen.now, REPEAT_MS) }
  /** @type {NewsItem[]} */
  var news = []
  var expected = recent(seen.expected, seen.now, EXPECTED_MS)

  /** @param {string} key @param {() => NewsItem} item */
  function tell(key, item) {
    if (next.told[key] !== undefined) return
    next.told[key] = seen.now
    news.push(item())
  }

  // One thing that is either up or down, and what to say when it went down.
  /** @param {string} key @param {boolean} isUp @param {boolean} isDown @param {boolean} known @param {() => NewsItem} item */
  function follow(key, isUp, isDown, known, item) {
    if (isUp) { next.up[key] = true; return }
    if (!from) return
    if (!isDown) { if (from.up[key] || from.off[key]) next.up[key] = true; return }
    if (from.off[key]) { if (!known) tell(key, item) }
    else if (from.up[key]) next.off[key] = true
  }

  seen.nodes.forEach(function(node) {
    var key = "node/" + node.name
    follow(key, node.status === "online", node.status === "offline", expected[key] !== undefined,
      function() { return { kind: "node", name: node.name, detail: "" } })
  })
  seen.guests.forEach(function(g) {
    if (g.template) return
    follow(guestKey(g), g.status === RUNNING, g.status === STOPPED && g.lock === "",
      expected[guestKey(g)] !== undefined || expected["node/" + g.node] !== undefined,
      function() { return { kind: "guest", name: g.name, detail: (g.type === "lxc" ? "Container " : "VM ") + g.vmid + " on " + g.node } })
  })
  seen.storages.forEach(function(s) {
    if (!seen.full[s.key]) return
    next.full[s.key] = true
    if (from && !from.full[s.key]) tell(s.key, function() {
      return { kind: "storage", name: s.name, detail: formatPercent(s.disk / s.maxdisk) + " used" + (s.shared ? "" : " on " + s.node) + ", " + formatBytes(s.maxdisk - s.disk) + " left" }
    })
  })
  return { next: next, news: news }
}

// A name as it goes into a message. Omarchy draws the body as rich text, and a
// name comes from the server.
/** @param {string} name @returns {string} */
function shown(name) {
  return String(name).replace(/[<>&]/g, "").slice(0, 64)
}

// The messages for that news, at most one of each kind. Every headline and body
// starts with a word of ours: the command that sends them takes one that looks
// like an option as an option.
/** @param {NewsItem[]} news @returns {{headline: string, body: string}[]} */
export function messages(news) {
  var kinds = [
    { kind: "node", word: "Offline: ", many: " Proxmox hosts", one: function() { return "The cluster cannot reach this Proxmox host." }, list: "Not reachable: " },
    { kind: "guest", word: "Stopped: ", many: " guests", one: function(/** @type {NewsItem} */ n) { return shown(n.detail) + " is no longer running." }, list: "No longer running: " },
    { kind: "storage", word: "Almost full: ", many: " storages", one: function(/** @type {NewsItem} */ n) { return shown(n.detail) + "." }, list: "Filling up: " },
    { kind: "host", word: "Not answering: ", many: "", one: function() { return "Proxmox has not answered for a while. The host may be off." }, list: "No answer from: " }
  ]
  /** @type {{headline: string, body: string}[]} */
  var out = []
  kinds.forEach(function(k) {
    var of = news.filter(function(n) { return n.kind === k.kind })
    if (of.length === 0) return
    if (of.length === 1) { out.push({ headline: k.word + shown(of[0].name), body: k.one(of[0]) }); return }
    var names = of.slice(0, 5).map(function(n) { return shown(n.name) })
    out.push({ headline: k.word + of.length + k.many,
      body: k.list + names.join(", ") + (of.length > names.length ? " and " + (of.length - names.length) + " more" : "") })
  })
  return out
}

// The command for one message. A click on it opens the panel. No word of the
// message can reach that part: it comes last and is always the same.
/** @param {{headline: string, body: string}} message @returns {string[]} */
export function command(message) {
  return ["timeout", "5", "omarchy-notification-send", "--app-name", "Omaprox", "-u", "normal", "-g", "\uf233",
    message.headline, message.body, "--exec", "omarchy-shell", "io.github.andressm415.omaprox", "open"]
}
