pragma Singleton
import QtQuick
import Quickshell
import Quickshell.Io
import "core/address.mjs" as Address
import "core/transport.mjs" as Transport
import "core/files.mjs" as Files
import "cluster/cluster.mjs" as Cluster
import "cluster/health.mjs" as Health
import "cluster/node.mjs" as NodePage
import "guest/config.mjs" as GuestConfig
import "power/permissions.mjs" as Permissions
import "power/power.mjs" as Power
import "wake/wake.mjs" as Wake
import "console/console.mjs" as Console
import "console/web.mjs" as Web

// Everything stateful for Omaprox: credentials, the poll, the per-guest detail
// fetches, the power actions and the console launcher. The panel reads
// properties off this and never talks to the network itself.
//
// There is one of these however many monitors there are, under the name Pve
// (see qmldir). Omarchy builds a bar, and so a panel, for each monitor; when
// each had its own copy of this, every request went out once a monitor. Only
// one panel is ever open, so the selection and a pending question can be
// shared too, but a closed panel must leave them alone.
Item {
  id: root
  visible: false

  // Set by the panels, which all belong to the same entry in the bar.
  property var settings: ({})
  // How many panels exist, and how many are open. Without a panel (the last
  // monitor gone, the plugin switched off) nothing here runs.
  property int users: 0
  property int openPanels: 0
  // While the screen is locked nobody is looking, so nothing is asked for. The
  // poll starts again, at once, when it is unlocked.
  property bool locked: false
  readonly property bool awake: users > 0 && !locked

  // --- credentials ---------------------------------------------------------
  //
  // The token lives in a file rather than in shell.json. shell.json is a
  // config file people paste into issues and copy between machines, and an
  // API token is not something that should travel with it.
  readonly property string credentialsPath: {
    var explicit = String(setting("credentialsPath", "") || "").trim()
    if (explicit !== "") return explicit
    var xdg = Quickshell.env("XDG_CONFIG_HOME")
    if (!xdg || xdg === "") xdg = Quickshell.env("HOME") + "/.config"
    return xdg + "/omaprox/token"
  }

  property string token: ""
  property string credentialHost: ""
  property string credentialError: ""
  property bool credentialsLoaded: false
  // Group or others can read the token file. It does not stop anything, so it
  // is a warning with the command that fixes it rather than an error.
  property string credentialWarning: ""
  // Why the configured host cannot be used (see Address.hostError), or "". A host
  // that fails it is treated as no host at all: nothing is sent to it, and the
  // setup steps say what is wrong with it.
  readonly property string hostError: Address.hostError(host)
  readonly property bool configured: token !== "" && host !== "" && hostError === ""

  // A host in the token file wins, so a machine that talks to a different node
  // than the one in shared config needs no shell.json edit.
  readonly property string host: {
    if (credentialHost !== "") return credentialHost
    return String(setting("host", "") || "").trim()
  }

  // --- cluster -------------------------------------------------------------
  property var guests: []
  property var nodes: []
  property var configs: ({})          // guest key -> GuestConfig.readConfig result
  // Who was alarming as of the last poll. Feeds the hysteresis band; owned
  // here and updated once per poll so rows shaping stays a pure read.
  property var alarmMemo: ({})
  property var agentAddresses: ({})   // guest key -> address from the agent
  property var _configQueue: []

  // --- selection -----------------------------------------------------------
  // The guest whose detail view is open. Held here rather than in the panel so
  // the poll knows which per-guest status to keep fresh.
  property string selectedKey: ""
  property var guestStatus: ({ key: "", data: null })
  property var nodeStatus: ({ key: "", data: null })

  readonly property var selectedGuest: {
    if (selectedKey === "") return null
    for (var i = 0; i < guests.length; i++)
      if (Cluster.guestKey(guests[i]) === selectedKey) return guests[i]
    return null
  }

  readonly property var selectedConfig: selectedKey !== "" ? (configs[selectedKey] || null) : null

  // --- power ---------------------------------------------------------------
  // What the token may do, as GET /access/permissions answers it (see
  // Permissions.hasPrivilege). Asked after the token loads, every five minutes, and
  // after a refusal; null until then, which offers nothing.
  property var powerPerms: null
  property double powerPermsAt: 0
  // Proxmox's own answer for single guests, { allowed, at } by guest key. The
  // newer of this and the list above decides: the list can only guess at a
  // guest closed off with NoAccess (see Permissions.hasPrivilege).
  property var powerExact: ({})
  // The guests the token may power, by guest key. Empty for a read-only
  // token, which is what keeps the panel exactly as it was for one.
  readonly property var powerGuests: {
    var out = ({})
    if (hostDown) return out
    for (var i = 0; i < guests.length; i++) {
      var key = Cluster.guestKey(guests[i])
      var exact = powerExact[key]
      if (exact && exact.at >= powerPermsAt ? exact.allowed
          : Permissions.hasPrivilege(powerPerms, guests[i].vmid, guests[i].pool || "", "VM.PowerMgmt"))
        out[key] = true
    }
    return out
  }
  readonly property int powerCount: Object.keys(powerGuests).length
  // Whether the token may power the open node: Sys.PowerMgmt on its own path,
  // a separate grant from the guests'. Only ever Proxmox's exact answer, asked
  // on every refresh while the node is open.
  readonly property bool powerNode: !!(!hostDown && selectedNode && powerExact[selectedKey] && powerExact[selectedKey].allowed)
  // The last action sent to a node, { key, action, uptime, at }, or null, and
  // whether the open node is still going down from it (see Power.nodeGoing).
  property var nodeSent: null
  readonly property string nodeGoing: Power.nodeGoing(nodeSent, selectedNode, Date.now())
  // An action waiting for a yes: { key, action, name, view, ask, since }, or
  // null.
  property var powerConfirm: null
  // A yes that comes faster than this is the gesture that asked, a double
  // click or a key bounce, and not an answer to the question.
  readonly property int powerConfirmDelayMs: 400
  // The one action in flight: { key, action, name, node, upid, startedMs }, or
  // null. One at a time keeps every row's state readable and the answer to
  // "what is it doing" single.
  property var powerTask: null
  // --- wake ----------------------------------------------------------------
  // Polls in a row that found nobody at the host's address. One can be a blip;
  // two is a host that is off, or a network that is not there.
  property int missedPolls: 0
  readonly property bool hostDown: missedPolls >= 2
  // What it takes to turn hosts on, by host, as bin/omaprox-wake keeps it.
  property var wakeStore: ({})
  readonly property var wakeEntry: wakeStore[Address.hostName(host)] || null
  property double wakeCheckedAt: 0
  // When the running attempt began, 0 for none, and why the last one ended.
  property double wakeStartedAt: 0
  property string wakeProblem: ""
  // What the panel offers: { name, waking, problem }, or null. Not while the
  // host is restarting because it was told to.
  readonly property var wake: {
    if (!hostDown || !wakeEntry) return null
    if (nodeSent && nodeSent.action === "reboot" && Date.now() - nodeSent.at < 600000) return null
    return { name: wakeEntry.name, waking: wakeStartedAt > 0, problem: wakeProblem }
  }

  // Which host and token power requests belong to. forgetPowerState() moves it
  // on, and every power answer checks it, so nothing sent with one host or
  // token is ever acted on, or followed up, with another.
  property int powerSession: 0

  onHostChanged: {
    root.forgetPowerState()
    root.missedPolls = 0
    root.wakeCheckedAt = 0
    root.stopWaking("")
  }

  // Whether a panel is open. The bar icon needs only the cluster-wide poll; a
  // guest's or node's own figures are asked for while someone can see them.
  readonly property bool viewing: openPanels > 0

  // A node is selected through the same key channel as a guest, namespaced
  // with a "node/" prefix so the two can never collide.
  readonly property var selectedNode: {
    if (selectedKey.indexOf("node/") !== 0) return null
    var name = selectedKey.slice(5)
    for (var i = 0; i < nodes.length; i++)
      if (nodes[i].name === name) return nodes[i]
    return null
  }

  readonly property string selectedAddress: {
    var guest = selectedGuest
    if (!guest) return ""
    return Console.resolveAddress(guest, selectedConfig, agentAddresses[selectedKey] || "",
      addressOverrides, resolvedAddresses).address
  }

  // --- status --------------------------------------------------------------
  property bool refreshing: false
  property bool statusRefreshing: false
  property double lastRefreshMs: 0
  property string lastError: ""
  // Guests and nodes past the per-response cap (Cluster.MAX_GUESTS, MAX_NODES).
  property int guestsLeftOut: 0
  property int nodesLeftOut: 0
  // The last request failed because the server's certificate did not verify
  // (curl exit 60) or the CA file could not be used (77). The panel trades the
  // guest list for the steps that fix it, since nothing else will load until
  // it is fixed.
  property bool tlsUntrusted: false
  // Of those, the CA file itself is the problem: missing (curl 8 rejects the
  // option outright, exit 2) or not a CA it can read (77).
  property bool caUnusable: false
  property string actionStatus: ""
  property bool rdpAvailable: true

  readonly property bool busy: refreshing || statusRefreshing

  // What the icons actually dim on. `busy` flips true and back on every poll,
  // and against a cluster on the same network that round trip is a few
  // milliseconds — so binding an animated opacity straight to it blinks the
  // bar icon and the hero mark on every refresh while telling you nothing you
  // did not already know. A refresh only becomes worth reporting once it is
  // slow enough that you would otherwise wonder whether the panel is stuck.
  property bool busySlow: false

  Timer {
    id: busyDelay
    interval: 700
    onTriggered: root.busySlow = root.busy
  }

  onBusyChanged: {
    if (busy) {
      busyDelay.restart()
    } else {
      busyDelay.stop()
      busySlow = false
    }
  }
  readonly property int alarms: Health.alarmCount(modelState())
  readonly property int running: Cluster.runningCount(guests)
  readonly property bool warning: alarms > 0 || lastError !== ""

  // --- settings ------------------------------------------------------------
  //
  // Manifest `defaults` are never merged into the injected settings by the
  // shell, so every default is restated here. Changing one means changing both.
  readonly property int refreshIntervalSec: intSetting("refreshIntervalSec", 10, 5, 300)
  readonly property real memWarn: intSetting("memWarnPercent", 90, 50, 100) / 100
  // Hysteresis: an alarming guest clears only this far below the warn line,
  // so one hovering at it cannot flip the alert section every poll.
  readonly property real memClear: Math.max(0, memWarn - Health.ALARM_CLEAR_BAND)
  readonly property bool showRunningCount: boolSetting("showRunningCount", true)
  readonly property bool showTemplates: boolSetting("showTemplates", false)
  readonly property bool smoothMeters: boolSetting("smoothMeters", true)
  readonly property bool useAgentAddresses: boolSetting("agentAddresses", false)
  // The certificate is always verified (see Transport.curlConfig). A stock Proxmox
  // signs it with the cluster's own CA, so the usual fix is to copy that CA
  // next to the token file once; it is picked up from there without a setting.
  // An explicit caCert overrides that, and with neither, curl uses the
  // system's trusted CAs.
  readonly property string caCertSetting: String(setting("caCert", "") || "").trim()
  readonly property string credentialsDir:
    credentialsPath.slice(0, credentialsPath.lastIndexOf("/"))
  readonly property string defaultCaPath: credentialsDir + "/pve-root-ca.pem"
  property bool defaultCaPresent: false
  readonly property string caCert: caCertSetting !== "" ? caCertSetting
    : (defaultCaPresent ? defaultCaPath : "")
  readonly property string caSource: caCertSetting !== "" ? "setting"
    : (defaultCaPresent ? "default" : "system")
  readonly property string nodeSshUser: String(setting("nodeSshUser", "root") || "root")
  readonly property string guestSshUser: String(setting("guestSshUser", "root") || "root")
  // Empty means "let FreeRDP ask". There is deliberately no password setting to
  // go with it; see DEFAULT_RDP_CONSOLE_USER.
  readonly property string rdpUser: String(setting("rdpUser", "") || "").trim()
  // Not in the manifest schema, because the settings UI has no editor for a
  // map. Written by hand into shell.json as {"addresses": {"202": "10.0.20.42"}}
  // for the guests whose name is not resolvable and whose agent is off.
  readonly property var addressOverrides: {
    var value = setting("addresses", null)
    return value && typeof value === "object" ? value : ({})
  }

  // Addresses a console helper resolved by asking, rather than one written by
  // hand in shell.json. The manual override above always wins if both exist —
  // this is what fills the gap the first time a VM's address cannot be found
  // any other way, so the only manual step left is the one prompt itself.
  readonly property string addressStorePath: {
    var xdg = Quickshell.env("XDG_CONFIG_HOME")
    if (!xdg || xdg === "") xdg = Quickshell.env("HOME") + "/.config"
    return xdg + "/omaprox/addresses"
  }
  property var resolvedAddresses: ({})

  // The page a guest's web button opens, when it has one of its own. Answered
  // at the same console prompt as the address, filed under the same vmid, and
  // kept in a second file of the same `vmid = value` shape — see
  // bin/omaprox-rdp for why this is two files and not two columns.
  readonly property string webPageStorePath: {
    var xdg = Quickshell.env("XDG_CONFIG_HOME")
    if (!xdg || xdg === "") xdg = Quickshell.env("HOME") + "/.config"
    return xdg + "/omaprox/webpages"
  }
  property var webPages: ({})

  readonly property string wakeStorePath: {
    var xdg = Quickshell.env("XDG_CONFIG_HOME")
    if (!xdg || xdg === "") xdg = Quickshell.env("HOME") + "/.config"
    return xdg + "/omaprox/wake"
  }

  function setting(name, fallback) {
    var value = settings ? settings[name] : undefined
    return value === undefined || value === null ? fallback : value
  }

  function intSetting(name, fallback, min, max) {
    var n = parseInt(String(setting(name, fallback)), 10)
    if (!isFinite(n)) n = fallback
    return Math.max(min, Math.min(max, n))
  }

  // The manifest schema has no boolean type, so on/off settings arrive as the
  // enum strings the settings UI writes.
  function boolSetting(name, fallback) {
    var value = setting(name, fallback ? "On" : "Off")
    if (typeof value === "boolean") return value
    var text = String(value).toLowerCase()
    return text === "on" || text === "true" || text === "yes" || text === "1"
  }

  // Snapshot handed to Views.buildRows. A function rather than a property so
  // the panel controls when the list is rebuilt.
  function modelState() {
    return {
      guests: guests, nodes: nodes, configs: configs,
      selectedGuest: selectedGuest,
      selectedNode: selectedNode,
      guestStatus: guestStatus,
      nodeStatus: nodeStatus,
      consoleAddress: selectedAddress,
      // Whether the address on screen is one someone typed at the prompt or
      // one the cluster reported. The difference is the first thing worth
      // knowing when the console will not connect.
      addressPinned: selectedGuest
        ? !!resolvedAddresses[String(selectedGuest.vmid)] : false,
      thresholds: { memWarn: memWarn, memClear: memClear },
      alarmMemo: alarmMemo,
      showTemplates: showTemplates,
      filter: "",
      guestsLeftOut: guestsLeftOut,
      nodesLeftOut: nodesLeftOut,
      emptyMessage: configured ? "No guests on this cluster" : "",
      powerGuests: powerGuests,
      powerTask: powerTask,
      powerNode: powerNode,
      wake: wake,
      nodeGoing: nodeGoing
    }
  }

  // ------------------------------------------------------------- credentials

  // The token file, the cluster CA and the two stores are polled, not watched.
  // One stat every three seconds says whether each is there, what kind of file
  // it is and whether it changed, without opening any of them. Only a changed
  // token file or store is read, and then by a capped read (Files.boundedRead),
  // never whole. The CA is not read at all: curl reads it, so knowing it is
  // there is all this needs. Polling also does away with the watcher's blind
  // spots: a file whose directory did not exist yet, and an editor that saves
  // by renaming a new file over the old one.
  property var fileSignatures: ({})

  Timer {
    interval: 3000
    repeat: true
    running: root.awake
    triggeredOnStart: true
    onTriggered: if (!fileStat.running) fileStat.running = true
  }

  Process {
    id: fileStat
    command: Files.statCommand([root.credentialsPath, root.defaultCaPath,
      root.addressStorePath, root.webPageStorePath, root.wakeStorePath])
    stdout: StdioCollector { id: fileStatOut; waitForEnd: true }
    // stat exits 1 when a file is missing, which is a normal state here; what
    // it printed for the others is still right.
    onExited: root.applyFileStat(Files.parseFileStat(fileStatOut.text))
  }

  function applyFileStat(stats) {
    var seen = {}
    var paths = [credentialsPath, defaultCaPath, addressStorePath, webPageStorePath, wakeStorePath]
    for (var i = 0; i < paths.length; i++) {
      var st = stats[paths[i]] || null
      seen[paths[i]] = st ? st.signature : ""
    }

    var token = stats[credentialsPath] || null
    // The mode is checked on every poll, so fixing it clears the warning
    // within seconds. 63 is 0o077: any bit for group or others.
    credentialWarning = token && (token.mode & 63) !== 0
      ? "The token file can be read by other users. Run: chmod 600 " + credentialsPath
      : ""
    if (seen[credentialsPath] !== fileSignatures[credentialsPath]) {
      if (!token) noCredentials("no token file at " + credentialsPath)
      else if (!token.regular) noCredentials(credentialsPath + " is not a regular file")
      else if (token.size > Files.MAX_TOKEN_BYTES) noCredentials(credentialsPath
        + " is larger than " + Files.MAX_TOKEN_BYTES + " bytes, so it is not read")
      else if (!readFile(tokenRead, credentialsPath, Files.MAX_TOKEN_BYTES))
        seen[credentialsPath] = fileSignatures[credentialsPath]
    }

    var ca = stats[defaultCaPath] || null
    var caPresent = !!ca && ca.regular && ca.size > 0
    if (seen[defaultCaPath] !== fileSignatures[defaultCaPath]) {
      defaultCaPresent = caPresent
      // Copying the CA in fixes a panel showing the certificate steps without a
      // restart: the next request goes out verified against it.
      if (caPresent) refresh()
    }

    if (seen[addressStorePath] !== fileSignatures[addressStorePath]
        && !readStore(stats[addressStorePath] || null, addressRead, addressStorePath, "resolvedAddresses"))
      seen[addressStorePath] = fileSignatures[addressStorePath]
    if (seen[webPageStorePath] !== fileSignatures[webPageStorePath]
        && !readStore(stats[webPageStorePath] || null, webPageRead, webPageStorePath, "webPages"))
      seen[webPageStorePath] = fileSignatures[webPageStorePath]
    if (seen[wakeStorePath] !== fileSignatures[wakeStorePath]
        && !readStore(stats[wakeStorePath] || null, wakeRead, wakeStorePath, "wakeStore"))
      seen[wakeStorePath] = fileSignatures[wakeStorePath]

    fileSignatures = seen
  }

  function noCredentials(reason) {
    credentialsLoaded = true
    token = ""
    // The host goes too. It came out of a file that is no longer usable, and
    // leaving it behind made the setup panel report a host it could no longer
    // justify, with a tick next to it.
    credentialHost = ""
    credentialError = reason
  }

  // Absence is the normal state for a store until the first console helper
  // writes to it: nothing to report, just nothing stored yet. An oversized one
  // is treated the same way rather than read. Returns false only when a read
  // was needed and could not start yet.
  function readStore(st, reader, path, property) {
    if (!st || !st.regular || st.size > Files.MAX_STORE_BYTES) {
      root[property] = ({})
      return true
    }
    return readFile(reader, path, Files.MAX_STORE_BYTES)
  }

  // A read still running is left to finish, and the caller keeps the old
  // signature so the next poll asks again.
  function readFile(reader, path, max) {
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
      if (exitCode !== 0) root.noCredentials("cannot read " + root.credentialsPath)
      // Grew between the check and the read.
      else if (Files.utf8Length(text) > max) root.noCredentials(root.credentialsPath
        + " is larger than " + max + " bytes, so it is not read")
      else root.applyCredentials(text)
    }
  }

  Process {
    id: addressRead
    property int max: 0
    stdout: StdioCollector { id: addressReadOut; waitForEnd: true }
    onExited: function(exitCode) {
      var text = String(addressReadOut.text || "")
      root.resolvedAddresses = exitCode === 0 && Files.utf8Length(text) <= max
        ? Console.parseAddressStore(text) : ({})
    }
  }

  Process {
    id: webPageRead
    property int max: 0
    stdout: StdioCollector { id: webPageReadOut; waitForEnd: true }
    onExited: function(exitCode) {
      var text = String(webPageReadOut.text || "")
      root.webPages = exitCode === 0 && Files.utf8Length(text) <= max
        ? Console.parseAddressStore(text) : ({})
    }
  }

  function applyCredentials(text) {
    var parsed = Files.parseCredentials(text)
    var changed = parsed.token !== root.token
    root.credentialsLoaded = true
    root.token = parsed.token
    root.credentialHost = parsed.host
    root.credentialError = parsed.error !== "" ? parsed.error
      : (parsed.token === "" ? "no token found in " + root.credentialsPath : "")
    if (root.credentialError === "" && root.lastError.indexOf("token") >= 0) root.lastError = ""
    // The watcher is the only thing that knows a usable token has arrived, so
    // it owns restarting the work that was waiting on one.
    if (changed) root.forgetPowerState()
    if (changed && parsed.token !== "") Qt.callLater(function() { root.refresh() })
  }

  // ------------------------------------------------------------- fetching

  // One reusable request slot per concurrent fetch. Each writes its curl config
  // to stdin, then drops stdin so curl sees EOF and proceeds; `stdinEnabled` is
  // re-armed before the next start because the channel state is read fresh when
  // the QProcess is created.
  component Request: Process {
    id: req
    property var handler: null
    property string configText: ""

    stdinEnabled: true
    stdout: StdioCollector { id: out; waitForEnd: true }
    stderr: StdioCollector { id: err; waitForEnd: true }

    function send(url, onDone, method, body) {
      if (req.running) return false
      // The last gate before the token leaves: whatever called this, nothing
      // goes to a host that is not plainly an HTTPS host.
      if (root.hostError !== "") return false
      req.handler = onDone
      req.configText = Transport.curlConfig(root.token, url, { caCert: root.caCert, method: method || "GET", body: body || "" })
      req.command = Transport.curlGet()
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

  Request { id: clusterReq }
  Request { id: statusReq }
  Request { id: configReq }
  Request { id: agentReq }
  Request { id: permReq }
  Request { id: exactReq }
  Request { id: wakeInfoReq }
  Request { id: askReq }
  Request { id: powerReq }
  Request { id: taskReq }

  Process {
    id: wakeRead
    property int max: 0
    stdout: StdioCollector { id: wakeReadOut; waitForEnd: true }
    onExited: function(exitCode) {
      var text = String(wakeReadOut.text || "")
      root.wakeStore = exitCode === 0 && Files.utf8Length(text) <= max
        ? Wake.parseWakeStore(text) : ({})
    }
  }

  // Uniform completion handling. `label` names the endpoint in any error the
  // panel surfaces; `assign` receives the unwrapped `data`.
  function handle(label, assign, onFail) {
    return function(exitCode, text, errorText) {
      if (exitCode !== 0) {
        // curl's own exit codes say more about a homelab misconfiguration than
        // its stderr does — the wrong port and a bad certificate both produce
        // walls of text that bury which one it was.
        root.lastError = label + ": " + root.curlFailure(exitCode, errorText)
        // Only a verdict on the certificate changes this. A timeout or a
        // refused connection says nothing about it either way.
        var caFault = exitCode === 77 || (exitCode === 2 && root.caCert !== "")
        if (exitCode === 60 || caFault) {
          root.tlsUntrusted = true
          root.caUnusable = caFault
        } else if (exitCode !== 6 && exitCode !== 7 && exitCode !== 28) {
          root.tlsUntrusted = false
          root.caUnusable = false
        }
        if (onFail) onFail()
        return
      }
      var response = Transport.parseResponse(text)
      if (!response.ok) {
        root.lastError = label + ": " + response.error
        // A rejected token means the guests and nodes on screen belong to
        // whatever the token last worked against, which is no longer
        // provably this host — pointing the same address at a different
        // install (a rebuilt node, a restored one, one entered by hand while
        // testing) leaves the old cluster's data on screen looking exactly
        // as current as it did a moment ago. Any other failure — the network
        // down for one poll, a timeout — leaves the list alone: the data is
        // just old, not wrong, and clearing it on every blip would empty the
        // panel over a single flaky refresh.
        if (response.auth) root.clearClusterData()
        if (onFail) onFail()
        return
      }
      root.lastError = ""
      root.tlsUntrusted = false
      root.caUnusable = false
      assign(response.data)
    }
  }

  function curlFailure(exitCode, errorText) {
    if (exitCode === 2 && root.caCert !== "") return "cannot use the CA file " + root.caCert
    switch (exitCode) {
    case 6: return "cannot resolve " + Address.normalizeHost(root.host)
    case 7: return "cannot connect to " + Address.normalizeHost(root.host)
    case 28: return "timed out talking to " + Address.normalizeHost(root.host)
    case 35: return "TLS handshake failed with " + Address.normalizeHost(root.host)
    case 60: return "certificate not trusted"
    case 77: return "cannot use the CA file " + root.caCert
    }
    return errorText !== "" ? errorText : "curl exited " + exitCode
  }

  // Everything the last successful poll produced. Called only when a token is
  // rejected outright — see `handle()` — because that is the one failure that
  // means the data is not merely old but no longer known to belong to this
  // host at all.
  // ------------------------------------------------------------- power

  function fetchPermissions() {
    if (!credentialsLoaded || token === "" || host === "" || hostError !== "") return
    if (permReq.running) return
    var session = powerSession
    permReq.send(Permissions.permissionsUrl(host), function(exitCode, text) {
      if (session !== root.powerSession) return
      // A transport failure keeps what was known; the cluster poll is what
      // reports the connection. A refusal means nothing is offered.
      if (exitCode !== 0) return
      var response = Transport.parseResponse(text)
      root.powerPermsAt = Date.now()
      root.powerPerms = response.ok && response.data && typeof response.data === "object"
        ? response.data : null
    })
  }

  // What a power request is about: where Proxmox keeps its permissions, and
  // the privilege it takes. A guest and the host under it need different ones.
  function guestTarget(guest) {
    return { key: Cluster.guestKey(guest), name: guest.name, node: guest.node, isNode: false, uptime: 0,
             path: Permissions.guestPath(guest.vmid), priv: "VM.PowerMgmt" }
  }

  function nodeTarget(node) {
    return { key: "node/" + node.name, name: node.name, node: node.name, isNode: true, uptime: node.uptime,
             path: Permissions.nodePath(node.name), priv: "Sys.PowerMgmt" }
  }

  // Asks about one guest or node and records the answer. `done(allowed,
  // reason)` runs only if the host and token are still the ones that asked.
  function askPermission(request, target, done) {
    var session = powerSession
    var key = target.key
    return request.send(Permissions.permissionsUrl(host, target.path), function(exitCode, text, errorText) {
      if (session !== root.powerSession) return
      if (exitCode !== 0) { done(false, root.curlFailure(exitCode, errorText)); return }
      var response = Transport.parseResponse(text)
      if (!response.ok) { done(false, response.error); return }
      var allowed = Permissions.holdsAt(response.data, target.path, target.priv)
      var next = Object.assign({}, root.powerExact)
      next[key] = { allowed: allowed, at: Date.now() }
      root.powerExact = next
      done(allowed, allowed ? "" : "the token may not power this " + (target.isNode ? "host" : "guest"))
    })
  }

  // The open guest or node is asked about on every poll, so a grant made or
  // taken away in Proxmox shows within one refresh.
  function refreshSelectedPermission() {
    if (exactReq.running || token === "" || host === "") return
    if (selectedNode) askPermission(exactReq, nodeTarget(selectedNode), function() {})
    else if (selectedGuest) askPermission(exactReq, guestTarget(selectedGuest), function() {})
  }

  // A new token, a new host or a rejected token: whatever was allowed before
  // is not known to be allowed now. An action in flight stops being watched:
  // its answer and its task belong to the old host and token, so following
  // them up would send the old task to the new host with the new token.
  function forgetPowerState() {
    root.powerSession = root.powerSession + 1
    root.powerPerms = null
    root.powerPermsAt = 0
    root.powerExact = ({})
    root.powerConfirm = null
    root.nodeSent = null
    if (root.powerTask) {
      var task = root.powerTask
      taskTimer.stop()
      root.powerTask = null
      flashStatus("Stopped watching " + task.name + ": the host or token changed")
    }
  }

  function canPower(guest) {
    return !!(guest && powerGuests[Cluster.guestKey(guest)])
  }

  // Only the detail view knows a VM is paused: its own status call carries
  // qmpstatus, while the cluster-wide record calls a paused VM running.
  function guestPaused(guest) {
    if (!guest || guestStatus.key !== Cluster.guestKey(guest) || !guestStatus.data) return false
    var qmp = String(guestStatus.data.qmpstatus || "")
    return qmp === "paused" || qmp === "suspended"
  }

  function powerActionsFor(guest, view) {
    if (!canPower(guest) || (powerTask && powerTask.key === Cluster.guestKey(guest))) return []
    return Power.powerActions(guest, view === "guest" && guestPaused(guest), view)
  }

  function guestByKey(key) {
    for (var i = 0; i < guests.length; i++)
      if (Cluster.guestKey(guests[i]) === key) return guests[i]
    return null
  }

  // Asks for an action. Only one the guest offers in that view is accepted.
  // One that cannot lose work runs at once; the rest wait in powerConfirm for
  // confirmPower(), which Enter or the confirm button calls.
  function requestPower(guest, action, view) {
    if (!guest || powerActionsFor(guest, view).indexOf(action) < 0) return
    if (powerTask) {
      flashStatus("Wait: " + powerTask.name + " is " + Power.powerWords(powerTask.action).doing)
      return
    }
    if (Power.powerNeedsConfirm(action)) {
      root.powerConfirm = { key: Cluster.guestKey(guest), action: action, name: guest.name, view: view,
                            ask: Power.powerWords(action).ask, since: Date.now() }
      return
    }
    root.powerConfirm = null
    runPower(guest, action)
  }

  function nodeActions() {
    return powerNode && nodeGoing === "" && !(powerTask && powerTask.key === selectedKey)
      ? Power.nodePowerActions(selectedNode) : []
  }

  // The open node's own reboot and shut down. Both always ask.
  function requestNodePower(action) {
    var node = selectedNode
    if (!node || nodeActions().indexOf(action) < 0) return
    if (powerTask) {
      flashStatus("Wait: " + powerTask.name + " is " + Power.powerWords(powerTask.action).doing)
      return
    }
    root.powerConfirm = { key: selectedKey, action: action, name: node.name, view: "node",
                          ask: Power.nodeQuestion(action, node, guests), since: Date.now() }
  }

  function confirmPower() {
    var pending = powerConfirm
    if (!pending || Date.now() - pending.since < powerConfirmDelayMs) return
    root.powerConfirm = null
    if (pending.view === "node") {
      if (selectedNode && selectedKey === pending.key && nodeActions().indexOf(pending.action) >= 0)
        startPower(nodeTarget(selectedNode), pending.action,
          Power.nodePowerUrl(host, selectedNode.name, pending.action), Power.nodePowerBody(pending.action))
      return
    }
    var guest = guestByKey(pending.key)
    // Checked again: the guest may have changed state while the question sat.
    if (guest && powerActionsFor(guest, pending.view).indexOf(pending.action) >= 0)
      runPower(guest, pending.action)
  }

  function cancelPower() {
    root.powerConfirm = null
  }

  function runPower(guest, action) {
    startPower(guestTarget(guest), action,
      Power.powerUrl(host, guest.node, guest.type, guest.vmid, action), "")
  }

  function startPower(target, action, url, body) {
    if (url === "" || askReq.running || powerReq.running || powerTask) return
    var task = { key: target.key, action: action, name: target.name, node: target.node,
                 isNode: target.isNode, uptime: target.uptime, upid: "", startedMs: Date.now() }
    root.powerTask = task
    // The list may have guessed, and a grant may have gone since: nothing is
    // sent until Proxmox has said yes for this guest or node.
    var asked = askPermission(askReq, target, function(allowed, reason) {
      if (root.powerTask !== task) return
      if (allowed) root.sendPower(url, body, task)
      else root.finishPower(false, reason)
    })
    if (!asked) root.powerTask = null
  }

  function sendPower(url, body, task) {
    var session = powerSession
    var sent = powerReq.send(url, function(exitCode, text, errorText) {
      if (session !== root.powerSession) return
      if (exitCode !== 0) { root.finishPower(false, root.curlFailure(exitCode, errorText)); return }
      var response = Transport.parseResponse(text)
      if (!response.ok) {
        // Refused: what the token may do has changed, or was misread. Ask
        // again rather than keep offering it.
        if (response.status === 403) { root.powerPermsAt = 0; root.fetchPermissions() }
        root.finishPower(false, response.error)
        return
      }
      // A node goes down on its own, two seconds later, with no task to follow.
      if (task.isNode) {
        root.nodeSent = { key: task.key, action: task.action, uptime: task.uptime, at: Date.now() }
        root.finishPower(true, "")
        return
      }
      var upid = response.data === undefined || response.data === null ? "" : String(response.data)
      if (upid === "") { root.finishPower(true, ""); return }
      if (!Power.validUpid(upid, task.node)) {
        root.finishPower(false, "Proxmox answered with a task id that is not one, so it is not followed")
        return
      }
      root.powerTask = { key: task.key, action: task.action, name: task.name,
                         node: task.node, upid: upid, startedMs: task.startedMs }
      taskTimer.start()
    }, "POST", body)
    if (!sent) root.powerTask = null
  }

  // The action's task, polled until Proxmox says it has stopped. A shutdown
  // can take as long as the guest does to close its programs, so the cap is
  // generous; past it the panel stops watching, not Proxmox.
  function pollTask() {
    var task = powerTask
    if (!task || task.upid === "") { taskTimer.stop(); return }
    if (Date.now() - task.startedMs > 600000) {
      root.finishPower(false, "still running after 10 minutes — see Proxmox")
      return
    }
    if (taskReq.running) return
    var session = powerSession
    taskReq.send(Power.taskStatusUrl(host, task.node, task.upid), function(exitCode, text) {
      if (session !== root.powerSession || root.powerTask !== task) return
      if (exitCode !== 0) return
      var response = Transport.parseResponse(text)
      if (!response.ok || !response.data || String(response.data.status) !== "stopped") return
      var exit = String(response.data.exitstatus || "")
      root.finishPower(exit === "OK" || exit.indexOf("WARNINGS") === 0, exit)
    })
  }

  Timer {
    id: taskTimer
    interval: 1500
    repeat: true
    onTriggered: root.pollTask()
  }

  function finishPower(ok, message) {
    var task = powerTask
    taskTimer.stop()
    root.powerTask = null
    if (task) {
      flashStatus(!ok ? task.name + ": " + (message || "failed")
        : task.isNode ? task.name + " is " + Power.powerWords(task.action).doing
        : task.name + " " + Power.powerWords(task.action).done)
    }
    root.refresh()
    if (root.selectedKey !== "") root.refreshSelectedStatus()
  }

  function clearClusterData() {
    root.guests = []
    root.nodes = []
    root.configs = ({})
    root.agentAddresses = ({})
    root._configQueue = []
    root.alarmMemo = ({})
    root.guestsLeftOut = 0
    root.nodesLeftOut = 0
    root.forgetPowerState()
  }

  function refresh() {
    if (!credentialsLoaded || token === "" || host === "" || hostError !== "") return
    if (clusterReq.running) return

    root.refreshing = true
    var done = handle("cluster", function(data) {
      var split = Cluster.splitResources(data, { showTemplates: root.showTemplates })
      root.nodes = split.nodes
      root.guestsLeftOut = split.guestsLeftOut
      root.nodesLeftOut = split.nodesLeftOut
      root.guests = split.guests
      // Recompute who is alarming against fresh figures, honouring the clear
      // band for guests flagged last round. Done here rather than during row
      // shaping, so the memo never reads and writes inside one binding pass.
      root.alarmMemo = Health.updateAlarmMemo(root.modelState())
      root.refreshing = false
      root.lastRefreshMs = Date.now()
      root.queueConfigs()
      if (Date.now() - root.powerPermsAt > 300000) root.fetchPermissions()
      if (Date.now() - root.wakeCheckedAt > 600000) root.learnWake()
      // The open guest's or node's numbers come from its own endpoint, and
      // the cluster poll is the clock everything else runs on, so it drives
      // that too.
      if (root.selectedKey !== "") root.refreshSelectedStatus()
    }, function() { root.refreshing = false })
    clusterReq.send(Cluster.clusterResourcesUrl(host), function(exitCode, text, errorText) {
      root.noteAnswer(exitCode)
      done(exitCode, text, errorText)
    })
  }

  // ------------------------------------------------------------- wake

  // Any answer, a refusal included, means the host is on. Only these three say
  // nobody is there: the name did not resolve, no connection, no reply.
  function noteAnswer(exitCode) {
    if (exitCode === 6 || exitCode === 7 || exitCode === 28) { root.missedPolls = root.missedPolls + 1; return }
    if (root.wakeStartedAt > 0 && root.wakeEntry) flashStatus(root.wakeEntry.name + " is on")
    root.missedPolls = 0
    root.stopWaking("")
  }

  // Reads the node's Wake on LAN field while the host is there to ask, and
  // keeps what it says: the address, or that the field was emptied. An error
  // changes nothing. Both calls need only the auditor's rights.
  function learnWake() {
    if (wakeInfoReq.running || token === "" || host === "") return
    var session = powerSession
    root.wakeCheckedAt = Date.now()
    wakeInfoReq.send(Wake.clusterStatusUrl(host), function(exitCode, text) {
      if (session !== root.powerSession || exitCode !== 0) return
      var name = Wake.answeringNode(Transport.parseResponse(text).data)
      var url = Wake.nodeWakeUrl(root.host, name)
      if (url === "") return
      Qt.callLater(function() {
        if (session !== root.powerSession) return
        wakeInfoReq.send(url, function(code, answer) {
          var response = Transport.parseResponse(answer)
          if (session !== root.powerSession || code !== 0 || !response.ok) return
          root.keepWake(name, Wake.wakeAddress(response.data))
        })
      })
    })
  }

  function keepWake(name, mac) {
    var known = root.wakeEntry
    if (wakeStoreReq.running || (mac === "" ? !known : known && known.mac === mac && known.name === name)) return
    wakeStoreReq.command = mac === "" ? [helperPath("omaprox-wake"), "--forget", "--", Address.hostName(host)]
      : [helperPath("omaprox-wake"), "--remember", "--", Address.hostName(host), mac, name]
    wakeStoreReq.running = true
  }

  Process { id: wakeStoreReq }

  // Turns the host on. Nothing answers the signal, so it is repeated until the
  // host does, or for five minutes: one sent while the machine is still
  // powering off is lost.
  function wakeHost() {
    if (!wake || wakeStartedAt > 0) return
    root.wakeProblem = ""
    root.wakeStartedAt = Date.now()
    wakeTimer.restart()
  }

  function stopWaking(problem) {
    wakeTimer.stop()
    root.wakeStartedAt = 0
    root.wakeProblem = problem
  }

  Timer {
    id: wakeTimer
    interval: 10000
    repeat: true
    triggeredOnStart: true
    onTriggered: {
      if (!root.wakeEntry) { root.stopWaking(""); return }
      if (Date.now() - root.wakeStartedAt > 300000) {
        root.stopWaking(root.wakeEntry.name + " did not wake up. Check that Wake-on-LAN is on in its BIOS")
        return
      }
      if (wakeSendReq.running) return
      wakeSendReq.command = [root.helperPath("omaprox-wake"), "--", Address.hostName(root.host), root.wakeEntry.mac]
      wakeSendReq.running = true
    }
  }

  Process {
    id: wakeSendReq
    onExited: function(exitCode) {
      if (exitCode === 0 || root.wakeStartedAt === 0 || !root.wakeEntry) return
      root.stopWaking(exitCode === 4
        ? "This computer is not on " + root.wakeEntry.name + "'s network, so it cannot turn it on"
        : exitCode === 3 ? "Cannot find " + Address.hostName(root.host) + " on this network"
        : "Could not send the wake-up signal")
    }
  }

  // ------------------------------------------------------- per-guest config

  // A guest's config carries its OS, its autostart flag and (for containers)
  // its address. None of it changes minute to minute, so it is fetched once per
  // guest and cached for the session. The queue drains one at a time so a
  // forty-guest cluster does not open forty sockets on the first poll.
  function queueConfigs() {
    var pending = []
    for (var i = 0; i < guests.length; i++) {
      var key = Cluster.guestKey(guests[i])
      if (configs[key] !== undefined) continue
      pending.push(guests[i])
    }
    root._configQueue = pending
    root.drainConfigQueue()
  }

  function drainConfigQueue() {
    if (configReq.running) return
    if (!root._configQueue || root._configQueue.length === 0) return
    var queue = root._configQueue.slice()
    var guest = queue.shift()
    root._configQueue = queue
    var key = Cluster.guestKey(guest)

    configReq.send(GuestConfig.guestConfigUrl(host, guest.node, guest.type, guest.vmid),
      function(exitCode, text) {
        var parsed = null
        if (exitCode === 0) {
          var response = Transport.parseResponse(text)
          if (response.ok) parsed = GuestConfig.readConfig(guest.type, response.data)
        }
        // Cache the miss too. A guest whose config cannot be read — no
        // permission, since deleted — would otherwise be re-requested on every
        // poll forever.
        var next = {}
        for (var existing in root.configs) next[existing] = root.configs[existing]
        next[key] = parsed || GuestConfig.readConfig(guest.type, {})
        root.configs = next

        if (parsed && parsed.agent && root.useAgentAddresses && !parsed.address)
          root.fetchAgentAddress(guest)

        Qt.callLater(function() { root.drainConfigQueue() })
      })
  }

  // The one call that needs VM.Monitor rather than VM.Audit, so it only runs
  // when the setting is on. A failure is silent: the console falls back to the
  // guest's name, which is what it would have used anyway.
  function fetchAgentAddress(guest) {
    if (agentReq.running) return
    var key = Cluster.guestKey(guest)
    agentReq.send(GuestConfig.agentInterfacesUrl(host, guest.node, guest.vmid), function(exitCode, text) {
      if (exitCode !== 0) return
      var response = Transport.parseResponse(text)
      if (!response.ok) return
      var address = GuestConfig.readAgentAddress(response.data)
      if (address === "") return
      var next = {}
      for (var existing in root.agentAddresses) next[existing] = root.agentAddresses[existing]
      next[key] = address
      root.agentAddresses = next
    })
  }

  // ------------------------------------------------------- per-guest status

  function selectGuest(key) {
    if (root.selectedKey === key) return
    // A question asked about one view does not carry into another.
    root.powerConfirm = null
    root.selectedKey = String(key || "")
    // Drop the old guest's numbers immediately. Showing the previous guest's
    // memory under the new guest's name for one poll is worse than showing the
    // cluster-wide figures the detail view falls back to.
    root.guestStatus = { key: "", data: null }
    root.nodeStatus = { key: "", data: null }
    if (root.selectedKey !== "") root.refreshSelectedStatus()
  }

  // Whichever of the two is open. Only one can be selected at a time, so they
  // share the single request slot.
  function refreshSelectedStatus() {
    if (!viewing) return
    if (selectedNode) refreshNodeStatus()
    else refreshGuestStatus()
    refreshSelectedPermission()
  }

  function refreshNodeStatus() {
    var node = selectedNode
    if (!node) return
    if (statusReq.running) return
    if (token === "" || host === "") return

    var key = root.selectedKey
    root.statusRefreshing = true
    statusReq.send(NodePage.nodeStatusUrl(host, node.name),
      function(exitCode, text, errorText) {
        root.statusRefreshing = false
        if (exitCode !== 0) {
          root.lastError = "node status: " + root.curlFailure(exitCode, errorText)
          return
        }
        var response = Transport.parseResponse(text)
        if (!response.ok) {
          // Not fatal: the node view still has everything the cluster call
          // gave it, and simply shows fewer rows.
          root.lastError = "node status: " + response.error
          return
        }
        if (key !== root.selectedKey) return
        root.lastError = ""
        root.nodeStatus = { key: key, data: response.data }
      })
  }

  function refreshGuestStatus() {
    var guest = selectedGuest
    if (!guest) return
    if (statusReq.running) return
    if (token === "" || host === "") return

    var key = Cluster.guestKey(guest)
    root.statusRefreshing = true
    statusReq.send(GuestConfig.guestStatusUrl(host, guest.node, guest.type, guest.vmid),
      function(exitCode, text, errorText) {
        root.statusRefreshing = false
        if (exitCode !== 0) {
          root.lastError = "status: " + root.curlFailure(exitCode, errorText)
          return
        }
        var response = Transport.parseResponse(text)
        if (!response.ok) {
          root.lastError = "status: " + response.error
          return
        }
        // The panel may have moved on while this was in flight; attributing
        // one guest's figures to another is the one wrong thing a read-only
        // dashboard can still do.
        if (key !== root.selectedKey) return
        root.lastError = ""
        root.guestStatus = { key: key, data: response.data }
      })
  }

  // ------------------------------------------------------------- console

  // Consoles act on this machine: they open a window, and Proxmox is not asked
  // to do anything. The power actions below are the only requests that change
  // a guest, and only a token allowed to (VM.PowerMgmt) is ever offered them.
  function nodeByName(name) {
    for (var i = 0; i < nodes.length; i++)
      if (nodes[i].name === name) return nodes[i]
    return null
  }

  // A shell on the node itself. Same helper as a guest console, so the
  // one-time SSH key offer covers this too.
  // Both console openers return whether something was launched, so the panel
  // closes only then. A refusal (not running, no FreeRDP, a cluster value that
  // is not a plain name) is said in the status line, which closing the panel
  // would hide, leaving a key that seemed to do nothing.
  function openNodeConsole(node) {
    if (!node) return false
    // On a cluster the node has to be addressed by its own name; on a single
    // node the API host is the same machine and is known to resolve, which a
    // name like `pve` frequently does not.
    var target = nodes.length > 1 ? node.name : Address.hostAuthority(host)
    var problem = Console.consoleValueError({ node: node.name, host: Address.hostAuthority(host) })
    if (problem !== "") { flashStatus(problem); return false }
    runInTerminal('"$@"', [helperPath("omaprox-ssh"), nodeSshUser, target],
      node.name + "  ·  node")
    flashStatus("Console: " + node.name)
    return true
  }

  function openConsole(guest) {
    if (!guest) return false
    if (guest.status !== "running") {
      flashStatus(guest.name + " is not running")
      return false
    }

    var key = Cluster.guestKey(guest)
    var config = configs[key] || null
    var resolved = Console.resolveAddress(guest, config, agentAddresses[key] || "",
      addressOverrides, resolvedAddresses)
    var address = resolved.address
    var values = {
      vmid: guest.vmid, name: guest.name, node: guest.node, address: address,
      // The bare address the API is reached on, for setups whose node names do
      // not resolve. Correct for a single node; on a cluster it is whichever
      // node you pointed the plugin at, which is why the default still uses
      // {node}.
      host: Address.hostAuthority(host),
      nodeUser: nodeSshUser, guestUser: guestSshUser, rdpUser: rdpUser
    }

    // The window title names the guest, so a screen full of consoles is
    // tellable apart at a glance and in the window switcher.
    var title = guest.name + "  ·  " + (guest.type === "lxc" ? "LXC " : "VM ") + guest.vmid

    // Every value the cluster supplied is checked before anything launches,
    // template or not: the terminal is started through uwsm-app, which hands
    // its arguments to systemd, and systemd substitutes ${VAR} and $$ in them
    // whatever their shell quoting. A plain name, id or address has neither.
    var problem = Console.consoleValueError(values)
    if (problem !== "") { flashStatus(problem); return false }

    if (guest.type === "lxc") {
      var lxcTemplate = String(setting("lxcConsoleCommand", "") || "").trim()
      var lxcCommand
      if (lxcTemplate !== "") {
        lxcCommand = { script: Console.renderCommand(lxcTemplate, values).script, args: [] }
      } else {
        // `pct enter` has to run on the node the container is on, so a cluster
        // must address the node by name and needs those names to resolve. A
        // single-node setup has no such constraint and the API host is known to
        // be reachable — which matters because a node name like `pve` usually
        // resolves to nothing at all.
        var lxcHost = nodes.length > 1 ? guest.node : Address.hostAuthority(host)
        // --vmid/--guess carry the container's own identity even though the
        // connection targets its node: the helper needs them to ask for, and
        // file, a web page against the container rather than against the node
        // every container on it shares.
        lxcCommand = { script: '"$@"', args: [
          helperPath("omaprox-ssh"), "--vmid", String(guest.vmid), "--guess", guest.name,
          "--", nodeSshUser, lxcHost, "pct", "enter", String(guest.vmid)
        ] }
      }
      runInTerminal(lxcCommand.script, lxcCommand.args, title)
      flashStatus("Console: " + guest.name)
      return true
    }

    if (config && config.windows) {
      if (!rdpAvailable) {
        flashStatus("xfreerdp3 is not installed — install freerdp to open Windows guests")
        return false
      }
      var rdpTemplate = String(setting("rdpCommand", "") || "").trim()
      if (rdpTemplate === "") {
        // Straight to the helper with no terminal wrapped around it. When it
        // already has the address and credentials nothing appears but the
        // desktop; when it does not have either, it opens its own terminal to
        // ask — address first, then credentials if those are also unknown —
        // and closes it again once the session starts. Wrapping it here would
        // put a terminal on screen every time, including the times it has
        // nothing to say.
        //
        // An unconfirmed address is handed over as an empty string rather than
        // the guessed guest name: that guess is exactly what used to be tried
        // silently and fail, and passing it through would give the helper no
        // way to tell a real address from a hopeful one.
        // "--" closes the option list. Without it an address the cluster
        // supplied that merely looks like a flag is parsed as one, and the
        // helper takes its vmid from the argument after it.
        Quickshell.execDetached([
          helperPath("omaprox-rdp"), "--vmid", String(guest.vmid), "--",
          resolved.known ? address : "", guest.name
        ].concat(rdpUser !== "" ? ["/u:" + rdpUser] : []))
        flashStatus(resolved.known ? "RDP: " + address : "RDP: " + guest.name + " — resolving address")
        return true
      }

      // A hand-written rdpCommand runs in a terminal, because whatever it does
      // about credentials it will need somewhere to ask — that was the bug that
      // made a detached xfreerdp look like a button that did nothing.
      runInTerminal(Console.renderCommand(rdpTemplate, values).script, [], title)
      flashStatus("RDP: " + address)
      return true
    }

    var vmTemplate = String(setting("vmConsoleCommand", "") || "").trim()
    var vmCommand = vmTemplate !== ""
      ? { script: Console.renderCommand(vmTemplate, values).script, args: [] }
      // This one runs in a terminal already (unlike the RDP path above), so
      // there is no no-tty relaunch to arrange — an unresolved address is
      // simply asked for inline, the same terminal the console itself opens
      // in.
      : { script: '"$@"', args: [
          helperPath("omaprox-ssh"), "--vmid", String(guest.vmid), "--guess", guest.name,
          "--", guestSshUser, resolved.known ? address : ""
        ] }
    runInTerminal(vmCommand.script, vmCommand.args, title)
    flashStatus("Console: " + guest.name)
    return true
  }

  // "Restore the prompts": drop whatever a console helper resolved or saved
  // for this guest, so the next connection asks from scratch instead of
  // reusing an address or password that turned out to be wrong. Only QEMU
  // guests have anything to forget — a container's console always targets
  // its node, never the guest itself, so there is no per-guest address or
  // credential riding on it.
  function forgetCredentials(guest) {
    if (!guest) return
    if (forgetReq.running) return
    var key = Cluster.guestKey(guest)
    var config = configs[key] || null
    var resolved = Console.resolveAddress(guest, config, agentAddresses[key] || "",
      addressOverrides, resolvedAddresses)
    // The address is handed over only for a VM, and only when something
    // actually resolved one. It is the key the keyring entry is filed under: a
    // container has no saved password to clear, and an unresolved address is
    // the guest's own *name*, so passing it would aim `secret-tool clear` at
    // whatever else on the network answers to that name.
    forgetReq.command = guest.type === "qemu" && resolved.known
      ? [helperPath("omaprox-forget"), String(guest.vmid), resolved.address]
      : [helperPath("omaprox-forget"), String(guest.vmid)]
    forgetReq.running = true
  }

  // No status line on the way out. The guest view already shows the result in
  // the rows themselves — the address falls back to the guest's name, the web
  // page falls back to the Proxmox one — and a banner announcing what is
  // visible two lines below it is a second copy of the same news. The stores
  // are watched, so those rows update on their own.
  Process { id: forgetReq }

  // Scripts ship next to the QML, so the plugin stays a self-contained checkout
  // with nothing installed onto PATH.
  function helperPath(name) {
    return Qt.resolvedUrl("bin/" + name).toString().replace(/^file:\/\//, "")
  }

  // A visible floating terminal rather than a background process: you get the
  // real output, the host-key and password prompts, and somewhere to hit
  // Ctrl-C.
  //
  // Deliberately not omarchy-launch-floating-terminal-with-presentation. That
  // wrapper paints the Omarchy logo over the top of the window and a "press any
  // key" banner at the end, which is branding on a window whose whole job is to
  // tell you about one guest. The app-id is kept because that is what Omarchy's
  // window rules float on; the title carries the guest's name instead, so a
  // stack of consoles is tellable apart.
  //
  // The window is held open only when the command fails. On success it closes
  // with the session, and on failure the error stays on screen instead of
  // flashing past.
  //
  // `script` is either the constant '"$@"', which runs `args` as an argv
  // without parsing any of it, or a rendered template (Console.renderCommand),
  // whose values are quoted for where they sit and checked to be plain names
  // first. "omaprox" is $0.
  function runInTerminal(script, args, title) {
    var held = String(script)
      + '; __rc=$?; if [ $__rc -ne 0 ]; then printf "\\n[exited %s] press enter to close" "$__rc"; read -r _; fi'
    Quickshell.execDetached([
      "setsid", "uwsm-app", "--", "xdg-terminal-exec",
      "--app-id=org.omarchy.terminal",
      "--title=" + String(title || "proxmox"),
      "-e", "bash", "-c", held, "omaprox"
    ].concat(args || []))
  }

  // Checked once at startup so a missing freerdp is reported when the button
  // is pressed rather than by nothing happening at all.
  Process {
    id: rdpProbe
    command: ["bash", "-lc", "command -v xfreerdp3 >/dev/null 2>&1 || command -v xfreerdp >/dev/null 2>&1"]
    running: true
    onExited: function(exitCode) { root.rdpAvailable = exitCode === 0 }
  }

  // Where a guest's web button goes: the page answered at the console prompt
  // if it has one, and its page in the Proxmox UI otherwise.
  function guestWebUrl(guest) {
    if (!guest) return ""
    return Web.guestWebUrl(host, guest, webPages[String(guest.vmid)] || "")
  }

  function hasCustomWebPage(guest) {
    if (!guest) return false
    return Web.normalizeWebUrl(webPages[String(guest.vmid)] || "") !== ""
  }

  function openWebUi(guest) {
    if (!guest) return
    var url = guestWebUrl(guest)
    if (url === "") return
    openUrl(url)
  }

  function openNodeWebUi(node) {
    if (!node || host === "") return
    openUrl(Web.webUiNodeUrl(host, node))
  }

  function openUrl(url) {
    if (!url) return
    Quickshell.execDetached(["omarchy-launch-browser", String(url)])
  }

  function copyToClipboard(value, label) {
    var text = String(value || "")
    if (text === "") return
    clipboard.payload = text
    clipboard.stdinEnabled = true
    clipboard.running = true
    flashStatus("Copied " + (label || "value"))
  }

  Process {
    id: clipboard
    property string payload: ""
    command: ["wl-copy"]
    stdinEnabled: true
    onStarted: {
      write(payload)
      payload = ""
      stdinEnabled = false
    }
  }

  function flashStatus(text) {
    root.actionStatus = String(text || "")
    statusTimer.restart()
  }

  Timer {
    id: statusTimer
    interval: 2600
    onTriggered: root.actionStatus = ""
  }

  // ------------------------------------------------------------- scheduling

  Timer {
    id: pollTimer
    interval: root.refreshIntervalSec * 1000
    repeat: true
    running: root.awake
    triggeredOnStart: true
    onTriggered: root.refresh()
  }

  // A hung curl would otherwise wedge its slot forever, since every poll is
  // skipped while its own request is still running. curl's --max-time is the
  // first line of defence; this is the backstop for a process that never
  // reports at all.
  Timer {
    id: watchdog
    interval: 30000
    repeat: true
    running: root.refreshing || root.statusRefreshing
    onTriggered: {
      var slots = [clusterReq, statusReq, configReq, agentReq, permReq, exactReq, askReq, powerReq, taskReq, wakeInfoReq]
      for (var i = 0; i < slots.length; i++) if (slots[i].running) slots[i].running = false
      root.refreshing = false
      root.statusRefreshing = false
      root.lastError = "request timed out"
    }
  }
}
