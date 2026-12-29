import QtQuick
import qs.Commons

// The status light. A filled disc for running, a hollow ring for stopped, a
// dimmed disc for held, and `urgent` for anything wrong — form first, colour
// only where the theme guarantees one.
Item {
  id: led
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

  property string state: "stop"
  readonly property color tint: led.panel.ledColor(led.state)
  readonly property bool hollow: led.state === "stop"

  implicitWidth: Style.space(8)
  implicitHeight: Style.space(8)

  Rectangle {
    anchors.centerIn: parent
    width: Style.space(7)
    height: width
    radius: width / 2
    color: led.hollow ? "transparent" : led.tint
    border.width: led.hollow ? Math.max(1, Style.space(1)) : 0
    border.color: led.tint
  }

  // A soft halo, only on the two states that mean "look at me". At 7px a
  // second ring is the difference between a lit indicator and a printed dot.
  Rectangle {
    visible: led.state === "run" || led.state === "crit"
    anchors.centerIn: parent
    width: Style.space(12)
    height: width
    radius: width / 2
    color: "transparent"
    border.width: Math.max(1, Style.space(1))
    border.color: Util.alpha(led.tint, 0.22)
  }
}
