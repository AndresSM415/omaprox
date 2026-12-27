import QtQuick
import QtQuick.Shapes
import qs.Commons
import "../core/format.mjs" as Format
import "history.mjs" as Graphs

// One measure over time, on a scale of its own. The first line has a wash under
// it and the second has none, so the two are told apart without their colours,
// which are the theme's and can be close.
Item {
  id: chart
  // The panel this is in: its colours.
  required property var panel
  required property var spec
  // Where it was off, point by point (Graphs.buildCharts).
  property var off: []
  // The point the mouse is on, or -1.
  property int at: -1

  function say(value) {
    return value === null || value === undefined ? (chart.at >= 0 && chart.off[chart.at] ? "off" : "—") : chart.spec.bytes ? Format.formatBytes(value) + "/s" : Format.formatPercent(value)
  }
  function inkOf(index) { return index === 0 ? chart.panel.accent : chart.panel.foreground }
  function scaled(points) {
    return Graphs.stretches(points, chart.spec.top).map(function(run) {
      return run.map(function(p) { return Qt.point(p[0] * plot.width, 1 + p[1] * (plot.height - 2)) })
    })
  }

  implicitHeight: title.implicitHeight + Style.space(3) + plot.height

  Text {
    id: title
    textFormat: Text.PlainText
    text: chart.spec.title
    color: chart.panel.foreground
    font.family: chart.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  Row {
    anchors.right: parent.right
    anchors.verticalCenter: title.verticalCenter
    spacing: Style.space(10)
    Repeater {
      model: chart.spec.lines
      delegate: Row {
        id: figure
        required property var modelData
        required property int index
        spacing: Style.space(5)
        Rectangle {
          visible: chart.spec.lines.length > 1
          anchors.verticalCenter: parent.verticalCenter
          width: Style.space(8)
          height: 2
          color: chart.inkOf(figure.index)
        }
        Text {
          textFormat: Text.PlainText
          text: (figure.modelData.label !== "" ? figure.modelData.label + " " : "")
            + chart.say(chart.at >= 0 ? figure.modelData.points[chart.at] : Graphs.lastOf(figure.modelData.points))
          color: chart.at >= 0 ? chart.panel.foreground : chart.panel.dim
          font.family: chart.panel.fontFamily
          font.pixelSize: Style.font.caption
        }
      }
    }
    Text {
      textFormat: Text.PlainText
      text: "peak " + chart.say(chart.spec.peak)
      color: chart.panel.faint
      font.family: chart.panel.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  Item {
    id: plot
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    height: Style.space(40)

    // At least three pixels, or half an hour in a week would not be seen.
    Repeater {
      model: Graphs.offBands(chart.off)
      delegate: Rectangle {
        required property var modelData
        readonly property real wide: Math.max(3, (modelData[1] - modelData[0]) * plot.width)
        x: Math.max(0, Math.min(plot.width - wide, (modelData[0] + modelData[1]) / 2 * plot.width - wide / 2))
        width: wide
        height: plot.height
        color: chart.panel.track
      }
    }

    Rectangle { width: parent.width; height: 1; color: chart.panel.track }
    Rectangle { width: parent.width; height: 1; anchors.bottom: parent.bottom; color: chart.panel.track }

    Repeater {
      model: chart.spec.lines
      delegate: Shape {
        id: line
        required property var modelData
        required property int index
        readonly property var runs: chart.scaled(modelData.points)
        anchors.fill: parent
        preferredRendererType: Shape.CurveRenderer
        ShapePath {
          strokeWidth: -1
          fillColor: line.index === 0 ? Util.alpha(chart.inkOf(0), 0.14) : "transparent"
          PathMultiline {
            paths: line.index > 0 ? [] : line.runs.map(function(run) {
              return run.concat([Qt.point(run[run.length - 1].x, plot.height), Qt.point(run[0].x, plot.height), run[0]])
            })
          }
        }
        ShapePath {
          strokeWidth: 1.5
          strokeColor: chart.inkOf(line.index)
          fillColor: "transparent"
          capStyle: ShapePath.RoundCap
          joinStyle: ShapePath.RoundJoin
          PathMultiline { paths: line.runs }
        }
      }
    }

    // What the top of the plot stands for.
    Text {
      textFormat: Text.PlainText
      x: 1
      y: 2
      text: chart.say(chart.spec.top)
      color: chart.panel.faint
      font.family: chart.panel.fontFamily
      font.pixelSize: Math.max(8, Style.font.caption - 2)
    }

    Rectangle {
      visible: chart.at >= 0
      x: Math.round(chart.at / Math.max(1, chart.spec.lines[0].points.length - 1) * (plot.width - 1))
      width: 1
      height: parent.height
      color: chart.panel.dim
    }
  }
}
