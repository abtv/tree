# Emoji Completion

### 8.8 Emoji Completion

#### 8.8.1 Completion Sources, Controller and Popup

`completion-controller.ts` asks `suggestEmoji` for the typed fragment, excludes link ranges and selects the first suggestion after each edit. It owns the list, the selection and dismissal. Observation alone never opens a list.

`use-completion.ts` adapts the shared input bindings and observes mode, composition, selection, editor context and external store changes; only a qualifying edit may open the popup. `CompletionPopup.tsx` presents that state without taking focus. Geometry lives in `editor-dom.ts`: rich inputs use DOM ranges, while textareas use a temporary measurement mirror with the input's font and wrapping. The hook reconciles popup state after pending caret restoration, preventing React's intermediate rich-text selection from dismissing it. When links replace a textarea with a rich element, the completion adapter transfers its element reference through the input registration path before caret reconciliation. Acceptance sends the full emoji sequence through the standalone `EditorStore.replaceTextRange` and the pending-caret owner.

Large completion lists retain their painted range in a sticky viewport anchor. Native scroll delivery replaces the mounted options and their relative offset together. Single-line options use fixed offsets. When options wrap, the popup measures mounted rows, keeps the selected option available for keyboard reveal, and preserves the visible scroll anchor as estimates settle. Short lists remain in normal flow.

**Performance (PRODUCT.md §22.1).** Recognition reads the edited node's text. Only a matching shortcode requires collecting the live hyperlinks of a rich editor to check for overlap. Popup observation measures one active input. Neither step traverses the node tree. The owner retains one node-sized text value and the current suggestion list; dismissal releases them, and temporary textarea mirrors are immediately removed. The anchor adds one box and one offset adjustment per rendered option. Wrapped lists estimate offsets once for the current layout, update measured blocks through `SearchResultLayout`, and discard the layout on replacement or dismissal. Measuring touches mounted options only, even when an exceptional label wraps among thousands of results. Popup changes cause no disk writes, syncs or undo snapshots. Acceptance performs one ordinary range edit and save scheduling; the editing performance guards cover the shared path. Input binding callback identity remains stable across focus-only changes.

#### 8.8.3 Emoji Completion

Emoji completion shares the `CompletionController` owner, input adapter and popup; it has no second input lifecycle. `emoji-completion.ts` recognizes shortcode fragments independently of UI and reads the bundled, attributed `emoji-catalog.json`. `CompletionPopup.tsx` maps each emoji to its sequence as replacement and label and its `:shortcode:` as description. The emoji lookup checks the active node fragment against the fixed catalog and retains every ordered-subsequence match. The domain ranks contiguous match groups before fuzzy alignments; dynamic programming selects each fuzzy name's best alignment in query-length × shortcode-length time.

Performance assessment (PRODUCT.md §22.1): catalog storage is fixed, recognition does not traverse the document, and transient state is one active node-sized text value plus a catalog-bounded suggestion list and alignment workspace. §8.8.1 states the write and acceptance costs of the shared popup. Domain timing guards and the Electron emoji-completion scenario cover catalog browsing and fuzzy refinement.

---

### 13.1 Emoji History

`EmojiHistory` owns the application-wide bounded shortcode MRU, outside document snapshots and Undo. Domain helpers normalize known unique shortcodes and prepare a cached initial catalog order when history changes; the history does not affect the ranking of nonempty emoji queries. The completion adapter supplies this order to the completion controller and records explicit emoji acceptance. The store loads history before publishing ready state and drains serialized asynchronous preference writes during its persistence flush. Failed writes remain dirty for retry and report through the operation-error surface; they do not reject the flush (§13.8.3). Desktop uses trusted, validated IPC and atomic replacement of `data/emoji-history.json`. This preference is independent of notes replacement and archives, like command history. PRODUCT.md §20.12 specifies the performance costs and bounds; the history causes no document traversal and no per-keystroke history write.
