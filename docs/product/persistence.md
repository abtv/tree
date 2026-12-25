# Persistence

## 16. Persistence

The application automatically saves changes.

There is no Save button.

Tree ignores the retired `document.keywords` list and any keyword in old workspace tabs. The next save, export or import omits both the list and the retired tabs. Opening the document does not trigger a migration write. Note text stays intact.

### 16.1 Automatic Save Policy

#### 16.1.1 Save Triggers

The application does not save on every keystroke.

A save is performed when:

* an image is inserted;
* a hyperlink is inserted;
* ten words have been inserted since the last successful save;
* changes are pending and the document has stayed unchanged for the idle interval. This interval is ten seconds.

An edit inserts a hyperlink when the node's text holds more hyperlinks (§13) after it than before, or when the text that a paste, a text put or a text command writes into the node holds a whole hyperlink. So a word that typing or an input method completes into a valid address saves at once. So does whitespace, a deletion or a cut that separates an address from the characters joined to it, an address that was broken and is valid again, and a pasted address, also when it replaces another one.

Editing the characters of an existing hyperlink is a text edit, not a new hyperlink insertion; it follows the word-volume, idle, and quit triggers rather than saving immediately for each changed URL.
Deleting text beside a hyperlink also does not trigger an immediate save when the hyperlink keeps its address. A hyperlink that a split, a join, undo or redo leaves in a node is not inserted. Neither is the hyperlink of a whole branch that Paste Branch, Duplicate Branch or a Vim put of nodes adds to the notes: like any created node, it waits for the next volume, idle, or quit trigger.

Changes that do not insert content — creating, splitting, deleting, reordering, or undoing/redoing nodes, changing the selected node or a node's expansion — do not by themselves trigger a save. They remain pending and are saved by the next volume, idle, or quit trigger.

Only inserted words count toward the volume threshold. Deletions and other changes still reset the idle timer and keep changes pending.

#### 16.1.2 Quit and Save Failures

Every pending change is flushed before a normal quit completes.

Editing remains available while a normal quit waits for saves. Edits made while emoji history is being saved also finish saving before quit completes. A failure saving those late edits keeps the application open under the same rules as any other save failure.

After the final save, the desktop editor stops accepting edits before confirming quit to the main process. It stays closed to input while archive cleanup finishes. If the current quit request fails or times out, its input lock is released.

If a save for quit or an app update times out, the user can start a new editing session. That session keeps its Vim mode and pending edits when the earlier save finishes.

If a save fails, the pending changes are retained and the failure is surfaced (§20.15). The application retries at the next idle interval. After three consecutive failed save attempts, the application enters the locked save-failure state defined in §16.2. A later successful save clears the error.

When the user quits, the application waits for queued automatic saves to finish. If saving cannot finish within five seconds or reports an error, the application remains open and displays the failure so the user can retry without silently losing changes. In the locked save-failure state, the user can also explicitly confirm quitting without saving, as defined in §16.2. A terminated renderer process is the exception defined in §21.

Pending cut and paste operations, including image attachment writes, must finish and their resulting document changes must be saved before quit completes. Successful attachment cleanup does not resolve a failed document save; that failure remains visible and blocks quit until a document save succeeds.

Only an unsaved document change keeps the application open at quit, stops an app update (§26) or fails a notes export or import (§24.3, §24.4). A failed attachment cleanup (§17) or a failed emoji history write (§20.12) is reported as an operation error (§20.15) and blocks none of them.

#### 16.1.3 Stored Documents and Recovery

The document must persist between application restarts.

Every Tree release must open valid notes saved in any document format used by an earlier release. Users can upgrade directly from any earlier release, skipping any number of application releases and document format versions. Tree must preserve the notes when it migrates them and use the current document format on the next save. The one exception is Agenda, removed by [ADR 0040](../decisions/0040-remove-agenda.md): a document opens without the Agenda notes and day folds that an earlier release saved, and the next save omits them.

Tree ignores the saved workspace tab list even if it is damaged. It opens the live notes at the saved current parent and selected node, even when the Archive tab was active. The next save omits the list.

Tree ignores the saved sidebar width and the choice to hide the sidebar, even if either value is malformed ([ADR 0048](../decisions/0048-remove-the-sidebar.md)). The next save omits both values.

Tree ignores saved marks, even malformed ones ([ADR 0049](../decisions/0049-remove-marks.md)). A node that was both starred and marked keeps its star and its starred expansion view (§2.6). The next save omits the marks.

Tree ignores the hyperlink ranges that earlier releases saved with a node, whatever they hold ([ADR 0054](../decisions/0054-derive-hyperlinks-from-node-text.md)). Hyperlinks come from the note text (§13), in notes and in Archive. The next save omits the ranges. Note text stays intact.

Dropping tabs, sidebar settings, marks and hyperlink ranges requires no migration write on open and no new document format. An earlier release can open the saved notes only if it supports their format. For example, a release that reads formats 1–9 cannot open format 10. When a compatible release opens the saved notes, it shows its sidebar at the default width if it has one and displays all nodes without marks. It shows an address saved without a range as ordinary text until that text is edited.

The desktop application keeps recent document generations. Each save preserves the document it replaces as a retained generation. When a generation written more than 30 seconds ago exists, Tree retains the newest such generation and the generations written after it. An abrupt termination can lose only work newer than the newest surviving generation. Spreading generations over time reduces the chance that a power loss removes every copy, but it does not guarantee it: a power loss can still lose recently flushed data because the storage device's own cache is not forced to stable media.

On desktop, Tree opens the latest valid document from the primary file, an interrupted save or a retained generation. It skips unreadable or invalid copies, subject to the safeguards for JSON `null` and newer formats below. When Tree recovers a copy, it tries to replace the primary file with that copy. The document opens even if the replacement fails. Retained generations count as references during attachment cleanup, so recovery remains possible after the newest document is damaged.

A document opens even when an attachment file it references is missing; the affected image shows the image error instead of preventing the document from opening.

If stored document files exist but none can be loaded, loading fails without changing those files. If no document files exist, the normal first-launch behavior applies.

The saved Archive (§27.6) must be an array when present. Files in formats up to 9 can contain up to 500 archived roots. For larger archives Tree writes format 10 so that earlier versions detect a newer format and preserve the file. A malformed archive list or a list larger than its format allows produces `The saved archive is invalid.` The same recovery rules apply.

A primary file containing JSON `null` is invalid stored data, not a first launch. Loading shows an error and preserves the stored document files.

If the primary file declares a newer document format, Tree shows the load error and preserves the primary and its recovery files through an update attempt.
Tree also preserves a newer-format interrupted save whose modification time is equal to or later than the candidate that would load. It keeps all attachments until a compatible version can open the notes. A strictly newer readable candidate can still recover an older interrupted save.

#### 16.1.4 Persisted State

The minimum desktop window is 320 by 320 points. The main window's size and position must persist between application restarts. On the next launch, the application restores the last saved size and position. The compact size and position (§9) are not saved, so quitting from there restores the previous ones. If no valid window geometry has been saved, the application uses its default window size and position.

The following state must be persisted:

* the ordered root nodes with their subtrees;
* any retained deleted subtrees (§27.6);
* stable node IDs;
* the current parent, or the root-level location when there is no current parent;
* the selected node, including a descendant displayed by inline expansion;
* each node's remembered inline expansion (§2.4);
* the scroll position, as where the selected node's row sits in the window.

When the application opens the Tree view at launch, it scrolls so the selected node's row sits at the same distance from the top of the window as when the document was saved, or as close to it as a shorter window allows while showing the whole row, and keeps it there while rows and images finish laying out, until the user scrolls, types, or clicks, or another place is shown. When scrolling had moved the selected row off-screen, it is shown at the nearest edge of the visible content area instead (below the location bar at the top), so the selected node is always visible at launch.

Scrolling by the user is a pending change like a selection change, but it does not reset an idle timer that is already running, so continuous scrolling cannot postpone the idle save of an earlier change. If attachment cleanup is waiting for a retry, scrolling still starts the idle save. Every save, including the quit flush, records the position shown at that moment.

This launch scroll restoration is separate from the position restored when going Back (§7.1).

The exact caret position does not need to be persisted.

The runtime navigation history does not need to be persisted.

Undo/redo history does not need to be persisted.

### 16.2 Locked Save-Failure State

A save attempt fails when the application cannot persist the current document.

After three consecutive failed save attempts, the application stops saving automatically and enters the locked save-failure state:

* every document-mutating command is disabled: text editing, creating and splitting nodes, deleting nodes, reordering, cut, paste including image paste, and undo/redo;
* navigation, selection, and copy remain available so the document can still be viewed;
* no further automatic save attempts are made;
* the save failure remains visible together with `Saving failed repeatedly. The last saved version is safe. Fix the problem and restart the application. Changes made since the last successful save are not saved.`

A paste started before the lock must not change the document or restart automatic saving when its clipboard read or image write finishes after the lock. An image already being written is cleaned up if no document references it.

Quitting and closing the window from the locked state still attempt a final save:

* if the save succeeds, the application exits with every pending change persisted;
* if the save fails, the application asks `Quit without saving? Changes made since the last successful save will be lost.` Confirming quits without saving, and the next launch opens the last saved version that can be parsed and validated (§16.1). Cancelling keeps the application open.

The quit confirmation takes focus above other open surfaces, including About and Search. Cancel restores the previous surface and its input. The user can immediately retry a reported save failure.

A failed save, including when the storage is full, must never destroy or damage the previously saved document. The next launch opens the document that the load rule of §16.1 selects.
