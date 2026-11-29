# Application Layer and Desktop Updates

## 7. Application Layer

The application layer coordinates user intentions with domain operations and infrastructure.

It is responsible for use cases such as:

* executing commands;
* coordinating domain changes;
* triggering persistence after changes;
* coordinating clipboard input;
* coordinating attachment storage;
* maintaining application-level state that is not part of the document itself.

The application layer may depend on the domain.

The application layer may use infrastructure interfaces.

The application layer must not contain React components or JSX.

The editor command coordinator composes focused collaborators for runtime snapshot history and queued persistence. History owns document snapshots and undo/redo location reconciliation. Persistence owns serialized document-save and attachment-cleanup scheduling, while receiving current state and referenced attachment IDs through narrow application-layer callbacks. This keeps editor commands independent from queue mechanics without moving product rules into infrastructure.

### 7.1 Desktop Updates

Desktop updates (PRODUCT.md §26) use `electron-updater` in the main process, with the packaged GitHub configuration. `AppUpdates` owns a separate bounded save acknowledgment and rollback of the bootstrap quit permission; it does not use the ordinary `QuitHandshake` (§7.6). Its independent state models own package readiness, download/failure feedback, the shared background-check Promise, manual check/dialog lifetime, and installation. Installation moves through `idle`, `awaiting-save` (request ID and deadline), `preparing-install` (native staging deadline) and `native-quit` (same deadline and quit-permission rollback). Public status and availability are derived from these states. A failed recheck can coexist with a ready package; failure feedback takes precedence without discarding that package.

Restart and Install requests a renderer flush through trusted IPC. Renderer input is blocked until installation or failure. The renderer keeps request identity and the focus to restore in one attempt record. Save and acknowledgment continuations check that record before confirming, reporting a late failure or releasing input. Completion of an earlier attempt cannot release a retry or a replacement owner. Downloading the ZIP does not start native preparation. Only after a successful save does the main process ask Squirrel.Mac to stage and verify the package, then quit and install. Window close and ordinary quit can end Tree's install attempt during staging. During handoff, main flushes the window bounds and destroys the already saved and sealed editor window. This avoids a timeout unlocking a renderer whose close would still be in flight. Bootstrap calls Electron's native quit method only after the window is gone and the handoff is still current, so Electron does not keep a window-close observer that could trigger installation after rollback. When a failed handoff has closed the editor, bootstrap restores the window and main delivers the operation error after its document load settles. The load-error screen shares that notification with the editor.

`native-update-installer.ts` owns the native package state: idle, staging, staged or installing. This state is separate from the installation attempt because a native operation outlives the attempt that started it. The entry module registers the native listeners once and forwards each result to the installer. A native installation error clears staging but keeps the provider's downloaded ZIP ready. The preparation timeout releases editing. It cannot cancel an outstanding native operation, whose callbacks carry no request ID. If a saved retry is waiting when the old operation fails, the installer starts fresh preparation for the requested version. An error received before that save completes leaves the retry in control of its own save and deadline. The installer's tests run it with `AppUpdates` and no Electron. Within a model of three versions and a native side that answers each operation at most once, they visit every reachable combination of attempt and native state. They check that at most one native operation is outstanding, that only the requested version is installed, and that a downloaded package stays installable.

The permanent Check for Updates command shares an in-flight background request for release metadata and shows one native result dialog without authorizing download or installation. `AppUpdates` owns the package phases: unavailable, available, downloading, and ready. Only the explicit Download Update action starts a transfer. It pins the selected release by deferring metadata rechecks until the download promise settles. The provider's `update-downloaded` event alone does not make that transfer ready. `AppUpdates` marks the package ready only after the download promise resolves successfully. A failed transfer returns to the available phase for an explicit retry. Menu availability, the command description, and status are projections of these phases. Restart and Install remains a separate explicit save-and-install action. Checks and downloads do not touch the notes store or renderer network permissions.

The update-command snapshot and notification carry `null`, a whole percentage, `available`, `ready`, `failed`, `download-failed`, or `installing`. They include the version offered for download, being downloaded, or ready to install when known. The main process checks the version on download and install commands against the current snapshot. Main coalesces percentage changes without rebuilding the native menu. `UpdateStatus` subscribes as an isolated renderer leaf, ignores stale initial snapshots after notifications, and releases its listener on unmount. Its bounded state causes no document work, persistence or editor rerenders.

Checks continue querying the provider after download. Finding the same version keeps its readiness. Finding a different version replaces the offer and requires a new download command. A check reporting no available update withdraws the previous download or install offer. It does not cancel work already handed to Squirrel.Mac. Native staging is associated with its package version. Late completion of an older staging attempt cannot install that version in response to a newer request. A native no-update result or staging error ends the staging operation. A retry that already completed its save can then start fresh staging, including for the same version. Reconnection schedules one check after a result dialog closes or an installation rolls back. If the connection returns during a failed provider request, the follow-up uses the new connection.

### 7.4 Trusted IPC Boundary and External Links

The main process treats the preload API as an untrusted boundary: every IPC call must originate from the configured application renderer, and IPC arguments are validated at runtime before filesystem, clipboard, or application operations run. Renderer navigation is restricted to the packaged renderer document (or the configured development renderer URL), while external links open only through the validated shell path.

External hyperlink opening is handled by the Electron shell. The renderer renders editable link anchors and updates their destination from valid edited text, while the main process validates HTTP(S) URLs and delegates approved URLs to the operating system's default hyperlink application.

### 7.5 Attachment Write Validation

Attachment writes are limited to validated IDs, PNG data, a bounded payload size, and a bounded decoded image size.

`shared/png-validation.ts` owns the pure PNG byte, structure and decoded-size checks. Electron's IPC validators re-export these checks; the browser calls them directly before its own decoder. Both platforms use `shared/attachment-limits.ts` for the payload limit. Browser and shared source cannot import desktop implementation modules; lint guards cover static imports, re-exports and dynamic imports.

PNG attachment writes validate the PNG signature, chunk structure and CRCs, require image data, enforce the pixel limits of PRODUCT.md §17 before decoding, and decode the image through the platform image decoder before bytes are stored. The decoded-size bound prevents a small, highly compressible payload from forcing an unbounded synchronous native bitmap allocation. The decoder is injected into the IPC handler so the validation rule remains unit-testable while Electron's `nativeImage` decoding stays in the main process.

### 7.6 Shutdown Handshake and Quit Phase

Before application shutdown is allowed to complete, the main process asks the renderer to flush its queued persistence work. The renderer then acknowledges shutdown through the trusted IPC path.

The shutdown handshake uses a request ID, suppresses duplicate requests, and times out after the time limit that PRODUCT.md §16.1 sets for the quit save. A timeout or renderer-reported persistence failure cancels shutdown and surfaces an error instead of forcing a potentially lossy exit. A renderer whose process has ended is the exception below: its changes are already lost, so shutdown proceeds.

Once the final flush has drained the editor and metadata queues, the store seals document edits for each active quit or update request. Canceling one request releases only its seal. The renderer locks native input before acknowledging quit. Closing and update installation share a reference-counted input lock. `src/renderer/QuitWithoutSavingPrompt.tsx` opens an HTML modal dialog above other renderer surfaces and restores their focus on cancellation. These transitions hold constant state per active request and perform no disk writes.

The store interrupts pending Find jumps at entry and again when it seals edits. Jumps completed while the queues drain contribute their location to the final save; expansion follows the same rule as Escape (PRODUCT.md §20.2.31). The destination handler rejects later jumps while a seal is held.

`quit-handshake.ts` owns a local idle/waiting/quitting union. Only waiting carries the request ID and timeout handle; confirmation or force enters the terminal quitting state before queuing the quit microtask. Timeout restores idle for retry. Renderer loss also restores idle, without the timeout's failure report, because no renderer remains to confirm or display it.

`bootstrap.ts` owns the single main-process quit phase (`running`, `updating`, `quitting`) and the identity of the main window whose renderer process has ended. Window, update and startup wiring read and change them only through its `QuitControl`. `render-process-gone` marks the window's renderer as gone and completes a waiting quit; a later quit for that window skips the handshake, as a window whose document never loaded does (§16). A main-frame navigation abandons a waiting request, because the new document must be asked again; only its commit (`did-navigate`) clears the mark, so a process that ends mid-navigation stays marked. Both transitions take the reporting window, and only the current main window can end a waiting request. An update rollback returns to `running` only while the phase is still `updating`. This state is two scalars; it causes no writes, syncs or interactive work.

### 7.7 Keyword View

`src/application/keyword-view.ts` owns `KeywordViewState` and the pure derivations of a keyword view (PRODUCT.md §20.16.4). `EditorStore` keeps the state in the ready editor snapshot as `keywordView`. It is runtime state: undo history, saves and notes archives do not contain it.

The state holds the keyword's identity (`key`, its lowercase phrase) and stored spelling, the Tree location and caret captured when the view opened (`origin`), the IDs of the listed nodes (`members`), an `ExpansionState` of its own, and `headingSelected`. While a view is open, the location is the root level and `selectedNodeId` names a real node. When the keyword heading holds the selection, `headingSelected` is true and the location keeps the node that the selection left. `starTarget` and `clipboardTarget` therefore check `headingSelected`, as they check an Agenda row without a node. In the renderer, `KeywordHeading.tsx` draws the read-only heading and takes DOM focus while `headingSelected` is set, `KeywordLocationBar.tsx` draws the location bar, and `keyword-heading-keys.ts` maps the heading's keys and `<Leader>tk` to store commands.

`keywordViewNodes` lists, in document order, every node with an occurrence of the view's keyword and every member; the traversal is `nodesWithKeyword` in `src/domain/keywords.ts`, which reads each node's occurrences from the document's shared `KeywordMatcher`, so a longer keyword wins there as it does in rendering. `keywordViewRows` flattens the listed nodes: an expanded listed row shows its children, and no node appears twice, so a listed node that an expanded row already shows as a child gets no row of its own. A listed row with a real parent carries `VisibleRow.pathLabel` when that parent differs from the parent of the previous row that was listed on its own; a root node never carries one. `NodeRow.tsx` draws the label as the path heading. `EditorStore.getVisibleRows` returns these rows in place of the location's rows and caches them by document, current parent, expansion and view identity. Selection movement, structural transitions and rendering read that one list.

Transitions:

* `openKeyword` closes Agenda first and captures the origin, unless a view is already open and supplies its own origin. It publishes the view with the first listed node selected, or with the heading selected when no node is listed.
* `EditorRuntimeState.replaceReady` removes the view from every snapshot that has Agenda or a current parent, so entering a node and opening Agenda leave the view without a command of their own. `openSearchResult` removes it explicitly, because a root-node result keeps the root level. `leave` calls `closeKeywordView`, which restores the origin while it is a valid location. On every exit to Tree, `showTreeLocation` moves a selection that a Tree fold hides to its nearest displayed ancestor.
* In `replaceReady`, a new focus token while `headingSelected` is set returns the selection to a row, unless the command replaced the view object in the same publication.
* Before each publication that changes the document, the `beforeInstall` hook calls `retainListedRows`, which adds the nodes listed for the previous document to `members`. An edit that removes a keyword occurrence therefore keeps its row.
* `applyStructural`, Undo and Redo pass the next snapshot through `settleKeywordView`. It lists the nodes that the command created (`createdRoots`), except for Undo, Redo and a deletion's replacement root node. When the selected row left the list, it selects the next listed row, then the previous one, then the heading.
* Fold commands change `keywordView.expansion` through `replaceKeywordExpansion`. They never change Tree's expansion and mark no persisted change.

A structural command that acts on real siblings outside the list must return before it builds a transition while a view is open: shift, join, the joining Backspace, move, move to another parent and `applyNodeVisual` do so, `deleteSiblingRange` reduces its count to one, and the open-below and Enter transitions receive `outdentEmptyLeaf = false`. Save capture writes the origin location while the view is open and does not measure the selected-row position (§13.5.4), because the view's rows are not the origin's rows. Local search reads the view's rows through a `rows` scope (§4.2.5).

Performance assessment (PRODUCT.md §22.1): opening traverses the document once, `O(N)`, and performs no write or sync. While the view is open, each document change, including a keystroke, traverses the document once more, to rebuild the rows. Keeping the previously listed rows listed reads the listed nodes that `keywordViewNodes` cached for the view and the previous document, so it walks nothing again; the cache is weakly keyed by the view and holds the nodes of one document per view. A structural command adds a bounded number of further traversals in `settleKeywordView`, and `createdRoots` tests membership through the node index without building a path for each node. The traversals rescan no unchanged node text, because `KeywordMatcher` caches occurrences by node identity (§13.5.6). Leaving the view marks a persisted change for the restored location. Retained memory is the listed node IDs and the view's folds while it is open. `src/application/keyword-view.performance.test.ts` guards the text reads, the single traversal per keystroke and the created-node lookup; `src/application/editor-store-keywords.test.ts` and the store property tests cover the transitions.
