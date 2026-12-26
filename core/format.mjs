// Figures, glyphs and text as the panel shows them.

export var UNITS = ["B", "K", "M", "G", "T", "P"]

// Compact, for the right edge of a list row where the column is 60px wide.
/** @param {unknown} bytes @returns {string} */
export function shortBytes(bytes) {
  var n = Number(bytes)
  if (!isFinite(n) || n <= 0) return "0"
  var i = 0
  while (n >= 1024 && i < UNITS.length - 1) { n /= 1024; i++ }
  return (n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)) + UNITS[i]
}

// Spelled out, for the detail view where there is room to be unambiguous.
/** @param {unknown} bytes @returns {string} */
export function formatBytes(bytes) {
  var n = Number(bytes)
  if (!isFinite(n) || n <= 0) return "0 B"
  var units = ["B", "KB", "MB", "GB", "TB", "PB"]
  var i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return (n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)) + " " + units[i]
}

/** @param {unknown} bytesPerSecond @returns {string} */
export function formatRate(bytesPerSecond) {
  var n = Number(bytesPerSecond)
  if (!isFinite(n) || n <= 0) return "0 B/s"
  return formatBytes(n) + "/s"
}

/** @param {unknown} fraction @returns {string} */
export function formatPercent(fraction) {
  var n = Number(fraction)
  if (!isFinite(n) || n < 0) return "—"
  var pct = n * 100
  // Exactly nothing is "0%", not "0.0%" — the decimal implies a measurement
  // too small to show, when in fact there is nothing there.
  if (pct <= 0) return "0%"
  return (pct >= 10 ? Math.round(pct) : pct.toFixed(1)) + "%"
}

// Coarse on purpose. An uptime list is scanned, not read: "12d" carries what
// matters in a third of the width of "12 days, 4 hours".
/** @param {unknown} seconds @returns {string} */
export function formatUptime(seconds) {
  var s = Math.max(0, Math.floor(Number(seconds) || 0))
  if (s <= 0) return ""
  var days = Math.floor(s / 86400)
  var hours = Math.floor((s % 86400) / 3600)
  var minutes = Math.floor((s % 3600) / 60)
  // The smaller unit is dropped when it is zero: a box up for exactly six
  // weeks should read "42d", not "42d 0h".
  if (days > 0) return hours > 0 ? days + "d " + hours + "h" : days + "d"
  if (hours > 0) return minutes > 0 ? hours + "h " + minutes + "m" : hours + "h"
  return minutes + "m"
}

// The long form, for the one row in the detail view that has space for it.
/** @param {unknown} seconds @returns {string} */
export function formatUptimeLong(seconds) {
  var s = Math.max(0, Math.floor(Number(seconds) || 0))
  if (s <= 0) return "—"
  var days = Math.floor(s / 86400)
  var hours = Math.floor((s % 86400) / 3600)
  var minutes = Math.floor((s % 3600) / 60)
  // Trailing zero units are dropped rather than padded: "41d 0h 0m" spends
  // two thirds of the line saying nothing happened.
  var parts = []
  if (days > 0) parts.push(days + "d")
  if (hours > 0) parts.push(hours + "h")
  if (minutes > 0 || parts.length === 0) parts.push(minutes + "m")
  return parts.join(" ")
}

// Escapes rather than literal characters, and every codepoint checked against
// the shipped Nerd Font's charset first: a glyph the family lacks renders as a
// tofu box or, worse, as an unrelated character that looks deliberate.
/** @param {string} kind @returns {string} */
export function glyphFor(kind) {
  switch (kind) {
  case "lxc":      return ""  // box
  case "qemu":     return ""  // server
  case "node":     return ""  // hdd
  case "terminal": return ""  // terminal
  case "rdp":      return ""  // desktop
  case "windows":  return ""  // windows
  case "linux":    return ""  // linux
  case "lock":     return ""  // lock
  case "web":      return "\uf0ac"  // globe
  case "reset":    return "\uf021"  // refresh
  case "pin":      return ""  // thumb tack
  }
  return ""                   // cubes
}

// Characters that are never part of a name and can make one do something: C0
// and C1 controls (ESC starts a terminal escape sequence, and the console
// helpers print guest names into a terminal, where OSC 52 alone replaces the
// clipboard) and the Unicode bidirectional controls that make text display as
// something it is not. Stripped from every string the cluster reports, here,
// where it enters.
export var CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g

// The longest a name or a message is kept. Proxmox's own names end at 63
// characters. A response is capped at 8 MB, but one 5 MB name inside that cap
// held the whole desktop shell for two seconds each time it was laid out
// (measured), so length is a limit of its own.
export var MAX_TEXT = 256

// A field out of an answer, as the text or the number it is supposed to be. An
// answer is JSON from the network: a field may hold an object where a name
// belongs, and String() and Number() throw on one like {"toString": null},
// which took the whole answer with it. Anything that is neither is nothing.
/** @param {unknown} value @returns {string} */
export function textOf(value) {
  return typeof value === "string" ? value
    : typeof value === "number" || typeof value === "boolean" ? String(value) : ""
}

/** @param {unknown} value @returns {number} */
export function numberOf(value) {
  var n = typeof value === "number" || typeof value === "string" ? Number(value) : 0
  return isFinite(n) ? n : 0
}

/** @param {unknown} value @param {number} [max] @returns {string} */
export function cleanText(value, max) {
  return textOf(value).slice(0, max || MAX_TEXT).replace(CONTROL_CHARS, "")
}
