import QtQuick
import qs.Commons
import ".."

// A thin meter. Shared by node rows and the guest view so a bar means the
// same thing wherever it appears.
// With smoothMeters on, a bar glides between figures. Meters whose
// delegates survive a poll (the guest view) glide through the Behavior;
// meters rebuilt every poll (node rows) seed from meterValues so the new
// delegate resumes from where the old one was drawn and glides from there.
// Off draws straight at each new value, no animation in either place.
Item {
  id: meter
  // The panel this row is in: its colours, its cursor and its keys.
  required property var panel

  property real percent: 0
  property string level: "ok"
  // Stable identity across polls — without it there is nothing to remember.
  property string mkey: ""

  readonly property real target: Util.clamp(Number(percent) || 0, 0, 1)
  property real fill: 0
  property bool seeded: false
  property string seededKey: ""

  implicitHeight: Math.max(Style.space(4), Math.round(Style.spacing.controlHeight * 0.14))

  Rectangle {
    id: meterTrack
    anchors.fill: parent
    radius: height / 2
    color: meter.panel.track
  }

  Rectangle {
    anchors.left: meterTrack.left
    anchors.verticalCenter: meterTrack.verticalCenter
    height: meterTrack.height
    radius: meterTrack.radius
    width: meterTrack.width * meter.fill
    objectName: "omaprox-meter-fill"
    // Warn is the same colour at reduced strength rather than a second hue,
    // so a filling meter reads as "on the way there" instead of as a
    // different kind of problem.
    color: meter.level === "crit" ? meter.panel.urgent
      : (meter.level === "warn" ? Util.alpha(meter.panel.urgent, 0.75) : meter.panel.foreground)
  }

  // Only animates once the bar has been seeded, so the jump to the
  // remembered level on creation is instant and invisible.
  Behavior on fill {
    enabled: Pve.smoothMeters && meter.seeded
    NumberAnimation { duration: 220; easing.type: Easing.OutCubic }
  }
  function reseed() {
    if (meter.mkey === "" || meter.mkey === meter.seededKey) return
    meter.seededKey = meter.mkey
    var remembered = meter.panel.meterValues[meter.mkey]
    var start = remembered !== undefined ? remembered : meter.target
    meter.seeded = false
    meter.fill = start
    meter.seeded = true
    meter.fill = meter.target
  }

  // The guest-view meters sit behind a Loader whose `item.row` lands one
  // beat after construction, so percent/mkey read placeholders first; defer
  // until the cascade settles or the seed locks fill at zero.
  onMkeyChanged: Qt.callLater(reseed)
  Component.onCompleted: Qt.callLater(reseed)

  // Ordinary updates once seeded to this key: glide. Guarded so a target
  // arriving before the deferred seed cannot jump ahead of it.
  onTargetChanged: if (meter.seeded && meter.mkey === meter.seededKey) meter.fill = meter.target

  // Recorded continuously rather than only at rest, so a delegate torn down
  // mid-glide is replaced by one resuming from the same place.
  onFillChanged: if (meter.mkey !== "") meter.panel.meterValues[meter.mkey] = meter.fill
}
