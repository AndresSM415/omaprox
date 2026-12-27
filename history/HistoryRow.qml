import QtQuick
import qs.Commons
import qs.Ui
import ".."
import "../cluster/health.mjs" as Health
import "history.mjs" as Graphs

// The graphs of a guest or node, and the choice of how far they go back.
Item {
  id: entry
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

  property var row: null
  property int rowIndex: -1

  // The answer for this page, also while the one for another range is on its
  // way: it stays, dimmed, so that nothing jumps.
  readonly property var shown: Pve.history.shown && Pve.history.shown.key === Pve.selectedKey ? Pve.history.shown : null
  readonly property var charts: shown ? shown.charts : []
  readonly property int points: charts.length > 0 ? charts[0].lines[0].points.length : 0
  readonly property int at: area.containsMouse && points > 0
    ? Math.max(0, Math.min(points - 1, Math.round(area.mouseX / Math.max(1, area.width) * (points - 1)))) : -1

  // The time the mouse is on. A point stands for the time up to it, which is a
  // minute in an hour's graph and an hour in a week's.
  function when() {
    if (at < 0 || !shown) return ""
    var to = (shown.end - (points - 1 - at) * shown.step) * 1000, long = shown.step >= 300
    var from = new Date(long ? to - shown.step * 1000 : to)
    return Qt.formatDateTime(from, shown.range === "Week" ? "ddd d MMM, HH:mm" : "ddd HH:mm")
      + (long ? "\u2013" + Qt.formatDateTime(new Date(to), "HH:mm") : "")
      + (!shown.off[at] ? "" : charts[0].lines[0].points[at] === null ? "  ·  off" : "  ·  partly off")
  }

  implicitHeight: body.implicitHeight + Style.spacing.lg
  // The rest of the page moves with it, its power buttons too.
  onImplicitHeightChanged: entry.panel.rowsMoved()

  Column {
    id: body
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.leftMargin: Style.space(8)
    anchors.rightMargin: Style.space(8)
    anchors.verticalCenter: parent.verticalCenter
    spacing: Style.space(8)

    Row {
      spacing: Style.space(4)
      Repeater {
        model: Graphs.RANGE_NAMES
        delegate: Button {
          required property string modelData
          text: modelData.toLowerCase()
          tooltipText: "The last " + modelData.toLowerCase() + "  (g)"
          bordered: true
          selected: Pve.history.range === modelData
          foreground: entry.panel.foreground
          fontFamily: entry.panel.fontFamily
          fontSize: Style.font.caption
          horizontalPadding: Style.space(8)
          verticalPadding: Style.space(2)
          onClicked: Pve.history.range = modelData
        }
      }
    }

    Item {
      width: parent.width
      // As high as it is going to be, before there is anything to draw. One that
      // is off may have nothing: room for that would close under the mouse, and
      // bring Start to it. If it has something, the page moves away instead.
      readonly property bool off: !!Pve.selectedGuest && Pve.selectedGuest.status !== "running"
      height: entry.charts.length > 0 ? drawn.implicitHeight : off || entry.shown || Pve.history.problem !== "" ? nothing.implicitHeight
        : (Graphs.chartCount(Pve.graphs) - (Pve.selectedGuest && !Health.memoryReported(Pve.selectedGuest) ? 1 : 0)) * (nothing.implicitHeight + Style.space(3 + 40 + 10)) + from.implicitHeight

      Text {
        id: nothing
        visible: entry.charts.length === 0
        textFormat: Text.PlainText
        width: parent.width
        wrapMode: Text.Wrap
        text: Pve.history.problem !== "" ? Pve.history.problem : entry.shown ? "Nothing was recorded in this time" : "Loading…"
        color: entry.panel.dim
        font.family: entry.panel.fontFamily
        font.pixelSize: Style.font.bodySmall
      }

      Column {
        id: drawn
        width: parent.width
        spacing: Style.space(10)
        opacity: Pve.history.current ? 1 : 0.45

        Repeater {
          model: entry.charts
          delegate: Chart {
            required property var modelData
            panel: entry.panel
            spec: modelData
            width: drawn.width
            off: entry.shown ? entry.shown.off : []
            at: entry.at
          }
        }

        Item {
          visible: entry.charts.length > 0
          width: parent.width
          height: from.implicitHeight
          Text {
            id: from
            textFormat: Text.PlainText
            text: entry.shown && Graphs.RANGES[entry.shown.range] ? Graphs.RANGES[entry.shown.range].from : ""
            color: entry.panel.faint
            font.family: entry.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
          Text {
            visible: entry.at >= 0
            anchors.horizontalCenter: parent.horizontalCenter
            textFormat: Text.PlainText
            text: entry.when()
            color: entry.panel.foreground
            font.family: entry.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
          Text {
            anchors.right: parent.right
            textFormat: Text.PlainText
            text: "now"
            color: entry.panel.faint
            font.family: entry.panel.fontFamily
            font.pixelSize: Style.font.caption
          }
        }
      }

      MouseArea {
        id: area
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.NoButton
      }
    }
  }
}
