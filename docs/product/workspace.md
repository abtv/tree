# Workspace

## 27. Workspace

The desktop window has one main view, which shows the notes or Archive (§27.6). The location bar (§20.5), the content and the status bar span the full window width.

Workspace tabs left the product on 2026-12-16 ([ADR 0046](../decisions/0046-replace-workspace-tabs-with-panes.md)). Notes saved with tabs open at their saved place (§16.1). Tree assigns no commands to `Cmd+T`, `Cmd+1` through `Cmd+9` or Vim `gt` and `gT`. Closing the main window quits Tree (§9.2), so a habitual `Cmd+W` must neither close the window nor end a mode.

The sidebar with its marks pane left the product on 2026-12-19 ([ADR 0048](../decisions/0048-remove-the-sidebar.md)). Notes saved with a sidebar width or a hidden sidebar open as usual and save without them (§16.1). Tree has no sidebar or pane commands or menu items. The former shortcuts `Ctrl+Cmd+S`, `Cmd+Shift+[`, `Cmd+Shift+]`, `Ctrl+Tab` and `Ctrl+Shift+Tab` are unbound. Focused controls still handle these keys normally. For example, modified Tab dismisses emoji suggestions (§20.12).

The workspace command, **Show Archive** (§27.6), is available while the notes are open. It does nothing while a dialog, an image preview or the command panel is open, or while applying an update blocks editing (§26); its menu item is then disabled.

### 27.6 Archive

On desktop, deleting whole nodes keeps their complete branches and images in Archive. The newest deletion appears first. Branches removed by one command keep their prior sibling order. Archive has no entry limit. Adding branches never removes older ones. Deleting an empty leaf without an image, joining nodes or editing text adds no entry.

Standard desktop editing uses the same branch register, clipboard export, history and placement as Vim. **Cut branch** acts as one `dd`, **Copy branch** as one `yy`, and **Paste branch** as `p` (§20.2.21). The register survives switching editing modes. In Archive the row menu offers only Cut branch and Copy branch. It explains that cutting immediately removes the branch and that the user must paste it into notes before closing Tree. Another Cut branch or Copy branch replaces the register contents (§20.2.26). Undo can restore the cut while its history entry remains (§10). Pasting in Archive is unavailable. Feedback follows §20.2.7.

To open Archive in the main view, choose **Show Archive** in the command panel or **Archive** in Search. Standard editing also offers **Outline > Show Archive** (§9.3). The location bar then shows the house button followed by `Archive`. The command and the search destination share an archive box icon. Archived roots start collapsed. When the list is empty, a silver archive box and the caption `Archive is empty` below it appear together at the horizontal and vertical center of the content area. Deleted branches keep the active-line tint, text and heading indicators of notes (§2.1, §2.5–2.6), including link colors (§12).

A user can expand and enter branches, search them, copy whole branches and view images. Text is read-only, has no caret and is never selected or copied (§27.6.1). Vim navigation and folds work when Vim is enabled. `Space` and `Backspace` do nothing on an Archive row. While Archive is shown, Search returns deleted branches and desktop destinations, never live notes, and opens a result inside Archive (§20.14).

Archive first opens on the newest deletion in each session. Later visits in the same session return to the place the user left, with its selected row, selected line and folds wherever they still apply. Deleting or moving branches in notes keeps that place. A new branch appears at the top without taking the selection. If the selected branch disappears, the surviving heading or first remaining root takes focus at the start.

**Leaving Archive.** The notes keep their place while Archive is shown.

* The house button shows the notes top level.
* `Cmd+,` and Vim `Ctrl+o` at Archive's top list return to the notes place Archive was opened from, with its selection and caret. Inside a deleted branch they go up within Archive.
* The `Top level` destination of Search shows the notes top level (§20.14.7).
* Opening or leaving Archive finishes pending edits under the shared editing rules. With Vim editing enabled, it returns to Normal mode before the other view is shown.

When a user tries to enter Insert, type, paste or run a blocked editing command on a deleted node, `Archived nodes are read-only` appears with the other notifications on the left side of the status bar (§20.2.7) for five seconds after the last attempt. The message keeps focus, mode, the selected line and a branch selection in place. Leaving Archive clears it. Allowed commands, unknown keys, incomplete commands and the empty view do not trigger it.

* In notes, Normal `dd` immediately retains deleted branches as above. Successfully putting that cut into notes (§20.2.21, §20.2.23) completes a move. Tree removes the corresponding entries in the same undo step as the put. A failed put, a yank, or another deletion does not complete the move. Without a put, the entries remain under the ordinary retention rules.
* In Archive, Normal `dd` cuts a branch at any level into the same Vim register. The heading guard, sibling order, selection after deletion and clipboard export follow the notes rules (§20.2.16, §20.2.22). Removing the last branch leaves the empty view selected. The command adds no new entry. Use `p` or `P` in notes to put the cut there. Closing the app clears the register and undo history.
* `V` selects whole sibling branches as in notes (§20.2.23). The same motions extend the selection, `o` exchanges its ends, and `V` or Escape ends it. Use `y` or `Y` to copy the range and `d`, `x`, `D` or `X` to cut it. Normal `yj`, `yk`, `dj` and `dk` act on sibling ranges as in notes (§20.2.11). These commands preserve sibling order and use the same register and clipboard rules as in notes. Each cut is one undo step. Text edits, puts and shifts remain unavailable.
* Notes and Archive share the last change. In Archive, Normal `.` repeats only a whole-branch cut, including `dd`. With no recorded change, `.` does nothing. For any other recorded change it shows `Archived nodes are read-only` on a deleted node. In either view the repeat needs the full number of branches actually cut. Undo restores the deleted branches in Archive. A subsequent put in notes leaves those restored branches in place.
* In Archive, `dd` requires two separate presses of `d`. Automatic key repeats cannot start or complete a cut, including a dot repeat. Normal `yy` copies the branch into the shared Vim register and exports it to the system clipboard under §20.2.21–22. Putting a copy in notes keeps the archived entries.
* The mode badge sits at the right end of the bottom status bar, as in notes. With Vim enabled, it shows `NORMAL` on a branch and `VISUAL NODE` during branch selection. Archive has no character Visual mode. Standard editing and the empty view show `READ ONLY`. The empty view cannot enter Visual mode, cut, copy or repeat a change. It keeps the register. In standard editing, only Cut branch removes a branch from Archive. The heading can be copied but cannot be cut.
* In Vim, leaving the focused row, clicking a breadcrumb or opening Search discards an unfinished command, including the first `d` of a cut. Folds and a cancelled Search preserve a branch selection as in notes (§20.2.6, §20.14.7).

Undo and Redo use the shared session history (§10). When invoked in Archive for a change confined to deleted branches, they keep Archive shown and preserve the notes place. Undo selects the first restored branch. Redo selects the surviving neighbor, heading or empty view as the original cut did. The outline keeps its folds. A step that also changes notes leaves Archive and shows the change in notes. A command with no history entry leaves Archive shown. Undo and Redo invoked in notes stay in notes.

Deleted branches save with the notes and survive a restart (§16.1). Whether Archive is shown is not saved: Tree always opens the notes. A copy of the desktop data folder includes the removed branches and their images. Export Notes omits the deleted branches and images referenced only by them (§24.3, §25.2).

#### 27.6.1 Selected Line

An Archive row has a selected display line and no caret inside its text. The active-line tint (§2.1) marks that line.

* `j`, `k` and the vertical arrow keys move by display line and then to the next or previous row. Each step selects the line it lands on and keeps no column. A row entered from below shows its last line.
* In Vim, the image of a row is one more stop after its last line (§20.2.9). Standard editing has no stop on an image.
* `gg`, `G`, `H`, `M`, `L` and the half-page keys select the first line of the row they reach. Opening a Search result selects the line of its first match (§20.14.7).
* A press on the text, with either button, selects the row and the line under the pointer at once. A drag from there changes nothing more. A hyperlink follows the rule of notes: a plain click or a click with the middle button opens nothing, and `Cmd+click` opens it (§12).

Archive text is never selected or copied. A whole node is copied with `yy`, a whole-node selection or **Copy branch**.

* The keys that move inside a line or select text do nothing: `h`, `l`, `w`, `b`, `e`, `W`, `B`, `E`, `0`, `^`, `$`, `;`, `,`, `v`, `Y`, the horizontal arrow keys, `Home` and `End`.
* `f`, `F`, `t` and `T` take their character and go nowhere. `y` with a motion inside the line, a text object or a find takes those keys and yanks nothing.
* `Cmd+A` and `Cmd+C` do nothing in either editing mode and leave a whole-node selection in place. The Edit menu disables Select All and Copy.
* A drag or a double click on the text selects nothing.
