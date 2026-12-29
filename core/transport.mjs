// How a request reaches Proxmox, and how its answer is read.
import { cleanText, textOf } from "./format.mjs";

// curl config text for `curl -K -`. Only the token travels this way: argv is
// world-readable through /proc/<pid>/cmdline, and an
// `-H "Authorization: PVEAPIToken=…"` argument would hand the secret to every
// process on the machine.
//
// Boolean options are bare words in a curl config — `silent = true` is
// rejected as trailing garbage and kills the whole request.
// The most an answer may hold. It bounds what a compromised or impersonated
// endpoint can make the shell hold and read: the collector on the other end
// buffers a whole response, JSON.parse runs on the shell's one thread, and that
// process is the entire Omarchy desktop, not just this widget. Reading 6 MB
// stopped it for most of a second (measured), and there is an answer a guest.
//
// Two answers grow with the cluster, the list of everything on it (about 450
// bytes a guest) and of what the token may do; 2 MB is some 4,000 guests. Every
// other answer is about one thing and takes a few KB.
export var MAX_LIST_BYTES = 2 * 1024 * 1024;

export var MAX_ANSWER_BYTES = 256 * 1024;

// A value inside a double-quoted curl config parameter. curl reads `\\` and
// `\"` as escapes there, and a line break would end the line and start a new
// option, so a path or host containing either cannot add options of its own.
/** @param {string} value @returns {string} */
export function curlQuote(value) {
  return '"' + String(value).replace(/[\r\n]/g, "")
    .replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

/** @param {string} token @param {string} url @param {{caCert?: string, method?: string, body?: string, maxBytes?: number}} [options] @returns {string} */
export function curlConfig(token, url, options) {
  var opts = options || {};
  var lines = [
    "silent",
    "show-error",
    "max-time = 20",
    // curl 8 enforces this during the transfer, not only from a declared
    // Content-Length: a chunked flood aborts at the limit with exit 63.
    // Measured, not assumed.
    "max-filesize = " + (opts.maxBytes || MAX_ANSWER_BYTES),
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
// The command text is a constant — the limit is handed over as an argument, not
// interpolated — and `pipefail` keeps curl's own exit code, which is what curlFailure() reads.
// An over-cap response therefore surfaces as a transport failure (63, or 23
// when head closes the pipe first) rather than as truncated JSON that might
// still parse.
/** @param {number} [maxBytes] @returns {string[]} */
export function curlGet(maxBytes) {
  return [
    "bash", "-c",
    'set -o pipefail; curl -q -K - | head -c "$1"',
    "_", String(maxBytes || MAX_ANSWER_BYTES),
  ];
}

// Splits the trailing status line off, then unwraps Proxmox's {data: …}.
// Returns one uniform shape so callers never branch on transport failure
// versus HTTP failure versus application failure.
/** @param {string} text @returns {ApiResponse} */
export function parseResponse(text) {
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
        message = key + ": " + textOf(parsed.errors[key]);
        break;
      }
    }
    if (!message && parsed && parsed.message) message = textOf(parsed.message);
    // The server's own words, shown in one line of the panel.
    message = cleanText(message);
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
