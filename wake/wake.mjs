// Turning a host back on (Wake-on-LAN).
//
// It takes the address of the host's network card, which has to be known before
// the host is off. Proxmox has a field for it ("MAC address for Wake on LAN" in
// the node's options), so a filled-in field is both the address and the owner
// saying this host may be woken.
import { PLAIN_NAME, apiBase } from "../core/address.mjs";

/** @param {string} host @returns {string} */
export function clusterStatusUrl(host) { return apiBase(host) + "/cluster/status"; }

/** @param {string} host @param {string} node @returns {string} */
export function nodeWakeUrl(host, node) {
  return PLAIN_NAME.test(String(node))
    ? apiBase(host) + "/nodes/" + encodeURIComponent(node) + "/config?property=wakeonlan" : "";
}

// The node that answered, out of GET /cluster/status: the one at the address
// Omaprox talks to, and so the one missing when that address goes quiet.
/** @param {any} data @returns {string} */
export function answeringNode(data) {
  if (!Array.isArray(data)) return "";
  for (var i = 0; i < data.length; i++) {
    var item = data[i];
    if (item && item.type === "node" && Number(item.local) === 1 && PLAIN_NAME.test(String(item.name)))
      return String(item.name);
  }
  return "";
}

export var MAC_ADDRESS = /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/;

// The address out of the node's wakeonlan field, "" when it is not set. The
// field may also name an interface and a broadcast address; those are about
// one Proxmox node waking another, and where this computer sends is not
// something for the server to say.
/** @param {any} data @returns {string} */
export function wakeAddress(data) {
  var parts = String((data && data.wakeonlan) || "").split(",");
  for (var i = 0; i < parts.length; i++) {
    var value = parts[i].trim().replace(/^mac=/, "");
    if (MAC_ADDRESS.test(value)) return value.toLowerCase();
  }
  return "";
}

// The `host = mac name` lines bin/omaprox-wake keeps in ~/.config/omaprox/wake.
/** @param {string} text @returns {Record<string, {mac: string, name: string}>} */
export function parseWakeStore(text) {
  /** @type {Record<string, {mac: string, name: string}>} */
  var out = Object.create(null);
  var lines = String(text || "").split("\n");
  for (var i = 0; i < lines.length; i++) {
    var entry = lines[i].match(/^\s*([^\s=#]+)\s*=\s*(\S+)\s+(\S+)\s*$/);
    if (entry && MAC_ADDRESS.test(entry[2]) && PLAIN_NAME.test(entry[3]))
      out[entry[1]] = { mac: entry[2].toLowerCase(), name: entry[3] };
  }
  return out;
}

// A node's detail is built from the cluster-wide record alone: the one call
// already carries cpu, memory, disk and uptime for every node, so nothing
// extra has to be fetched to fill this screen.
// The host has stopped answering and its address is known: a line saying so and
// a button to turn it on, or how the attempt is going.
/** @param {{name: string, waking: boolean, problem: string}} wake @param {boolean} selectable @returns {Row} */
export function wakeRow(wake, selectable) {
  return {
    kind: "power", key: "wake", guestKey: "wake", name: wake.name,
    actions: wake.waking ? [] : [{ id: "wake", label: "Turn on" }],
    pending: wake.waking ? "waking " + wake.name + "… this can take a few minutes"
      : wake.problem || wake.name + " is not answering",
    // Still a row while waking, so the cursor stays put and a second Enter
    // does not land on the guest below.
    selectable: selectable
  }
}
