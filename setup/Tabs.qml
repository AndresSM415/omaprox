import QtQuick
import qs.Commons
import qs.Ui
import ".."

// The two halves of setup, once something is connected: before that there is
// only connecting.
Row {
  id: tabs
  // The panel this is in: its colours.
  required property var panel

  visible: Pve.configured && !Pve.setup.onlyCa
  width: parent ? parent.width : 0
  spacing: Style.space(8)

  Repeater {
    model: [{ id: "settings", label: "Settings" }, { id: "connection", label: "Connection" }]
    delegate: Rectangle {
      id: tab
      required property var modelData
      readonly property bool chosen: Pve.setup.tab === modelData.id
      width: (tabs.width - tabs.spacing) / 2
      height: label.implicitHeight + Style.space(14)
      radius: Style.cornerRadius
      color: chosen ? tabs.panel.selectedFill : area.containsMouse ? tabs.panel.hoverFill : "transparent"
      border.width: 1
      border.color: chosen ? tabs.panel.accent : tabs.panel.track

      Text {
        id: label
        textFormat: Text.PlainText
        anchors.centerIn: parent
        text: tab.modelData.label
        color: tab.chosen ? tabs.panel.foreground : tabs.panel.dim
        font.family: tabs.panel.fontFamily
        font.pixelSize: Style.font.body
      }

      MouseArea {
        id: area
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: tabs.panel.setupTab(tab.modelData.id)
      }
    }
  }
}
