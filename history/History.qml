import QtQuick
import "../core"
import "../core/transport.mjs" as Transport
import "history.mjs" as Graphs

// The figures behind the graphs. Asked for only while a page that shows them is
// open, and again when the answer is old for the range it covers.
Item {
  id: history
  visible: false

  // The shared service this belongs to: the host, the token and the selection.
  required property var service

  // What the service's watchdog ends when it hangs.
  readonly property var requests: [historyReq]

  // The range on the page. It starts as the setting says and is changed there.
  property string range: service.graphRange
  readonly property string startRange: service.graphRange
  onStartRangeChanged: history.range = startRange

  // The last answer: whose it is, which range, when it came, and its charts.
  property var shown: null
  // The answers for the page that is open, by range, so that going back to one
  // does not ask for it again: a day is half a megabyte.
  property var kept: ({})
  property string problem: ""
  // The last request that did not work out: for what, and when. It is not made
  // again for a minute, whatever the refresh interval: it can be a large one.
  property var failed: null
  readonly property bool current: isCurrent()
  // A function, because look() runs on the very changes this depends on, and
  // there the property still has the answer from before.
  function isCurrent() {
    return !!shown && shown.key === service.selectedKey && shown.range === range && shown.show === service.graphs
  }

  // The host needs some time for a day's worth, more than for a list.
  Request { id: historyReq; service: history.service; maxBytes: Transport.MAX_LIST_BYTES }

  onRangeChanged: { history.problem = ""; history.failed = null; history.look() }
  readonly property string show: service.graphs
  onShowChanged: history.look()

  function forget() { history.shown = null; history.kept = ({}); history.problem = ""; history.failed = null }

  // Called with everything else that keeps an open page fresh.
  function look() {
    var guest = service.selectedGuest, node = service.selectedNode
    if (!service.viewing || service.graphs === "Off" || service.hostDown || (!guest && !node)) return
    var key = service.selectedKey, range = history.range, show = service.graphs, session = service.power.session
    if (history.shown && (history.shown.key !== key || history.shown.show !== show)) history.forget()
    var before = history.kept[range]
    if (before && !history.isCurrent()) history.shown = before
    if (before && Date.now() - before.at < Graphs.RANGES[range].freshMs) return
    if (historyReq.running) return
    var what = key + " " + range + " " + show
    if (history.failed && history.failed.what === what && Date.now() - history.failed.at < 60000) return
    historyReq.send(Graphs.historyUrl(service.host, guest, node, range), function(exitCode, text) {
      if (session !== service.power.session) return
      // Something else is open, or another range chosen, by now.
      if (key !== service.selectedKey || range !== history.range || show !== service.graphs) { Qt.callLater(history.look); return }
      var response = exitCode === 0 ? Transport.parseResponse(text) : null
      history.failed = null
      if (!response || !response.ok) {
        history.failed = { what: what, at: Date.now() }
        history.problem = response && response.status === 403 ? "The token may not read the history" : "The history did not arrive"
        return
      }
      history.problem = ""
      var built = Graphs.buildCharts(response.data, { isNode: !guest, isVm: !!guest && guest.type === "qemu", range: range, show: show })
      var answer = { key: key, range: range, show: show, at: Date.now(), end: built.end, step: built.step, off: built.off, charts: built.charts }
      history.kept = Object.assign({}, history.kept, { [range]: answer })
      history.shown = answer
    })
  }
}
