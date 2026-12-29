// The filter, which reaches every guest from anywhere.
import { listOrder } from "../cluster/cluster.mjs";
import { guestRow } from "../cluster/overview.mjs";
import { flatten } from "../core/rows.mjs";

/** @param {Row} row @param {string} [filter] @returns {boolean} */
export function matchesFilter(row, filter) {
  if (!filter) return true
  var needle = String(filter).toLowerCase()
  // "#web" is a tag and nothing else.
  if (needle.charAt(0) === "#") return needle.length === 1 || matchingTag(row, needle.slice(1)) !== ""
  return String(row.name || "").toLowerCase().indexOf(needle) >= 0
    || String(row.vmid || "").indexOf(needle) >= 0
    || String(row.node || "").toLowerCase().indexOf(needle) >= 0
    || String(row.detail || "").toLowerCase().indexOf(needle) >= 0
    || String(row.vtype || "").toLowerCase().indexOf(needle) >= 0
    || matchingTag(row, needle) !== ""
}

// The first of a guest's tags that has this in it, or "".
/** @param {Row} row @param {string} needle @returns {string} */
export function matchingTag(row, needle) {
  var tags = row.guest && row.guest.tags || []
  for (var i = 0; i < tags.length; i++) if (tags[i].toLowerCase().indexOf(needle) >= 0) return tags[i]
  return ""
}

/** @param {ModelState} state @returns {Row[]} */
export function buildSearch(state) {
  /** @type {Row[]} */
  var matched = []
  var guests = listOrder(state.guests, state.runningFirst)
  for (var i = 0; i < guests.length; i++) {
    var row = guestRow(guests[i], state)
    if (!matchesFilter(row, state.filter)) continue
    // Says which tag it was, or a match would look like none.
    var tag = matchingTag(row, String(state.filter).toLowerCase().replace(/^#/, ""))
    if (tag !== "") row.detail += (row.detail ? "  ·  " : "") + "#" + tag
    matched.push(row)
  }

  if (matched.length === 0) {
    return flatten([{
      title: "SEARCH",
      rows: [{ kind: "note", key: "no-match", name: "Nothing matches “" + state.filter + "”", selectable: false }]
    }])
  }
  return flatten([{ title: matched.length + (matched.length === 1 ? " MATCH" : " MATCHES"), rows: matched }])
}
