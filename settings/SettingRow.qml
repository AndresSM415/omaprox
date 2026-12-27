import QtQuick
import qs.Commons
import qs.Ui
import "settings.mjs" as Settings
import ".."
import "../ui"

// One setting: what it is called, and what it can be.
Item {
  id: entry
  // The panel this is in: its colours, and what saves a setting.
  required property var panel
  required property var def

  readonly property var now: Settings.current(def, Pve.settings)
  readonly property bool here: Pve.setup.settingKey === def.key
  readonly property bool typing: Pve.setup.field === def.key
  // By the keys. The mouse is on what it points at, which is in view.
  onHereChanged: if (here && !entry.panel.pointerActive) entry.panel.showItem(entry)

  width: parent ? parent.width : 0
  height: Style.space(32)

  Rectangle {
    anchors.fill: parent
    radius: Style.cornerRadius
    color: entry.here ? entry.panel.hoverFill : "transparent"
  }

  // Under the controls, so that they win the click.
  MouseArea {
    anchors.fill: parent
    hoverEnabled: true
    onEntered: if (Pve.setup.field === "" && entry.panel.pointerActive) Pve.setup.settingKey = entry.def.key
    onClicked: { Pve.setup.settingKey = entry.def.key; if (entry.def.kind !== "pick") entry.panel.settingEnter() }
  }

  Text {
    textFormat: Text.PlainText
    anchors.left: parent.left
    anchors.leftMargin: Style.space(8)
    anchors.right: control.left
    anchors.rightMargin: Style.space(8)
    anchors.verticalCenter: parent.verticalCenter
    text: entry.def.label
    elide: Text.ElideRight
    color: entry.panel.foreground
    font.family: entry.panel.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  Loader {
    id: control
    anchors.right: parent.right
    anchors.rightMargin: Style.space(8)
    anchors.verticalCenter: parent.verticalCenter
    sourceComponent: entry.def.kind === "pick" ? pick : entry.def.kind === "switch" ? flip : name
  }

  Component {
    id: pick
    Row {
      spacing: Style.space(4)
      Repeater {
        model: Settings.choices(entry.def, entry.now)
        delegate: Button {
          required property var modelData
          text: modelData.label
          bordered: true
          selected: modelData.value === String(entry.now)
          foreground: entry.panel.foreground
          fontFamily: entry.panel.fontFamily
          fontSize: Style.font.bodySmall
          horizontalPadding: Style.space(8)
          verticalPadding: Style.space(3)
          onClicked: {
            Pve.setup.settingKey = entry.def.key
            entry.panel.saveSetting(entry.def, typeof entry.now === "number" ? Number(modelData.value) : modelData.value)
          }
        }
      }
    }
  }

  Component {
    id: flip
    ToggleSwitch {
      checked: entry.now === true
      foreground: entry.panel.foreground
      cursorRing: false
      onToggled: { Pve.setup.settingKey = entry.def.key; entry.panel.saveSetting(entry.def, !entry.now) }
    }
  }

  Component {
    id: name
    KeyField {
      panel: entry.panel
      width: Style.space(150)
      max: 64
      spaces: !!entry.def.spaces
      placeholder: entry.def.empty || ""
      value: entry.typing ? Pve.setup.draft : String(entry.now)
      active: entry.typing
      onChosen: { Pve.setup.settingKey = entry.def.key; if (!entry.typing) entry.panel.settingEnter() }
      onEdited: function(text) { Pve.setup.draft = text }
      onEntered: entry.panel.settingEnter()
      onEnded: entry.panel.setupField("")
      onNext: entry.panel.settingEnter()
    }
  }
}
