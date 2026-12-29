// The graphs on a guest's or node's page: which figures Proxmox kept, and what
// is drawn of them.
import { apiBase } from "../core/address.mjs";
import { numberOf } from "../core/format.mjs";

// How far each one goes back, how many points it is drawn with at most, and
// how long an answer is good for. Proxmox keeps a point a minute for a day and
// one every half hour for a week; before version 9 there were fewer.
/** @type {Record<string, HistoryRange>} */
export var RANGES = {
  Hour: { frame: "hour", seconds: 3600, points: 60, freshMs: 60000, from: "1 hour ago" },
  Day: { frame: "day", seconds: 86400, points: 144, freshMs: 300000, from: "24 hours ago" },
  Week: { frame: "week", seconds: 604800, points: 168, freshMs: 1800000, from: "7 days ago" }
}
export var RANGE_NAMES = ["Hour", "Day", "Week"]

// More entries than any answer has. The rest would only be work.
export var MAX_SAMPLES = 5000

/** @param {string} name @returns {string} */
export function nextRange(name) {
  return RANGE_NAMES[(RANGE_NAMES.indexOf(name) + 1) % RANGE_NAMES.length]
}

/** @param {string} host @param {Guest|null} guest @param {PveNode|null} node @param {string} range @returns {string} */
export function historyUrl(host, guest, node, range) {
  if (!RANGES[range] || (!guest && !node)) return ""
  return apiBase(host) + "/nodes/" + encodeURIComponent(guest ? guest.node : node ? node.name : "")
    + (guest ? "/" + guest.type + "/" + guest.vmid : "") + "/rrddata?timeframe=" + RANGES[range].frame + "&cf=AVERAGE"
}

/** @param {any} sample @param {string} name @returns {number|null} */
function read(sample, name) {
  var value = sample[name]
  return typeof value === "number" && isFinite(value) && value >= 0 ? value : null
}
/** @param {any} sample @param {string} part @param {string} whole @returns {number|null} */
function share(sample, part, whole) {
  var a = read(sample, part), b = read(sample, whole)
  return a === null || b === null || b <= 0 ? null : Math.min(1, a / b)
}

// What can be drawn. `scale` is "all" for a share of something that has an end,
// "fit" for a share that is usually small, and "bytes" for a rate.
/** @param {boolean} isNode @returns {ChartKind[]} */
function kinds(isNode) {
  return [
    { id: "cpu", title: "CPU", scale: "fit", extra: false, lines: [{ label: "", of: function(s) { var v = read(s, "cpu"); return v === null ? null : Math.min(1, v) } }] },
    { id: "mem", title: "Memory", scale: "all", extra: false, lines: [{ label: "", of: function(s) { return isNode ? share(s, "memused", "memtotal") : share(s, "mem", "maxmem") } }] },
    { id: "net", title: "Network", scale: "bytes", extra: true, lines: [{ label: "in", of: function(s) { return read(s, "netin") } }, { label: "out", of: function(s) { return read(s, "netout") } }] },
    isNode ? { id: "io", title: "Waiting for disks", scale: "fit", extra: true, lines: [{ label: "", of: function(s) { var v = read(s, "iowait"); return v === null ? null : Math.min(1, v) } }] }
      : { id: "disk", title: "Disk", scale: "bytes", extra: true, lines: [{ label: "read", of: function(s) { return read(s, "diskread") } }, { label: "write", of: function(s) { return read(s, "diskwrite") } }] }
  ]
}

// How many charts there will be, before there is an answer to count.
/** @param {string} show @returns {number} */
export function chartCount(show) { return show === "All" ? 4 : show === "Off" ? 0 : 2 }

// The top of a chart: a round figure above everything in it. One that is
// nearly idle keeps a scale that says so, instead of a tenth of a percent
// drawn as a mountain.
/** @param {string} scale @param {number} most @returns {number} */
export function topOf(scale, most) {
  if (scale === "all") return 1
  if (scale === "fit") return most <= 0.1 ? 0.1 : most <= 0.25 ? 0.25 : most <= 0.5 ? 0.5 : 1
  var top = 1024
  for (var step = 0; top < most && step < 60; step++) top *= step % 3 === 1 ? 2.5 : 2
  return top
}

// What Proxmox answered, as charts of evenly spaced points, oldest first. Null
// where nothing was recorded: the guest was off, or did not exist yet. That
// stays a gap, since a line across it would be made up.
/** @param {unknown} data @param {{isNode: boolean, isVm: boolean, range: string, show: string}} want @returns {{end: number, step: number, off: boolean[], charts: Chart[]}} */
export function buildCharts(data, want) {
  var range = RANGES[want.range], end = 0, i
  /** @type {any[]} */
  var samples = []
  var raw = Array.isArray(data) ? data : []
  for (i = Math.max(0, raw.length - MAX_SAMPLES); i < raw.length; i++) {
    var s = raw[i]
    if (s === null || typeof s !== "object" || !(numberOf(s.time) > 0)) continue
    samples.push(s)
    end = Math.max(end, numberOf(s.time))
  }
  if (samples.length < 2 || !range) return { end: end, step: 0, off: [], charts: [] }

  // Points no closer together than the samples are, or every other would be empty.
  var apart = range.seconds
  for (i = 1; i < samples.length; i++) {
    var gap = Math.abs(numberOf(samples[i].time) - numberOf(samples[i - 1].time))
    if (gap > 0) apart = Math.min(apart, gap)
  }
  var step = Math.max(range.seconds / range.points, apart)
  var count = Math.max(2, Math.floor(range.seconds / step))

  // Where it was off, for any part of a point: averaged with the rest, a stop
  // shorter than a point would leave no trace. Proxmox answers with an entry that
  // holds only the time. The newest can be one that is not in yet.
  /** @type {boolean[]} */
  var off = []
  for (i = 0; i < count; i++) off.push(false)
  samples.forEach(function(sample, n) {
    if (read(sample, "cpu") !== null || (n === samples.length - 1 && read(samples[n - 1], "cpu") !== null)) return
    var at = count - 1 - Math.floor((end - numberOf(sample.time)) / step)
    if (at >= 0 && at < count) off[at] = true
  })

  /** @type {Chart[]} */
  var charts = []
  kinds(want.isNode).forEach(function(kind) {
    if (kind.extra && want.show !== "All") return
    var most = 0, any = false
    var lines = kind.lines.map(function(line) {
      /** @type {number[]} */
      var sums = []
      /** @type {number[]} */
      var counts = []
      for (var p = 0; p < count; p++) { sums.push(0); counts.push(0) }
      samples.forEach(function(sample) {
        var at = count - 1 - Math.floor((end - numberOf(sample.time)) / step)
        var value = at >= 0 && at < count ? line.of(sample) : null
        if (value === null) return
        sums[at] += value
        counts[at]++
      })
      /** @type {(number|null)[]} */
      var points = sums.map(function(sum, at) { return counts[at] > 0 ? sum / counts[at] : null })
      points.forEach(function(v) { if (v !== null) { any = true; most = Math.max(most, v) } })
      return { label: line.label, points: points }
    })
    // A VM without a balloon driver reports all of its memory as used, always
    // (see Health.memoryReported), but for a moment while it starts. A line along
    // the top would say it is full.
    var known = lines[0].points.filter(function(v) { return v !== null })
    if (kind.id === "mem" && want.isVm && known.filter(function(v) { return Number(v) >= 0.999 }).length * 2 > known.length) return
    if (any) charts.push({ id: kind.id, title: kind.title, bytes: kind.scale === "bytes", top: topOf(kind.scale, most), peak: most, lines: lines })
  })
  return { end: end, step: step, off: off, charts: charts }
}

// The stretches it was off, as [from, to] between 0 and 1.
/** @param {boolean[]} off @returns {[number, number][]} */
export function offBands(off) {
  /** @type {[number, number][]} */
  var out = []
  var wide = Math.max(1, off.length - 1), since = -1
  for (var i = 0; i <= off.length; i++) {
    if (i < off.length && off[i]) { if (since < 0) since = i; continue }
    if (since >= 0) out.push([Math.max(0, (since - 0.5) / wide), Math.min(1, (i - 0.5) / wide)])
    since = -1
  }
  return out
}

// The last point that was recorded, or null.
/** @param {(number|null)[]} points @returns {number|null} */
export function lastOf(points) {
  for (var i = points.length - 1; i >= 0 && i >= points.length - 3; i--) if (points[i] !== null) return points[i]
  return null
}

// The unbroken stretches of a line, as [x, y] from 0 to 1 with y downwards. One
// point on its own is drawn as a short dash, or it would not show.
/** @param {(number|null)[]} points @param {number} top @returns {[number, number][][]} */
export function stretches(points, top) {
  /** @type {[number, number][][]} */
  var out = []
  /** @type {[number, number][]} */
  var now = []
  var wide = Math.max(1, points.length - 1)
  points.concat([null]).forEach(function(v, i) {
    if (v !== null) { now.push([i / wide, 1 - Math.min(1, v / top)]); return }
    if (now.length === 1) now.push([Math.min(1, now[0][0] + 0.4 / wide), now[0][1]])
    if (now.length > 0) out.push(now)
    now = []
  })
  return out
}
