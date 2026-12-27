# Persistence

## 13. Persistence

Persistence is responsible for saving and loading the document.

The persistent representation should be independent from React components and UI implementation details.

The document uses a versioned JSON representation.

Conceptually:

```json id="x4p9mt"
{
  "version": 7,
  "document": {
    "roots": [
      {
        "id": "root-id",
        "text": "Root text",
        "starred": true,
        "struckThrough": true,
        "children": [{ "id": "child-id", "text": "Child text", "children": [] }]
      }
    ]
  },
  "location": {
    "currentParentId": null,
    "selectedNodeId": "root-id"
  },
  "view": {
    "expandedIds": ["root-id"],
    "starredExpandedIds": { "root-id": [] }
  }
}
```

The exact schema is defined by the implementation and product requirements.

Persistence must support future schema evolution.

Loading invalid or unsupported data must fail safely rather than silently corrupting the document.

Absolute filesystem paths must not be stored in the document.

### 13.5 Schema Versions and View State

#### 13.5.1 Expansion View State

The persisted view state `view` exists from version 3 ([ADR 0017](../decisions/0017-persisted-view-state.md)). `serializeState` writes only expanded ids of nodes the saved document contains; the in-memory set keeps ids of deleted nodes so an undo that restores a node also restores its expansion. A choice belongs to the node, not to its current children: a node whose last child is deleted keeps its id, and shows expanded again if it later regains children.

The optional `view.starredExpandedIds` object holds the view of each starred node that has one, keyed by node id; `expandedIds` is the root view ([ADR 0028](../decisions/0028-expansion-views-of-starred-nodes.md)). Serialization writes only views of starred nodes the document contains, with existing ids, and keeps an empty list, which records an own view with every fold closed. It builds the object with `Object.fromEntries`, so a node id such as `__proto__` stays an ordinary own key. Both validators require an object of non-empty id strings mapped to lists of non-empty id strings and tolerate ids that name no node; parsing drops views of missing or unstarred nodes. The field needs no schema version change: an older build accepts it and drops it on its next save, losing only starred views. Performance assessment (PRODUCT.md §22.1): no write of its own; a save adds `O(V)` for the `V` ids in starred views plus one depth-bounded lookup per view; memory grows with the views of nodes starred or unstarred in the session.

`validatePersistedState` checks the view's shape and tolerates an id that names no node, and `parsePersistedState` drops such ids and migrates version 1 and 2 files to an empty view, so they open collapsed. Performance assessment (PRODUCT.md §22.1): an expansion change adds no write of its own; it marks the same pending change a selection change does, so the idle, volume, and quit triggers batch it into the next document save. Serialization filters the expanded ids against the document's derived node index (§13.9.3), which adds `O(E)` for `E` remembered ids to a save that is `O(N)`. Keeping expansion across locations adds no per-command CPU; startup builds one set from the saved ids and one visible-row list, which the windowed list renders in bounded time (`perf/electron/startup.spec.ts` guards startup with every one of 100 roots expanded, about 10,100 visible rows). Memory grows with the remembered ids, bounded by the number of nodes the user expanded in the session plus those loaded. An application build that predates version 3 rejects a version 3 file as unsupported, loads the newest older-version generation instead, and promotes it over the version 3 primary, discarding the newer work; running such a build on data written by a later one is unsupported.

#### 13.5.2 Strikethrough Field

The per-node `struckThrough` field exists from version 4 ([ADR 0018](../decisions/0018-struck-through-nodes-in-schema-version-4.md)); version 4 keeps the version 3 `view` block with optional view preferences described below. Both validators reject a `struckThrough` that is present but not `true`, in the node walk that checks every node. Versions 1 to 3 load with no struck-through node and are saved in the current schema. The version change protects against older builds that would drop the unknown field; downgrading is unsupported. Parsing keeps every node's saved flag, including parent flags that earlier builds derived from their children; no migration write is issued. Performance assessment (PRODUCT.md §22.1): a toggle adds no write or sync of its own and uses the ordinary pending-change policy. It replaces the selected sibling nodes and path-copies their ancestors, `O(range + depth + siblings)`, without visiting descendants or unrelated branches. Loading adds one field check per node and no retained cache. Memory is one optional boolean per struck-through node plus the ordinary history snapshots.

#### 13.5.4 Selected Row Position

`view.selectedRowTop` records the scroll position as the selected row's distance from the top of the window, clamped to keep the whole row on screen when it fits. For a row taller than the content area, `clampRowTop` in `scroll-viewport.ts` aligns its top with the top of that area. A raw page offset was tried first and rejected: the windowed list in `NodeList.tsx` starts each launch with estimated heights for rows it has not measured, and images load after the first render, so the same pixel offset showed different content after a relaunch and a clamped offset was saved back over the real one. The selected row is always rendered, including in a windowed list, so it is a stable anchor. `src/renderer/use-scroll-restoration.ts` owns the renderer side. It looks up both headings and rows inside the notes viewport. Archive has its own heading and scroll position while the notes remain mounted behind it. Called after the input bindings, its layout effect runs after their initial focus has scrolled the selected row into view and scrolls the page so the row sits at the saved distance. It keeps the restore pending and re-aligns on every `ResizeObserver` change of the notes viewport content while rows are measured and images load, until the first `wheel`, `keydown`, `pointerdown` or `touchstart`. A change of current parent or selected node also ends restoration, as does opening Archive. `EditorStore` keeps the value outside the snapshot, because no rendered state depends on it; the hook registers a reader that `EditorStore` calls whenever it captures state for a save, returning the pending target during a restore and the live measurement afterwards, so every save, including the quit flush, carries the current value. The saved distance is clamped again against the current window when it is applied and reported, because the window may be shorter than when the value was saved. A `scroll` event marks a pending change through `noteViewportChange` only after user input, so the restore's own scrolling at launch saves nothing. `noteViewportChange` calls `EditorSaveScheduler.markPersistedChangeWithoutDelay`, which preserves an armed idle save and replaces a pending cleanup retry with an idle save, as the scrolling rule of PRODUCT.md §16.1 requires. Performance assessment (PRODUCT.md §22.1): a scroll event costs at most one timer arm; while the restore is pending, each store notification compares one small key; a capture measures one row; the value adds no write of its own and is batched into the next document save, which is a full document save like the one a selection change causes.

#### 13.5.5 Starred Nodes and Retired Marks

Schema 5 adds optional `starred: true` per node ([ADR 0027](../decisions/0027-starred-nodes-in-schema-version-5.md)). Both validators reject other present values. Stars use the ordinary history, save scheduler, archives and failure lock. Toggling path-copies only the target's ancestor path and adds no independent writes or syncs. Cloning and content replacement preserve the flag.

Schema 6 added optional `marked: true` per node ([ADR 0029](../decisions/0029-marked-nodes-in-schema-version-6.md)). Marks left the product ([ADR 0049](../decisions/0049-remove-marks.md)), as Agenda did ([ADR 0040](../decisions/0040-remove-agenda.md)): neither validator checks a saved `marked` field, whatever it holds, and the node parser builds nodes without it, so the next save omits it. A node that also has `starred: true` keeps its star, and starred view filtering keeps its saved view. The parse walk adds no check or pass, and there is no schema revision or eager save. Export and import validate without rebuilding nodes, so a raw `marked` field passes through them unchanged, like the retired view fields of §13.5.7, until the next ordinary save.

#### 13.5.6 Retired Keyword List

Schema 7 introduced the optional `document.keywords` field ([ADR 0032](../decisions/0032-document-keywords-in-schema-version-7.md)). `parseDocument` ignores it. In `document-serialization.ts`, `validatePersistedState` omits the field from the validated head so direct imports and exports also leave it out. The validator also removes retired workspace tabs (§13.5.7), which may hold keyword phrases. It shallow-copies only affected objects. The nodes remain shared. No version change, traversal, write or sync is needed to retire the list.

#### 13.5.7 Retired Tab and Sidebar Fields

Earlier desktop builds saved their workspace tabs as the optional `view.workspaceTabs` ([ADR 0038](../decisions/0038-workspace-tabs-in-the-document-view.md)): an `active` index and a `list` of entries, where the active entry had no place and every other entry held its own `location`. Tree has no tabs, so no writer produces the field and both readers ignore it, whatever it holds, also when it is malformed. The active tab's place was always the state's `location` and `view.selectedRowTop`, also while the Archive tab was active (§13.5.9), so the notes open at that live place. `parsePersistedState` copies known view fields only, so the list is dropped and the next ordinary save omits it. Loading issues no migration write. Dropping the list needs no schema change. If an older build supports both tabs and the saved schema version, it opens one tab at the saved place. The Archive marker was the only part of the list that required a newer schema; §13.5.9 describes how the format version is chosen without it. Validation drops the list before export and import (§13.5.6). `src/domain/document-legacy-workspace-tabs.test.ts`, the validator conformance table and a property in `src/domain/document.property.test.ts` cover the rule. Performance assessment (PRODUCT.md §22.1): ignoring the field adds no work to saving or loading and retains no memory.

Earlier desktop builds also saved the optional `view.tabColumnWidth`, the width of the tab column and later of the sidebar, and `view.tabColumnHidden`, the choice to hide the sidebar. Tree has no sidebar ([ADR 0048](../decisions/0048-remove-the-sidebar.md)), so no save produces either field and both validators accept any value in them, because rejecting the file would load an older generation and lose the latest edits (PRODUCT.md §1.1). `parsePersistedState` copies known view fields only, so both are dropped and the next ordinary save omits them. Export and import keep the validated head (§13.5.6), so a notes archive made from a file that still holds them carries them unchanged, as it carries the Agenda fields (§13.5.8); opening such notes drops them again. Loading issues no migration write. Omitting these fields requires no schema version change. If an older build supports the saved schema version and has a sidebar, it shows the sidebar at its default width. `src/domain/document-legacy-workspace-tabs.test.ts`, the validator conformance table and `src/application/editor-store-archive-view.test.ts` cover the rule. Performance assessment (PRODUCT.md §22.1): ignoring the fields adds no work to saving or loading and retains no memory.

#### 13.5.8 Read-Only Schema Version 8

Schema 8 stored the notes of Agenda, which left the product ([ADR 0040](../decisions/0040-remove-agenda.md)): `document.agendaDays`, `view.agendaFolds` and an `agenda` flag on a workspace tab. `src/domain/document-serialization.ts` owns the rule. The validators accept version 8 without checking the Agenda fields. A file, retained generation, interrupted save or notes archive that an earlier build wrote stays a valid candidate whatever those fields hold. `parsePersistedState` drops the Agenda fields, and the tab list that held the flag is ignored (§13.5.7). The next save writes the document without those fields. Loading adds no migration write, sync, traversal or retained memory. The ordinary attachment cleanup removes files referenced only by Agenda (§13.10).

#### 13.5.9 Archive in Schema Versions 9 and 10

`document.trash` is an optional forest in deletion order (PRODUCT.md §27.6). Archived branches keep their node and attachment IDs. Both validators check depth and enforce ID uniqueness across both forests. The live node index and live search use only `document.roots`. The saved `location` always names a live place, while the separate outline owns its local selection and folds. Earlier builds marked a saved Archive tab with `trash: true` in `view.workspaceTabs.list`; readers ignore that list (§13.5.7).

Readers accept versions 1–10. `versionFor` in `src/domain/document-serialization.ts` selects the oldest format that holds the document: version 10 for archives beyond the format 9 limit (PRODUCT.md §16.1.3), version 9 for a smaller non-empty archive and version 7 otherwise. Earlier builds also wrote version 9 for an open Archive tab with an empty archive. Such a file loads as version 7 and is saved as version 7, which every build that reads version 9 also reads. Both validators check the declared format even when the document has already passed in-memory validation. Older readers protect newer files during recovery (§13.11, [ADR 0045](../decisions/0045-archive-format.md)). `liveNotes` in `src/application/notes-archive/export-notes.ts` removes the archived forest from the validated head, which omits a saved tab list (§13.5.7), and writes version 7 for a stored version 9 or 10, because only the archive needs those formats. Otherwise export preserves the stored version (§13.5.8).

Archive shares the existing immutable document snapshots and undo history. A deletion prepends shallow copies of the new roots to a copy of the root list and shares all descendants. A cut matches its new archive entries in sibling order, skipping empty leaves. A put looks for those exact references using a set sized to the put source. The attachment summary changes only for added or explicitly removed branches. Ordinary typing reuses unchanged summaries. Attachment cleanup includes both forests in current, undo/redo and stored recovery states. Backups of the data folder retain both forests and their images. Export pins and reads only live attachments.

Performance assessment (PRODUCT.md §22.1). Deletion adds no independent write, sync or retention job. Save volume and validation work grow with the stored bytes and nodes. A change to archive membership copies a linear array of root references. Bounded history shares the subtrees and retains a root array per changed archive snapshot. An unchanged archive adds no traversal while recording an edit. The outline indexes shared subtrees for navigation without copying or parsing them again. Archived roots start collapsed and the shared node-list layout renders a window of rows.

#### 13.5.10 Retired Hyperlink Ranges

Schema 2 added an optional `links` list per node: ranges into the text, each with its address. Hyperlinks are now computed from the text (§5, [ADR 0054](../decisions/0054-derive-hyperlinks-from-node-text.md)), so no writer produces the field. Neither validator checks a saved `links` field, whatever it holds, in live notes, Archive, interrupted saves and retained generations, because rejecting the file would load an older generation and lose the latest edits (PRODUCT.md §1.1). The node parser builds nodes without it, so the next ordinary save omits it. Loading issues no migration write and the schema version does not change. Export and import validate without rebuilding nodes, so a raw `links` field passes through them unchanged, like a retired mark (§13.5.5), until the next ordinary save. The main process forwards a save payload that holds the field for the same reason; the renderer never sends one.

An address reaches the page only from text that passes `isHttpUrl`, and the main process checks every address it opens (§7.4), so an ignored range cannot name a destination. An earlier build that opens notes saved without ranges draws their addresses as ordinary text until that text is edited there. `src/domain/document-legacy-links.test.ts` covers both validators and the next save; `e2e/electron/hyperlink.spec.ts` covers the real file. Performance assessment (PRODUCT.md §22.1): ignoring the field removes the check of every saved range from loading and from the validation of every save, adds no pass, write or sync, and makes saved files smaller.

### 13.9 Durable Writes and Payload Validation

#### 13.9.1 Operation Queue and Durable Writes

Document saves and attachment filesystem operations are serialized by the file-service operation queue. The application also queues attachment cleanup with persistence work, so cleanup cannot race a save or another cleanup. A cleanup failure is published as an operation error and does not reject a flush (§13.8.3). File-service failure logs include structured operation names, phases, and filesystem paths. Start and success logs require `TREE_PERSISTENCE_DEBUG=1`.

Document and attachment writes share the same durable-write sequence: the bytes go through a file handle, are flushed with `fsync`, and the handle is closed before the operation reports success. A document save flushes the data directory after the rotation and replacement renames, so the preserved generation and the new primary are durable together before the save reports success; pruning runs after that flush and stays best-effort. An attachment write flushes the attachments directory, because the attachment file is created for the first time and the document reference recorded by a later save must never outlive the attachment data or its directory entry. A failed flush rejects the write instead of reporting success, so the renderer cannot record a reference to an attachment that was not stored.

#### 13.9.2 Payload Validation

Persisted state is serialized without cloning the in-memory document, which the domain immutability invariant guarantees is never mutated after creation. The renderer validates the document and its location before sending the payload. The main process enforces the same persisted-state invariants on the untrusted IPC payload without rebuilding the document, and rejects malformed or over-depth input before any filesystem operation. Persisted attachments use the same filesystem-safe identifier rule as attachment IPC and file access. During its single traversal, validation records each node's parent in a temporary map with one entry per node. For a location below the root, it follows the selected node's parent chain to check that the current parent is reachable. Parsing and schema migration are on the load path, where older or non-canonical files are read.

#### 13.9.3 Save Payload Encoding and Validation Reuse

The Electron renderer adapter encodes the captured immutable persisted snapshot to a JSON string in bounded batches before using the save IPC channel. A primitive string avoids contextBridge's per-object copying/freezing of the document graph. Encoding yields to input after a small work budget. It posts the continuation at the same priority as search work instead of boosting it ahead of pending tasks. It retains only the current encoding's chunks and output and caches no encoded history. Notes-replacement suspension is checked both before encoding and before dispatch. The save promise covers encoding, IPC validation and the durable write; the coordinator keeps ordering, retry/lock handling, cleanup and quit flushing. Main parses the string and applies the same complete untrusted-state validation before the file-service queue; object payloads are accepted for internal callers. The encoding does not affect the disk format, the save count or the fsync sequence. Domain serialization remembers successful validation in a weak set keyed by immutable document identity, including parsed documents, and uses the node index to filter expansion IDs. `src/domain/validated-documents.ts` owns the set. `editNodeText` carries validation from a validated document to its result: the edit replaces one node's text and keeps every ID, the tree and Archive, so only the text needs a check. Every other edit, and a text edit of an unvalidated document, leaves the full walk of live and archived nodes to the next save. That walk runs before encoding first yields. At 100,000 nodes it held a key that arrived as an idle save began for 12–17 ms. After a text edit the key now waits about 3 ms, one encoding slice, as it does after a selection change. A save after a structural edit still pays for the walk once. This retains no per-history ID sets and never bypasses main's payload validation. CPU work and temporary memory are linear in serialized bytes, but renderer encoding is split across tasks rather than one document-sized bridge operation. `perf/electron/save-responsiveness.spec.ts` guards the real boundary during typing, during Search query refinement and for a Vim key that arrives as an idle save begins.

### 13.10 Attachment Cleanup and Retention

#### 13.10.1 Cleanup Scheduling

The store requests attachment cleanup when references may change. Triggers include initialization, structural deletion, undo, redo, discarding a redo branch and history eviction that releases the last retained reference to an attachment. After every attempt to write a pasted image, the store also releases the pending attachment ID and requests cleanup, even if the write failed or the paste target changed.

Once history is full, each new entry evicts the oldest. Eviction requests no cleanup if the remaining snapshots still reference every attachment, so ordinary text edits past the history limit add no cleanup work. Pruning a retained generation also leaves cleanup to the next trigger, at the latest the next launch.

The coordinator saves before cleaning up when both operations are due. A cleanup request waits for pending document changes to be saved. With no pending changes, cleanup can run on its own. In the locked save-failure state, changes stay pending and automatic saves stop, so cleanup waits for a successful save or a restart. Main includes references from every stored document file in the keep set, protecting attachments still in use on disk.

`EditorStore.referencedAttachmentIds` combines the current document's attachment IDs (including Archive), the history's maintained union, the Vim sources below and pending attachment writes. It uses the retained summaries (§11.3) without rescanning the current document or history.

A failed cleanup is retried on its own rather than through a document save: the store schedules cleanup-only attempts at the idle interval for at most three consecutive failures, then leaves the cleanup pending so the coordinator attempts it again on the next save or quit. Cleanup failures never lock the editor and never mark document changes pending.

At cleanup the input bindings supply the current Vim register forest and the independent source of a repeatable Normal or Visual put. The store includes their attachment IDs in the same request. Reading both sources at that point covers direct register changes and exchanges without a second copy of Vim state. Immutable forests share a weakly cached summary by root array. Only the first cleanup for a new source visits its descendants. Replacing a source schedules no save, sync or extra cleanup.

#### 13.10.2 Main-Process Keep Set

The main-process file service extends the renderer-supplied keep set with attachment ids collected from the primary document, the temporary file, and every retained document generation. It reads and parses those candidates inside the same serialized filesystem operation, before unlinking anything, so a save rotation cannot race the retention decision. Recovery candidates are parsed with the domain parser and their attachment ids collected without reading attachment contents or adding a filesystem check per reference. A missing recovery file contributes no ids; malformed or unsupported recovery JSON contributes no ids and is left byte-for-byte unchanged; an unexpected recovery-file read failure aborts cleanup instead of deleting with an incomplete keep set. Retention lasts only while a retained generation references the attachment: once pruning removes the last generation that references it and a subsequent scheduled cleanup runs, the file is deleted, so old ids are not retained as an accumulating archive.

### 13.11 Generations and Recovery

Each save preserves the document it replaces as an immutable generation before the new primary is renamed into place, then flushes the data directory so both names are durable when the save resolves. Load considers the primary and the temporary file first, the one written later before the other, and then every retained generation, highest generation number first, and promotes the first candidate that domain validation accepts. A generation never precedes the primary or the temporary file: every save preserves the primary it replaces, so a generation cannot hold newer work, while its write time can be later after the system clock is set back. For the same reason generation numbers, which follow save order, order the generations in loading and in pruning; write times decide between the primary and the temporary file, measure the safety window, and tell the interrupted-save guard whether the temporary file was written after the candidate that load selected. The legacy backup has no number and comes last. A candidate is not rejected for a missing attachment file; the affected image reports its own display error. Invalid candidates are left untouched while the next candidate is considered, and the loaded candidate replaces the primary when the promotion rename succeeds. Promotion is best-effort and is not followed by a directory flush: a filesystem error while promoting a valid candidate, such as a full disk, must not prevent the document from opening, and a promotion lost to a power failure is retried on the next launch from whatever candidates remain. Candidate validation is a single traversal that does not rebuild the document; the renderer parses and migrates the promoted value.

Generation retention keeps the newest generations up to the regular retention count. If the newest generation past the safety window defined by PRODUCT.md §16 would fall outside that count, retention extends through that generation. If no generation is old enough, only the regular count applies. Pruning is best-effort, so a committed save is never reported as failed because an old generation could not be deleted. Legacy `document.json.bak` files are readable candidates and are removed once they fall outside retention.

The file-service `null` load result is reserved for missing document files. A primary file containing JSON `null` is rejected as unsupported at the file boundary, preserving the stored document files instead of triggering first-launch initialization.

Before recovery selects a generation, it checks the version of the primary it already read. A primary with a newer integer version stops loading so an older generation cannot replace it. This check uses no file operations or document traversal.
The selector also compares the interrupted save's modification time with the candidate that would load, including ties. It reads the interrupted save once when needed and preserves every file and attachment if that version is newer than the reader. Loading adds at most one read in a primary/temporary tie and no writes on refusal.
