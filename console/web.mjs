// The web page a guest or node opens.
import { normalizeHost } from "../core/address.mjs";
import { glyphFor } from "../core/format.mjs";

// The web UI's deep link for one guest. Proxmox encodes the tree selection in
// the fragment; everything after the type/vmid pair is positional state the UI
// fills in itself.
/** @param {string} host @param {string} vtype @param {number|string} vmid @returns {string} */
export function webUiGuestUrl(host, vtype, vmid) {
  return normalizeHost(host) + "/#v1:0:=" + vtype + "%2F" + vmid;
}

/** @param {string} host @param {string} node @returns {string} */
export function webUiNodeUrl(host, node) {
  return normalizeHost(host) + "/#v1:0:=node%2F" + encodeURIComponent(node);
}

// Where a guest's web button goes. Plenty of guests are a thing you visit as
// much as a thing you log into — a NAS, a router, Home Assistant — and for
// those the Proxmox panel for the VM is one click short of where you were
// actually going. The page is answered at the console prompt, so this is the
// same string the user already typed once, and the Proxmox deep link stays the
// answer for every guest that never had one.
/** @param {string} host @param {Guest|null} guest @param {string} custom @returns {string} */
export function guestWebUrl(host, guest, custom) {
  var url = normalizeWebUrl(custom);
  if (url !== "") return url;
  if (!host || !guest) return "";
  return webUiGuestUrl(host, guest.type, guest.vmid);
}

// `nas.lan:5000` is what people type, and handing that to a browser as written
// makes it a search rather than a destination. Anything carrying a scheme that
// is not http(s) is refused rather than guessed at: this string is passed to
// omarchy-launch-browser, and `file://` or `javascript:` are not web pages
// anyone meant to pin to a VM.
/** @param {string} value @returns {string} */
export function normalizeWebUrl(value) {
  var url = String(value || "").trim();
  if (url === "") return "";
  // What the console prompt writes when you decline. The line has to exist so
  // the question is not asked again on the next console, but it is not a page:
  // without this it would normalise to the hostname "-".
  if (url === "-") return "";
  if (/^https?:\/\//i.test(url)) return url;
  // `nas.lan:5000` is a host and a port, not a scheme. The two are the same
  // grammar right up to the colon — dots and all — so what follows it is what
  // decides: digits are a port, anything else is a scheme, and a scheme that
  // is not http(s) is refused rather than guessed at. A NAS on a high port is
  // the single most likely thing anyone types here, and reading it as
  // `nas.lan:` + garbage would refuse the common case.
  if (/^[a-z][a-z0-9+.-]*:\d+(?:[\/?#]|$)/i.test(url)) return "https://" + url;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return "";
  return "https://" + url;
}

// The row of a page that leaves it: a session, named for what it is ("" when
// there is none to open), and the web page.
/** @param {string} key @param {string} session @returns {Row} */
export function openRow(key, session) {
  var actions = [{ id: "web", label: "Web page", glyph: glyphFor("web") }];
  if (session !== "") actions.unshift({ id: "session", label: session, glyph: glyphFor(session === "Remote desktop" ? "rdp" : "terminal") });
  return { kind: "open", key: key + "/open", actions: actions, selectable: false };
}
