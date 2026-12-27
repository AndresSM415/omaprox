// What counts as something wrong.
import { PAUSED, RUNNING, STOPPED, guestKey } from "./cluster.mjs";
import { formatBytes, formatPercent } from "../core/format.mjs";

// One place decides what colour a guest's LED is and whether it belongs under
// Needs attention, so the list, the alert section and the bar badge can never
// disagree about the same guest.
//
// `led` is deliberately separate from `state`: a running guest that is out of
// memory is still running, and saying so in the status line while the LED goes
// red is more use than inventing a fifth state for it.
// Whether a guest's memory figure means anything.
//
// Proxmox reports a VM's memory through the balloon device. With no balloon
// driver running in the guest — the default on Windows until someone installs
// the virtio drivers — `mem` is simply `maxmem`, on every poll, forever. Read
// literally that is 100% memory, which would put a permanent red badge on the
// bar for a guest that is perfectly healthy and destroy the one signal the
// alert section exists to carry.
//
// A container's figure comes from its cgroup and is always real. A VM sitting
// at exactly its ceiling is reporting nothing, and a VM genuinely at 99.9% is
// indistinguishable from it anyway.
/** @param {{type: string, mem: number, maxmem: number}} guest @returns {boolean} */
export function memoryReported(guest) {
  if (guest.type !== "qemu") return true
  if (!(guest.maxmem > 0)) return false
  return guest.mem < guest.maxmem * 0.999
}

// A guest hovering at the memory line would otherwise flip its alert row on
// and off between polls, and every row below it on the overview would jump
// twice a minute. Once flagged, stay flagged until the share falls this far
// clear of the threshold.
export var ALARM_CLEAR_BAND = 0.06

/** @param {Guest} guest @param {GuestConfig|null} config @param {Thresholds} thresholds @param {boolean} prevAlarming @returns {Health} */
export function guestHealth(guest, config, thresholds, prevAlarming) {
  var status = String(guest.status || "")
  var locked = String(guest.lock || "")
  var memFraction = guest.maxmem > 0 ? guest.mem / guest.maxmem : 0
  var health = { state: status, led: "stop", alarming: false, reason: "" }

  if (status === RUNNING) {
    health.state = RUNNING
    health.led = "run"
  } else if (status === PAUSED || status === "suspended") {
    health.state = PAUSED
    health.led = "pause"
    health.reason = "suspended"
  } else if (status === STOPPED) {
    health.state = STOPPED
    health.led = "stop"
  } else if (status !== "") {
    // Transitional states Proxmox invents mid-operation — better shown as
    // themselves than forced into one of the three we know about.
    health.state = status
    health.led = "pause"
  }

  var hastate = String(guest.hastate || "")
  if (hastate === "error" || hastate === "fence") {
    health.led = "crit"
    health.alarming = true
    health.reason = "HA " + hastate
    return health
  }

  var warnAt = thresholds.memWarn
  if (prevAlarming && thresholds.memClear > 0 && thresholds.memClear < warnAt)
    warnAt = thresholds.memClear
  if (status === RUNNING && warnAt > 0 && memFraction >= warnAt
      && memoryReported(guest)) {
    health.led = "crit"
    health.alarming = true
    health.reason = formatPercent(memFraction) + " memory"
    return health
  }

  // A guest set to start with its node but sitting stopped is the single most
  // common thing worth catching on a cluster, and nothing else on the panel
  // would show it — a dark LED on a guest that is meant to be dark looks
  // identical.
  if (status === STOPPED && config && config.onboot) {
    health.led = "crit"
    health.alarming = true
    health.reason = "stopped, autostart on"
    return health
  }

  if (locked !== "") health.reason = "locked: " + locked

  return health
}

/** @param {PveNode} node @param {Thresholds} thresholds @param {boolean} [prevAlarming] @returns {{alarming: boolean, reason: string}} */
export function nodeHealth(node, thresholds, prevAlarming) {
  var memFraction = node.maxmem > 0 ? node.mem / node.maxmem : 0
  if (String(node.status || "") !== "online")
    return { alarming: true, reason: "node is " + String(node.status || "unknown") }
  var warnAt = thresholds.memWarn
  if (prevAlarming && thresholds.memClear > 0 && thresholds.memClear < warnAt)
    warnAt = thresholds.memClear
  if (warnAt > 0 && memFraction >= warnAt)
    return { alarming: true, reason: formatPercent(memFraction) + " memory" }
  return { alarming: false, reason: "" }
}

// The same for storage, which fills and empties slowly: a narrow band will do.
export var STORAGE_CLEAR_BAND = 0.02

/** @param {Storage} storage @param {Thresholds} thresholds @param {boolean} [prevAlarming] @returns {{alarming: boolean, reason: string}} */
export function storageHealth(storage, thresholds, prevAlarming) {
  var warnAt = thresholds.storageWarn || 0
  var used = storage.maxdisk > 0 ? storage.disk / storage.maxdisk : 0
  if (warnAt <= 0 || used < warnAt - (prevAlarming ? STORAGE_CLEAR_BAND : 0)) return { alarming: false, reason: "" }
  return { alarming: true, reason: formatPercent(used) + " full  ·  " + formatBytes(Math.max(0, storage.maxdisk - storage.disk)) + " left" }
}

// Amber before red, so a meter that is filling up reads differently from one
// that has arrived. The warn point sits below the alarm point rather than at
// an unrelated round number, so the two always move together.
/** @param {unknown} fraction @param {number} alarmAt @returns {string} */
export function levelFor(fraction, alarmAt) {
  var n = Number(fraction)
  if (!isFinite(n) || n < 0) return "ok"
  if (alarmAt > 0 && n >= alarmAt) return "crit"
  if (alarmAt > 0 && n >= alarmAt - 0.15) return "warn"
  return "ok"
}

// Recomputes the alarming set against current figures, letting previously
// alarming guests clear only through the hysteresis band. Called once per
// poll by the service; the panel reads the same memo while shaping rows so
// the two can never disagree.
/** @param {ModelState} state @returns {Record<string, boolean>} */
export function updateAlarmMemo(state) {
  var prev = state.alarmMemo || {}
  /** @type {Record<string, boolean>} */
  var next = {}
  var i

  for (i = 0; i < state.guests.length; i++) {
    var g = state.guests[i]
    var key = guestKey(g)
    var config = state.configs[key] || null
    if (guestHealth(g, config, state.thresholds, !!prev[key]).alarming)
      next[key] = true
  }
  for (i = 0; i < state.nodes.length; i++) {
    var nk = "node/" + state.nodes[i].name
    if (nodeHealth(state.nodes[i], state.thresholds, !!prev[nk]).alarming)
      next[nk] = true
  }
  ;(state.storages || []).forEach(function(s) {
    if (storageHealth(s, state.thresholds, !!prev[s.key]).alarming) next[s.key] = true
  })
  return next
}

// How many things are wrong, for the bar icon's badge and the hero pill.
/** @param {ModelState} state @returns {number} */
export function alarmCount(state) {
  var n = 0
  var i
  var memo = state.alarmMemo || {}
  for (i = 0; i < state.guests.length; i++) {
    var gk = guestKey(state.guests[i])
    var config = state.configs[gk] || null
    if (guestHealth(state.guests[i], config, state.thresholds, !!memo[gk]).alarming) n++
  }
  for (i = 0; i < state.nodes.length; i++)
    if (nodeHealth(state.nodes[i], state.thresholds,
        !!memo["node/" + state.nodes[i].name]).alarming) n++
  ;(state.storages || []).forEach(function(s) { if (storageHealth(s, state.thresholds, !!memo[s.key]).alarming) n++ })
  return n
}
