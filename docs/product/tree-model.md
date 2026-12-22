# Tree Model

## 2. Tree Model

Example:

```text
Projects
├── Work
│   ├── Task 1
│   └── Task 2
├── Personal
└── Ideas
```

A node may contain child nodes.

The document is an implicit container for the root nodes.

The implicit document container:

* is not a tree node;
* is not displayed or edited;
* may contain multiple root nodes.

At the root level, the user views and edits the root nodes. Below the root level, the user views the immediate children of a real current-parent node.

The user enters a node to view and edit its children.

The node representing the current parent is displayed as contextual information, is visually highlighted, and can be edited inline.

The node whose text field contains the caret is the selected node. When the current parent contains the caret, the current parent is selected and no child is selected.

Below the root level, the current parent is a real tree node, not a fake UI-only title.

If the current parent's text changes, the displayed context must update immediately.

The current parent is not part of `↑` / `↓` sibling navigation, except that `↑` on the first child moves selection to the current parent (see §4.1).

### 2.1 Node Presentation

Plain outline rows align solid circular bullets (7px by default) to the left of the text in consistent columns. Desktop markers scale with the font (§20.3). Keep the chevron, circle and text separate.

The visible center of each row's bullet, disclosure chevron, and selected-node focus indication aligns vertically with the center of the first text line. This alignment holds for wrapped text and remains correct as focus moves between rows. This is a product requirement, not a stylistic preference.

Alignment is judged from the painted result, not only element rectangles. The outer circle and inner point remain concentric; selecting a node changes the point's color, not its size or position. The gutter keeps one first-line reference across different letters, descenders and emoji; it does not follow the ink bounds of each word. Light and dark appearances preserve geometry, including at different display pixel densities.

Nodes with one or more direct children display a muted outer circle surrounding their solid bullet, producing two concentric circles. Nodes without children display only the solid bullet. Clicking the circular indicator enters that node and displays its children; it does not place the caret or edit the node.

Nodes with children display a disclosure chevron to the left of their circular indicator: it points right when the node is collapsed and down when it is expanded. Clicking it expands or collapses that node inline without entering it, moving the text caret, or editing the node. Leaf rows retain the same text alignment without an active disclosure control. The selected node has a separate visible focus indication, whether or not it has children: its bullet is drawn in the ordinary text color instead of the muted gutter color, with the same size and center as the bullet of an unselected node. The editable current-parent heading has no disclosure chevron.

In standard desktop editing, focused or hovered rows show a left drag grip (§11) and a right **Branch actions** button (ellipsis). Archive omits the grip. The button or a secondary click on the bullet opens that row’s menu. Text keeps its own menu (§13.2). Escape or an outside click dismisses the menu. Pointer movement or arrows highlight one enabled action. The first Down or Up starts at the first or last action. Enter runs the highlighted action.

Actions create or duplicate nodes (§5.1), indent or outdent like Tab or Shift+Tab, move branches, toggle stars or strikethrough, cut, copy or paste branches (§27.6), or delete them (§8.1). Star preserves the editor selection even on another row.

**Move to…** always opens centered above the status bar. It offers Top level and searchable notes, excluding the branch and its descendants. Only destinations scroll. Moving appends the branch to the chosen list and selects it. Cancel or Escape preserves the editor and selection.

Node text is always edited inline. A node must not have a persistent input border or card-like container.

Pressing a node row places the caret, selects text, or starts node movement under the hold rules of §11. When hovering an unfocused node, the pointer uses the standard pointer cursor; a focused node uses the text cursor while it is being edited. Holding the left Command key while hovering a hyperlink changes only that hyperlink to the hand cursor and enables Cmd+click opening.

Node text wraps and the whole text is always shown; a node grows in height to fit its text. Wrapping adds no stored line breaks. Each visual line occupies at most 120 times the width of the editor font's zero glyph, wrapping earlier when the window or indentation leaves less room. This limits displayed width, not the stored text length. In standard editing and Vim Insert, `Enter` creates or splits a node (§5.1). Long unbroken strings wrap within the available text width.

**Known limitation.** In a narrow desktop window, deep indentation can leave no room for the text or caret. Widen the window to see more.

The editor uses the window width without a fixed centered page cap. Rows retain 28px of trailing space, reduced to 12px in compact desktop Vim editing (§2.1.1). The text editor keeps its ordinary inner padding. The bullet remains aligned with the first text line, and an attached image remains beneath the full text. The editable current-parent heading wraps under the same width limit.

While the node list contains keyboard focus, only its selected row has a subtle background tint extending from the leading to the trailing edge of the scrolling content area, including the number column, side margins and indentation. When the window loses focus, the current line keeps its tint so the user can still see their place. Moving keyboard focus to another control in the window still removes the tint. Its width does not shrink to the text-width limit. The tint mixes the ordinary text color at 8% over the document surface in either appearance.

* For all text, including soft wrapping, the tint matches the current visual text line's height and position and follows the caret or active selection end.
* A Normal block caret identifies its character's line.
* An active image caret uses a band whose top and bottom coincide with the outer edges of the image's visible focus outline. The band excludes the caption and surrounding spacing. Without a visible outline, the loading placeholder uses its own bounds.
* The tint never changes the text selection.

Other rows retain their normal background and text contrast; hover does not tint rows. Dragging and whole-node Visual selection suppress this tint so their own feedback takes precedence.

The selected node keeps its bullet in the ordinary text color without an extra selection dot. When the editable Tree current-parent heading has the caret, its active line uses the same full-width tint as a node row. Moving focus to a child moves the tint to that child.

The current parent is presented above its children as a larger, bold, editable heading without a bullet. On desktop, rows with children use a heavier weight than leaves. Thin vertical guides run from below each expanded node's ring down its bullet column, leaving chevrons and drop markers clear. A nested chevron sits on its parent's guide, or left of it in a narrow window. The guide ends at a collapsed last child.

The first child is separated from the current-parent heading by the same compact vertical spacing used between node rows. A drag-and-drop target must not introduce an additional blank gap there.

At the root level, the first root node is positioned at the same height as the first child below a single-line current parent, so both levels share the same vertical rhythm.

* An attached image is displayed beneath its node's text and aligned with that node's text column.
* When a node has an image but no text, its empty text editor remains keyboard-editable but occupies no visible row in Normal mode; the image begins at the node's text column. Clicking the blank portion of the node row focuses its text editor. While the image-only row shows no text line, its bullet and selected-node focus indication keep the vertical position they have on a single-line text row, which places them beside the top edge of the image.
* A collapsed empty editor leaves no text-to-image gap: the image starts at the row's top, with its gutter markers within the image's first-line-height area. Selecting an image does not move or resize it; only its frame and band change. When the empty editor becomes visible for insertion, the ordinary spacing between text and image returns.
* In standard editing, Insert and Replace, the focused empty editor displays a normal-height text line with the current mode's caret (§20.2.4). The same presentation applies when the node is shown as the current parent.
* In Normal mode, the image can be the active character after the node's text; the image is visibly marked while active. For an image-only node, the image is its sole character.

#### 2.1.1 Line Numbers

`Ctrl+L` and the `toggle-line-numbers` command toggle ordinary line numbers
in standard editing and every Vim mode. Control is literal on
every platform. Numbers are off initially; the preference survives restarts
separately from the document and does not add undo history or save the document.

Each visible node receives one number, starting at 1 in the current view and
following its displayed order, including expanded descendants. Wrapped text and
image-only nodes each receive one number. Collapsed descendants are excluded;
scrolling and list virtualization do not restart numbering. The parent
heading is not numbered. Changing view, location or folds
recomputes the numbers for that view.

Numbering stays independent of wrapping. In Vim Normal, `j`/`k` still follow
visual text lines (§20.2.9), so the caret can move while the node's number
stays the same.

Numbers occupy a separate, muted, right-aligned column to the left of the outline,
aligned with each node's first text line. They do not replace bullets or fold
controls, enter copied text, or change selection, caret, editing mode or pending
Vim commands. Holding the shortcut does not repeatedly toggle. Modal dialogs,
composition and command/search input keep their own keyboard handling.

The number column fits the digit count of the full visible list, with a
two-digit minimum. Only counting mounted rows would make the column change
width during scrolling. Before hierarchy indentation, text begins 40px after
the column's right edge at the default size. Larger text gets more room between
the chevron, circle and text. Number, disclosure, bullet and text remain separate.

* The usual indent is 20px per level, reducing to 14px at the smallest desktop font. The number column starts 4px from the
  leading edge and keeps its space when numbers are hidden. Toggling numbers
  preserves wrapping and the positions of the controls and text.
* Desktop windows up to and including 400px wide use a 14px indent at the default size and 12px at the smallest size in both
  editing modes. Standard editing keeps space for the drag handle and branch
  menu. Vim starts the column 2px from the leading edge with a minimum width
  of 14px. Hiding numbers in compact Vim releases the entire column. Text then
  starts at 42px before indentation at the default size and can rewrap. The caret stays at the same
  text offset. The font, line height and outline control sizes stay the same.
* Resizing the window across this threshold restores the corresponding layout.
  Adding rows or changing location or folds may change the column width when
  another digit is needed.

This explicit Control shortcut follows the keyboard-first model (§1.3).

### 2.2 Location Path

In standard desktop editing, a compact toolbar on the right shows icons for Undo, Redo, Search, Command panel and Tree shortcuts. On narrow windows the history buttons yield space first. Archive and Top level stay accessible through the existing navigation. Each tool has an accessible name and shows its name and available shortcut on hover or keyboard focus. Enabled controls use the hand pointer.

Opening Tree shortcuts shows common editing and navigation keys. The list takes focus.

* Up and Down scroll by one row.
* Page Up and Page Down scroll by one page.
* Space scrolls down a page and Shift+Space scrolls up a page while the list has focus.
* Home and End jump to its limits.
* Tab focuses Done, where Space activates the button.
* Done, Enter or Escape closes the list and restores the previous focus and selection.

A thin location bar at the top of the application displays the current location.

On desktop, the location bar leaves the path empty at the root. Below the root it starts with a house button followed by the ancestors. The editable heading completes the path while any part of its text area remains in view. When the heading scrolls fully above the content area, its name appears as the last segment in the bar. Scrolling back restores the single heading. Archive keeps its section and path in the bar (§27.6).

The root control is vertically centered in the bar and has a `Top level` tooltip. The document container has no text label in the bar. The `›` separator appears between text segments.

The location path represents the current parent regardless of the selected child. Clicking the root control returns to the root nodes. Clicking an ancestor segment displays that ancestor's immediate children.

When the user clicks an ancestor in the location path, Tree selects the direct child on the path back to the previous location and places the caret at the beginning of its text. Clicking the current-parent segment does nothing.

During a node drag, every ancestor segment accepts the dragged subtree as its last child. Below the root, the root control accepts it as the last root. The current-parent segment and the root destination at root level reject drops. Each path segment's hit region spans its width and the bar's full height. An accepting target shows the ordinary hover-surface color without animation or layout shift. The location bar takes precedence over row targets. Hovering it does not scroll the list. Whitespace rejects the drop. A successful drop displays the destination's children and selects the moved node.

The location bar is confined to a single line. When space is limited, shorter segments are preserved and longer segments are truncated first. A truncated segment ends with an ellipsis; its full text remains available as a tooltip. The bar never causes the window to scroll horizontally, regardless of path depth or segment length.

**Known limitation.** In a narrow desktop window, very long paths can leave individual segments too narrow to see or click. Widen the window to reach them.

The location bar is sticky: it stays fixed at the top of the window while the content scrolls beneath it, and the content never shows through it. The scrollbar belongs to the content area below the bar and never overlaps it.

* On desktop, the pin toggle sits at the right end of the top toolbar after a short vertical divider in both editing modes. A compact window (§9) always floats and hides the toggle. There is no Vim editing toggle in the status bar (§20.2.1).
* When enabled, the application window stays above other application windows, including after another application receives focus. The setting persists across application restarts.
* Each pin toggle reverses the current choice, including while an earlier change is awaiting confirmation. A late reply does not reverse a newer choice.
* The toggle has a visually distinct active state (§20.5) and a tooltip naming its current action (`Pin window on top` or `Unpin window from top`), shown below the toggle while the pointer is over it or it has keyboard focus. The tooltip is drawn by the application, because native `title` tooltips do not appear in the application window.
* Clicking the toggle with the pointer leaves keyboard focus, the caret, and the current Vim mode in the editor; it does not focus an editor when none had focus. Focusing the toggle with `Tab` still gives it keyboard focus.
* macOS may still impose limitations for some fullscreen Spaces.

### 2.3 Maximum Depth

Node depth is counted from the root nodes. A root node is at level 1, its children are at level 2, and so on.

The maximum node depth is 20 levels. A node at level 20 may be entered, selected, and edited normally, but it cannot have children.

If an action would create a node below level 20:

* do not change the document, selection, focus, undo/redo history, or persisted state;
* display `Nodes cannot be nested deeper than 20 levels.` as an operation error.

Sibling creation, multiline paste, image paste, editing, and reordering remain available at level 20 because they do not increase node depth. A drag that would exceed the maximum depth shows the operation error and leaves the document unchanged.

Pasting a subtree or a multi-node Vim register is rejected in full when any copied node would fall below level 20; it is never partially applied or truncated.

A stored document with a node deeper than level 20 is invalid. Tree follows the recovery rules in §16.1.3. On desktop, another saved copy may still open. If none can be loaded, Tree shows the document error and leaves the stored data unchanged.

### 2.4 Inline Expansion

Expansion choices belong to a view. Tree has one root view and one view for each starred node (§2.6). A location uses the view of the nearest starred node among its current parent and that parent's ancestors; without one, it uses the root view. Within a view, every node remembers whether it is expanded, and a node never expanded there is collapsed. Clicking a node's disclosure chevron shows its direct children immediately beneath it, indented to reflect their depth. An expanded child can be expanded in the same way, and collapsing an ancestor hides every visible descendant beneath it. Expanding that ancestor again restores the nested expansion choices beneath it.

* Visible descendants are ordinary editable nodes: the user can click their text, place the caret, edit them, use their circular indicator to enter them, and expand or collapse their children.
* The location path and current-parent heading continue to represent the current location, even when a visible descendant has the caret.
* Motion between nodes (`↑`, `↓`, `j`, `k`, `←`, `→`, `G`, and counted forms) follows the location's visible rows, including descendants shown by inline expansion.
* Commands that act on the tree — sibling creation, deletion, yank and put, and whole-node Visual ranges — use the focused node's actual sibling level and operate on a sibling subtree as one unit.
* Dragging moves a node's whole subtree between visible rows at the level selected by the pointer; it may change the node's parent.
* The Vim fold commands in §20.2 operate on the selected node's own fold and on the folds within the current location.
* `Cmd+E` toggles the selected node's own fold, exactly as `za` does, in every Vim mode and in the same way whether or not Vim mode is enabled: it does nothing on a node without children and on the editable current-parent heading, never moves the caret, and keeps the current Vim mode and any Visual selection, unless the fold hides the whole-node range (§20.2.6). Like the other `Cmd` commands it discards an unfinished Vim command.

Expansion is view state, not a document edit. It creates no undo entry and never saves by itself.

An expansion change is a pending change like a selection change: the idle, volume, and quit triggers in §16.1 save it together with the document.

Expansion choices are kept when the location changes: entering a node shows its children with the choices its view remembers, and leaving it or using the location path shows the destination with the choices made in its view before. Reopening the application restores every remembered choice of the root view and of each starred node's view.

* Every fold change in a location — the disclosure chevron, `Cmd+E`, the Vim fold commands, and the folds that a drop, a shift, `o` or a put opens — changes only that location's view. At the root level, `zM` closes every fold of the root view and leaves the starred nodes' views unchanged.
* A starred node receives its own view the first time it governs the displayed location: a copy of the view its locations would use without the star — the nearest starred ancestor's view, or the root view — limited to the node's descendants. Its rows therefore look as they would without the star.
* When a star is removed, the node's locations use the view of its nearest starred ancestor, or the root view. If that view hides the selected node, its nearest displayed ancestor becomes selected with the caret at the beginning of its text. Undo restores the star and its view; starring the node again in the same session also restores the view. A view is saved only while its node is starred.

If a collapse hides the node containing the caret, the collapsing node becomes selected with its caret at the beginning of its text. Collapsing a branch that does not contain the caret leaves selection and caret unchanged.

When the application opens with a selected node that a collapsed ancestor hides, for example a document saved before expansion was remembered, the nearest displayed ancestor is selected instead, with its caret at the beginning of its text.

Deleting a node retains its remembered expansion choice, including choices for its descendants. Undoing the deletion restores those choices, so restored nodes keep their previous expansion. These retained choices remain view state and do not become part of document history.

Dragging visible descendants moves a sibling subtree as one unit. Gaps are resolved against the visible rows with that subtree removed; a drop level is no shallower than the row below and no deeper than one level below the row above. A gap can therefore indent beneath an ancestor or outdent to an ancestor or the document root. Gaps inside the dragged subtree are invalid and release there changes nothing.

### 2.5 Struck-Through Nodes

A node can be struck through, for example to mark a task as done. A struck-through node draws a line through its text and shows the text in a muted color in every appearance. Hyperlinks inherit that muted color without an underline and remain operable. Inside a selection highlight (§20.2) its text takes the highlight colors and keeps the line. Its circular indicator, disclosure chevron, and attached image are drawn as usual, and its text stays editable.

This presentation applies to Tree, location breadcrumbs, the starred list of global Search, global search results and each node label in their parent paths; path separators remain unstruck. Search-match emphasis remains visible under the line.

* Every node has its own state, independent of its parent and children. Striking a node through, returning it to normal, or changing its children never changes another node's state.
* `Cmd+Enter` toggles the selected node between struck through and normal. It changes only that node: its children keep their own state. It works on every node, including the editable current-parent heading, in every Vim mode and in the same way whether or not Vim mode is enabled. An ordinary click still only places focus or the caret.
* In whole-node Visual mode it acts on the selected sibling nodes instead: when every one of them is already struck through, they all return to normal; otherwise they all become struck through. Their descendants keep their own state. It then returns to Normal mode, as the other whole-node Visual commands do.
* In character Visual mode it acts on the current node and keeps character Visual mode with its selection (§20.2.6). It never moves the caret, does not end Insert mode, and, like the other `Cmd` commands, discards an unfinished Normal-mode command. A pending Replace edit is completed as one edit first and Replace mode ends in Normal mode, as for the other application commands in §20.2.
* `Cmd+Enter` is not repeated by `.` and leaves the Vim register unchanged; `Cmd+Shift+Enter` and `Cmd+Option+Enter` do nothing. It is not part of Apple's standard keyboard shortcuts, so it conflicts with none of them (§1.3).

Each toggle is one undoable change, and undo or redo places the caret at the beginning of the first node it changes (§10). It is a pending change saved by the idle, volume, and quit triggers in §16.1; it does not save immediately. In the locked save-failure state (§16.2) it is rejected like any other document change.

The state belongs to the node and travels with it:

* Splitting a node with `Enter` or a multiline paste keeps the state on the part that keeps the node's identity; the new part starts normal. Nodes created from scratch start normal, including those created with `Enter`, `o`, or `O`.
* Joining nodes with `gJ` keeps the state of the first node, as it keeps its identity.
* Moving a node, by dragging or by `>` and `<`, keeps the state of every moved node, and a node or subtree put with `p` or `P` copies the state of every copied node.
* Copying and pasting text through the system clipboard does not transfer the node's struck-through state.
* Saving and reopening the application keeps every node's state, including the parent states that earlier versions derived from their children. A document saved before struck-through nodes existed opens with every node normal.

Struck-through nodes are always shown in the Tree view and in Search, including starred results.

---

### 2.6 Starred Nodes

`toggle-star-node` in the command panel adds or removes a star on the current real node. It changes only that node, including editable parent headings. It has no default keyboard shortcut. The command shows its active state when the current node is starred.

A starred node also has its own expansion view for the locations below it (§2.4).

Earlier versions could also mark a node. Marks left the product on 2026-12-19 ([ADR 0049](../decisions/0049-remove-marks.md)). Saved or imported notes with marks open as usual: each mark is dropped, a node that was both starred and marked keeps its star and its starred expansion view, and the next save omits the mark (§16.1). Opening them needs no separate save.

A small star replaces the node's circular marker. For the current node, the star itself takes the focused marker's text color; no circular focus dot is drawn over it. The editable parent heading shows a larger star to the left of its text, centered vertically on the first line. Starred Search results also show the star to the left of their text. The indicator is outside editable text and does not change text, caret offsets or the marker's navigation action.

The star is document content. A toggle is one undoable change, keeps selection and caret in place, and uses the ordinary pending-save policy and save-failure lock (§16). A pending Vim Replace edit finishes as a separate change before the toggle, returning to Normal mode. Undo/Redo uses the changed node's beginning as its change site (§10). Stars survive restart, content edits and moves. Subtree copies retain each copied node's star. Newly created nodes start without a star; splitting retains it on the original identity and joining retains the surviving identity's star. Older documents load without stars. Text-only clipboard copies contain no star metadata.

### 2.8 Horizontal Line Nodes

A node row whose whole text is exactly `---` and that has no attached image is drawn as a horizontal line. The line is 1px thick, has the color of the location bar's lower border, and sits at the vertical middle of the first text line. It starts at the text column of the row, right of the circular marker, so the marker and its ring stay untouched, and it reaches the right edge of the row.

* While the node is not the current node, only the line is shown; the `---` text is hidden.
* While the node is the current node, its `---` text is shown and the line continues 3px to the right of that text.
* On the current row and inside a whole-node Visual selection, the line is darker in light appearances and lighter in the dark one, so it stays visible on the row's background.

Only the presentation changes. The text stays `---`: it is edited, searched, copied, and saved as ordinary text, and the caret moves through it as through any other text. Any other text, including `----` or `---` with spaces, is shown as ordinary text. The editable current-parent heading shows `---` as ordinary text.

## 3. Initial State

When no saved document exists, the desktop application creates and displays one empty root node with the caret in it.

Empty nodes follow §19.

---

## 18. Node Identity

Every node has a stable unique ID.

Node IDs must remain stable when a node is:

* edited;
* moved;
* navigated into;
* navigated out of;
* undone;
* redone;
* saved;
* loaded.

A node's ID must not change merely because its position in the tree changes.

---

## 19. Empty Nodes

Empty nodes are valid.

The application must never automatically delete an empty node.

An empty node can:

* remain empty;
* receive text;
* receive an image;
* receive children;
* be deleted explicitly by the user;
* be deleted by pressing `Backspace` when its text is empty (see §8.2).
