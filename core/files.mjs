// The token file and the small stores beside it: checked first, then read with a cap.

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
export function parseCredentials(text) {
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

// A path from the settings, where `~` is written as anyone would. Nothing here
// goes through a shell that would expand it.
/** @param {string} path @param {string} home @returns {string} */
export function expandHome(path, home) {
  return path === "~" || path.indexOf("~/") === 0 ? home + path.slice(1) : path;
}

// Local files are read by size-capped processes, never whole. The token file
// holds two short lines and the stores a line per guest, so anything far
// larger is not what it should be, and reading it all into the desktop shell
// would be the cost of finding that out. A file over its cap is reported, not
// read; a read that finds it grew since is discarded the same way.
export var MAX_TOKEN_BYTES = 4096;

export var MAX_STORE_BYTES = 65536;

// One stat of every file the plugin reads, polled instead of watched: the
// metadata says whether a file is there, what kind of file it is and whether
// it changed, without opening it. The fields are separated by \037, which no
// path the settings hold contains; a file that is missing gets no line.
/** @param {string[]} paths @returns {string[]} */
export function statCommand(paths) {
  // LC_ALL=C: %F is translated (fr_FR prints "fichier"), and parseFileStat
  // matches the English names.
  return ["env", "LC_ALL=C", "stat", "-L", "--printf=%n\\037%F\\037%s\\037%.9Y\\037%i\\037%a\\n", "--"].concat(paths);
}

/**
 * @param {string} text what statCommand printed
 * @returns {Record<string, {regular: boolean, size: number, mode: number, signature: string}>}
 */
export function parseFileStat(text) {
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
export function utf8Length(text) {
  return unescape(encodeURIComponent(String(text))).length;
}

// Reads at most max + 1 bytes, so a result longer than max means the file is
// over its cap. timeout ends a read that would block: a FIFO swapped in for the
// file after it was checked never gets the shell waiting on it.
/** @param {string} path @param {number} max @returns {string[]} */
export function boundedRead(path, max) {
  return ["timeout", "2", "head", "-c", String(max + 1), "--", path];
}
