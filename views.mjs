// Which rows the panel shows.
//
//   overview   what needs attention, how loaded each node is, then every
//              container and every VM as one row apiece
//   guest      one guest's meters, traffic and facts, and a node's the same way
//   search     one flat list of guests, reachable from anywhere
//
// The overview lists guests individually rather than as counts — unlike a
// cloud account with ninety resources, a cluster has a few dozen guests and
// the list *is* the dashboard. Which one is dark is the thing you opened the
// panel to see.
import { buildNodeView } from "./cluster/node.mjs";
import { buildOverview } from "./cluster/overview.mjs";
import { buildGuestView } from "./guest/page.mjs";
import { buildSearch } from "./search/search.mjs";

/** @param {ModelState} state @returns {Row[]} */
export function buildRows(state) {
  if (state.filter) return buildSearch(state)
  if (state.selectedGuest) return buildGuestView(state)
  if (state.selectedNode) return buildNodeView(state)
  // What was open is gone. Its page says so, rather than turning into a list
  // nobody asked for. (No guests and no nodes is no answer, not an empty one.)
  if (state.selectedKey && state.guests.length + state.nodes.length > 0)
    return state.selectedKey.indexOf("node/") === 0 ? buildNodeView(state) : buildGuestView(state)
  return buildOverview(state)
}
