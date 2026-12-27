import QtQuick
import Quickshell
import Quickshell.Io
import "../core/address.mjs" as Address
import "notify.mjs" as Notify

// Desktop messages about what goes down while nobody is looking at the panel.
Item {
  id: notices
  visible: false

  // The shared service this belongs to: the cluster and the settings.
  required property var service

  // What the last answer looked like (see Notify.compare).
  property var last: null
  // When the last messages went out, for the limit on them.
  property var sentAt: []
  // Whether this silence of the host has been told, or looked into.
  property bool silenceTold: false

  // Longer than this between two answers, and they are not compared.
  readonly property int maxGapMs: Math.max(60000, service.refreshIntervalSec * 3000)

  function forget() {
    notices.last = null
    notices.silenceTold = false
  }

  // After every answer. Kept up to date with the panel open or the messages
  // off too, so that closing it or turning them on does not bring old news.
  function answered() {
    notices.silenceTold = false
    var expected = Object.assign({}, service.power.sent)
    if (service.power.nodeSent) expected[service.power.nodeSent.key] = service.power.nodeSent.at
    var seen = Notify.compare(notices.last, { guests: service.guests, nodes: service.nodes, storages: service.storages,
      full: service.alarmMemo, expected: expected, now: Date.now(), maxGapMs: notices.maxGapMs })
    notices.last = seen.next
    notices.tell(seen.news)
  }

  // After every request that found nobody there. A minute of that, right after
  // it did answer, is a host that went down, or this computer that left: only
  // on the host's own network is it the host.
  function missed() {
    if (notices.silenceTold || !service.notifications || service.power.nodeSent || service.lastRefreshMs === 0) return
    var silent = Date.now() - service.lastRefreshMs
    if (service.missedPolls < 3 || silent < 60000 || nearReq.running) return
    notices.silenceTold = true
    if (silent > 300000 + service.refreshIntervalSec * 4000) return
    nearReq.command = ["timeout", "8", service.helperPath("omaprox-wake"), "--near", "--", Address.hostName(service.host)]
    nearReq.running = true
  }

  function tell(news) {
    if (news.length === 0 || !service.notifications || service.viewing) return
    var now = Date.now()
    var sent = notices.sentAt.filter(function(at) { return now - at < Notify.REPEAT_MS })
    Notify.messages(news).forEach(function(message) {
      if (sent.length >= Notify.MAX_MESSAGES) return
      sent.push(now)
      Quickshell.execDetached(Notify.command(message))
    })
    notices.sentAt = sent
  }

  Process {
    id: nearReq
    onExited: function(code) {
      if (code === 0 && notices.service.hostDown)
        notices.tell([{ kind: "host", name: Address.hostLabel(notices.service.host), detail: "" }])
    }
  }
}
