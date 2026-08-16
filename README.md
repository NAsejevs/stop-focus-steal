# Stop Focus Steal

A GNOME Shell extension that stops applications which are already running from taking keyboard focus away from you, while still letting newly launched applications come to the front.

GNOME's built in `focus-new-windows` setting is all or nothing. `smart` lets both new windows and already running applications take focus; `strict` blocks both, so applications you launch yourself open in the background. There is no per application rule of the kind KDE offers. This extension provides the missing middle: new windows are welcome, an application that has been sitting there for an hour is not.

It was written for the Unity editor, which grabs focus every time it recompiles, but nothing in it is specific to Unity.

## Installation

```sh
git clone <repository> ~/.local/share/gnome-shell/extensions/stop-focus-steal@local
glib-compile-schemas ~/.local/share/gnome-shell/extensions/stop-focus-steal@local/schemas
gnome-extensions enable stop-focus-steal@local
```

Log out and back in. Under Wayland there is no way to reload extension code in a running session, and this applies to every later change you make to the source as well.

Set `focus-new-windows` to `smart` so newly mapped windows are allowed through; the extension does the blocking:

```sh
gsettings set org.gnome.desktop.wm.preferences focus-new-windows smart
```

## How it decides

A focus change is allowed when any of these hold:

- The shell activated the window while an input event was being dispatched. This covers clicking a dock icon, alt-tab, the overview, the dash and search results.
- The window that had focus can no longer hold it, because it was closed, minimised, or left for another workspace.
- The pointer is over the window, which is how click to focus arrives.
- The window is a launch: it has never held focus and is the only window its application owns.
- It belongs to the same application you were already working in.

Anything else has focus returned to where it was.

The distinction that does the real work is the first one. GNOME Shell focuses windows through JavaScript, whereas an application asking for focus on its own behalf is handled inside mutter in C and never reaches the JavaScript layer. Wrapping `Meta.Window.prototype.activate` therefore sees your actions and not the application's. Checking that Clutter has an event in flight separates a genuine click from another extension activating a window out of a signal handler.

There are no timeouts or grace periods anywhere, so behaviour does not change with how fast the machine is or how long an application takes to start.

## Window stacking

Blocking focus does not stop a window raising itself in front of your work, because raising and focusing are separate operations. Enable **Keep windows from raising themselves** in the preferences, or:

```sh
gsettings set org.gnome.shell.extensions.stop-focus-steal restore-stacking true
```

The stacking order is recorded whenever focus legitimately changes and replayed over any raise you did not ask for. It applies to the active workspace only, since mutter's stacking order is not defined across workspaces. The setting takes effect immediately, with no need to log out.

It is off by default: it hooks every window's `raised` signal, which is more machinery than most people need if focus alone was the problem.

## Known limitations

- A window that appears directly underneath the mouse pointer is allowed to take focus. This is the price of supporting click to focus, which mutter handles internally without going through the shell, leaving the pointer position as the only available evidence.
- An application whose first window is a splash screen does not get the launch exemption on its real window, because by then the application owns more than one window.
- Focus is corrected rather than prevented. The window holds focus for a frame before it is taken back, so a keystroke landing in that gap can be delivered to the wrong window. Mutter offers extensions no way to veto a focus change before it happens.

## Interaction with other extensions

Extensions that focus windows for you are neutralised, since their activations do not happen during an input event. Two common ones are Kiwi, whose launched window handling activates anything that demands attention, and Desktop Icons NG, which reactivates windows after restacking its own. Neither needs to be disabled and neither is treated as a special case.

## License

GPL-3.0-or-later
