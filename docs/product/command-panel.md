# Status Bar and Command Panel

#### 20.2.7 Mode Indicator and Status Bar

* In notes with Vim editing enabled, a persistent indicator displays `INSERT`, `REPLACE`, `NORMAL`, `VISUAL`, or `VISUAL NODE`. The badge in Archive follows §27.6.
* The indicator sits at the right end of a status bar fixed at the bottom of the window. On desktop, its right edge is 16 px from the window edge in both notes and Archive. It remains visible while the command input or feedback occupies the left side (§20.2.28).
* The indicator is not editable text, so the pointer over it shows the default arrow cursor (§20).
* In Vim editing and Archive, the status bar stays visible. The content and scrollbar end at its top edge.
* In standard desktop notes, the content and scrollbar extend to the bottom of the window. The same status bar appears over the content while any message or activity is present. It disappears when the last one clears. Neither change resizes the content or changes its scroll position.
* When writing or revising a short status-bar message, omit the final period. Complete sentences like `Archived nodes are read-only` follow the same rule.
* Operation status messages, including save failures, export and import, appear in the bottom status bar. Messages in the bar share one row with the controls on the right; the ordinary bar height stays 27px when they fit. Persistent save and operation failures remain visible alongside other operations and while the command panel is open. Messages and actions may wrap when space is insufficient, increasing the bar height. Popups stay above the visible bar. The status-bar placement of operation status messages does not apply to confirmation dialogs. App update feedback follows the priority rules of §26.
* In standard desktop editing, show `Branch copied`, `Branch cut`, `Branch pasted` or `Branch deleted` in the left status area for five seconds, with no popup. Cutting from Archive uses `Branch cut. Paste before closing Tree`. A subsequent branch action replaces the message and Undo clears it.

#### 20.2.28 Command Panel

`Cmd+Shift+P` opens the command panel in standard editing and every Vim mode. In Vim Normal mode, `:` also opens the panel unless `f`, `F`, `t`, `T` or `r` is waiting for a character. In that case the command consumes `:` as its character, including in counted and operator motions. In other modes `:` retains its ordinary key behavior. Opening discards any pending count or unfinished command. From Insert, opening ends the typing session and enters Normal at the current caret before the panel takes focus. Closing the panel does not resume Insert. Other modes retain their selection and edit session.

Opening also dismisses the current five-second export-success notice (§24.3, §25.2). Closing the panel does not restore it. Archive progress and results that require acknowledgement, including errors and missing-image warnings, remain visible under §20.2.7.

`Escape`, `Backspace` with empty input, loss of focus within the window, or a click outside close it without running a command. Switching to another application keeps the panel open with its input, selection and message; returning to the window focuses its input again. Closing restores the editor focus, node, mode and selection captured when the panel took focus, except when the selected command defines a different result. `toggle-vim-editing` uses the caret behavior in §20.2.3. Modal dialogs and composition retain their own input; neither opening key interrupts them.

Desktop centers a compact action palette in the window space above any visible status bar. The status bar has no button for opening the palette. The palette shows `Find an action…`, one list of actions without headings or node titles, shortcuts and navigation hints. Shortcut labels appear on small keycaps. The palette and Search share a tinted selection. Disabled commands remain visible. Any visible status bar stays visible. The action list scrolls to reveal the selected action.

The palette shares Search's responsive margins and padding (§20.14) and the desktop text size (§20.3). Only visible icons, check marks and shortcuts take space. Long action names and empty-state messages wrap. Resizing the window or changing the text size keeps the selected action in view.

Desktop toggle names stay the same in both states. The palette uses `Toggle Sidebar`, `Toggle Line Numbers`, `Toggle Always on Top`, `Toggle Vim Editing`, `Toggle Star`, `Toggle Mark` and `Toggle Strikethrough`. A check mark shows the active state where defined in §20.2.30.

In Archive, disabled node actions show no mark or star from the notes, even when the archive is empty.

Command identifiers are case-sensitive; leading and trailing spaces are ignored. A command matches a prefix beginning at any hyphen-separated segment: `appearance`, `dark`, and `set-app` match `set-appearance-dark`. Aliases match only exactly. Desktop also matches substrings of the displayed action name, including spaces, ignoring case.

Ordering is: exact name or alias match, matching history entries most recent first, then remaining matches alphabetically by identifier. With an empty query, desktop sorts remaining node actions before other remaining actions, alphabetically by identifier within each set. Empty input lists every command in that order.

Both opening keys use the same command list. Only platform-supported commands appear or count. Unavailable history entries cannot restore hidden commands; filtering does not erase saved history.

Every action in the desktop menu bar must also be available in this panel. Headings, separators and status text are not actions. Platform support, availability, confirmations, cancellation and results must match the menu. State-dependent commands follow the current menu action.

Temporarily disabled menu actions remain listed, visibly dimmed and marked disabled for assistive technology; Enter or clicking them does nothing and leaves the panel open. Availability updates while the panel is open. Opening the panel is also possible when the document cannot be opened, so Import Notes remains reachable under the availability rules of §25.1. Loading still prevents opening the panel.

An input change selects the first row. `↓`/`↑` and `Ctrl+N`/`Ctrl+P` select the next/previous row with wrapping, as in completion lists (§20.12). `Enter` or clicking a row runs the listed selection, even for a partial query such as `qui`; there is no separate prefix-abbreviation execution. With no matches, `Enter` closes the panel and displays `Not a command: <input>` at the left of the status bar for five seconds, or until the next key press if sooner. Expiry restores the ordinary status-bar content without changing editor focus, selection or mode.

The available commands and their history rules are specified in §20.2.30.

#### 20.2.29 Popup Navigation

While Vim editing is enabled, application-owned dialogs and activity messages support `h` and `l` to focus the previous and next visible, enabled button in their horizontal action row. Movement stops at either end without wrapping or activating a button. This applies independently of the editor's current Vim mode, only while focus is inside the popup. Import confirmation, quit confirmation and activity messages share this rule. Image preview instead uses `h/j/k/l` to pan its image (§17.1).

`Enter` activates the focused button; `Escape` runs the popup's own cancel or dismiss action. These bindings do not change the cancellation restrictions of busy operations, initial focus, Tab/Shift+Tab navigation, or focus restoration. In a focused activity message, Escape invokes its Cancel or OK action. Moving focus must not edit notes or execute an editor command.

These letter bindings do not apply on text-entry surfaces, including the command panel, search and emoji completion; there, letters are literal and each surface keeps its own navigation keys. Modified keys and native text composition retain their existing behavior. With Vim editing disabled, these extra letter bindings are inactive. System-owned menus, file pickers and permission prompts retain platform keyboard behavior.

These application-control bindings extend the keyboard-first model (§1.3); they do not change Vim text editing.

#### 20.2.30 Command Registry

| Name | Alias | Description | Active state | Shortcut | Effect |
| --- | --- | --- | --- | --- | --- |
| `reindex-all-images` | — | Reindex English text from all images | — | — | Refresh hidden search text for all images in live notes (§15.1) |
| `search-all-nodes` | — | Search | — | `⌘F` | Open Search (§20.14) |
| `quit` | `q` | Quit Tree | — | `⌘Q` | Same as Cmd+Q (§9.1, §16), including save-before-quit, failure and locked-state behavior |
| `about-tree` | — | About Tree | — | — | Open About (§9.4) |
| `toggle-sidebar` | — | Hide or show the sidebar | Sidebar hidden | `⌃⌘S` | Same as View > Hide Sidebar and Show Sidebar (§27.4); shows the empty marks pane while nothing is marked |
| `focus-previous-pane` | — | Focus Previous Pane | — | `⇧⌘[` | Same as Window > Focus Previous Pane (§27.4); disabled while the sidebar is hidden or shows the empty pane |
| `focus-next-pane` | — | Focus Next Pane | — | `⇧⌘]` | Same as Window > Focus Next Pane (§27.4); disabled while the sidebar is hidden or shows the empty pane |
| `toggle-always-on-top` | — | Float the window above other windows | Pinned | — | Same as the pin toggle and Window > Float on Top (§2.2, §9.3) |
| `toggle-vim-editing` | — | Use Vim editing | Vim enabled | — | Same preference change as Edit > Vim Editing (§20.2.1–3) |
| `toggle-line-numbers` | — | Show line numbers | Numbers visible | `⌃L` (`Ctrl+L`) | Toggle visible-node numbering (§2.1) |
| `toggle-star-node` | — | Star or unstar the selected node | Selected node starred | — | Toggle the star of the selected real node (§2.6) |
| `toggle-mark-node` | — | Mark or unmark the selected node | Selected node marked | — | Toggle the mark of the selected real node (§2.7) |
| `set-appearance-auto` | — | Follow the system appearance | Automatic | — | Same as View > Appearance > Automatic (§20.5) |
| `set-appearance-light` | — | Use the light appearance | Light | — | Same as View > Appearance > Light |
| `set-appearance-dark` | — | Use the dark appearance | Dark | — | Same as View > Appearance > Dark |
| `set-appearance-gray` | — | Use the gray appearance | Gray | — | Same as View > Appearance > Gray |
| `set-appearance-white` | — | Use the white appearance | White | — | Same as View > Appearance > White |
| `export-notes` | — | Export Notes… | — | — | Same as File > Export Notes… (§24–25) |
| `show-archive` | — | Show Archive | — | — | Shows Archive in the main view (§27.6) |
| `import-notes` | — | Import Notes… | — | — | Same as File > Import Notes… (§24–25) |

With Vim off, desktop also lists the actions of §9.3 under their visible labels. The identifiers are `undo`, `redo`, `cut`, `copy`, `paste`, `select-all`, `add-item-below`, `add-child`, `indent`, `outdent`, `move-branch`, `toggle-strikethrough`, `cut-branch`, `copy-branch`, `paste-branch`, `duplicate-branch`, `delete-branch` and `show-shortcuts`. Edit and branch commands count as node actions for sorting, except history actions. Star, mark, Archive and search reuse their existing entries. Opening the command panel is the entry point itself.

The desktop application also lists `check-for-updates` and the current update action, `download-update` or `update-app` (§26).

Results match the corresponding menu item or toggle, including saved preferences, menu checks, status-bar state and focus. Pin and appearance commands remain available during the locked save-failure state; they change preferences rather than the document.

`toggle-vim-editing` remains available while saving is locked and changes only the editing preference. Edit > Vim Editing remains available.

Names use lowercase ASCII words joined by hyphens, verb first: `toggle` switches a state, `set` selects a value, `search` opens Search, `focus` moves keyboard focus to a pane, `reindex` refreshes derived search text, and `download` starts a transfer. Standard editor verbs use the editing action (undo, redo, cut, copy, paste, select, add, indent, outdent, move, duplicate or delete). Data verbs name their menu actions. `toggle-sidebar` switches between View > Hide Sidebar and Show Sidebar. `q` is the only alias. `auto` means Automatic.

Every successfully run command except `quit` moves to the front of history, without duplicates. The reopened panel can run a command while history is loading or being saved. History holds at most 100 commands, dropping the oldest. It persists across restarts as a user preference apart from the document, creates no undo entry and triggers no document save. Normal quit waits for queued history writes. Tree writes this preference once per successful non-quit command, never per keystroke. Missing or unreadable history means an empty history. Names absent from the current registry are ignored.

**Vim divergence.** This panel lists application commands and runs the selected row, whereas Vim runs typed command-line text. Up/Down select rows rather than recalling history; history instead orders the list. This keyboard-first model is the deliberate platform difference under §1.3.
