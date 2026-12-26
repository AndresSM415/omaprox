import QtQuick
import qs.Commons
import qs.Ui

// The ways out of a guest's or node's page: a session on it, and its web page.
Item {
  id: open
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

  property var row: null
  property int rowIndex: -1

  implicitHeight: buttons.implicitHeight + Style.spacing.lg

  Flow {
    id: buttons
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    anchors.leftMargin: Style.space(8)
    anchors.rightMargin: Style.space(8)
    spacing: Style.space(8)

    Repeater {
      model: open.row && open.row.actions ? open.row.actions : []
      delegate: Button {
        required property var modelData
        text: modelData.label
        iconText: modelData.glyph
        tooltipText: modelData.label + "  (" + (modelData.id === "web" ? "o" : "t") + ")"
        bordered: true
        foreground: open.panel.foreground
        fontFamily: open.panel.fontFamily
        fontSize: Style.font.bodySmall
        iconSize: Style.font.bodySmall
        // Not the second half of the click that opened this page.
        onClicked: if (Date.now() - open.panel.pageAt >= open.panel.settleMs)
          modelData.id === "web" ? open.panel.openWebUi() : open.panel.openConsole()
      }
    }
  }
}
