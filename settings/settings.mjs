// The settings that have a place in the panel, and what each value is called.
//
// The rest stay in shell.json on purpose. The console commands are lines that
// run on this computer, where a stray paste should not become one, and the
// token's and certificate's paths belong to connecting.

// Which Omaprox this is, for the foot of the page. Written here and not read from
// the manifest: after an update the old code runs until the shell restarts, and
// this says which one is running. A test holds the two together.
export var VERSION = "1.0.0";
export var PROJECT = "https://github.com/AndresSM415/omaprox";

/** @type {{title: string, rows: Setting[]}[]} */
export var GROUPS = [
  { title: "LIST", rows: [
    { key: "refreshIntervalSec", label: "Refresh every", kind: "pick", fallback: 10, options: [5, 10, 30, 60], unit: "s", min: 5, max: 300,
      help: "How often the list and the meters are read again." },
    { key: "showRunningCount", label: "Running count on the bar", kind: "switch", fallback: true,
      help: "The number of running guests, beside the icon." },
    { key: "runningFirst", label: "Running guests first", kind: "switch", fallback: false,
      help: "Guests that are turned off go to the end of their section." },
    { key: "hideStopped", label: "Hide guests that are off", kind: "switch", fallback: false,
      help: "Searching still finds them, and one that should be running still shows as an alert." },
    { key: "showTemplates", label: "Show templates", kind: "switch", fallback: false,
      help: "Frozen guests that Proxmox copies new ones from. They never run." },
    { key: "smoothMeters", label: "Smooth meters", kind: "switch", fallback: true,
      help: "Meters glide to a new value instead of jumping." }
  ] },
  { title: "GRAPHS", rows: [
    { key: "graphs", label: "Show", kind: "pick", fallback: "CPU and memory", options: ["Off", "CPU and memory", "All"], names: { "Off": "off", "CPU and memory": "CPU, memory", "All": "all" },
      help: "On the page of a guest or a host. All adds the network and the disks." },
    { key: "graphRange", label: "Start with the last", kind: "pick", fallback: "Hour", options: ["Hour", "Day", "Week"], names: { "Hour": "hour", "Day": "day", "Week": "week" },
      help: "The buttons on the page, or g, change it while you look." }
  ] },
  { title: "WARNINGS", rows: [
    { key: "notifications", label: "Desktop notifications", kind: "switch", fallback: true,
      help: "When a guest or host goes down or storage fills up, while this panel is closed." },
    { key: "memWarnPercent", label: "Memory warning at", kind: "pick", fallback: 90, options: [80, 90, 95], unit: "%", min: 50, max: 100,
      help: "Guests and hosts using more than this need attention." },
    { key: "storageWarnPercent", label: "Storage warning at", kind: "pick", fallback: 85, options: [0, 80, 85, 90], names: { "0": "off" }, unit: "%", min: 0, max: 100,
      help: "Storage fuller than this needs attention." }
  ] },
  { title: "CONSOLES", rows: [
    { key: "nodeSshUser", label: "SSH user, hosts", kind: "text", fallback: "root",
      help: "Also how a container's console gets to its host." },
    { key: "guestSshUser", label: "SSH user, Linux VMs", kind: "text", fallback: "root",
      help: "Who to log in as on a VM." },
    { key: "rdpUser", label: "Windows user", kind: "text", fallback: "", empty: "ask me", spaces: true,
      help: "Only the name. The password is asked for once and kept in your keyring." },
    { key: "agentAddresses", label: "Ask VMs for their address", kind: "switch", fallback: false,
      help: "Reads it from the guest agent. On Proxmox 8 the token needs VM.Monitor for that." }
  ] }
];

/** @type {Setting[]} */
export var ALL = GROUPS.reduce(function(all, g) { return all.concat(g.rows) }, /** @type {Setting[]} */ ([]));

/** @param {string} key @returns {Setting} */
export function byKey(key) { return ALL.filter(function(s) { return s.key === key })[0] }

// What a setting is now, as the page shows it: a number, a name or on and off.
// Read the way the service reads it, so the page never shows what is not in use.
/** @param {Setting} def @param {any} settings @returns {any} */
export function current(def, settings) {
  var raw = settings ? settings[def.key] : undefined;
  if (raw === undefined || raw === null || typeof raw === "object") return def.fallback;
  if (def.kind === "switch") return typeof raw === "boolean" ? raw : /^(on|true|yes|1)$/i.test(String(raw));
  if (typeof def.fallback === "number") { var n = parseInt(String(raw), 10); return isFinite(n) ? Math.max(def.min || 0, Math.min(def.max || n, n)) : def.fallback; }
  if (def.kind === "pick") return (def.options || []).indexOf(raw) >= 0 ? raw : def.fallback;
  return String(raw).trim() || def.fallback;
}

// The values to choose from, as { value, label }. One set by hand that is none
// of them is listed as well, in its place, or choosing would quietly lose it.
/** @param {Setting} def @param {any} now @returns {{value: string, label: string}[]} */
export function choices(def, now) {
  var values = (def.options || []).slice();
  if (values.indexOf(now) < 0) values.push(now);
  if (typeof now === "number") values.sort(function(a, b) { return Number(a) - Number(b) });
  return values.map(function(v) {
    return { value: String(v), label: def.names && def.names[String(v)] || String(v) + (def.unit || "") };
  });
}

// The neighbour of a value, for the arrow keys. It stops at both ends.
/** @param {Setting} def @param {any} now @param {number} by @returns {any} */
export function neighbour(def, now, by) {
  if (def.kind === "switch") return by > 0;
  var all = choices(def, now).map(function(c) { return c.value });
  var at = Math.max(0, Math.min(all.length - 1, all.indexOf(String(now)) + by));
  return typeof now === "number" ? Number(all[at]) : all[at];
}

// Why a typed name cannot be used, or "". It becomes half of user@host, or a
// remote desktop's user, and both helpers refuse the same things.
/** @param {Setting} def @param {string} text @returns {string} */
export function textProblem(def, text) {
  var t = String(text).trim();
  if (t.charAt(0) === "-") return "A name cannot start with a dash";
  if (/[\u0000-\u001f\u007f]/.test(t) || (!def.spaces && /\s/.test(t))) return "A name cannot have spaces in it";
  if (t.length > 64) return "That is too long for a name";
  return "";
}

// The bar entry with one setting changed, everything else in it kept, those
// this file knows nothing of included. The default is written as no entry at
// all, so shell.json only ever holds what someone chose.
/** @param {any} settings @param {Setting} def @param {any} value @returns {Record<string, any>} */
export function changed(settings, def, value) {
  /** @type {Record<string, any>} */
  var next = {};
  for (var key in settings || {}) if (key !== "id" && key !== def.key) next[key] = settings[key];
  var v = typeof value === "string" ? value.trim() : value;
  if (v !== def.fallback && !(def.kind === "text" && v === "")) next[def.key] = def.kind === "switch" ? (v ? "On" : "Off") : v;
  return next;
}

// Which consoles have a command of their own in shell.json.
/** @param {any} settings @returns {string} */
export function ownCommands(settings) {
  var names = [["lxcConsoleCommand", "containers"], ["vmConsoleCommand", "Linux VMs"], ["rdpCommand", "Windows"]];
  return names.filter(function(n) { var own = settings && settings[n[0]]; return typeof own === "string" && own.trim() !== "" })
    .map(function(n) { return n[1] }).join(", ");
}
