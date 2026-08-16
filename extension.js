import Clutter from "gi://Clutter"
import Meta from "gi://Meta"
import Shell from "gi://Shell"
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js"

const RESTORE_STACKING_KEY = "restore-stacking"

export default class StopFocusStealExtension extends Extension {
    #settings
    #activatedWindows
    #focusedWindows
    #lastAllowedWindow
    #stackingOrder
    #stackingSignals
    #isRestoringStacking
    #originalActivate
    #originalFocus
    #originalWorkspaceActivate
    #wrappers

    enable() {
        this.#activatedWindows = new WeakSet()
        this.#focusedWindows = new WeakSet()
        this.#lastAllowedWindow = null
        this.#stackingOrder = null
        this.#stackingSignals = null
        this.#isRestoringStacking = false

        try {
            this.#wrapActivation()
            global.display.connectObject("notify::focus-window", () => this.#onFocusChanged(), this)
            this.#watchStackingSetting()
        } catch (error) {
            this.disable()
            throw error
        }
    }

    disable() {
        global.display.disconnectObject(this)

        this.#settings?.disconnectObject(this)
        this.#settings = null

        this.#unwrapActivation()
        this.#stopWatchingRaises()

        this.#activatedWindows = null
        this.#focusedWindows = null
        this.#lastAllowedWindow = null
        this.#stackingOrder = null
    }

    /*
     * Mutter activates windows from C when an application asks for focus on its own
     * behalf, so those calls never reach these wrappers. Only the shell's own user
     * interface goes through the JavaScript prototype, which is what makes the two
     * cases tellable apart.
     */
    #wrapActivation() {
        const extension = this

        this.#originalActivate = Meta.Window.prototype.activate
        this.#originalFocus = Meta.Window.prototype.focus
        this.#originalWorkspaceActivate = Meta.Workspace.prototype.activate_with_focus

        this.#wrappers = {
            activate: function (time) {
                extension.#allowActivation(this)
                return extension.#originalActivate.call(this, time)
            },
            focus: function (time) {
                extension.#allowActivation(this)
                return extension.#originalFocus.call(this, time)
            },
            workspaceActivate: function (window, time) {
                extension.#allowActivation(window)
                return extension.#originalWorkspaceActivate.call(this, window, time)
            },
        }

        Meta.Window.prototype.activate = this.#wrappers.activate
        Meta.Window.prototype.focus = this.#wrappers.focus
        Meta.Workspace.prototype.activate_with_focus = this.#wrappers.workspaceActivate
    }

    // Another extension may have wrapped these after us, in which case its wrapper is
    // now the one on the prototype and overwriting it would break its chain.
    #unwrapActivation() {
        if (!this.#wrappers) {
            return
        }

        if (Meta.Window.prototype.activate === this.#wrappers.activate) {
            Meta.Window.prototype.activate = this.#originalActivate
        }

        if (Meta.Window.prototype.focus === this.#wrappers.focus) {
            Meta.Window.prototype.focus = this.#originalFocus
        }

        if (Meta.Workspace.prototype.activate_with_focus === this.#wrappers.workspaceActivate) {
            Meta.Workspace.prototype.activate_with_focus = this.#originalWorkspaceActivate
        }

        this.#wrappers = null
    }

    // Our wrapper stays in the chain when another extension has wrapped over it, so it
    // can still be reached after we are disabled.
    #allowActivation(window) {
        if (!this.#activatedWindows || !this.#isHandlingUserInput()) {
            return
        }

        this.#activatedWindows.add(window)
    }

    #onFocusChanged() {
        const window = global.display.focus_window

        if (!window || window === this.#lastAllowedWindow) {
            return
        }

        const isAllowed = this.#isFocusAllowed(window)
        this.#focusedWindows.add(window)

        if (!isAllowed) {
            this.#returnFocus()
            return
        }

        this.#lastAllowedWindow = window

        if (this.#stackingSignals) {
            this.#rememberStacking()
        }
    }

    #isFocusAllowed(window) {
        try {
            return (
                this.#consumeActivation(window) ||
                !this.#canPreviousWindowHoldFocus() ||
                window.has_pointer() ||
                this.#isAppLaunch(window) ||
                this.#belongsToPreviousApp(window)
            )
        } catch (error) {
            // A fault in the policy must never leave focus stuck where the user cannot move it.
            console.error(error, "stop-focus-steal: allowing focus after an error in the policy")
            return true
        }
    }

    #consumeActivation(window) {
        return this.#activatedWindows.delete(window)
    }

    #canPreviousWindowHoldFocus() {
        const previous = this.#lastAllowedWindow

        if (!previous || previous.minimized) {
            return false
        }

        if (previous.get_compositor_private() === null) {
            return false
        }

        return previous.located_on_workspace(global.workspace_manager.get_active_workspace())
    }

    /*
     * A window that has never held focus and is the only one its application owns was
     * opened by launching that application. Extra windows an already running
     * application opens, such as progress dialogs, fail this and stay in the background.
     */
    #isAppLaunch(window) {
        if (this.#focusedWindows.has(window)) {
            return false
        }

        const app = this.#getApp(window)

        return app !== null && app.get_n_windows() === 1
    }

    #belongsToPreviousApp(window) {
        if (!this.#lastAllowedWindow) {
            return false
        }

        const app = this.#getApp(window)

        return app !== null && app === this.#getApp(this.#lastAllowedWindow)
    }

    #returnFocus() {
        this.#originalActivate.call(this.#lastAllowedWindow, global.get_current_time())
    }

    // Clutter reports a current event only while one is being dispatched, which is what
    // separates a click or a keystroke from an extension reacting to a signal.
    #isHandlingUserInput() {
        return Clutter.get_current_event() !== null
    }

    #watchStackingSetting() {
        this.#settings = this.getSettings()
        this.#settings.connectObject(`changed::${RESTORE_STACKING_KEY}`, () => this.#applyStackingSetting(), this)

        this.#applyStackingSetting()
    }

    #applyStackingSetting() {
        if (this.#settings.get_boolean(RESTORE_STACKING_KEY)) {
            this.#startWatchingRaises()
            return
        }

        this.#stopWatchingRaises()
    }

    #startWatchingRaises() {
        if (this.#stackingSignals) {
            return
        }

        this.#stackingSignals = {}
        global.display.connectObject("window-created", (display, window) => this.#watchRaises(window), this.#stackingSignals)

        for (const actor of global.get_window_actors()) {
            this.#watchRaises(actor.meta_window)
        }

        this.#rememberStacking()
    }

    #stopWatchingRaises() {
        if (!this.#stackingSignals) {
            return
        }

        global.display.disconnectObject(this.#stackingSignals)

        for (const actor of global.get_window_actors()) {
            actor.meta_window.disconnectObject(this.#stackingSignals)
        }

        this.#stackingSignals = null
        this.#stackingOrder = null
    }

    #watchRaises(window) {
        const signals = this.#stackingSignals

        window.connectObject(
            "raised",
            () => this.#onWindowRaised(window),
            "unmanaged",
            () => window.disconnectObject(signals),
            signals
        )
    }

    #onWindowRaised(window) {
        if (this.#isRestoringStacking) {
            return
        }

        if (this.#isRaiseAllowed(window)) {
            this.#rememberStacking()
            return
        }

        this.#restoreStacking()
    }

    #isRaiseAllowed(window) {
        return this.#isHandlingUserInput() || window === global.display.focus_window || window === this.#lastAllowedWindow
    }

    #rememberStacking() {
        this.#stackingOrder = global.display.sort_windows_by_stacking(this.#getWindowsOnActiveWorkspace())
    }

    #restoreStacking() {
        if (!this.#stackingOrder) {
            return
        }

        const workspace = global.workspace_manager.get_active_workspace()

        this.#isRestoringStacking = true

        // Windows come back bottom first, so raising them in order reproduces the arrangement.
        for (const window of this.#stackingOrder) {
            if (window.get_compositor_private() !== null && window.located_on_workspace(workspace)) {
                window.raise()
            }
        }

        this.#isRestoringStacking = false
    }

    #getWindowsOnActiveWorkspace() {
        const workspace = global.workspace_manager.get_active_workspace()

        return global
            .get_window_actors()
            .map((actor) => actor.meta_window)
            .filter((window) => window.located_on_workspace(workspace))
    }

    #getApp(window) {
        return Shell.WindowTracker.get_default().get_window_app(window)
    }
}
