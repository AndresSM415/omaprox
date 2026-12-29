// Every guest and node, out of the one cluster-wide answer.
import { PLAIN_NAME, apiBase } from "../core/address.mjs";
import { cleanText, numberOf, textOf } from "../core/format.mjs";

// One call covers every node and every guest on the cluster, which is why the
// poll is a single request however many nodes there are.
/** @param {string} host @returns {string} */
export function clusterResourcesUrl(host) {
  return apiBase(host) + "/cluster/resources";
}

export var RUNNING = "running"

export var STOPPED = "stopped"

export var PAUSED = "paused"

// Far beyond any cluster this panel is useful for. A response is capped at
// 8 MB, which still leaves room for tens of thousands of entries, and each one
// would become a row on every poll and a config request of its own.
export var MAX_GUESTS = 2000

export var MAX_NODES = 200

export var MAX_STORAGES = 500

// The most tags of one guest that are read. Proxmox separates them with ";".
export var MAX_TAGS = 20
/** @param {unknown} value @returns {string[]} */
export function tagsOf(value) {
  return textOf(value).slice(0, 2000).split(/[;,\s]+/).map(function(t) { return cleanText(t, 64) })
    .filter(function(t) { return t !== "" }).slice(0, MAX_TAGS)
}

// Who a guest is, for everything kept about one. Not where it is: a vmid is
// unique across the cluster, and a guest that moves to another node (a
// migration, HA) is still the guest whose page is open.
/** @param {{type?: string, vmid?: number|string}} guest @returns {string} */
export function guestKey(guest) {
  return String(guest.type || "") + "/" + String(guest.vmid || "")
}

// A cache kept by guest key, without the guests that are gone and those whose
// name changed since (a new guest under a freed vmid, when the entry says whose
// it is). The same object when nothing goes, so nothing bound to it runs again.
/** @template T @param {Record<string, T>} cache @param {Guest[]} guests @returns {Record<string, T>} */
export function forgetGone(cache, guests) {
  /** @type {Record<string, string>} */
  var names = Object.create(null)
  for (var i = 0; i < guests.length; i++) names[guestKey(guests[i])] = guests[i].name
  /** @type {Record<string, T>} */
  var kept = {}
  var dropped = false
  for (var key in cache) {
    /** @type {any} */
    var entry = cache[key]
    var whose = entry ? entry.guestName : undefined
    if (key.indexOf("node/") === 0 || (names[key] !== undefined && (whose === undefined || whose === names[key])))
      kept[key] = cache[key]
    else dropped = true
  }
  return dropped ? kept : cache
}

// The `max` lowest entries of a stream under `order`, without keeping the
// stream. The caps above have to hold while a response is read, not after: an
// 8 MiB response still carries tens of thousands of records, and building and
// sorting every one of them on each poll is the cost the caps exist to
// prevent. Entries are held until there are twice `max` of them, then sorted
// and cut back to `max`, so no more than 2 * max are ever held. From the first
// cut on, `probe` (a stand-in carrying only the sort key) is checked against
// the last entry kept, and a record that could not make the cut is never built.
/** @param {number} max @param {(a: any, b: any) => number} order @returns {{offer: (probe: any, build: () => any) => void, result: () => {items: any[], leftOut: number}}} */
export function lowest(max, order) {
  /** @type {any[]} */
  var kept = []
  /** @type {any} */
  var worst = null
  var seen = 0

  function trim() {
    kept.sort(order)
    if (kept.length > max) kept.length = max
    worst = kept.length === max ? kept[max - 1] : null
  }

  return {
    offer: function(probe, build) {
      seen++
      if (worst !== null && order(probe, worst) >= 0) return
      kept.push(build())
      if (kept.length >= 2 * max) trim()
    },
    result: function() {
      trim()
      return { items: kept, leftOut: seen - kept.length }
    }
  }
}

// /cluster/resources answers with nodes and guests in one array. Splitting it
// here means the panel never sees a raw Proxmox record. A node's name and a
// guest's vmid become part of later request paths, where an encoded ".." is
// still "..", so an entry without a proper one is not a guest or a node.
/** @param {any} raw @param {{showTemplates?: boolean}} options @returns {{nodes: PveNode[], guests: Guest[], storages: Storage[], guestsLeftOut: number, nodesLeftOut: number}} */
export function splitResources(raw, options) {
  var list = Array.isArray(raw) ? raw : []
  // Name order for nodes. vmid order for guests, which is the order they are
  // in the Proxmox UI and the order people remember their own guests in; it
  // also decides which guests a cut keeps: the lowest vmids, rather than
  // whatever order the response happened to use.
  var nodes = lowest(MAX_NODES, function(a, b) { return a.name.localeCompare(b.name) })
  var guests = lowest(MAX_GUESTS, function(a, b) { return a.vmid - b.vmid })
  var storages = lowest(MAX_STORAGES, function(a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0 })
  /** @type {Record<string, boolean>} */
  var shared = {}

  for (var i = 0; i < list.length; i++) {
    var item = list[i]
    if (item === null || typeof item !== "object") continue
    var type = textOf(item.type)

    if (type === "node") {
      var nodeName = cleanText(item.node)
      if (!PLAIN_NAME.test(nodeName)) continue
      nodes.offer({ name: nodeName }, function() { return {
        kind: "node",
        name: nodeName,
        status: cleanText(item.status),
        cpu: numberOf(item.cpu),
        maxcpu: numberOf(item.maxcpu),
        mem: numberOf(item.mem),
        maxmem: numberOf(item.maxmem),
        disk: numberOf(item.disk),
        maxdisk: numberOf(item.maxdisk),
        uptime: numberOf(item.uptime)
      } })
      continue
    }

    // One a node has not mounted has no size, and nothing to say.
    if (type === "storage") {
      var where = cleanText(item.node), what = cleanText(item.storage)
      if (!PLAIN_NAME.test(where) || !PLAIN_NAME.test(what) || textOf(item.status) !== "available" || !(numberOf(item.maxdisk) > 0)) continue
      // A shared one is listed once for every node that has it.
      var isShared = numberOf(item.shared) === 1
      var storageKey = "storage/" + (isShared ? "" : where + "/") + what
      if (isShared && shared[storageKey]) continue
      if (isShared) shared[storageKey] = true
      storages.offer({ key: storageKey }, function() { return { key: storageKey, name: what, node: where, shared: isShared,
        disk: numberOf(item.disk), maxdisk: numberOf(item.maxdisk) } })
      continue
    }

    if (type !== "lxc" && type !== "qemu") continue
    // A template never runs, so listing them by default fills the panel with
    // permanently dark LEDs that mean nothing is wrong.
    if (numberOf(item.template) === 1 && !options.showTemplates) continue

    var vmid = numberOf(item.vmid)
    if (vmid < 1 || vmid !== Math.floor(vmid) || vmid > 999999999 || !PLAIN_NAME.test(cleanText(item.node))) continue
    guests.offer({ vmid: vmid }, function() { return {
      vmid: vmid,
      name: cleanText(item.name) || "vm " + vmid,
      node: cleanText(item.node),
      type: type,
      status: cleanText(item.status),
      lock: cleanText(item.lock),
      hastate: cleanText(item.hastate),
      template: numberOf(item.template) === 1,
      cpu: numberOf(item.cpu),
      maxcpu: numberOf(item.maxcpu),
      mem: numberOf(item.mem),
      maxmem: numberOf(item.maxmem),
      disk: numberOf(item.disk),
      maxdisk: numberOf(item.maxdisk),
      uptime: numberOf(item.uptime),
      netin: numberOf(item.netin),
      netout: numberOf(item.netout),
      // Pool membership decides inherited permissions (hasPrivilege in power/permissions.mjs).
      pool: cleanText(item.pool),
      tags: tagsOf(item.tags)
    } })
  }

  var keptNodes = nodes.result()
  var keptGuests = guests.result()
  // Proxmox lists everything once. A list with something twice in it would be
  // drawn with two rows of one key, and rows are told apart by theirs. They are
  // in order here, so the same ones are side by side.
  /** @template T @param {T[]} items @param {(item: T) => string|number} key @returns {T[]} */
  function once(items, key) {
    return items.filter(function(item, at) { return at === 0 || key(item) !== key(items[at - 1]) })
  }
  return {
    nodes: once(keptNodes.items, function(n) { return n.name }),
    guests: once(keptGuests.items, function(g) { return g.vmid }),
    storages: once(storages.result().items, function(s) { return s.key }),
    guestsLeftOut: keptGuests.leftOut,
    nodesLeftOut: keptNodes.leftOut
  }
}

// The guests as they are listed: in vmid order, or with the runningFirst setting
// the ones that are turned off after all the others, in vmid order on both
// sides. Only the list is ordered this way; which guests a cut keeps is not.
/** @param {Guest[]} guests @param {boolean} [runningFirst] @returns {Guest[]} */
export function listOrder(guests, runningFirst) {
  if (!runningFirst) return guests
  var off = function(/** @type {Guest} */ g) { return g.status === STOPPED }
  return guests.filter(function(g) { return !off(g) }).concat(guests.filter(off))
}

// How many guests are running, for the bar icon's count.
/** @param {Guest[]} guests @returns {number} */
export function runningCount(guests) {
  var n = 0
  for (var i = 0; i < guests.length; i++) if (guests[i].status === RUNNING) n++
  return n
}

// "9 up · 2 down · 1 paused", skipping whatever is zero so a healthy cluster
// says "12 up" rather than padding the line with three zeroes.
/** @param {Guest[]} guests @returns {string} */
export function clusterSummary(guests) {
  var up = 0, down = 0, other = 0
  for (var i = 0; i < guests.length; i++) {
    var status = guests[i].status
    if (status === RUNNING) up++
    else if (status === STOPPED) down++
    else other++
  }
  var parts = []
  if (up > 0) parts.push(up + " up")
  if (down > 0) parts.push(down + " down")
  if (other > 0) parts.push(other + " paused")
  if (parts.length === 0) return "No guests"
  return parts.join("  ·  ")
}
