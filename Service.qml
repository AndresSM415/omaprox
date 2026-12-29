pragma Singleton
import QtQuick
import Quickshell
import "core"
import "console"
import "history"
import "notify"
import "power"
import "wake"
import "setup"
import "core/address.mjs" as Address
import "core/transport.mjs" as Transport
import "core/format.mjs" as Format
import "core/files.mjs" as Files
import "cluster/cluster.mjs" as Cluster
import "cluster/health.mjs" as Health
import "cluster/node.mjs" as NodePage
import "guest/config.mjs" as GuestConfig
import "console/console.mjs" as Console
import "settings/settings.mjs" as Settings

// Everything stateful for Omaprox: credentials, the poll and the per-guest
// detail fetches here, and power, wake and consoles in their own folders, as
// `power`, `wake` and `consoles`. The panel reads properties off this and never
// talks to the network itself.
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
    if (explicit !== "") return Files.expandHome(explicit, Quickshell.env("HOME"))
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
  property var storages: []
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

  // --- features ------------------------------------------------------------
  // Each in its own folder. What more than one of them needs is in this file.
  readonly property PowerActions power: PowerActions { service: root }
  readonly property HostWake wake: HostWake { service: root }
  readonly property Consoles consoles: Consoles { service: root }
  readonly property LocalFiles files: LocalFiles { service: root }
  readonly property Setup setup: Setup { service: root }
  readonly property Notices notices: Notices { service: root }
  readonly property History history: History { service: root }

  // --- reach ---------------------------------------------------------------
  // Polls in a row that found nobody at the host's address. One can be a blip;
  // two is a host that is off, or a network that is not there.
  property int missedPolls: 0
  readonly property bool hostDown: missedPolls >= 2
  // What it takes to turn hosts on, by host, as bin/omaprox-wake keeps it.
  property var wakeStore: ({})

  // Another host is another cluster. What the old one said goes at once, its
  // guests' addresses included: kept, it would be shown, and opened, as the new
  // one's until that answers.
  onHostChanged: {
    root.clearClusterData()
    root.selectGuest("")
    root.lastError = ""
    // The verdict was on the old host's certificate.
    root.tlsUntrusted = false
    root.caUnusable = false
    root.missedPolls = 0
    root.wake.checkedAt = 0
    root.wake.stop("")
    Qt.callLater(root.refresh)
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
      addressOverrides, resolvedAddresses, serverKey).address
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
  // 0 turns the warning off.
  readonly property real storageWarn: intSetting("storageWarnPercent", 85, 0, 100) / 100
  readonly property bool notifications: boolSetting("notifications", true)
  readonly property bool showRunningCount: boolSetting("showRunningCount", true)
  readonly property bool showTemplates: boolSetting("showTemplates", false)
  readonly property bool runningFirst: boolSetting("runningFirst", false)
  readonly property bool hideStopped: boolSetting("hideStopped", false)
  // Which graphs a page has, and how far back they go at first.
  readonly property string graphs: Settings.current(Settings.byKey("graphs"), settings)
  readonly property string graphRange: Settings.current(Settings.byKey("graphRange"), settings)
  readonly property bool smoothMeters: boolSetting("smoothMeters", true)
  readonly property bool useAgentAddresses: boolSetting("agentAddresses", false)
  // What the agents said goes when they are not to be asked any more.
  onUseAgentAddressesChanged: { root.agentAddresses = ({}); root._agentAskedAt = ({}) }
  // The certificate is always verified (see Transport.curlConfig). A stock Proxmox
  // signs it with the cluster's own CA, so the usual fix is to copy that CA
  // next to the token file once; it is picked up from there without a setting.
  // An explicit caCert overrides that, and with neither, curl uses the
  // system's trusted CAs.
  readonly property string caCertSetting:
    Files.expandHome(String(setting("caCert", "") || "").trim(), Quickshell.env("HOME"))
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
  // Which server's guests those answers are about.
  readonly property string serverKey: Address.serverKey(host)

  // The page a guest's web button opens, when it has one of its own. Answered
  // at the same console prompt as the address, filed under the same key, and
  // kept in a second file of the same `key = value` shape — see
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
      guests: guests, nodes: nodes, storages: storages, configs: configs,
      selectedKey: selectedKey,
      selectedGuest: selectedGuest,
      selectedNode: selectedNode,
      guestStatus: guestStatus,
      nodeStatus: nodeStatus,
      consoleAddress: selectedAddress,
      // Whether the address on screen is one someone typed at the prompt or
      // one the cluster reported. The difference is the first thing worth
      // knowing when the console will not connect.
      addressPinned: selectedGuest
        ? !!resolvedAddresses[Console.storeKey(serverKey, selectedGuest)] : false,
      thresholds: { memWarn: memWarn, memClear: memClear, storageWarn: storageWarn },
      alarmMemo: alarmMemo,
      showTemplates: showTemplates,
      runningFirst: runningFirst,
      hideStopped: hideStopped,
      graphs: graphs !== "Off",
      filter: "",
      guestsLeftOut: guestsLeftOut,
      nodesLeftOut: nodesLeftOut,
      emptyMessage: configured ? "No guests on this cluster" : "",
      powerGuests: root.power.guests,
      powerTask: root.power.task,
      powerNode: root.power.nodeAllowed,
      wake: root.wake.offer,
      nodeGoing: root.power.nodeGoing
    }
  }

  // ------------------------------------------------------------- fetching

  Request { id: clusterReq; service: root; maxBytes: Transport.MAX_LIST_BYTES }
  Request { id: statusReq; service: root }
  Request { id: configReq; service: root }
  Request { id: agentReq; service: root }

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

  // Whether an answer still counts: asked by the host and token in use now.
  // power.session moves on with either, for every request and not only power.
  function current(session) { return session === root.power.session }

  function curlFailure(exitCode, errorText) {
    if (exitCode === 2 && root.caCert !== "") return "cannot use the CA file " + root.caCert
    switch (exitCode) {
    case 6: return "cannot resolve " + Address.normalizeHost(root.host)
    case 7: return "cannot connect to " + Address.normalizeHost(root.host)
    case 28: return "timed out talking to " + Address.normalizeHost(root.host)
    case 35: return "TLS handshake failed with " + Address.normalizeHost(root.host)
    // curl's own limit, and the one behind it (see Transport.curlGet).
    case 23:
    case 63: return "the answer is larger than it should be, so it is not read"
    case 60: return "certificate not trusted"
    case 77: return "cannot use the CA file " + root.caCert
    }
    return errorText !== "" ? Format.cleanText(errorText) : "curl exited " + exitCode
  }

  // ------------------------------------------------------------- cluster

  // Only the detail view knows a VM is paused: its own status call carries
  // qmpstatus, while the cluster-wide record calls a paused VM running.
  function guestPaused(guest) {
    if (!guest || guestStatus.key !== Cluster.guestKey(guest) || !guestStatus.data) return false
    var qmp = Format.textOf(guestStatus.data.qmpstatus)
    return qmp === "paused" || qmp === "suspended"
  }

  function guestByKey(key) {
    for (var i = 0; i < guests.length; i++)
      if (Cluster.guestKey(guests[i]) === key) return guests[i]
    return null
  }

  // Everything the last successful poll produced. For a token that is rejected
  // outright (see `handle()`), the one failure that means the data is not merely
  // old but no longer known to belong to this host at all, and for a new host.
  function clearClusterData() {
    root.guests = []
    root.nodes = []
    root.storages = []
    root.configs = ({})
    root.agentAddresses = ({})
    root._agentAskedAt = ({})
    root._configQueue = []
    root.alarmMemo = ({})
    root.guestsLeftOut = 0
    root.nodesLeftOut = 0
    root.power.forget()
    root.notices.forget()
    root.history.forget()
  }

  function refresh() {
    if (!credentialsLoaded || token === "" || host === "" || hostError !== "") return
    if (clusterReq.running) return

    root.refreshing = true
    var session = root.power.session
    var done = handle("cluster", function(data) {
      var split = Cluster.splitResources(data, { showTemplates: root.showTemplates })
      root.nodes = split.nodes
      root.storages = split.storages
      root.guestsLeftOut = split.guestsLeftOut
      root.nodesLeftOut = split.nodesLeftOut
      // What was kept about a guest goes with it, so a new one under its vmid
      // starts clean and the caches never outgrow the cluster. An address the
      // agent gave goes when the guest stops: it may come back with another.
      var up = split.guests.filter(function(g) { return g.status === Cluster.RUNNING })
      root.configs = Cluster.forgetGone(root.configs, split.guests)
      root.agentAddresses = Cluster.forgetGone(root.agentAddresses, up)
      root._agentAskedAt = Cluster.forgetGone(root._agentAskedAt, up)
      root.power.exact = Cluster.forgetGone(root.power.exact, split.guests)
      root.guests = split.guests
      // Recompute who is alarming against fresh figures, honouring the clear
      // band for guests flagged last round. Done here rather than during row
      // shaping, so the memo never reads and writes inside one binding pass.
      root.alarmMemo = Health.updateAlarmMemo(root.modelState())
      root.notices.answered()
      root.refreshing = false
      root.lastRefreshMs = Date.now()
      root.queueConfigs()
      if (Date.now() - root.power.permsAt > 300000) root.power.fetchPermissions()
      if (Date.now() - root.wake.checkedAt > 600000) root.wake.learn()
      // The open guest's or node's numbers come from its own endpoint, and
      // the cluster poll is the clock everything else runs on, so it drives
      // that too.
      if (root.selectedKey !== "") root.refreshSelectedStatus()
    }, function() { root.refreshing = false })
    clusterReq.send(Cluster.clusterResourcesUrl(host), function(exitCode, text, errorText) {
      if (!current(session)) {
        root.refreshing = false
        Qt.callLater(root.refresh)
        return
      }
      root.noteAnswer(exitCode)
      done(exitCode, text, errorText)
    })
  }

  // Any answer, a refusal included, means the host is on. Only these three say
  // nobody is there: the name did not resolve, no connection, no reply.
  function noteAnswer(exitCode) {
    if (exitCode === 6 || exitCode === 7 || exitCode === 28) { root.missedPolls = root.missedPolls + 1; root.notices.missed(); return }
    if (root.wake.startedAt > 0 && root.wake.entry) flashStatus(root.wake.entry.name + " is on")
    root.missedPolls = 0
    root.wake.stop("")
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
    root.askNextAgent()
  }

  function drainConfigQueue() {
    if (configReq.running) return
    if (!root._configQueue || root._configQueue.length === 0) return
    var queue = root._configQueue.slice()
    var guest = queue.shift()
    root._configQueue = queue
    var key = Cluster.guestKey(guest)
    var session = root.power.session

    configReq.send(GuestConfig.guestConfigUrl(host, guest.node, guest.type, guest.vmid),
      function(exitCode, text) {
        if (!current(session)) return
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
        next[key].guestName = guest.name
        root.configs = next

        Qt.callLater(function() { root.drainConfigQueue(); root.askNextAgent() })
      })
  }

  // When each guest's agent was last asked, by guest key.
  property var _agentAskedAt: ({})

  // Asks the agents for addresses, one at a time: each running VM that has one
  // and no address yet, again after five minutes if it had no answer. It needs
  // more than VM.Audit on Proxmox 8, so it only runs when the setting is on. A
  // failure is silent: the console falls back to the guest's name, which is
  // what it would have used anyway.
  function askNextAgent() {
    if (!useAgentAddresses || agentReq.running) return
    for (var i = 0; i < guests.length; i++) {
      var guest = guests[i], key = Cluster.guestKey(guest), config = configs[key]
      if (guest.type !== "qemu" || guest.status !== Cluster.RUNNING || !config || !config.agent) continue
      if (agentAddresses[key] || Date.now() - (_agentAskedAt[key] || 0) < 300000) continue
      root._agentAskedAt[key] = Date.now()
      fetchAgentAddress(guest, key)
      return
    }
  }

  function fetchAgentAddress(guest, key) {
    var session = root.power.session
    agentReq.send(GuestConfig.agentInterfacesUrl(host, guest.node, guest.vmid), function(exitCode, text) {
      if (!current(session)) return
      var response = exitCode === 0 ? Transport.parseResponse(text) : null
      var address = response && response.ok ? GuestConfig.readAgentAddress(response.data) : ""
      if (address !== "") {
        var next = {}
        for (var existing in root.agentAddresses) next[existing] = root.agentAddresses[existing]
        next[key] = address
        root.agentAddresses = next
      }
      Qt.callLater(root.askNextAgent)
    })
  }

  // ------------------------------------------------------- per-guest status

  function selectGuest(key) {
    if (root.selectedKey === key) return
    // A question asked about one view does not carry into another.
    root.power.question = null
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
    root.power.refreshSelected()
    root.history.look()
  }

  function refreshNodeStatus() {
    var node = selectedNode
    if (!node) return
    if (statusReq.running) return
    if (token === "" || host === "") return

    var key = root.selectedKey
    var session = root.power.session
    root.statusRefreshing = true
    statusReq.send(NodePage.nodeStatusUrl(host, node.name),
      function(exitCode, text, errorText) {
        root.statusRefreshing = false
        if (!current(session)) return
        if (key !== root.selectedKey) { Qt.callLater(root.refreshSelectedStatus); return }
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
    var session = root.power.session
    root.statusRefreshing = true
    statusReq.send(GuestConfig.guestStatusUrl(host, guest.node, guest.type, guest.vmid),
      function(exitCode, text, errorText) {
        root.statusRefreshing = false
        if (!current(session)) return
        // Another page was opened meanwhile, and found this slot busy.
        if (key !== root.selectedKey) { Qt.callLater(root.refreshSelectedStatus); return }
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

  // ------------------------------------------------------------- shared

  // Consoles act on this machine: they open a window, and Proxmox is not asked
  // to do anything. The power actions below are the only requests that change
  // a guest, and only a token allowed to (VM.PowerMgmt) is ever offered them.
  function nodeByName(name) {
    for (var i = 0; i < nodes.length; i++)
      if (nodes[i].name === name) return nodes[i]
    return null
  }

  // Scripts ship next to the QML, so the plugin stays a self-contained checkout
  // with nothing installed onto PATH.
  function helperPath(name) {
    return Qt.resolvedUrl("bin/" + name).toString().replace(/^file:\/\//, "")
  }

  function flashStatus(text) {
    root.actionStatus = Format.cleanText(text || "")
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
      var slots = [clusterReq, statusReq, configReq, agentReq].concat(root.power.requests, root.wake.requests, root.history.requests)
      for (var i = 0; i < slots.length; i++) if (slots[i].running) slots[i].running = false
      root.refreshing = false
      root.statusRefreshing = false
      root.lastError = "request timed out"
    }
  }
}
