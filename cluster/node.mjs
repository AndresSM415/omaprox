// A node's own page.
import { levelFor } from "./health.mjs";
import { apiBase } from "../core/address.mjs";
import { cleanText, formatBytes, formatPercent, formatUptimeLong, numberOf } from "../core/format.mjs";
import { flatten } from "../core/rows.mjs";
import { nodePowerActions, powerTaskFor, powerWords } from "../power/power.mjs";
import { wakeRow } from "../wake/wake.mjs";

// Only fetched for the node whose detail view is open. The cluster call
// already carries cpu/mem/disk, so this exists purely for what it adds: load
// average, swap, IO delay, and the kernel and PVE versions.
/** @param {string} host @param {string} node @returns {string} */
export function nodeStatusUrl(host, node) {
  return apiBase(host) + "/nodes/" + encodeURIComponent(node) + "/status";
}

/** @param {ModelState} state @returns {Row[]} */
export function buildNodeView(state) {
  var node = state.selectedNode
  if (!node)
    return flatten([{ title: "", rows: [{ kind: "note", key: "gone", name: "That node is no longer on the cluster", selectable: false }] }])

  /** @type {Row[]} */
  var meters = []
  var cpuFraction = node.cpu
  meters.push({
    kind: "meter", key: "node/" + node.name + "/cpu", title: "CPU",
    percent: cpuFraction, value: formatPercent(cpuFraction),
    detail: (node.maxcpu > 0 ? node.maxcpu + (node.maxcpu === 1 ? " core" : " cores") : ""),
    level: levelFor(cpuFraction, state.thresholds.memWarn),
    selectable: true
  })

  var memFraction = node.maxmem > 0 ? node.mem / node.maxmem : 0
  meters.push({
    kind: "meter", key: "node/" + node.name + "/mem", title: "Memory",
    percent: memFraction, value: formatPercent(memFraction),
    detail: formatBytes(node.mem) + " / " + formatBytes(node.maxmem),
    level: levelFor(memFraction, state.thresholds.memWarn),
    selectable: true
  })

  if (node.maxdisk > 0) {
    var diskFraction = node.disk / node.maxdisk
    meters.push({
      kind: "meter", key: "node/" + node.name + "/disk", title: "Rootfs",
      percent: diskFraction, value: formatPercent(diskFraction),
      detail: formatBytes(node.disk) + " / " + formatBytes(node.maxdisk),
      level: levelFor(diskFraction, state.thresholds.memWarn),
      selectable: true
    })
  }
  // Everything below comes from the node's own status endpoint, fetched only
  // while this view is open. Each row appears only once its figure has
  // arrived, so the view is useful immediately and simply grows.
  var detailed = state.nodeStatus && state.nodeStatus.key === "node/" + node.name
    ? (state.nodeStatus.data || {}) : {}

  var swap = detailed.swap || {}
  if (numberOf(swap.total) > 0) {
    var swapFraction = numberOf(swap.used) / numberOf(swap.total)
    meters.push({
      kind: "meter", key: "node/" + node.name + "/swap", title: "Swap",
      percent: swapFraction, value: formatPercent(swapFraction),
      detail: formatBytes(swap.used) + " / " + formatBytes(swap.total),
      level: levelFor(swapFraction, state.thresholds.memWarn),
      selectable: true
    })
  }

  /** @type {{title: string, rows: Row[]}[]} */
  var groups = [{ title: "RESOURCES", rows: meters }]
  if (state.graphs && !(state.wake && state.wake.name === node.name))
    groups.push({ title: "HISTORY", rows: [{ kind: "history", key: "node/" + node.name + "/history", selectable: false }] })

  // Only for a node the token may power, and only here: the overview offers
  // nothing for a node, since one press there would reach every guest on it.
  if (state.wake && state.wake.name === node.name) {
    groups.push({ title: "POWER", rows: [wakeRow(state.wake, false)] })
  } else if (state.powerNode || state.nodeGoing) {
    var nodeKey = "node/" + node.name
    var inFlight = powerTaskFor(state, nodeKey)
    var going = inFlight ? inFlight.action : state.nodeGoing || ""
    var ids = going ? [] : nodePowerActions(node)
    if (ids.length > 0 || going) {
      groups.push({ title: "POWER", rows: [{
        kind: "power", key: nodeKey + "/power", guestKey: nodeKey,
        actions: ids.map(function(id) { return { id: id, label: powerWords(id).label } }),
        pending: going ? powerWords(going).doing : "",
        selectable: false
      }] })
    }
  }

  /** @type {Row[]} */
  var load = []
  // Load average against core count is the reading that says whether a node is
  // actually oversubscribed — 4.0 is idle on 12 cores and drowning on 2.
  if (Array.isArray(detailed.loadavg) && detailed.loadavg.length >= 3) {
    load.push({ kind: "kv", key: "node/" + node.name + "/load", title: "Load",
      value: detailed.loadavg.slice(0, 3).map(function(/** @type {unknown} */ n) { return cleanText(n, 12) }).join("  ·  ")
        + (node.maxcpu > 0 ? "   of " + node.maxcpu : ""),
      selectable: true })
  }
  // Time the CPU spent waiting on storage. A node can look idle and still be
  // unusable if this is high, and nothing else on the panel would show it.
  if (detailed.wait !== undefined) {
    var wait = numberOf(detailed.wait)
    load.push({ kind: "kv", key: "node/" + node.name + "/wait", title: "IO delay",
      value: formatPercent(wait),
      tone: wait >= 0.1 ? "warn" : "dim", selectable: true })
  }
  if (load.length) groups.push({ title: "LOAD", rows: load })

  /** @type {Row[]} */
  var facts = []
  facts.push({ kind: "kv", key: "node/" + node.name + "/uptime", title: "Uptime",
    value: formatUptimeLong(node.uptime), selectable: true })
  facts.push({ kind: "kv", key: "node/" + node.name + "/status", title: "Status",
    value: node.status, tone: node.status === "online" ? "ok" : "warn", selectable: true })

  var cpuinfo = detailed.cpuinfo || {}
  if (cpuinfo.model) {
    facts.push({ kind: "kv", key: "node/" + node.name + "/cpumodel", title: "CPU",
      value: cleanText(cpuinfo.model).replace(/\s+/g, " ").trim(), tone: "dim", selectable: true })
  }
  if (node.maxcpu > 0) {
    facts.push({ kind: "kv", key: "node/" + node.name + "/cpus", title: "Cores",
      value: node.maxcpu + (numberOf(cpuinfo.sockets) > 0
        ? "  ·  " + numberOf(cpuinfo.sockets) + (numberOf(cpuinfo.sockets) === 1 ? " socket" : " sockets") : ""),
      tone: "dim", selectable: true })
  }
  if (detailed.pveversion) {
    // "pve-manager/9.2.5/20242970da7fbcef" — the trailing build hash is three
    // times the width of the part anyone reads.
    facts.push({ kind: "kv", key: "node/" + node.name + "/pve", title: "Proxmox",
      value: cleanText(detailed.pveversion).replace(/^pve-manager\//, "").split("/")[0],
      tone: "dim", selectable: true })
  }
  // The running kernel release, not the full uname banner, which is three
  // times the width and says the same thing.
  var kernel = detailed["current-kernel"] || {}
  if (kernel.release) {
    facts.push({ kind: "kv", key: "node/" + node.name + "/kernel", title: "Kernel",
      value: cleanText(kernel.release), tone: "dim", selectable: true })
  }
  groups.push({ title: "NODE", rows: facts })

  return flatten(groups)
}
