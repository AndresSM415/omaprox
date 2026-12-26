import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../core/format.mjs" as Format
import "cluster.mjs" as Cluster
import "../power/power.mjs" as Power
import ".."
import "../ui"

// A guest: console button, LED, vmid, name over a status line, and the
// figures at the right edge.
Item {
  id: entry
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

  property var row: null
  property int rowIndex: -1

  readonly property bool hasConsole: !!(row && row.console !== "none")
  readonly property bool isRdp: !!(row && row.console === "rdp")
  readonly property bool isGuest: !!(row && row.vtype !== "node")
  readonly property var guest: row ? row.guest : null
  // Whether this guest's web button goes somewhere of its own or to the
  // Proxmox page for it. Both are worth a button; only one is worth saying
  // out loud.
  readonly property bool hasOwnPage: !!(entry.guest && Pve.consoles.hasWebPage(entry.guest))
  // On the row under the cursor, a guest the token may power trades its
  // figures for its power buttons, or for the question one of them asked.
  // Keyed by the guest rather than the row, so the copy under NEEDS
  // ATTENTION and the row in its own section behave as one guest.
  readonly property bool hasCursor: entry.panel.cursorActive && entry.panel.cursorIndex === entry.rowIndex
  readonly property string guestKey: entry.guest ? Cluster.guestKey(entry.guest) : ""
  readonly property bool confirming: entry.hasCursor && entry.guestKey !== ""
    && !!Pve.power.question && Pve.power.question.view === "list" && Pve.power.question.key === entry.guestKey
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

      panel: entry.panel
      anchors.verticalCenter: parent.verticalCenter
      state: entry.row ? String(entry.row.led || "stop") : "stop"
    }

    Text {
      textFormat: Text.PlainText
      id: vmidText
      anchors.verticalCenter: parent.verticalCenter
      text: entry.row && entry.row.vmid > 0 ? String(entry.row.vmid) : ""
      color: entry.panel.faint
      font.family: entry.panel.fontFamily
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
        color: entry.row && entry.row.alarming ? entry.panel.urgent
          : (entry.row && entry.row.state !== "running" ? entry.panel.dim : entry.panel.foreground)
        font.family: entry.panel.fontFamily
        font.pixelSize: Style.font.body
        elide: Text.ElideRight
      }

      Text {
        textFormat: Text.PlainText
        width: parent.width
        visible: text !== ""
        text: entry.row ? String(entry.row.detail || "") : ""
        color: entry.panel.dim
        font.family: entry.panel.fontFamily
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
        color: entry.panel.dim
        font.family: entry.panel.fontFamily
        font.pixelSize: Style.font.caption
      }
    }
  }

  MouseArea {
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    readonly property bool pointed: containsMouse && entry.panel.pointerActive
    onPointedChanged: if (pointed) entry.panel.setCursor(entry.rowIndex)
    // Left is a session on the guest and right is its page, or the other way
    // around when the leftClick setting says so. A guest that is not
    // running has only a page. While the row is asking something, a click on it
    // takes the question away and does no more: the answers have buttons.
    acceptedButtons: Qt.LeftButton | Qt.RightButton
    onClicked: function(mouse) {
      if (entry.confirming) { Pve.power.cancel(); return }
      if ((mouse.button === Qt.LeftButton) === Pve.clickOpensSession && entry.hasConsole && entry.guest) {
        if (entry.panel.aimed(entry.rowIndex)) entry.panel.openSession(entry.guest)
        return
      }
      entry.panel.setCursor(entry.rowIndex)
      entry.panel.openCursorRow()
    }
  }

  // Declared after the row-wide MouseArea so it wins the click. It says which
  // kind of session a left click opens: a console or a remote desktop. Two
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
    iconText: entry.isRdp ? Format.glyphFor("rdp") : Format.glyphFor("terminal")
    tooltipText: {
      if (!entry.row) return ""
      if (!entry.hasConsole) return entry.row.name + " is not running"
      return entry.isRdp ? "Remote desktop to " + entry.row.name
        : "Console on " + entry.row.name
    }
    foreground: entry.panel.dim
    hoverColor: entry.panel.foreground
    fontFamily: entry.panel.fontFamily
    fontSize: Style.font.bodySmall
    size: Style.space(20)
    bordered: true
    // It covers the row's own mouse area, so it highlights the row itself.
    property bool over: false
    readonly property bool pointed: over && entry.panel.pointerActive
    onPointedChanged: if (pointed) entry.panel.setCursor(entry.rowIndex)
    onHovered: function(isHovered) { over = isHovered }
    onClicked: if (entry.guest && entry.panel.aimed(entry.rowIndex)) entry.panel.openSession(entry.guest)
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
        iconText: entry.panel.powerGlyph(modelData)
        tooltipText: Power.powerWords(modelData).label + " " + (entry.row ? entry.row.name : "")
          + "  (" + entry.panel.powerKeyFor(modelData) + ")"
        foreground: entry.panel.dim
        hoverColor: entry.panel.foreground
        fontFamily: entry.panel.fontFamily
        fontSize: Style.font.bodySmall
        size: Style.space(20)
        bordered: true
        onClicked: if (entry.panel.aimed(entry.rowIndex)) Pve.power.request(entry.guest, modelData, "list")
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
      text: entry.confirming ? Power.powerWords(Pve.power.question.action).label.toLowerCase() + "?" : ""
      color: Commons.Color.accent
      font.family: entry.panel.fontFamily
      font.pixelSize: Style.font.caption
    }

    PanelActionButton {
      iconText: "\uf00c"
      tooltipText: "Confirm  (Enter)"
      foreground: Commons.Color.accent
      hoverColor: entry.panel.foreground
      fontFamily: entry.panel.fontFamily
      fontSize: Style.font.bodySmall
      size: Style.space(20)
      bordered: true
      onClicked: if (entry.panel.aimed(entry.rowIndex)) Pve.power.confirm()
    }

    PanelActionButton {
      iconText: "\uf00d"
      tooltipText: "Cancel  (Esc)"
      foreground: entry.panel.dim
      hoverColor: entry.panel.foreground
      fontFamily: entry.panel.fontFamily
      fontSize: Style.font.bodySmall
      size: Style.space(20)
      bordered: true
      onClicked: Pve.power.cancel()
    }
  }
}
