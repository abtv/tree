# Workspace Tabs

## 27. Workspace Tabs

The desktop window holds one or more workspace tabs. A workspace tab is a separate place in the same notes, as a tab in a code editor is a separate view of the same project: every tab shows the one document, so a change made in one tab appears in every other tab. The browser version has no workspace tabs (§1.4); the browser keeps its own tab shortcuts.

The tab commands are available while the notes are open. They do nothing while a dialog, an image preview, the command panel or the Vim help is open; their menu items are then disabled.

### 27.1 Opening and Closing Tabs

* `Cmd+T` opens Search (§20.14). It creates no tab until the user chooses a destination that needs one. A new tab opens immediately after the active tab and becomes active.
* Show Agenda opens Agenda in its own tab, or makes the tab that shows Agenda active (§23.1). Search, the command panel and `<Leader>p` run it.
* Global Search activates a tab that already shows the target or its parent, or opens a new tab at the result (§20.14). An Agenda result opens in the tab that shows Agenda when one is open. A keyword result opens a new tab when no tab shows that keyword.
* `Cmd+W` and **File > Close Tab** close the active tab. The tab to its right becomes active, or the tab to its left when the closed tab was the last one. With one tab, `Cmd+W` does nothing and never closes the window; Close Tab is disabled. This deliberately differs from the macOS convention (§1.3): closing the main window quits Tree (§9.2), so a repeated `Cmd+W` must not end the application. A pinned tab does not close (§27.5).
* A tab's close button and a middle click close that tab, unless it is pinned (§27.5). Closing an inactive tab keeps the active tab and its place.
* Pending edits finish under the shared editing rules before a tab opens, closes or becomes active, as they do before a view change.
* With Vim editing enabled, choosing another tab, opening a tab or closing the active tab returns to Normal mode before the new tab becomes active. A command that leaves the active tab unchanged keeps the current mode.
* The tabs are saved with the notes and reopen after a restart in the same order, with the same active tab and pins (§27.5). The saved location (§16) is that of the active tab. Each other tab reopens at its own Tree place: its current parent, selected node and the selected row's position in the window. A tab that showed Agenda reopens Agenda at the week of Today, as Show Agenda opens it (§23.1). As at any launch, the caret starts at the start of the selected text, and Back has no positions yet (§16.1). A saved place that no longer applies is replaced as §27.3 states.
* A tab that showed a keyword view opened or chosen by Search (§27.3) reopens that keyword view as Search opens it, with its first row selected (§20.16.4), over the Tree place where the view was opened. When the keyword no longer exists, the tab reopens at that Tree place. A tab that showed a keyword view opened in place reopens at the Tree place where the view was opened.
* Opening, closing, moving, pinning and unpinning a tab are pending changes like a selection change: the next save writes them, and none of them saves on its own (§16.1).

### 27.2 Choosing a Tab

* `Cmd+Shift+]` and `Ctrl+Tab` make the next tab active; `Cmd+Shift+[` and `Ctrl+Shift+Tab` make the previous one active. Both wrap around at the ends. **Window > Show Next Tab** and **Window > Show Previous Tab** do the same and are disabled with one tab.
* Holding one of these shortcuts keeps switching tabs at a pace that lets each tab be drawn. The first press and separate presses act immediately. Excess key repeats merge into one pending switch instead of a growing queue, so the switching stops as soon as the keys are released. Releasing a key, another key or pointer press, scrolling, starting text composition or leaving the window cancels a pending switch.
* `Cmd+1` through `Cmd+8` choose a tab by its position, and `Cmd+9` chooses the last tab. A digit past the last tab does nothing.
* In Vim Normal mode, `gt` and `gT` make the next and previous tab active, wrapping around. `{N}gt` chooses tab N and does nothing if that tab does not exist. `{N}gT` goes N tabs back, wrapping even when N exceeds the number of tabs. In the other modes, and in the command and search input lines, `t` keeps its ordinary meaning.
* Clicking a tab makes it active. Choosing the active tab changes nothing.

### 27.3 Tab Places and Shared State

Each tab keeps its own place: the Tree or Agenda view, the current parent, the selected node, the caret offset, in Tree the selected row's position in the window, and the return positions of Back (§7.1). Agenda also keeps its shown day and mode (§23).

All tabs share the document, Undo and Redo history (§10) and node folds (§2.4). Undo in one tab can therefore undo a change made in another tab; it moves the current tab to the change as Undo does. A change in Agenda is shown in the Agenda tab instead: Undo or Redo in a Tree tab makes the tab that shows Agenda active, or opens it as Show Agenda does (§23.1), and reveals the change there. A keyword view stays open (§23.8). Agenda's folded days belong to the tab's Agenda place.

* When a tab becomes active, it shows its place as the user left it. When another tab changed the document or the folds meanwhile, a place that no longer applies is replaced: a selected node that left the tab's current parent leaves the tab at that parent with its heading selected, a current parent that no longer exists leaves the tab at the top level, and a selected node that a fold now hides gives the selection to its nearest displayed ancestor (§2.4). The caret is then at the start of the selected text.
* A tab left in Agenda returns to Agenda at its shown day and marks the current Today, which can differ from the Today of when the tab was left.
* A keyword view opened or chosen by global Search (§20.16.4) stays in its tab until the view or tab closes. Opening its own keyword again in place, such as by `Cmd+click` on an occurrence in the view, keeps it so. Switching back restores the selection if it still exists. A keyword view opened in place by clicking an occurrence and not chosen by Search closes when its tab is left. That tab returns to the Tree place where the view was opened.
* Find (§20.2.26) belongs to the place it searched, so a tab change closes it and focus stays in the editor.

### 27.4 Tab Strip

While two or more tabs are open, the tabs replace the title `Tree` in the window's top strip (§20.5). With one tab the strip shows the title as before.

* The tab title is the text of the tab's current parent. At the top level it is the outline root icon, in Agenda `Agenda`, and in a keyword view the keyword. A current parent without text is titled `Untitled`. A long title ends with an ellipsis, and the full title appears in a tooltip.
* Tabs share the strip width equally, separated by thin dividers. Whatever the number of tabs, the strip keeps an empty area at its right end as wide as the inset that holds the window controls at its left end, and a divider ends the last tab. The strip has a recessed shade a little darker than the document surface; in the dark appearance it is darker still. The active tab has the document background and opens into the location bar below it without a dividing line. Inactive tabs use the secondary text color, and the active tab uses the ordinary text color.
* A tab shows its close button at its left edge while the pointer is over it. Its right edge shows the shortcut that chooses it in a dimmed label, `⌘1` through `⌘8`, and `⌘9` on the last tab. The strip has no add-tab control.
* Dragging a tab moves it: it follows the pointer within the strip and changes places with a neighbor when the pointer passes half of that neighbor's width. The dragged tab is active. A short press without movement only selects it.
* Pressing the strip never takes focus from the editor. The strip outside the tabs, including the empty area at its right end, drags the window, and the window controls keep their standard behavior.

### 27.5 Pinned Tabs

A pinned tab is protected from being closed by mistake.

* **File > Pin Tab** and the `toggle-pin-tab` command (§20.2.30) pin the active tab. The menu item reads **Unpin Tab**, and the command panel shows the command as active, while the active tab is pinned. Pin Tab is available whenever tab commands are (§27), including with one tab; it has no shortcut.
* While a tab is pinned, `Cmd+W`, **File > Close Tab**, the `close-tab` command and a middle click on the tab do nothing, and the tab has no close button. `Cmd+W` on a pinned tab does nothing at all: like `Cmd+W` on the last tab, it does not end Find or Visual and does not close the window. Close Tab and `close-tab` are disabled while the active tab is pinned. To close the tab, unpin it first.
* A pinned tab shows a pin in the place of its close button, always, not only under the pointer. The pin's tooltip reads `Pinned tab`, and assistive technology announces the tab as pinned. With one tab the strip is not shown (§27.4), so a pin is not visible until a second tab opens.
* A pinned tab otherwise behaves as any tab: it keeps its position, can be chosen and dragged, and receives no special shortcut. A tab opened from it is not pinned. Pinning and unpinning change nothing in the document or the tab's place, finish no edit, and are not undoable.
* The pin lasts while the tab exists and is saved with the tabs, so a pinned tab is still pinned after a restart (§27.1).
