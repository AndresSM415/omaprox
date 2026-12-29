// Connecting: the commands to run on Proxmox, and reading back what they print.
import { apiBase, normalizeHost, validAddress } from "../core/address.mjs";

// A token as Proxmox writes one: user@realm!name=secret. The id also goes into
// commands someone runs as root, in single quotes, so it may hold none, nor
// anything that does not show: control characters, and the ones that hide or
// turn text around. Every part has a length, which also keeps the search in
// readPaste from starting over at each letter of a long word.
var BREAKS = "\\s:\\/\"'\\\\=!@";
var UNSEEN = "\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff";
var ID = "[^" + BREAKS + UNSEEN + "]{1,64}@[A-Za-z0-9._-]{1,64}![A-Za-z0-9._-]{1,128}";

export var TOKEN_ID = new RegExp("^" + ID + "$");

export var TOKEN = new RegExp("^" + ID + "=[A-Za-z0-9-]{8,128}$");

// The most a paste may hold. What the commands print is about 3 KB.
export var MAX_PASTE = 16384;

// The name for a new token: omaprox, or omaprox2 and so on when Proxmox said
// that one is taken. An existing token is never replaced, since another
// computer may be using it.
/** @param {number} number @returns {string} */
export function newTokenId(number) {
  return "root@pam!omaprox" + (number > 1 ? Math.floor(number) : "");
}

/** @param {string} token @returns {string} */
export function tokenId(token) {
  var id = String(token || "").split("=")[0];
  return TOKEN_ID.test(id) ? id : "";
}

// What to run on the Proxmox host, one plain command a line, so that whoever
// pastes this into a root shell can read every bit of it. No line depends on
// another: a role that is there already prints an error and nothing is lost.
//   power   the guests' power buttons as well
//   host    the host's own reboot and shut down as well (only with power)
//   create  a new token, and print what the panel needs to connect
//   onlyCa  just the certificate, for a connection that has all the rest
/** @param {string} id @param {{power?: boolean, host?: boolean, create?: boolean, onlyCa?: boolean}} want @returns {string} */
export function setupCommands(id, want) {
  if (want.onlyCa) return "cat /etc/pve/pve-root-ca.pem\n";
  if (!TOKEN_ID.test(id)) return "";
  // A new token's line has the user outside any quotes, so only a plain one goes in.
  if (want.create && !/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/.test(id)) return "";
  var user = id.split("!")[0], name = id.split("!")[1];
  var token = "--tokens '" + id + "'";
  var lines = [];
  if (want.create) {
    lines.push("pveum user token add " + user + " " + name + " --privsep 1");
    lines.push("pveum acl modify / " + token + " --roles PVEAuditor");
  }
  if (want.power) {
    lines.push("pveum role add OmaproxPower --privs VM.PowerMgmt");
    lines.push("pveum acl modify /vms " + token + " --roles PVEAuditor,OmaproxPower");
    if (want.host) {
      lines.push("pveum role add OmaproxHostPower --privs Sys.PowerMgmt");
      lines.push('pveum acl modify "/nodes/$(hostname -s)" ' + token + " --roles PVEAuditor,OmaproxHostPower");
    }
  } else if (!want.create) {
    lines.push("pveum acl delete /vms " + token + " --roles PVEAuditor,OmaproxPower");
    lines.push('pveum acl delete "/nodes/$(hostname -s)" ' + token + " --roles PVEAuditor,OmaproxHostPower");
  }
  if (want.create) {
    lines.push("hostname -i");
    lines.push("cat /etc/pve/pve-root-ca.pem");
  }
  return lines.join("\n") + "\n";
}

var SECRET = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Finds the address, the token and the certificate in whatever was copied: the
// whole terminal, prompts and echoed commands included, or any part of it. ""
// for what is not there. `expected` is the token the commands were about, for
// someone who copied only its value. Nothing here is trusted: each piece is
// held to its own grammar, and the helper tests all of it before keeping any.
/** @param {string} text @param {string} expected @returns {{host: string, token: string, ca: string, taken: boolean}} */
export function readPaste(text, expected) {
  var raw = String(text || "").slice(0, MAX_PASTE).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r\n?/g, "\n");
  var out = { host: "", token: "", ca: "", taken: false };

  var BEGIN = "-----BEGIN CERTIFICATE-----", END = "-----END CERTIFICATE-----";
  var from = raw.indexOf(BEGIN), to = from < 0 ? -1 : raw.indexOf(END, from);
  if (to >= 0) {
    var body = raw.slice(from + BEGIN.length, to).replace(/\s+/g, "");
    if (/^[A-Za-z0-9+\/]{200,}={0,2}$/.test(body))
      out.ca = "-----BEGIN CERTIFICATE-----\n" + (body.match(/.{1,64}/g) || []).join("\n") + "\n-----END CERTIFICATE-----\n";
    raw = raw.slice(0, from) + "\n" + raw.slice(to + END.length);
  }

  // On one line, as user@realm!name=secret; or in the table pveum draws, or
  // its JSON, where the id and the secret have a line each.
  var whole = raw.match(new RegExp("(?:^|[" + BREAKS + "│|])(" + ID + ")=(" + SECRET + ")"));
  var id = raw.match(new RegExp("full-tokenid[\"\\s│|:]{1,40}(" + ID + ")"));
  var secret = raw.match(new RegExp("(?:^|[\\s│|\",{])value[\"\\s│|:]{1,40}(" + SECRET + ")"));
  var alone = raw.trim().match(new RegExp("^" + SECRET + "$"));
  if (whole) out.token = whole[1] + "=" + whole[2];
  else if (id && secret) out.token = id[1] + "=" + secret[1];
  else if ((secret || alone) && TOKEN_ID.test(expected)) out.token = expected + "=" + (secret ? secret[1] : raw.trim());
  if (!TOKEN.test(out.token)) out.token = "";
  out.taken = out.token === "" && /token already exists/i.test(raw);

  // hostname -i: a line of nothing but addresses. The first that another
  // computer could reach.
  var lines = raw.split("\n");
  for (var i = 0; i < lines.length && out.host === ""; i++) {
    var words = lines[i].trim().split(/\s+/);
    if (!words.every(function(w) { return /^(\d{1,3}(\.\d{1,3}){3}|[0-9A-Fa-f]*:[0-9A-Fa-f:]+)$/.test(w) })) continue;
    for (var k = 0; k < words.length && out.host === ""; k++)
      if (validAddress(words[k]) && !/^(127\.|0\.|169\.254\.|fe[89ab]|::1$)/i.test(words[k])) out.host = words[k];
  }
  return out;
}

// What bin/omaprox-setup reads on stdin. The token never goes in an argument.
/** @param {string} host @param {string} token @param {string} ca @returns {string} */
export function helperInput(host, token, ca) {
  return "host = " + normalizeHost(host).replace(/^https:\/\//, "").replace(/:8006$/, "") + "\n"
    + "url = " + apiBase(host) + "/access/permissions\n"
    + "token = " + token + "\n" + ca;
}

// Half a minute for the whole attempt, whatever it hangs on, and two seconds to
// clean up after itself before it is ended for good.
/** @param {string} helper @param {string} tokenFile @param {string} ownCa @returns {string[]} */
export function helperCommand(helper, tokenFile, ownCa) {
  return ["timeout", "-k", "2", "30", helper, tokenFile].concat(ownCa !== "" ? [ownCa] : []);
}

// What went wrong, for whoever is filling the form in. By the helper's exit
// code; `ownCa` when the caCert setting names the certificate to check with.
/** @param {number} code @param {string} host @param {boolean} [ownCa] @returns {string} */
export function problemText(code, host, ownCa) {
  switch (code) {
  case 124: return host + " took too long, so nothing was saved. Try again in a moment";
  case 3: return "Nothing answers at " + host + ". Use the address you open Proxmox with in the browser";
  case 4: return ownCa ? "The certificate " + host + " shows does not match the one your caCert setting names, so nothing was sent to it"
    : "The certificate " + host + " shows is not the one you pasted, so nothing was sent to it. Is it the same Proxmox?";
  case 5: return "This is your Proxmox, but its certificate is not made out to " + host + ". Use the address hostname -i printed";
  case 6: return "Proxmox does not know this token. Paste it again, or press n for a new one";
  case 7: return "The token works but may not see anything yet. The pveum acl line did not run: run the commands again";
  case 8: return "Proxmox answered with an error of its own. Try again in a moment";
  case 9: return "It works, but it could not be saved, so everything is as it was. Is the folder writable?";
  case 10: return "Proxmox's certificate is not trusted yet. Copy the last command's output too, and paste again";
  }
  return "That did not work. Paste what the commands printed again";
}

// The token as the form shows it: whose it is, and that there is a secret. The
// secret typed on its own has no = in front of it to tell it by, so whatever
// could be the start of one is hidden until it turns out to be a name.
/** @param {string} token @returns {string} */
export function maskToken(token) {
  var t = String(token || ""), cut = t.indexOf("=");
  if (cut >= 0) return t.slice(0, cut + 1) + "••••••••";
  if (/^[0-9a-f-]+$/i.test(t)) return t.replace(/./g, "•");
  return t.replace(/[0-9a-f]{8}-[0-9a-f-]*/gi, "••••••••");
}
