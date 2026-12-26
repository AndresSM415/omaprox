import QtQuick
import qs.Commons

// A fact: label left, value right. One line, because these are things you
// read once and none of them deserve two.
Item {
  id: kvEntry
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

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
      color: kvEntry.panel.dim
      font.family: kvEntry.panel.fontFamily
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
        if (!kvEntry.row) return kvEntry.panel.foreground
        if (kvEntry.row.tone === "warn") return kvEntry.panel.urgent
        if (kvEntry.row.tone === "dim") return kvEntry.panel.dim
        return kvEntry.panel.foreground
      }
      font.family: kvEntry.panel.fontFamily
      font.pixelSize: Style.font.bodySmall
      elide: Text.ElideRight
    }
  }
}
