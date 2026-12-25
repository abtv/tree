# User Interaction Principles

## 20. User Interaction Principles

The application is keyboard-first.

Text is always edited inline.

Text remains inline in every interaction mode; Vim-inspired modes change keyboard interpretation rather than opening a separate editing surface.

The user normally interacts with the application through:

* keyboard navigation;
* keyboard commands;
* text editing;
* clipboard;
* mouse drag-and-drop for moving nodes in the hierarchy.

The tree hierarchy can be navigated by entering and leaving nodes or inspected and edited through inline expansion. Expansion does not change the current location.

Over ordinary node text, the mouse pointer is an I-beam only when the node editor has focus and standard editing or Vim Insert is active. Vim Normal, Visual, and whole-node Visual use the system arrow, following MacVim's distinction between text entry and navigation or selection. Unfocused node editors and text the user cannot edit — the current name in the location path, the Vim mode indicator, tooltips, status and error messages, and dialog text — also use the system arrow. The house button and the clickable names in the path use the hand pointer.

A primary or secondary press on an area that is not an editor, a control, a dialog or a message — the margins, the space beside and below the node text, or the location and status bars around their controls — leaves keyboard focus, caret, selection and Vim mode in the node editor or Archive row that has them, as the pin toggle does (§2.2). The next key acts there. Such a press still dismisses an open suggestion popup outside it (§20.12). Status and error messages stay selectable text, and scrollbars keep their native behavior.

A secondary press on a button that leaves focus in the editor, such as the pin toggle, a path name or **Branch actions**, keeps the caret and selection too. A press on an unavailable toolbar button does nothing and keeps them as well. In Search and the command panel, a press outside the field keeps the caret in the field, and a secondary press on a row runs nothing.

The desktop app keeps the mouse pointer visible while typing and navigating with the keyboard, in both standard and Vim editing. This deliberately overrides automatic pointer hiding so users can locate the pointer without moving the mouse. It does not change the text caret or pointer shapes.

### 20.1 Very Wide Node Lists

When the current location contains more than 100 visible rows, including inline descendants, the application renders only the rows near the viewport plus a small overscan. The off-screen rows are absent from the DOM: browser find-in-page and assistive technology expose only the mounted rows, and selecting or copying text that spans off-screen rows requires scrolling to them.

Windowing starts at this medium-list size to bound keyboard-driven row updates and browser layout work. It changes no document data, history entries, disk writes or syncs. Mounted DOM and per-row editor state remain bounded by the viewport and overscan, while the logical row projection and height offsets still scale with the displayed list. Splitting, merging or folding across the threshold must preserve focus, caret and text even when the rendering mode changes.

The focused row stays mounted even when it is off-screen, so keyboard navigation, focus restoration, typing, and the caret never lose their input.

A node drag that reaches the top or bottom edge of the content area scrolls the list automatically, so the node can be moved to a position outside the visible rows. This holds in every list that overflows the window, whether or not its rows are windowed; a list that fits the window does not scroll. Hovering the location bar does not scroll the list (§2.2). Autoscroll stops when the drag ends or is cancelled, including when saving locks editing or the source is no longer displayed. Removing that condition does not resume the cancelled gesture.

The content continues to scroll as a single document. The location bar stays fixed (§2.2); the current-parent heading scrolls with the content.

During scrolling, the last painted rows remain visible until the replacement rows and their position are ready together. Large scroll jumps must not expose an empty viewport while waiting for the next visible range. This retains a bounded rendered window rather than mounting the full document, and preserves the selected input and caret.

Replacing estimated heights with measured heights must keep the first visible row at the same viewport position, including its partially clipped top. Measurements above it must not add a jump or reverse the user's scroll movement. Replacing estimated heights does not change the destinations of explicit navigation, caret reveal and restoration; natural scroll limits still apply.

At or below 100 visible rows, the list renders every row, including inline descendants, without windowing.

### 20.3 Typography

Desktop uses the proportional system font for notes, paths, and action names. Keyboard shortcuts, line numbers, and Vim indicators use JetBrains Mono. The bundled
font is distributed under the SIL Open Font License 1.1; the application source remains under the
project's MIT license.

`Cmd++` and `Cmd+=` increase the desktop text size by 1 px. `Cmd+-` decreases it by 1 px. Notes, Archive, Search, the action palette and Tree's dialogs and menus share one size from 10 to 24 px. Tree saves changes and restores the size silently on launch or reload. A missing or invalid preference defaults to 15 px.

The shortcuts work inside each panel, including its fields. Keep it open with focus, query, text selection, highlighted action or result and underlying editor selection and mode intact. Keep the selected item visible after reflow. Image preview zooms only the image (§17.1). A dialog over it changes text size instead.

The current-parent heading scales proportionally. Each note line uses four thirds of the text size rounded up to a whole pixel. The gap between ordinary notes uses one third rounded to the nearest pixel. Line numbers, outline markers, the Vim badge and size feedback scale with the text. Inline images keep their size within the available width. Search and action names and inputs use the note size. Their icons, secondary text, counters and hints scale with it. Narrow windows limit the size of inputs and magnifiers and keep keyboard hints on one line.

About Tree (§9.4), branch actions, Move to, Tree shortcuts, import and quit scale text, icons, buttons and spacing. Keep their default layout at 15 px. Allow wrapping and scrolling in small windows (§25.3).

Outline markers (bullets, outer circles, stars in rows and headings, and disclosure chevrons) stop growing at the sizes they reach with 22 px text. The circular control keeps a click target at least 17 px across even when the visible circle shrinks.

The left side of the status bar shows `Font size 22 px` with the current size for five seconds after the last press, including at either limit.

Text is drawn character by character: the typeface's ligatures and contextual alternates are disabled, so every typed or stored character appears exactly as it is, and a sequence such as `://` never changes the visible position or shape of its characters.

### 20.4 Immediate Interaction

The application does not animate its own interface. Navigation, entering and leaving a node, expanding and collapsing a node inline, creating and deleting nodes, reordering, selection, Vim mode changes, and error states all apply immediately: no transition, easing, or fade stands between the user's action and its visible result.

This deepens the Responsiveness commitment in §1.1: even a smooth, well-performing animation still spends a fixed delay before the user can act on its result, and that delay cannot be removed by animation quality alone.

This does not govern motion the application does not itself decide to add: native macOS window chrome, and scrolling driven directly by continuous user input, such as the page's own scroll position or the drag auto-scroll in §11 and §20.1, whose motion is the direct feedback of an ongoing input rather than a transition inserted after an action completes. It likewise does not govern appearance that follows the scroll position directly and has no duration of its own, such as the scroll-edge fades in §20.6.

### 20.5 Appearance

The application has five appearance choices in the **View > Appearance** menu (§9.3): **Automatic**, **Light**, **Dark**, **Gray**, and **White**. Automatic follows the operating system's light or dark appearance and restyles the open window immediately when the system appearance changes. Each explicit choice keeps its appearance whatever the system uses. Gray and White use light native controls. Choosing an item restyles the open window immediately, including the native window surface, and the choice is saved and restored at the next start. When no choice has been saved, as at the first start, the appearance is Automatic.

The command panel (§20.2.28) exposes the same five choices using `set-appearance-auto`, `set-appearance-light`, `set-appearance-dark`, `set-appearance-gray`, and `set-appearance-white`.

Every appearance preserves the same semantic presentation rules across application surfaces. Palettes may change colors, but must not change completion, link operability, selection or search-match behavior. Struck-through nodes follow §2.5 everywhere, including hyperlinks and parent paths. Global Search result matches follow §20.14. The palette-specific choices below apply only to their stated surfaces.

Search, the action palette, About Tree, branch popovers and import and quit confirmations share a thin border, rounded corners and a soft shadow. In Dark they are slightly lighter than the document. All except branch popovers dim the window lightly.

Search and the action palette match field height, text size, magnifier, tint, inset focus ring and gaps around the field. The field text has the size of the rows below it, and the field is slightly taller than a row. Confirmation buttons wrap as needed and show a ring on focus. `Replace Notes` and `Quit without saving` use the error color.

Text selections use the current appearance's highlight colors. Selected hyperlinks use the same foreground and background as the surrounding text selection in every appearance and editing mode. Any link highlight retained when focus moves to another control keeps that appearance's selection colors.

Save-error and inline image-error messages remain legible against the document surface in every appearance. Dark uses a lighter muted red for these messages. Light, Gray, and White use darker error colors.

The application must not show unintended flashes of a contrasting background during startup, renderer loading or reloading, closing, or system appearance changes. In dark appearance, even a brief white or light-background flash is a visual defect. This applies to the whole application window, including the native surface before the renderer paints and while it is torn down. The native window background matches the document surface from window creation through closing, including after a system appearance change.

Tree first shows a new desktop window with the restored editor or, if loading or rendering fails, the error screen. Neither a blank window nor the loading message appears first. Activating Tree again during startup waits for the same window. Reloading an open window keeps its current visibility.

Desktop note text uses the system font from first paint. Vim's block covers the character under the caret, including narrow and wide glyphs and soft-wrapped text.

The location bar (§2.2) fills the window's top strip. The window has no title or close, minimize and zoom buttons. This deliberate difference from macOS (§1.3) leaves the strip to the path.

* The strip has the same color as the document background in every appearance, with no system title bar.
* The path starts at the left edge of the window, with the house button first.
* The strip outside the toolbar buttons and location path drags the window. Each button takes clicks over its whole area.
* Dragging the house button or a name in the path does too. A press moving under 4px is a click. A drag or a secondary click opens nothing and keeps editor focus, caret and mode.

The desktop strip is 38px tall. A thin line separates it from the content, matching the top of the status bar. Notes leave 8px above the heading and keep top-level rows aligned with children under a one-line heading. Short dividers flank Undo and Redo as a group. Windows up to 510px wide omit these two buttons.

The toolbar icons are centered vertically in the strip, level with the location path. A compact window (§9) has no pin or divider, so the other icons sit at its right edge.

The dark appearance uses a palette adapted from the Emacs port of the Zenburn color scheme, `zenburn-emacs` (<https://github.com/bbatsov/zenburn-emacs>), not from the original Vim theme: a warm gray document surface, soft off-white text, and muted accent colors.

* In the dark appearance, Tree node text uses an eight-color depth palette based on its absolute depth in the document: root nodes use the first color, their children the second, and so on. Nodes deeper than the eighth level use the ordinary text color.
* Entering or leaving a focused parent preserves each node's color, including when the node becomes the editable current-parent heading; indentation remains relative to the current parent.
* The light appearance does not color text by depth. Semantic colors for links, struck-through text, and selection highlights still apply.

* The light appearance is an original palette, not adapted from a published color scheme. Its direction is a soft, paper-like notebook surface, modeled on a note-taking application with a cream background and muted accents and on the dotted-page look of a bullet journal. It uses a warm cream document surface, warm graphite text, warm gray-beige secondary text and rules, and a muted amber selection highlight with dark text.
* The gutter dots of node rows are light warm gray, so they stay quiet beside the text.
* The outer ring of a node with children is a darker warm beige than the surface and its disclosure chevron is a mid warm gray, so both stay visible on the cream surface.
* Links are a muted blue.

The Gray appearance adapts Dayfox from [Nightfox](https://github.com/EdenEast/nightfox.nvim), via its [Ghostty palette](https://github.com/mbadolato/iTerm2-Color-Schemes/blob/master/ghostty/Dayfox), with a custom `#dddddd` background, dark violet text, muted gray-violet controls and no depth coloring.

White uses the Gray palette and styling with a pure white (`#ffffff`) document and window background. Tints derived from the background use the white surface.

Search and command results use the current Tree row's muted selection fill. The field focus ring uses a muted gray-violet. Paths, labels and hints use the secondary text color, and separators are subdued. Visual selections, text selections and the Visual badge share a stronger gray-violet highlight with the ordinary text color. These choices do not change the Light and Dark palettes. The palette's MIT attribution is retained in the distributed stylesheet.

In Gray and White, the Normal and Insert badges, and the `READ ONLY` badge of Archive, use the ordinary text color on a lighter fill of the same gray-violet. Application-drawn tooltips use the secondary gray-violet as their background.

In the dark appearance, Vim mode indicators share a dark gray background and use muted text colors from the document palette: green for Normal, cyan for Insert, and sandy yellow for Visual and whole-node Visual. The Visual indicators retain the shared selection highlight pair.

The active toolbar pin uses the background of the current appearance's `NORMAL` badge, even in other modes or when the badge is hidden. Its icon stays white in Light and uses the ordinary text color in Dark, Gray and White, including on hover. The inactive pin has a transparent background and uses the palette's hover text color on hover. Both states use the secondary color for the keyboard focus outline.

### 20.6 Scroll Edges

Content scrolls at pixel granularity, so a row can be cut at the top or bottom edge of the visible content (§2.2, §20.2). A cut row fades into the document background toward that edge instead of ending in a hard line through its text.

The top fade shows while content is scrolled beneath the location bar, and the bottom fade shows while more content lies below the visible area. At the start of the document there is no top fade, at its end there is no bottom fade, and content that fits the window shows neither. Each fade is shorter than one text row and no taller than the capped context of §20.8, leaves the scrollbar uncovered, and does not intercept the pointer: clicking, selecting, and dragging behave inside it exactly as elsewhere. The fade strength follows the scroll position directly, reaching full strength within the first few pixels scrolled away from an edge.

The edges stay flat: the bars cast no shadow onto the content. A shadow would make the bars look raised above the content, a depth the otherwise flat interface has nowhere else, and it would still show the cut text.

### 20.7 Consistency Across Input Paths

What the application shows and does depends on its state, never on the input path that produced the state. When one command or state can be reached in several ways — mouse, keyboard shortcut, Vim key, menu item, or a restored session — the result is identical in every way: the same appearance, including focus indicators, the same focus target, the same caret and selection, and the same side effects. Opening an image preview with a click, with `Enter`, or with `Cmd+Y` is one example.

A difference between paths is allowed only where this document records it and its reason. An appearance that the platform or browser derives from the most recent input device, rather than from the application's state, is a difference of this kind and is not recorded anywhere: an element that receives focus programmatically shows its focus indicator whether the user last used the mouse or the keyboard.

### 20.8 Keeping the Selection in View

The content area extends from the location bar to the permanent status bar or the window bottom (§2.2, §20.2). When the selection or the caret moves to another node, the content scrolls so the destination is visible and the position it ends in does not depend on the key or direction that led there.

Going back to the node the user entered from (§7.1) is the exception: its row returns to the window position it had before entering, within the limits §7.1 states, instead of following the rules below.

Normal `j`/`k` reveal the destination text line instead of the whole node, including when the caret stays in the same node. The context and minimum-distance rules below apply to that line. A wrapped node is revealed progressively as the caret approaches an edge; a node taller than the viewport does not keep its start visible at the expense of its caret. `J` and `K` apply this rule to the final destination.

The same line rule keeps the caret in view after the other commands that move it inside its node:

* Every other Normal or character Visual motion that moves the caret or the active end of the selection.
* `I` and `A`, for the Insert caret they place.
* A Normal or character Visual command that changes the text, for the caret it leaves, once the changed text is shown. This includes a change command such as `cc`, `S` or Visual `c`, for the Insert caret it places.
* A yank that moves the caret to the start of the yanked text.

An image destination uses the node-reveal rules while its node fits between the contexts. When the node cannot fit, the image is revealed with the text line before it, or alone when the two cannot fit together, so the image caret never lies outside the content area. Commands without a line-reveal rule use the node-reveal rules.

Undo and redo reveal the change site as specified in §10. An opened Search result reveals the line of its first match instead of the start of the row when the row cannot fit between the viewport margins (§20.14.7).

#### Context

* After a keyboard command that reveals a node, the selected node lies at least one context away from the top and bottom edge of the content area, so a node that fits between those contexts never sits in the scroll-edge fades (§20.6) and the next `j` or `k` does not have to scroll first.
* The context is the height of one single-line node at the current note size (25 px by default), not the height of the selected node, so a node that wraps over several lines does not enlarge it. It is capped at a quarter of the content area.
* A keyboard command moves the content by the smallest distance that restores the context, so `j` and `k` at the edge of the window move it by about one node instead of re-centering it, and the stop positions at the top and at the bottom are mirror images.
* `Home`, `End`, `Page Up` and `Page Down` can scroll the content natively and leave the selection where it is. A command that then selects a node, `H`, `M` and `L` included, ends a scroll still in progress and shows that node. So does a press that moves the focus to the text of another node, and a primary mouse press without `Cmd`, `Ctrl` or `Option` on the text of the node already selected. A press that becomes a node drag (§11) ends the scroll without this reveal. A press on a blank area (§20) keeps the focus and leaves the scroll alone.
* A node already clear of both edges never causes scrolling.
* A node taller than the content area minus both contexts shows its start below the top context; its bottom may clip and enter the bottom fade. A node whose start is already at that position does not scroll again.
* The start of such a node never stays in view at the expense of the caret. When showing the start would leave the line or the image of the caret outside the area between the contexts, the content reveals that line or image by the line rule instead, and a line already there stays where it is. This holds in every editing mode for a keyboard command that moves the focus or keeps it on a node it changes. Examples are `h` at the start of the next node, Left Arrow or Backspace there while editing, and Tab on a node whose caret is far from its start. It also holds while typing makes the node taller. The Pointer rule below covers a press.
* Typing keeps the context too. When typed text, or a key that moves the caret within the text being edited, such as an arrow or `Ctrl+N`, leaves the caret line inside a context or outside the content area, the content moves by the smallest distance that restores the context. The line being typed therefore stays clear of the scroll-edge fades (§20.6), also where it wraps in the middle of a node. This holds after a press or deliberate scrolling as well. A caret key, unlike typed text, centers a line that was wholly out of view, as the browser does.

#### Distant Destinations

A destination more than half the height of the content area beyond its nearest edge, such as the target of `G` in a long list, is centered in the content area instead, since the surrounding nodes matter more than a small shift. A node that cannot fit between the contexts keeps the start priority above instead of being centered.

#### Document Edges

* When a move in one direction would stop within two contexts of the start or end of the content, the content scrolls all the way to that edge.
* Whole-node boundary navigation (`gg`/`G`) reaches the document start for the first node, including when it is taller than the area between the contexts. It reaches the document end for the last node when that node fits between the contexts; otherwise its visible start takes priority over reaching the end.
* In Archive, Normal text motions reveal the caret line in the Archive list, including when `k` stays on the first line after manual scrolling. Keep that line visible as wrapped rows finish layout.
* For Normal text-line navigation, reaching the first or last node is not itself an edge destination: the caret's line remains visible while traversing that node. Reaching its first or final text line uses the same directional document-edge snapping rule.
* The content never scrolls against the direction of the move.
* At the start or end of the content the selected node may lie closer to the edge than the context, because nothing can scroll further.

#### Changing Geometry

While a reveal remains current, image loading, row measurement and viewport resizing apply the same rule again so its destination remains visible. A new reveal replaces the previous one. Deliberate scrolling with the wheel, touch, scrollbar or a page-scroll key cancels this correction, so later image loads and measurements do not move the content back under the user. Geometry correction changes neither focus nor the caret, text selection, Vim mode or document history.

#### Pointer

A click or press that selects a node does not move a node that is fully visible, even next to an edge. A node that is not fully visible scrolls into view by the same rules. In node text editors, automatic scrolling to the clicked row waits until a primary mouse press without `Cmd`, `Ctrl`, or `Option` ends and the click or text selection has settled. A stationary click must not become a text selection because the application moved a different character under the pointer. When the row cannot fit, the reveal stops before it would hide the visible line with the placed cursor or active end of a text selection.

#### `H`, `M`, and `L`

**`H`, `M`, and `L`** (§20.2) choose among the nodes that lie wholly outside the contexts, except at an edge where the content is scrolled to its start or end, which keeps no context. They do not scroll, including during later geometry changes, except to show the node once when they end a native scroll still in progress. When no node lies outside the contexts, they choose among the nodes in the whole content area as §20.2 describes; this fallback may select a node within a context or a clipped node and preserves the scroll position.

### 20.15 Operation Errors

An operation error is the message that reports a command or a platform operation that the application rejected or could not complete. The requirement that reports an operation error states its reason text and what happens to the document.

The message appears in the bottom status bar as `Operation failed:` followed by the reason. It uses the error colors of §20.5 and is announced as an alert. It stays until the next successful command. A save error (§16.1) is a separate message, and both can be visible together.

A save error appears as `Changes could not be saved:` followed by the reason. When the desktop application's main process reports the failure of an operation or a save, the reason is that process's error text, for example `Operation failed: Clipboard image is too large (maximum 25 MiB).` or `Changes could not be saved: ENOSPC: no space left on device, write`. It does not include text that the platform adds around the message, such as the name of an internal request.
