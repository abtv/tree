# Workspace Tabs

## 27. Workspace Tabs

The desktop window holds one or more workspace tabs. Notes tabs show different places in the same document. An edit applies across all notes tabs. The Archive tab shows the deleted branches of that document (§27.6). The browser version has no workspace tabs (§1.4); the browser keeps its own tab shortcuts.

The tab commands are available while the notes are open. They do nothing while a dialog, an image preview or the command panel is open; their menu items are then disabled.

### 27.1 Opening and Closing Tabs

* Global Search (§20.14) opens a tab only when the user chooses a destination that needs one. A new tab opens after the active tab within the group order of §27.5 and becomes active. Tree has no `Cmd+T` shortcut: it opens no empty tab, so the key does nothing.
* Global Search activates a tab that already shows the location its result opens, or shows the result in the ordinary tab (§20.14.7).
* `Cmd+W` and **File > Close Tab** close the active tab. The tab to its right becomes active, or the tab to its left when the closed tab was the last one. With one tab, `Cmd+W` does nothing and never closes the window; Close Tab is disabled. This deliberately differs from the macOS convention (§1.3): closing the main window quits Tree (§9.2), so a repeated `Cmd+W` must not end the application. A starred or marked tab does not close (§27.5).
* A tab's close button and a middle click close that tab, when its node is ordinary (§27.5). Closing an inactive tab keeps the active tab and its place.
* Pending edits finish under the shared editing rules before a tab opens, closes or becomes active. If a cut or paste is still waiting for the clipboard or an attachment, choosing a tab waits for the edit to finish. The latest choice applies if that tab still exists.
* With Vim editing enabled, choosing another tab, opening a tab or closing the active tab returns to Normal mode before the new tab becomes active. A command that leaves the active tab unchanged keeps the current mode.
* The tabs are saved with the notes and reopen after a restart in the same order, with the same active tab, in a tab column of the saved width that stays hidden when the user hid it (§27.4). The saved location (§16) belongs to the live notes even when Archive is active (§27.6). Each notes tab reopens at its own current parent, selected node and row position in the window. As at any launch, the caret starts at the start of the selected text, and Back has no positions yet (§16.1). A saved place with a missing parent reopens at the top level. A missing selection follows §27.3.
* Notes saved while a tab showed a keyword view, which left the product (§20.16), reopen that tab at its saved Tree place.
* Opening, closing or moving a tab, and changing the tab column's width or hiding and showing it, are pending changes like a selection change: the next save writes them, and none of them saves on its own (§16.1).

### 27.2 Choosing a Tab

* `Cmd+Shift+]` and `Ctrl+Tab` make the next tab active; `Cmd+Shift+[` and `Ctrl+Shift+Tab` make the previous one active. Both wrap around at the ends. **Window > Show Next Tab** and **Window > Show Previous Tab** do the same and are disabled with one tab.
* Holding one of these shortcuts keeps switching tabs at a pace that lets each tab be drawn. The first press and separate presses act immediately. Excess key repeats merge into one pending switch instead of a growing queue, so the switching stops as soon as the keys are released. Releasing a key, another key or pointer press, scrolling, starting text composition, leaving the window, or locking input for quit or an update cancels a pending switch.
* `Cmd+1` through `Cmd+8` choose a tab by its position, and `Cmd+9` chooses the last tab. A digit past the last tab does nothing.
* In Vim Normal mode, `gt` and `gT` make the next and previous tab active, wrapping around. `{N}gt` chooses tab N and does nothing if that tab does not exist. `{N}gT` goes N tabs back, wrapping even when N exceeds the number of tabs. In the other modes, and in the command and search input lines, `t` keeps its ordinary meaning.
* Clicking a tab makes it active. Choosing the active tab changes nothing.

### 27.3 Tab Places and Shared State

Each notes tab keeps its own place: the current parent, the selected node, the caret offset, the selected row's position in the window, and the return positions of Back (§7.1).

All tabs share the document and Undo and Redo history (§10). Notes tabs share node folds (§2.4). Archive keeps its own folds and follows §27.6 for Undo and Redo. An edit in one notes tab can be undone in another. Tree shows the affected subtree using the destination rules of §27.5. Deleting a subtree removes its tabs. Undo recreates tabs for restored starred and marked nodes.

* When a tab becomes active, it shows its place as the user left it. When another tab changed the document or the folds meanwhile, a place that no longer applies is replaced: a selected node that left the tab's current parent leaves the tab at that parent with its heading selected, and a selected node that a fold now hides gives the selection to its nearest displayed ancestor (§2.4). The caret is then at the start of the selected text.
* Find (§20.2.26) belongs to the place it searched, so a tab change closes it and focus stays in the editor.

### 27.4 Tab Column

While two or more tabs are open or the only tab is starred or marked, the tabs are listed one per row in a column at the left edge of the window, as in a macOS sidebar. The column runs the full height of the window, and the location bar in the window's top strip (§20.5), the content and the status bar start at its right edge. A single ordinary tab uses the full window.

* The window controls and sidebar button sit at the top of the column, level with the location path. A fixed `Top level` row sits directly below them. It stays in place while the other tabs scroll or move. It cannot be dragged.
* The fixed row shows the active root tab or the most recently active root tab if one is open. It keeps that tab's selection and close controls. When no root tab is open, the row acts like the house button (§2.2). Closing the root tab leaves this shortcut in place while the column is visible. The shortcut occupies no tab number. Pinning the row preserves saved tab order and keyboard navigation (§27.2).
* The tab title is the text of the tab's current parent. The root title is `Top level`, without an icon. A current parent without text is titled `Untitled`. A long title ends with an ellipsis, and the full title appears in a tooltip.
* The column has a recessed shade, a thin line at its right edge and separators below the fixed row and between groups. Tabs have equal heights and their titles start at the same place. The active tab has a tinted inset background and a heavier title in the ordinary text color. Inactive tabs use a muted color. The list below the fixed row scrolls vertically to keep the activated tab in view. Clipped edges fade while more rows are available in that direction.
* An ordinary, closable tab shows its close button before its title while the pointer is over it. Tabs show no shortcut labels; the shortcuts of §27.2 still choose them. The column has no add-tab control.
* A dragged tab follows the pointer within its group and changes places with a neighbor when the pointer passes half of that neighbor's height. The fixed row takes no space in this movement. The dragged tab is active. Activating another tab ends the drag. A short press without movement only selects it.
* Dragging the column's right edge changes the column's width, from 120 to 480 points; the column starts 200 points wide. The edge can be taken at any height, beside the window controls too, and it never drags the window. The content always keeps at least 360 points: a narrower window shows the column narrower, down to 120 points, and gives it its chosen width back when the window widens. A drag chooses the width it shows when the pointer is released, so a drag that a narrow window keeps from changing the column leaves the chosen width as it was. A drag that the column's closing interrupts changes nothing.
* The width is saved with the notes and kept after a restart, also while one tab is open. Like a tab move, a width change waits for the next save (§27.1).
* Pressing the column never takes focus from the editor. The column outside the tabs and its right edge, including the area around the window controls and the empty area below the last tab, drags the window, and the window controls keep their standard behavior. A popup or dialog drawn over the column takes its own clicks there; the column under it does not drag the window.
* Search (§20.14) and the command panel (§20.2.28) open centered over the whole window, column included. Find (§20.2.26) opens over the content and never covers the column.
* The sidebar button, **View > Hide Sidebar**, `Ctrl+Cmd+S` and the `toggle-sidebar` command (§20.2.30) hide the column, and the window's content takes its width, as with one tab. The menu item then reads **Show Sidebar**, the command panel shows the command as active, and the same controls show the column again. The button's tooltip gives the current action and shortcut. With one ordinary tab the button is absent, the menu item is disabled and `Ctrl+Cmd+S` does nothing. Holding `Ctrl+Cmd+S` hides or shows the column once. Hiding or showing the column changes no place, so it leaves Find, Vim modes and pending edits as they are.
* A hidden column stays hidden while tabs open and close, until the user shows it again. The choice is saved with the notes (§27.1), and the column reopens hidden after a restart.

### 27.5 Starred, Marked and Ordinary Tabs

* Below the fixed row, the tab column lists starred nodes first, marked nodes next and other open places last. A star or teal dot precedes the corresponding title. Assistive technology announces the flag with the title.
* Adding a star or mark anywhere in the notes, including inside a collapsed branch, reuses an open tab for that node or adds one in the background. A new background tab starts at the node heading. The current selection, focus and active tab stay in place.
* Grouping is stable. A new background tab goes at the end of its group. Removing a star or mark keeps the same tab and place, even when another ordinary tab is already open. Changing between star and mark moves the same tab to its new group. Dragging can reorder tabs only within their group.
* Starred and marked tabs have no close button. Middle click, the close command and `Cmd+W` leave them open and preserve editing and Find. The ordinary close rules apply once the flag is removed.
* Search, Enter, Back and the location path activate an existing tab for the destination. For a new ordinary destination, Tree uses the active ordinary tab, otherwise the first ordinary tab in the list. It creates one only when none exists. Starred and marked source tabs keep their place. When several older tabs show the same destination, Tree uses the most recently visited one. This preference survives restart.
* Tree reads notes saved with manual tab pins. Their places survive and their current nodes determine the groups.

### 27.6 Archive

On desktop, deleting whole nodes keeps their complete branches and images in Archive. The newest deletion appears first. Branches removed by one command keep their prior sibling order. Archive has no entry limit. Adding branches never removes older ones. Deleting an empty leaf without an image, joining nodes or editing text adds no entry. Browser deletions do not add entries.

Standard desktop editing uses the same branch register, clipboard export, history and placement as Vim. **Cut branch** acts as one `dd`, **Copy branch** as one `yy`, and **Paste branch** as `p` (§20.2.21). The register survives switching editing modes. In Archive the row menu offers only Cut branch and Copy branch. It explains that cutting immediately removes the branch and that the user must paste it into notes before closing Tree. Until then the user can undo the cut. Pasting in Archive is unavailable. Feedback follows §20.2.7.

**Show Archive** in the Outline menu or command panel and **Archive** in Global Search open the same workspace tab, or select it when it is already open. The tab uses the ordinary tab controls and shows the title `Archive`. The tab, command and search destination share an archive box icon. Archived roots start collapsed. When the list is empty, a silver archive box and the caption `Archive is empty` below it appear together at the horizontal and vertical center of the content area.

The archive box occupies the same space as other tabs' indicators. On hover, the close button replaces it without moving the title (§27.4). Deleted branches keep the active-line tint, text and heading indicators of notes (§2.1, §2.5–2.7), including link colors (§12) and date styling (§20.10–20.11).

A user can expand and enter branches, find and copy text, and view images. Text is read-only. Vim navigation and folds work when Vim is enabled. `Space` and `Backspace` do nothing on an Archive row. In the Archive tab, Search returns deleted branches and desktop destinations, never live notes, and opens a result inside Archive (§20.14).

Archive first opens on the newest deletion. Deleting or moving branches in notes keeps an open Archive tab's current parent, selected row, text position and folds wherever they still apply (§27.3). A new branch appears at the top without taking the selection. If the selected branch disappears, the surviving heading or first remaining root takes focus at the start. Undo and Redo that return from Archive to notes still reveal the change in Archive on return.

When a user tries to enter Insert or Replace, type, paste or run a blocked editing command on a deleted node, `Archived nodes are read-only` appears with the other notifications on the left side of the status bar (§20.2.7) for five seconds after the last attempt. The message keeps focus, mode, caret and selection in place. Leaving Archive clears it. Allowed commands, unknown keys, incomplete commands and the empty view do not trigger it.

* In notes, Normal `dd` immediately retains deleted branches as above. Successfully putting that cut into notes (§20.2.21, §20.2.23) completes a move. Tree removes the corresponding entries in the same undo step as the put. A failed put, a yank, or another deletion does not complete the move. Without a put, the entries remain under the ordinary retention rules.
* In Archive, Normal `dd` cuts a branch at any level into the same Vim register. Counts, the heading guard, sibling order, selection after deletion and clipboard export follow the notes rules (§20.2.16, §20.2.22). Removing the last branch leaves the empty view selected. The command adds no new entry. Use `p` or `P` in notes to put the cut there. Closing the app clears the register and undo history.
* `V` selects whole sibling branches as in notes (§20.2.23). The same motions extend the selection, `o` exchanges its ends, and `V` or Escape ends it. `gv` restores a valid visible selection (§20.2.25). Use `y` or `Y` to copy the range and `d`, `x`, `D` or `X` to cut it. Normal `yj`, `yk`, `dj` and `dk` act on sibling ranges as in notes (§20.2.11). These commands preserve sibling order and use the same register and clipboard rules as in notes. Each cut is one undo step. Text edits, puts, shifts and joins remain unavailable.
* Notes and Archive share the last change. In Archive, Normal `.` repeats only a whole-branch cut, including `dd`, and ignores other changes. In either view the repeat needs the full number of branches actually cut. A count before `.` repeats the command under §20.2.19. Undo restores the deleted branches in Archive. A subsequent put in notes leaves those restored branches in place.
* In Archive, `dd` requires two separate presses of `d`. Automatic key repeats cannot start or complete a cut, including a dot repeat. Normal `yy` copies the branch into the shared Vim register and exports it to the system clipboard under §20.2.21–22. Counts select real siblings. Text yanks in Normal and character Visual mode also use the shared register. Putting a copy in notes keeps the archived entries.
* The mode badge sits to the left of the window pin, as in notes. With Vim enabled, it shows `NORMAL` on a branch, `VISUAL` during text selection and `VISUAL NODE` during branch selection. Standard editing and the empty view show `READ ONLY`. The empty view cannot enter Visual mode, cut, copy or repeat a change. It keeps the register. In standard editing, only Cut branch removes a branch from Archive. The heading can be copied but cannot be cut.
* In standard editing, `Cmd+A` visibly selects the focused row's text and keeps the badge at `READ ONLY`. Moving to another row clears that selection.
* In Vim, leaving the focused row, clicking a breadcrumb or invoking Find Next or Find Previous discards an unfinished command, including the first `d` of a cut. This applies even without a previous query. Folds and Find preserve Visual selections as in notes (§20.2.6, §20.2.26).

Undo and Redo use the shared session history (§10). When invoked in Archive for a change confined to deleted branches, they keep that tab active and preserve the notes position. Undo selects the first restored branch. Redo selects the surviving neighbor, heading or empty view as the original cut did. The outline keeps its folds and local Find. A step that also changes notes shows the change in a notes tab. A command with no history entry leaves the active tab unchanged. Undo and Redo invoked in notes stay in notes.

Opening a live Search result or choosing the top-level breadcrumb switches to a notes tab. Local Find closes when leaving the tab.

Deleted branches and the tab marker save with the notes and survive a restart (§16.1). A copy of the desktop data folder includes the removed branches and their images. Export Notes omits the deleted branches, images referenced only by them, and the Archive tab (§24.3, §25.2). The browser offers no Archive tab. A folder backup copies any preserved deleted branches already in the saved document under the ordinary backup rules (§24.5).
