import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "power.mjs" as Power
import ".."

// The POWER section of a guest's or node's view: a button for each action it
// offers, what is running while it runs, and the question an action asked.
Item {
  id: power
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

  property var row: null
  property int rowIndex: -1

  readonly property bool isNode: !!row && String(row.guestKey || "").indexOf("node/") === 0
  readonly property var guest: row && !isNode ? Pve.guestByKey(String(row.guestKey || "")) : null
  readonly property var confirm: row && Pve.power.question && Pve.power.question.view !== "list"
    && Pve.power.question.key === row.guestKey ? Pve.power.question : null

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
      font.family: power.panel.fontFamily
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
          iconText: power.panel.powerGlyph(modelData.id)
          tooltipText: modelData.label + "  (" + power.panel.powerKeyFor(modelData.id) + ")"
          bordered: true
          foreground: power.panel.foreground
          fontFamily: power.panel.fontFamily
          fontSize: Style.font.bodySmall
          iconSize: Style.font.bodySmall
          onClicked: if (Date.now() - power.panel.pageAt < power.panel.settleMs) return
            else modelData.id === "wake" ? Pve.wake.turnOn() : power.isNode ? Pve.power.requestNode(modelData.id)
            : Pve.power.request(power.guest, modelData.id, "guest")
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
          text: power.confirm ? Power.powerWords(power.confirm.action).label + " " + power.confirm.name + "?" : ""
          color: Commons.Color.accent
          font.family: power.panel.fontFamily
          font.pixelSize: Style.font.body
          elide: Text.ElideRight
        }

        Text {
          textFormat: Text.PlainText
          width: parent.width
          text: power.confirm ? power.confirm.ask : ""
          color: power.panel.dim
          font.family: power.panel.fontFamily
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }

        Row {
          spacing: Style.space(8)

          Button {
            text: (power.confirm ? Power.powerWords(power.confirm.action).label : "")
              + (power.isNode ? "  y" : "  ⏎")
            active: true
            bordered: true
            foreground: power.panel.foreground
            fontFamily: power.panel.fontFamily
            fontSize: Style.font.bodySmall
            onClicked: Pve.power.confirm()
          }

          Button {
            text: "Cancel  esc"
            bordered: true
            foreground: power.panel.dim
            fontFamily: power.panel.fontFamily
            fontSize: Style.font.bodySmall
            onClicked: Pve.power.cancel()
          }
        }
      }
    }
  }
}
