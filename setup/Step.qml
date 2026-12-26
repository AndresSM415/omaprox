import QtQuick
import qs.Commons
import qs.Ui

// What to do next, and the button that does it with the key that does the same.
Item {
  id: step
  // The panel this is in: its colours.
  required property var panel

  property string title: ""
  property string action: ""
  property string key: ""
  signal clicked()

  width: parent ? parent.width : 0
  height: Math.max(words.implicitHeight, press.implicitHeight)

  Words {
    id: words
    panel: step.panel
    anchors.verticalCenter: parent.verticalCenter
    width: parent.width - press.width - Style.space(10)
    text: step.title
    color: step.panel.foreground
  }

  Button {
    id: press
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    text: step.action + (step.key !== "" ? "  " + step.key : "")
    bordered: true
    foreground: step.panel.foreground
    fontFamily: step.panel.fontFamily
    fontSize: Style.font.bodySmall
    onClicked: step.clicked()
  }
}
