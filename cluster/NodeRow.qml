import QtQuick
import qs.Commons
import "../ui"

// A node: name and hardware on the title line, then a labelled meter each
// for CPU and memory. Two meters rather than one, because the number that
// matters is usually memory and a single unlabelled bar never said which.
Item {
  id: nodeEntry
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

  property var row: null
  property int rowIndex: -1

  implicitHeight: nodeInner.implicitHeight + Style.spacing.lg

  Column {
    id: nodeInner
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    anchors.leftMargin: Style.space(8)
    anchors.rightMargin: Style.space(8)
    spacing: Style.space(5)

    Item {
      width: parent.width
      implicitHeight: Math.max(nodeName.implicitHeight, nodeDetail.implicitHeight)

      Text {
        textFormat: Text.PlainText
        id: nodeName
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        text: nodeEntry.row ? String(nodeEntry.row.name || "") : ""
        color: nodeEntry.row && nodeEntry.row.alarming ? nodeEntry.panel.urgent : nodeEntry.panel.foreground
        font.family: nodeEntry.panel.fontFamily
        font.pixelSize: Style.font.body
      }

      Text {
        textFormat: Text.PlainText
        id: nodeDetail
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        text: nodeEntry.row ? String(nodeEntry.row.detail || "") : ""
        color: nodeEntry.panel.dim
        font.family: nodeEntry.panel.fontFamily
        font.pixelSize: Style.font.caption
      }
    }

    // Count-driven, not array-driven. `row.meters` is a fresh array on
    // every poll, and binding the Repeater to it destroyed and recreated
    // these rows each refresh — visible as flicker on the node lines. The
    // count (always cpu + mem) never changes, so the delegates persist and
    // simply re-read their figures through `meter` when the row updates.
    Repeater {
      // EXPERIMENT: literal count to isolate whether the length binding
      // transiently evaluates to 0 during a rowData swap.
      model: 2

      Row {
        id: meterRowSlot
        objectName: "omaprox-meter-row"
        required property int index
        readonly property var meter: nodeEntry.row && nodeEntry.row.meters
          ? nodeEntry.row.meters[meterRowSlot.index] : null

        width: nodeInner.width
        spacing: Style.space(8)

        Text {
          textFormat: Text.PlainText
          id: meterLabel
          anchors.verticalCenter: parent.verticalCenter
          text: String(meterRowSlot.meter && meterRowSlot.meter.label || "").toUpperCase()
          color: nodeEntry.panel.faint
          font.family: nodeEntry.panel.fontFamily
          font.pixelSize: Style.font.caption
          font.letterSpacing: 0.8
          width: Style.space(24)
        }

        Meter {

          panel: nodeEntry.panel
          anchors.verticalCenter: parent.verticalCenter
          width: parent.width - meterLabel.width - meterValue.width - Style.space(16)
          mkey: String(meterRowSlot.meter && meterRowSlot.meter.key || "")
          percent: Number(meterRowSlot.meter && meterRowSlot.meter.percent) || 0
          level: String(meterRowSlot.meter && meterRowSlot.meter.level || "ok")
        }

        Text {
          textFormat: Text.PlainText
          id: meterValue
          anchors.verticalCenter: parent.verticalCenter
          text: String(meterRowSlot.meter && meterRowSlot.meter.text || "")
          color: nodeEntry.panel.dim
          font.family: nodeEntry.panel.fontFamily
          font.pixelSize: Style.font.caption
          width: Style.space(58)
          horizontalAlignment: Text.AlignRight
        }
      }
    }
  }

  // The whole row opens the node's page, and a right click its shell, the way
  // a guest's does.
  MouseArea {
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    readonly property bool pointed: containsMouse && nodeEntry.panel.pointerActive
    onPointedChanged: if (pointed) nodeEntry.panel.setCursor(nodeEntry.rowIndex)
    acceptedButtons: Qt.LeftButton | Qt.RightButton
    onClicked: function(mouse) {
      if (mouse.button === Qt.RightButton) { nodeEntry.panel.rightClicked(nodeEntry.rowIndex); return }
      nodeEntry.panel.setCursor(nodeEntry.rowIndex)
      nodeEntry.panel.openCursorRow()
    }
  }
}
