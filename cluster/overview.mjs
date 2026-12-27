// The overview: what needs attention, nodes, containers, machines.
import { MAX_GUESTS, MAX_NODES, RUNNING, STOPPED, guestKey, listOrder } from "./cluster.mjs";
import { guestHealth, levelFor, memoryReported, nodeHealth, storageHealth } from "./health.mjs";
import { formatPercent, formatUptime, glyphFor, shortBytes } from "../core/format.mjs";
import { flatten } from "../core/rows.mjs";
import { powerActions, powerTaskFor, powerWords } from "../power/power.mjs";
import { wakeRow } from "../wake/wake.mjs";

/** @param {Guest} guest @param {ModelState} state @returns {Row} */
export function guestRow(guest, state) {
  var config = state.configs[guestKey(guest)] || null
  var health = guestHealth(guest, config, state.thresholds,
    !!(state.alarmMemo && state.alarmMemo[guestKey(guest)]))
  var running = guest.status === RUNNING

  var os = config ? config.osLabel : ""
  var detailParts = []
  if (health.alarming && health.reason) detailParts.push(health.reason)
  else if (health.state !== RUNNING) detailParts.push(health.reason || health.state)
  else {
    if (os) detailParts.push(os.toLowerCase())
    var up = formatUptime(guest.uptime)
    if (up) detailParts.push(up)
  }

  // A Windows VM gets a display icon rather than a shell prompt, because what
  // that button opens is a desktop session and the icon should say so before
  // you press it.
  var console = "none"
  if (running) console = config && config.windows ? "rdp" : "terminal"

  // While an action runs, the row says so and offers nothing else: one action
  // at a time, and the light shows the guest is changing state.
  var key = guestKey(guest)
  var task = powerTaskFor(state, key)
  var led = health.led
  if (task) {
    detailParts = [powerWords(task.action).doing]
    led = "busy"
  }

  return {
    kind: "guest",
    key: key,
    guest: guest,
    vmid: guest.vmid,
    name: guest.name,
    node: guest.node,
    vtype: guest.type,
    glyph: glyphFor(guest.type),
    led: led,
    state: health.state,
    alarming: health.alarming,
    reason: health.reason,
    console: console,
    // What the cursor row offers in place of its figures. Empty unless the
    // token may power this guest, so a read-only token changes nothing.
    powerActions: state.powerGuests && state.powerGuests[key] && !task
      ? powerActions(guest, false, "list") : [],
    detail: detailParts.join("  ·  "),
    // An unmeasured memory figure is the guest's allocation, so it is prefixed
    // rather than printed as though it were usage.
    trailing: running
      ? formatPercent(guest.cpu) + "  ·  "
        + (memoryReported(guest) ? "" : "≤") + shortBytes(guest.mem)
      : "—",
    selectable: true
  }
}

/** @param {PveNode} node @param {ModelState} state @returns {Row} */
export function nodeRow(node, state) {
  var health = nodeHealth(node, state.thresholds,
    !!(state.alarmMemo && state.alarmMemo["node/" + node.name]))
  var cpuFraction = node.cpu
  var memFraction = node.maxmem > 0 ? node.mem / node.maxmem : 0

  return {
    kind: "node",
    key: "node/" + node.name,
    name: node.name,
    node: node.name,
    alarming: health.alarming,
    reason: health.reason,
    // Cores and uptime ride on the title line rather than a third meter: they
    // do not change, and a meter for a constant is decoration.
    detail: (node.maxcpu > 0 ? node.maxcpu + " cores" : "")
      + (node.uptime > 0 ? "  ·  up " + formatUptime(node.uptime) : ""),
    meters: [
      { key: "node/" + node.name + "/cpu", label: "cpu", percent: cpuFraction, text: formatPercent(cpuFraction),
        level: levelFor(cpuFraction, state.thresholds.memWarn) },
      { key: "node/" + node.name + "/mem", label: "mem", percent: memFraction,
        text: shortBytes(node.mem) + "/" + shortBytes(node.maxmem),
        level: levelFor(memFraction, state.thresholds.memWarn) }
    ],
    selectable: true
  }
}

/** @param {ModelState} state @returns {Row[]} */
export function buildOverview(state) {
  /** @type {RowGroup[]} */
  var groups = []
  var i

  /** @type {Row[]} */
  var containers = []
  /** @type {Row[]} */
  var machines = []
  /** @type {Row[]} */
  var attention = []
  // With the hideStopped setting, the guests that are off are left out, of the
  // sections but not of the alerts. Templates have a setting of their own.
  var hidden = { lxc: 0, qemu: 0 }

  var guests = listOrder(state.guests, state.runningFirst)
  for (i = 0; i < guests.length; i++) {
    var row = guestRow(guests[i], state)
    if (row.alarming) {
      // A copy, so editing the alert row's trailing text cannot also rewrite
      // the same guest's row further down the list.
      var alert = shallowCopy(row)
      alert.key = "alert/" + row.key
      alert.trailing = row.node
      attention.push(alert)
    }
    if (state.hideStopped && guests[i].status === STOPPED && !guests[i].template) hidden[row.vtype === "lxc" ? "lxc" : "qemu"]++
    else if (row.vtype === "lxc") containers.push(row)
    else machines.push(row)
  }

  /** @type {Row[]} */
  var nodeRows = []
  for (i = 0; i < state.nodes.length; i++) {
    var node = nodeRow(state.nodes[i], state)
    nodeRows.push(node)
    if (node.alarming) {
      attention.push({
        kind: "guest", key: "alert/node/" + node.name, guest: null,
        vmid: 0, name: node.name, node: node.name, vtype: "node",
        glyph: glyphFor("node"), led: "crit", state: "node",
        alarming: true, reason: node.reason, console: "none",
        detail: node.reason, trailing: "node", selectable: true
      })
    }
  }

  ;(state.storages || []).forEach(function(s) {
    var health = storageHealth(s, state.thresholds, !!(state.alarmMemo && state.alarmMemo[s.key]))
    if (health.alarming) attention.push({
      kind: "guest", key: "alert/" + s.key, guest: null,
      vmid: 0, name: s.name, node: s.node, vtype: "storage",
      glyph: glyphFor("node"), led: "crit", state: "storage",
      alarming: true, reason: health.reason, console: "none",
      detail: health.reason, trailing: s.shared ? "shared" : s.node, selectable: true
    })
  })

  // First, because nothing below it is current while the host is off.
  if (state.wake) groups.push({ title: "HOST", rows: [wakeRow(state.wake, true)] })
  // Absent when nothing is wrong, so its presence is the signal.
  groups.push({ title: "NEEDS ATTENTION", rows: attention })
  groups.push({ title: "NODES", rows: nodeRows })
  /** @param {string} title @param {Row[]} rows @param {number} off */
  function section(title, rows, off) {
    groups.push({ title: title + "  ·  " + rows.length + (off > 0 ? " OF " + (rows.length + off) : ""), rows: rows })
  }
  section("CONTAINERS", containers, hidden.lxc)
  section("VIRTUAL MACHINES", machines, hidden.qemu)
  var off = hidden.lxc + hidden.qemu
  if (off > 0 && containers.length + machines.length === 0)
    groups.push({ title: "GUESTS", rows: [{ kind: "note", key: "all-off", selectable: false,
      name: "All " + off + " are turned off, and hidden. Press / to find one." }] })

  // Says which cap was hit, and that the counts above leave the rest out.
  var leftOut = []
  if (state.guestsLeftOut && state.guestsLeftOut > 0)
    leftOut.push(state.guestsLeftOut + " guests past the first " + MAX_GUESTS)
  if (state.nodesLeftOut && state.nodesLeftOut > 0)
    leftOut.push(state.nodesLeftOut + " nodes past the first " + MAX_NODES)
  if (leftOut.length > 0) {
    groups.push({
      title: "",
      rows: [{ kind: "note", key: "left-out", selectable: false,
        name: "Not listed, and not in the counts above: " + leftOut.join(" and ") + "." }]
    })
  }

  if (state.guests.length === 0 && state.nodes.length === 0 && !state.wake) {
    groups.push({
      title: "",
      rows: [{ kind: "note", key: "empty", name: state.emptyMessage || "No guests on this cluster", selectable: false }]
    })
  }

  return flatten(groups)
}

/** @template T @param {T} source @returns {T} */
export function shallowCopy(source) {
  /** @type {any} */
  var out = {}
  for (var key in source) out[key] = source[key]
  return out
}
