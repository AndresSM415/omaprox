import QtQuick
import Quickshell.Io
import "files.mjs" as Files
import "../console/console.mjs" as Console
import "../wake/wake.mjs" as Wake

// The files Omaprox reads: the token, the cluster's CA, and the stores its
// helpers write. Puts what they say into the service.
Item {
  id: files
  visible: false

  // The shared service this belongs to: the paths, and where the answers go.
  required property var service

  // The token file, the cluster CA and the two stores are polled, not watched.
  // One stat every three seconds says whether each is there, what kind of file
  // it is and whether it changed, without opening any of them. Only a changed
  // token file or store is read, and then by a capped read (Files.boundedRead),
  // never whole. The CA is not read at all: curl reads it, so knowing it is
  // there is all this needs. Polling also does away with the watcher's blind
  // spots: a file whose directory did not exist yet, and an editor that saves
  // by renaming a new file over the old one.
  property var signatures: ({})

  Timer {
    interval: 3000
    repeat: true
    running: service.awake
    triggeredOnStart: true
    onTriggered: files.check()
  }

  Process {
    id: fileStat
    command: Files.statCommand([service.credentialsPath, service.defaultCaPath,
      service.addressStorePath, service.webPageStorePath, service.wakeStorePath])
    stdout: StdioCollector { id: fileStatOut; waitForEnd: true }
    // stat exits 1 when a file is missing, which is a normal state here; what
    // it printed for the others is still right.
    onExited: files.applyStat(Files.parseFileStat(fileStatOut.text))
  }

  // Looks now, for whoever has just written one of them.
  function check() { if (!fileStat.running) fileStat.running = true }

  function applyStat(stats) {
    var seen = {}
    var paths = [service.credentialsPath, service.defaultCaPath, service.addressStorePath, service.webPageStorePath, service.wakeStorePath]
    for (var i = 0; i < paths.length; i++) {
      var st = stats[paths[i]] || null
      seen[paths[i]] = st ? st.signature : ""
    }

    var token = stats[service.credentialsPath] || null
    // The mode is checked on every poll, so fixing it clears the warning
    // within seconds. 63 is 0o077: any bit for group or others.
    service.credentialWarning = token && (token.mode & 63) !== 0
      ? "The token file can be read by other users. Run: chmod 600 " + service.credentialsPath
      : ""
    if (seen[service.credentialsPath] !== files.signatures[service.credentialsPath]) {
      if (!token) files.noCredentials("no token file at " + service.credentialsPath)
      else if (!token.regular) files.noCredentials(service.credentialsPath + " is not a regular file")
      else if (token.size > Files.MAX_TOKEN_BYTES) files.noCredentials(service.credentialsPath
        + " is larger than " + Files.MAX_TOKEN_BYTES + " bytes, so it is not read")
      else if (!files.read(tokenRead, service.credentialsPath, Files.MAX_TOKEN_BYTES))
        seen[service.credentialsPath] = files.signatures[service.credentialsPath]
    }

    var ca = stats[service.defaultCaPath] || null
    var caPresent = !!ca && ca.regular && ca.size > 0
    if (seen[service.defaultCaPath] !== files.signatures[service.defaultCaPath]) {
      service.defaultCaPresent = caPresent
      // Copying the CA in fixes a panel showing the certificate steps without a
      // restart: the next request goes out verified against it.
      if (caPresent) service.refresh()
    }

    if (seen[service.addressStorePath] !== files.signatures[service.addressStorePath]
        && !files.readStore(stats[service.addressStorePath] || null, addressRead, service.addressStorePath, "resolvedAddresses"))
      seen[service.addressStorePath] = files.signatures[service.addressStorePath]
    if (seen[service.webPageStorePath] !== files.signatures[service.webPageStorePath]
        && !files.readStore(stats[service.webPageStorePath] || null, webPageRead, service.webPageStorePath, "webPages"))
      seen[service.webPageStorePath] = files.signatures[service.webPageStorePath]
    if (seen[service.wakeStorePath] !== files.signatures[service.wakeStorePath]
        && !files.readStore(stats[service.wakeStorePath] || null, wakeRead, service.wakeStorePath, "wakeStore"))
      seen[service.wakeStorePath] = files.signatures[service.wakeStorePath]

    files.signatures = seen
  }

  function noCredentials(reason) {
    service.credentialsLoaded = true
    service.token = ""
    // The host goes too. It came out of a file that is no longer usable, and
    // leaving it behind made the setup panel report a host it could no longer
    // justify, with a tick next to it.
    service.credentialHost = ""
    service.credentialError = reason
  }

  // Absence is the normal state for a store until the first console helper
  // writes to it: nothing to report, just nothing stored yet. An oversized one
  // is treated the same way rather than read. Returns false only when a read
  // was needed and could not start yet.
  function readStore(st, reader, path, property) {
    if (!st || !st.regular || st.size > Files.MAX_STORE_BYTES) {
      service[property] = ({})
      return true
    }
    return files.read(reader, path, Files.MAX_STORE_BYTES)
  }

  // A read still running is left to finish, and the caller keeps the old
  // signature so the next poll asks again.
  function read(reader, path, max) {
    if (reader.running) return false
    reader.max = max
    reader.command = Files.boundedRead(path, max)
    reader.running = true
    return true
  }

  Process {
    id: tokenRead
    property int max: 0
    stdout: StdioCollector { id: tokenReadOut; waitForEnd: true }
    onExited: function(exitCode) {
      var text = String(tokenReadOut.text || "")
      if (exitCode !== 0) files.noCredentials("cannot read " + service.credentialsPath)
      // Grew between the check and the read.
      else if (Files.utf8Length(text) > max) files.noCredentials(service.credentialsPath
        + " is larger than " + max + " bytes, so it is not read")
      else files.applyCredentials(text)
    }
  }

  Process {
    id: addressRead
    property int max: 0
    stdout: StdioCollector { id: addressReadOut; waitForEnd: true }
    onExited: function(exitCode) {
      var text = String(addressReadOut.text || "")
      service.resolvedAddresses = exitCode === 0 && Files.utf8Length(text) <= max
        ? Console.parseAddressStore(text) : ({})
    }
  }

  Process {
    id: webPageRead
    property int max: 0
    stdout: StdioCollector { id: webPageReadOut; waitForEnd: true }
    onExited: function(exitCode) {
      var text = String(webPageReadOut.text || "")
      service.webPages = exitCode === 0 && Files.utf8Length(text) <= max
        ? Console.parseAddressStore(text) : ({})
    }
  }

  function applyCredentials(text) {
    var parsed = Files.parseCredentials(text)
    var changed = parsed.token !== service.token
    service.credentialsLoaded = true
    service.token = parsed.token
    service.credentialHost = parsed.host
    service.credentialError = parsed.error !== "" ? parsed.error
      : (parsed.token === "" ? "no token found in " + service.credentialsPath : "")
    if (service.credentialError === "" && service.lastError.indexOf("token") >= 0) service.lastError = ""
    // The watcher is the only thing that knows a usable token has arrived, so
    // it owns restarting the work that was waiting on one.
    if (changed) service.power.forget()
    if (changed && parsed.token !== "") Qt.callLater(function() { service.refresh() })
  }

  Process {
    id: wakeRead
    property int max: 0
    stdout: StdioCollector { id: wakeReadOut; waitForEnd: true }
    onExited: function(exitCode) {
      var text = String(wakeReadOut.text || "")
      service.wakeStore = exitCode === 0 && Files.utf8Length(text) <= max
        ? Wake.parseWakeStore(text) : ({})
    }
  }
}
