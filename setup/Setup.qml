import QtQuick
import Quickshell.Io
import "../core/address.mjs" as Address
import "../settings/settings.mjs" as Settings
import "setup.mjs" as Steps

// Connecting to a Proxmox, or changing what the token may do: what has been
// filled in so far, and the two processes that take it further. It outlives the
// page on purpose. Setting up means leaving for Proxmox's own shell and coming
// back, and the panel closes meanwhile.
Item {
  id: setup
  visible: false

  // The shared service this belongs to: the host, the token and the cluster.
  required property var service

  // When the panel was last closed on this page, and whether anything had been
  // done on it by then: copied, pasted or typed. Only then is it still open
  // when the panel comes back; one stray key opens it, and should not keep it.
  property double leftAt: 0
  property bool begun: false

  // Opened by hand while already connected.
  property bool editing: false
  // Which half of the page: "connection", or "settings" (settings/).
  property string tab: "connection"
  // On the settings: the one the cursor is on, and a name being typed.
  property string settingKey: ""
  property string draft: ""

  // Entering a connection, as opposed to changing what the saved token may do.
  property bool replacing: false
  readonly property bool connecting: !service.configured || replacing
  // Only the certificate is missing: the address and the token are filled in.
  property bool onlyCa: false

  // What was chosen: look only, or the power buttons too, and the host's own.
  property bool power: false
  property bool withHost: false

  // The form. The token is only ever held here and handed over on stdin.
  property string address: ""
  // Whether the address was typed, and not filled in from what is saved.
  property bool addressTyped: false
  property string token: ""
  property string ca: ""
  // The field taking the keys: "address", "token" or "".
  property string field: ""
  property int tokenNumber: 1

  readonly property bool busy: helper.running
  // A paste is on its way, and Connect was pressed before it arrived.
  property bool reading: false
  property bool connectNext: false
  // One line under the form: how it is going, and whether that is bad news.
  property string note: ""
  property bool trouble: false

  readonly property string savedId: Steps.tokenId(service.token)
  readonly property string commands: Steps.setupCommands(
    connecting ? Steps.newTokenId(tokenNumber) : savedId,
    { power: power, host: withHost, create: connecting, onlyCa: onlyCa })

  readonly property bool addressOk: address.trim() !== "" && Address.hostError(address) === ""
  readonly property bool tokenOk: Steps.TOKEN.test(token)
  readonly property bool caOk: ca !== ""
  readonly property bool ready: addressOk && tokenOk && !busy

  function say(text, bad) { setup.note = text; setup.trouble = !!bad }

  // The panel opened on the form. A host in shell.json is one already typed.
  function shown() {
    if (setup.connecting && setup.address === "") { setup.address = service.host; setup.addressTyped = service.host !== "" }
  }

  // Typed into a field. An attempt under way was for what stood there before.
  function typed(name, text) {
    stop()
    setup.begun = true
    if (name === "address") { setup.address = text; setup.addressTyped = text !== "" }
    else setup.token = text
  }

  // Takes back a Connect that is under way. Leaving the form does this too, so
  // a slow server cannot become the connection after someone walked away from
  // it. False when there was nothing to take back.
  function stop() {
    if (!helper.running) return false
    helper.stopped = true
    helper.running = false
    return true
  }
  function cancel() {
    if (stop()) say("Stopped. Nothing was changed", false)
  }

  // Opens on the settings; what the token may do is a tab further. With `anew`,
  // it opens on a form for another connection, which keeps the address: most
  // often it is only the token that changes.
  function open(anew) {
    setup.editing = true
    setup.begun = false
    setup.tab = anew ? "connection" : "settings"
    setup.settingKey = Settings.ALL[0].key
    setup.replacing = !!anew
    setup.onlyCa = false
    setup.field = ""
    setup.power = service.power.guestCount > 0
    setup.withHost = false
    if (anew) { stop(); setup.address = service.host; setup.addressTyped = false; setup.token = ""; setup.ca = "" }
    say("", false)
  }

  // The certificate alone is missing or wrong: the rest is filled in already.
  function openForCertificate() {
    open(true)
    setup.token = Steps.TOKEN.test(service.token) ? service.token : ""
    setup.onlyCa = setup.ready
  }

  function close() {
    setup.editing = false
    setup.replacing = false
    forgetForm()
    service.power.fetchPermissions()
  }

  function forgetForm() {
    stop()
    setup.begun = false
    setup.onlyCa = false
    setup.reading = false
    setup.connectNext = false
    setup.field = ""
    setup.token = ""
    setup.ca = ""
    say("", false)
  }

  // A new name for the token, when Proxmox has one called that already.
  function anotherToken() {
    stop()
    setup.onlyCa = false
    setup.tokenNumber = setup.tokenNumber + 1
    setup.token = ""
    say("The commands now make a token called " + Steps.newTokenId(setup.tokenNumber).split("!")[1] + ". Copy and run them again", false)
  }

  function paste() {
    if (clipboard.running) return
    stop()
    setup.reading = true
    setup.begun = true
    say("Reading what you copied…", false)
    clipboard.running = true
  }

  // Fills in what there is. False when there was nothing to fill in.
  function take(text) {
    var found = Steps.readPaste(text, Steps.newTokenId(setup.tokenNumber))
    if (found.taken) { anotherToken(); setup.trouble = true; return false }
    // An address typed by hand is the one that works from this computer. One
    // that was only filled in belongs to the Proxmox from before, and gives way
    // to the one this token came from.
    var moved = found.host !== "" && setup.addressOk && !setup.addressTyped && Address.hostName(found.host) !== Address.hostName(setup.address)
    if (found.host !== "" && (moved || !setup.addressOk)) { setup.address = found.host; setup.addressTyped = false }
    if (found.token !== "") setup.token = found.token
    // The caCert setting decides which certificate counts, so another one here
    // would only look as if it did.
    if (found.ca !== "" && service.caCertSetting === "") setup.ca = found.ca
    if (found.host === "" && found.token === "" && found.ca === "") {
      say("There was no address, token or certificate in what you copied", true)
      return false
    }
    if (setup.ready && moved) say("That is everything. The address is now the one this Proxmox gave, " + found.host, false)
    else if (setup.ready) say(setup.caOk || service.caCert !== "" ? "That is everything" : "No certificate in there, which is fine if yours is from a public CA", false)
    else say(!setup.tokenOk ? "The token is still missing. Copy from the first command down" : "The address is still missing", true)
    return true
  }

  function connect() {
    if (setup.busy) return
    if (clipboard.running) { setup.connectNext = true; return }
    if (!setup.addressOk) { say(setup.address.trim() === "" ? "The address is still missing" : Address.hostError(setup.address), true); return }
    if (!setup.tokenOk) { say("The token is still missing: run the commands, copy what they print, and paste", true); return }
    setup.field = ""
    setup.begun = true
    say("Asking " + setup.address.trim() + "…", false)
    helper.command = Steps.helperCommand(service.helperPath("omaprox-setup"), service.credentialsPath, service.caCertSetting)
    helper.stopped = false
    helper.input = Steps.helperInput(setup.address, setup.token, setup.ca)
    helper.stdinEnabled = true
    helper.running = true
  }

  // In a bounded amount and time, like the filter's paste: another program's
  // clipboard can neither flood the shell nor keep it waiting.
  Process {
    id: clipboard
    command: ["bash", "-c", "timeout 2 wl-paste --no-newline --type text 2>/dev/null | head -c 16384"]
    stdout: StdioCollector { id: copied; waitForEnd: true }
    onExited: {
      // The form was left meanwhile.
      if (!setup.reading) return
      setup.reading = false
      var next = setup.take(String(copied.text || "")) && setup.connectNext
      setup.connectNext = false
      if (next) setup.connect()
    }
  }

  Process {
    id: helper
    property string input: ""
    // Taken back by stop(). What it had to say is of no use then, unless it was
    // already saving: that is always finished, and then it is the connection.
    property bool stopped: false
    stdinEnabled: true
    stdout: StdioCollector { id: answer; waitForEnd: true }
    onStarted: { write(input); input = ""; stdinEnabled = false }
    onExited: function(code, status) {
      if (code !== 0 || status !== 0) {
        if (!helper.stopped) setup.say(Steps.problemText(status !== 0 ? 124 : code, setup.address.trim(), service.caCertSetting !== ""), true)
        return
      }
      var may = String(answer.text || "").trim() === "power"
      var wanted = setup.power
      setup.editing = false
      setup.replacing = false
      setup.forgetForm()
      service.files.check()
      service.flashStatus(!may && wanted ? "Connected, but the token has no power buttons yet. Press e, then Tab, to add them"
        : may ? "Connected, with the power buttons" : "Connected")
    }
  }
}
