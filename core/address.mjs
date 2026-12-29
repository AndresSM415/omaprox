// Hosts and addresses: what counts as one, and how the Proxmox host is written.

// A host or address that is safe to hand to ssh, FreeRDP or a URL: a DNS name,
// an IPv4 literal or an IPv6 literal, each with an optional port. Everything
// that reaches a console passes through here, and some of it is reported by
// the guest itself (the agent's interface list, which a compromised VM writes
// whatever it likes into), so it is checked rather than trusted. A newline in
// an address would become a second FreeRDP argument (`/drive:` would share
// your home directory with that VM), and a leading dash would become an ssh
// option. None of these patterns can start with a dash, and none admits
// whitespace, quotes, slashes or `@`.
/** @param {unknown} value @returns {boolean} */
export function validAddress(value) {
  var s = String(value === undefined || value === null ? "" : value);
  if (s === "" || s.length > 253) return false;
  if (/^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?(?::\d{1,5})?$/.test(s)) return true;
  if (/^\[[0-9A-Fa-f:.]+\](?::\d{1,5})?$/.test(s)) return true;
  // A bare IPv6 literal, as the guest agent reports one.
  return /^[0-9A-Fa-f:.]+$/.test(s) && (s.match(/:/g) || []).length >= 2;
}

// An IP literal and nothing else: what a guest agent's interface list is
// supposed to contain, and all of it that is used.
/** @param {unknown} value @returns {boolean} */
export function ipLiteral(value) {
  var s = String(value || "");
  var v4 = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    for (var i = 1; i <= 4; i++) if (Number(v4[i]) > 255) return false;
    return true;
  }
  return s.length <= 45 && /^[0-9A-Fa-f:.]+$/.test(s) && (s.match(/:/g) || []).length >= 2;
}

// Why `host` cannot be used, or "" when it can. The API token travels with
// every request, so it only ever goes over HTTPS, to something that is plainly
// a host. `http://` is refused rather than quietly upgraded: whoever wrote it
// may have meant it, and rewriting the scheme would hide that the setting is
// wrong. A path, a query or a `user@` part is refused for the same reason.
/** @param {string} host @returns {string} */
export function hostError(host) {
  var h = String(host || "").trim().replace(/\s+/g, "");
  if (h === "") return "";
  var scheme = h.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (scheme && scheme[1].toLowerCase() !== "https")
    return "host must use https:// — the API token travels with every request";
  var authority = h.replace(/^https:\/\//i, "").replace(/\/+$/, "");
  if (!validAddress(authority))
    return "host must be a hostname or address, optionally with a port: " + authority;
  return "";
}

// Proxmox is https on 8006 unless told otherwise, and everyone writes the host
// without either. Filling both in means `pve01.lan` is a valid setting.
/** @param {string} host @returns {string} */
export function normalizeHost(host) {
  var h = String(host || "").trim();
  if (h === "") return "";
  h = h.replace(/\s+/g, "");
  if (!/^https?:\/\//i.test(h)) h = "https://" + h;
  h = h.replace(/^https?/i, function(scheme) { return scheme.toLowerCase() }).replace(/\/+$/, "");
  var authority = h.replace(/^https?:\/\//i, "");
  // A bare IPv6 address gets the brackets a URL needs. All of it is the
  // address: a port after one can only be written with the brackets there.
  if (/^[0-9A-Fa-f:.]+$/.test(authority) && (authority.match(/:/g) || []).length >= 2) {
    h = h.slice(0, h.length - authority.length) + "[" + authority + "]";
    authority = "[" + authority + "]";
  }
  // Port detection has to survive IPv6 literals, where the colons inside the
  // brackets are part of the address rather than a port.
  if (!/:\d+$/.test(authority)) h += ":8006";
  return h;
}

/** @param {string} host @returns {string} */
export function apiBase(host) {
  return normalizeHost(host) + "/api2/json";
}

// The host with the scheme and port stripped — what you would hand to ssh.
// Unlike hostLabel this keeps the domain, because this one has to resolve.
/** @param {string} host @returns {string} */
export function hostAuthority(host) {
  return normalizeHost(host)
    .replace(/^https?:\/\//i, "")
    .replace(/:\d+$/, "");
}

// The Proxmox server as saved answers name it: always with its port, and in one
// case, so one server written two ways is still one.
/** @param {string} host @returns {string} */
export function serverKey(host) {
  return normalizeHost(host).replace(/^https?:\/\//i, "").toLowerCase();
}

// The bare hostname, for the panel title. `pve01` reads as the name of the
// thing you are looking at; `https://pve01.lan:8006` reads as a config value
// that leaked into the UI.
//
// Only a name gets shortened to its first label. An address has no
// less-qualified form — trimming 10.0.20.2 at the first dot leaves "10", which
// is not the name of anything.
/** @param {string} host @returns {string} */
export function hostLabel(host) {
  var h = normalizeHost(host)
    .replace(/^https?:\/\//i, "")
    .replace(/:\d+$/, "");
  if (/^\d+(\.\d+){3}$/.test(h)) return h; // IPv4
  if (h.indexOf("[") === 0 || h.indexOf(":") >= 0) return h; // IPv6
  var dot = h.indexOf(".");
  return dot > 0 ? h.slice(0, dot) : h;
}

// A cluster name as Proxmox itself allows one: letters, digits, dots,
// underscores and hyphens, starting with a letter or digit. Guest and node
// names that fail it never reach a command or a request path.
export var PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// The host as typed, without scheme or port: what bin/omaprox-wake files the
// address under and looks up on the network.
/** @param {string} host @returns {string} */
export function hostName(host) {
  return normalizeHost(host).replace(/^https?:\/\//i, "").replace(/:\d+$/, "");
}
