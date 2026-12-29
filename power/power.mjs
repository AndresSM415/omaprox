// Power actions: the only writes Omaprox makes, and the words around them.
import { PAUSED, RUNNING, STOPPED } from "../cluster/cluster.mjs";
import { PLAIN_NAME, apiBase } from "../core/address.mjs";

// The only status endpoints Omaprox ever POSTs to. An action is looked up
// here before it becomes part of a URL, so no other string can reach one.
/** @type {Record<string, string>} */
export var POWER_ENDPOINTS = {
  start: "start",
  shutdown: "shutdown",
  reboot: "reboot",
  suspend: "suspend",
  resume: "resume",
};

// "" for anything that is not a known action on a plain QEMU or LXC guest.
/** @param {string} host @param {string} node @param {string} vtype @param {number|string} vmid @param {string} action @returns {string} */
export function powerUrl(host, node, vtype, vmid, action) {
  if (!Object.prototype.hasOwnProperty.call(POWER_ENDPOINTS, action)) return "";
  if (vtype !== "qemu" && vtype !== "lxc") return "";
  if (!/^\d+$/.test(String(vmid))) return "";
  // The node is the cluster's word, and part of a path: held to the plain-name
  // grammar, so not even a ".." (which curl would collapse) gets through.
  if (!PLAIN_NAME.test(String(node))) return "";
  return (
    apiBase(host) +
    "/nodes/" +
    encodeURIComponent(node) +
    "/" +
    vtype +
    "/" +
    vmid +
    "/status/" +
    POWER_ENDPOINTS[action]
  );
}

// A node's own status endpoint takes the action as its one parameter. These two
// bodies are the only ones Omaprox ever sends, looked up here like the
// endpoints above, so no other text can become one.
/** @type {Record<string, string>} */
export var NODE_COMMANDS = {
  reboot: "command=reboot",
  shutdown: "command=shutdown",
};

/** @param {string} action @returns {string} */
export function nodePowerBody(action) {
  return Object.prototype.hasOwnProperty.call(NODE_COMMANDS, action) ? NODE_COMMANDS[action] : "";
}

// "" for anything but a known action on a node with a plain name.
/** @param {string} host @param {string} node @param {string} action @returns {string} */
export function nodePowerUrl(host, node, action) {
  if (nodePowerBody(action) === "" || !PLAIN_NAME.test(String(node))) return "";
  return apiBase(host) + "/nodes/" + encodeURIComponent(node) + "/status";
}

// The task id a power action answers with comes from the server and goes into
// the next request's path, so it has to be one: Proxmox's UPID shape
// (UPID:node:pid:pstart:starttime:type:id:user:), for the node the action was
// sent to, and of a sensible length. The user is whatever Proxmox lets one be
// called: anything without a space, a colon or a slash.
/** @param {any} upid @param {string} node @returns {boolean} */
export function validUpid(upid, node) {
  var text = String(upid === undefined || upid === null ? "" : upid);
  if (text.length > 200 || !PLAIN_NAME.test(String(node))) return false;
  var parts = text.split(":");
  return parts.length === 9 && parts[0] === "UPID" && parts[1] === String(node)
    && /^[0-9A-Fa-f]{1,16}$/.test(parts[2]) && /^[0-9A-Fa-f]{1,16}$/.test(parts[3])
    && /^[0-9A-Fa-f]{1,16}$/.test(parts[4]) && /^[A-Za-z0-9_-]+$/.test(parts[5])
    && /^[A-Za-z0-9._-]*$/.test(parts[6]) && /^[^\s\/\u0000-\u001f\u007f]+$/.test(parts[7])
    && parts[8] === "";
}

// A power action answers at once with a task id (UPID); this is where to ask
// how that task went.
/** @param {string} host @param {string} node @param {string} upid @returns {string} */
export function taskStatusUrl(host, node, upid) {
  return (
    apiBase(host) +
    "/nodes/" +
    encodeURIComponent(node) +
    "/tasks/" +
    encodeURIComponent(upid) +
    "/status"
  );
}

// What each action is called on a button, while it runs and once it has, and
// what the confirmation says it will do to whatever is running in the guest.
/** @type {Record<string, {label: string, doing: string, done: string, ask: string}>} */
export var POWER_WORDS = {
  start:    { label: "Start",     doing: "starting…",      done: "started",   ask: "" },
  shutdown: { label: "Shut down", doing: "shutting down…", done: "shut down",
              ask: "The guest is asked to close its programs and power off. Work it cannot save is lost." },
  reboot:   { label: "Reboot",    doing: "rebooting…",     done: "rebooted",
              ask: "The guest is asked to restart. Open sessions and unsaved work end." },
  suspend:  { label: "Suspend",   doing: "suspending…",    done: "suspended",
              ask: "The guest is frozen in memory until you resume it. It stops answering meanwhile." },
  resume:   { label: "Resume",    doing: "resuming…",      done: "resumed",   ask: "" }
}

/** @param {string} action @returns {{label: string, doing: string, done: string, ask: string}} */
export function powerWords(action) {
  return Object.prototype.hasOwnProperty.call(POWER_WORDS, action) ? POWER_WORDS[action]
    : { label: action, doing: action + "…", done: action, ask: "" }
}

// Starting or resuming a guest cannot lose anyone's work. Shutting one down,
// rebooting it or pausing it can, so those ask once first.
/** @param {string} action @returns {boolean} */
export function powerNeedsConfirm(action) {
  return action === "shutdown" || action === "reboot" || action === "suspend"
}

// The actions a guest offers: "list" for its row in the overview, "guest" for
// the detail view, which adds suspend and resume. `paused` comes from the
// detail view's own status call (qmpstatus); the cluster-wide record reports a
// paused VM as running, so the list cannot tell and offers nothing that would
// need to. A locked guest (backup, migration, snapshot) and a template offer
// nothing: Proxmox would refuse. Containers have no suspend or resume, which Proxmox still
// marks experimental for them.
/** @param {Guest} guest @param {boolean} paused @param {string} view @returns {string[]} */
export function powerActions(guest, paused, view) {
  if (!guest || guest.lock || guest.template) return []
  var qemu = guest.type === "qemu"
  var detail = view === "guest"
  if (guest.status === STOPPED) return ["start"]
  if (paused || guest.status === PAUSED || guest.status === "suspended")
    return qemu && detail ? ["resume"] : []
  if (guest.status === RUNNING)
    return qemu && detail ? ["shutdown", "reboot", "suspend"] : ["shutdown", "reboot"]
  return []
}

// A node offers two, and no start: a host that is off cannot be asked. In the
// order a guest has them, so the same place never means the other action.
/** @param {PveNode|null} node @returns {string[]} */
export function nodePowerActions(node) {
  return node && node.status === "online" ? ["shutdown", "reboot"] : []
}

// What confirming a node's action does, with the number of guests it takes
// along. Every guest on it goes down, which is easy to forget from a button.
// `canWake` is whether Omaprox knows how to turn this host on again.
/** @param {string} action @param {PveNode} node @param {Guest[]} guests @param {boolean} [canWake] @returns {string} */
export function nodeQuestion(action, node, guests, canWake) {
  var running = guests.filter(function(g) { return g.node === node.name && g.status === RUNNING }).length
  return (running === 0 ? "No guest is running on it."
      : running === 1 ? "The guest running on it stops too."
      : "The " + running + " guests running on it stop too.")
    + (action === "shutdown" ? (canWake ? " Turning it back on from here only works on its own network."
        : " Nothing here can turn the host back on.")
      : " Only guests set to start at boot come back by themselves.")
}

// Proxmox answers a node's action with nothing to follow: it was sent, and that
// is all there is to know. It counts as under way while the node still shows
// the uptime it had, for at most ten minutes. A host that is down keeps its
// last figures, so this holds until it is back with a fresh uptime.
/** @param {{key: string, action: string, uptime: number, at: number}|null} sent @param {PveNode|null} node @param {number} now @returns {string} */
export function nodeGoing(sent, node, now) {
  return sent && node && sent.key === "node/" + node.name
    && node.uptime >= sent.uptime && now - sent.at < 600000 ? sent.action : ""
}

// The action in flight for this guest or node, if it has one.
/** @param {ModelState} state @param {string} key @returns {{key: string, action: string}|null} */
export function powerTaskFor(state, key) {
  return state.powerTask && state.powerTask.key === key ? state.powerTask : null
}
