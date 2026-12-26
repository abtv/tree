# Application

## 9. Activation, Quit, and Application Menu

`Cmd+0` surfaces and activates the application.

It must work even when the application is not currently focused.

Behavior:

* if the application is minimized, restore the main window;
* if the application is inactive, bring it to the front and activate it;
* if the application is already active, move the main window to its next placement.

When About is open, `Cmd+0` preserves the dialog and its focus within the main
window. Restoring a minimized main window must not dismiss About.

Placements use the primary display without its menu bar and Dock. Repeated presses alternate between them:

1. **Center:** the window keeps its size and moves to the center of the display.
2. **Compact corner:** the window becomes 320 by 480 points in the bottom left corner. It cannot be resized and always floats above other windows (§9.3).

A window that is at neither placement moves to the center first. The move has no animation. A window in full screen stays as it is.

A compact window that the user drags away stays compact until the next `Cmd+0`, which moves it to the center. Leaving the compact placement restores the previous window size, resizing and the saved Float on Top choice. The compact size and position are never saved (§16.1.4). Tree always starts with an ordinary window.

Only `Cmd+0` in the active application moves the window. The Dock, the application switcher and a second launch only activate it.

`Cmd+0` changes only application focus and the window's placement. It preserves the selected node, the text field that contains the caret, and the caret position.

`Cmd+0` must not change:

* current parent;
* selected node;
* caret position;
* undo history;
* redo history;
* navigation state.

Returning to the main window by any means — `Cmd+0`, the Dock, the application switcher or another window — keeps keyboard focus on the element that had it when the window was left, including after the application was hidden or minimized. The editor keeps its caret, selection and Vim mode, so the next key acts on it. Becoming active again does not move focus to another control, such as the first button of the location path.

When leaving the window closes the focused surface, the editor that the surface came from takes focus back, as with Escape. When the element that had focus no longer exists for another reason, the platform's default focus applies.

### 9.1 Cmd+Q

`Cmd+Q` quits the application, including when focus is in an editable node.

If the application rejects the quit request, the application stays open and the reason appears as an operation error (§20.15). This applies to `Cmd+Q` in an editor and the `quit` command (§20.2.30).

### 9.2 Window Close

Closing the main window quits the application on macOS, including when the application is inactive. It follows the same save-before-quit behavior as `Cmd+Q`: §16.1 defines that behavior, §16.2 defines quitting in the locked save-failure state, and §21 defines the exception for a terminated renderer process.

### 9.3 Application Menu

The command panel (§20.2.28) also runs Quit, Float on Top, Vim Editing, and the Appearance choices through the same application services as these menu items.

The menu bar follows macOS conventions (§1.3). Standard desktop editing adds commands while Vim is off.

* **Tree** holds **About Tree** and the update commands (§1.3, §26), then a separator and **Quit Tree** (`Cmd+Q`, §9.1).
* **File** holds **Export Notes…** and **Import Notes…** (§25). It has no close item, and `Cmd+W` does nothing: closing the main window quits Tree (§9.2), so a stray `Cmd+W` must not end the application.
* **Edit** in standard editing starts with Undo, Redo, Cut, Copy, Paste and Select All for the editor, followed by Search… and Vim Editing. With Vim enabled it holds **Search…** (`Cmd+F`, §20.14) and a **Vim Editing** check item, checked while Vim editing is enabled (§20.2).
* **Outline** in standard editing holds Add Item Below, Add Child, Indent, Outdent, Move to…, Toggle Star, Strikethrough, Cut Branch, Copy Branch, Paste Branch, Duplicate Branch, Delete Branch and Show Archive. These act on the selected node under the same rules as the row menu (§2.1).
* **View** starts with Command Panel… and a separator in standard editing. It holds an **Appearance** submenu with five mutually exclusive items: **Automatic**, **Light**, **Dark**, **Gray**, and **White**. The item for the current appearance choice is checked (§20.5).
* **Window** holds a **Float on Top** check item, checked while the window floats above other windows. It has no Minimize or Zoom item, although the window buttons are hidden (§20.5). This is a deliberate difference from macOS (§1.3).
* **Help** in standard editing holds Tree Shortcuts (§2.2) and Command Panel… (§20.2.28).

Unavailable actions are disabled. Cut and Copy require selected text. Paste and Select All apply to the focused editor, including while the command panel borrows its focus. Undo and Redo use document history (§10), including from Archive. Archive permits cutting and copying a displayed branch and returning to notes via the usual navigation. Its text is never selected or copied, so Select All and Copy are disabled there (§27.6). Paste Branch requires a branch in the shared register and a notes destination.

The Appearance and Vim Editing items have no status-bar toggles. Choosing Vim Editing enters Normal mode or returns to standard editing with the caret kept (§20.2.3); the choice is saved and restored at the next start. Float on Top agrees with the pin toggle: either control pins or unpins the window, keeps editor focus, and saves the choice. The menu check marks and corresponding window, appearance and editing states always agree, including at startup. A newer selection made during startup takes precedence over an earlier preference read, including for the first editor keystroke.

A compact window (§9) always floats. Float on Top stays checked but disabled, the pin toggle is hidden, the `toggle-always-on-top` command is disabled, and the saved choice does not change.

The native Export Notes… and Import Notes… items have text labels and show macOS symbols for export and import. Other native items have their standard text/check-mark presentation.

### 9.4 About Tree

About Tree opens an inline modal dialog and shows the
application version from the root `package.json`, also used for the packaged app,
followed by its UTC build date in English, for example `Version 0.1.2 · Oct 29, 2026`.
Both values are fixed at build time and describe the running app. The panel also shows a clickable
**GitHub repository** link to `https://github.com/abtv/tree`, opening in the default browser.
The dialog shows Tree's application icon, `© 2026 Andrei Butov` and `Licensed under the MIT License`,
with **MIT License** linking to `https://github.com/abtv/tree/blob/main/LICENSE`.

The About dialog uses the main application's selected palette (§20.5),
including its text and links. Automatic follows the system appearance.

It is drawn as the same panel as Search (§20.14) and the action palette (§20.2.28): their surface,
thin border, rounded corners and shadow, with the rest of the window dimmed behind it.
The application icon appears without a backdrop. **Close** spans the panel as a row; while it
has focus or the pointer is over it, it carries the selection fill of a selected Search row and no focus ring.

It opens centered in the main window's content area and disappears as a whole when dismissed.
It shares the main window's renderer, including on first opening, and cannot move outside the main window.

It blocks interaction with its parent until closed with Escape or the focused **Close**
button (also activated by Enter), or a click in the main window's content outside About.
The outside click only dismisses About; it does not act on the editor.
Closing restores the previous focus and selection without changing editor state.
Repeated About commands focus the existing dialog. It closes with the main window.

While it is open, editor, data and Float on Top menu actions are disabled;
About Tree, Quit Tree and Appearance remain available. Closing restores the menu actions.
The shared inline dialog replaces the native About panel so its colors match Tree and it opens promptly.

---

## 21. Unexpected Renderer Errors

If the renderer encounters an unexpected error while rendering, the application must not leave the window blank.

Instead, it displays an error message and a `Reload` action. Reloading restarts the renderer and loads the last saved document.

Changes that were queued in memory but not yet persisted may be lost when the user reloads.

If the renderer process itself terminates, its unsaved changes are already lost and no save can be confirmed. Quit and closing the window then quit the application immediately, without the save-before-quit wait of §16.1. A quit already waiting for a save when the renderer terminates completes the same way. If the renderer reloads while a quit waits, that quit ends without a save-failure message, and the next Quit saves through the reloaded renderer.

---

## 26. Desktop App Updates

Packaged macOS builds check published stable GitHub releases at startup and when
connectivity returns. These checks fetch release information, not the application
package. Only an explicit **Download Update** command starts the package download.
It runs without interrupting editing. Development builds do not check. No notes
are sent. Prereleases and downgrades are excluded.

During a download, the left side of the desktop status bar shows the noninteractive
text `Downloading update… <percent>%`. Once the package is downloaded it shows
`Update ready`, without a button or click action. Installation remains available
through the Tree menu and its command-panel equivalent. When a version is available but
not downloaded, the status reads `Update available. Choose Download Update.` Neither
state opens a window, including after a manual check.

Command input, command feedback and current-action messages take priority over this indicator.
These include font size, branch actions, the Archive read-only notice and import and export progress and results.
Downloading continues while the indicator is hidden; dismissing higher-priority
content restores the current download status.

Background checks show no in-progress indicator. A check can still report an available
update or a failure in the status bar.

Failed checks show `Update failed. Check for Updates to retry.` Failed downloads show
`Download failed. Try Download Update again.` and do not retry automatically.
Show these errors in red for at most 15 seconds. A new status message replaces the
error immediately. Repeated menu refreshes neither extend the deadline nor bring
back a dismissed error. Dismissal does not remove the offer to download or install.
Saving and preparing installation show
`Preparing to restart…`. These messages have the same low priority as download progress.
Progress is published only when the whole percentage changes, uses bounded memory,
and performs no document writes, traversal or editor rerenders.

The native Tree menu always contains **Check for Updates…** after About Tree. The
next action is `Download Update <version>` when there is an undownloaded update, and
`Restart and Install <version>` when the download is complete. Without an update it
shows disabled **Restart and Install Update**. The panel exposes these actions as
`download-update` and `update-app`, with the same labels and availability as the menu.

Check for Updates fetches release information. A manual check replaces a previous
error with its result, even when it finds the same version. Only an up-to-date
result or a failed manual check opens a native dialog. Manual
and background checks share one in-flight request; repeated manual requests show
at most one result dialog. Both commands are disabled while checking, downloading,
applying, or displaying a modal. Development builds disable both commands.

Checks still contact the release provider when a package is ready. A failed recheck
reports failure even if the previous package remains ready. A successful check that
finds the same version keeps an already downloaded package ready. Finding a different
version replaces the offer and requires a new explicit download. A successful check
that finds no available update removes the offer to download or install the previous
version. This does not cancel work already handed to the macOS installer. A download
or install choice applies only to the version shown when the user chose it. Checks,
downloads and installation cannot run concurrently.

Restart and Install requires a downloaded package and is unavailable during a notes
operation. A document load error allows installation of a downloaded update and
preserves the unopened document.

Applying the update blocks editing, saves pending work including Vim buffers and attachments, and
asks the macOS installer to verify, install and restart Tree. A failed or timed-out
save leaves the application open and editable; it never offers to discard notes
to install an update. Repeated requests do not start concurrent installations.
When the user retries after a failure, a late response from the earlier attempt cannot
restore editing during the retry's save or installation. If the previous native operation
is still running, the saved retry waits for it before starting another installation.

An installation error or preparation timeout restores editing and allows another attempt. If the
editor window has already closed, Tree reopens it and shows the error. After an installation error,
the next attempt prepares the downloaded package again without downloading it again. The timeout
message also offers quitting and reopening Tree to recover from an unresponsive macOS installer.

Ordinary Quit does not initiate installation of an update the user has not requested.
Closing the window or choosing Quit while macOS is still preparing the package uses the ordinary
save-and-quit path. Once preparation succeeds, Tree closes the saved editor window before asking
the installer to quit and restart. If installation fails while the document cannot open, both
errors appear together. Installation and preparation errors follow the same red
text and dismissal rules as check errors. Document errors retain their own lifetime.

Update checks add no document writes or document traversal. Explicit installation
uses the persistence flush of §16.1. Download/cache storage is proportional to the
application package; update state and listeners are bounded and independent of note count.
