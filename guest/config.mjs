// What Proxmox and the guest agent say about one guest.
import { apiBase, ipLiteral } from "../core/address.mjs";
import { cleanText, numberOf, textOf } from "../core/format.mjs";

/** @param {string} host @param {string} node @param {string} vtype @param {number|string} vmid @returns {string} */
export function guestStatusUrl(host, node, vtype, vmid) {
  return (
    apiBase(host) +
    "/nodes/" +
    encodeURIComponent(node) +
    "/" +
    vtype +
    "/" +
    vmid +
    "/status/current"
  );
}

/** @param {string} host @param {string} node @param {string} vtype @param {number|string} vmid @returns {string} */
export function guestConfigUrl(host, node, vtype, vmid) {
  return (
    apiBase(host) +
    "/nodes/" +
    encodeURIComponent(node) +
    "/" +
    vtype +
    "/" +
    vmid +
    "/config"
  );
}

// The one endpoint that needs more than VM.Audit: VM.GuestAgent.Audit, which
// PVEAuditor includes since Proxmox 9, and VM.Monitor on Proxmox 8. That is why
// it sits behind a setting that is off by default.
/** @param {string} host @param {string} node @param {number|string} vmid @returns {string} */
export function agentInterfacesUrl(host, node, vmid) {
  return (
    apiBase(host) +
    "/nodes/" +
    encodeURIComponent(node) +
    "/qemu/" +
    vmid +
    "/agent/network-get-interfaces"
  );
}

// Everything the panel wants out of a guest's config, normalized across the
// two guest types. Proxmox reports the same idea under different keys for LXC
// and QEMU, and the panel should not have to know which it is looking at.
/** @param {string} vtype @param {Record<string, any>|null} raw @returns {GuestConfig} */
export function readConfig(vtype, raw) {
  var config = raw || {};
  var ostype = cleanText(config.ostype);
  var out = {
    ostype: ostype,
    // QEMU ostypes for Windows are all w-prefixed: wxp, w2k, w2k3, w2k8,
    // wvista, win7, win8, win10, win11. Linux is l24/l26, and everything else
    // is solaris or other. LXC ostypes are distro names and never Windows.
    windows: vtype === "qemu" && /^w/.test(ostype),
    osLabel: osLabel(vtype, ostype),
    onboot: textOf(config.onboot) === "1",
    cores: numberOf(config.cores) || 0,
    sockets: numberOf(config.sockets) || 1,
    memoryMb: numberOf(config.memory) || 0,
    unprivileged: textOf(config.unprivileged) === "1",
    features: cleanText(config.features),
    agent:
      vtype === "qemu" && /(^|,)(1|enabled=1)/.test(textOf(config.agent)),
    description: cleanText(config.description),
    address: "",
  };

  // A container's address is in its own config, which costs nothing extra to
  // read. A VM's is not, which is the whole reason the agent setting exists.
  if (vtype === "lxc") {
    for (var key in config) {
      if (!/^net\d+$/.test(key)) continue;
      var ip = textOf(config[key]).match(/(?:^|,)ip=([^,\/]+)/);
      if (ip && ip[1] && ip[1] !== "dhcp" && ip[1] !== "manual") {
        out.address = ip[1];
        break;
      }
    }
  }

  return out;
}

/** @param {string} vtype @param {string} ostype @returns {string} */
export function osLabel(vtype, ostype) {
  var t = String(ostype || "");
  if (t === "") return vtype === "lxc" ? "container" : "vm";
  /** @type {Record<string, string>} */
  var windows = {
    win11: "Windows 11",
    win10: "Windows 10",
    win8: "Windows 8",
    win7: "Windows 7",
    wvista: "Windows Vista",
    wxp: "Windows XP",
    w2k: "Windows 2000",
    w2k3: "Windows Server 2003",
    w2k8: "Windows Server 2008",
  };
  if (Object.prototype.hasOwnProperty.call(windows, t)) return windows[t];
  if (t === "l26" || t === "l24") return "Linux";
  if (t === "solaris") return "Solaris";
  if (t === "other") return "Other";
  // LXC reports the distro directly: debian, ubuntu, alpine, archlinux, …
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// First routable address the agent reports. Loopback and link-local are
// skipped because neither is somewhere you can open a session to.
/** @param {any} raw @returns {string} */
export function readAgentAddress(raw) {
  var interfaces = raw && Array.isArray(raw.result) ? raw.result : [];
  for (var i = 0; i < interfaces.length; i++) {
    // The guest writes this list, an entry that is nothing included.
    var entry = interfaces[i] || {};
    var name = textOf(entry["name"]);
    if (name === "lo") continue;
    var addresses = Array.isArray(entry["ip-addresses"]) ? entry["ip-addresses"] : [];
    for (var a = 0; a < addresses.length; a++) {
      var ip = textOf(addresses[a] ? addresses[a]["ip-address"] : "");
      // The guest writes this list. Anything that is not an IP literal is not
      // an address, whatever it is meant to be.
      if (!ipLiteral(ip)) continue;
      // This computer under any of its names, or an address that only means
      // something on the guest's own link.
      if (/^(0|127|169\.254)\./.test(ip) || /^[0:]*(:ffff:(0|127)\..*|:[01]?)$/i.test(ip)
          || /^fe[89ab]/i.test(ip)) continue;
      return ip;
    }
  }
  return "";
}
