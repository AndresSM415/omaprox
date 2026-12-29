import QtQuick
import Quickshell
import Quickshell.Io
import "../core/address.mjs" as Address
import "../cluster/cluster.mjs" as Cluster
import "console.mjs" as Console
import "web.mjs" as Web

// Opening things: a console, a remote desktop, a web page, the clipboard.
// Nothing here asks Proxmox for anything.
Item {
  id: consoles
  visible: false

  // The shared service this belongs to: the host, the token and the cluster.
  required property var service

  property bool rdpAvailable: true
  // The key of a guest whose remote desktop waits for the check below.
  property string rdpWaiting: ""

  // A shell on the node itself. Same helper as a guest console, so the
  // one-time SSH key offer covers this too.
  // Both console openers return whether something was launched, so the panel
  // closes only then. A refusal (not running, no FreeRDP, a cluster value that
  // is not a plain name) is said in the status line, which closing the panel
  // would hide, leaving a key that seemed to do nothing.
  function openNode(node) {
    if (!node) return false
    // On a cluster the node has to be addressed by its own name; on a single
    // node the API host is the same machine and is known to resolve, which a
    // name like `pve` frequently does not.
    var target = service.nodes.length > 1 ? node.name : Address.hostAuthority(service.host)
    var problem = Console.consoleValueError({ node: node.name, host: Address.hostAuthority(service.host) })
    if (problem !== "") { service.flashStatus(problem); return false }
    consoles.runInTerminal('"$@"', [service.helperPath("omaprox-ssh"), service.nodeSshUser, target],
      node.name + "  ·  node")
    service.flashStatus("Console: " + node.name)
    return true
  }

  function openGuest(guest) {
    if (!guest) return false
    if (guest.status !== "running") {
      service.flashStatus(guest.name + " is not running")
      return false
    }

    var key = Cluster.guestKey(guest)
    var config = service.configs[key] || null
    var resolved = Console.resolveAddress(guest, config, service.agentAddresses[key] || "",
      service.addressOverrides, service.resolvedAddresses, service.serverKey)
    var address = resolved.address
    var name = Console.consoleName(guest)
    var values = {
      vmid: guest.vmid, name: name, node: guest.node, address: address,
      // The bare address the API is reached on, for setups whose node names do
      // not resolve. Correct for a single node; on a cluster it is whichever
      // node you pointed the plugin at, which is why the default still uses
      // {node}.
      host: Address.hostAuthority(service.host),
      nodeUser: service.nodeSshUser, guestUser: service.guestSshUser, rdpUser: service.rdpUser
    }

    // The window title names the guest, so a screen full of consoles is
    // tellable apart at a glance and in the window switcher.
    var title = guest.name + "  ·  " + (guest.type === "lxc" ? "LXC " : "VM ") + guest.vmid

    // Every value the cluster supplied is checked before anything launches,
    // template or not: the terminal is started through uwsm-app, which hands
    // its arguments to systemd, and systemd substitutes ${VAR} and $$ in them
    // whatever their shell quoting. A plain name, id or address has neither.
    var problem = Console.consoleValueError(values)
    if (problem !== "") { service.flashStatus(problem); return false }

    if (guest.type === "lxc") {
      var lxcTemplate = String(service.setting("lxcConsoleCommand", "") || "").trim()
      var lxcCommand
      if (lxcTemplate !== "") {
        lxcCommand = { script: Console.renderCommand(lxcTemplate, values).script, args: [] }
      } else {
        // `pct enter` has to run on the node the container is on, so a cluster
        // must address the node by name and needs those names to resolve. A
        // single-node setup has no such constraint and the API host is known to
        // be reachable — which matters because a node name like `pve` usually
        // resolves to nothing at all.
        var lxcHost = service.nodes.length > 1 ? guest.node : Address.hostAuthority(service.host)
        // --vmid/--guess carry the container's own identity even though the
        // connection targets its node: the helper needs them to ask for, and
        // file, a web page against the container rather than against the node
        // every container on it shares.
        lxcCommand = { script: '"$@"', args: [
          service.helperPath("omaprox-ssh"), "--server", service.serverKey, "--vmid", String(guest.vmid), "--guess", name,
          "--", service.nodeSshUser, lxcHost, "pct", "enter", String(guest.vmid)
        ] }
      }
      consoles.runInTerminal(lxcCommand.script, lxcCommand.args, title)
      service.flashStatus("Console: " + guest.name)
      return true
    }

    if (config && config.windows) {
      var rdpTemplate = String(service.setting("rdpCommand", "") || "").trim()
      if (rdpTemplate === "") {
        // Missing the last time it was looked for. Looked for again before
        // saying so: it may have been installed since. (Your own rdpCommand
        // may start something else entirely, so it is not asked about.)
        if (!consoles.rdpAvailable) {
          consoles.rdpWaiting = key
          rdpProbe.running = true
          return false
        }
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
        Quickshell.execDetached([service.helperPath("omaprox-rdp"), "--server", service.serverKey, "--vmid", String(guest.vmid)]
          .concat(service.rdpUser !== "" ? ["--user", service.rdpUser] : [])
          .concat(["--", resolved.known ? address : "", name]))
        service.flashStatus(resolved.known ? "RDP: " + address : "RDP: " + guest.name + " — resolving address")
        return true
      }

      // A hand-written rdpCommand runs in a terminal, because whatever it does
      // about credentials it will need somewhere to ask — that was the bug that
      // made a detached xfreerdp look like a button that did nothing.
      consoles.runInTerminal(Console.renderCommand(rdpTemplate, values).script, [], title)
      service.flashStatus("RDP: " + address)
      return true
    }

    var vmTemplate = String(service.setting("vmConsoleCommand", "") || "").trim()
    var vmCommand = vmTemplate !== ""
      ? { script: Console.renderCommand(vmTemplate, values).script, args: [] }
      // This one runs in a terminal already (unlike the RDP path above), so
      // there is no no-tty relaunch to arrange — an unresolved address is
      // simply asked for inline, the same terminal the console itself opens
      // in.
      : { script: '"$@"', args: [
          service.helperPath("omaprox-ssh"), "--server", service.serverKey, "--vmid", String(guest.vmid), "--guess", name,
          "--", service.guestSshUser, resolved.known ? address : ""
        ] }
    consoles.runInTerminal(vmCommand.script, vmCommand.args, title)
    service.flashStatus("Console: " + guest.name)
    return true
  }

  // "Restore the prompts": drop whatever a console helper resolved or saved
  // for this guest, so the next connection asks from scratch instead of
  // reusing an address or password that turned out to be wrong. Only QEMU
  // guests have anything to forget — a container's console always targets
  // its node, never the guest itself, so there is no per-guest address or
  // credential riding on it.
  function forget(guest) {
    if (!guest) return
    if (forgetReq.running) return
    var key = Cluster.guestKey(guest)
    var config = service.configs[key] || null
    var resolved = Console.resolveAddress(guest, config, service.agentAddresses[key] || "",
      service.addressOverrides, service.resolvedAddresses, service.serverKey)
    // The address is handed over only for a VM, and only when something
    // actually resolved one. It is the key the keyring entry is filed under: a
    // container has no saved password to clear, and an unresolved address is
    // the guest's own *name*, so passing it would aim `secret-tool clear` at
    // whatever else on the network answers to that name.
    forgetReq.command = guest.type === "qemu" && resolved.known
      ? [service.helperPath("omaprox-forget"), service.serverKey, String(guest.vmid), resolved.address]
      : [service.helperPath("omaprox-forget"), service.serverKey, String(guest.vmid)]
    forgetReq.running = true
  }

  // No status line on the way out. The guest view already shows the result in
  // the rows themselves — the address falls back to the guest's name, the web
  // page falls back to the Proxmox one — and a banner announcing what is
  // visible two lines below it is a second copy of the same news. The stores
  // are watched, so those rows update on their own.
  Process { id: forgetReq }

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

  // Checked at startup, and again when the button is pressed and it was missing,
  // so a missing freerdp is reported rather than nothing happening at all.
  Process {
    id: rdpProbe
    // The one name bin/omaprox-rdp starts: FreeRDP 2's `xfreerdp` is not it.
    command: ["bash", "-lc", "command -v xfreerdp3 >/dev/null 2>&1"]
    running: true
    onExited: function(exitCode) {
      var guest = service.guestByKey(consoles.rdpWaiting)
      consoles.rdpWaiting = ""
      consoles.rdpAvailable = exitCode === 0
      if (!guest) return
      if (consoles.rdpAvailable) consoles.openGuest(guest)
      else service.flashStatus("xfreerdp3 is not installed — install freerdp to open Windows guests")
    }
  }

  // Where a guest's web button goes: the page answered at the console prompt
  // if it has one, and its page in the Proxmox UI otherwise.
  function webUrl(guest) {
    if (!guest) return ""
    return Web.guestWebUrl(service.host, guest, service.webPages[Console.storeKey(service.serverKey, guest)] || "")
  }

  function hasWebPage(guest) {
    if (!guest) return false
    return Web.normalizeWebUrl(service.webPages[Console.storeKey(service.serverKey, guest)] || "") !== ""
  }

  function openGuestPage(guest) {
    if (!guest) return
    var url = consoles.webUrl(guest)
    if (url === "") return
    consoles.openUrl(url)
  }

  function openNodePage(node) {
    if (!node || service.host === "") return
    consoles.openUrl(Web.webUiNodeUrl(service.host, node))
  }

  function openStoragePage(node, storage) {
    if (service.host !== "") consoles.openUrl(Web.webUiStorageUrl(service.host, node, storage))
  }

  function openUrl(url) {
    if (!url) return
    Quickshell.execDetached(["omarchy-launch-browser", String(url)])
  }

  function copy(value, label) {
    var text = String(value || "")
    if (text === "") return
    clipboard.payload = text
    clipboard.stdinEnabled = true
    clipboard.running = true
    service.flashStatus("Copied " + (label || "value"))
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
}
