import QtQuick
import Quickshell.Io
import "../core"
import "../core/address.mjs" as Address
import "../core/transport.mjs" as Transport
import "wake.mjs" as Wake

// Turning a host back on: learning its address while it is there to ask, and
// sending the signal once it is not.
Item {
  id: wake
  visible: false

  // The shared service this belongs to: the host, the token and the cluster.
  required property var service

  // What the service's watchdog ends when it hangs.
  readonly property var requests: [wakeInfoReq]

  readonly property var entry: service.wakeStore[Address.hostName(service.host)] || null
  property double checkedAt: 0

  // When the running attempt began, 0 for none, and why the last one ended.
  property double startedAt: 0
  property string problem: ""

  // What the panel offers: { name, waking, problem }, or null. Not while this
  // host is restarting because it was told to (nodeSent goes after ten minutes).
  readonly property var offer: {
    if (!service.hostDown || !wake.entry) return null
    var sent = service.power.nodeSent
    if (sent && sent.action === "reboot" && sent.key === "node/" + wake.entry.name) return null
    return { name: wake.entry.name, waking: wake.startedAt > 0, problem: wake.problem }
  }

  Request { id: wakeInfoReq; service: wake.service }

  // Reads the node's Wake on LAN field while the host is there to ask, and
  // keeps what it says: the address, or that the field was emptied. An error
  // changes nothing. Both calls need only the auditor's rights.
  function learn() {
    if (wakeInfoReq.running || service.token === "" || service.host === "") return
    // The signal is sent over IPv4 (bin/omaprox-wake), so an IPv6 host has none.
    if (Address.hostName(service.host).indexOf(":") >= 0) return
    var session = service.power.session
    wake.checkedAt = Date.now()
    wakeInfoReq.send(Wake.clusterStatusUrl(service.host), function(exitCode, text) {
      if (session !== service.power.session || exitCode !== 0) return
      var name = Wake.answeringNode(Transport.parseResponse(text).data)
      var url = Wake.nodeWakeUrl(service.host, name)
      if (url === "") return
      Qt.callLater(function() {
        if (session !== service.power.session) return
        wakeInfoReq.send(url, function(code, answer) {
          var response = Transport.parseResponse(answer)
          if (session !== service.power.session || code !== 0 || !response.ok) return
          wake.keep(name, Wake.wakeAddress(response.data))
        })
      })
    })
  }

  function keep(name, mac) {
    var known = wake.entry
    if (wakeStoreReq.running || (mac === "" ? !known : known && known.mac === mac && known.name === name)) return
    wakeStoreReq.command = mac === "" ? [service.helperPath("omaprox-wake"), "--forget", "--", Address.hostName(service.host)]
      : [service.helperPath("omaprox-wake"), "--remember", "--", Address.hostName(service.host), mac, name]
    wakeStoreReq.running = true
  }

  Process { id: wakeStoreReq }

  // Turns the host on. Nothing answers the signal, so it is repeated until the
  // host does, or for five minutes: one sent while the machine is still
  // powering off is lost.
  function turnOn() {
    if (!wake.offer || wake.startedAt > 0) return
    wake.problem = ""
    wake.startedAt = Date.now()
    wakeTimer.restart()
  }

  function stop(problem) {
    wakeTimer.stop()
    wake.startedAt = 0
    wake.problem = problem
  }

  Timer {
    id: wakeTimer
    interval: 10000
    repeat: true
    triggeredOnStart: true
    onTriggered: {
      if (!wake.entry) { wake.stop(""); return }
      if (Date.now() - wake.startedAt > 300000) {
        wake.stop(wake.entry.name + " did not wake up. Check that Wake-on-LAN is on in its BIOS")
        return
      }
      if (wakeSendReq.running) return
      wakeSendReq.command = [service.helperPath("omaprox-wake"), "--", Address.hostName(service.host), wake.entry.mac]
      wakeSendReq.running = true
    }
  }

  Process {
    id: wakeSendReq
    onExited: function(exitCode) {
      if (exitCode === 0 || wake.startedAt === 0 || !wake.entry) return
      wake.stop(exitCode === 4
        ? "This computer is not on " + wake.entry.name + "'s network, so it cannot turn it on"
        : exitCode === 3 ? "Cannot find " + Address.hostName(service.host) + " on this network"
        : "Could not send the wake-up signal")
    }
  }
}
