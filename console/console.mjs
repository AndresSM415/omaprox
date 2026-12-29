// Where a console goes, and the command that opens it.
import { PLAIN_NAME, validAddress } from "../core/address.mjs";

// The lines a console helper writes to ~/.config/omaprox/addresses the first
// time it has to ask, in the same `key = value` style as the token file. The key
// is server/vmid/name (storeKey). Before 1.0.0 it was the vmid alone.
/** @param {string} text @returns {Record<string, string>} */
export function parseAddressStore(text) {
  /** @type {Record<string, string>} */
  var out = {};
  var lines = String(text || "").split("\n");
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line === "" || line.charAt(0) === "#") continue;
    var pair = line.match(/^(\d+|[^\s=\/]+\/\d+\/[^\s=\/]+)\s*=\s*(.+)$/);
    if (pair) out[pair[1]] = pair[2].trim();
  }
  return out;
}

// The guest's name, as a command can carry it. A VM without a name is reported
// as "VM 105", and the space in it is Proxmox's own and no name anyone chose.
/** @param {{vmid: number|string, name?: string}} guest @returns {string} */
export function consoleName(guest) {
  var name = String(guest.name || "");
  return name.toLowerCase() === "vm " + guest.vmid ? "vm" + guest.vmid : name;
}

// What an answer from the prompt is filed under. A vmid alone names a different
// machine on another server, and on the same one once the guest was deleted and
// its number used again, so the server and the guest's name are part of it. The
// helpers build the same key (guest_key).
/** @param {string} server @param {{vmid: number|string, name?: string}} guest @returns {string} */
export function storeKey(server, guest) {
  return server + "/" + guest.vmid + "/" + consoleName(guest);
}

// Whether an address was typed for this number that may be another machine's:
// the guest had another name, or the server was not written down yet. It is not
// used, but it means asking: the helper offers it as the answer.
/** @param {Record<string, string>|null} stored @param {string} server @param {{vmid: number|string, name?: string}} guest @returns {boolean} */
export function hasOldAddress(stored, server, guest) {
  var vmid = String(guest.vmid), key = storeKey(server, guest);
  for (var k in stored || {})
    if (k !== key && (k === vmid || k.indexOf(server + "/" + vmid + "/") === 0)
        && validAddress(/** @type {Record<string, string>} */ (stored)[k])) return true;
  return false;
}

// Where a console session should point. In priority order: an explicit
// override, then what you typed at the prompt, then whatever the guest itself
// told us (an agent reports whichever interface it likes, and a VM with a
// docker bridge offers 172.17.0.1, so a typed answer has to win), then the
// guest's name, which is a working hostname on any network with sane DNS.
//
// The answer says whether anything real backed it up. `known: false` means every source came up empty and this is the guest's
// own name, offered as a last resort rather than confirmed to reach anything —
// that distinction is what tells a console helper whether to just connect or
// to ask first.
//
// A source holding something that is not an address is skipped, not used:
// the agent's answer comes from inside the guest, and the stored and
// configured ones are files anyone could have edited by hand.
/** @param {{vmid: number|string, name?: string}} guest @param {GuestConfig|null} config @param {string} agentAddress @param {Record<string, string>|null} overrides @param {Record<string, string>|null} stored @param {string} server @returns {{address: string, known: boolean}} */
export function resolveAddress(guest, config, agentAddress, overrides, stored, server) {
  var candidates = [
    overrides ? overrides[String(guest.vmid)] : "",
    stored ? stored[storeKey(server, guest)] : "",
  ];
  if (!hasOldAddress(stored, server, guest) || validAddress(candidates[1]))
    candidates.push(config ? config.address : "", agentAddress);
  for (var i = 0; i < candidates.length; i++) {
    var candidate = String(candidates[i] || "").trim();
    if (candidate !== "" && validAddress(candidate))
      return { address: candidate, known: true };
  }
  return { address: consoleName(guest), known: false };
}

// These are what a hand-written override would look like, and what the README
// documents. The plugin routes its *own* defaults through bin/omaprox-ssh
// instead, which is the same command plus a one-time offer to install an SSH
// key so the password stops being asked for. Setting either of these in
// shell.json opts out of that and runs exactly what you wrote.
export var DEFAULT_LXC_CONSOLE = "ssh -t {nodeUser}@{node} pct enter {vmid}";

export var DEFAULT_VM_CONSOLE = "ssh -t {guestUser}@{address}";

export var DEFAULT_RDP_CONSOLE =
  "xfreerdp3 /v:{address} /dynamic-resolution +clipboard";

// Used instead of the above when an rdpUser is configured. There is no
// password equivalent and there will not be one: a password in shell.json is a
// password in every backup and paste of that file. FreeRDP prompts for it on
// the terminal the console opens in, which is the right place to type one.
export var DEFAULT_RDP_CONSOLE_USER =
  "xfreerdp3 /v:{address} /u:{rdpUser} /dynamic-resolution +clipboard";

// What a value from the cluster may contain before any console is opened
// with it: what Proxmox itself allows in ids, names and addresses. A launch
// passes through more than one interpreter — bash for a template, and
// uwsm-app, which starts the terminal through systemd and substitutes ${VAR}
// and $$ in its arguments whatever their shell quoting (measured) — and none
// of these characters means anything to either. Values from your own
// settings (the users) are not checked; they are quoted like everything else.
/** @param {Record<string, unknown>} values @returns {string} */
export function consoleValueError(values) {
  /** @type {Record<string, RegExp>} */
  var rules = {
    vmid: /^\d+$/,
    name: PLAIN_NAME,
    node: PLAIN_NAME,
  };
  for (var key in values) {
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    var value = values[key] === undefined || values[key] === null ? "" : String(values[key]);
    if (Object.prototype.hasOwnProperty.call(rules, key)) {
      if (!rules[key].test(value)) return "Not opening a console: the " + key + " has characters a command cannot carry safely";
    } else if (key === "address" || key === "host") {
      if (value !== "" && !validAddress(value)) return "Not opening a console: the " + key + " is not a hostname or IP address";
    }
  }
  return "";
}

// A template becomes one command string, with each placeholder replaced by
// its value quoted for where it sits in the template:
//   bare        ssh {guestUser}@{address}     'root'@'10.0.0.5'
//   in "…"      ssh "{guestUser}@{address}"   escaped for double quotes
//   in '…'      ssh host 'pct enter {vmid}'   escaped for single quotes
// so every template that worked before still does, an empty value stays an
// empty argument (''), and nothing else about the template changes: no
// positional parameters, no IFS, its own globbing and $1 as they were. A value
// is never read as code in any of the three. The cluster's values are also
// held to consoleValueError first, which is what keeps them inert when a
// template hands one on to something that parses it again (an ssh remote
// command is re-read by the remote shell), or nests it somewhere this does not
// track, such as $( ) inside double quotes.
/** @param {string} template @param {Record<string, unknown>} values @returns {{script: string, error: string}} */
export function renderCommand(template, values) {
  var problem = consoleValueError(values);
  if (problem !== "") return { script: "", error: problem };
  var text = String(template || "");
  var placeholder = /^\{(vmid|name|node|host|address|nodeUser|guestUser|rdpUser)\}/;
  var out = "";
  var state = "plain";
  var i = 0;
  while (i < text.length) {
    var found = placeholder.exec(text.slice(i));
    if (found) {
      var raw = values[found[1]];
      var value = raw === undefined || raw === null ? "" : String(raw);
      if (state === "single") out += value.replace(/'/g, "'\\''");
      else if (state === "double") out += value.replace(/[\\"$`]/g, "\\$&");
      else out += shellQuote(value);
      i += found[0].length;
      continue;
    }
    var c = text.charAt(i);
    // A backslash outside single quotes escapes the next character, so an
    // escaped quote does not open or close anything.
    if (c === "\\" && state !== "single" && i + 1 < text.length) {
      out += c + text.charAt(i + 1);
      i += 2;
      continue;
    }
    if (state === "plain" && c === "'") state = "single";
    else if (state === "plain" && c === '"') state = "double";
    else if (state === "single" && c === "'") state = "plain";
    else if (state === "double" && c === '"') state = "plain";
    out += c;
    i++;
  }
  return { script: out, error: "" };
}

// Single-quote for POSIX shells, closing and reopening around embedded quotes.
/** @param {unknown} value @returns {string} */
export function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}
