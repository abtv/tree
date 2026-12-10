# Workspace Tabs

## 27. Workspace Tabs

The desktop window holds one or more workspace tabs. A workspace tab is a separate place in the same notes, as a tab in a code editor is a separate view of the same project: every tab shows the one document, so a change made in one tab appears in every other tab. The browser version has no workspace tabs (§1.4); the browser keeps its own tab shortcuts.

The tab commands are available while the notes are open. They do nothing while a dialog, an image preview, the command panel or the Vim help is open; their menu items are then disabled.

### 27.1 Opening and Closing Tabs

* `Cmd+T` opens Search (§20.14). It creates no tab until the user chooses a destination that needs one. A new tab opens immediately after the active tab and becomes active.
* Global Search activates a tab that already shows the location its result opens, or opens a new tab at the result (§20.14.7).
* `Cmd+W` and **File > Close Tab** close the active tab. The tab to its right becomes active, or the tab to its left when the closed tab was the last one. With one tab, `Cmd+W` does nothing and never closes the window; Close Tab is disabled. This deliberately differs from the macOS convention (§1.3): closing the main window quits Tree (§9.2), so a repeated `Cmd+W` must not end the application. A pinned tab does not close (§27.5).
* A tab's close button and a middle click close that tab, unless it is pinned (§27.5). Closing an inactive tab keeps the active tab and its place.
* Pending edits finish under the shared editing rules before a tab opens, closes or becomes active.
* With Vim editing enabled, choosing another tab, opening a tab or closing the active tab returns to Normal mode before the new tab becomes active. A command that leaves the active tab unchanged keeps the current mode.
* The tabs are saved with the notes and reopen after a restart in the same order, with the same active tab and pins (§27.5), in a tab column of the saved width that stays hidden when the user hid it (§27.4). The saved location (§16) is that of the active tab. Each other tab reopens at its own place: its current parent, selected node and the selected row's position in the window. As at any launch, the caret starts at the start of the selected text, and Back has no positions yet (§16.1). A saved place that no longer applies is replaced as §27.3 states.
* Notes saved while a tab showed a keyword view, which left the product (§20.16), reopen that tab at its saved Tree place.
* Opening, closing, moving, pinning and unpinning a tab, and changing the tab column's width or hiding and showing it, are pending changes like a selection change: the next save writes them, and none of them saves on its own (§16.1).

### 27.2 Choosing a Tab

* `Cmd+Shift+]` and `Ctrl+Tab` make the next tab active; `Cmd+Shift+[` and `Ctrl+Shift+Tab` make the previous one active. Both wrap around at the ends. **Window > Show Next Tab** and **Window > Show Previous Tab** do the same and are disabled with one tab.
* Holding one of these shortcuts keeps switching tabs at a pace that lets each tab be drawn. The first press and separate presses act immediately. Excess key repeats merge into one pending switch instead of a growing queue, so the switching stops as soon as the keys are released. Releasing a key, another key or pointer press, scrolling, starting text composition or leaving the window cancels a pending switch.
* `Cmd+1` through `Cmd+8` choose a tab by its position, and `Cmd+9` chooses the last tab. A digit past the last tab does nothing.
* In Vim Normal mode, `gt` and `gT` make the next and previous tab active, wrapping around. `{N}gt` chooses tab N and does nothing if that tab does not exist. `{N}gT` goes N tabs back, wrapping even when N exceeds the number of tabs. In the other modes, and in the command and search input lines, `t` keeps its ordinary meaning.
* Clicking a tab makes it active. Choosing the active tab changes nothing.

### 27.3 Tab Places and Shared State

Each tab keeps its own place: the current parent, the selected node, the caret offset, the selected row's position in the window, and the return positions of Back (§7.1).

All tabs share the document, Undo and Redo history (§10) and node folds (§2.4). Undo in one tab can therefore undo a change made in another tab; it moves the current tab to the change as Undo does.

* When a tab becomes active, it shows its place as the user left it. When another tab changed the document or the folds meanwhile, a place that no longer applies is replaced: a selected node that left the tab's current parent leaves the tab at that parent with its heading selected, a current parent that no longer exists leaves the tab at the top level, and a selected node that a fold now hides gives the selection to its nearest displayed ancestor (§2.4). The caret is then at the start of the selected text.
* Find (§20.2.26) belongs to the place it searched, so a tab change closes it and focus stays in the editor.

### 27.4 Tab Column

While two or more tabs are open, the tabs are listed one per row in a column at the left edge of the window, as in a macOS sidebar. The column runs the full height of the window, and the location bar in the window's top strip (§20.5), the content and the status bar start at its right edge. With one tab there is no column. While the Vim help is open, it hides the column as it hides the location bar.

* The window controls sit at the top of the column, level with the location path. The tabs start right below them.
* The tab title is the text of the tab's current parent. At the top level it is the outline root icon followed by `Top level`. A current parent without text is titled `Untitled`. A long title ends with an ellipsis, and the full title appears in a tooltip.
* The column has a recessed shade and a thin line at its right edge. Tabs have equal heights and their titles start at the same place. The active tab has an inset capsule and the ordinary text color; inactive tabs use the secondary text color. When the tabs exceed the column's height, the column scrolls vertically and keeps the activated tab in view.
* A tab shows its close button before its title while the pointer is over it. Tabs show no shortcut labels; the shortcuts of §27.2 still choose them. The column has no add-tab control.
* Dragging a tab moves it: it follows the pointer within the column and changes places with a neighbor when the pointer passes half of that neighbor's height. The dragged tab is active. A short press without movement only selects it.
* Dragging the column's right edge changes the column's width, from 120 to 480 points; the column starts 200 points wide. The edge can be taken at any height, beside the window controls too, and it never drags the window. The content always keeps at least 360 points: a narrower window shows the column narrower, down to 120 points, and gives it its chosen width back when the window widens. A drag chooses the width it shows when the pointer is released, so a drag that a narrow window keeps from changing the column leaves the chosen width as it was. A drag that the column's closing interrupts changes nothing.
* The width is saved with the notes and kept after a restart, also while one tab is open. Like a tab move, a width change waits for the next save (§27.1).
* Pressing the column never takes focus from the editor. The column outside the tabs and its right edge, including the area around the window controls and the empty area below the last tab, drags the window, and the window controls keep their standard behavior. A popup or dialog drawn over the column takes its own clicks there; the column under it does not drag the window.
* Search (§20.14) and the command panel (§20.2.28) open centered over the whole window, column included. Find (§20.2.26) opens over the content and never covers the column.
* **View > Hide Sidebar**, `Ctrl+Cmd+S` and the `toggle-sidebar` command (§20.2.30) hide the column, and the window's content takes its width, as with one tab. The menu item then reads **Show Sidebar**, the command panel shows the command as active, and the same commands show the column again. They need two or more tabs, like Show Next Tab (§27.2); with one tab the menu item is disabled and `Ctrl+Cmd+S` does nothing. Holding `Ctrl+Cmd+S` hides or shows the column once. Hiding or showing the column changes no place, so it leaves Find, Vim modes and pending edits as they are.
* A hidden column stays hidden while tabs open and close, until the user shows it again. The choice is saved with the notes (§27.1), and the column reopens hidden after a restart.

### 27.5 Pinned Tabs

A pinned tab is protected from being closed by mistake.

* **File > Pin Tab** and the `toggle-pin-tab` command (§20.2.30) pin the active tab. The menu item reads **Unpin Tab**, and the command panel shows the command as active, while the active tab is pinned. Pin Tab is available whenever tab commands are (§27), including with one tab; it has no shortcut.
* While a tab is pinned, `Cmd+W`, **File > Close Tab**, the `close-tab` command and a middle click on the tab do nothing, and the tab has no close button. `Cmd+W` on a pinned tab does nothing at all: like `Cmd+W` on the last tab, it does not end Find or Visual and does not close the window. Close Tab and `close-tab` are disabled while the active tab is pinned. To close the tab, unpin it first.
* A pinned tab shows a pin in the place of its close button, always, not only under the pointer. The pin's tooltip reads `Pinned tab`, and assistive technology announces the tab as pinned. With one tab the column is not shown (§27.4), so a pin is not visible until a second tab opens.
* A pinned tab otherwise behaves as any tab: it keeps its position, can be chosen and dragged, and receives no special shortcut. A tab opened from it is not pinned. Pinning and unpinning change nothing in the document or the tab's place, finish no edit, and are not undoable.
* The pin lasts while the tab exists and is saved with the tabs, so a pinned tab is still pinned after a restart (§27.1).
