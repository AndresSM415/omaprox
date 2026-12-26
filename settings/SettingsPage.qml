import QtQuick
import qs.Commons
import "settings.mjs" as Settings
import ".."
import "../setup"

// The settings, each with every value it can have in view. A change is saved as
// it is made.
Item {
  id: page
  // The panel this row is in: its colours and its keys.
  required property var panel

  property var row: null
  property int rowIndex: -1

  readonly property string own: Settings.ownCommands(Pve.settings)

  implicitHeight: body.implicitHeight + Style.spacing.lg

  Column {
    id: body
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.leftMargin: Style.space(8)
    anchors.rightMargin: Style.space(8)
    spacing: Style.space(12)

    Tabs { panel: page.panel }

    Repeater {
      model: Settings.GROUPS
      delegate: Column {
        id: group
        required property var modelData
        width: body.width
        spacing: Style.space(2)

        Words {
          panel: page.panel
          text: group.modelData.title
          font.pixelSize: Style.font.caption
          font.letterSpacing: 1
          bottomPadding: Style.space(3)
        }

        Repeater {
          model: group.modelData.rows
          delegate: SettingRow {
            required property var modelData
            def: modelData
            panel: page.panel
          }
        }
      }
    }

    Words {
      panel: page.panel
      font.pixelSize: Style.font.caption
      text: (page.own === "" ? "Console commands of your own: none." : "Console commands of your own: for " + page.own + ".")
        + " They run on this computer, so they are only changed in shell.json."
    }

    // Always two lines high, so that nothing moves under the mouse.
    Item {
      width: parent.width
      height: Style.space(34)
      Words {
        panel: page.panel
        maximumLineCount: 2
        elide: Text.ElideRight
        text: Pve.setup.note !== "" ? Pve.setup.note : page.panel.settingHelp()
        color: Pve.setup.trouble ? page.panel.urgent : page.panel.foreground
      }
    }
  }
}
