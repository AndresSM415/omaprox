import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// One line to type in. Deliberately not a text field, for the reason the filter
// is not one: on Qt 6.12 under Wayland a writable TextInput reads whatever
// another program offers on the clipboard, with no limit on size or time. The
// keys are taken here and the text is only ever changed at its end.
BorderSurface {
  id: entry
  // The panel this is in: its colours.
  required property var panel

  property string label: ""
  property string value: ""
  // What is drawn instead of the value, for a secret.
  property string shown: value
  property string placeholder: ""
  property bool active: false
  property bool good: false
  property int max: 253
  // Whether a space is part of it. Never in an address or a token.
  property bool spaces: false

  signal chosen()
  signal edited(string text)
  signal pasted()
  signal entered()
  signal ended()
  signal next()

  readonly property var spec: Border.controlSpec(active ? "focus" : "normal", panel.foreground, Commons.Color.accent)
  height: line.implicitHeight + 2 * Style.spacing.inputPaddingY + Border.top(spec) + Border.bottom(spec)
  color: Style.controlFill(active, area.containsMouse, panel.foreground, Commons.Color.accent)
  borderSpec: spec
  radius: Style.cornerRadius

  // What was there when the typing started is as good as selected: the first
  // key replaces it, unless it is one that goes to the end of it.
  property bool picked: false
  onActiveChanged: { picked = active && value !== ""; if (active) forceActiveFocus() }
  Component.onCompleted: if (active) forceActiveFocus()

  Keys.onPressed: function(event) {
    event.accepted = true
    var plain = !(event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier))
    if (event.key === Qt.Key_Escape) entry.ended()
    else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) entry.entered()
    else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab || event.key === Qt.Key_Down || event.key === Qt.Key_Up) entry.next()
    else if (event.key === Qt.Key_Right || event.key === Qt.Key_End || event.key === Qt.Key_Left || event.key === Qt.Key_Home) entry.picked = false
    else if (Util.editsFilter(event, entry.value)) {
      entry.edited(entry.picked ? "" : Util.editedFilter(event, entry.value))
      entry.picked = false
    }
    else if ((event.key === Qt.Key_V && event.modifiers === Qt.ControlModifier)
        || (event.key === Qt.Key_Insert && event.modifiers === Qt.ShiftModifier)) entry.pasted()
    else if (plain && event.text.length === 1 && event.text >= (entry.spaces ? " " : "!") && event.text <= "~" && (entry.picked || entry.value.length < entry.max)) {
      entry.edited((entry.picked ? "" : entry.value) + event.text)
      entry.picked = false
    }
  }

  Text {
    id: name
    textFormat: Text.PlainText
    anchors.left: parent.left
    anchors.leftMargin: Style.spacing.controlPaddingX + Border.left(entry.spec)
    anchors.verticalCenter: parent.verticalCenter
    width: entry.label === "" ? 0 : Style.space(76)
    text: (entry.good ? "✓ " : "") + entry.label
    color: entry.good ? entry.panel.foreground : entry.panel.dim
    font.family: entry.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  Rectangle {
    visible: entry.active && entry.picked
    x: line.x - 2
    anchors.verticalCenter: parent.verticalCenter
    width: Math.min(line.implicitWidth, line.width) + 4
    height: line.implicitHeight
    color: entry.panel.selectedFill
  }

  Text {
    id: line
    textFormat: Text.PlainText
    anchors.left: name.right
    anchors.right: parent.right
    anchors.rightMargin: Style.spacing.controlPaddingX + Border.right(entry.spec)
    anchors.verticalCenter: parent.verticalCenter
    text: entry.value !== "" ? entry.shown + (entry.active && !entry.picked ? "\u258f" : "") : entry.active ? "\u258f" : entry.placeholder
    color: entry.value !== "" || entry.active ? entry.panel.foreground : entry.panel.faint
    font.family: entry.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
    // Long values keep their end in view, where the typing is.
    elide: entry.active ? Text.ElideLeft : Text.ElideRight
  }

  MouseArea {
    id: area
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.IBeamCursor
    onClicked: { if (entry.active) entry.picked = false; entry.chosen() }
  }
}
