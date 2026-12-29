import QtQuick
import qs.Commons
import qs.Commons as Commons

// One of the two things a token can be for.
Rectangle {
  id: choice
  // The panel this is in: its colours.
  required property var panel

  property string title: ""
  property string text: ""
  property bool chosen: false
  signal clicked()

  // What its own words take; the two beside each other share the taller one.
  readonly property real wanted: words.implicitHeight + Style.space(18)
  height: wanted
  radius: Style.cornerRadius
  color: chosen ? panel.selectedFill : area.containsMouse ? panel.hoverFill : "transparent"
  border.width: 1
  border.color: chosen ? Commons.Color.accent : panel.track

  Column {
    id: words
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    anchors.margins: Style.space(9)
    spacing: Style.space(3)

    Words {
      panel: choice.panel
      text: choice.title
      color: choice.chosen ? choice.panel.foreground : choice.panel.dim
      font.pixelSize: Style.font.body
    }
    Words {
      panel: choice.panel
      text: choice.text
      color: choice.chosen ? choice.panel.foreground : choice.panel.dim
      font.pixelSize: Style.font.caption
    }
  }

  MouseArea {
    id: area
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onClicked: choice.clicked()
  }
}
