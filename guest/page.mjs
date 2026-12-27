// A guest's own page.
import { RUNNING, guestKey } from "../cluster/cluster.mjs";
import { levelFor, memoryReported } from "../cluster/health.mjs";
import { formatBytes, formatPercent, formatUptimeLong, numberOf, textOf } from "../core/format.mjs";
import { flatten } from "../core/rows.mjs";
import { powerActions, powerTaskFor, powerWords } from "../power/power.mjs";

// The detail view is built from the per-guest status call when it has arrived,
// and from the cluster-wide record until then. Both carry cpu/mem/disk, so the
// panel shows real figures immediately and simply gains swap, cores and
// traffic a moment later instead of opening empty.
/** @param {ModelState} state @returns {Row[]} */
export function buildGuestView(state) {
  var guest = state.selectedGuest
  if (!guest) return flatten([{ title: "", rows: [{ kind: "note", key: "gone", name: "That guest is no longer on the cluster", selectable: false }] }])

  var key = guestKey(guest)
  var config = state.configs[key] || null
  var status = state.guestStatus && state.guestStatus.key === key ? state.guestStatus.data : null
  var detailed = status || {}
  var running = (textOf(detailed.status) || guest.status) === RUNNING

  /** @type {RowGroup[]} */
  var groups = []
  /** @type {Row[]} */
  var meters = []

  var cpuFraction = numberOf(detailed.cpu !== undefined ? detailed.cpu : guest.cpu)
  var cores = numberOf(detailed.cpus) || guest.maxcpu
  meters.push({
    kind: "meter", key: key + "/cpu", title: "CPU",
    percent: running ? cpuFraction : 0,
    value: running ? formatPercent(cpuFraction) : "—",
    detail: cores > 0 ? cores + (cores === 1 ? " core" : " cores") : "",
    level: levelFor(cpuFraction, state.thresholds.memWarn),
    selectable: true
  })

  var mem = numberOf(detailed.mem !== undefined ? detailed.mem : guest.mem)
  var maxmem = numberOf(detailed.maxmem) || guest.maxmem
  var memFraction = maxmem > 0 ? mem / maxmem : 0
  // Judged on the detailed figures when they have arrived, so the guest view
  // and the list agree about whether this number means anything.
  var memReported = memoryReported({ type: guest.type, mem: mem, maxmem: maxmem })
  meters.push({
    kind: "meter", key: key + "/mem", title: "Memory",
    percent: running ? memFraction : 0,
    // Without a balloon driver the figure is the allocation, not usage. Saying
    // so is the honest reading: the guest may well be using all of it, but
    // nothing here measured that, and the number would look identical if it
    // were idle.
    value: running ? (memReported ? formatPercent(memFraction) : "allocated") : "—",
    detail: formatBytes(mem) + " / " + formatBytes(maxmem)
      + (memReported
        ? (guest.type === "qemu" && detailed.balloon ? "  ·  balloon on" : "")
        : "  ·  not measured — no balloon driver in the guest"),
    level: memReported ? levelFor(memFraction, state.thresholds.memWarn) : "ok",
    selectable: true
  })

  // Containers report swap; VMs have none to report, and an always-empty swap
  // meter on every VM would be a row that never says anything.
  if (guest.type === "lxc" && numberOf(detailed.maxswap) > 0) {
    var swap = numberOf(detailed.swap)
    var maxswap = numberOf(detailed.maxswap)
    var swapFraction = maxswap > 0 ? swap / maxswap : 0
    meters.push({
      kind: "meter", key: key + "/swap", title: "Swap",
      percent: running ? swapFraction : 0,
      value: running ? formatPercent(swapFraction) : "—",
      detail: formatBytes(swap) + " / " + formatBytes(maxswap),
      level: levelFor(swapFraction, state.thresholds.memWarn),
      selectable: true
    })
  }

  // A VM's `disk` is what the host sees allocated, which for most storage
  // types is 0 and would render as an empty bar claiming the disk is empty.
  // The container's figure is real usage, so only that one gets a meter.
  var disk = numberOf(detailed.disk !== undefined ? detailed.disk : guest.disk)
  var maxdisk = numberOf(detailed.maxdisk) || guest.maxdisk
  if (maxdisk > 0 && (guest.type === "lxc" || disk > 0)) {
    var diskFraction = disk / maxdisk
    meters.push({
      kind: "meter", key: key + "/disk", title: guest.type === "lxc" ? "Rootfs" : "Disk",
      percent: running || disk > 0 ? diskFraction : 0,
      value: formatPercent(diskFraction),
      detail: formatBytes(disk) + " / " + formatBytes(maxdisk),
      level: levelFor(diskFraction, state.thresholds.memWarn),
      selectable: true
    })
  } else if (maxdisk > 0) {
    meters.push({
      kind: "kv", key: key + "/disk", title: "Disk",
      value: formatBytes(maxdisk) + " allocated",
      tone: "dim", selectable: true
    })
  }

  groups.push({ title: "RESOURCES", rows: meters })
  if (state.graphs && !guest.template)
    groups.push({ title: "HISTORY", rows: [{ kind: "history", key: key + "/history", selectable: false }] })

  // Only for a guest the token may power. One row holding the buttons, so the
  // confirmation the panel draws under them belongs to the same row.
  if (state.powerGuests && state.powerGuests[key]) {
    var qmp = status ? textOf(status.qmpstatus) : ""
    var task = powerTaskFor(state, key)
    var ids = task ? [] : powerActions(guest, qmp === "paused" || qmp === "suspended", "guest")
    if (ids.length > 0 || task) {
      groups.push({ title: "POWER", rows: [{
        kind: "power", key: key + "/power", guestKey: key,
        actions: ids.map(function(id) { return { id: id, label: powerWords(id).label } }),
        pending: task ? powerWords(task.action).doing : "",
        selectable: false
      }] })
    }
  }

  /** @type {Row[]} */
  var traffic = []
  var netin = numberOf(detailed.netin !== undefined ? detailed.netin : guest.netin)
  var netout = numberOf(detailed.netout !== undefined ? detailed.netout : guest.netout)
  if (netin > 0 || netout > 0) {
    traffic.push({ kind: "kv", key: key + "/net", title: "Network",
      value: "↓ " + formatBytes(netin) + "   ↑ " + formatBytes(netout), selectable: true })
  }
  var diskread = numberOf(detailed.diskread)
  var diskwrite = numberOf(detailed.diskwrite)
  if (diskread > 0 || diskwrite > 0) {
    traffic.push({ kind: "kv", key: key + "/io", title: "Disk I/O",
      value: "r " + formatBytes(diskread) + "   w " + formatBytes(diskwrite),
      tone: "dim", selectable: true })
  }
  groups.push({ title: "TRAFFIC  ·  SINCE BOOT", rows: traffic })

  /** @type {Row[]} */
  var facts = []
  var uptime = numberOf(detailed.uptime !== undefined ? detailed.uptime : guest.uptime)
  facts.push({ kind: "kv", key: key + "/uptime", title: "Uptime",
    value: running ? formatUptimeLong(uptime) : "not running",
    tone: running ? "normal" : "dim", selectable: true })

  if (config && config.osLabel)
    facts.push({ kind: "kv", key: key + "/os", title: "OS", value: config.osLabel, selectable: true })

  var address = state.consoleAddress || ""
  if (address !== "") {
    // Saying where the address came from is the difference between "the
    // cluster reported this" and "you told it this" — which is the first
    // thing worth knowing when the console will not connect.
    facts.push({ kind: "kv", key: key + "/addr", title: "Address",
      value: address + (state.addressPinned ? "  ·  set at the prompt" : ""),
      selectable: true })
  }

  if (guest.type === "qemu" && config) {
    facts.push({ kind: "kv", key: key + "/agent", title: "Agent",
      value: config.agent ? "enabled" : "not enabled",
      tone: config.agent ? "ok" : "dim", selectable: true })
  }
  if (guest.type === "lxc" && config) {
    facts.push({ kind: "kv", key: key + "/type", title: "Type",
      value: (config.unprivileged ? "unprivileged" : "privileged")
        + (config.features ? "  ·  " + config.features : ""),
      tone: "dim", selectable: true })
  }
  if (config) {
    facts.push({ kind: "kv", key: key + "/boot", title: "Boot",
      value: config.onboot ? "autostart" : "manual", tone: "dim", selectable: true })
  }
  facts.push({ kind: "kv", key: key + "/node", title: "Node", value: guest.node, tone: "dim", selectable: true })
  if (guest.tags && guest.tags.length > 0)
    facts.push({ kind: "kv", key: key + "/tags", title: "Tags", value: guest.tags.join(", "), tone: "dim", selectable: true })
  if (guest.lock)
    facts.push({ kind: "kv", key: key + "/lock", title: "Lock", value: guest.lock, tone: "warn", selectable: true })

  groups.push({ title: "GUEST", rows: facts })

  // What this panel can do to the guest's *session* — which is to say, to this
  // machine's idea of the guest. Nothing here touches the cluster.
  //
  return flatten(groups)
}
