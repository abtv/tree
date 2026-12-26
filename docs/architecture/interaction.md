# UI Layer and Interaction State

## 8. UI Layer

React is responsible for presentation and user interaction.

The UI layer includes:

* React components;
* input handling;
* focus management;
* cursor management;
* rendering nodes;
* rendering the current-parent context;
* drag-and-drop interaction;
* visual feedback.

React components should translate user interactions into application commands.

They should not implement core tree manipulation rules.

For example, an `Enter` key handler should not directly manipulate the tree structure.

Instead, it should invoke the appropriate application/domain operation.

A top-level React error boundary wraps the application in `src/renderer/ErrorBoundary.tsx`. It catches render and lifecycle errors that would otherwise leave an empty window, logs diagnostics, and shows a fallback with a `Reload` action that restarts the renderer from persisted state. Errors from event handlers and asynchronous work flow through the application error surface rather than the boundary.

`outline-input.ts` owns Archive command assembly and the position of the selected row. An Archive row has a selected display line and no caret (PRODUCT.md §27.6): the outline store's focus offset names that line by a character on it, and `lineOffset` normalises the offset. Only a whole-node anchor or an image stop with the current focus token applies. The row mode follows the empty state, the Vim preference and the whole-node selection; Archive has no character Visual mode. Borrowing focus clears command assembly and preserves the selection. Navigation ends the selection. The owner retains one anchor or image return and one command state, clamps the offset within the selected text and schedules no writes or syncs.

### 8.7 Shortcut Profile

`shortcut-profile.ts` is the renderer's single answer to "is this key event a primary-modifier shortcut". Its constant `APPLE_SHORTCUTS` profile (Cmd) also supplies the bare-modifier key name, the left-modifier key code, the Ctrl+click context-menu test and shortcut labels. It has no React, DOM or Electron imports. `App` passes the profile down as a dependency. Every module that tests for the primary modifier or shows a shortcut label receives it; a check that ignores a key with any modifier needs no profile:

* the input bindings with the Vim keyboard handler, the standard shortcut handlers, the pointer handlers and the left Command key hook;
* the completion and command-panel hooks and the command panel;
* the Search popup;
* the image preview and its transform hook;
* the inert close shortcut hook;
* the outline of Archive and its navigation;
* the standard desktop tools, the text size shortcut and its status.

A module whose profile parameter is optional defaults to `APPLE_SHORTCUTS`. Tests can inject a profile double. No module-level mutable state exists, and no key event allocates.

Performance assessment (PRODUCT.md §22.1): each primary-modifier test is one constant-time predicate call on a constant profile. The profile causes no state, writes, syncs or retained memory.

### 8.9 Drag and Drop

`src/application/visible-rows.ts` flattens a sibling list and its expanded descendants into preorder rows. `EditorStore` gives displayed top-level rows their real parent ID. `src/application/drop-targets.ts` resolves gaps over the visible rows with the dragged block removed into real parent IDs and post-removal insertion indexes. It supplies the levels available at each gap and rejects gaps inside the dragged block. `EditorStore.moveNodeToParent` commits the target as one undoable command and marks it pending for persistence. It opens the receiving fold and folds between the displayed parent and the destination, selects the moved node, keeps a focused node's caret, and moves the displayed location only when the node leaves it through the same rule `<` uses. It reports maximum-depth errors without changing the document and treats a destination inside the node or at its current position as a no-op.

One resolved drag state owns the interaction freeze: `resolveNodeDrag` in `src/renderer/node-drag.ts` folds the persistence lock and source-row availability into the gesture, and `use-node-list-drag.ts` projects that state into the body class, source-row marker, drop marker, pointer capture, invalid-target cursor, and caret suspension. The hook converts pointer geometry into a gap and level, uses `drop-targets.ts` to resolve its application target, and dispatches the completed move through `App.tsx`. The selected level controls the marker's inset using the shared row-indent value. A successful re-parent ends whole-node Visual mode in `App.tsx`; the Vim register and repeat state are renderer-owned, and a re-parent does not change them. The caret authority in `use-node-input-bindings.ts` suspends and restores the captured caret through `src/renderer/drag-caret-freeze.ts`; the drag layer never writes caret state directly. At or below the windowing threshold, the list renders every row.

The same resolved target state also handles row middles through `dropTargetOnRow`: it appends to the receiving node using a post-removal index and rejects the dragged block. `NodeRow.tsx` renders an accepting row's inset outline independently of gap markers. Both target kinds use the same release, no-op, cancellation, and store-command paths.

Breadcrumbs are a third variant of that resolved target. `breadcrumbDropTargets` supplies ancestor and document-root append destinations from the current location. `node-list-layout.ts` hit-tests segment widths across the location bar height before row geometry, since pointer capture remains on the list. The hook projects its accepting breadcrumb ID through `App.tsx` to `LocationBar.tsx`, clears the projection on every gesture termination, and stops auto-scroll over the location bar. Breadcrumb drops have no separate gesture state or command.

Dragging near the content edge auto-scrolls every overflowing list. The resolved dragging phase owns the animation loop and drop feedback, so a persistence lock or missing source stops both. A new press clears the previous target and scroll direction. Caret-freeze release belongs to the pointer-release owner. While dragging, the hook recomputes the target on each viewport scroll, including unwindowed lists. During a pending hold, a `pointerleave` with no pressed buttons is a browser hover reset; a real leave with the primary button held cancels the hold. Pure window math lives in `src/renderer/list-window.ts`; geometry and measurement helpers live in `src/renderer/node-list-layout.ts`.

If native pointer capture is unavailable, global listeners route active-pointer events outside the list through its move, release, and cancellation paths. Events inside the list are handled by React, so a release commits once. Losing established capture or window focus cancels the gesture. Escape cancels it from a window-capture listener. During an active drag the listener consumes the key, so document-level keyboard owners never act on it. A pending hold is cancelled by any key but a modifier alone, and passes the key on to the focused editor: a key typed during the press belongs to the text (PRODUCT.md §11, §20.2.6).

During an active windowed drag, `NodeList.tsx` also keeps the source row mounted at its measured offset when it leaves the viewport range, independently of the focused row. The extra source pin ends with the resolved gesture, so scrolling cannot discard the drag highlight or remount the source mid-gesture.

### 8.10 Expansion State

`src/application/expansion-state.ts` owns expansion choices per view ([ADR 0028](../decisions/0028-expansion-views-of-starred-nodes.md)): `expandedIds` is the active view, `viewOwnerId` names its starred owner (`null` for the root view), and `otherViews` keeps every inactive view: views of unstarred nodes for the session, and views of deleted nodes while undo or redo history holds the node.

A node leaves the document only through a recorded change, undo or redo. When `begin`, `undo` or `redo` records the published document, `departedViewOwners` (`src/application/expansion-view-retention.ts`) stores with that snapshot the view owners whose nodes the recorded document holds and its replacement lacks. That snapshot is the last history state that can restore them: older states that hold the node leave history first, because eviction removes the oldest entry and a change discards the whole redo branch, and removed ids never return through a change. When `EditorHistory` releases the snapshot, `releaseViews` drops those views unless the document holds the nodes again, as after the undo that restores the snapshot.

History itself is never walked. Documents that share a node index hold the same nodes, so recording a text edit looks up no owner. Recording another change, an undo or a redo looks up each view owner at most twice, in the indexes of both documents; when the replacement's index is not built yet, building it walks that document once, as publishing the replacement usually does anyway. `EditorHistory` stores and releases only departed owners. A release that drops at least one view copies the map of inactive views once, at a cost proportional to the number of views.

`governingViewOwner` selects the nearest starred node among the current parent and its ancestors. `activateExpansionView` swaps the governing view in and creates a missing starred view from the nearest stored inherited view, keeping only the remembered ids whose parent chain in the node index reaches the owner. `EditorRuntimeState.installReady`, which `replaceReady`, loading and `EditorStore.showNotes` use, activates the governing view for every installed state, skipping the lookup when the document, current parent and owner are unchanged. After loading or after a view switch, it moves a selection the activated view hides to its nearest displayed ancestor; loading passes the unnormalized location so that this check uses the right view. A drop or shift that changes the location opens no fold, because its receiving parent becomes the location, so its fold changes always apply to an unchanged active view. Fold helpers change only the active view.

`EditorStore` retains expansion across location changes, marks changes pending for persistence, and memoizes one visible-row list by document, current parent, and expansion identity. `NodeList.tsx` consumes that list for rendering, windowing, and measurement. A collapsed subtree costs one row regardless of its size. `NodeRow.tsx` renders the disclosure chevron separately from the circular enter control and focus marker; its `depth` prop drives row indentation. When a collapse hides the selected descendant, the store reselects the collapsing node. The renderer finishes pending edits before that collapse and ends either Visual mode, because the hidden selected node holds an end of the range. Fold keys dispatch commands to the store; `zM` closes folds under the displayed rows and normalizes selection, and `zR` opens them. At the root level, `zM` clears every choice of the root view without walking the document.

After a single text edit, the next read can reuse the row order. `rowsAfterTextEdit` copies the array of references and replaces only the edited row and its displayed ancestors, following the immutable document path. Editing the heading leaves its child rows intact. Hidden edits, several edits before a read, other document replacements and changes of view or expansion use the full traversal. The copy and the backward walk to the outermost displayed ancestor take at most `O(visible rows)` time. Only the changed path needs new row objects. The cache holds at most one pending text change and adds no writes or syncs.

### 8.12 Key Precedence

No single dispatcher owns the keyboard; under §20 one would add more machinery than the guards below. Modules register `keydown` listeners on `window`, `document` or `globalThis`, either directly or through an array of event names. A key event reaches them in this order: window capture, document capture, the React root's capture handler in `App.tsx` (which consumes no key), the focused element, React bubble handlers, document bubble, then window bubble. Within one target and phase, listeners run in registration order, which changes when an effect registers again, so no rule depends on that order, with one exception: the renderer input lock registers its window-capture listener when the entry point creates the lock (`src/renderer/main.tsx`), before the App renders, so it runs before every App listener. Each owner yields through explicit guards:

* `blockingSurfaceOpen` in `src/renderer/blocking-surface.ts` reports an open native `<dialog>` (About, the import and quit-without-saving confirmations) or an `aria-modal` dialog (Global Search, the image preview, Move to and Tree shortcuts). Global Search does nothing while it is true.
* The command panel and Archive are not blocking surfaces. Global Search receives the open command panel through its `blocked` prop. The inert `Cmd+W` listener also ignores a key whose target is inside `[role="dialog"]`.
* An owner that acts calls `preventDefault` and stops propagation (`stopImmediatePropagation`, `stopPropagation`, or React `stopPropagation` in the React root handler). Some owners only call `preventDefault`; later listeners that must yield check `event.defaultPrevented` (`AttachmentPreview.tsx`, `use-image-preview-transform.ts`, `use-popup-navigation.ts`, `note-size.ts`, `ReadOnlyOutline.tsx`).

| Module | Target | Keys it owns |
| --- | --- | --- |
| `renderer-input-lock.ts` | window capture, while quit or an update holds the lock | every key |
| `use-inert-close-shortcut.ts` | window capture, outside dialogs | `Cmd+W`, which it consumes without an action |
| `use-node-list-drag.ts` | window capture, during a drag | Escape |
| `StandardTools.tsx` | document capture, while a standard desktop overlay is open and no other modal covers it | Escape, row menu navigation and Enter, Move to… Tab order, shortcut sheet focus and dismissal. The sheet scrolls synchronously by row or page so later Home and End jumps stay in place. Space activates a focused Done button. These panels yield size shortcuts and follow layout changes. |
| `GlobalSearchPopup.tsx` | document capture | `Cmd+F`, Vim Normal `/` and the open popup's navigation keys and Escape. Native dialogs take precedence. |
| `use-command-panel.ts` | document capture | `Cmd+Shift+P`, Vim `:`; while open, its keys and Escape |
| `note-size.ts` | document capture | desktop text size (PRODUCT.md §20.3) in the workspace and its dialogs, yielding to an uncovered image preview |
| `QuitWithoutSavingPrompt.tsx` | document capture, while shown | Escape, Tab wrap |
| `AttachmentPreview.tsx`, `use-image-preview-transform.ts` | document capture and window bubble, while open | Escape, Tab trap, zoom and pan unless a native dialog covers the preview |
| `use-popup-navigation.ts` | document capture | Escape on a focused activity message, yielding to an open branch menu or blocking surface; with Vim editing, `h`/`l` on popup buttons |

`use-node-input-bindings.ts` and `viewport-reveal.ts` (two listeners each), `active-line-highlight.ts`, `use-left-command-key.ts` and `use-scroll-restoration.ts` observe keys and never consume them.

`key-precedence.browser.test.tsx` declares every registration with its role and fails when a module adds or removes one, in either form. It runs Escape, `Cmd+F` and `/` in Vim editing against the notes, the command panel, Search, the image preview, the quit prompt and About with real key events. The other owned keys (`Cmd+W`, a drag's Escape, popup navigation, preview zoom and pan, the input lock) are tested in their own module tests and specs.

Keys are not the only way the browser edits a node editor, because rich fields and textareas stay natively editable in every Vim mode (§8.4.1). `blockNativeEdits` in `src/renderer/native-edit-guard.ts` is a document-capture `beforeinput` listener that `use-node-input-bindings.ts` registers. Outside Insert it rejects every edit the browser is about to make in a `.node-input`, and in every mode it rejects native formatting, whose markup a node never stores. Two edits stay: those of a text composition, which the browser does not let a page cancel, and a native cut, which has already written the clipboard and which the cut handler records as an edit (PRODUCT.md §20.2.27). One listener covers every source: keys the Vim handler leaves to the browser, such as Option combinations and `Cmd+B`, menu actions and system text services. Consuming all of those keys at `keydown` instead is rejected: it would also take browser shortcuts, and it would miss edits that start without a key. Caret motion is not an edit, so the listener does not see it. `editor-input-handlers.ts` therefore consumes the `Option` and `Cmd` combinations of the arrow, navigation, `Enter`, `Backspace` and `Delete` keys outside Insert, where a native caret motion would leave the block or the Visual range behind. `native-edit-guard.browser.test.tsx` presses the keys in Chromium against rich fields and textareas.

The main process enables application menu items from a different list: `syncModal` in `src/renderer/main.tsx` reports About, an open `alertdialog` (the quit-without-saving prompt) and the input-locked phase of a confirmed quit. Outline menu items, Show Archive among them, follow the outline menu state that the renderer reports. Changing that list changes the menu, which is user-visible.

---

## 9. UI State vs Document State

The application distinguishes between document state and transient UI/runtime state.

### Document state

Includes:

* tree structure;
* node text;
* node IDs;
* attachment references.

Document state is persisted.

### Runtime/UI state

May include:

* current parent;
* selected node;
* return positions for navigation (§10);
* caret position;
* focus;
* drag state;
* undo/redo history;
* the mounted window of the displayed sibling list, its measured row heights, and drag auto-scroll state;
* the inline-expansion choices of the root view and of each starred node's view.

Only the state explicitly required by the product specification should be persisted. The state that PRODUCT.md §16.1 lists as persisted, including the selected row's viewport position as `selectedRowTop`, is also written beside the document (§13). That persistence does not make view-state changes undoable.

The exact caret position, keyboard focus, return positions, undo history, and the windowed list's mounted range and height table are runtime-only.

### 9.1 Single-Owner Interaction State

Renderer-local interaction state follows a single-owner pattern. Each of the following has one owner in a pure module: the Normal-mode caret target, the Vim register, plain or structural Insert recording, command and repeat state, character find, character Visual endpoints, the held pointer press (§8.3.3), and the drag caret-freeze record. These modules have no React, DOM, Electron, filesystem, or store dependencies. The whole-node Visual range is the exception: the list renders it, so it is React state in `App.tsx`, and the hook's mode writer ends it with its mode. `use-node-input-bindings.ts` holds the editor's instance of each owner and is the single place that creates them for the editor and publishes the caret and mode (extracted handler modules receive the owners and may write the DOM, but never keep a copy of an owner's fact). Archive's `outline-input.ts` keeps its own command state (§8). Caret authority and deferred placement live in `caret-projection-state.ts`. Handlers and components act through owner transitions — including owner-backed access-time handles where a handler needs direct field access — and must not keep a parallel copy of a fact or resynchronize it at each call site. When defects cluster around one state, multiple owners or scattered resynchronization calls are the design cause to check first. The pattern, its defect evidence, and its boundaries are recorded in [ADR 0014](../decisions/0014-single-owner-for-renderer-interaction-state.md).

### 9.2 Caret Projection

The hook's `applyCaretState` publishes a complete resolved Normal caret and projects it onto its registered input. In Normal mode it first moves the caret onto a position that the mode can hold with `normalCaretTransition`, so no caller can publish a caret past the text or on the line break that ends a nonempty line (PRODUCT.md §20.2.33). `normalCaretTarget`, which draws the block, applies the same line rule. An editor that receives the focus again draws the block at the published caret, unless a held press or a deliberate selection owns its selection. Callers choose immediate projection, projection after the edited text renders, or preservation of a deliberate native selection. One bounded pending projection carries its node, focus token, and caret revision; native Insert/contenteditable scheduling also carries the originating element. A newer intent invalidates earlier work, and disconnected, replaced, or wrong-node work is consumed without projection. Mode changes invalidate deferred focus while retaining only a pending projection compatible with the destination mode. The deferred focus pass checks both the focus token and caret revision.

### 9.3 Character Boundaries

`text-characters.ts` resolves visible-character boundaries with the platform's Unicode grapheme segmenter. Document, link, store and DOM offsets are UTF-16. Normal horizontal movement and block-caret projection share these boundaries. The caret authority normalizes published character positions without changing native Insert editing or tree navigation. Segmentation retains only the latest text and boundary array, so repeated motions on unchanged text reuse work and memory cannot accumulate with edit count. A new text costs O(node text); ordinary motion reads the cached boundaries. Boundary resolution causes no document writes, syncs or history entries of its own on the movement and caret-projection paths that share it. A serial long-node motion guard covers the shared path under PRODUCT.md §22.1.

### 9.4 Vim Repeat State

Vim repeat descriptors live in `VimCommandState.lastChange`. A structural delete, a shift or a whole-node Visual descriptor records the sibling span. A shift also records its direction. A put retains its immutable incoming payload. Replay resolves that exact span against the current node's actual siblings before invoking the atomic store command once, and uses the ordinary history and autosave path. Replay never derives incoming content from the live register.

Insert interruption consumes renderer-local plain and structural repeat bookkeeping through `vim-session-finish.ts`. Text commands share that rule across keyboard, context-menu, and native-paste adapters. Escape alone captures the completed session. Consuming the bookkeeping causes no document edit, disk write, sync, or history entry; it clears bounded session references in constant time and retains the previous repeat payload. The typing, clipboard, and structural-repeat performance guards cover the command work at scale (PRODUCT.md §22.1).
