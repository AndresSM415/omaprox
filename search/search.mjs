// The filter, which reaches every guest from anywhere.
import { listOrder } from "../cluster/cluster.mjs";
import { guestRow } from "../cluster/overview.mjs";
import { flatten } from "../core/rows.mjs";

/** @param {Row} row @param {string} [filter] @returns {boolean} */
export function matchesFilter(row, filter) {
  if (!filter) return true
  var needle = String(filter).toLowerCase()
  return String(row.name || "").toLowerCase().indexOf(needle) >= 0
    || String(row.vmid || "").indexOf(needle) >= 0
    || String(row.node || "").toLowerCase().indexOf(needle) >= 0
    || String(row.detail || "").toLowerCase().indexOf(needle) >= 0
    || String(row.vtype || "").toLowerCase().indexOf(needle) >= 0
}

/** @param {ModelState} state @returns {Row[]} */
export function buildSearch(state) {
  /** @type {Row[]} */
  var matched = []
  var guests = listOrder(state.guests, state.runningFirst)
  for (var i = 0; i < guests.length; i++) {
    var row = guestRow(guests[i], state)
    if (matchesFilter(row, state.filter)) matched.push(row)
  }

  if (matched.length === 0) {
    return flatten([{
      title: "SEARCH",
      rows: [{ kind: "note", key: "no-match", name: "Nothing matches “" + state.filter + "”", selectable: false }]
    }])
  }
  return flatten([{ title: matched.length + (matched.length === 1 ? " MATCH" : " MATCHES"), rows: matched }])
}
