# Vim-Inspired Editing

### 20.2 Vim-Inspired Editing

#### 20.2.1 Toggle and Preference

* Vim-inspired editing is optional.
* Edit > Vim Editing switches it on and off. The command panel also offers `toggle-vim-editing` (§20.2.28).
* The status bar shows the mode indicator while Vim editing is enabled, but has no `VIM` button or editing-preference toggle.
* No keyboard shortcut switches it.
* Switching the preference keeps editor focus and applies the caret behavior in §20.2.3.
* The choice persists across application restarts as a user preference stored apart from the document; it is not a document edit, creates no undo entry, and does not trigger a document save.
* On first launch, and whenever no saved choice exists — including installations from before the toggle existed — Vim editing is disabled.

#### 20.2.2 Standard Editing While Vim Is Disabled

* While Vim editing is disabled, the editor is a standard text editor with no Vim modes or mode indicator. Typing inserts text and the caret is a thin line. `Escape` has no Vim action, but can still dismiss an open popup or Find or cancel a node drag under their own rules (§20.9, §20.2.26, §11). Other application commands and editing behavior apply unchanged.
* The commands that exist only as Vim keys in this section — among them the local Vim register with `yy` and `p`, whole-node Visual mode, the Normal-mode image caret, `.` repeat, `Ctrl+d` and `Ctrl+u`, and the `z` fold keys — are unavailable; `Cmd+E` (§2.4), `Cmd+Enter` (§2.5), and `Cmd+Y` (§17.1) remain.

#### 20.2.3 Switching Vim Editing On and Off

* Disabling Vim editing completes a pending Replace-mode replacement as one undoable edit, discards an unfinished Normal-mode command, and clears a character-wise or whole-node Visual selection; a Visual selection or Normal-mode block caret collapses to its start while a text selection made in Insert mode is kept, and a Normal-mode caret on an attached image moves to the end of the node's text.
* Enabling Vim editing enters Normal mode with the block caret on the character at the caret, clamped to the final text character or the attached image; a deliberate multi-character selection is kept instead.
* The local Vim register, the last repeatable change, and the last character find belong to the running session and survive switching Vim editing off and on.
* The rest of this section describes the editor while Vim editing is enabled.

#### 20.2.4 Modes and Escape

* The editor starts in Normal mode, with a block caret on the current character.
* When the current node is empty, Normal mode displays a non-blinking block caret at its only insertion position. This applies to plain and decorated editors, including the current-parent heading, in every appearance and in the browser version.
* Pressing `i` or `a` enters Insert mode, where text entry and all application commands behave normally; Insert mode uses the normal thin text caret.
* Pressing `R` enters Replace mode, where printable input overwrites existing characters and appends after the end of the node.
* The focused text editor in Replace shows a horizontal caret under the character to be replaced, or at the insertion point if there is no character. It uses the browser's normal thin caret if the browser does not support the horizontal shape.
* Pressing `Escape` enters Normal mode from Insert, Replace, or either Visual mode. If a completion popup is open in Insert, the first `Escape` only dismisses it and preserves Insert mode, focus, text and caret; another `Escape` with no popup enters Normal. This deliberate Vim divergence lets users dismiss suggestions without interrupting typing (§20.9, §20.12).
* On an image-only node, `i`, `a`, or `A` followed by `Escape` with no typed text leaves the Normal caret on the sole image character.
* Replace mode started on an active image commits the replacement text before the image; `Escape` then returns to Normal mode with the caret on the final replaced character and the image caret hidden.

#### 20.2.5 Pending Replace and Insert Sessions

* If the user invokes an application undo or redo shortcut, selects all text, cuts or pastes, toggles a strikethrough (§2.5), enters or leaves a node (including with a navigation control), or deletes the selected node while Replace mode has a pending replacement, finish that replacement as one edit before running the command, then return to Normal mode; a select-all, cut, paste, or strikethrough toggle commits it without disturbing the visible text or selection, so the command still acts on what the user selected.
* Quitting the application or closing the window while Replace mode has a pending replacement completes that replacement as one edit before the quit save, so the saved document includes it; a failed save leaves the replacement committed and the application open for a retry.
* The same interruptions during Insert mode leave Insert mode active, since Insert already behaves like other application commands run normally within it.
* After a pending Replace replacement is completed for a quit, the editor is in Normal mode.
* A cut with no selected text leaves a pending Replace replacement uncommitted and Replace mode active.
* When the input blurs to a target that is not a node, a pending Replace replacement is completed as one edit at its typed end, with no step back as `Escape` makes; if the text then ends at the attached image's position, the image caret is active once Normal mode shows.

#### 20.2.6 Pointer Presses and Application Commands

* Mouse clicks and pointer presses place focus or a text selection without changing the Vim mode, except as the next four items and the Visual rules below describe and except that navigation through the location breadcrumb or a node's enter control, and an application command that changes focus or replaces the selection, end whole-node Visual mode for Normal mode and clear its selected range.
* Character Visual mode always has a selection, as in Vim: a command or press that replaces the selection or reaches another node ends it for Normal mode, and one that does neither keeps the mode with its selection. A primary-button press ends it, including a `Cmd` or `Option` click, a `Ctrl` click where it does not open the context menu, and a touch or pen tap; an ordinary press then follows its own selection as described next. A press that opens the context menu (a secondary-button press, or a `Ctrl` click on macOS) keeps the selection for the menu, as Vim keeps a selection its popup menu was opened on.
* A press on node text in whole-node Visual mode ends that mode for Normal mode when the press is released, so the click places the caret like any click in Normal mode; a press that becomes a node drag keeps the mode under §20.2.8.
* In Normal and character Visual mode, an ordinary primary-button press on node text — a mouse or trackpad press without `Cmd`, `Ctrl` or `Option` — sets the mode as Vim does with the mouse enabled. While the press is held, the mode follows it: character Visual mode as soon as the press selects text by dragging, double- or triple-clicking, or `Shift`-clicking, and Normal mode while it has only a caret, including after a drag returns to where it began.
* A single click or drag decides by the character under the pointer, as Vim does: the character whose box holds the pointer, otherwise the nearest character on the visual line at the pointer's height, so a press beside the end of a wrapped line is on that line's last character. A drag that leaves the node above or below it reaches the first or last character of the text, as a text field's selection does.
* A press and release on one character, even with a small movement within it, is a click that leaves Normal mode on that character. A drag that reaches another character selects from the pressed character to the one under the pointer, both included, in either direction. While the button is held, the end of the highlight under the pointer can lag one character behind until the release.
* The release of such a press settles the mode. A selection leaves character Visual mode, anchored at the pressed character and active at the released one; a double- or triple-click selects a word or paragraph forward, and a `Shift`-click extends the selection to the boundary nearest the pointer. A press that leaves only a caret leaves Normal mode on the pressed character.
* Such a press starts a new selection instead of dragging selected text, both in character Visual mode, including over a `Cmd+A` selection, and over a multi-character selection kept in Normal mode. A drag that leaves the pressed node keeps its selection within that node. This holds in Tree and in Agenda notes; a day heading keeps §23.9.
* A held press that ends without its release, because it became a node drag (§11) or the pointer or the window was lost, leaves Normal mode, including a press that began in character Visual mode, whose old selection the press already replaced. A selection it was making does not replace the selection that `gv` restores (§20.2.25). Escape cancels a held double-click, triple-click or Shift-click selection. Its later movement and release leave the Normal caret at the keyboard position.
* While a pointer press is held, another pointer's press or release, such as a finger lifted from a touch screen during a mouse drag, neither ends that press nor settles its click.
* An ordinary primary-button click on node text, in the same node or another, keeps Replace mode. Any pending replacement completes as one edit first; the caret then moves to the clicked position, and the next typed characters overwrite from there. Text typed after the click is a separate edit, so Undo reverts it on its own.
* A double-click keeps the selected word visible and Replace active until typing: the first typed character replaces the selected range once, then subsequent characters overwrite from the resulting caret. This applies to plain and rich text with or without a pending replacement.
* The Replace-mode click rules above do not apply to a click on a navigation control, a click outside node text, such as on a day heading (§23.9), a right-click, or a drag that selects text.
* A select-all, cut, or paste drops an unfinished Normal-mode command before it runs and ends character Visual mode for Normal mode, while a cut or paste leaves whole-node Visual mode and its selected range unchanged. In Normal, character Visual, whole-node Visual and Replace mode, a select-all (`Cmd+A` or the context menu's Select All) then selects the whole text of the node in character Visual mode, as `ggVG` would in Vim, so Visual commands act on it and `Escape` returns to Normal mode; empty text stays in Normal mode, and Insert mode keeps its native selection.
* An application undo or redo, `Cmd+.`, `Cmd+,`, `Cmd+Backspace`, a switch between Tree and Agenda, and a click on the location breadcrumb or a node's enter control likewise drop an unfinished Normal-mode command and end character Visual mode for Normal mode at the caret of the node reached.
* A strikethrough toggle (§2.5), a fold command such as `Cmd+E`, asking Claude with `Cmd+P` (§28.1), and opening Find, Search or the command panel keep character Visual mode with its selection. Collapsing a fold that hides the selected node ends it. Confirming a Find match ends Visual (§20.2.26), and opening a Search result in another workspace tab returns to Normal (§27.1).
* When `Cmd+A` ends whole-node Visual mode, the whole text of the node is selected in character Visual mode.

#### 20.2.8 Drops and Whole-Node Visual Mode

* Whole-node Visual mode ends and returns to Normal mode when a drop changes the selected node's parent, whether it lands between rows, onto a row, or onto a breadcrumb entry.
* Same-parent reordering does not end the mode.
* A node drag ends character Visual mode for Normal mode when the drag starts, however it was pressed, because the drag clears the text selection (§11). A drag of the selected row returns the Normal caret where §11 places the caret; a drag of another row leaves the Normal caret at the active Visual end, as `Escape` does.
* The Vim register and `.` repeat are unchanged by drag-and-drop.

#### 20.2.9 Motions and Undo

Normal mode supports:

* `gg` to focus the current parent when one exists, or the first displayed root node at the root level, and `G` to select the last visible row of the location (or the counted visible row). As in Vim, `{count}gg` selects the counted visible row like `{count}G`.
* `gj` and `gk` are the same motions as `j` and `k`, which already move by displayed line, including a count typed before `g`, in Normal mode, whole-node Visual mode and on Agenda rows.
* Desktop `gt` and `gT`, with or without a count, choose a workspace tab (§27.2).
* `gg`, `G`, `H`, `M`, `L`, `Ctrl+d`, and `Ctrl+u` place the caret on the destination's first non-whitespace text character. An attached image is the destination only when the node has no text; an empty node without an image uses its sole insertion position. These commands clear any saved image return position.
* `h` and `l` to move by character, continuing across visible Tree nodes (§4.3) or Agenda rows (§23.4) at either end. When the node has an image, it acts as a final character after the text, and an image-only node's sole character is its image. **Vim divergence:** crossing row boundaries keeps navigation continuous.
* **Vim divergence:** in Tree and Agenda Normal mode, `j` and `k` move down and up by visible text line, like Vim's `gj` and `gk`, so wrapped notes can be traversed without leaving the node. A count takes the same steps as repeating the motion, so `3j` is `j j j`: each visible text line is a step, and the attached image of every node the motion reaches, including an intervening node, is one step in either direction. At a text boundary they continue through the view's visible rows, including an expanded node's children in Tree; downward entry uses the first text line and upward entry the last.
* In Tree and Agenda Normal mode, `ArrowDown` and `ArrowUp` use the same vertical navigation as `j` and `k`, including counts, wrapped lines, desired horizontal position, images, and node boundaries.
* Consecutive vertical motions remember the desired horizontal position relative to the text column, temporarily clamping at the final character of a short line and restoring the position on a longer line. Another command, pointer placement, a new focus intent, changed text, or a changed window width starts a new desired position. Each motion uses the current wrapping, including after resizing and in windowed lists. Empty text has one position. This deliberately replaces logical-line `j`/`k` with display-line navigation so wrapped text is traversed one visible line at a time (§2).
* A node's attached image remains a separate vertical step after its final text line. `j` enters it after traversing the text; `k` returns to the saved text position. Upward entry from another node selects the image and saves a position on the final text line at the desired horizontal position.
* A downward motion starting on an image starts the next node at text position zero, including when the image was reached during a count. After crossing from an image to text, the actual destination position becomes the desired horizontal position for subsequent vertical steps. `k` on an image-only node moves to the previous visible node. Agenda uses the same Normal text-line and image rules (§23.4). Whole-node Visual and vertical operators use sibling ranges (§20.2.11, §20.2.16, §20.2.23); Tree character Visual follows §20.2.20.
* **Vim divergence:** `J` and `K` are fast vertical motions: they behave as `10j` and `10k` in Normal and Visual modes. A preceding count multiplies the distance (`2J` is `20j`). They preserve the corresponding motion's caret, image, range and boundary rules and never join nodes. Whole-node Visual extends its sibling range; Tree character Visual extends its text selection within the node. These aliases do not apply after operators or prefixes; `gJ` remains the join command. Awaited characters and Insert/Replace text remain literal. This deliberately replaces Vim's join/help bindings with faster navigation.
* When no previous visible row exists and there is no current parent, `k` on an image-only node leaves it selected with its image caret active.
* Only one caret is visible at a time: the text caret is hidden while the image caret is active.
* `l` or `j` from text into the image saves the text position it left; `h` from the image restores that position and applies any remaining count from there. When an oversized `l` count stops on the image at the outer boundary, `h` returns to the final text character.
* The saved text position is cleared when an in-node motion such as `0` or `$` moves to text, an edit lands on text, the caret moves to another node, or pointer input leaves the image, and the image caret is hidden unless the destination is itself an image; it belongs only to the node that saved it, and a destination image never reuses another node's saved position.
* An image-only node has no text position to save, so its horizontal motions, and a `k` clamped at the first root, save none. Horizontal motions can leave it for an adjacent visible Tree node (§4.3) or Agenda row (§23.4).
* At the last row, repeated `j` on an image or on a childless current parent with an image leaves the image caret active. Horizontal motions clamped at an outer boundary also preserve the image caret and any saved text return position.
* An undo, redo, or leave with nothing to do, and a whole-node Visual entry followed by an exit without movement, leave the image caret and its saved text position unchanged, so `k` still returns to the originating text character.
* After a successful undo or redo, the image caret is active exactly when the resulting caret position (§10) reaches the node's attached image.
* `H`, `M`, and `L` to select the top, middle, or bottom node currently visible in the viewport, without scrolling: a node clipped by the viewport edge, or lying within the edge context of §20.8, is skipped while any node lies wholly outside it, and the remaining nodes are used only when none does.
* `{count}H` selects the count-th visible node from the top and `{count}L` the count-th from the bottom, stopping at the last or first visible node when the count exceeds them; `M` ignores a count, as in Vim.
* `Ctrl+d` and `Ctrl+u` to move down or up by half the currently visible node rows.
* `u` to undo and `Ctrl+r` to redo the most recent undoable change.
* `w` and `b` to move between word starts, and `e` to move to a word end; letters, numbers, and underscores form words, while adjacent punctuation forms separate words.
* `W` and `B` to move between whitespace-delimited WORD starts, `E` to move to a WORD end, and `ge` to move backward to a word end.
* Word and WORD motions stop at the beginning and end of the current node and never cross to another node.
* Word and WORD motions and objects use complete visible characters (§4.3). A combining sign stays with its base character, including at the end of an operator or Visual range.
* `f{character}` and `F{character}` to find the next or previous occurrence of a character within the current node, and `t{character}` and `T{character}` to stop immediately before or after that occurrence; a failed search leaves the caret in place.
* `;` to repeat the most recently issued `f`, `F`, `t`, or `T` motion and `,` to repeat it in the opposite direction; repeated finds support counts and never wrap or cross a node. As in Vim, an uncounted repeat of `t` or `T` skips a match adjacent to the caret, so it moves on to the next occurrence instead of staying in front of the same character.
* Character finds step over whole characters: `t` and `T` stop before or after the whole character they found, and an `f` operator range includes all of it.
* `0`, `^`, and `$` to move to the beginning, first non-whitespace character, and final text character; `$` stops at the end of the text row even when an image occupies a second row.
* Lines inside a node and the special keys follow §20.2.33.

#### 20.2.10 Insert, Node Creation and Character Edits

Normal mode also supports:

* `i` to enter Insert mode at the current character, `a` to enter Insert mode after it, `I` to enter Insert mode at the first non-whitespace character of the caret's line, and `A` to enter Insert mode at the end of that line.
* A count before `i`, `a`, `I`, `A`, or `R` repeats the typed text when `Escape` completes the session. For example, `3ia` then `Escape` inserts `aaa` in the typing's Undo step while that step is still open, and `2R` overwrites with the typed text twice. If the requested copies exceed the text limit in §20.2.16, Escape keeps the typed edit once and `.` remembers that single edit. Any other end of the session keeps the text typed once.
* As in Vim, the text typed in one Insert session is one Undo step however long the user pauses; the five-second pause boundary of standard editing does not apply (§10). Leaving Insert mode, moving the caret, or another boundary of §10 ends the step.
* `o` to create an empty first child of the current parent when its heading is selected, an empty first child of the selected node when that node is expanded and has at least one child, or otherwise an empty sibling after the selected node's entire subtree, and enter Insert mode. The displayed location and existing folds stay unchanged. This follows the visible outline: an expanded branch receives a child, while a collapsed branch stays together as a sibling is added; `O` creates an empty sibling above the selected node, but does nothing when the editable current-parent heading is selected.
* On an empty inline leaf, `o` uses the same rule and current-parent boundary as `Enter` (§5.1). A following sibling keeps creation at the same level, immediately after the empty leaf, preserving it and selecting the new empty node at text position zero in Insert mode. A last empty sibling is instead moved one level left, directly after its parent, without creating a node; it stays selected at text position zero in Insert mode, and repeating moves it until the current location boundary, where `o` creates a sibling at the same level.
* `x` to delete the current character, `X` to delete the character before it, `r{character}` to replace it without entering Insert mode, and `s` to delete it and enter Insert mode; when deleting the final text character before an attached image, the Normal caret lands on the image, including when that was the node's only text character.
* `Ctrl+A` and `Ctrl+X` add or subtract the preceding count (one by default) from the number under the cursor, or the next number to its right within the same node. They use Vim's `defaults.vim` number formats: signed decimal, unsigned `0x` hexadecimal and `0b` binary; leading zeros retain their width where possible and do not imply octal. Arithmetic uses Vim's 64-bit range.
* After a number change, the caret lands on the final digit, Normal remains active, and the register is unchanged. Each successful edit is one Undo step and is repeatable with `.`; a count before `.` replaces the saved counter count for subsequent repeats. Hexadecimal letter case follows the rightmost letter, including the `x` or `X` prefix. With no matching number, including on an attached image, nothing changes. A pending operator, prefix or awaited character is discarded without editing. These commands apply to Tree and Agenda notes. Calendar headings remain unchanged.

#### 20.2.11 Operators

Normal mode also supports:

* `d`, `y`, and `c` followed by an in-node motion (`h`, `l`, `w`, `W`, `b`, `B`, `e`, `E`, `ge`, `0`, `^`, `$`, `f`, `F`, `t`, `T`, `;`, or `,`) to delete, copy, or change the covered text; `dw`, `d$`, `cw`, `c$`, and `yw` are supported examples; `c` enters Insert mode after changing text.
* `d`, `y`, and `c` followed by `j` or `k` to operate on whole subtrees: `dj` covers the current node and the next sibling, `d2j` the current node and the following two, and `dk` the previous sibling and the current node, each including every descendant.
* The operator and motion counts multiply and clamp at the first and last sibling, so at a boundary the range is the current node alone; expanded descendant rows never count as separate members, and the range never includes the editable current-parent heading, on which these commands do nothing. `y` copies the ordered forest into the local Vim register, `d` copies and removes it as one undoable command, and `c` copies it, replaces the whole range with one fresh empty node at its first position as one undoable command, and enters Insert mode in that node. A command that cannot complete changes neither the document nor the register.
* `D` as `d$` and `C` as `c$`, operating from the caret through the end of the caret's line, and `Y` as `y$`, copying that text into the local Vim register without changing the document or the saved change for `.`.
* `gu`, `gU`, and `g~` followed by an in-node motion or text object to lowercase, uppercase, or toggle the case of the covered text, and `guu`, `gUU`, and `g~~` for the caret's line.
* Counts follow the underlying motion and multiply when given on both sides (`2gU3w`); a count before `guu`, `gUU`, or `g~~` adds the following lines of the node. The caret moves to the start of the covered range, and a range that matches nothing, or whose case does not change, changes nothing.
* A hyperlink's text is its address, so these commands, like Visual `u`, `U`, and `~`, change the case of the text around a hyperlink and leave the hyperlink's own text and link intact; children and attachments are preserved.
* `gu` takes the `u` key after the `g` prefix as its continuation instead of discarding the prefix.
* A case operator followed by `j` or `k` changes nothing.
* `cc` and `S` to clear the caret's line of the node's text (the whole text of a single-line node) and enter Insert mode without deleting its subtree or metadata; a count also clears the following lines.
* As in Vim, a change command (`c` with a motion or text object, `cc`, `C`, `s`, `S`, and character Visual `c` and `s`) and the text typed in the Insert session it starts are one Undo step while that step is still open (§10): `cw`, typed text, `Escape`, then `u` restores the text before `cw`. A change command with no typed text after it is one Undo step of its own.
* `~` to toggle the case of the current character and advance, with a count toggling additional characters without crossing the node boundary; it advances onto an attached image when the changed text ends immediately before the image.

#### 20.2.12 Node Commands

Normal mode also supports:

* `yy` to copy the selected node and its entire subtree into the local Vim register.
* `dd` to delete the selected node and its subtree using the normal node-deletion behavior.
* `gd` to enter the selected node, with the same behavior as `Cmd+.`.
* `Enter` to open the image preview when the caret is on the node's image, or open the hyperlink at a text caret in the system's default hyperlink application, with the same behavior as `Cmd+click`; it does nothing when neither applies.
* `Ctrl+o` to go back one parent level, with the same behavior as `Cmd+,`.
* `v` to enter character Visual mode.
* `V` to enter whole-node Visual mode when a displayed sibling is selected; the editable current-parent heading cannot be selected with `V`.

#### 20.2.13 Put Commands

Normal mode also supports:

* `p` and `P` put the contents of the local Vim register. A text put inserts after or before the current character (§20.2.21).
* A node or sibling-forest put with `p` follows the same visible-outline rule as `o`: on an expanded selected node with children, it puts the content as the first children; on a collapsed node or a leaf, it puts after the node's entire subtree as siblings. The displayed location and existing folds stay unchanged, and the first inserted node is selected. `P` puts siblings before the selected node, like `O`.
* On the current-parent heading, `p` puts first children even when it has no children; `P` does nothing because a sibling of the heading would lie outside the displayed location. Putting a node into its own children is rejected with the descendant error below, because the target lies inside the source. A text put is unchanged by this rule.
* A plain-text put from an image caret inserts the text before that image and leaves the Normal caret on the final inserted text character, with the image caret hidden.
* `gp` and `gP` put like `p` and `P`, with the same counts and rejections, but leave the caret immediately after the inserted content. For text, the Normal caret is on the character after the inserted text, clamped to the final text character, or to the attached image when the inserted text ends immediately before it. For a node put, the node that follows the inserted forest is selected, or the last inserted node when none follows; after a put into the children of a node, that is the node's former first child.
* In Visual modes `gp` and `gP` are not commands.
* `gp` and `gP` with an empty register change nothing.

#### 20.2.14 Join Commands

Normal mode also supports:

* `gJ` to join the current node with the next sibling; a count joins that many siblings (at least two), clamped at the last sibling, and a node with no following sibling, or the editable current-parent heading, makes no change.
* `gJ` concatenates the texts unchanged, without trimming or inserting spaces.
* The first node keeps its ID, hyperlink ranges move with their text, and the children of every joined node follow in sibling order with their IDs intact; children keep their depth, so a join never exceeds the maximum depth (§2.3).
* If only one participating node has an attachment, the result keeps it; if two or more have attachments, even the same one, the whole join is rejected with the operation error `Cannot join nodes that both have attachments` and changes nothing.
* A join is one undoable command, leaves the local Vim register unchanged, and puts the Normal caret at the first character of the appended text, clamped to the final text character or the attached image.
* Whole-node Visual `gJ` joins the selected range the same way and returns to Normal mode; a range that cannot join keeps whole-node Visual mode and its selection. Character Visual `gJ` is not a command.

#### 20.2.15 Fold Commands

Normal mode also supports:

* `zc`, `zo`, and `za` to close, open, or toggle the selected node's own fold, and `zC` and `zO` to close or open that fold together with every fold inside it. A fold is one node's direct children, shown or hidden exactly as its disclosure chevron shows them. These five commands do nothing on a node without children and do nothing on the editable current-parent heading, whose children are the displayed location itself.
* `zM` closes every fold in the current location, and `zR` opens every fold in the current location recursively.
* Fold commands never move the caret, except that `zM` selects the displayed ancestor of the caret with its caret at the beginning when closing the folds would hide the caret (§2.4).
* Counts do not apply to fold commands.

#### 20.2.16 Counts and Operator Scope

* Numeric prefixes repeat in-node motions and text edits, including operator motions (`3w`, `2dw`, `3x`, and `2r{character}`). `3j` and `5k` repeat the display-line and image steps defined in §20.2.9 and §23.4 for Tree and Agenda, clamping at the view boundaries. Counts also apply to node commands: `10G` selects the tenth visible row of the location, clamped to the last visible row; `3dd` deletes the current node and the next two displayed sibling subtrees, clamped at the last sibling, as one undoable command, and `2yy` copies the current node and the next sibling subtree into the local register as an ordered forest.
* `dd` and `yy` cover every descendant, whether or not it is expanded.
* A `dd` that changes nothing (for example on the current-parent heading) leaves the register unchanged.
* A count on `p` or `P` repeats the most recent subtree register that many times, assigning fresh IDs to every copy, and inserts all copies as one undoable command; a put rejected by the depth limit (§2.3) or by ancestry inserts no copy.
* Plain-text `p` and `P` repeat the register value by the requested count in one edit.
* When Insert, Replace or a register put makes multiple copies, their combined text may contain up to 1,048,576 UTF-16 code units. A repeated subtree put may copy up to 10,000 nodes, including descendants. For Normal and Visual puts, `gp`/`gP`, and counted dot replays of these edits, Tree checks the entire request first. An oversized put or dot consumes the command and preserves the document, register, selection, mode, history and saved change. A single copy has its ordinary behavior.
* `0` remains the beginning-of-line motion when no count is pending for that part of the command. For example, `2d0` deletes to the line start, and `d10w` deletes with a motion count of ten.
* Counts do not extend in-node text edits across nodes. They apply to the Normal commands described above and to Normal `gJ` (§20.2.14). In whole-node Visual mode, counts apply to `>`, `<`, `p`, `P`, `j`, `k`, `J`, and `K` (§20.2.23). Sibling creation and fold commands do not take a count.
* In Tree and in both editable and read-only Agenda rows, `u`, `Ctrl+r`, `Ctrl+o`, `Ctrl+d`, and `Ctrl+u` do not accept a count. Each of them discards a command that is still being assembled — a pending count, operator, prefix, or a command awaiting a character — without scrolling, moving the caret, or applying undo or redo. Leader follows its own interruption rules (§20.2.32). A command awaiting a character takes plain `u` as that character instead. In an editable row, a pending `g` takes plain `u` as the `gu` operator.
* Word-motion deletion and yanking stop at the next word start. From non-whitespace, `cw` and `cW` change through the word or WORD end. The last step of a counted change skips whitespace, including empty lines, when it needs to reach that end. If no word follows, it ends at the end of the node's text. The `$`, `e`, and `E` ranges include the character at their far end. The `ge` range also includes the character under the caret, as in Vim, and `ge` from the first character makes no change.
* A yank leaves the caret on the first yanked character, as in Vim, so `yiw`, `yb`, `y0`, and `yF{character}` move it back while `yw` and `y$` leave it in place.
* Text operators affect only the current node's text, preserving the node, children, hyperlinks outside the edited range, and attachment.
* `dd` and `yy` remain whole-subtree commands, with counted forms operating on a forward sibling range.

#### 20.2.17 Text Objects

* Text objects may follow `d`, `y`, or `c`, and may be selected in character Visual mode.
* `iw`, `aw`, `iW`, and `aW` select a word or whitespace-delimited WORD, with `a` including adjacent whitespace where available.
* Counts follow Vim: `iw` and `iW` count each word/WORD run and each intervening whitespace run. `aw` and `aW` count only words/WORDs. Starting an around object in whitespace includes that leading run and the requested following words without adding trailing whitespace. Otherwise, around objects prefer trailing whitespace and include preceding whitespace when none follows. If the requested count is unavailable within the node, the command makes no change.
* Inner and around quote objects use `"`, `'`, or backtick; bracket objects use either delimiter of `()`, `[]`, `{}`, or `<>`.
* Quote objects follow Vim on the caret's line: on a quote, the pair is found by counting quotes from the line start; elsewhere the nearest quote before the caret opens the pair, or the first quote after the caret when none precedes it, so the object between two quoted strings is the text between them. A backslash escapes a quote. An around quote object also includes the whitespace after the closing quote, or before the opening quote when none follows; a count of two or more on an inner quote object includes the quotes without whitespace.
* Inner objects exclude delimiters; around objects include them.
* Bracket objects choose the nearest enclosing matched pair and counts choose successively outer pairs.
* Unmatched objects make no change. An empty inner object preserves the current selection in character Visual mode. A Normal-mode change can still enter Insert inside an empty matched pair.
* Text objects stay within the current node.

#### 20.2.19 Dot Repeat

* `.` repeats the last completed Vim change at the current caret or node, including text changes, counted `dd`, subtree puts, shifts, joins, case commands, `o` and `O` with text typed before Escape, and whole-node Visual mutations.
* A completed Insert, change, or substitute session that ended with Escape is recorded as a text change and repeats at the current caret in any node, including a different one.
* When a repeated change edits two separate ranges, it preserves hyperlinks between them. One undo restores both ranges.
* An Insert session that was interrupted by `Enter` or a split, breadcrumb or enter-control navigation, pointer focus, an application shortcut, a Vim toggle, undo or redo, or a shutdown flush is not recorded, and the previous repeatable change is kept. This includes creating a sibling while focus stays on the original node and toggling strikethrough with `Cmd+Enter`.
* This interruption rule also applies to structural Insert sessions started by `o`, `O`, or whole-node Visual `c` or `s`. The focus transfer that creates their new node does not interrupt the new session. A text pointer press, including one within the same node, interrupts recording.
* Select-all, cut, and paste interrupt Insert recording through keyboard shortcuts, the editor context menu, and native paste events. Insert mode stays active and the command edits or selects the current text normally. Copy and a cut with no selected text do not interrupt recording.
* A repeated deletion-only Insert edit leaves the Normal caret one position left of its insertion point, clamped at the beginning, as the original Escape does.
* Repeated `o` opens a first child of the current node when the original `o` opened from a parent heading, or, when the original `o` opened from a selected node, applies the `o` rule above to the current node (a first child when expanded with children, otherwise a sibling after its subtree); repeated `O` opens a sibling above the current node.
* As in Vim, a count before `.` replaces the count of a repeated text change, so `3x` followed by `2.` deletes two characters and a later `.` keeps the new count; this covers operators with a motion or text object, `x`, `X`, `s`, `r`, `~`, case operators, line commands such as `cc`, `S` and `gUU`, Insert and Replace, and text puts. Other repeated changes — structural commands and a character Visual put — repeat that many times, stopping at the first failed repetition and keeping those that already completed.
* Each structural repetition is a separate undoable command and subtree puts assign fresh IDs on every repetition.
* A counted `.` can run up to 100 structural repetitions per command. This includes creating empty nodes with `o` or `O`. Tree rejects a higher count before the first edit. Repetitions that copy text or nodes also respect the combined limits in §20.2.16.
* A repeated whole-node mutation applies to the original number of siblings starting at the current node; if that many siblings are unavailable, it makes no change.
* A repeated `p` applies the put rule above to the current node, so it goes into the first children of an expanded branch or the current-parent heading, and after a collapsed branch or a leaf.
* A repeated put uses the originally incoming value and copy count even if a Visual `p` has since exchanged the register; a repeated `gp` or `gP` uses the post-put destination of §20.2.13.
* Motions, yanks, and failed changes do not replace the saved change.
* Every individual command and repetition is atomic: when it cannot complete in full, it changes neither the document, the register, the history, the focus, nor the saved change for `.`.

#### 20.2.20 Character Visual Mode

* Visual mode selects characters only within the current node and uses the same highlight as whole-node Visual mode. A deliberate multi-character selection that stays in Normal mode, such as one kept when Vim editing is turned on, uses that highlight too, while the one-character Normal-mode block caret keeps its own block styling. A pointer selection enters this mode (§20.2.6).
* The Normal-mode character and word motions extend the selection.
* Temporarily leaving and returning to the application window, opening and closing an image preview (§17.1), or canceling the quit-without-saving confirmation (§16.2) retains the active Visual endpoints when the selected node is unchanged. The next motion extends the existing selection; editing commands use that selection when editing is available. Insert and Replace sessions keep their ordinary blur completion rules (§20.2.5).
* In Tree and Agenda, `j` and `k` move the active endpoint down or up by visible text line, preserving the anchor and desired horizontal position. Counts and `J`/`K` use the same steps. In an editable row, `gj` and `gk` use the same motion as `j` and `k`. They clamp at the first or last text line without selecting another node, Agenda row or attached image; empty and single-line text remain unchanged. The active endpoint stays visible. Other commands, pointer placement, focus changes, changed text or window width reset the desired position. This deliberate Vim divergence matches the display-line Normal navigation of both views; in Agenda it applies within the current row (§23.4).
* `o` exchanges the active and anchored ends. `v` and `Esc` return to Normal mode with the caret at the active endpoint, in either selection direction and after exchanging ends. When an image selection's active endpoint is on text, exiting leaves the image caret hidden and clears the saved image return position.
* `y` copies the selection into an application-local plain-text register; `d` and `x` copy and delete it; and `c` and `s` copy and delete it before entering Insert mode.
* When Visual deletion removes the final text character before an attached image, the Normal caret lands on the image.
* Visual `u`, `U`, and `~` lowercase, uppercase, or toggle the case of the selection and return to Normal mode with the caret at the start of the operated range. The `gu`, `gU`, and `g~` forms do the same.
* Visual `p` replaces the selection with a non-empty plain-text register and then stores the removed selection as the new register; Visual `P` performs the same replacement and keeps the incoming register. A count repeats the incoming text before the replacement, in one edit. A successful put returns to Normal mode with the caret on the final inserted character.
* A Visual put with an empty or structured subtree register, or one the application cannot apply, does nothing, leaves the register unchanged, and remains in Visual mode.

#### 20.2.21 Registers and Puts in Normal Mode

* In Normal mode, `yy` copies the selected node and its entire subtree, while `dd` copies it before deleting it.
* When the register holds plain text, `p` and `P` insert that text after or before the current character.
* When the register holds a subtree or sibling forest, `p` and `P` insert copies of its nodes and descendants at the positions defined in §20.2.13.
* Subtree puts preserve text, hyperlinks, and attachments and assign fresh node IDs to every pasted node.
* Yank, delete, case and successful plain-text put commands keep Normal mode active. A successful change command enters Insert mode (§20.2.11).

#### 20.2.22 System Clipboard

* Vim yanks and Normal-mode `dd` also copy content to the system clipboard for external applications under the rules below.
* Normal `dd` excludes descendants from the system clipboard even when the local register includes the node's subtree.
* Copying to the system clipboard does not change the local register or the behavior of `p` and `P`.
* In character Visual mode, `y` copies only the selected text within the current node to the system clipboard.
* In Normal mode, a `y` operator within the node's text, such as `yw`, `yiw`, `y$` or `Y`, copies the yanked text in the same way. A yank that covers no text leaves the system clipboard unchanged.
* `yj` and `yk` copy their sibling range as whole-node Visual `y` copies the same selection.
* In Normal mode, `yy` on text copies the current node and all descendant text, including collapsed descendants, using the same preorder and four-space indentation as whole-node Visual `y` below. Counted `yy` copies the actual selected sibling forest, clamped at the last sibling. A single empty text leaf leaves the clipboard unchanged. Uncounted `yy` also copies the current-parent heading and its subtree without entering Visual mode.
* On an image caret, `yy` copies no text to the system clipboard: one actual selected root copies its attached image; a counted yank covering multiple roots leaves the system clipboard unchanged. Text and image are copied separately, never together. The local register still contains complete subtrees.
* Normal-mode `dd` copies only the removed node's own text or attached image according to the caret position before deletion. A deletion that changes nothing or removes multiple sibling nodes leaves the system clipboard unchanged. Clipboard failure reports an operation error without undoing the deletion or changing the local register; it does not affect undo or local puts.
* A dot repeat of `dd` copies as the `dd` it repeats. Each repetition of a counted dot is one deletion that starts from the caret the preceding deletion left, so the system clipboard holds what the last copying repetition removed.
* In whole-node Visual mode (`V`), when exactly one leaf is selected, `y` copies its entire text when non-empty, including when it also has an image; otherwise it copies the attached image when present.
* For any larger whole-node Visual selection, `y` copies all selected subtree text, including collapsed descendants, in preorder. Lines are joined by newline characters with four spaces per nesting level relative to each selected root. Empty and image-only nodes contribute empty text entries with their nesting indentation; entries at the beginning and end are retained. Images are not included in this text export. The local structured register retains them.
* Text copied by these Vim commands is plain text: hyperlink characters are included exactly as selected or stored in the node, without hyperlink formatting or a separate clickable representation.
* An operation on a single leaf with neither text nor an image, or an empty character-wise text selection, leaves the system clipboard unchanged; copying nothing never clears it. Normal `dd` also leaves it unchanged when the current node has neither text nor an image.
* Empty entries within a multi-node whole-node Visual yank follow the newline rule above.

#### 20.2.23 Whole-Node Visual Mode and Shifts

* Whole-node Visual mode (`V`) selects a contiguous range of siblings at the currently displayed level — not the location's visible rows (§2.4) — including every selected node's descendants.
* Highlight every visible descendant of the selected siblings, including the final selected branch. Selection does not expand collapsed branches.
* `j`, `k`, `gg`, and `G` extend the range, and `j` and `k` accept a count that moves the active end that many siblings, clamped at the first and last sibling, without changing the selection's direction; `J` and `K` move ten times that count as specified in §20.2.9; `o` exchanges its ends.
* A motion clamped at the active end keeps the range, caret position, and any active image caret with its saved text return position.
* The current-parent heading is excluded.
* `y` copies the selected subtrees into the local register; `d` and `x` copy and delete them; `c` and `s` copy and replace them with one empty node before entering Insert mode; `u`, `U` and `~` lowercase, uppercase or toggle the case of text in the selected subtrees, leaving each hyperlink's text and link unchanged (§20.2.11). As in Vim's linewise Visual mode, `D` and `X` act as `d`, `Y` as `y`, and `C`, `S` and `R` as `c`.
* `p` replaces the selected subtrees with fresh-ID copies of the node register and then stores the removed subtrees as the new register; `P` performs the same replacement and keeps the incoming register. A count repeats the whole incoming register that many times, with fresh IDs for every copy, in the same replacement. A put rejected by the depth limit (§2.3) or by ancestry changes neither the document nor the register.
* These structural mutations are each one undoable command.
* `>` moves the selected siblings, in order and with all descendants, to the end of the children of the unselected sibling immediately before the range; `<` moves them out of their parent to directly after that parent.
* Unselected children stay under the original parent.
* In character Visual mode, the same keys move the current node with its whole subtree.
* Both keys keep the mode, the selection's endpoints and direction, and the selected character offsets, and leave the local Vim register unchanged. They open the collapsed fold that receives a moved range, so the selection stays visible, and change the displayed location only when `<` moves the selection out of it, in which case the location becomes the selection's new parent.
* A count before `>` or `<` requests that many successive one-level moves as one undoable command and makes no change unless every level is possible. These cases make no change and show no error: `>` with no preceding unselected sibling, `<` on a root node, and any selection that includes the current-parent heading. A move that would place any moved node below level 20 (§2.3) shows the maximum-depth operation error and changes nothing.
* Normal-mode `>>` and `<<` are not supported.
* In Normal mode a multi-node register can be put before or after the current node.
* A node put whose target is a descendant of any source node reports an operation error and leaves the document unchanged.
* Empty or plain-text registers cannot be put in whole-node Visual mode.
* A whole-node Visual put that is rejected, or blocked while persistence is locked, changes neither the mode nor the selection.
* Leaving whole-node Visual mode with `Escape`, or by a mutation command that ends it, clears an unfinished `g` prefix, so a later Normal-mode `d` starts a delete instead of running `gd`.
* `V` also leaves whole-node Visual mode for Normal mode, clearing an unfinished `g` prefix the same way.

#### 20.2.24 Tab and Shift+Tab

* When a node editor has keyboard focus, plain Tab moves the focused node and its whole subtree in one level, and Shift+Tab moves it out one level. While completion suggestions are open, plain Tab instead accepts the selected suggestion (§20.9, §20.12); Escape then Tab permits the ordinary structural action. In whole-node Visual mode, these keys move the selected sibling range; in every other Vim mode and in standard editing, they move only the focused node.
* The move keeps the editing mode, focus, caret, and text selection. In Normal mode it discards an unfinished command. In Replace mode it commits any buffered replacement as one undoable edit, performs the move as a separate command, and continues in Replace mode with a new replacement session at the same caret. In Insert mode the move ends the current text undo session and keeps Insert mode active.
* Whole-node Visual mode keeps its range through the move, and an active image caret keeps its saved text position.
* Each Tab press requests one level and uses the same maximum-depth behavior as `>` and `<`.
* When Tree has a current parent, Shift+Tab does not move a direct child of that parent, or a selected range of its direct children, outside the current location; it is a no-op that preserves the pending edit session and editor state. A deeper descendant may move out one level when it remains inside the current parent's subtree. This location boundary applies to Tab shortcuts only, not to Vim `<`.
* Outside a node editor, Tab and Shift+Tab retain native focus traversal, including navigation to the status-bar controls. This node-focused Tab behavior is a deliberate exception to macOS focus traversal, in service of the keyboard-first editing model (§1.1).

#### 20.2.25 Restoring a Selection with gv

* Normal `gv` restores the most recent character-wise or whole-node Visual selection with its direction. After a Visual put it selects the incoming content, and after a shift it selects the moved range.
* The selection is remembered by node identity, only for the latest selection and only within the running renderer session.
* Any change that deletes or replaces a node of the remembered range, or removes a remembered character offset from the node's text, invalidates it; `gv` then does nothing and shows no error. A character offset is removed when the text becomes shorter than the offset, or becomes empty after it held text. A whole-node range whose nodes are no longer one contiguous sibling range in their original order, including because other nodes were inserted between its ends or the nodes were reordered, is invalid.
* When the restored range is hidden by a collapsed fold or is not displayed at the current location, `gv` does nothing. The current Tree, keyword view or Agenda supplies the displayed rows. In Agenda, restoring a selection selects the visible note in its own day.
* `gv` does nothing in a Visual mode.

#### 20.2.27 Unsupported Keys, Composition and Selection Offsets

* Unsupported unmodified keys do not edit text in Normal or Visual mode.
* In Normal mode, `s` after a pending `y`, `d`, or `c` cancels that operator without changing the text, caret, register, or dot repeat. The next key starts a new command.
* In character Visual mode, uppercase `S` is unsupported and leaves the selection and mode unchanged.
* Application shortcuts using modifier keys retain their existing behavior.
* Vim handling is suspended during native text composition in the editor that started it. Removing that editor or moving focus to another control releases the suspension, even if the original editor receives no composition-end event.
* While the same editor has focus, a new text decoration, such as a Find match or date, waits until composition ends before changing the editor or its markup.
* The caret placement that follows a completed composition does not override a newer native caret movement.
* Reading a text selection's offsets preserves its endpoints and direction, including backward selections in rich text editors.

#### 20.2.32 Leader Commands

In Vim Normal and character Visual modes, `Space` is Tree's Leader. A Leader command started in character Visual mode follows the rule of §20.2.6 for application commands: `<Leader>tk` acts on the selection and returns to Normal mode (§20.16.1), while a command that neither replaces the selection nor reaches another node, such as Search, a mark or star toggle or `<Leader>e`, keeps character Visual mode with its selection. These sequences work when focus is on a Tree node editor, an Agenda editor or row, or a keyword heading (§20.16.4):

* `<Leader>s` opens Global Search (§20.14). There are no separate Leader lists for marked nodes, starred nodes or keywords.
* `<Leader>r` goes to the Tree root, using the destination of the root breadcrumb (§7.1). From Agenda or a keyword view, it uses the Tree location that view returns to. It retains the selection and caret if that location is already the root. At the Tree root it does nothing.
* `<Leader>tm` toggles the selected node's mark (§2.7), and `<Leader>ts` toggles its star (§2.6). `<Leader>tk` toggles a keyword (§20.16.1).
* `<Leader>q` quits Tree like the `quit` command (§20.2.30), including save-before-quit; in the browser it uses that command's save-and-close behavior.
* `<Leader>p` switches between Tree and Agenda using the same opening and focus restoration as Show Agenda and Show Tree (§23.1). Holding `p` does not switch views again.
* `<Leader>e` toggles the selected Tree node's fold (§2.4) or the selected Agenda day's fold (§23.5), with the same behavior as `Cmd+E`.
* `<Leader>ha` opens About Tree (§9.4) and returns focus to the same editor or Agenda row when closed.
* `<Leader>hh` opens a read-only outline of Leader shortcuts in the same window, with all branches expanded. Tree navigation, folding, text selection and copy work on the reference, without editing it or the notes. Press `<Leader>hh` again in Normal mode to return to the originating Tree or Agenda selection. Escape clears pending keys, exits Visual or dismisses Find before returning. `<Leader>p` leaves the reference and switches from the underlying view; `Cmd+P` does nothing there. In the browser, the Tree and Agenda menu items can also leave the reference and select their named view.
* `<Leader>fe` starts Export Notes… and `<Leader>fi` starts Import Notes… (§24.3, §24.4, §25). Each uses the same availability, file selection and confirmation as its menu action.
* `<Leader>tf` toggles Float on Top in the desktop app (§2.2, §9.3). In the browser this sequence does nothing.
* `<Leader>tt` selects the next Appearance choice from lightest to darkest: White → Light → Gray → Dark → White. Automatic is not in this cycle; from Automatic, the first press selects White. Automatic stays available in View > Appearance and the command panel. It uses the same saved setting as View > Appearance (§20.5). A newer menu choice is not replaced by the reply to an earlier Leader read.

Mark and star have the same target and availability as the corresponding command-panel actions (§20.2.30). Leader commands do not enter the command-panel history or replace the edit remembered for dot repeat.

* Press the keys separately. Key auto-repeat does not advance a sequence or extend its deadline. A key consumed by Leader does not repeat as an edit or type into a popup it just opened.
* If more than two seconds pass between presses, the unfinished sequence is discarded and the next key is handled normally.
* An unmatched continuation cancels the sequence and is discarded with it. For example, `Space a` and `Space t a` do nothing when pressed within the timeout, and `Space Tab` does not move a node. `Space a t` still leaves Vim waiting for the character after an ordinary `t`.
* Escape, a pointer press, or loss of editor focus also cancels an unfinished sequence. A shortcut that uses Control, Command or Option cancels it too and then runs as usual.

Leader starts only when no Vim command is pending, so a command such as `f` or `r` can still take a space as its character. Outside Normal and character Visual modes, in popups, and on other controls, Space retains its existing behavior.

On a focused reference row in Normal mode, `/` and `Cmd+F` find text in the current reference scope. `<Leader>s` opens the ordinary notes Search (§20.14), not a search of the reference. `<Leader>r` leaves the reference and goes to the Tree root from the underlying view. `<Leader>e` toggles the selected reference branch. About, Export Notes, Float on Top where supported, Appearance and quitting keep their usual effects. Mark, star, keyword and Import Notes via Leader require returning to the notes.

#### 20.2.33 Lines Inside a Node and Special Keys

* A node's text can hold line breaks. As in Vim, line-wise commands then act on the caret's logical line: `0`, `^`, `$`, `I`, `A`, `D`, `C`, `Y`, `cc`, `S`, `guu`, `gUU`, and `g~~` use that line, and `f`, `F`, `t`, `T`, `;` and `,` search only within it.
* `x`, `X`, `s`, `r`, `~` and Replace typing never delete or replace a line break; Replace inserts before it. `{count}$`, `{count}D`, `{count}C` and `{count}Y` reach the end of the following lines, clamped at the last one, and with a count above one they fail on the last line. `{count}cc`, `{count}S` and `{count}guu` cover that many lines, clamped at the last one.
* A text that ends with a line break has no Normal position on its empty final line: the caret stays on the last character of the line before it, as on any line break.
* `w`, `W`, `b`, `B` and `ge` stop on an empty line, an operator `w` that reaches the next line ends at the last word of the caret's line, and word objects stay on the caret's line.
* The Normal caret never rests on the line break that ends a nonempty line. `h` and `l` cross it like Vim's `whichwrap+=h,l`, `Escape` from Insert at a line start stays on that line, and `p` on an empty line puts its text on that line.
* As in Vim, in Normal and character Visual mode `ArrowLeft` and `ArrowRight` act as `h` and `l`, `Shift+ArrowLeft` and `Shift+ArrowRight` as `b` and `w`, `Home` as `0` (ignoring a typed count), `End` as `$`, and `Backspace` as `h`, including after an operator and on Agenda day headings.
* `Delete` acts as `x`; while a count is being typed it removes the count's last digit instead. A key awaited after `f`, `t`, or `r`, and a key after a `g`, `z`, text-object or Leader prefix, keeps its own meaning, so an arrow there cancels the command. Deleting the final command-count digit returns to idle. Deleting the final motion-count digit keeps its operator.
