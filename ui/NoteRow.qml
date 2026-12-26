import QtQuick
import qs.Commons
import ".."

Item {
  id: note
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

  property var row: null
  property int rowIndex: -1

  readonly property bool isLink: !!(note.row && note.row.link)
  readonly property bool isCopy: !!(note.row && note.row.copy)
  readonly property bool isSetup: !!(note.row && note.row.setup)

  implicitHeight: noteText.implicitHeight + Style.spacing.lg

  Text {
    textFormat: Text.PlainText
    id: noteText
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    anchors.leftMargin: Style.space(8)
    anchors.rightMargin: Style.space(8)
    text: note.row ? String(note.row.name || "") : ""
    color: note.isLink || note.isCopy || note.isSetup ? note.panel.foreground : note.panel.dim
    font.family: note.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
    wrapMode: Text.WordWrap
  }

  MouseArea {
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: note.isLink || note.isCopy || note.isSetup ? Qt.PointingHandCursor : Qt.ArrowCursor
    readonly property bool pointed: containsMouse && note.panel.pointerActive
    onPointedChanged: if (pointed) note.panel.setCursor(note.rowIndex)
    onClicked: {
      note.panel.setCursor(note.rowIndex)
      if (note.isCopy) Pve.consoles.copy(note.row.copy, "command")
      else if (note.isSetup) Pve.setup.openForCertificate()
      else if (note.isLink) Pve.consoles.openUrl(note.row.link)
    }
  }
}
