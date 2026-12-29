import QtQuick
import qs.Commons

// A line or a paragraph of the setup page.
Text {
  // The panel this is in: its colours.
  required property var panel

  textFormat: Text.PlainText
  width: parent ? parent.width : 0
  wrapMode: Text.WordWrap
  color: panel.dim
  font.family: panel.fontFamily
  font.pixelSize: Style.font.bodySmall
}
