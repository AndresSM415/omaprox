import QtQuick
import qs.Commons

// One figure in the guest view: label and percentage on a line, the bar
// under it, the absolute numbers under that.
Item {
  id: meterEntry
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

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
        color: meterEntry.panel.foreground
        font.family: meterEntry.panel.fontFamily
        font.pixelSize: Style.font.body
      }

      Text {
        textFormat: Text.PlainText
        id: meterReading
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        text: meterEntry.row ? String(meterEntry.row.value || "") : ""
        color: meterEntry.row && meterEntry.row.level === "crit" ? meterEntry.panel.urgent : meterEntry.panel.foreground
        font.family: meterEntry.panel.fontFamily
        font.pixelSize: Style.font.caption
      }
    }

    Meter {

      panel: meterEntry.panel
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
      color: meterEntry.panel.dim
      font.family: meterEntry.panel.fontFamily
      font.pixelSize: Style.font.caption
      elide: Text.ElideRight
    }
  }
}
