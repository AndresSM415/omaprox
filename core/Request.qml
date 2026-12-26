import QtQuick
import Quickshell.Io
import "transport.mjs" as Transport

// One reusable request slot per concurrent fetch. Each writes its curl config
// to stdin, then drops stdin so curl sees EOF and proceeds; `stdinEnabled` is
// re-armed before the next start because the channel state is read fresh when
// the QProcess is created.
Process {
  id: req
  // The shared service: the host, the token and the certificate to check.
  required property var service

  // The most this slot's answers may hold (Transport.MAX_LIST_BYTES for the two
  // that grow with the cluster).
  property int maxBytes: Transport.MAX_ANSWER_BYTES

  property var handler: null
  property string configText: ""

  stdinEnabled: true
  stdout: StdioCollector { id: out; waitForEnd: true }
  stderr: StdioCollector { id: err; waitForEnd: true }

  function send(url, onDone, method, body) {
    if (req.running) return false
    // The last gate before the token leaves: whatever called this, nothing
    // goes to a host that is not plainly an HTTPS host.
    if (req.service.hostError !== "") return false
    req.handler = onDone
    req.configText = Transport.curlConfig(req.service.token, url, { caCert: req.service.caCert, method: method || "GET", body: body || "",
      maxBytes: req.maxBytes })
    req.command = Transport.curlGet(req.maxBytes)
    req.stdinEnabled = true
    req.running = true
    return true
  }

  onStarted: {
    write(configText)
    configText = ""
    // EOF, so `curl -K -` stops waiting for more config.
    stdinEnabled = false
  }

  onExited: function(exitCode) {
    var handler = req.handler
    req.handler = null
    if (handler) handler(exitCode, String(out.text || ""), String(err.text || "").trim())
  }
}
