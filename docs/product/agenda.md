# Agenda

## 23. Agenda

### 23.1 Opening and Closing

Show Agenda opens Agenda at Today in the Monday–Sunday week captured from the local calendar. It selects the heading for Today. Show Tree returns to the original Tree location and selection. When a fold closed meanwhile, as in another workspace tab (§27.3), hides that selection, it goes to its nearest displayed ancestor with the caret at the start (§2.4). Pending editing finishes under the shared editing rules. On desktop the application menu has no Tree or Agenda items. Agenda opens from the `Agenda` destination of Search (`Cmd+;` or `Cmd+T`, §20.14), the command panel's `show-agenda` and `show-tree` commands, and `<Leader>p` (§20.2.32), which all use the same view commands.

On desktop, Agenda always opens in its own workspace tab (§27), and at most one tab shows Agenda:

* Show Agenda opens a new tab right after the active tab and shows Agenda there. The tab it was opened from keeps its place, which is Agenda's original Tree location.
* When a tab already shows Agenda, Show Agenda makes that tab active instead. Agenda shows the day and selection the user left (§27.3).
* Show Tree in the Agenda tab makes the most recently active other tab active, and the Agenda tab stays open. A tab that has not been active since the launch counts as less recent than one that has, and among such tabs the first one is chosen. When the Agenda tab is the only tab, Show Tree returns it to the original Tree location as described above.

The browser version has no workspace tabs (§1.4), so Show Agenda and Show Tree switch the one view in place.

Opening centers the complete Today section when it fits. A taller section starts at its heading. The viewport uses natural scroll limits without padding added for centering. The initial alignment follows layout changes until the user interacts.

Agenda uses the same document as Tree. Its location bar uses a calendar glyph. Inside a day, it shows the date and the path to any entered node. Restart opens Tree, except that on desktop a tab that showed Agenda reopens Agenda at the week of Today (§27.1).

Agenda has no keyboard shortcut of its own outside Vim editing. On desktop it is a destination in Search (§20.14). `Cmd+P` asks Claude about the selected node instead (§28.1).

### 23.2 Day Membership and Dates in Text

Agenda has its own notes. Every note belongs to one calendar day and can have nested children. Tree notes are never shown automatically in Agenda. Existing Tree notes stay in place and an existing document starts with an empty Agenda. Typing, pasting, editing or removing a date or toggling a mark does not change a node's day.

Date recognition for text decoration and completion uses valid canonical `YYYY-MM-DD` dates without a touching digit. Impossible dates and incomplete tokens follow §20.10. Dates inside hyperlinks do not receive date decoration. Recognized dates use regular font weight and the surrounding text color (§20.11).

### 23.3 Week View

Show every valid day of one Monday–Sunday week in order, even when no notes exist. There is no Overdue group. Each day displays its own notes beneath a non-editable heading. Today has a badge and an accessible current-date indication. On desktop the badge uses a green accent independently of keyboard selection. Day headings use a heavier weight, and intermediate ancestors use quieter text than the dated notes. Heading labels append the year when it differs from Today's year. The heading cannot be renamed, moved or removed.

The date and disclosure chevron use Tree's root-row columns. Notes under a date start one ordinary outline level deeper. The fold control looks and behaves like the Tree disclosure control, and empty dates show no control. The focused date uses the same full-width active-line tint as an ordinary Tree row (§2.1), with normal text color and no separate outline around the date.

### 23.4 Navigation

Up and Down and their Vim Normal equivalents traverse date headings and visible notes in order. In the week view, Up from the first heading reaches the previous week's last visible row. Down from the last visible row reaches the next week's first heading. A folded or empty date contributes only its heading. A move outside the supported calendar does nothing. The focused day does not switch dates at either edge. The bracket shortcuts do not navigate Agenda weeks.

Vertical motion keeps the horizontal caret position when it passes through a date heading. A shorter heading clamps the visible caret but keeps the desired column for the next vertical step. Vim Normal uses the same displayed-line, image-step and count rules as for notes (§20.2.9).

`Cmd+.` or Vim Normal `gd` opens the selected day or enters the selected note. `Cmd+,` or Vim Normal `Ctrl+o` goes back one level; at the root of an open day, it returns to the week. Selecting a day heading by pointer or keyboard does not leave the week.

### 23.5 Folding

Nested note branches use the ordinary Tree fold commands, selection rules and saved expansion. A populated day can be collapsed from its disclosure control, `Cmd+E` or Vim Normal `za` on its heading. If the fold hides the selected note, the heading takes focus. A weekly fold is remembered across opening and restart. A fold within an open day is temporary and independent of the week. Revealing a folded date to edit or find a note does not change the saved fold choice.

### 23.6 Large Weeks and Days

Notes use the shared Tree list renderer and its bounded window for large lists (§20.1). An empty day does not create an empty note or a saved date entry merely because the user views it.

### 23.7 Editing and Saving Membership

The same note identities appear in the week and in the opened day. Changes made in one presentation are visible in the other. Membership comes from the day subtree, not from note text. The notes share the ordinary save, restart, backups and attachment handling in §16 and §25. Import and restore counts include Agenda notes but not the calendar headings.

### 23.8 History

Tree and Agenda share one Undo and Redo history (§10). The change site is revealed in the appropriate view; an open keyword view stays open (§20.16.4). When undo or redo reverses a change of indentation or parent, the moved note is selected.

### 23.9 Text Editing

Notes use the Tree editors and the same text commands, links, images, completion and strike-through behavior. Editing a note in the week needs no prior navigation into its day.

The date heading is a read-only text field. It shows the same thin or Vim Normal block caret as note text. The user can place and move the caret, select characters with the pointer or keyboard, and copy the selected text with the application Copy shortcut. Double-click selects a word. Text input, paste, cut, deletion and change do not alter the date.

### 23.10 Structural Editing Boundaries

Day headings are immutable. Regular note commands can create, edit, delete, indent, outdent and reorder notes within a day. An ordinary structure command cannot promote a note above its date or move a subtree across dates or into Tree. Deleting the final note leaves the day heading available.

### 23.11 Creating Notes

Select a day heading and press `Enter` to add a note to that day in the week or the open day. Vim Normal `o` on a day heading creates a note and enters Insert. Ordinary note creation and splitting follow Tree behavior.

### 23.12 Moving Notes

Reordering and changes of parent use the Tree commands, restricted to the current day. The day associated with the moved note does not change.

### 23.13 Vim Node Commands

Ordinary Agenda notes take the same Vim node commands as Tree, subject to §23.10. In the week, a command that selects a new child inside a note, such as `.` repeating `o` from a day heading, opens that day and enters the note, as `Cmd+.` does. A day heading does not enter a structured node register or become a delete target. On its text, `v` starts a character selection and `y` copies that selection. `yy` copies the entire displayed date without its notes. These yanks write plain text to the Vim register and the system clipboard. The application Copy shortcut does not change the Vim register. The date's horizontal motions and character selection stay within its text.

### 23.14 Vim Whole-Node Selection

Whole-node Visual applies to notes with the same sibling restrictions as Tree. It does not include a day heading or cross into another date.

### 23.15 Focused Days

Opening a day shows the same note subtree as the week. An open date is indicated in the location bar. Entering a note within that day adds its path. Returning restores the originating week, selection and scroll position when the day was opened from the week. Global Search can open the right day and select a note in its actual nested location from any week (§20.14).
