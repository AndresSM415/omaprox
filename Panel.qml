import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Api.js" as Api
import "Model.js" as Model
import "."

Panel {
  id: root
  moduleName: "io.github.andressm415.omaprox"
  ipcTarget: "io.github.andressm415.omaprox"
  manageIpc: false

  // --- theme ---------------------------------------------------------------
  readonly property color foreground: bar ? bar.foreground : Commons.Color.foreground
  readonly property color urgent: bar ? bar.urgent : Commons.Color.urgent
  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property color faint: Qt.darker(foreground, 2.2)
  readonly property color track: Util.alpha(foreground, 0.14)
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property color hoverFill: bar ? Style.hoverFillFor(bar.foreground, Commons.Color.accent) : "transparent"
  readonly property color selectedFill: bar ? Style.selectedFillFor(bar.foreground, Commons.Color.accent) : "transparent"
  readonly property color barIconColor: Pve.configured ? barForeground : Qt.darker(barForeground, 1.55)

  // Status is carried by brightness and fill, not by hue. Omarchy themes are
  // frequently monochrome — the default palette has foreground and accent set
  // to the same grey — so a green "running" dot would be invented colour that
  // belongs to no theme. `urgent` is the one semantic colour every theme
  // defines, so it is the only one used, and only for things that are wrong.
  // Every non-running row also prints its state as text, so the LED is a scan
  // aid rather than the only channel.
  function ledColor(led) {
    if (led === "crit") return urgent
    // A power action under way: the theme's accent, so it reads as activity
    // rather than as a fault.
    if (led === "busy") return Commons.Color.accent
    if (led === "run") return foreground
    return dim
  }

  // --- cursor --------------------------------------------------------------
  // One flat index over one ListView. The panel body is heterogeneous, but
  // every row is a row, so navigation does not need to know which section it
  // is in.
  property bool cursorActive: false
  property int cursorIndex: 0
  property string filter: ""
  property bool filtering: false
  // The most a filter holds. A Proxmox name is at most 63 characters, so
  // nothing longer could match one.
  readonly property int maxFilterLength: 64

  // Where the cursor was in the overview, restored on the way back out. Coming
  // back from a guest to find the cursor reset to the top is the small thing
  // that makes a drill-down feel like a maze.
  property int overviewCursor: 0
  // The row's own key as well as its number: a search numbers its rows
  // differently, and a poll can reorder them while you are inside.
  property string overviewKey: ""

  // Only the mouse really moving points at a row. The keys redraw the list
  // under a mouse that is sitting still, and whatever row lands beneath it is
  // reported as entered, which took the cursor away from the row just left.
  // Where the mouse is when the panel opens is only where moving starts from.
  property bool pointerActive: false
  property point pointerSpot: Qt.point(-1, -1)
  function pointerMoved(spot) {
    if (spot.x === pointerSpot.x && spot.y === pointerSpot.y) return
    var first = pointerSpot.x < 0
    pointerSpot = spot
    if (!first) pointerActive = true
  }

  // Pinned: the panel ignores outside clicks (and a final Escape) and stays
  // where it is until unpinned or explicitly closed from the bar icon.
  property bool pinned: false

  // Pinning on several monitors needs the panel to yield.
  //
  // The panel narrows its input region to the card while pinned, which hands
  // the rest of *its own* screen back to the windows underneath. The other
  // outputs are KeyboardPanel's: it blankets each with a full-screen surface
  // whose only job is to catch a click and dismiss, and while pinned that
  // swallows every click there. `yielding` (Omarchy 4.6) is what takes those
  // surfaces away. It is looked for rather than named, because naming a
  // property an older shell lacks stops the whole widget from loading; without
  // it the pin is not offered on a second monitor, since a pin that half works
  // reads as the desktop being broken.
  //
  // Yielding also gives up the keyboard, since it is meant for a panel waiting
  // on a password prompt. The KeyboardPanel below sets its own focus mode so a
  // pinned panel keeps the keys on any number of monitors.
  readonly property bool severalMonitors: Quickshell.screens.length > 1
  readonly property bool panelCanYield: panel.yielding !== undefined
  readonly property bool pinAvailable: !severalMonitors || panelCanYield

  Binding {
    target: panel
    property: "yielding"
    value: root.pinned && root.severalMonitors
    when: root.panelCanYield
  }

  // Last drawn level per meter key. Node rows render their meters through a
  // Repeater over `row.meters`, and that array is rebuilt on every poll, so
  // those delegates are destroyed and recreated rather than updated in place.
  // A fresh meter reads this map to start where its predecessor stopped
  // instead of snapping or sweeping; guest-view meters persist across polls
  // and simply glide, but record here all the same.
  property var meterValues: ({})

  readonly property bool inGuest: Pve.selectedKey !== "" && filter === ""
  readonly property bool inNode: Pve.selectedNode !== null && filter === ""

  // A detail view is a readout, so it has no cursor. Its rows are meters and
  // facts; the only two that do anything — the web page and the reset under
  // SESSION — are on `o` and `F`, and are clickable. Moving a highlight over
  // rows that cannot be activated just invites you to press Enter on a number.
  //
  // The list views keep theirs: there, the cursor picks which guest every
  // action applies to.
  readonly property bool cursorMeaningful: !inGuest && !inNode


  // On screen, the closing fade included. A closed panel keeps no rows and no
  // content: with a panel on every monitor, that is what the memory went to.
  readonly property bool showing: opened || panel.visible

  readonly property var rows: {
    if (!showing || !Pve.credentialsLoaded) return []
    if (!Pve.configured) return setupRows()
    // Nothing else can load until the certificate verifies, and a list left
    // over from before would look current when it is not.
    if (Pve.tlsUntrusted) return tlsRows()
    var state = Pve.modelState()
    state.filter = root.filter
    // Search reaches every guest from anywhere, including from inside one.
    if (root.filter !== "") state.selectedGuest = null
    return Model.buildRows(state)
  }

  // Keep one model object alive across polls. A JavaScript array assigned
  // directly to ListView is a wholesale model replacement every time live
  // data changes; reconciling by the rows' stable keys lets delegates update
  // in place instead.
  ListModel {
    id: rowModel
    dynamicRoles: true
  }

  function reconcileRows() {
    var desired = root.rows

    for (var target = 0; target < desired.length; target++) {
      var wanted = desired[target]
      var found = -1
      for (var existing = target; existing < rowModel.count; existing++) {
        if (rowModel.get(existing).rowKey === wanted.key) {
          found = existing
          break
        }
      }

      if (found < 0) {
        rowModel.insert(target, { rowKey: wanted.key, rowData: wanted })
      } else {
        if (found !== target) rowModel.move(found, target, 1)
        rowModel.setProperty(target, "rowData", wanted)
      }
    }

    if (rowModel.count > desired.length)
      rowModel.remove(desired.length, rowModel.count - desired.length)
  }

  readonly property var currentRow: rows.length > 0 && cursorIndex >= 0 && cursorIndex < rows.length
    ? rows[cursorIndex] : null

  // Rows that are actually results, as opposed to the "nothing matches" note
  // that occupies a row without being one. Counting raw rows made an empty
  // search report "1 matching" directly above the line saying it matched
  // nothing.
  readonly property int matchCount: {
    var n = 0
    for (var i = 0; i < rows.length; i++) if (rows[i].kind !== "note") n++
    return n
  }

  // Whether F means anything for whatever the cursor is on. Every guest is
  // asked for a web page at its first console, so every guest has something to
  // reset; a VM adds its address and its saved password to that.
  readonly property bool canReset: !!actionGuest

  // The guest the console and web-UI actions apply to: whichever one the
  // cursor is on in a list, or the open one in the detail view.
  readonly property var actionGuest: {
    if (currentRow && currentRow.kind === "guest" && currentRow.guest) return currentRow.guest
    if (inGuest) return Pve.selectedGuest
    return null
  }

  // What is missing, in the order you have to fix it. A panel that says
  // "not configured" and stops is a panel you have to go read a README for.
  function setupRows() {
    var steps = []
    var hasHost = Pve.host !== ""
    var hasToken = Pve.token !== ""

    steps.push({
      kind: "note", key: "setup-host", selectable: false,
      name: !hasHost ? "1.  Set \"host\" for this widget in shell.json, e.g. \"pve01.lan\""
        : Pve.hostError !== "" ? "✗  " + Pve.hostError
        : "✓  Host: " + Api.normalizeHost(Pve.host)
    })
    steps.push({
      kind: "note", key: "setup-token", selectable: false,
      name: hasToken ? "✓  Token loaded from " + Pve.credentialsPath
        : "2.  Put a token in " + Pve.credentialsPath
    })
    if (!hasToken)
      steps.push({ kind: "note", key: "setup-example", selectable: false,
        name: "user@pam!omarchy=00000000-0000-0000-0000-000000000000" })
    // Only when it is something other than the plain absence already stated by
    // step 2 — repeating "there is no file" under "put a file here" is noise.
    if (Pve.credentialError !== "" && hasToken)
      steps.push({ kind: "note", key: "setup-error", selectable: false, name: Pve.credentialError })
    if (Pve.credentialWarning !== "")
      steps.push({ kind: "note", key: "setup-perms-warning", name: Pve.credentialWarning,
        copy: "chmod 600 " + Pve.credentialsPath })
    steps.push({
      kind: "note", key: "setup-perms", selectable: false,
      name: "The token needs only VM.Audit, Sys.Audit and Datastore.Audit — the stock PVEAuditor role. A token that cannot stop a guest cannot stop one by accident."
    })
    // Selectable on purpose: Enter or a click opens the full guide, so the
    // panel can stay the short version of the instructions.
    steps.push({
      kind: "note", key: "setup-readme",
      name: "Full setup guide in the README — github.com/AndresSM415/omaprox",
      link: "https://github.com/AndresSM415/omaprox"
    })

    var rows = []
    for (var i = 0; i < steps.length; i++) {
      steps[i].section = "SETUP"
      steps[i].sectionTitle = i === 0 ? "SETUP" : ""
      steps[i].index = i
      rows.push(steps[i])
    }
    return rows
  }

  // The certificate did not verify. The usual cause is a stock Proxmox, whose
  // certificate is signed by the cluster's own CA, so the fix is one copy; the
  // command row copies itself on Enter or a click, because the hero line that
  // carries the error is uppercased and cut to one line.
  function tlsRows() {
    var steps = []
    var host = Api.hostAuthority(Pve.host)
    if (Pve.caSource === "setting") {
      steps.push({ kind: "note", key: "tls-custom", selectable: false,
        name: Pve.caUnusable
          ? "\"caCert\" points at " + Pve.caCert + ", which is missing or not a PEM certificate."
          : "Proxmox's certificate does not verify against " + Pve.caCert
            + ". Check that this is the CA that signed it, and that \"" + host
            + "\" is one of the names the certificate lists." })
    } else {
      steps.push({ kind: "note", key: "tls-why", selectable: false,
        name: Pve.caSource === "default"
          ? "Proxmox's certificate does not verify against " + Pve.defaultCaPath
            + ". Copy it again from this cluster:"
          : "Proxmox's certificate is not trusted yet. A stock install signs it with the cluster's own CA. Copy that once:" })
      var command = "scp " + Pve.nodeSshUser + "@" + host
        + ":/etc/pve/pve-root-ca.pem " + Pve.defaultCaPath
      steps.push({ kind: "note", key: "tls-command", name: command, copy: command })
      steps.push({ kind: "note", key: "tls-pickup", selectable: false,
        name: "Omaprox picks it up from there by itself. Signed by your own CA instead? Point \"caCert\" at its PEM file." })
    }
    steps.push({
      kind: "note", key: "tls-readme",
      name: "Certificate setup in the README — github.com/AndresSM415/omaprox",
      link: "https://github.com/AndresSM415/omaprox#tls"
    })
    var rows = []
    for (var i = 0; i < steps.length; i++) {
      steps[i].section = "CERTIFICATE"
      steps[i].sectionTitle = i === 0 ? "CERTIFICATE" : ""
      steps[i].index = i
      rows.push(steps[i])
    }
    return rows
  }

  // The hero doubles as the breadcrumb: inside a guest it names the guest and
  // says how to get back, so the drill-down never leaves you unsure where you
  // are or how to leave.
  readonly property string heroTitle: {
    if (filtering || filter !== "") return "Search"
    if (!Pve.configured) return "Omaprox"
    var node = Pve.selectedNode
    if (inNode && node) return node.name
    var guest = Pve.selectedGuest
    if (inGuest && guest) return guest.name
    var label = Api.hostLabel(Pve.host)
    return label !== "" ? label : "Proxmox"
  }

  readonly property string heroMeta: {
    if (!Pve.credentialsLoaded) return "Reading the token file"
    if (!Pve.configured) return "Not configured yet"
    if (filtering || filter !== "")
      return (matchCount === 0 ? "no matches" : matchCount + " matching")
        + "  ·  esc to leave search"
    var node = Pve.selectedNode
    if (inNode && node)
      return "node  ·  " + (Pve.hostDown ? "not answering" : String(node.status || "unknown")) + "  ·  h to go back"
    var guest = Pve.selectedGuest
    if (inGuest && guest) {
      return (guest.type === "lxc" ? "LXC " : "QEMU ") + guest.vmid
        + "  ·  " + guest.node + "  ·  h to go back"
    }
    if (Pve.lastError !== "") return Pve.lastError
    if (Pve.credentialWarning !== "") return "token file readable by others  ·  chmod 600"
    if (Pve.guests.length === 0 && Pve.refreshing) return "Reading the cluster"
    return Model.clusterSummary(Pve.guests)
      + (Pve.nodes.length > 1 ? "  ·  " + Pve.nodes.length + " nodes" : "")
  }

  readonly property string heroDetail: {
    if (!Pve.configured) return "SETUP"
    var node = Pve.selectedNode
    if (inNode && node) return Pve.hostDown ? "NO ANSWER" : String(node.status || "").toUpperCase()
    var guest = Pve.selectedGuest
    if (inGuest && guest && filter === "")
      return Pve.guestPaused(guest) ? "PAUSED" : String(guest.status || "").toUpperCase()
    if (Pve.alarms > 0) return Pve.alarms + (Pve.alarms === 1 ? " ALERT" : " ALERTS")
    return ""
  }

  // ------------------------------------------------------------- navigation

  // Outside-click dismissal routes through KeyboardPanel.close() ->
  // owner.close(), i.e. through here. While pinned it is a no-op; every
  // explicit close (bar icon toggle, IPC) goes via forceClose() instead.
  function close() {
    Pve.cancelPower()
    if (!pinned) controller.hide()
  }

  function forceClose() {
    Pve.cancelPower()
    pinned = false
    controller.hide()
  }

  // One dashboard at a time. Omaprox runs once per bar, so once per monitor,
  // and opening it on another one closes it here, pinned or not: the pin holds
  // it against other windows, not against itself. All bars share one record of
  // the open popout, and the shell shows a plugin the real object only when it
  // is the plugin's own; anyone else's panel is an anonymous marker with no
  // moduleName, so opening one of those leaves a pinned panel alone.
  readonly property var openPopout: bar ? bar.activePopout : null
  onOpenPopoutChanged: {
    if (opened && openPopout && openPopout !== root && openPopout.moduleName === moduleName)
      forceClose()
  }

  function toggle() {
    if (opened) forceClose()
    else open()
  }

  function selectableAt(index) {
    if (index < 0 || index >= rows.length) return false
    return rows[index].selectable !== false
  }

  function clampCursor() {
    if (rows.length === 0) { cursorIndex = 0; return }
    if (cursorIndex >= rows.length) cursorIndex = rows.length - 1
    if (cursorIndex < 0) cursorIndex = 0
    if (!selectableAt(cursorIndex)) {
      for (var i = cursorIndex; i < rows.length; i++) if (selectableAt(i)) { cursorIndex = i; return }
      for (var j = cursorIndex; j >= 0; j--) if (selectableAt(j)) { cursorIndex = j; return }
    }
  }

  function rememberPlace() {
    overviewCursor = cursorIndex
    overviewKey = currentRow ? String(currentRow.key || "") : ""
  }

  function restorePlace() {
    cursorIndex = overviewCursor
    if (overviewKey === "") return
    for (var i = 0; i < rows.length; i++)
      if (rows[i].key === overviewKey) { cursorIndex = i; return }
  }

  function moveCursor(dx, dy) {
    Pve.cancelPower()
    pointerActive = false
    cursorActive = true
    if (dy !== 0 && rows.length > 0) {
      var next = cursorIndex
      do {
        next += (dy > 0 ? 1 : -1)
      } while (next >= 0 && next < rows.length && !selectableAt(next))
      if (next >= 0 && next < rows.length) cursorIndex = next
    }
    // Left and right are the drill-down axis, the way they are in a file
    // manager: right goes in, left comes back out.
    if (dx > 0) enterCurrent()
    else if (dx < 0) goBack()
    clampCursor()
  }

  function enterCurrent() {
    var row = currentRow
    if (!row) return false
    if (row.kind === "guest" && row.guest) {
      if (!inGuest) rememberPlace()
      Pve.selectGuest(row.key.indexOf("alert/") === 0 ? row.key.slice(6) : row.key)
      finishDrill()
      return true
    }
    if (row.kind === "node" || (row.kind === "guest" && row.vtype === "node")) {
      enterNode(row.kind === "node" ? row.name : row.node)
      return true
    }
    return false
  }

  function enterNode(name) {
    if (!name) return
    if (!inGuest && !inNode) rememberPlace()
    Pve.selectGuest("node/" + name)
    finishDrill()
  }

  // Entering a guest or node from the list, or from search. The filter line
  // holds the keyboard while it is up, so it has to be dropped here or the
  // next keystroke resumes filtering.
  function finishDrill() {
    pointerActive = false
    filter = ""
    filtering = false
    cursorIndex = 0
    cursorActive = root.cursorMeaningful
    takeKeys()
  }

  function takeKeys() {
    if (content.item) content.item.forceActiveFocus()
  }

  function goBack() {
    if (filter !== "" || filtering) { leaveSearch(); return true }
    if (!inGuest && !inNode) return false
    pointerActive = false
    Pve.selectGuest("")
    restorePlace()
    // The list has a cursor again, and it belongs where it was when you
    // drilled in rather than nowhere.
    cursorActive = true
    clampCursor()
    return true
  }

  function leaveSearch() {
    pointerActive = false
    filtering = false
    filter = ""
    if (inGuest || inNode) cursorIndex = 0
    else restorePlace()
    clampCursor()
    takeKeys()
  }

  function setFilter(text) {
    pointerActive = false
    filter = String(text).slice(0, maxFilterLength)
    cursorIndex = 0
    cursorActive = true
  }

  // Keys while the filter line is up. Every key is taken here, so none of
  // them also moves the list or triggers a panel shortcut.
  function filterKey(event) {
    event.accepted = true
    var plain = !(event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier))
    if (event.key === Qt.Key_Escape) leaveSearch()
    else if (event.key === Qt.Key_Down || event.key === Qt.Key_Up) moveCursor(0, event.key === Qt.Key_Down ? 1 : -1)
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) activateCursor()
    // Backspace, Ctrl+Backspace and Ctrl+U, as every Omarchy filter has them.
    else if (Util.editsFilter(event, filter)) setFilter(Util.editedFilter(event, filter))
    else if ((event.key === Qt.Key_V && event.modifiers === Qt.ControlModifier)
        || (event.key === Qt.Key_Insert && event.modifiers === Qt.ShiftModifier)) {
      if (!filterPaste.running) filterPaste.running = true
    }
    else if (plain && event.text.length === 1 && Model.cleanText(event.text) === event.text && event.text >= " ")
      setFilter(filter + event.text)
  }

  // Paste into the filter, in a bounded amount: at most 256 bytes, and given up
  // after two seconds, so another program's clipboard can neither flood the
  // shell nor keep it waiting. Only the first line is kept, and only
  // printable characters.
  Process {
    id: filterPaste
    command: ["bash", "-c", "timeout 2 wl-paste --no-newline --type text 2>/dev/null | head -c 256"]
    stdout: StdioCollector {
      onStreamFinished: {
        if (!root.filtering) return
        var line = Model.cleanText(String(text).split(/[\r\n]/)[0]).replace(/\ufffd/g, "")
        if (line !== "") root.setFilter(root.filter + line)
      }
    }
  }

  function setCursor(index) {
    // Hover reaches here from every row. In a readout that would put the
    // highlight back the moment the pointer crossed a meter, undoing the point
    // of not having one — the action rows under SESSION carry their own
    // permanent affordance and do not need it.
    if (!cursorMeaningful) return
    cursorActive = true
    cursorIndex = index
    clampCursor()
  }

  // A question is waiting: Enter answers it, whatever the cursor is on. Not
  // one about a node, which takes every guest on it down: that needs a `y` or
  // a click, and Enter does nothing until it is answered.
  function enterAnswers() {
    if (!Pve.powerConfirm) return false
    if (Pve.powerConfirm.view !== "node") Pve.confirmPower()
    return true
  }

  // Enter drills into a guest from a list, and opens the web UI once you are
  // already looking at one — at which point "in" has nowhere left to go and
  // the Proxmox UI is the thing you actually wanted.
  function activateCursor() {
    if (enterAnswers()) return
    var row = currentRow
    if (!row) return
    if (row.kind === "note") {
      if (row.copy) Pve.copyToClipboard(row.copy, "command")
      else if (row.link) Pve.openUrl(row.link)
      return
    }
    if (row.guestKey === "wake") { Pve.wakeHost(); return }
    // From the list, Enter drills into a guest or a node; once inside, it has
    // nowhere left to go and opens the web UI instead.
    if (!inGuest && !inNode && (row.kind === "guest" || row.kind === "node")) {
      enterCurrent()
      return
    }
    openWebUi()
  }

  function openWebUi() {
    var guest = actionGuest
    if (guest) { Pve.openWebUi(guest); close(); return }
    var node = Pve.selectedNode
    if (node) { Pve.openNodeWebUi(node.name); close(); return }
    var row = currentRow
    if (row && (row.kind === "node" || row.vtype === "node")) {
      Pve.openNodeWebUi(row.name || row.node)
      close()
      return
    }
    if (Pve.host !== "") { Pve.openUrl(Api.normalizeHost(Pve.host)); close() }
  }

  // s, R and z. Each means one action for the guest under the cursor (or the
  // open one), picked from what that guest offers in this view, and does
  // nothing for a guest that offers none — so on a read-only token they are
  // dead keys, exactly as before.
  function powerKey(key) {
    if (key === "s" && Pve.wake && (inNode ? Pve.selectedNode.name === Pve.wake.name
        : cursorActive && currentRow && currentRow.guestKey === "wake")) {
      Pve.wakeHost()
      return
    }
    if (inNode) {
      if (key !== "z") Pve.requestNodePower(key === "s" ? "shutdown" : "reboot")
      return
    }
    var guest = actionGuest
    if (!guest) return
    var view = inGuest ? "guest" : "list"
    var offered = Pve.powerActionsFor(guest, view)
    var wanted = key === "s" ? ["start", "shutdown"]
      : key === "R" ? ["reboot"]
      : view === "guest" ? ["suspend", "resume"] : []
    for (var i = 0; i < wanted.length; i++) {
      if (offered.indexOf(wanted[i]) >= 0) { Pve.requestPower(guest, wanted[i], view); return }
    }
  }

  // A question in the list belongs to the row showing it. The moment the guest
  // under the cursor is no longer the one asked about — the pointer drifted to
  // another row, a poll reordered the list under a still cursor, or the cursor
  // was hidden — the question is off the screen, and Enter must not answer it:
  // Enter would mean "open this row" to anyone looking at the panel. One asked
  // in a guest's or node's own view goes with that view, a search included.
  function dropStalePowerQuestion() {
    // A closed panel on another monitor sees the question too, and has no say.
    if (!opened) return
    var pending = Pve.powerConfirm
    if (!pending) return
    if (pending.view !== "list") {
      if (filter !== "" || Pve.selectedKey !== pending.key) Pve.cancelPower()
      return
    }
    var guest = root.cursorActive ? root.actionGuest : null
    if (!guest || Model.guestKey(guest) !== pending.key) Pve.cancelPower()
  }

  // Checked against the shipped Nerd Font's charset: play, power, rotate, pause.
  function powerGlyph(action) {
    switch (action) {
    case "start":
    case "resume":   return "\uf04b"
    case "wake":
    case "shutdown": return "\uf011"
    case "reboot":   return "\uf01e"
    case "suspend":  return "\uf04c"
    }
    return ""
  }

  function powerKeyFor(action) {
    switch (action) {
    case "start":
    case "wake":
    case "shutdown": return "s"
    case "reboot":   return "R"
    case "suspend":
    case "resume":   return "z"
    }
    return ""
  }

  // The detail view's power keys, for the legend: only what is offered there.
  function powerLegend() {
    if (inNode && Pve.wake && !Pve.wake.waking && Pve.selectedNode.name === Pve.wake.name) return "   s turn on"
    var actions = inNode ? Pve.nodeActions() : inGuest ? Pve.powerActionsFor(Pve.selectedGuest, "guest") : []
    var out = ""
    for (var i = 0; i < actions.length; i++)
      out += "   " + powerKeyFor(actions[i]) + " " + Model.powerWords(actions[i]).label.toLowerCase()
    return out
  }

  function openConsole() {
    var guest = actionGuest
    if (guest) { if (Pve.openConsole(guest)) close(); return }
    // A node row in the list, or the node whose detail view is open.
    var row = currentRow
    var node = Pve.selectedNode
      || (row && row.kind === "node" ? Pve.nodeByName(row.name) : null)
      || (row && row.vtype === "node" ? Pve.nodeByName(row.node) : null)
    if (node) { if (Pve.openNodeConsole(node)) close(); return }
    Pve.flashStatus("Nothing selected")
  }

  // The address is the thing you actually paste somewhere else; the vmid is
  // only ever useful inside Proxmox, where you already are.
  function togglePin() {
    if (!pinAvailable) return
    pinned = !pinned
  }

  // On a shell whose panel cannot yield, plugging in a second monitor while
  // pinned would leave the panel holding every click on the new output, so the
  // pin drops itself the moment it stops being something this can do correctly.
  onPinAvailableChanged: if (!pinAvailable) pinned = false

  function copyCurrent() {
    var row = currentRow
    if (!row) return
    var node = Pve.selectedNode
    if (node && !actionGuest) {
      Pve.copyToClipboard(node.name, "node name")
      return
    }
    if (row.kind === "node" || row.vtype === "node") {
      Pve.copyToClipboard(row.name || row.node, "node name")
      return
    }
    var guest = actionGuest
    if (!guest) return
    var key = Model.guestKey(guest)
    var address = Api.resolveAddress(guest, Pve.configs[key] || null,
      Pve.agentAddresses[key] || "", Pve.addressOverrides, Pve.resolvedAddresses).address
    Pve.copyToClipboard(address, address === guest.name ? "guest name" : "address")
  }

  // ------------------------------------------------------------- lifecycle

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  // Reset to the top of the cluster list each time the panel opens. The poll
  // keeps running on its own schedule while it is open; rows reconcile in
  // place, so live updates never rebuild the view out from under the cursor.
  onOpenedChanged: {
    Pve.openPanels += opened ? 1 : -1
    // A question goes with the panel that asked it: when that closes, or when
    // the panel opens on another monitor.
    if (opened || Pve.openPanels === 0) Pve.cancelPower()
    if (!opened) return
    cursorActive = false
    cursorIndex = 0
    overviewCursor = 0
    overviewKey = ""
    pointerActive = false
    pointerSpot = Qt.point(-1, -1)
    // Always reopen on the cluster list. A panel that reopens inside whichever
    // guest you last looked at is a panel you have to navigate out of before
    // you can see anything.
    Pve.selectGuest("")
    filter = ""
    filtering = false
    Pve.refresh()
    Qt.callLater(root.takeKeys)
  }

  onRowsChanged: {
    clampCursor()
    reconcileRows()
    dropStalePowerQuestion()
  }

  onCursorIndexChanged: dropStalePowerQuestion()
  onCursorActiveChanged: dropStalePowerQuestion()

  Component.onCompleted: {
    Pve.settings = settings
    Pve.locked = sessionLocked
    Pve.users++
    reconcileRows()
  }

  // What this panel tells the shared service: the bar entry's settings, the
  // lock state its bar knows, and that it exists.
  readonly property bool sessionLocked: !!(bar && bar.sessionLocked)
  onSessionLockedChanged: Pve.locked = sessionLocked
  onSettingsChanged: Pve.settings = settings
  Component.onDestruction: {
    if (opened) Pve.openPanels--
    Pve.users--
  }

  IpcHandler {
    target: root.ipcTarget
    function open(): void { root.open() }
    function close(): void { root.forceClose() }
    function show(): void { root.open() }
    function hide(): void { root.forceClose() }
    function toggle(): void { root.toggle() }
    function refresh(): string { Pve.refresh(); return "ok" }
    function status(): string {
      if (!Pve.configured) return "not configured"
      return Api.hostLabel(Pve.host) + " — " + Model.clusterSummary(Pve.guests)
        + (Pve.alarms > 0 ? ", " + Pve.alarms + " alerts" : "")
    }
    // Everything the panel knows about its own health, for debugging a widget
    // that renders empty without saying why.
    function diagnose(): string {
      return JSON.stringify({
        credentialsPath: Pve.credentialsPath,
        credentialsLoaded: Pve.credentialsLoaded,
        credentialError: Pve.credentialError,
        hasToken: Pve.token !== "",
        host: Pve.host,
        resolvedHost: Api.normalizeHost(Pve.host),
        caCert: Pve.caCert,
        caSource: Pve.caSource,
        tlsUntrusted: Pve.tlsUntrusted,
        caUnusable: Pve.caUnusable,
        powerPermsLoaded: Pve.powerPerms !== null,
        powerGuests: Pve.powerCount,
        powerNode: Pve.powerNode,
        hostDown: Pve.hostDown,
        canWake: Pve.wakeEntry !== null,
        wake: Pve.wake ? (Pve.wake.waking ? "waking" : Pve.wake.problem || "offered") : "",
        powerQuestion: Pve.powerConfirm ? Pve.powerConfirm.action + " " + Pve.powerConfirm.name : "",
        powerTask: Pve.powerTask ? Pve.powerTask.action + " " + Pve.powerTask.name : "",
        hostError: Pve.hostError,
        credentialWarning: Pve.credentialWarning,
        configured: Pve.configured,
        refreshing: Pve.refreshing,
        lastError: Pve.lastError,
        lastRefreshMs: Pve.lastRefreshMs,
        nodes: Pve.nodes.length,
        guests: Pve.guests.length,
        configsCached: Object.keys(Pve.configs).length,
        agentAddresses: Object.keys(Pve.agentAddresses).length,
        resolvedAddresses: Object.keys(Pve.resolvedAddresses).length,
        alarms: Pve.alarms,
        showRunningCount: Pve.showRunningCount,
        smoothMeters: Pve.smoothMeters,
        selectedKey: Pve.selectedKey,
        selectedAddress: Pve.selectedAddress,
        statusLoaded: Pve.guestStatus.key !== "",
        rdpAvailable: Pve.rdpAvailable,
        rows: root.rows.length,
        cursorIndex: root.cursorIndex,
        filter: root.filter
      })
    }
  }

  // ------------------------------------------------------------- bar button

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar

    // The running count, because that is the number you glance at the bar
    // for. Empty when there is nothing to count, so an unconfigured or empty
    // cluster does not put a lonely 0 on the bar, and on a vertical bar, where
    // there is no width beside the icon; the tooltip still carries the totals.
    readonly property string countText:
      Pve.showRunningCount && Pve.configured && Pve.guests.length > 0 && !vertical
        ? String(Pve.running) : ""

    // Omarchy 4.5 fits iconComponent to the icon size, so a count drawn inside
    // it shrinks the icon along with it, and it gives the button a label slot
    // beside the icon for exactly this. 4.0 has neither, and a static
    // `labelText:` would fail to load there, so the slot is found and bound at
    // runtime.
    readonly property bool hasLabelSlot: typeof button.labelText === "string"
    Component.onCompleted: {
      if (hasLabelSlot) button.labelText = Qt.binding(function() { return button.countText })
    }

    TextMetrics {
      id: countMetrics
      font.family: button.fontFamily
      font.pixelSize: button.fontSize
      text: button.countText
    }

    // Reserve room for the count so it does not run into the next bar widget.
    // On 4.0, opticalSize keeps the icon from picking up a left offset when
    // the slot grows; on 4.5 the label is laid out beside a default canvas.
    slotSize: hasLabelSlot
      ? Style.bar.iconSlot + (countText !== "" ? Math.ceil(countMetrics.advanceWidth) + Style.space(4) : 0)
      : Style.bar.iconSlot + Style.space(12)
    opticalSize: hasLabelSlot ? Style.bar.iconCanvas : Style.bar.iconSlot + Style.space(1)
    tooltipText: Pve.configured
      ? "Proxmox — " + Api.hostLabel(Pve.host) + "  ·  " + Model.clusterSummary(Pve.guests)
      : "Proxmox — not configured"
    iconComponent: Component {
      Row {
        spacing: Style.space(6)

        ProxmoxIcon {
          anchors.verticalCenter: parent.verticalCenter
          iconSize: Style.space(12)
          color: root.barIconColor
          badgeColor: root.urgent
          crossed: !Pve.configured
          warning: Pve.configured && Pve.alarms > 0
          busy: Pve.busySlow
        }

        // 4.0 only; 4.5 draws the count in the label slot. Hidden rather than
        // left out, because 4.5 measures only visible children.
        Text {
          textFormat: Text.PlainText
          visible: !button.hasLabelSlot && button.countText !== ""
          anchors.verticalCenter: parent.verticalCenter
          text: button.countText
          color: root.barIconColor
          font.family: root.fontFamily
          font.pixelSize: Style.font.bodySmall
        }
      }
    }
    onPressed: function(buttonCode) {
      if (buttonCode === Qt.RightButton) Pve.refresh()
      else if (buttonCode === Qt.MiddleButton) { if (Pve.host !== "") Pve.openUrl(Api.normalizeHost(Pve.host)) }
      else root.toggle()
    }
  }

  // ------------------------------------------------------------- panel

  KeyboardPanel {
    id: panel
    anchorItem: button
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: content.item
    // KeyboardPanel's own rule, plus: pinned is OnDemand, yielding or not, so
    // the keyboard goes to whatever was clicked last, this card included.
    // Never Exclusive while pinned, which would take it from a window in use.
    WlrLayershell.keyboardFocus: !root.opened ? WlrKeyboardFocus.None
      : (root.pinned || panel.focusPrimed ? WlrKeyboardFocus.OnDemand : WlrKeyboardFocus.Exclusive)
    contentWidth: panel.fittedContentWidth(Style.space(420))
    // Sized to content, capped. A fixed tall card left a four-row guest view
    // three-quarters empty. `list.contentHeight` is the sum of the delegate
    // heights and does not depend on how tall the view is, so this does not
    // feed back into itself; past the cap the list scrolls instead.
    contentHeight: panel.fittedContentHeight(content.item ? content.item.wantedHeight : 0, Style.space(760))

    // While pinned, hand the rest of the screen back to whatever is under it.
    //
    // KeyboardPanel's own mask is the whole screen, because that is what makes
    // outside-click dismissal possible: the overlay has to receive the click
    // in order to close on it. A pinned panel does not close on it, so all
    // that fullscreen input region does is swallow every click meant for
    // another window.
    //
    // That swallowing is also why a pinned panel appeared to hold the keyboard
    // hostage. The layer's steady state is OnDemand focus, and Hyprland moves
    // keyboard focus off an OnDemand surface when you click a toplevel — but
    // the click never reached one to be clicked. Nothing was wrong with the
    // focus mode; the pointer was being intercepted before the compositor was
    // ever asked to move focus. Narrowing the region to the card fixes both at
    // once, and the panel then behaves like any other surface: click the card
    // to drive it with the keyboard, click anything else to type there.
    mask: Region {
      x: root.pinned ? panel.cardOrigin.x : 0
      y: root.pinned ? panel.cardOrigin.y : 0
      width: root.pinned ? panel.contentWidth : panel.screenW
      height: root.pinned ? panel.contentHeight : panel.screenH
    }

    // Built when the panel opens and dropped once it has faded out.
    Loader {
      id: content
      anchors.fill: parent
      active: root.showing

      sourceComponent: PanelKeyCatcher {
        id: keyCatcher
        anchors.fill: parent
        readonly property real wantedHeight: headerColumn.implicitHeight + Style.space(18)
          + list.contentHeight + legend.implicitHeight
        // The filter field owns the keyboard while it is up; without this it
        // would fight the panel's own bindings.
        blocked: root.filtering

        HoverHandler { onPointChanged: if (hovered) root.pointerMoved(point.scenePosition) }

        onMoveRequested: function(dx, dy) {
          // A readout has no cursor to move, but left is still how you get out
          // of one — it is the drill-down axis rather than cursor movement, and
          // swallowing the whole signal took `h`'s arrow twin with it.
          if (!root.cursorMeaningful) {
            if (dx < 0) root.goBack()
            return
          }
          if (!root.cursorActive) { root.cursorActive = true; return }
          root.moveCursor(dx, dy)
        }
        onActivateRequested: {
          // The guest view has no cursor, but a question can still be waiting.
          if (root.enterAnswers()) return
          if (root.cursorActive) root.activateCursor()
        }
        // Escape unwinds one level before it closes the panel, so it is never a
        // choice between losing your place and losing the panel.
        onCloseRequested: {
          if (Pve.powerConfirm) { Pve.cancelPower(); return }
          if (!root.goBack()) root.close()
        }
        onTabRequested: function(direction) { root.switchPanel(direction) }
        onTextKey: function(t) {
          if (Pve.powerConfirm && t === "y") { Pve.confirmPower(); return }
          if (t === "/") {
            Pve.cancelPower()
            if (!root.inGuest && !root.inNode) root.rememberPlace()
            root.filtering = true
            Qt.callLater(function() { filterField.forceActiveFocus() })
          }
          // A manual refresh also re-reads what the token may do, so a grant or
          // revoke in Proxmox shows up without waiting for the next check.
          else if (t === "r") { Pve.fetchPermissions(); Pve.learnWake(); Pve.refresh() }
          else if (t === "t") root.openConsole()
          else if (t === "o") root.openWebUi()
          else if (t === "c") root.copyCurrent()
          else if (t === "F") Pve.forgetCredentials(root.actionGuest)
          else if (t === "p") root.togglePin()
          else if (t === "s" || t === "R" || t === "z") root.powerKey(t)
        }

        // Header pinned to the top, legend pinned to the bottom, list filling
        // what is left. A single Column would have made the list's height depend
        // on its own content, which is circular once the list can scroll.
        Column {
          id: headerColumn
          anchors.top: parent.top
          anchors.left: parent.left
          anchors.right: parent.right
          spacing: Style.space(10)

          Item {
            id: pinRowHost
            width: parent.width
            // Tall enough for whichever of the two is taller, which is the hero
            // every time — it stacks an icon, a title, a meta line and a detail
            // pill, against a 20px button. Sized to the button alone, this row
            // under-reported its height by more than half: the hero overflowed
            // it, and the Column measured its spacing from a boundary sitting
            // inside the hero, so the next section landed hard against the
            // "3 UP · 1 DOWN" line instead of clear of it.
            height: Math.max(hero.implicitHeight, pinButton.height)

            PanelHero {
              id: hero
              // Narrowed so its trailing label ("2 ALERTS") ends clear of the
              // pin — but only when there is a pin to stay clear of. An
              // invisible item still reports its width, so reserving the gutter
              // unconditionally left a button-sized hole at the right of the
              // header on the multi-output sessions where the pin is hidden,
              // with the alert pill stranded short of the edge.
              width: parent.width - (pinButton.visible ? pinButton.width + Style.space(14) : 0)
              title: root.heroTitle
            meta: root.heroMeta
            detail: root.heroDetail
            foreground: root.foreground
            fontFamily: root.fontFamily
            iconOpacity: Pve.configured ? 1.0 : 0.5
            iconComponent: Component {
              ProxmoxIcon {
                iconSize: Style.font.display
                color: root.foreground
                badgeColor: root.urgent
                crossed: !Pve.configured
                warning: Pve.configured && Pve.alarms > 0
                busy: Pve.busySlow
              }
            }
            }

            PanelActionButton {
              id: pinButton
              visible: root.pinAvailable
              anchors.right: parent.right
              // Hung from the top rather than centred. The row is as tall as the
              // hero, and the hero's own trailing pill ("1 ALERT") rides on the
              // title line — the first row of a Column centred in that height —
              // so centring the pin here put it half a meta-line lower than the
              // pill it sits beside.
              anchors.top: parent.top
              // Trimmed by eye against the pill beside it rather than computed:
              // the tack's ink does not fill its box evenly, so the box lining
              // up is not the same as the glyph looking lined up.
              anchors.topMargin: 2
              iconText: Model.glyphFor("pin")
              tooltipText: root.pinned
                ? "Unpin — outside clicks will dismiss"
                : "Pin — keep the panel open"
              foreground: root.pinned ? root.foreground : root.dim
              hoverColor: root.foreground
              fontFamily: root.fontFamily
              fontSize: Style.font.bodySmall
              size: Style.space(20)
              bordered: root.pinned
              onClicked: root.togglePin()
            }
          }

          // Transient action feedback ("Console: nginx-proxy", "Copied address").
          Text {
            textFormat: Text.PlainText
            visible: Pve.actionStatus !== ""
            width: parent.width
            text: Pve.actionStatus
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.bodySmall
            wrapMode: Text.WordWrap
          }

          // The filter line. Deliberately not a text field. On Qt 6.12 under
          // Wayland, a writable TextInput reads whatever another program offers on
          // the clipboard each time the clipboard changes, focused or not, with
          // no limit on size or time; an endless offer would freeze the whole
          // shell, not just this panel. Keys are typed in here instead, the way
          // Omarchy's own emoji picker takes its filter (filterKey), and paste
          // goes through filterPaste. Input methods only reach text-input items,
          // but a filter only ever matches Proxmox names and ids, which are
          // plain ASCII.
          BorderSurface {
            id: filterField
            readonly property var spec: Border.controlSpec("focus", root.foreground, Commons.Color.accent)
            visible: root.filtering
            width: parent.width
            height: filterField.visible
              ? filterText.implicitHeight + 2 * Style.spacing.inputPaddingY
                + Border.top(filterField.spec) + Border.bottom(filterField.spec)
              : 0
            color: Style.controlFill(true, false, root.foreground, Commons.Color.accent)
            borderSpec: filterField.spec
            radius: Style.cornerRadius
            Keys.onPressed: function(event) { root.filterKey(event) }

            Text {
              id: filterText
              textFormat: Text.PlainText
              anchors.left: parent.left
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              anchors.leftMargin: Style.spacing.controlPaddingX + Border.left(filterField.spec)
              anchors.rightMargin: Style.spacing.controlPaddingX + Border.right(filterField.spec)
              // A bar caret after what was typed; with nothing typed yet, the
              // placeholder in the same muted colour the text field used.
              text: root.filter !== "" ? root.filter + "\u258f" : "Filter guests"
              color: root.filter !== "" ? root.foreground : Qt.darker(root.foreground, 1.6)
              font.family: root.fontFamily
              font.pixelSize: Style.font.body
              // Long filters keep their end in view, where the typing is.
              elide: Text.ElideLeft
            }
          }
        }

        // Key legend, pinned to the bottom. Cheaper than a help panel and it
        // stops the single-key shortcuts from being undiscoverable.
        Text {
          textFormat: Text.PlainText
          id: legend
          anchors.bottom: parent.bottom
          anchors.left: parent.left
          anchors.right: parent.right
          // Hints are separated by three spaces. Inside a hint, the space between
          // the key and what it does becomes a non-breaking one, so a narrow
          // panel wraps between hints and never leaves a key at the end of one
          // line with its meaning on the next ("p" / "pin").
          text: hints.replace(/(\S) (?=\S)/g, "$1\u00a0")
          readonly property string hints: {
            if (!Pve.configured) return "r retry   esc close"
            if (Pve.tlsUntrusted) return "enter copy / open   r retry   esc close"
            if (Pve.powerConfirm)
              return (Pve.powerConfirm.view === "node" ? "y " : "⏎/y ") + Model.powerWords(Pve.powerConfirm.action).label.toLowerCase() + "   esc cancel"
            // "web" rather than "web ui": with a page pinned to the guest this
            // key stops going to Proxmox, and a legend still promising the
            // Proxmox UI would be describing the behaviour it replaced.
            // No "j/k move" in a detail view: it does nothing there now, and a
            // legend is a promise about which keys work.
            if (root.inNode) return "h back   t console   o web   c copy" + root.powerLegend() + "   r refresh"
            if (root.inGuest) {
              return "h back   t console   o web   c copy"
                + (root.canReset ? "   F reset" : "") + root.powerLegend() + "   r refresh"
            }
            // F works from the list too — it acts on the guest under the cursor —
            // so the overview has to say so rather than leaving it a key you only
            // find by drilling into a guest first.
            return "j/k move   ⏎ stats   t console   o web"
              + (root.canReset ? "   F reset" : "")
              + (Pve.powerCount > 0 ? "   s start/stop   R reboot" : "") + "   / search"
              + (root.pinAvailable ? "   p pin" : "") + "   r refresh"
          }
          color: root.dim
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }

        // Everything below the hero is one virtualized list. A forty-guest
        // cluster in a Repeater would build every delegate up front; this builds
        // the handful that are on screen, owns its own scroll position, and
        // keeps the cursor visible on j/k.
        ListView {
          id: list
          anchors.top: headerColumn.bottom
          anchors.topMargin: Style.space(10)
          anchors.bottom: legend.top
          anchors.bottomMargin: Style.space(8)
          anchors.left: parent.left
          anchors.right: parent.right
          spacing: Style.space(2)
          clip: true
          boundsBehavior: Flickable.StopAtBounds
          interactive: contentHeight > height
          ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

          model: rowModel
          currentIndex: root.cursorIndex
          // Deferred a turn: the model is rebuilt on every poll and on every
          // filter keystroke, and swapping it resets the view out from under an
          // immediate call.
          onCurrentIndexChanged: if (currentIndex >= 0) Qt.callLater(keepCurrentVisible)
          function keepCurrentVisible() {
            if (currentIndex >= 0 && currentIndex < count) positionViewAtIndex(currentIndex, ListView.Contain)
          }

          delegate: Item {
            id: rowItem
            required property var rowData
            required property int index

            width: ListView.view.width
            height: rowColumn.implicitHeight

            Column {
              id: rowColumn
              width: parent.width
              spacing: Style.space(4)

              // Breathing room above a section rule. It has to be its own item:
              // padding the separator's own height paints the whole thing, and a
              // 1px rule becomes a nine-pixel slab.
              Item {
                visible: rowItem.index > 0 && rowItem.rowData.sectionTitle !== ""
                width: 1
                height: Style.space(8)
              }

              PanelSeparator {
                visible: rowItem.index > 0 && rowItem.rowData.sectionTitle !== ""
                foreground: root.foreground
              }

              PanelSectionHeader {
                visible: rowItem.rowData.sectionTitle !== ""
                text: rowItem.rowData.sectionTitle
                foreground: root.foreground
                fontFamily: root.fontFamily
              }

              // The highlight lives on the row slot rather than inside the row
              // component, because the delegate knows its own index the moment
              // it is constructed and the loaded component does not — its
              // rowIndex arrives through the Binding below, one step later. Left
              // inside, the selected row was built with rowIndex at its -1
              // default and hasCursor false, then flipped true when the Binding
              // landed, and CursorSurface animated that difference over 60ms.
              // Every poll rebuilds these delegates, so that fade replayed on
              // the selected row on every refresh.
              CursorSurface {
                width: parent.width
                height: rowLoader.implicitHeight
                hasCursor: root.cursorActive && root.cursorIndex === rowItem.index
                // Link rows stay painted as selected: a permanent affordance
                // that the row is actionable, independent of the cursor.
                current: !!(rowItem.rowData && (rowItem.rowData.link || rowItem.rowData.copy))

                Loader {
                  id: rowLoader
                  width: parent.width
                  sourceComponent: {
                    switch (rowItem.rowData.kind) {
                    case "guest": return guestComponent
                    case "node": return nodeComponent
                    case "meter": return meterComponent
                    case "kv": return kvComponent
                    case "power": return powerComponent
                    }
                    return noteComponent
                  }
                }
              }

              // Bindings rather than assignment in onLoaded: the ListView
              // recycles delegates, so the item outlives the rowData it was
              // first handed and would otherwise render a stale row.
              Binding {
                target: rowLoader.item
                property: "row"
                value: rowItem.rowData
                when: rowLoader.item !== null
              }

              Binding {
                target: rowLoader.item
                property: "rowIndex"
                value: rowItem.index
                when: rowLoader.item !== null
              }
            }
          }
        }
      }
    }
  }

  // ------------------------------------------------------------- row types

  // The status light. A filled disc for running, a hollow ring for stopped, a
  // dimmed disc for held, and `urgent` for anything wrong — form first, colour
  // only where the theme guarantees one.
  component StatusLed: Item {
    id: led
    property string state: "stop"
    readonly property color tint: root.ledColor(led.state)
    readonly property bool hollow: led.state === "stop"

    implicitWidth: Style.space(8)
    implicitHeight: Style.space(8)

    Rectangle {
      anchors.centerIn: parent
      width: Style.space(7)
      height: width
      radius: width / 2
      color: led.hollow ? "transparent" : led.tint
      border.width: led.hollow ? Math.max(1, Style.space(1)) : 0
      border.color: led.tint
    }

    // A soft halo, only on the two states that mean "look at me". At 7px a
    // second ring is the difference between a lit indicator and a printed dot.
    Rectangle {
      visible: led.state === "run" || led.state === "crit"
      anchors.centerIn: parent
      width: Style.space(12)
      height: width
      radius: width / 2
      color: "transparent"
      border.width: Math.max(1, Style.space(1))
      border.color: Util.alpha(led.tint, 0.22)
    }
  }

  // A thin meter. Shared by node rows and the guest view so a bar means the
  // same thing wherever it appears.
  // With smoothMeters on, a bar glides between figures. Meters whose
  // delegates survive a poll (the guest view) glide through the Behavior;
  // meters rebuilt every poll (node rows) seed from meterValues so the new
  // delegate resumes from where the old one was drawn and glides from there.
  // Off draws straight at each new value, no animation in either place.
  component Meter: Item {
    id: meter

    property real percent: 0
    property string level: "ok"
    // Stable identity across polls — without it there is nothing to remember.
    property string mkey: ""

    readonly property real target: Util.clamp(Number(percent) || 0, 0, 1)
    property real fill: 0
    property bool seeded: false
    property string seededKey: ""

    implicitHeight: Math.max(Style.space(4), Math.round(Style.spacing.controlHeight * 0.14))

    Rectangle {
      id: meterTrack
      anchors.fill: parent
      radius: height / 2
      color: root.track
    }

    Rectangle {
      anchors.left: meterTrack.left
      anchors.verticalCenter: meterTrack.verticalCenter
      height: meterTrack.height
      radius: meterTrack.radius
      width: meterTrack.width * meter.fill
      objectName: "omaprox-meter-fill"
      // Warn is the same colour at reduced strength rather than a second hue,
      // so a filling meter reads as "on the way there" instead of as a
      // different kind of problem.
      color: meter.level === "crit" ? root.urgent
        : (meter.level === "warn" ? Util.alpha(root.urgent, 0.75) : root.foreground)
    }

    // Only animates once the bar has been seeded, so the jump to the
    // remembered level on creation is instant and invisible.
    Behavior on fill {
      enabled: Pve.smoothMeters && meter.seeded
      NumberAnimation { duration: 220; easing.type: Easing.OutCubic }
    }
    function reseed() {
      if (meter.mkey === "" || meter.mkey === meter.seededKey) return
      meter.seededKey = meter.mkey
      var remembered = root.meterValues[meter.mkey]
      var start = remembered !== undefined ? remembered : meter.target
      meter.seeded = false
      meter.fill = start
      meter.seeded = true
      meter.fill = meter.target
    }

    // The guest-view meters sit behind a Loader whose `item.row` lands one
    // beat after construction, so percent/mkey read placeholders first; defer
    // until the cascade settles or the seed locks fill at zero.
    onMkeyChanged: Qt.callLater(reseed)
    Component.onCompleted: Qt.callLater(reseed)

    // Ordinary updates once seeded to this key: glide. Guarded so a target
    // arriving before the deferred seed cannot jump ahead of it.
    onTargetChanged: if (meter.seeded && meter.mkey === meter.seededKey) meter.fill = meter.target

    // Recorded continuously rather than only at rest, so a delegate torn down
    // mid-glide is replaced by one resuming from the same place.
    onFillChanged: if (meter.mkey !== "") root.meterValues[meter.mkey] = meter.fill
  }

  // A guest: console button, LED, vmid, name over a status line, and the
  // figures at the right edge.
  component GuestRow: Item {
    id: entry
    property var row: null
    property int rowIndex: -1

    readonly property bool hasConsole: !!(row && row.console !== "none")
    readonly property bool isRdp: !!(row && row.console === "rdp")
    readonly property bool isGuest: !!(row && row.vtype !== "node")
    readonly property var guest: row ? row.guest : null
    // Whether this guest's web button goes somewhere of its own or to the
    // Proxmox page for it. Both are worth a button; only one is worth saying
    // out loud.
    readonly property bool hasOwnPage: !!(entry.guest && Pve.hasCustomWebPage(entry.guest))
    // On the row under the cursor, a guest the token may power trades its
    // figures for its power buttons, or for the question one of them asked.
    // Keyed by the guest rather than the row, so the copy under NEEDS
    // ATTENTION and the row in its own section behave as one guest.
    readonly property bool hasCursor: root.cursorActive && root.cursorIndex === entry.rowIndex
    readonly property string guestKey: entry.guest ? Model.guestKey(entry.guest) : ""
    readonly property bool confirming: entry.hasCursor && entry.guestKey !== ""
      && !!Pve.powerConfirm && Pve.powerConfirm.view === "list" && Pve.powerConfirm.key === entry.guestKey
    readonly property bool showPower: entry.hasCursor && !entry.confirming
      && !!(entry.row && entry.row.powerActions && entry.row.powerActions.length > 0)
    // Room for both buttons. Widening the inset rather than overlaying them
    // keeps the name column starting at the same x on every row, which is what
    // makes the list scannable at all.
    readonly property real consoleInset: Style.space(26)

    implicitHeight: entryInner.implicitHeight + Style.spacing.lg

    Row {
      id: entryInner
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      anchors.leftMargin: Style.space(6) + entry.consoleInset
      anchors.rightMargin: Style.space(8)
      spacing: Style.space(8)

      StatusLed {
        anchors.verticalCenter: parent.verticalCenter
        state: entry.row ? String(entry.row.led || "stop") : "stop"
      }

      Text {
        textFormat: Text.PlainText
        id: vmidText
        anchors.verticalCenter: parent.verticalCenter
        text: entry.row && entry.row.vmid > 0 ? String(entry.row.vmid) : ""
        color: root.faint
        font.family: root.fontFamily
        font.pixelSize: Style.font.caption
        width: Style.space(26)
        horizontalAlignment: Text.AlignRight
      }

      Column {
        width: parent.width - Style.space(8) - vmidText.width - trailingBox.width - Style.space(24)
        anchors.verticalCenter: parent.verticalCenter
        spacing: Style.space(1)

        Text {
          textFormat: Text.PlainText
          width: parent.width
          text: entry.row ? String(entry.row.name || "") : ""
          color: entry.row && entry.row.alarming ? root.urgent
            : (entry.row && entry.row.state !== "running" ? root.dim : root.foreground)
          font.family: root.fontFamily
          font.pixelSize: Style.font.body
          elide: Text.ElideRight
        }

        Text {
          textFormat: Text.PlainText
          width: parent.width
          visible: text !== ""
          text: entry.row ? String(entry.row.detail || "") : ""
          color: root.dim
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
          elide: Text.ElideRight
        }
      }

      // Holds the figures, or the room the power controls take: those are
      // drawn after the row-wide MouseArea below, so they win the click.
      Item {
        id: trailingBox
        anchors.verticalCenter: parent.verticalCenter
        width: entry.confirming ? confirmControls.implicitWidth
          : entry.showPower ? powerControls.implicitWidth : trailingText.implicitWidth
        height: trailingText.implicitHeight

        Text {
          textFormat: Text.PlainText
          id: trailingText
          visible: !entry.showPower && !entry.confirming
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          text: entry.row ? String(entry.row.trailing || "") : ""
          color: root.dim
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
        }
      }
    }

    MouseArea {
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      readonly property bool pointed: containsMouse && root.pointerActive
      onPointedChanged: if (pointed) root.setCursor(entry.rowIndex)
      onClicked: { root.setCursor(entry.rowIndex); root.activateCursor() }
    }

    // Declared after the row-wide MouseArea so it wins the click: the row opens
    // the guest's stats, this opens a session on it. Two destinations, two
    // targets.
    //
    // A stopped guest keeps the button in place, dimmed and inert, rather than
    // losing it — a row that changes width when a guest shuts down makes the
    // whole list jump.
    PanelActionButton {
      id: consoleButton
      visible: entry.isGuest
      enabled: entry.hasConsole
      anchors.left: parent.left
      anchors.leftMargin: Style.space(3)
      anchors.verticalCenter: parent.verticalCenter
      iconText: entry.isRdp ? Model.glyphFor("rdp") : Model.glyphFor("terminal")
      tooltipText: {
        if (!entry.row) return ""
        if (!entry.hasConsole) return entry.row.name + " is not running"
        return entry.isRdp ? "Remote desktop to " + entry.row.name
          : "Console on " + entry.row.name
      }
      foreground: root.dim
      hoverColor: root.foreground
      fontFamily: root.fontFamily
      fontSize: Style.font.bodySmall
      size: Style.space(20)
      bordered: true
      onClicked: {
        root.setCursor(entry.rowIndex)
        if (entry.guest && Pve.openConsole(entry.guest)) root.close()
      }
    }

    Row {
      id: powerControls
      visible: entry.showPower
      anchors.right: parent.right
      anchors.rightMargin: Style.space(8)
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(4)

      Repeater {
        model: entry.showPower ? entry.row.powerActions : []
        delegate: PanelActionButton {
          iconText: root.powerGlyph(modelData)
          tooltipText: Model.powerWords(modelData).label + " " + (entry.row ? entry.row.name : "")
            + "  (" + root.powerKeyFor(modelData) + ")"
          foreground: root.dim
          hoverColor: root.foreground
          fontFamily: root.fontFamily
          fontSize: Style.font.bodySmall
          size: Style.space(20)
          bordered: true
          onClicked: {
            root.setCursor(entry.rowIndex)
            Pve.requestPower(entry.guest, modelData, "list")
          }
        }
      }
    }

    Row {
      id: confirmControls
      visible: entry.confirming
      anchors.right: parent.right
      anchors.rightMargin: Style.space(8)
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(4)

      Text {
        textFormat: Text.PlainText
        anchors.verticalCenter: parent.verticalCenter
        text: entry.confirming ? Model.powerWords(Pve.powerConfirm.action).label.toLowerCase() + "?" : ""
        color: Commons.Color.accent
        font.family: root.fontFamily
        font.pixelSize: Style.font.caption
      }

      PanelActionButton {
        iconText: "\uf00c"
        tooltipText: "Confirm  (Enter)"
        foreground: Commons.Color.accent
        hoverColor: root.foreground
        fontFamily: root.fontFamily
        fontSize: Style.font.bodySmall
        size: Style.space(20)
        bordered: true
        onClicked: Pve.confirmPower()
      }

      PanelActionButton {
        iconText: "\uf00d"
        tooltipText: "Cancel  (Esc)"
        foreground: root.dim
        hoverColor: root.foreground
        fontFamily: root.fontFamily
        fontSize: Style.font.bodySmall
        size: Style.space(20)
        bordered: true
        onClicked: Pve.cancelPower()
      }
    }
  }

  // A node: name and hardware on the title line, then a labelled meter each
  // for CPU and memory. Two meters rather than one, because the number that
  // matters is usually memory and a single unlabelled bar never said which.
  component NodeRow: Item {
    id: nodeEntry
    property var row: null
    property int rowIndex: -1

    implicitHeight: nodeInner.implicitHeight + Style.spacing.lg

    Column {
      id: nodeInner
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      anchors.leftMargin: Style.space(8)
      anchors.rightMargin: Style.space(8)
      spacing: Style.space(5)

      Item {
        width: parent.width
        implicitHeight: Math.max(nodeName.implicitHeight, nodeDetail.implicitHeight)

        Text {
          textFormat: Text.PlainText
          id: nodeName
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          text: nodeEntry.row ? String(nodeEntry.row.name || "") : ""
          color: nodeEntry.row && nodeEntry.row.alarming ? root.urgent : root.foreground
          font.family: root.fontFamily
          font.pixelSize: Style.font.body
        }

        Text {
          textFormat: Text.PlainText
          id: nodeDetail
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          text: nodeEntry.row ? String(nodeEntry.row.detail || "") : ""
          color: root.dim
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
        }
      }

      // Count-driven, not array-driven. `row.meters` is a fresh array on
      // every poll, and binding the Repeater to it destroyed and recreated
      // these rows each refresh — visible as flicker on the node lines. The
      // count (always cpu + mem) never changes, so the delegates persist and
      // simply re-read their figures through `meter` when the row updates.
      Repeater {
        // EXPERIMENT: literal count to isolate whether the length binding
        // transiently evaluates to 0 during a rowData swap.
        model: 2

        Row {
          id: meterRowSlot
          objectName: "omaprox-meter-row"
          required property int index
          readonly property var meter: nodeEntry.row && nodeEntry.row.meters
            ? nodeEntry.row.meters[meterRowSlot.index] : null

          width: nodeInner.width
          spacing: Style.space(8)

          Text {
            textFormat: Text.PlainText
            id: meterLabel
            anchors.verticalCenter: parent.verticalCenter
            text: String(meterRowSlot.meter && meterRowSlot.meter.label || "").toUpperCase()
            color: root.faint
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            font.letterSpacing: 0.8
            width: Style.space(24)
          }

          Meter {
            anchors.verticalCenter: parent.verticalCenter
            width: parent.width - meterLabel.width - meterValue.width - Style.space(16)
            mkey: String(meterRowSlot.meter && meterRowSlot.meter.key || "")
            percent: Number(meterRowSlot.meter && meterRowSlot.meter.percent) || 0
            level: String(meterRowSlot.meter && meterRowSlot.meter.level || "ok")
          }

          Text {
            textFormat: Text.PlainText
            id: meterValue
            anchors.verticalCenter: parent.verticalCenter
            text: String(meterRowSlot.meter && meterRowSlot.meter.text || "")
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            width: Style.space(58)
            horizontalAlignment: Text.AlignRight
          }
        }
      }
    }
  }

  // One figure in the guest view: label and percentage on a line, the bar
  // under it, the absolute numbers under that.
  component MeterRow: Item {
    id: meterEntry
    property var row: null
    property int rowIndex: -1

    implicitHeight: meterInner.implicitHeight + Style.spacing.lg

    Column {
      id: meterInner
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      anchors.leftMargin: Style.space(8)
      anchors.rightMargin: Style.space(8)
      spacing: Style.space(5)

      Item {
        width: parent.width
        implicitHeight: Math.max(meterTitle.implicitHeight, meterReading.implicitHeight)

        Text {
          textFormat: Text.PlainText
          id: meterTitle
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          text: meterEntry.row ? String(meterEntry.row.title || "") : ""
          color: root.foreground
          font.family: root.fontFamily
          font.pixelSize: Style.font.body
        }

        Text {
          textFormat: Text.PlainText
          id: meterReading
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          text: meterEntry.row ? String(meterEntry.row.value || "") : ""
          color: meterEntry.row && meterEntry.row.level === "crit" ? root.urgent : root.foreground
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
        }
      }

      Meter {
        width: parent.width
        mkey: meterEntry.row ? String(meterEntry.row.key || "") : ""
        percent: meterEntry.row ? Number(meterEntry.row.percent) || 0 : 0
        level: meterEntry.row ? String(meterEntry.row.level || "ok") : "ok"
      }

      Text {
        textFormat: Text.PlainText
        width: parent.width
        visible: text !== ""
        text: meterEntry.row ? String(meterEntry.row.detail || "") : ""
        color: root.dim
        font.family: root.fontFamily
        font.pixelSize: Style.font.caption
        elide: Text.ElideRight
      }
    }
  }

  // A fact: label left, value right. One line, because these are things you
  // read once and none of them deserve two.
  component KvRow: Item {
    id: kvEntry
    property var row: null
    property int rowIndex: -1

    implicitHeight: kvInner.implicitHeight + Style.spacing.md

    Item {
      id: kvInner
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      anchors.leftMargin: Style.space(8)
      anchors.rightMargin: Style.space(8)
      implicitHeight: Math.max(kvTitle.implicitHeight, kvValue.implicitHeight)

      Text {
        textFormat: Text.PlainText
        id: kvTitle
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        width: Style.space(74)
        text: kvEntry.row ? String(kvEntry.row.title || "") : ""
        color: root.dim
        font.family: root.fontFamily
        font.pixelSize: Style.font.bodySmall
        elide: Text.ElideRight
      }

      Text {
        textFormat: Text.PlainText
        id: kvValue
        anchors.left: kvTitle.right
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        text: kvEntry.row ? String(kvEntry.row.value || "") : ""
        color: {
          if (!kvEntry.row) return root.foreground
          if (kvEntry.row.tone === "warn") return root.urgent
          if (kvEntry.row.tone === "dim") return root.dim
          return root.foreground
        }
        font.family: root.fontFamily
        font.pixelSize: Style.font.bodySmall
        elide: Text.ElideRight
      }
    }
  }

  component NoteRow: Item {
    id: note
    property var row: null
    property int rowIndex: -1

    readonly property bool isLink: !!(note.row && note.row.link)
    readonly property bool isCopy: !!(note.row && note.row.copy)

    implicitHeight: noteText.implicitHeight + Style.spacing.lg

    Text {
      textFormat: Text.PlainText
      id: noteText
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      anchors.leftMargin: Style.space(8)
      anchors.rightMargin: Style.space(8)
      text: note.row ? String(note.row.name || "") : ""
      color: note.isLink || note.isCopy ? root.foreground : root.dim
      font.family: root.fontFamily
      font.pixelSize: Style.font.bodySmall
      wrapMode: Text.WordWrap
    }

    MouseArea {
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: note.isLink || note.isCopy ? Qt.PointingHandCursor : Qt.ArrowCursor
      readonly property bool pointed: containsMouse && root.pointerActive
      onPointedChanged: if (pointed) root.setCursor(note.rowIndex)
      onClicked: {
        root.setCursor(note.rowIndex)
        if (note.isCopy) Pve.copyToClipboard(note.row.copy, "command")
        else if (note.isLink) Pve.openUrl(note.row.link)
      }
    }
  }

  Component { id: guestComponent; GuestRow {} }
  Component { id: nodeComponent; NodeRow {} }
  Component { id: meterComponent; MeterRow {} }
  Component { id: kvComponent; KvRow {} }
  Component { id: noteComponent; NoteRow {} }
  Component { id: powerComponent; PowerRow {} }

  // The POWER section of a guest's or node's view: a button for each action it
  // offers, what is running while it runs, and the question an action asked.
  component PowerRow: Item {
    id: power
    property var row: null
    property int rowIndex: -1

    readonly property bool isNode: !!row && String(row.guestKey || "").indexOf("node/") === 0
    readonly property var guest: row && !isNode ? Pve.guestByKey(String(row.guestKey || "")) : null
    readonly property var confirm: row && Pve.powerConfirm && Pve.powerConfirm.view !== "list"
      && Pve.powerConfirm.key === row.guestKey ? Pve.powerConfirm : null

    implicitHeight: powerColumn.implicitHeight + Style.spacing.lg

    Column {
      id: powerColumn
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      anchors.leftMargin: Style.space(8)
      anchors.rightMargin: Style.space(8)
      spacing: Style.space(8)

      Text {
        textFormat: Text.PlainText
        visible: text !== ""
        width: parent.width
        wrapMode: Text.WordWrap
        text: power.row ? String(power.row.pending || "") : ""
        color: Commons.Color.accent
        font.family: root.fontFamily
        font.pixelSize: Style.font.bodySmall
      }

      Flow {
        width: parent.width
        spacing: Style.space(8)
        visible: !power.confirm

        Repeater {
          model: power.row && power.row.actions ? power.row.actions : []
          delegate: Button {
            text: modelData.label
            iconText: root.powerGlyph(modelData.id)
            tooltipText: modelData.label + "  (" + root.powerKeyFor(modelData.id) + ")"
            bordered: true
            foreground: root.foreground
            fontFamily: root.fontFamily
            fontSize: Style.font.bodySmall
            iconSize: Style.font.bodySmall
            onClicked: modelData.id === "wake" ? Pve.wakeHost() : power.isNode ? Pve.requestNodePower(modelData.id)
              : Pve.requestPower(power.guest, modelData.id, "guest")
          }
        }
      }

      Rectangle {
        visible: !!power.confirm
        width: parent.width
        height: confirmColumn.implicitHeight + Style.space(16)
        radius: Style.space(6)
        color: "transparent"
        border.width: 1
        border.color: Commons.Color.accent

        Column {
          id: confirmColumn
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.top: parent.top
          anchors.margins: Style.space(8)
          spacing: Style.space(6)

          Text {
            textFormat: Text.PlainText
            width: parent.width
            text: power.confirm ? Model.powerWords(power.confirm.action).label + " " + power.confirm.name + "?" : ""
            color: Commons.Color.accent
            font.family: root.fontFamily
            font.pixelSize: Style.font.body
            elide: Text.ElideRight
          }

          Text {
            textFormat: Text.PlainText
            width: parent.width
            text: power.confirm ? power.confirm.ask : ""
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            wrapMode: Text.WordWrap
          }

          Row {
            spacing: Style.space(8)

            Button {
              text: (power.confirm ? Model.powerWords(power.confirm.action).label : "")
                + (power.isNode ? "  y" : "  ⏎")
              active: true
              bordered: true
              foreground: root.foreground
              fontFamily: root.fontFamily
              fontSize: Style.font.bodySmall
              onClicked: Pve.confirmPower()
            }

            Button {
              text: "Cancel  esc"
              bordered: true
              foreground: root.dim
              fontFamily: root.fontFamily
              fontSize: Style.font.bodySmall
              onClicked: Pve.cancelPower()
            }
          }
        }
      }
    }
  }
}
