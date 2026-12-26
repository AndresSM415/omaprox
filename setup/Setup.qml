import QtQuick
import Quickshell.Io
import "../core/address.mjs" as Address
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
  property string token: ""
  property string ca: ""
  // The field taking the keys: "address", "token" or "".
  property string field: ""
  property int tokenNumber: 1

  readonly property bool busy: helper.running
  // Connect was pressed while a paste was still on its way.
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
    if (setup.connecting && setup.address === "") setup.address = service.host
  }

  // Opens on what is saved. With `anew`, on a form for another connection,
  // which keeps the address: most often it is only the token that changes.
  function open(anew) {
    setup.editing = true
    setup.begun = false
    setup.tab = "connection"
    setup.settingKey = ""
    setup.replacing = !!anew
    setup.onlyCa = false
    setup.field = ""
    setup.power = service.power.guestCount > 0
    setup.withHost = false
    if (anew) { setup.address = service.host; setup.token = ""; setup.ca = "" }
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
    setup.begun = false
    setup.onlyCa = false
    connectNext = false
    setup.field = ""
    setup.token = ""
    setup.ca = ""
    say("", false)
  }

  // A new name for the token, when Proxmox has one called that already.
  function anotherToken() {
    setup.onlyCa = false
    setup.tokenNumber = setup.tokenNumber + 1
    setup.token = ""
    say("The commands now make a token called " + Steps.newTokenId(setup.tokenNumber).split("!")[1] + ". Copy and run them again", false)
  }

  function paste() {
    if (clipboard.running) return
    setup.begun = true
    say("Reading what you copied…", false)
    clipboard.running = true
  }

  // Fills in what there is. False when there was nothing to fill in.
  function take(text) {
    var found = Steps.readPaste(text, Steps.newTokenId(setup.tokenNumber))
    if (found.taken) { anotherToken(); setup.trouble = true; return false }
    // An address typed by hand is the one that works from this computer.
    if (found.host !== "" && !setup.addressOk) setup.address = found.host
    if (found.token !== "") setup.token = found.token
    if (found.ca !== "") setup.ca = found.ca
    if (found.host === "" && found.token === "" && found.ca === "") {
      say("There was no address, token or certificate in what you copied", true)
      return false
    }
    if (setup.ready) say(setup.caOk || service.caCert !== "" ? "That is everything" : "No certificate in there, which is fine if yours is from a public CA", false)
    else say(!setup.tokenOk ? "The token is still missing. Copy from the first command down" : "The address is still missing", true)
    return true
  }

  function connect() {
    if (setup.busy) return
    if (clipboard.running) { setup.connectNext = true; return }
    if (!setup.addressOk) { say(setup.address.trim() === "" ? "The address is still missing" : Address.hostError(setup.address), true); return }
    if (!setup.tokenOk) { say("The token is still missing: run the commands, copy what they print, and paste", true); return }
    setup.field = ""
    say("Asking " + setup.address.trim() + "…", false)
    helper.command = [service.helperPath("omaprox-setup"), service.credentialsPath].concat(service.caCertSetting !== "" ? [service.caCertSetting] : [])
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
      var next = setup.take(String(copied.text || "")) && setup.connectNext
      setup.connectNext = false
      if (next) setup.connect()
    }
  }

  Process {
    id: helper
    property string input: ""
    stdinEnabled: true
    stdout: StdioCollector { id: answer; waitForEnd: true }
    onStarted: { write(input); input = ""; stdinEnabled = false }
    onExited: function(code) {
      if (code !== 0) { setup.say(Steps.problemText(code, setup.address.trim()), true); return }
      var may = String(answer.text || "").trim() === "power"
      var wanted = setup.power
      setup.editing = false
      setup.replacing = false
      setup.forgetForm()
      service.files.check()
      service.flashStatus(!may && wanted ? "Connected, but the token has no power buttons yet. Press e to add them"
        : may ? "Connected, with the power buttons" : "Connected")
    }
  }
}
