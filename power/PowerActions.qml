import QtQuick
import "../core"
import "../core/transport.mjs" as Transport
import "../core/format.mjs" as Format
import "../cluster/cluster.mjs" as Cluster
import "permissions.mjs" as Permissions
import "power.mjs" as Power

// What the token may do, the question an action asks, and the one action under
// way. The only part of Omaprox that asks Proxmox to change anything.
Item {
  id: power
  visible: false

  // The shared service this belongs to: the host, the token and the cluster.
  required property var service

  // What the service's watchdog ends when it hangs.
  readonly property var requests: [permReq, exactReq, askReq, powerReq, taskReq]

  // What the token may do, as GET /access/permissions answers it (see
  // Permissions.hasPrivilege). Asked after the token loads, every five minutes,
  // and after a refusal; null until then, which offers nothing.
  property var perms: null
  property double permsAt: 0

  // Proxmox's own answer for single guests, { allowed, at } by guest key. The
  // newer of this and the list above decides: the list can only guess at a
  // guest closed off with NoAccess (see Permissions.hasPrivilege).
  property var exact: ({})

  // The guests the token may power, by guest key. Empty for a read-only
  // token, which is what keeps the panel exactly as it was for one.
  readonly property var guests: {
    var out = ({})
    if (service.hostDown) return out
    for (var i = 0; i < service.guests.length; i++) {
      var key = Cluster.guestKey(service.guests[i])
      var exact = power.exact[key]
      if (exact && exact.at >= power.permsAt ? exact.allowed
          : Permissions.hasPrivilege(power.perms, service.guests[i].vmid, service.guests[i].pool || "", "VM.PowerMgmt"))
        out[key] = true
    }
    return out
  }
  readonly property int guestCount: Object.keys(power.guests).length

  // Whether the token may power the open node: Sys.PowerMgmt on its own path,
  // a separate grant from the guests'. Only ever Proxmox's exact answer, asked
  // on every refresh while the node is open.
  readonly property bool nodeAllowed: !!(!service.hostDown && service.selectedNode && power.exact[service.selectedKey] && power.exact[service.selectedKey].allowed)

  // The last action sent to a node, { key, action, uptime, at }, or null, and
  // whether the open node is still going down from it (see Power.nodeGoing).
  property var nodeSent: null
  onNodeSentChanged: nodeSent ? nodeSentTimer.restart() : nodeSentTimer.stop()
  // Given up on after ten minutes. A timer, because nothing else changes while
  // a host is down: a clock read in a binding was never read again, so a host
  // that did not come back from a reboot never offered Turn on.
  Timer { id: nodeSentTimer; interval: 600000; onTriggered: power.nodeSent = null }
  readonly property string nodeGoing: Power.nodeGoing(power.nodeSent, service.selectedNode, Date.now())

  // An action waiting for a yes: { key, action, name, view, ask, since }, or
  // null.
  property var question: null

  // A yes that comes faster than this is the gesture that asked, a double
  // click or a key bounce, and not an answer to the question.
  readonly property int confirmDelayMs: 400

  // The one action in flight: { key, action, name, node, upid, startedMs }, or
  // null. One at a time keeps every row's state readable and the answer to
  // "what is it doing" single.
  property var task: null

  // The guests that were turned off or restarted from here and when, by key, for
  // the notices: that is not news.
  property var sent: ({})

  // Which host and token requests belong to. forget() moves it on, and every
  // answer checks it, the service's own requests included, so nothing sent with one host or token is ever acted on,
  // or followed up, with another.
  property int session: 0

  Request { id: permReq; service: power.service; maxBytes: Transport.MAX_LIST_BYTES }
  Request { id: exactReq; service: power.service }
  Request { id: askReq; service: power.service }
  Request { id: powerReq; service: power.service }
  Request { id: taskReq; service: power.service }

  function fetchPermissions() {
    if (!service.credentialsLoaded || service.token === "" || service.host === "" || service.hostError !== "") return
    if (permReq.running) return
    var session = power.session
    permReq.send(Permissions.permissionsUrl(service.host), function(exitCode, text) {
      if (session !== power.session) return
      // A transport failure keeps what was known; the cluster poll is what
      // reports the connection. A refusal means nothing is offered.
      if (exitCode !== 0) return
      var response = Transport.parseResponse(text)
      power.permsAt = Date.now()
      power.perms = response.ok && response.data && typeof response.data === "object"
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
    var session = power.session
    var key = target.key
    return request.send(Permissions.permissionsUrl(service.host, target.path), function(exitCode, text, errorText) {
      if (session !== power.session) return
      if (exitCode !== 0) { done(false, service.curlFailure(exitCode, errorText)); return }
      var response = Transport.parseResponse(text)
      if (!response.ok) { done(false, response.error); return }
      var allowed = Permissions.holdsAt(response.data, target.path, target.priv)
      var next = Object.assign({}, power.exact)
      next[key] = { allowed: allowed, at: Date.now() }
      power.exact = next
      done(allowed, allowed ? "" : "the token may not power this " + (target.isNode ? "host" : "guest"))
    })
  }

  // The open guest or node is asked about on every poll, so a grant made or
  // taken away in Proxmox shows within one refresh.
  function refreshSelected() {
    if (exactReq.running || service.token === "" || service.host === "") return
    if (service.selectedNode) power.askPermission(exactReq, power.nodeTarget(service.selectedNode), function() {})
    else if (service.selectedGuest) power.askPermission(exactReq, power.guestTarget(service.selectedGuest), function() {})
  }

  // A new token, a new host or a rejected token: whatever was allowed before
  // is not known to be allowed now. An action in flight stops being watched:
  // its answer and its task belong to the old host and token, so following
  // them up would send the old task to the new host with the new token.
  function forget() {
    power.session = power.session + 1
    power.perms = null
    power.permsAt = 0
    power.exact = ({})
    power.question = null
    power.nodeSent = null
    power.sent = ({})
    if (power.task) {
      var task = power.task
      taskTimer.stop()
      power.task = null
      service.flashStatus("Stopped watching " + task.name + ": the host or token changed")
    }
  }

  function allowed(guest) {
    return !!(guest && power.guests[Cluster.guestKey(guest)])
  }

  function actionsFor(guest, view) {
    if (!power.allowed(guest) || (power.task && power.task.key === Cluster.guestKey(guest))) return []
    return Power.powerActions(guest, view === "guest" && service.guestPaused(guest), view)
  }

  // Asks for an action. Only one the guest offers in that view is accepted.
  // One that cannot lose work runs at once; the rest wait as `question` for
  // confirm(), which Enter or the confirm button calls.
  function request(guest, action, view) {
    if (!guest || power.actionsFor(guest, view).indexOf(action) < 0) return
    if (power.task) {
      service.flashStatus("Wait: " + power.task.name + " is " + Power.powerWords(power.task.action).doing)
      return
    }
    if (Power.powerNeedsConfirm(action)) {
      power.question = { key: Cluster.guestKey(guest), action: action, name: guest.name, view: view,
                         ask: Power.powerWords(action).ask, since: Date.now() }
      return
    }
    power.question = null
    power.run(guest, action)
  }

  function nodeActions() {
    return power.nodeAllowed && power.nodeGoing === "" && !(power.task && power.task.key === service.selectedKey)
      ? Power.nodePowerActions(service.selectedNode) : []
  }

  // The open node's own reboot and shut down. Both always ask.
  function requestNode(action) {
    var node = service.selectedNode
    if (!node || power.nodeActions().indexOf(action) < 0) return
    if (power.task) {
      service.flashStatus("Wait: " + power.task.name + " is " + Power.powerWords(power.task.action).doing)
      return
    }
    power.question = { key: service.selectedKey, action: action, name: node.name, view: "node",
                       ask: Power.nodeQuestion(action, node, service.guests,
                         !!service.wake.entry && service.wake.entry.name === node.name), since: Date.now() }
  }

  function confirm() {
    var pending = power.question
    if (!pending || Date.now() - pending.since < power.confirmDelayMs) return
    power.question = null
    if (pending.view === "node") {
      if (service.selectedNode && service.selectedKey === pending.key && power.nodeActions().indexOf(pending.action) >= 0)
        power.start(power.nodeTarget(service.selectedNode), pending.action,
          Power.nodePowerUrl(service.host, service.selectedNode.name, pending.action), Power.nodePowerBody(pending.action))
      return
    }
    var guest = service.guestByKey(pending.key)
    // Checked again: the guest may have changed state while the question sat.
    if (guest && power.actionsFor(guest, pending.view).indexOf(pending.action) >= 0)
      power.run(guest, pending.action)
  }

  function cancel() {
    power.question = null
  }

  function run(guest, action) {
    power.start(power.guestTarget(guest), action,
      Power.powerUrl(service.host, guest.node, guest.type, guest.vmid, action), "")
  }

  function start(target, action, url, body) {
    if (url === "" || askReq.running || powerReq.running || power.task) return
    var task = { key: target.key, action: action, name: target.name, node: target.node,
                 isNode: target.isNode, uptime: target.uptime, upid: "", startedMs: Date.now() }
    power.task = task
    // The list may have guessed, and a grant may have gone since: nothing is
    // sent until Proxmox has said yes for this guest or node.
    var asked = power.askPermission(askReq, target, function(allowed, reason) {
      if (power.task !== task) return
      if (allowed) power.send(url, body, task)
      else power.finish(false, reason)
    })
    if (!asked) power.task = null
  }

  function send(url, body, task) {
    var session = power.session
    var sent = powerReq.send(url, function(exitCode, text, errorText) {
      if (session !== power.session) return
      if (exitCode !== 0) { power.finish(false, service.curlFailure(exitCode, errorText)); return }
      var response = Transport.parseResponse(text)
      if (!response.ok) {
        // Refused: what the token may do has changed, or was misread. Ask
        // again rather than keep offering it.
        if (response.status === 403) { power.permsAt = 0; power.fetchPermissions() }
        power.finish(false, response.error)
        return
      }
      // A node goes down on its own, two seconds later, with no task to follow.
      if (task.isNode) {
        power.nodeSent = { key: task.key, action: task.action, uptime: task.uptime, at: Date.now() }
        power.finish(true, "")
        return
      }
      var upid = Format.textOf(response.data)
      if (upid === "") { power.finish(true, ""); return }
      if (!Power.validUpid(upid, task.node)) {
        power.finish(false, "Proxmox answered with a task id that is not one, so it is not followed")
        return
      }
      power.task = { key: task.key, action: task.action, name: task.name,
                     node: task.node, upid: upid, startedMs: task.startedMs }
      taskTimer.start()
    }, "POST", body)
    if (!sent) { power.task = null; return }
    if (task.action !== "start" && task.action !== "resume")
      power.sent = Object.assign({}, power.sent, { [task.key]: Date.now() })
  }

  // The action's task, polled until Proxmox says it has stopped. A shutdown
  // can take as long as the guest does to close its programs, so the cap is
  // generous; past it the panel stops watching, not Proxmox.
  function pollTask() {
    var task = power.task
    if (!task || task.upid === "") { taskTimer.stop(); return }
    if (Date.now() - task.startedMs > 600000) {
      power.finish(false, "still running after 10 minutes — see Proxmox")
      return
    }
    if (taskReq.running) return
    var session = power.session
    taskReq.send(Power.taskStatusUrl(service.host, task.node, task.upid), function(exitCode, text) {
      if (session !== power.session || power.task !== task) return
      if (exitCode !== 0) return
      var response = Transport.parseResponse(text)
      if (!response.ok || !response.data || Format.textOf(response.data.status) !== "stopped") return
      var exit = Format.cleanText(response.data.exitstatus)
      power.finish(exit === "OK" || exit.indexOf("WARNINGS") === 0, exit)
    })
  }

  Timer {
    id: taskTimer
    interval: 1500
    repeat: true
    onTriggered: power.pollTask()
  }

  function finish(ok, message) {
    var task = power.task
    taskTimer.stop()
    power.task = null
    if (task) {
      service.flashStatus(!ok ? task.name + ": " + (message || "failed")
        : task.isNode ? task.name + " is " + Power.powerWords(task.action).doing
        : task.name + " " + Power.powerWords(task.action).done)
    }
    service.refresh()
    if (service.selectedKey !== "") service.refreshSelectedStatus()
  }
}
