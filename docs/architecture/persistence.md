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

#### 13.5.3 Agenda Fold Preference

The optional `view.agendaFolds` contains numeric calendar `days` and Monday `overdueWeeks` arrays, not application row keys. Both validators reject malformed arrays, non-integer values, dates outside the supported calendar and non-Monday week starts. The first supported week may begin before the first supported date. Parsing and serialization remove duplicate values and omit an empty preference. Days without notes remain valid choices. `AgendaFoldMemory.rememberNotebookDay` reads only `days`; a change of a day fold writes an empty `overdueWeeks` array ([ADR 0035](../decisions/0035-persist-agenda-day-subtrees.md)). Older files without this field load with no remembered folds; no migration write or schema-version change is needed for this optional view preference. Older builds can discard it under the unsupported-downgrade policy. The same saved view travels through desktop files, browser storage and notes archives; the preference has no IPC or storage identity of its own.

#### 13.5.4 Selected Row Position

`view.selectedRowTop` records the scroll position as the selected row's distance from the top of the window, clamped so the whole row is on screen. A raw page offset was tried first and rejected: the windowed list in `NodeList.tsx` starts each launch with estimated heights for rows it has not measured, and images load after the first render, so the same pixel offset showed different content after a relaunch and a clamped offset was saved back over the real one. The selected row is always rendered, including in a windowed list, so it is a stable anchor. `src/renderer/use-scroll-restoration.ts` owns the renderer side. Called after the input bindings, its layout effect runs after their initial focus has scrolled the selected row into view and scrolls the page so the row sits at the saved distance. It keeps the restore pending and re-aligns on every `ResizeObserver` change of the document element while rows are measured and images load, until the first `wheel`, `keydown`, `pointerdown`, or `touchstart`, or until a store or tab-list notification shows another place: another active tab, current parent, selected node or Agenda state. A native menu command, such as a tab switch, changes the place without a renderer input event, and the new place has its own row position (PRODUCT.md §27.1). `EditorStore` keeps the value outside the snapshot, because no rendered state depends on it; the hook registers a reader that `EditorStore` calls whenever it captures state for a save, returning the pending target during a restore and the live measurement afterwards, so every save, including the quit flush, carries the current value. The saved distance is clamped again against the current window when it is applied and reported, because the window may be shorter than when the value was saved. A `scroll` event marks a pending change through `noteViewportChange` only after user input, so the restore's own scrolling at launch saves nothing. `noteViewportChange` calls `EditorSaveScheduler.markPersistedChangeWithoutDelay`, which preserves an armed idle save and replaces a pending cleanup retry with an idle save, as the scrolling rule of PRODUCT.md §16.1 requires. Performance assessment (PRODUCT.md §22.1): a scroll event costs at most one timer arm; while the restore is pending, each store notification compares one small key; a capture measures one row; the value adds no write of its own and is batched into the next document save, which is a full document save like the one a selection change causes.

#### 13.5.5 Starred and Marked Nodes

Schema 5 adds optional `starred: true` per node ([ADR 0027](../decisions/0027-starred-nodes-in-schema-version-5.md)). Both validators reject other present values. Stars use the ordinary history, save scheduler, archives and failure lock. Toggling path-copies only the target's ancestor path and adds no independent writes or syncs. Cloning and content replacement preserve the flag.

Schema 6 adds optional `marked: true` per node under the same rules ([ADR 0029](../decisions/0029-marked-nodes-in-schema-version-6.md)). A mark stores no date. Mark and star are mutually exclusive (PRODUCT.md §§2.6–2.7). The existing parse walk drops a star if the same node also has a mark. Starred view filtering then omits that node's saved view. Validation still accepts the old shape. Normalization adds one check per starred node and no pass, schema revision or eager save. Marking does not change location or Agenda membership.

#### 13.5.6 Document Keywords

Schema 7 adds an optional `document.keywords` array of phrases ([ADR 0032](../decisions/0032-document-keywords-in-schema-version-7.md)). Parsing rejects a present value that is not an array of strings and normalizes the list through `normalizeKeywordList` in `src/domain/keywords.ts`: NFC, trimmed, whitespace runs collapsed, entries without a letter or digit dropped, case-insensitive duplicates dropped with the first spelling kept. Domain operations that replace the root list spread the previous document so the list survives every structural edit. Occurrences are derived from text by `KeywordMatcher` and never stored. The keyword view (§7.7) is snapshot state outside history and persistence; a save while it is open writes its origin location, and on desktop a view that Search opened also writes its keyword with its workspace tab (§13.5.7). Performance assessment (PRODUCT.md §22.1): a toggle adds no write or sync of its own and uses the ordinary pending-change policy; it replaces only the keyword array and shares every node. Recognition compiles one expression per keyword list, cached by array identity, plus one per shorter keyword the first time a note needs its overlaps settled (§13.3.5), and caches each node's occurrences by node identity, so typing rescans only the edited node and rendering scans only displayed rows. Memory grows by one string and one prefix list per keyword, the compiled expressions and one cached range list per scanned node, released with its node. §7.7 states the costs of an open keyword view.

Schema 8 adds `document.agendaDays` ([ADR 0035](../decisions/0035-persist-agenda-day-subtrees.md)). Files without Agenda notes may still use schema 7. Both validators accept versions 1–8, but the day forest requires version 8. They reject invalid day roots and duplicate IDs across both forests. An Agenda location never replaces the persisted Tree location. Saves and notes archives include references from both forests in attachment validation and recovery.

#### 13.5.7 Workspace Tabs

The optional `view.workspaceTabs` holds the desktop window's tabs ([ADR 0038](../decisions/0038-workspace-tabs-in-the-document-view.md)): `active`, the active tab's index, and `list`, one entry per tab in order. The active tab's entry has no place, because its place is `location` and `view.selectedRowTop`; every other entry has a `location` and may have a `selectedRowTop`. An entry may carry `agenda: true`, whose `location` is then the Tree place Agenda was opened from, `keyword`, the stored spelling of a keyword whose view Search opened in that tab, whose `location` (or, for the active tab, the saved `location`) is then the view's Tree origin, and `pinned: true`. The view's rows, folds and selection are not saved; a launch opens the view anew. The Electron services write the field unless the only tab is an unpinned Tree tab, which the location alone describes; the browser writes and restores none. Both validators require a non-empty list, an integer `active` inside it with no place, a location shape on every other entry (a non-empty `selectedNodeId` and a non-empty or `null` `currentParentId`), a finite non-negative row position, `true` for the flags, a string `keyword` on no Agenda entry and at most one Agenda entry. They tolerate a location that names no node and a keyword the document does not have. `serializeState` and `parsePersistedState` copy known fields only and settle each inactive location with the replacement rule of PRODUCT.md §27.3, dropping its row position when they replace it, so the file never names a node it does not contain and never holds an Agenda note as a Tree place. They also replace a `keyword` by the document's stored spelling of it, or drop it when the document no longer has the keyword. No schema version change is needed: an older build accepts the field and drops it on its next save, and a build that predates `keyword` reopens such a tab at its Tree origin. Performance assessment (PRODUCT.md §22.1): a tab change adds no write or sync of its own and marks the same pending change a selection change does. A save or load adds `O(T × depth)` for `T` tabs through the cached node index, plus a lookup in the keyword list per keyword tab, and no document traversal; startup builds `T` places with empty `ReturnPositions` and traverses the document once per keyword tab to list its rows, as opening the view does. Memory is one small record per tab. `src/domain/document-workspace-tabs.test.ts`, the validator conformance table and a property in `src/domain/document.property.test.ts` cover the format; `src/application/editor-store-workspace-tabs.test.ts` covers saving and restoring through the store.

### 13.9 Durable Writes and Payload Validation

#### 13.9.1 Operation Queue and Durable Writes

Document saves and attachment filesystem operations are serialized by the file-service operation queue. The application also queues attachment cleanup with persistence work, so cleanup cannot race a save or another cleanup, and cleanup failures follow the same visible error and shutdown-flush path as save failures. File-service failure logs include structured operation names, phases, and filesystem paths. Start and success logs require `TREE_PERSISTENCE_DEBUG=1`.

Document and attachment writes share the same durable-write sequence: the bytes go through a file handle, are flushed with `fsync`, and the handle is closed before the operation reports success. A document save flushes the data directory after the rotation and replacement renames, so the preserved generation and the new primary are durable together before the save reports success; pruning runs after that flush and stays best-effort. An attachment write flushes the attachments directory, because the attachment file is created for the first time and the document reference recorded by a later save must never outlive the attachment data or its directory entry. A failed flush rejects the write instead of reporting success, so the renderer cannot record a reference to an attachment that was not stored.

#### 13.9.2 Payload Validation

Persisted state is serialized without cloning the in-memory document, which the domain immutability invariant guarantees is never mutated after creation. The renderer validates the document and its location before sending the payload. The main process enforces the same persisted-state invariants on the untrusted IPC payload without rebuilding the document, and rejects malformed or over-depth input before any filesystem operation. Persisted attachments use the same filesystem-safe identifier rule as attachment IPC and file access; saved link destinations must be valid HTTP(S) URLs. During its single traversal, validation records each node's parent in a temporary map with one entry per node. For a location below the root, it follows the selected node's parent chain to check that the current parent is reachable. Parsing, schema migration, and link normalization are on the load path, where older or non-canonical files are read.

#### 13.9.3 Save Payload Encoding and Validation Reuse

The Electron renderer adapter encodes the captured immutable persisted snapshot to a JSON string in bounded batches before using the save IPC channel. A primitive string avoids contextBridge's per-object copying/freezing of the document graph. Encoding yields to input after a small work budget. On desktop, it posts the continuation at the same priority as search work instead of boosting it ahead of pending tasks. It retains only the current encoding's chunks and output and caches no encoded history. Notes-replacement suspension is checked both before encoding and before dispatch. The save promise covers encoding, IPC validation and the durable write; the coordinator keeps ordering, retry/lock handling, cleanup and quit flushing. Main parses the string and applies the same complete untrusted-state validation before the file-service queue; object payloads are accepted for internal callers. The encoding does not affect the disk format, the save count or the fsync sequence. Domain serialization remembers successful validation in a weak set keyed by immutable document identity, including parsed documents, and uses the node index to filter expansion IDs. This retains no per-history ID sets and never bypasses main's payload validation. CPU work and temporary memory are linear in serialized bytes, but renderer encoding is split across tasks rather than one document-sized bridge operation. The overlapping-search and pending-Tree-save Agenda performance scenarios guard the real boundary during query refinement and held-key navigation.

### 13.10 Attachment Cleanup and Retention

#### 13.10.1 Cleanup Scheduling

Attachment cleanup is not part of every save cycle. The store marks cleanup dirty only where attachment reachability can change: structural deletes, undo, redo, history eviction, discarding the redo branch when a new edit begins, and initialization. The coordinator runs cleanup after a save, never before one. A cleanup requested while document changes are pending waits for the next save; startup cleanup with no pending changes may run without a save. While the store is in the locked save-failure state, document changes stay marked pending and automatic save attempts stop, so scheduled cleanup-only attempts remain deferred until a save succeeds or the application restarts. Because the main-process keep set includes every document file on disk, cleanup cannot delete an attachment that the persisted document still references even when newer edits have not been saved yet. Attachment cleanup retains files referenced by the live document, every retained history snapshot, and pending attachment writes. The referenced set is computed from the live document's derived attachment summary plus the history's incrementally maintained union over retained summaries, so cleanup rescans neither the live document nor retained snapshots. A failed cleanup is retried on its own rather than through a document save: the store schedules cleanup-only attempts at the idle interval for at most three consecutive failures, then leaves the cleanup pending so the coordinator attempts it again on the next save or quit. Cleanup failures never lock the editor and never mark document changes pending.

#### 13.10.2 Main-Process Keep Set

The main-process file service extends the renderer-supplied keep set with attachment ids collected from the primary document, the temporary file, and every retained document generation. It reads and parses those candidates inside the same serialized filesystem operation, before unlinking anything, so a save rotation cannot race the retention decision. Recovery candidates are parsed with the domain parser and their attachment ids collected without reading attachment contents or adding a filesystem check per reference. A missing recovery file contributes no ids; malformed or unsupported recovery JSON contributes no ids and is left byte-for-byte unchanged; an unexpected recovery-file read failure aborts cleanup instead of deleting with an incomplete keep set. Retention lasts only while a retained generation references the attachment: once pruning removes the last generation that references it and a subsequent scheduled cleanup runs, the file is deleted, so old ids are not retained as an accumulating archive.

### 13.11 Generations and Recovery

Each save preserves the document it replaces as an immutable generation before the new primary is renamed into place, then flushes the data directory so both names are durable when the save resolves. Load considers the primary, the temporary file, and every retained generation, newest first by write time, and promotes the newest candidate that domain validation accepts. A candidate is not rejected for a missing attachment file; the affected image reports its own display error. Invalid candidates are left untouched while the next candidate is considered, and the loaded candidate replaces the primary when the promotion rename succeeds. Promotion is best-effort and is not followed by a directory flush: a filesystem error while promoting a valid candidate, such as a full disk, must not prevent the document from opening, and a promotion lost to a power failure is retried on the next launch from whatever candidates remain. Candidate validation is a single traversal that does not rebuild the document; the renderer parses and migrates the promoted value.

Generation retention keeps the newest generations up to the regular retention count. If the newest generation past the safety window defined by PRODUCT.md §16 would fall outside that count, retention extends through that generation. If no generation is old enough, only the regular count applies. Pruning is best-effort, so a committed save is never reported as failed because an old generation could not be deleted. Legacy `document.json.bak` files are readable candidates and are removed once they fall outside retention.

The file-service `null` load result is reserved for missing document files. A primary file containing JSON `null` is rejected as unsupported at the file boundary, preserving the stored document files instead of triggering first-launch initialization.

Before recovery selects a generation, it checks the version of the primary it already read. A primary with a newer integer version stops loading so an older generation cannot replace it. This check uses no file operations or document traversal.
The selector also compares the interrupted save's modification time with the newest readable candidate, including ties. It reads the interrupted save once when needed and preserves every file and attachment if that version is newer than the reader. Loading adds at most one read in a primary/temporary tie and no writes on refusal.
