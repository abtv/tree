# List Rendering, Measurement and Reveal

### 8.2 Active-Line Highlight and Rich Input Synchronization

#### 8.2.1 Active-Line Highlight

`active-line-highlight.ts` projects the native caret or rendered synthetic selection marks into the selected row's full-width background tint. An image caret uses the image button's bounds plus its computed outline width and offset, or the loading placeholder's bounds without a frame. This projection never changes focus, native selection, application state or the document. `use-active-line-highlight.ts` owns one instance in App and updates it in every App layout pass, after the native caret commit pipeline. The owner reads only the current row, observes its input or image (the row while an image is absent), and retains one last geometry and one coalesced animation request. When Chromium stops matching focus selectors after window deactivation, CSS reuses the measured current line without applying a tint to other rows or moving focus.

Single-line text uses its input bounds without measuring the caret. Multiline rich text uses live range rectangles. At an unbroken soft wrap, the most recent native insertion can place the caret on the next line while its collapsed range reports the end of the previous line. The projection retains one insertion point and checks the next character's rectangle only at that point near the wrap edge. A focus change, a native caret navigation key, or a primary pointer press in the editor clears the insertion hint. A multiline textarea uses one disposable mirror of its current text. The mirror copies individual computed font properties because Chromium can return an empty `font` shorthand when ligatures are disabled; inheriting body metrics would change wrapping and the measured caret line.

`ReadOnlyOutline.tsx` refreshes the same projection after its own layout pass because a drawn caret can move without a native selection event or an App render. Its focused text element supplies the line height and selection direction. For a collapsed standard selection with no drawn mark, the projection uses `caretLineRect` at the supplied text offset.

Writes occur only when band geometry changes, with no persistence or document-scale traversal. Cleanup removes decoration, listeners, observer and pending work; CSS suppresses the tint for drag and whole-node Visual feedback.

#### 8.2.2 Rich Input Markup Synchronization

`NodeInput` synchronizes rich editor markup during ref attachment, before registration and row measurement. `editor-dom.ts` compares the live HTML with the desired projection and replaces it only when they differ. Native edits that already match preserve their text nodes, selection and scroll anchoring. Composition suspends synchronization until it ends; real projection changes use the selection restoration pipeline. The comparison scans only the mounted row's markup, retains no history or cache, and causes no persistence writes or syncs.

Links use a distinct font feature declaration to keep Chromium from reshaping a whole long row on each edit. Selection changes clear stale link highlights outside the selection. Only linked inputs that intersect a nonempty selection need a temporary DOM range to check link coverage.

---

### 8.4 List Layout, Windowing and Measurement

#### 8.4.1 Windowing and Row Mounting

The displayed list is rendered by `src/renderer/NodeList.tsx`, which composes memoized rows from `src/renderer/NodeRow.tsx`. Above the displayed-row threshold in PRODUCT.md §20.1, a fixed-height list mounts a viewport range plus overscan inside a sticky anchor (`.node-list-window-anchor`). The scroll listener synchronously commits the new range and its offset together. Focused and dragged rows stay mounted as pins positioned relative to that range; keyed rows retain their parent and input when entering the range. A `ResizeObserver` records row heights, unmeasured rows use an estimate, and width or desktop note size changes invalidate measurements. `note-size.ts` updates the desktop CSS variables and notifies mounted lists. The status component owns one dismissal timer. The desktop entry restores the note size and row height before mounting the list. Each effective shortcut change writes one preference through validated IPC (§16.3), with no explicit filesystem sync. Restoring the size or pressing a shortcut at its limit performs no preference write. When layout correction scrolls the viewport, the existing save scheduler can persist the changed scroll position. The shortcut does constant work on unrelated keys. A size change reflows mounted rows and replaces the uniform offset array for a windowed projection, keeping its indexed prefix and no history of sizes.

Tree resolves structural layout changes before committing the corresponding row window and tracks the viewport even below the windowing threshold. Crossing that threshold therefore preserves rows inside the resulting window instead of removing and recreating them through an intermediate range computed from stale offsets. Row observation remains attached across ordinary renders; confirming an estimated height records the measurement without invalidating unchanged offsets. These measures bound transient DOM/layout allocation during repeated structural edits, cause no writes or syncs, and retain the row-height cache, its current published measurement snapshot, and one viewport record. DOM measurements publish after commit; render reads that snapshot rather than mutable observer state. Each Tree row contains its layout work without size or paint containment, so gutter markers, focus feedback and wrapped content keep their bounds and overflow.

Row memoization depends on stable row props. The callbacks that every row receives, including entering a node and the input bindings from `src/renderer/use-node-input-bindings.ts`, read the selected node and the Vim mode when called and do not depend on them. The image caret reaches a row as that row's own boolean from `NodeList`, which the row passes to `renderInput`, so `renderInput` does not depend on it. A move between rows therefore renders only the rows that lose and gain focus, with or without an attached image. A mode change renders no row, or only the selected row when its image caret appears or disappears. A caret move between a row's text and its image renders only that row. `src/renderer/App.row-renders.test.tsx` guards these counts.

Rich fields stay natively editable in every Vim mode, so a mode change touches neither `contenteditable` nor `tabindex` on any input. `NodeInput` makes a rich field non-editable only while a save failure locks editing. Making rich fields non-editable outside Insert and Replace, to spare the browser editing work during navigation, is rejected. It changes every mounted rich field on each switch between Normal and Insert or Replace, and the measured implementation rendered every mounted row to do so. Measured on 2026-12-15 on an Apple M4 with dated rows, which used the rich field at the time, and keys sent after a pause, it shortened no row move in Chrome, Electron or Safari 27.2: with it the keydown handler of a row move differed by at most 0.3 ms in Chrome and Electron and took 0.5 to 1.7 ms longer in Safari. Each mode switch took 2 to 5 ms longer at 40 mounted rows and 5 to 9 ms longer at 99. The measurement covered `j`, `k`, `i` and `Escape`, not pointer actions, Visual mode or scrolling.

`EditorStore` exposes a `structuralVersion` on ready snapshots that advances when the displayed node identities or order can change — structural document replacement, navigation between levels, undo, and redo — but not for text edits or selection changes. The renderer uses it to keep layout recomputation out of the typing path.

Tree height-observer updates commit synchronously so image growth expands the scroll range before later reveal observers run. Layout notification precedes viewport sampling, allowing the same commit to anchor to a reveal's resulting scroll position. Unmounted Vim destinations are measured inside the outline-content column, with the same available width as mounted rows.

Windowed lists expose their last committed viewport origin as `data-window-start`. Navigation reveal projects row and caret rectangles back to document coordinates when native scrolling has advanced beyond that origin. This prevents repeated focus or image-growth corrections from treating deliberately retained paint as an unscrolled destination. The projection reads one ancestor rectangle and uses no subscriptions, retained rows or writes.

#### 8.4.2 Offset Cache and Layout Snapshot

`node-list-layout.ts` caches uniform estimated offsets with weak keys for immutable row arrays. Nonuniform measured heights request row-key indices; unmeasured layouts and heights matching the estimate need no identity lookup. The index grows through the row array only until all requested keys are found or the array ends. Later layouts and reopened views reuse that indexed prefix, so each row identity is read at most once per projection. First measurement of a distant row can still index the intervening rows.

Each layout applies current measured heights to a fresh numeric offset array; measured geometry is never cached across mounts, document edits, width changes or line-number changes. Cached storage scales with live projections and their indexed prefixes and is collectible with the row arrays. Numeric offsets are linear in row count, while repeated measured-key lookup avoids document-scale string-map work. The layout cache causes no disk writes or syncs and has no persisted fields.

The numeric offset array is a full immutable layout snapshot. Profiles of wrapped text and image loading at large document sizes showed a small absolute cost for rebuilding it compared with total renderer work. Incremental mutable offsets would add invalidation and snapshot-lifetime rules without a demonstrated interaction benefit; reconsider them only with new measurements identifying this work as a bottleneck.

#### 8.4.3 Measurement Batching

Tree row refs register pending measurements; `NodeList` reads their geometry together in its layout effect after sibling editor refs have projected their content. This avoids alternating rich-content DOM writes and forced layout when one commit mounts many rows, as a change of location or opening Archive does. The pending set is bounded by attached rows and cleared each commit. ResizeObserver owns later geometry changes. Batched measurement changes no document state or caret authority and causes no writes or syncs of its own; measurement CPU is proportional to attached rows.

#### 8.4.4 Scroll Correction after Measurement

For measurements within the same row projection, `measuredScrollDelta` finds the first visible row in the old offsets and compares its new offset. `NodeList` publishes that correction with the projected viewport, then applies the native scroll correction after React commits and before reveal or restoration. Pending correction lives in React state; a commit-only identity guard prevents replay. It rejects a correction across structural versions or a change of row count.

Each correction captures the live native scroll position immediately before its synchronous layout transition. The list flushes external measurement publication. `scrollViewportAfterMeasurement` subtracts any native clamp caused by a smaller scroll extent before applying the remaining correction. It uses the captured position and new maximum, rather than treating intervening user movement as a layout delta. `NodeList` consumes the previous correction before sampling another batch of mounted rows, so consecutive commits capture the corrected position.

Performance assessment (PRODUCT.md §22.1): the correction costs a binary search per layout change and constant transient state. It mounts no extra rows, does not traverse the document and has no save channel: coalesced viewport persistence owns scroll-position saves.

#### 8.4.5 Row Grid and Number Column

The list uses a two-column grid: a hidden number-font sizer and the outline content. The sizer uses the digit count of the full displayed list. When compact desktop Vim hides numbers, CSS removes the sizer from layout and sets `--number-column` to zero so the active line still reaches the leading edge. All other layouts reserve the column in both states. Number glyphs and the selected-row background use that same font cell width; on desktop the column also has a minimum width (`--number-column-min`). CSS caps editable text at `120ch` of the editor font without capping row feedback. The grid uses no DOM polling or font-measurement loop. The digit count is constant retained state and causes no document copies, disk writes or syncs.

`NodeListFrame` exposes the resolved indent as `--row-indent`. The desktop stylesheet sets it through `--compact-row-indent`, which follows the note size at every width and narrows in small windows. `useNodeListDrag` reads the computed step once on drag activation so pointer movement uses the same distance as the visible levels without measuring on every move.

---

### 8.5 Line Numbers

`use-line-numbers.ts` owns the line-number preference and its literal Control shortcut. The command panel uses the same setter. The renderer entry reads it before mounting the editor from the boolean preference store (§16.3) through validated IPC. Numbering uses visible-row indices independently of the mounted window. Only rendered rows receive number elements.

Each toggle writes one boolean preference, with no document write or sync. On a toggle, `useScrollRestoration` waits for fresh user input before counting scroll events again. This excludes automatic scrolling when the compact number column changes wrapping and leaves pending saves intact. Numbering is constant work per mounted row. No per-edit history or unbounded cache is retained. Large-list rendering coverage guards mounting bounds and numbering across window boundaries.

---

### 13.6 Selection Reveal

Archive uses the same line reveal and layout correction for Normal text motions. The destination belongs to the read-only scroller. The notes list stays mounted and keeps its scroll position.

Keeping the selection in view (PRODUCT.md §20.8) uses the geometry in `revealInViewport` in `src/renderer/scroll-viewport.ts` and the navigation lifecycle in `src/renderer/viewport-reveal.ts`. The focus effect in `use-node-input-bindings.ts` focuses the input with `preventScroll`, captures the reveal policy for that focus token and reveals the whole `.node-row`. Pointer input requests visibility rather than keyboard context; the policy stays fixed for deferred geometry corrections. `vim-viewport-motion.ts` marks H/M/L destinations before selection so their focus and caret projection never triggers scrolling, including fallback to clipped rows. Its `contextViewport` derives the area those commands choose from and drops context at document edges. The context unit comes from the root CSS custom property used by the row minimum; its measured value is reused until a viewport resize. Oversized-row start priority and document-edge snapping use that same context independently of row height.

The reveal lifecycle observes only its destination, the scrolling content and the fixed viewport. `NodeList.tsx` notifies layout subscribers after measurement/spacer changes commit, since a row can move without changing its own height. Corrections verify the current focus token and connected element and never rewrite focus or caret state. Wheel, touch and page-scroll input cancel the intent. Every correction also checks the current scroll offset before moving content, including layout and resize callbacks that precede native scroll delivery. An offset change outside the content-extent delta relinquishes the intent to explicit scrolling; native anchoring within that delta remains geometry settlement, with one pixel of rounding tolerance. New navigation captures its own initial offset and extent. An initial saved position leaves asynchronous alignment with `useScrollRestoration`, which keeps its startup ownership. Cleanup disconnects observers and removes subscriptions.

Undo and redo publish a change-site reveal on the same focus token that assigns the caret. A row that fits keeps the ordinary reveal behavior. An oversized row reveals the affected text line or the terminal image. Corrections also check the document snapshot and caret-projection revision so a new edit or caret move takes over.

Performance assessment (PRODUCT.md §22.1): the reveal lifecycle performs no document mutation or direct disk operations; corrected scroll positions use the coalesced viewport-save scheduling, so a late correction can schedule another save if the earlier position was already saved. Row geometry work is constant per focus, observer batch or layout notification, with three observed targets and one current intent regardless of document size. An oversized change site can measure the focused text once per correction. Its temporary measurement scales with that node's text, not the number of nodes or edits. Large-list navigation scenarios guard latency and mounted-row bounds. The tall-note browser regression checks the change-site path.
