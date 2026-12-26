// Request building and response parsing for the Proxmox VE API. Pure functions
// only — Service.qml owns everything mutable and calls in here for strings.

// ---------------------------------------------------------------- credentials

// The token file is a few `key = value` lines. It is parsed rather than
// required in a fixed order because the natural thing to paste out of the
// Proxmox token dialog is the id and the secret, in whichever order they
// happen to land on the clipboard.
//
// Recognised forms:
//   token   = user@realm!name=uuid      the whole thing on one line
//   tokenid = user@realm!name           id and secret split across two
//   secret  = uuid
//   host    = https://pve01.lan:8006    optional, overrides the setting
//
// A bare `user@realm!name=uuid` line with no key also works, because that is
// exactly what Proxmox prints when the token is created.
/** @param {string} text @returns {{token: string, host: string, error: string}} */
function parseCredentials(text) {
  var out = { token: "", host: "", error: "" };
  var id = "";
  var secret = "";
  var lines = String(text || "").split("\n");

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line === "" || line.charAt(0) === "#") continue;

    // A whole token on its own line: user@realm!name=uuid
    var bare = line.match(/^([^\s=@]+@[^\s=@!]+![^\s=]+)=(\S+)$/);
    if (bare) {
      id = bare[1];
      secret = bare[2];
      continue;
    }

    var pair = line.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*[:=]\s*(.*)$/);
    if (!pair) continue;
    var key = pair[1].toLowerCase().replace(/[_-]/g, "");
    var value = pair[2].trim().replace(/^["']|["']$/g, "");
    if (value === "") continue;

    if (key === "token" || key === "apitoken" || key === "pveapitoken") {
      // Tolerate the PVEAPIToken= prefix being pasted along with the value.
      out.token = value.replace(/^PVEAPIToken\s*=\s*/i, "");
    } else if (key === "tokenid" || key === "id" || key === "user") {
      id = value;
    } else if (key === "secret" || key === "tokensecret" || key === "value") {
      secret = value;
    } else if (key === "host" || key === "url" || key === "server") {
      out.host = value;
    }
  }

  if (out.token === "" && id !== "" && secret !== "")
    out.token = id + "=" + secret;
  if (out.token !== "" && out.token.indexOf("!") < 0)
    out.error =
      "the token is missing its !name part — expected user@realm!name=uuid";
  return out;
}

// ---------------------------------------------------------------- addressing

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
function validAddress(value) {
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
function ipLiteral(value) {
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
function hostError(host) {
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
function normalizeHost(host) {
  var h = String(host || "").trim();
  if (h === "") return "";
  h = h.replace(/\s+/g, "");
  if (!/^https?:\/\//i.test(h)) h = "https://" + h;
  h = h.replace(/\/+$/, "");
  // Port detection has to survive IPv6 literals, where the colons inside the
  // brackets are part of the address rather than a port.
  var authority = h.replace(/^https?:\/\//i, "");
  if (!/:\d+$/.test(authority)) h += ":8006";
  return h;
}

/** @param {string} host @returns {string} */
function apiBase(host) {
  return normalizeHost(host) + "/api2/json";
}

// The host with the scheme and port stripped — what you would hand to ssh.
// Unlike hostLabel this keeps the domain, because this one has to resolve.
/** @param {string} host @returns {string} */
function hostAuthority(host) {
  return normalizeHost(host)
    .replace(/^https?:\/\//i, "")
    .replace(/:\d+$/, "");
}

// The bare hostname, for the panel title. `pve01` reads as the name of the
// thing you are looking at; `https://pve01.lan:8006` reads as a config value
// that leaked into the UI.
//
// Only a name gets shortened to its first label. An address has no
// less-qualified form — trimming 10.0.20.2 at the first dot leaves "10", which
// is not the name of anything.
/** @param {string} host @returns {string} */
function hostLabel(host) {
  var h = normalizeHost(host)
    .replace(/^https?:\/\//i, "")
    .replace(/:\d+$/, "");
  if (/^\d+(\.\d+){3}$/.test(h)) return h; // IPv4
  if (h.indexOf("[") === 0 || h.indexOf(":") >= 0) return h; // IPv6
  var dot = h.indexOf(".");
  return dot > 0 ? h.slice(0, dot) : h;
}

// One call covers every node and every guest on the cluster, which is why the
// poll is a single request however many nodes there are.
/** @param {string} host @returns {string} */
function clusterResourcesUrl(host) {
  return apiBase(host) + "/cluster/resources";
}
// Only fetched for the node whose detail view is open. The cluster call
// already carries cpu/mem/disk, so this exists purely for what it adds: load
// average, swap, IO delay, and the kernel and PVE versions.
/** @param {string} host @param {string} node @returns {string} */
function nodeStatusUrl(host, node) {
  return apiBase(host) + "/nodes/" + encodeURIComponent(node) + "/status";
}
/** @param {string} host @param {string} node @param {string} vtype @param {number|string} vmid @returns {string} */
function guestStatusUrl(host, node, vtype, vmid) {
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
function guestConfigUrl(host, node, vtype, vmid) {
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
// The one endpoint that needs VM.Monitor rather than VM.Audit, which is why it
// sits behind a setting that is off by default.
/** @param {string} host @param {string} node @param {number|string} vmid @returns {string} */
function agentInterfacesUrl(host, node, vmid) {
  return (
    apiBase(host) +
    "/nodes/" +
    encodeURIComponent(node) +
    "/qemu/" +
    vmid +
    "/agent/network-get-interfaces"
  );
}

// What the token may do, at every path where it may do anything, or on one
// guest or node alone when its path is given. Any token may ask about itself;
// nothing beyond authentication is needed.
/** @param {string} host @param {string} [path] @returns {string} */
function permissionsUrl(host, path) {
  return apiBase(host) + "/access/permissions"
    + (path === undefined ? "" : "?path=" + encodeURIComponent(path));
}

// Where Proxmox keeps the permissions of one guest, and of one node.
/** @param {number|string} vmid @returns {string} */
function guestPath(vmid) { return "/vms/" + vmid; }
/** @param {string} node @returns {string} */
function nodePath(node) { return "/nodes/" + node; }

// The only status endpoints Omaprox ever POSTs to. An action is looked up
// here before it becomes part of a URL, so no other string can reach one.
/** @type {Record<string, string>} */
var POWER_ENDPOINTS = {
  start: "start",
  shutdown: "shutdown",
  reboot: "reboot",
  suspend: "suspend",
  resume: "resume",
};

// "" for anything that is not a known action on a plain QEMU or LXC guest.
/** @param {string} host @param {string} node @param {string} vtype @param {number|string} vmid @param {string} action @returns {string} */
function powerUrl(host, node, vtype, vmid, action) {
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

// A cluster name as Proxmox itself allows one: letters, digits, dots,
// underscores and hyphens, starting with a letter or digit. Guest and node
// names that fail it never reach a command or a request path.
var PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// A node's own status endpoint takes the action as its one parameter. These two
// bodies are the only ones Omaprox ever sends, looked up here like the
// endpoints above, so no other text can become one.
/** @type {Record<string, string>} */
var NODE_COMMANDS = {
  reboot: "command=reboot",
  shutdown: "command=shutdown",
};

/** @param {string} action @returns {string} */
function nodePowerBody(action) {
  return Object.prototype.hasOwnProperty.call(NODE_COMMANDS, action) ? NODE_COMMANDS[action] : "";
}

// "" for anything but a known action on a node with a plain name.
/** @param {string} host @param {string} node @param {string} action @returns {string} */
function nodePowerUrl(host, node, action) {
  if (nodePowerBody(action) === "" || !PLAIN_NAME.test(String(node))) return "";
  return apiBase(host) + "/nodes/" + encodeURIComponent(node) + "/status";
}

// The task id a power action answers with comes from the server and goes into
// the next request's path, so it has to be one: Proxmox's UPID shape
// (UPID:node:pid:pstart:starttime:type:id:user:), for the node the action was
// sent to, and of a sensible length.
/** @param {any} upid @param {string} node @returns {boolean} */
function validUpid(upid, node) {
  var text = String(upid === undefined || upid === null ? "" : upid);
  if (text.length > 200 || !PLAIN_NAME.test(String(node))) return false;
  var parts = text.split(":");
  return parts.length === 9 && parts[0] === "UPID" && parts[1] === String(node)
    && /^[0-9A-Fa-f]{1,16}$/.test(parts[2]) && /^[0-9A-Fa-f]{1,16}$/.test(parts[3])
    && /^[0-9A-Fa-f]{1,16}$/.test(parts[4]) && /^[A-Za-z0-9_-]+$/.test(parts[5])
    && /^[A-Za-z0-9._-]*$/.test(parts[6]) && /^[A-Za-z0-9._@!-]+$/.test(parts[7])
    && parts[8] === "";
}

// A power action answers at once with a task id (UPID); this is where to ask
// how that task went.
/** @param {string} host @param {string} node @param {string} upid @returns {string} */
function taskStatusUrl(host, node, upid) {
  return (
    apiBase(host) +
    "/nodes/" +
    encodeURIComponent(node) +
    "/tasks/" +
    encodeURIComponent(upid) +
    "/status"
  );
}

// The web UI's deep link for one guest. Proxmox encodes the tree selection in
// the fragment; everything after the type/vmid pair is positional state the UI
// fills in itself.
/** @param {string} host @param {string} vtype @param {number|string} vmid @returns {string} */
function webUiGuestUrl(host, vtype, vmid) {
  return normalizeHost(host) + "/#v1:0:=" + vtype + "%2F" + vmid;
}
/** @param {string} host @param {string} node @returns {string} */
function webUiNodeUrl(host, node) {
  return normalizeHost(host) + "/#v1:0:=node%2F" + encodeURIComponent(node);
}

// Where a guest's web button goes. Plenty of guests are a thing you visit as
// much as a thing you log into — a NAS, a router, Home Assistant — and for
// those the Proxmox panel for the VM is one click short of where you were
// actually going. The page is answered at the console prompt, so this is the
// same string the user already typed once, and the Proxmox deep link stays the
// answer for every guest that never had one.
/** @param {string} host @param {Guest|null} guest @param {string} custom @returns {string} */
function guestWebUrl(host, guest, custom) {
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
function normalizeWebUrl(value) {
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

// ---------------------------------------------------------------- permissions

// Whether the token holds `priv` on one guest, read from GET
// /access/permissions: a map of path to { privilege: propagate }, the token's
// effective permissions at every path where it has any.
//
// An entry for the guest's own path is the answer as it stands. Proxmox has
// already folded in inheritance and any NoAccess there, so an empty entry
// means none at all. Without one, the guest has whatever propagates down from
// `/`, `/vms` or its pool.
//
// That last step is a guess in one case: Proxmox leaves out every path where
// the token has nothing, so a guest closed off with NoAccess looks like one
// that inherits. This is for the list, where asking about each guest would be
// a request apiece; holdsAt() reads the exact answer, and is asked before
// anything is sent.
/** @param {Record<string, Record<string, unknown>>|null} perms @param {number|string} vmid @param {string} pool @param {string} priv @returns {boolean} */
function hasPrivilege(perms, vmid, pool, priv) {
  if (!perms || typeof perms !== "object") return false;
  var own = perms["/vms/" + vmid];
  if (own && typeof own === "object")
    return Object.prototype.hasOwnProperty.call(own, priv);
  var inherited = ["/", "/vms"];
  if (pool) inherited.push("/pool/" + pool);
  for (var i = 0; i < inherited.length; i++) {
    var entry = perms[inherited[i]];
    if (!entry || typeof entry !== "object") continue;
    var propagates = entry[priv];
    if (propagates === 1 || propagates === true || propagates === "1") return true;
  }
  return false;
}

// The same question put to Proxmox about one guest or node (permissionsUrl
// with a path). It works out inheritance, pools, NoAccess and the token's own
// separation, and answers { path: { privilege: propagate } }: listed at all
// means held, whatever the propagate flag says.
/** @param {any} data @param {string} path @param {string} priv @returns {boolean} */
function holdsAt(data, path, priv) {
  if (!data || typeof data !== "object" || !Object.prototype.hasOwnProperty.call(data, path)) return false;
  var held = data[path];
  return !!held && typeof held === "object" && Object.prototype.hasOwnProperty.call(held, priv);
}

// ---------------------------------------------------------------- transport

// curl config text for `curl -K -`. Only the token travels this way: argv is
// world-readable through /proc/<pid>/cmdline, and an
// `-H "Authorization: PVEAPIToken=…"` argument would hand the secret to every
// process on the machine.
//
// Boolean options are bare words in a curl config — `silent = true` is
// rejected as trailing garbage and kills the whole request.
// Nothing a Proxmox cluster legitimately answers with comes close to this —
// `cluster/resources` on a large cluster is a few hundred KB. It exists to
// bound what a compromised or impersonated endpoint can make the shell hold:
// the collector on the other end buffers a whole response in memory, and that
// process is the entire Omarchy desktop, not just this widget.
var MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

// A value inside a double-quoted curl config parameter. curl reads `\\` and
// `\"` as escapes there, and a line break would end the line and start a new
// option, so a path or host containing either cannot add options of its own.
/** @param {string} value @returns {string} */
function curlQuote(value) {
  return '"' + String(value).replace(/[\r\n]/g, "")
    .replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

/** @param {string} token @param {string} url @param {{caCert?: string, method?: string, body?: string}} [options] @returns {string} */
function curlConfig(token, url, options) {
  var opts = options || {};
  var lines = [
    "silent",
    "show-error",
    "max-time = 20",
    // curl 8 enforces this during the transfer, not only from a declared
    // Content-Length: a chunked flood aborts at the limit with exit 63.
    // Measured, not assumed.
    "max-filesize = " + MAX_RESPONSE_BYTES,
    // Belt and braces for hostError(): curl itself refuses anything but HTTPS,
    // so no path through this code can send the token in the clear.
    'proto = "=https"',
    "header = " + curlQuote("Authorization: PVEAPIToken=" + token),
    'header = "Accept: application/json"',
  ];
  // The certificate is always verified, and there is deliberately no way to
  // turn that off: the token travels in the first request, so an unverified
  // connection hands it to whoever answers at that address. A stock Proxmox
  // signs its certificate with the cluster's own CA (pve-root-ca.pem), which
  // is what caCert is for; without one, curl checks against the system's
  // trusted CAs, which covers a node behind a real certificate.
  if (opts.caCert) lines.push("cacert = " + curlQuote(opts.caCert));
  // The power actions, and nothing else, are POSTs. A guest's endpoints take no
  // parameters, so the body is empty; a node's takes one (nodePowerBody). API
  // tokens need no CSRF header.
  if (opts.method === "POST") {
    lines.push('request = "POST"');
    lines.push("data = " + curlQuote(opts.body || ""));
  }
  // The status code is appended on its own line because Proxmox answers 401
  // with a body that is either empty or indistinguishable from a successful
  // one, so the body alone cannot tell a rejected token from an empty cluster.
  lines.push('write-out = "\\n%{http_code}"');
  lines.push("url = " + curlQuote(url));
  return lines.join("\n") + "\n";
}

// `head -c` is the second cap, and it is not redundant: older curl documented
// max-filesize as having no effect when the length is unknown, and the limit
// only helps at all if the curl on PATH is the one we think it is. This
// truncates whatever the transfer does.
//
// `-q`, which curl only honours as the very first argument, skips ~/.curlrc
// and $CURL_HOME/.curlrc. Without it a personal curl config is read before this
// one, and a line like `insecure` there would quietly undo the certificate
// check every request here depends on.
//
// The command text is a constant — no value is interpolated into it — and
// `pipefail` keeps curl's own exit code, which is what curlFailure() reads.
// An over-cap response therefore surfaces as a transport failure (63, or 23
// when head closes the pipe first) rather than as truncated JSON that might
// still parse.
/** @returns {string[]} */
function curlGet() {
  return [
    "bash", "-c",
    "set -o pipefail; curl -q -K - | head -c " + MAX_RESPONSE_BYTES,
  ];
}

// Splits the trailing status line off, then unwraps Proxmox's {data: …}.
// Returns one uniform shape so callers never branch on transport failure
// versus HTTP failure versus application failure.
/** @param {string} text @returns {ApiResponse} */
function parseResponse(text) {
  var raw = String(text || "");
  var status = 0;
  var body = raw;

  var cut = raw.lastIndexOf("\n");
  if (cut >= 0) {
    var tail = raw.slice(cut + 1).trim();
    if (/^\d{3}$/.test(tail)) {
      status = parseInt(tail, 10);
      body = raw.slice(0, cut);
    }
  }

  var parsed = null;
  var trimmed = body.trim();
  if (trimmed !== "") {
    try {
      parsed = JSON.parse(trimmed);
    } catch (e) {
      parsed = null;
    }
  }

  if (status === 401 || status === 403) {
    return {
      ok: false,
      auth: true,
      status: status,
      data: null,
      error:
        status === 401
          ? "the API token was rejected"
          : "the API token lacks permission for this",
    };
  }

  if (status >= 400 || (status === 0 && parsed === null)) {
    var message = "";
    if (parsed && parsed.errors) {
      for (var key in parsed.errors) {
        message = key + ": " + parsed.errors[key];
        break;
      }
    }
    if (!message && parsed && parsed.message) message = String(parsed.message);
    if (!message && status > 0) message = "HTTP " + status;
    if (!message)
      message = trimmed === "" ? "empty response" : "unparseable response";
    return {
      ok: false,
      auth: false,
      status: status,
      data: null,
      error: message,
    };
  }

  if (parsed === null)
    return {
      ok: false,
      auth: false,
      status: status,
      data: null,
      error: "unparseable response",
    };

  return {
    ok: true,
    auth: false,
    status: status,
    data: parsed.data,
    error: "",
  };
}

// ---------------------------------------------------------------- guest config

// The same control and bidi characters Model.cleanText strips: a config's
// strings are the cluster's too, and they are shown in the guest view.
var CONFIG_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** @param {unknown} value @returns {string} */
function plainText(value) {
  return String(value === undefined || value === null ? "" : value).replace(CONFIG_CONTROL_CHARS, "");
}

// Everything the panel wants out of a guest's config, normalized across the
// two guest types. Proxmox reports the same idea under different keys for LXC
// and QEMU, and the panel should not have to know which it is looking at.
/** @param {string} vtype @param {Record<string, any>|null} raw @returns {GuestConfig} */
function readConfig(vtype, raw) {
  var config = raw || {};
  var ostype = plainText(config.ostype);
  var out = {
    ostype: ostype,
    // QEMU ostypes for Windows are all w-prefixed: wxp, w2k, w2k3, w2k8,
    // wvista, win7, win8, win10, win11. Linux is l24/l26, and everything else
    // is solaris or other. LXC ostypes are distro names and never Windows.
    windows: vtype === "qemu" && /^w/.test(ostype),
    osLabel: osLabel(vtype, ostype),
    onboot: String(config.onboot || "0") === "1",
    cores: Number(config.cores) || 0,
    sockets: Number(config.sockets) || 1,
    memoryMb: Number(config.memory) || 0,
    unprivileged: String(config.unprivileged || "0") === "1",
    features: plainText(config.features),
    agent:
      vtype === "qemu" && /(^|,)(1|enabled=1)/.test(String(config.agent || "")),
    description: plainText(config.description),
    address: "",
  };

  // A container's address is in its own config, which costs nothing extra to
  // read. A VM's is not, which is the whole reason the agent setting exists.
  if (vtype === "lxc") {
    for (var key in config) {
      if (!/^net\d+$/.test(key)) continue;
      var ip = String(config[key]).match(/(?:^|,)ip=([^,\/]+)/);
      if (ip && ip[1] && ip[1] !== "dhcp" && ip[1] !== "manual") {
        out.address = ip[1];
        break;
      }
    }
  }

  return out;
}

/** @param {string} vtype @param {string} ostype @returns {string} */
function osLabel(vtype, ostype) {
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
  if (windows[t]) return windows[t];
  if (t === "l26" || t === "l24") return "Linux";
  if (t === "solaris") return "Solaris";
  if (t === "other") return "Other";
  // LXC reports the distro directly: debian, ubuntu, alpine, archlinux, …
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// First routable address the agent reports. Loopback and link-local are
// skipped because neither is somewhere you can open a session to.
/** @param {any} raw @returns {string} */
function readAgentAddress(raw) {
  var interfaces = raw && Array.isArray(raw.result) ? raw.result : [];
  for (var i = 0; i < interfaces.length; i++) {
    var name = String(interfaces[i]["name"] || "");
    if (name === "lo") continue;
    var addresses = Array.isArray(interfaces[i]["ip-addresses"])
      ? interfaces[i]["ip-addresses"]
      : [];
    for (var a = 0; a < addresses.length; a++) {
      var ip = String(addresses[a]["ip-address"] || "");
      // The guest writes this list. Anything that is not an IP literal is not
      // an address, whatever it is meant to be.
      if (!ipLiteral(ip)) continue;
      if (ip.indexOf("127.") === 0 || ip.indexOf("169.254.") === 0)
        continue;
      if (ip === "::1" || ip.toLowerCase().indexOf("fe80") === 0) continue;
      return ip;
    }
  }
  return "";
}

// ---------------------------------------------------------------- console

// Local files are read by size-capped processes, never whole. The token file
// holds two short lines and the stores a line per guest, so anything far
// larger is not what it should be, and reading it all into the desktop shell
// would be the cost of finding that out. A file over its cap is reported, not
// read; a read that finds it grew since is discarded the same way.
var MAX_TOKEN_BYTES = 4096;
var MAX_STORE_BYTES = 65536;

// One stat of every file the plugin reads, polled instead of watched: the
// metadata says whether a file is there, what kind of file it is and whether
// it changed, without opening it. The fields are separated by \037, which no
// path the settings hold contains; a file that is missing gets no line.
/** @param {string[]} paths @returns {string[]} */
function statCommand(paths) {
  // LC_ALL=C: %F is translated (fr_FR prints "fichier"), and parseFileStat
  // matches the English names.
  return ["env", "LC_ALL=C", "stat", "-L", "--printf=%n\\037%F\\037%s\\037%.9Y\\037%i\\037%a\\n", "--"].concat(paths);
}

/**
 * @param {string} text what statCommand printed
 * @returns {Record<string, {regular: boolean, size: number, mode: number, signature: string}>}
 */
function parseFileStat(text) {
  /** @type {Record<string, {regular: boolean, size: number, mode: number, signature: string}>} */
  var out = {};
  var lines = String(text || "").split("\n");
  for (var i = 0; i < lines.length; i++) {
    var f = lines[i].split("\u001f");
    if (f.length !== 6 || f[0] === "") continue;
    var size = Number(f[2]);
    var mode = parseInt(f[5], 8);
    if (!(size >= 0) || isNaN(mode)) continue;
    out[f[0]] = {
      regular: f[1] === "regular file" || f[1] === "regular empty file",
      size: size,
      mode: mode,
      // What changes when the file does: an edit changes size or time, and the
      // helpers' write-then-rename changes the inode.
      signature: [f[1], f[2], f[3], f[4]].join("|")
    };
  }
  return out;
}

// The size of text in UTF-8 bytes, which is what the caps count.
/** @param {string} text @returns {number} */
function utf8Length(text) {
  return unescape(encodeURIComponent(String(text))).length;
}

// Reads at most max + 1 bytes, so a result longer than max means the file is
// over its cap. timeout ends a read that would block: a FIFO swapped in for the
// file after it was checked never gets the shell waiting on it.
/** @param {string} path @param {number} max @returns {string[]} */
function boundedRead(path, max) {
  return ["timeout", "2", "head", "-c", String(max + 1), "--", path];
}

// Where a console session should point. In priority order: an explicit
// override, then whatever the guest itself told us, then the guest's name —
// which is a working hostname on any network with sane DNS, and a clearer
// failure than an empty string when it is not.
// The vmid=address lines a console helper writes to ~/.config/omaprox/addresses
// the first time it has to ask, in the same `key = value` style as the token
// file. One vmid per line is enough — Proxmox enforces cluster-wide unique
// vmids, so there is no need to also key on node or guest type.
/** @param {string} text @returns {Record<string, string>} */
function parseAddressStore(text) {
  /** @type {Record<string, string>} */
  var out = {};
  var lines = String(text || "").split("\n");
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line === "" || line.charAt(0) === "#") continue;
    var pair = line.match(/^(\d+)\s*=\s*(.+)$/);
    if (pair) out[pair[1]] = pair[2].trim();
  }
  return out;
}

// ---------------------------------------------------------------- wake

// Turning a host on takes the address of its network card, which has to be
// known before the host is off. Proxmox has a field for it ("MAC address for
// Wake on LAN" in the node's options), so a filled-in field is both the address
// and the owner saying this host may be woken.

// The host as typed, without scheme or port: what bin/omaprox-wake files the
// address under and looks up on the network.
/** @param {string} host @returns {string} */
function hostName(host) {
  return normalizeHost(host).replace(/^https?:\/\//i, "").replace(/:\d+$/, "");
}

/** @param {string} host @returns {string} */
function clusterStatusUrl(host) { return apiBase(host) + "/cluster/status"; }

/** @param {string} host @param {string} node @returns {string} */
function nodeWakeUrl(host, node) {
  return PLAIN_NAME.test(String(node))
    ? apiBase(host) + "/nodes/" + encodeURIComponent(node) + "/config?property=wakeonlan" : "";
}

// The node that answered, out of GET /cluster/status: the one at the address
// Omaprox talks to, and so the one missing when that address goes quiet.
/** @param {any} data @returns {string} */
function answeringNode(data) {
  if (!Array.isArray(data)) return "";
  for (var i = 0; i < data.length; i++) {
    var item = data[i];
    if (item && item.type === "node" && Number(item.local) === 1 && PLAIN_NAME.test(String(item.name)))
      return String(item.name);
  }
  return "";
}

var MAC_ADDRESS = /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/;

// The address out of the node's wakeonlan field, "" when it is not set. The
// field may also name an interface and a broadcast address; those are about
// one Proxmox node waking another, and where this computer sends is not
// something for the server to say.
/** @param {any} data @returns {string} */
function wakeAddress(data) {
  var parts = String((data && data.wakeonlan) || "").split(",");
  for (var i = 0; i < parts.length; i++) {
    var value = parts[i].trim().replace(/^mac=/, "");
    if (MAC_ADDRESS.test(value)) return value.toLowerCase();
  }
  return "";
}

// The `host = mac name` lines bin/omaprox-wake keeps in ~/.config/omaprox/wake.
/** @param {string} text @returns {Record<string, {mac: string, name: string}>} */
function parseWakeStore(text) {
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

// The full picture: the address to use, and whether anything real backed it
// up. `known: false` means every source came up empty and this is the guest's
// own name, offered as a last resort rather than confirmed to reach anything —
// that distinction is what tells a console helper whether to just connect or
// to ask first.
//
// A source holding something that is not an address is skipped, not used:
// the agent's answer comes from inside the guest, and the stored and
// configured ones are files anyone could have edited by hand.
/** @param {{vmid: number|string, name?: string}} guest @param {GuestConfig|null} config @param {string} agentAddress @param {Record<string, string>|null} overrides @param {Record<string, string>|null} stored @returns {{address: string, known: boolean}} */
function resolveAddress(guest, config, agentAddress, overrides, stored) {
  var vmid = String(guest.vmid);
  var candidates = [
    overrides ? overrides[vmid] : "",
    config ? config.address : "",
    agentAddress,
    stored ? stored[vmid] : "",
  ];
  for (var i = 0; i < candidates.length; i++) {
    var candidate = String(candidates[i] || "").trim();
    if (candidate !== "" && validAddress(candidate))
      return { address: candidate, known: true };
  }
  return { address: String(guest.name || ""), known: false };
}

// These are what a hand-written override would look like, and what the README
// documents. The plugin routes its *own* defaults through bin/omaprox-ssh
// instead, which is the same command plus a one-time offer to install an SSH
// key so the password stops being asked for. Setting either of these in
// shell.json opts out of that and runs exactly what you wrote.
var DEFAULT_LXC_CONSOLE = "ssh -t {nodeUser}@{node} pct enter {vmid}";
var DEFAULT_VM_CONSOLE = "ssh -t {guestUser}@{address}";
var DEFAULT_RDP_CONSOLE =
  "xfreerdp3 /v:{address} /dynamic-resolution +clipboard";
// Used instead of the above when an rdpUser is configured. There is no
// password equivalent and there will not be one: a password in shell.json is a
// password in every backup and paste of that file. FreeRDP prompts for it on
// the terminal the console opens in, which is the right place to type one.
var DEFAULT_RDP_CONSOLE_USER =
  "xfreerdp3 /v:{address} /u:{rdpUser} /dynamic-resolution +clipboard";

// What a value from the cluster may contain before any console is opened
// with it: what Proxmox itself allows in ids, names and addresses. A launch
// passes through more than one interpreter — bash for a template, and
// uwsm-app, which starts the terminal through systemd and substitutes ${VAR}
// and $$ in its arguments whatever their shell quoting (measured) — and none
// of these characters means anything to either. Values from your own
// settings (the users) are not checked; they are quoted like everything else.
/** @param {Record<string, unknown>} values @returns {string} */
function consoleValueError(values) {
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
function renderCommand(template, values) {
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
function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}
