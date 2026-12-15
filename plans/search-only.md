# Search Only

Status: Awaiting owner acceptance

## Objective

Simplify the product to one search. Remove local search (the Find panel, the Vim `/query` line, match highlights, `n`/`N`, Find Next and Find Previous, search-opened folds). `Cmd+F` in either editing mode and `/` in Vim Normal mode open Search (`docs/PRODUCT.md` §20.14).

Sources of truth: `docs/product/search.md` (§20.2.26, §20.2.31, §20.14), `docs/product/workspace-tabs.md` (§27.6), `docs/architecture/search.md` (§4.2, §13.3, §21.2), `docs/VIM_CONFORMANCE.md`.

## Authorization

The Product Owner requested the outcome on 2026-12-15 and answered the scope questions the same day. Approval covers the whole initiative. Selected coding tool: Claude Code.

Owner decisions (2026-12-15):

- Remove local search everywhere, including Archive.
- Search follows the active tab. In the Archive tab it searches the deleted branches and opens a result inside Archive. In a notes tab it searches live notes only.
- Opening a result places the caret on the first match in the node's own text.
- Only `Cmd+F` and Vim Normal `/` open Search. `Cmd+;`, `Shift+Cmd+F` and `Option+Cmd+F` stop opening it.

No decision is reserved. Out of scope: one combined list of live and deleted results, search inside one branch only, and any replacement for `n`/`N`.

Delegated details settled under the minor-gap rule, each to be reported at delivery:

- Search in Archive lists the same destinations and the marked and starred deleted nodes for an empty query. Principle: §20.14 specifies the same Search in Tree and in Archive.
- A target that is already selected also moves its caret to the first match. Principle: the owner's answer applies whenever the query matches the node's own text.
- TD-006 in `docs/OPEN_QUESTIONS.md` asks about search-opened folds. S3 removes those folds, so the entry is removed as moot and reported.
- Vim `/` opens Search in Normal mode from a node editor, an Archive row or a focused control that takes no text, as `:` opens the command panel. In Visual mode, after a pending `f`, `F`, `t`, `T` or `r`, in another text field and inside a dialog it keeps its own meaning. A count or operator typed before `/` is dropped. Principle: the owner named Vim Normal `/`; a pending character argument consumes the next key in Vim.
- The former shortcuts (`Cmd+G`, `Cmd+Shift+G`, `Cmd+;`, `Shift+Cmd+F`, `Option+Cmd+F`) and Vim `n`, `N`, `?` have no command. `n`, `N` and `?` are unbound Vim keys: like any of them, they end a pending count or operator and change nothing else. Principle: §20.2.27, unsupported keys do not edit.
- Search commits pending Replace text as it opens, so the text on screen can be found, and Replace continues after a cancel. The commit is its own undo step. Principle: the rule the removed Find had for `Cmd+F` and `/`.
- Search drops a status-bar message as it opens. Principle: §20.2.28, a message lasts until the next key press.
- The Edit menu shows one `Search…` item in both editing modes. The browser menu keeps `Search All Nodes…`. Principle: the existing labels of the remaining command.

## Budget

- Execution: 3 working tasks (S1–S3). Final owner acceptance applies.
- Recovery: 4 fix cycles. Used: 2, both in S3: the status message that made Search miss the first Escape after `/`, and Replace text that Search did not commit.
- Closure allowance: 1 administrative task after acceptance.

## Tasks

| ID | Outcome | Depends on | Tier | Status |
| --- | --- | --- | --- | --- |
| S1 | Search follows the active tab: in Archive it searches deleted branches and opens results there | — | Moderate | Done |
| S2 | Opening a result places the caret on the first match in the node's own text | — | Moderate | Done |
| S3 | Local search removed; `Cmd+F` and Vim Normal `/` open Search; other Search shortcuts removed | S1, S2 | High | Done |

### S1

Files: `src/renderer/App.tsx`, `src/renderer/GlobalSearchPopup.tsx`, `src/renderer/ReadOnlyOutline.tsx`, their tests, `e2e/electron/trash.spec.ts` or `e2e/electron/global-search.spec.ts`, `docs/product/search.md` (§20.14, §20.14.7), `docs/product/workspace-tabs.md` (§27.6), `docs/architecture/search.md` (§13.3.3).

Acceptance: with the Archive tab active, Search lists matching deleted nodes and no live notes; Enter selects the result in Archive (a branch is entered, a leaf is selected under its parent); Escape restores the Archive row; from a notes tab Search never lists deleted nodes; `Top level` leaves Archive.

### S2

Files: `src/application/node-result.ts`, `src/application/node-search.ts`, `src/application/editor-store.ts`, `src/renderer/GlobalSearchPopup.tsx`, `src/renderer/global-search-session.ts`, their tests, `docs/product/search.md` (§20.14.7), `docs/architecture/search.md` (§13.3.2).

Acceptance: opening a result whose own text matches places the caret at the earliest match of any query term, in notes and in Archive, in a new tab, a reused tab and an already selected node; a result matched only through an ancestor or image text, a browser path heading and an initial-list entry keep the current caret rules; a long node reveals the caret line.

Navigation and caret inventory. The only state changed is the caret offset of the opened node (`FocusIntent.cursor`) and its reveal hints. Every path goes through `EditorStore.openSearchResult`, including a navigation deferred by `deferWorkspaceNavigation`, which carries the match through. A match is always inside the text, so the Vim Normal block caret stands on a character.

| Path | Query matches the node's own text | Otherwise |
| --- | --- | --- |
| No workspace tabs (browser, Archive store) | Caret at the first match, caret line revealed | Caret at the start |
| Active tab shows the destination, another node selected | Caret at the first match, caret line revealed | Caret at the start |
| Active tab, target already selected | Caret moves to the first match, caret line revealed | Caret stays |
| Another tab shows the destination, another node selected there | Caret at the first match, caret line revealed | Caret at the start |
| Another tab, target already selected there | Caret moves to the first match, caret line revealed | The tab keeps its caret and scroll position |
| New or replaced tab | Caret at the first match, caret line revealed | Caret at the start |
| Browser path heading, initial-list entry, destination | Not applicable: no match is handed over | Unchanged |

A match offset inside a visible character snaps to that character's start (`characterStart`).

### S3

Files: delete `src/renderer/use-local-search.ts`, `LocalSearchPanel.tsx`, `SearchPrompt.tsx`, `SearchCount.tsx`, `SearchPendingLabel.tsx` if unused, `search-focus-controller.ts`, `search-decorations.ts` if unused by Search results, `src/application/editor-search.ts`, `search-session.ts`, `search-executor.ts`, `src/domain/search-scope.ts`, and their tests, `e2e/electron/local-search.spec.ts`, `e2e/electron/vim-search.spec.ts`, `perf/electron/search.spec.ts`, `perf/electron/search-repeat.spec.ts`. Change `src/application/editor-store.ts`, `command-registry.ts`, `src/shared/ipc.ts`, `src/electron/preload/index.ts`, `src/electron/main/application-menu.ts`, `src/electron/main/index.ts`, `src/renderer/App.tsx`, `ReadOnlyOutline.tsx`, `read-only-outline-navigation.ts`, `NodeInput.tsx`, `NodeList.tsx`, `NodeRow.tsx`, `use-node-input-bindings.ts`, `vim-keyboard-handler.ts`, `editor-input-handlers.ts`, `node-input-*-handlers.ts`, `rich-text-projection.ts`, `editor-dom.ts`, `viewport-reveal.ts`, `use-command-panel.ts`, `StandardTools.tsx`, `styles.css`, `src/web/`, the smoke scenario, README media scripts, and every document that describes local search.

Acceptance: no Find panel, `/query` line, highlight or count remains; `Cmd+F` opens Search in standard editing and every Vim mode, in notes and Archive, on desktop and in the browser; Vim Normal `/` opens Search; `n`, `N`, `Cmd+G`, `Cmd+Shift+G`, `Cmd+;`, `Shift+Cmd+F` and `Option+Cmd+F` do nothing; the Edit menu and command panel offer one Search command showing `Cmd+F`; saved expansion is unaffected by Search.

Navigation and caret inventory. S3 removes every search-driven caret move inside the view (Find confirmation, `n`/`N`, `Cmd+G`, the Find-panel restoration at the last match) and the folds they opened. No search state remains in `EditorStore`, so saves, fold commands and tab changes consult none. The remaining caret paths are those of S2.

| Path | Before S3 | After S3 |
| --- | --- | --- |
| `Cmd+F`, notes, standard editing or any Vim mode | Find panel or `/query` line | Search opens; Escape restores the mode, selection and its direction |
| `Cmd+F` or `/`, Archive row | Archive Find | Search opens over deleted branches; a pending command is dropped; Escape restores the row |
| `/`, Vim Normal, node editor | `/query` line | Search opens empty; a typed count is dropped |
| `/` in Visual mode, after pending `f`/`F`/`t`/`T`/`r`, in another field | Vim or text meaning | Unchanged |
| Search opened in Replace or Insert | Find committed pending Replace text and kept the session; Search committed nothing | Search commits pending Replace text (`search-open`) and keeps the session; the commit and the continued Replace are two undo steps |
| Search opened on the image caret | Find kept the image caret through a cancel | Search keeps it through a cancel; a result in the same node moves the caret to the first match |
| `n`, `N`, `?` | Repeat or start a search | No command; caret and mode stay; a pending count or operator ends, as for any unbound Vim key |
| `Cmd+G`, `Cmd+Shift+G`, `Cmd+;`, `Shift+Cmd+F`, `Option+Cmd+F` | Repeat a search or open Search | No command; caret and mode stay |
| Node-text click, tab change, Escape | Closed Find and its folds | No search to close; ordinary behavior |
| Opened Search result | Caret on the first match (S2) | Unchanged; the line reveal no longer reserves room for a Find panel |

Removed tests are traced in the review to retained assertions: Search opening and cancellation in `GlobalSearchPopup.test.tsx`, `App.test.tsx`, `App.workspace-tabs.test.tsx` and `key-precedence.browser.test.tsx`; the image caret, dropped counts and operators, Replace text and the former keys in `search-openers.browser.test.tsx`; the status message in `global-search-results.browser.test.tsx`; native paths in `e2e/electron/trash.spec.ts`, `workspace-tabs.spec.ts`, `selection-interruptions.spec.ts`, `vim-composition.spec.ts` and `e2e/web/search.spec.mts`.

Review: independent reviewer and product verifier (shared interaction state, IPC, bulk test removal).

## Next task

Owner acceptance. All three tasks are implemented and validated. Not verified by automation: a real-keyboard `Cmd+F` through the macOS menu, Chrome's own Find bar staying closed on `Cmd+F` in the browser version, a native input method, the system E2E selection, the Safari smoke and `npm run screenshots:readme` (it could not launch Electron in the agent sandbox).

## Owner Involvement

Working tasks: 3. Expected rounds: 1 final acceptance round, which includes the real-keyboard check of `Cmd+F` and `/` in `npm run dev` (`docs/DEVELOPMENT.md` §9, input changes).

| Task | Check | Owner action |
| --- | --- | --- |
| S3 | Real keyboard | Press `Cmd+F` in standard editing and in Vim Insert, Normal and Visual; press `/` in Vim Normal; repeat in Archive |
| All | Final acceptance | Accept or reject the delivered result |

Unresolved capabilities: the system E2E selection needs a free desktop. The browser E2E container suite runs in this environment (verified 2026-12-15).

## Findings

- The Archive tab uses a second `EditorStore` created by `createOutlineStore`, so `searchAll`, `initialSearchResults` and `openSearchResult` already work on deleted branches.
