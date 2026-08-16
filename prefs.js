import Adw from "gi://Adw"
import Gio from "gi://Gio"
import { ExtensionPreferences, gettext as _ } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js"

export default class StopFocusStealPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings()

        const stackingRow = new Adw.SwitchRow({
            title: _("Keep windows from raising themselves"),
            subtitle: _("Put a window that jumps in front without your input back where it was. Focus is protected either way."),
        })

        const group = new Adw.PreferencesGroup({
            title: _("Window stacking"),
        })
        group.add(stackingRow)

        const page = new Adw.PreferencesPage()
        page.add(group)
        window.add(page)

        settings.bind("restore-stacking", stackingRow, "active", Gio.SettingsBindFlags.DEFAULT)
    }
}
