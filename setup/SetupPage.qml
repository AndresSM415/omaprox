import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../core/address.mjs" as Address
import "setup.mjs" as Steps
import ".."
import "../ui"

// The whole of setting up, as one row of the panel: choose what the token may
// do, copy the commands, paste back what they print, connect. While connected
// it is the same page without the form, for changing what the token may do.
Item {
  id: page
  // The panel this row is in: its colours and its keys.
  required property var panel

  property var row: null
  property int rowIndex: -1

  readonly property var setup: Pve.setup

  implicitHeight: body.implicitHeight + Style.spacing.lg

  Column {
    id: body
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.leftMargin: Style.space(8)
    anchors.rightMargin: Style.space(8)
    spacing: Style.space(12)

    Tabs { panel: page.panel }

    // What the files say is wrong, when it is more than not being there yet.
    Words {
      panel: page.panel
      visible: text !== ""
      color: page.panel.urgent
      text: Pve.hostError !== "" ? Pve.hostError
        : Pve.credentialWarning !== "" ? Pve.credentialWarning
        : Pve.token !== "" || !Pve.credentialsLoaded || Pve.credentialError.indexOf("no token file") === 0 ? "" : Pve.credentialError
    }

    Words {

      panel: page.panel
      visible: !page.setup.connecting
      text: "Connected to " + Address.hostAuthority(Pve.host) + " as " + page.setup.savedId + ". "
        + (Pve.power.guestCount > 0 ? "It may power " + Pve.power.guestCount + " of " + Pve.guests.length + " guests."
          : "It can only look.")
    }

    Row {
      visible: !page.setup.onlyCa
      width: parent.width
      spacing: Style.space(8)
      Choice {
        id: look
        panel: page.panel
        width: (parent.width - parent.spacing) / 2
        height: Math.max(look.wanted, buttons.wanted)
        title: "Look only  1"
        text: "See every guest and host. The token cannot change anything."
        chosen: !page.setup.power
        onClicked: page.setup.power = false
      }
      Choice {
        id: buttons
        panel: page.panel
        width: (parent.width - parent.spacing) / 2
        height: Math.max(look.wanted, buttons.wanted)
        title: "Power buttons  2"
        text: "Also start, shut down, reboot and suspend guests."
        chosen: page.setup.power
        onClicked: page.setup.power = true
      }
    }

    // Its own choice, off until asked for: it takes every guest down with it.
    Item {
      visible: page.setup.power && !page.setup.onlyCa
      width: parent.width
      height: Math.max(hostWords.implicitHeight, hostSwitch.height)
      Words {
        panel: page.panel
        id: hostWords
        anchors.verticalCenter: parent.verticalCenter
        width: parent.width - hostSwitch.width - Style.space(10)
        text: "The Proxmox host itself too  3"
      }
      ToggleSwitch {
        id: hostSwitch
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        checked: page.setup.withHost
        foreground: page.panel.foreground
        onToggled: page.setup.withHost = !page.setup.withHost
      }
    }

    Step {

      panel: page.panel
      title: page.setup.connecting ? "1.  Run this on Proxmox, as root"
        : page.setup.power ? "To add the power buttons, run this on Proxmox, as root" : "To take the power buttons away, run this on Proxmox, as root"
      action: "Copy"
      key: "c"
      onClicked: page.panel.setupKey("c")
    }

    Rectangle {
      width: parent.width
      height: code.implicitHeight + Style.space(16)
      radius: Style.cornerRadius
      color: page.panel.track
      Words {
        panel: page.panel
        id: code
        x: Style.space(8)
        y: Style.space(8)
        width: parent.width - Style.space(16)
        text: page.setup.commands.trim()
        color: page.panel.foreground
        wrapMode: Text.Wrap
        font.pixelSize: Style.font.caption
        lineHeight: 1.25
      }
      MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: page.panel.setupKey("c") }
    }

    Words {

      panel: page.panel
      font.pixelSize: Style.font.caption
      text: "In Proxmox's web page: click your host, then Shell. Or over SSH."
        + (page.setup.connecting ? "" : " Then press Enter here to check.")
    }

    Column {
      visible: page.setup.connecting
      width: parent.width
      spacing: Style.space(8)

      Step {

        panel: page.panel
        title: "2.  Copy everything it printed, then"
        action: "Paste"
        key: "v"
        onClicked: page.panel.setupKey("v")
      }
      KeyField {
        panel: page.panel
        width: parent.width
        label: "Address"
        placeholder: "filled in when you paste, or type it"
        value: page.setup.address
        good: page.setup.addressOk
        active: page.setup.field === "address"
        onChosen: page.setup.field = "address"
        onEdited: function(text) { page.setup.address = text; page.setup.begun = true }
        onPasted: page.setup.paste()
        onEntered: page.panel.setupKey("enter")
        onEnded: page.panel.setupField("")
        onNext: page.panel.setupField("token")
      }
      KeyField {
        panel: page.panel
        width: parent.width
        label: "Token"
        placeholder: Steps.newTokenId(page.setup.tokenNumber) + "=…"
        value: page.setup.token
        shown: Steps.maskToken(page.setup.token)
        good: page.setup.tokenOk
        max: 200
        active: page.setup.field === "token"
        onChosen: page.setup.field = "token"
        onEdited: function(text) { page.setup.token = text; page.setup.begun = true }
        onPasted: page.setup.paste()
        onEntered: page.panel.setupKey("enter")
        onEnded: page.panel.setupField("")
        onNext: page.panel.setupField("address")
      }
      Words {
        panel: page.panel
        leftPadding: Style.spacing.controlPaddingX
        font.pixelSize: Style.font.caption
        color: page.setup.caOk ? page.panel.foreground : page.panel.dim
        text: page.setup.caOk ? "✓ Certificate"
          : Pve.caCertSetting !== "" ? "Certificate: checked with your caCert setting"
          : "Certificate: comes with the paste. It proves this is your Proxmox"
      }
    }

    Step {

      panel: page.panel
      title: page.setup.connecting ? "3.  Try it. It is only saved if it works" : ""
      action: page.setup.busy ? "Trying…" : page.setup.connecting ? "Connect" : "Check"
      key: page.setup.busy ? "" : "⏎"
      onClicked: page.panel.setupKey("enter")
    }

    Words {

      panel: page.panel
      visible: page.setup.note !== ""
      text: page.setup.note
      color: page.setup.trouble ? page.panel.urgent : page.panel.foreground
    }

    Step {

      panel: page.panel
      visible: !page.setup.connecting
      title: "Another Proxmox, or another token"
      action: "Start over"
      key: "n"
      onClicked: page.panel.setupKey("n")
    }
  }
}
