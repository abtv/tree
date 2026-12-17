# Command Panel

### 7.2 Command Registry and Focus Borrowing

#### 7.2.1 Command Registry and Menu Commands

`command-registry.ts` defines the base `commandRegistry`. Entries specify names, aliases, descriptions, required capabilities, state queries, actions and optional shortcuts. Each shortcut gives a key and optional modifiers for Shift, Control instead of the primary modifier, or Control together with it. The renderer formats the label. For base commands with a menu shortcut, `application-menu.ts` converts the registry entry with `electronAccelerator`.

The renderer matches keys in `workspace-keys.ts`, `GlobalSearchPopup.tsx`, `use-line-numbers.ts` and `editor-input-handlers.ts` to handle keyboard layouts and alternative keys. `src/renderer/App.command-shortcuts.test.tsx` exercises each base shortcut in `App` and checks for missing cases. `src/electron/main/application-menu.test.ts` checks the displayed accelerators and requires a menu item for every base shortcut except line numbers.

Actions use the same services as application menus and toggles, including the quit handshake. Appearance IPC reuses the menu's appearance service, updates native theme and menu checks, and notifies the renderer. Matching, ordering, history normalization and history updates are pure functions independent of React, DOM and Electron.

`standardPanelCommands` adds the standard desktop actions. The panel and native menu share availability and renderer dispatch. Their shortcut labels are defined separately in `standardCommands` and `application-menu.ts`. For example, both define `Cmd+Z` for Undo. `standard-actions.ts` resolves the target and routes text edits through the editor handlers and branches through existing store and Vim register operations. `StandardTools.tsx` owns only presentation, transient overlays, focus and menu synchronization.

`menu-commands.ts` defines data-menu command metadata and an observable source of supported actions and their enabled state. The desktop data coordinator publishes its menu availability. The native menu and the panel call the same stable handlers and recheck current availability. Labels do not determine command identity.

The command-panel owner (§8.6.1) derives one available registry for matching and counts from the store's image-to-text availability. Workspace commands (`workspace: true`: Archive, the sidebar and pane focus) stay listed and are enabled while the workspace is ready. The panel merges the menu entries with the available registry and rechecks current availability before execution. The owner also gives each entry a stable `label` from `actionLabel`; `matchCommands` matches it as a case-insensitive substring and, for an empty query, lists the node actions (`isNodeAction`) first among the remaining matches. Filtering does not modify saved history.

Two development-only desktop menu actions lack matching panel commands despite PRODUCT.md §20.2.28. `application-menu.ts` defines **Claude Answers (Experimental)** and **Claude Tool Access** (PRODUCT.md §28). Neither `command-registry.ts` nor `menu-commands.ts` supplies an entry for them.

Performance assessment (PRODUCT.md §22.1): alphabetical order is prepared when the available entries change. Each input change scans the registry entries and the bounded history (§13.4): command filtering is linear in registry entries plus the bounded history and independent of document size. Each panel owner holds one memoized, registry-sized array, plus its labeled copy. Filtering does no document work, disk writes or syncs, and its retained state does not grow.

#### 7.2.2 Focus Capture and Restoration

`captureFocusRestoration` in `editor-dom.ts` owns the shared capture/restore mechanics for the command panel, About and global Search. Editor selections use logical offsets, so text decoration can replace DOM nodes during borrowed focus. Native scopes support textarea, input and document selection for each caller. A disconnected origin is inert. Each caller decides when to restore, including explicit new focus destinations. Each focus owner holds one bounded capture. The mechanism does no document traversal or writes, and it does not replace the editor's caret authority.

`window-focus-return.ts` keeps focus across window deactivation in the desktop renderer. Chromium on macOS normally restores the focused element when the window becomes key again, but after some deactivations, such as hiding the application or `BrowserWindow.blur()`, it applies initial focus instead: the first sequentially focusable element, such as the location's `Top level` button. That substitution happens before the window `focus` event. The window `blur` listener captures the focused element through `captureFocusRestoration` with the editor scope, which restores node-input selections and leaves the document selection alone, because setting it inside a contenteditable could move focus away from a departure control. The `focus` listener restores the element only when the element now focused is an initial-focus target: the first focusable element in tree order within the document, or within any open modal dialog, since tree order cannot tell which dialog is topmost. Restoring inside the event keeps the substituted control from receiving `focus` and `focusin` events. Two cases keep Chromium's result: a focus change that Chromium kept, such as one the application made while another window was active, stays; and a removed departure element leaves the initial focus in place. After the application was hidden, Chromium has already replaced any focus that the application moved while hidden, so the departure element returns instead. A surface that deactivation itself removes must hand focus on before the window `blur` event, so the capture records the editor. Each departure holds one capture, released on return. The traversal runs only when focus changed during the departure and stops at the first focusable element; the listener does no persistence work.

`blank-press-focus.ts` decides whether a pointer press keeps editor focus. Its controller, created once by `App`, runs on the main element's `mousedown` and prevents the default action when a node editor has focus and a primary or secondary press lands outside editors, controls, dialogs, status or error messages and a classic scrollbar, as the status-bar controls already prevent it. Node rows count as blank around their editor and controls, because their drag and image-only activation use pointer and click events. Overlay scrollbars keep dragging with a prevented press. Focus, caret, selection and the Vim session then stay untouched instead of moving to the page body. Chromium on macOS still moves the selection to the pointer in the default action of the `contextmenu` that a secondary press or Control-click dispatches, so the controller captures the editor selection with `captureFocusRestoration` on the press and returns it on that press's `mouseup`, or before the next key or press when a native menu swallows the release, provided that editor still has focus; it leaves the native menu alone. Owners that relied on the lost blur use the same check on `pointerdown`: an open completion popup closes on such a press outside itself. A node drag that starts from another row's blank area blurs the focused editor when the hold becomes a drag, which finishes its buffered session as the press used to, and focuses it again, so a cancelled drag leaves it usable. Each check is one ancestor match, one computed-style read and one bounds read; a press runs it at most twice. The controller keeps one pending capture.

The command-panel owner saves and restores native selection while borrowing focus; the input bindings forward the blur destination so that this temporary handoff preserves editing sessions. Other surfaces that borrow focus, such as the About dialog, global Search and the marks pane, declare `data-editor-focus-borrow`, which shares the input owner's temporary-blur exemption (`node-input-pointer-handlers.ts`) with the command panel.

#### 7.2.3 Menu Item Symbols

The main process caches the two native menu symbols of the notes items once and reuses them across menu rebuilds.

---

### 8.6 Command Panel and Popup Navigation

#### 8.6.1 Command Panel Session

`use-command-panel.ts` owns one transient command-panel session. It captures the application shortcut and Normal-mode `:` before editor dispatch, clears pending Vim assembly through its owner, and restores the previous DOM focus and selection on dismissal (§7.2.2). `CommandPanel.tsx` presents the registry matches separately from inline completion. Its selection uses the shared `moveSuggestionIndex` wrapping rule from `completion-controller.ts`. The view overlays the document above the status bar, keeping document geometry unchanged. `App.tsx` wraps the input and a flat list of commands in the action palette. Platform commands cross the trusted preload API; the renderer never accesses preference files.

The pre-open callback dismisses current transient feedback through its owners before the panel captures focus. Desktop archive operations distinguish auto-expiring success from acknowledged results. Each owner cancels its success timer without changing the archive operation or invoking a platform request. The dismissal keeps no message state of its own and does no persistence work.

The panel retains one focus/selection restoration closure and one current match list; dismissal releases the rendered list.

`application-commands.ts` holds the renderer body of each application command that needs preparation outside the panel: quitting and toggling the selected fold. The panel and the node editor shortcuts call these functions (PRODUCT §20.7). A rejected quit request is reported through the operation-error surface. The module keeps no state.

#### 8.6.2 Popup Navigation

`use-popup-navigation.ts` installs scoped DOM keyboard handling from `App` while its Vim preference is enabled. Explicit `data-popup-navigation` markers identify horizontal action rows in shared React components. The handler skips text input, composition and modified keys; it moves focus only among visible enabled buttons and delegates activity dismissal through the marked action. A captured popover toggle focuses the first available menu action on opening. Each dialog's own controls handle its cancellation and activation. The handler keeps no selection state and performs no document traversal, persistence writes or syncs; DOM work is bounded by the popup's controls.

---

### 13.4 Command History

On desktop, `command-history.ts` stores the bounded command history in `data/command-history.json` under the application user-data directory, apart from the document. Missing/unreadable files produce empty history. Loading and saving discard unknown command names and duplicates. In `use-command-panel.ts`, successful commands update history in completion order after the initial read. The editor store queues preference writes in that order and drains them during a persistence flush. Commands and history display stay available while earlier writes finish. Each panel opening accepts one command. Desktop uses trusted, runtime-validated IPC. Write failures propagate through the renderer's operation-error surface and allow the next write to proceed.

Performance assessment (PRODUCT.md §22.1): each history update scans at most the bounded history and retains one snapshot per outstanding preference write until that write settles. History writes one small preference value per successful non-quit run, in addition to the command's own preference write. It causes no document writes, syncs, saves or undo snapshots. Focused unit/property, preference-boundary and Electron guards cover history validity and the absence of per-key preference/document writes. §7.2.1 states the filtering cost and §8.6.1 the panel's retained state.
