# Workspace

## 27. Workspace

The desktop window has one main view and a sidebar that holds the marks pane (§27.4). The main view shows the notes or Archive (§27.6). The browser version has neither Archive nor a sidebar (§1.4); the browser keeps its own tab shortcuts.

Workspace tabs left the product on 2026-12-16 ([ADR 0046](../decisions/0046-replace-workspace-tabs-with-panes.md)). Notes saved with tabs open at their saved place (§16.1). Tree has no tab shortcuts: `Cmd+T`, `Cmd+1` through `Cmd+9`, `Cmd+Shift+[`, `Cmd+Shift+]`, `Ctrl+Tab`, `Ctrl+Shift+Tab` and Vim `gt` and `gT` do nothing. `Cmd+W` does nothing either: closing the main window quits Tree (§9.2), so a habitual `Cmd+W` must neither close the window nor end a mode.

The workspace commands are available while the notes are open. They do nothing while a dialog, an image preview or the command panel is open; their menu items are then disabled.

### 27.4 Sidebar

The sidebar at the left edge of the window holds the **marks pane**: a read-only list of the marked nodes (§2.7), as in a macOS sidebar. It runs the full height of the window, and the location bar in the window's top strip (§20.5), the content and the status bar start at its right edge.

* The pane lists every marked live node in document order as one flat list, whether or not its branch is expanded. Starred nodes that are not marked are not listed (§2.6). Marked nodes in Archive are not listed. A teal dot precedes each title, as in Search (§20.14.5).
* The title is the node's text without surrounding spaces, on one line: line breaks read as spaces. A node without text is titled `Untitled`. A long title ends with an ellipsis. Each item's tooltip shows its full title. Editing a marked node's text updates its item when the edit reaches the notes, as it does the location path; a Vim Replace edit arrives when Replace ends. A struck-through node is drawn as in Search (§2.5).
* The node open in the main view as the current parent is highlighted with a tinted inset background and a heavier title in the ordinary text color. Other items use a muted color. While Archive is shown, no item is highlighted. The list scrolls vertically to keep the highlighted item in view. Clipped edges fade while more items are available in that direction.
* Clicking an item opens that node in the notes as the current parent, with its heading selected and the caret at its start, and moves focus into the tree. This is a change of place: pending edits finish, and with Vim editing enabled the editor returns to Normal mode. It also leaves Archive (§27.6). Back (§7.1) returns to the node's parent in the notes. Clicking the item already open changes nothing: its selection, caret and mode stay.
* The window controls and the sidebar button sit at the top of the sidebar, level with the location path. The pane has a recessed shade and a thin line at its right edge. Items have equal heights and their titles start at the same place.
* Dragging the sidebar's right edge changes its width, from 120 to 480 points; it starts 200 points wide. The edge can be taken at any height, beside the window controls too, and it never drags the window. The content always keeps at least 360 points: a narrower window shows the sidebar narrower, down to 120 points, and gives it its chosen width back when the window widens. A drag chooses the width it shows when the pointer is released. The width is saved with the notes and waits for the next save (§16.1). A saved width lies between 120 and 480 points.
* Pressing the pane never takes focus from the editor. The pane outside its items and its right edge, including the area around the window controls and the empty area below the last item, drags the window, and the window controls keep their standard behavior. A popup or dialog drawn over the sidebar takes its own clicks there; the sidebar under it does not drag the window.
* Search (§20.14) and the command panel (§20.2.28) open centered over the whole window, sidebar included.

**Showing and hiding.** The sidebar button, **View > Hide Sidebar**, `Ctrl+Cmd+S` and the `toggle-sidebar` command (§20.2.30) hide the sidebar, and the window's content takes its width. The menu item then reads **Show Sidebar**, the command panel shows the command as active, and the same controls show the sidebar again. The button's tooltip gives the current action and shortcut. Holding `Ctrl+Cmd+S` hides or shows the sidebar once. Hiding or showing it changes no place, so it leaves focus, Vim modes and pending edits as they are.

* While nothing is marked, the sidebar hides by itself and the controls offer to show it. Showing it then displays the empty pane with the text `No marked nodes` for the rest of the session. Marking a node brings the sidebar back unless the user hid it.
* The choice to hide the sidebar is saved with the notes (§16.1), and the sidebar reopens hidden after a restart. Showing the empty pane is not saved. A hidden sidebar stays hidden while nodes are marked and unmarked, until the user shows it again.

### 27.6 Archive

On desktop, deleting whole nodes keeps their complete branches and images in Archive. The newest deletion appears first. Branches removed by one command keep their prior sibling order. Archive has no entry limit. Adding branches never removes older ones. Deleting an empty leaf without an image, joining nodes or editing text adds no entry. Browser deletions do not add entries.

Standard desktop editing uses the same branch register, clipboard export, history and placement as Vim. **Cut branch** acts as one `dd`, **Copy branch** as one `yy`, and **Paste branch** as `p` (§20.2.21). The register survives switching editing modes. In Archive the row menu offers only Cut branch and Copy branch. It explains that cutting immediately removes the branch and that the user must paste it into notes before closing Tree. Until then the user can undo the cut. Pasting in Archive is unavailable. Feedback follows §20.2.7.

**Show Archive** in the Outline menu or command panel and **Archive** in Global Search show Archive in the main view. The location bar then reads `Top level` followed by `Archive`. The command and the search destination share an archive box icon. Archived roots start collapsed. When the list is empty, a silver archive box and the caption `Archive is empty` below it appear together at the horizontal and vertical center of the content area. Deleted branches keep the active-line tint, text and heading indicators of notes (§2.1, §2.5–2.7), including link colors (§12) and date styling (§20.10–20.11).

A user can expand and enter branches, search and copy text, and view images. Text is read-only. Vim navigation and folds work when Vim is enabled. `Space` and `Backspace` do nothing on an Archive row. While Archive is shown, Search returns deleted branches and desktop destinations, never live notes, and opens a result inside Archive (§20.14).

Archive first opens on the newest deletion in each session. Later visits in the same session return to the place the user left, with its selected row, text position and folds wherever they still apply. Deleting or moving branches in notes keeps that place. A new branch appears at the top without taking the selection. If the selected branch disappears, the surviving heading or first remaining root takes focus at the start.

**Leaving Archive.** The notes keep their place while Archive is shown.

* The house button and the `Top level` breadcrumb show the notes top level.
* `Cmd+,` and Vim `Ctrl+o` at Archive's top list return to the notes place Archive was opened from, with its selection and caret. Inside a deleted branch they go up within Archive.
* The `Top level` destination of Search shows the notes top level (§20.14.7).
* Choosing a marks pane item opens that node in the notes (§27.4).
* Opening or leaving Archive finishes pending edits under the shared editing rules. With Vim editing enabled, it returns to Normal mode before the other view is shown.

When a user tries to enter Insert or Replace, type, paste or run a blocked editing command on a deleted node, `Archived nodes are read-only` appears with the other notifications on the left side of the status bar (§20.2.7) for five seconds after the last attempt. The message keeps focus, mode, caret and selection in place. Leaving Archive clears it. Allowed commands, unknown keys, incomplete commands and the empty view do not trigger it.

* In notes, Normal `dd` immediately retains deleted branches as above. Successfully putting that cut into notes (§20.2.21, §20.2.23) completes a move. Tree removes the corresponding entries in the same undo step as the put. A failed put, a yank, or another deletion does not complete the move. Without a put, the entries remain under the ordinary retention rules.
* In Archive, Normal `dd` cuts a branch at any level into the same Vim register. Counts, the heading guard, sibling order, selection after deletion and clipboard export follow the notes rules (§20.2.16, §20.2.22). Removing the last branch leaves the empty view selected. The command adds no new entry. Use `p` or `P` in notes to put the cut there. Closing the app clears the register and undo history.
* `V` selects whole sibling branches as in notes (§20.2.23). The same motions extend the selection, `o` exchanges its ends, and `V` or Escape ends it. `gv` restores a valid visible selection (§20.2.25). Use `y` or `Y` to copy the range and `d`, `x`, `D` or `X` to cut it. Normal `yj`, `yk`, `dj` and `dk` act on sibling ranges as in notes (§20.2.11). These commands preserve sibling order and use the same register and clipboard rules as in notes. Each cut is one undo step. Text edits, puts, shifts and joins remain unavailable.
* Notes and Archive share the last change. In Archive, Normal `.` repeats only a whole-branch cut, including `dd`, and ignores other changes. In either view the repeat needs the full number of branches actually cut. A count before `.` repeats the command under §20.2.19. Undo restores the deleted branches in Archive. A subsequent put in notes leaves those restored branches in place.
* In Archive, `dd` requires two separate presses of `d`. Automatic key repeats cannot start or complete a cut, including a dot repeat. Normal `yy` copies the branch into the shared Vim register and exports it to the system clipboard under §20.2.21–22. Counts select real siblings. Text yanks in Normal and character Visual mode also use the shared register. Putting a copy in notes keeps the archived entries.
* The mode badge sits to the left of the window pin, as in notes. With Vim enabled, it shows `NORMAL` on a branch, `VISUAL` during text selection and `VISUAL NODE` during branch selection. Standard editing and the empty view show `READ ONLY`. The empty view cannot enter Visual mode, cut, copy or repeat a change. It keeps the register. In standard editing, only Cut branch removes a branch from Archive. The heading can be copied but cannot be cut.
* In standard editing, `Cmd+A` visibly selects the focused row's text and keeps the badge at `READ ONLY`. Moving to another row clears that selection.
* In Vim, leaving the focused row, clicking a breadcrumb or opening Search discards an unfinished command, including the first `d` of a cut. Folds and a cancelled Search preserve Visual selections as in notes (§20.2.6, §20.14.7).

Undo and Redo use the shared session history (§10). When invoked in Archive for a change confined to deleted branches, they keep Archive shown and preserve the notes place. Undo selects the first restored branch. Redo selects the surviving neighbor, heading or empty view as the original cut did. The outline keeps its folds. A step that also changes notes leaves Archive and shows the change in notes. A command with no history entry leaves Archive shown. Undo and Redo invoked in notes stay in notes.

Deleted branches save with the notes and survive a restart (§16.1). Whether Archive is shown is not saved: Tree always opens the notes. A copy of the desktop data folder includes the removed branches and their images. Export Notes omits the deleted branches and images referenced only by them (§24.3, §25.2). The browser offers no Archive. A folder backup copies any preserved deleted branches already in the saved document under the ordinary backup rules (§24.5).
