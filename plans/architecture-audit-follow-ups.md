# Architecture Audit Follow-ups

Status: Awaiting owner acceptance. The owner approved the whole batch on 2026-12-08 (see Authorization and Budget). All 18 tasks are done and committed; the owner round in Owner Involvement remains.

This is a review follow-up batch. It comes from an architecture audit delivered in conversation on 2026-12-08 at `edfa680b`, using the `improve-architecture` skill. The audit covered history since 2026-11-01. It executed nothing: every claim comes from reading code and Git history. The report is not in Git, so this plan carries the facts later sessions need. The task list below is the complete list supplied on 2026-12-08, so the plan has no unverified remainder.

Evidence labels:

- VERIFIED: the code was re-read at `edfa680b`.
- REPORTED: the claim came from an audit subagent and was not re-read.
- INFERRED: derived by reading and never executed.

Sources: `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, and `docs/DEVELOPMENT.md` §§8–9 and §11. Line numbers are omitted on purpose; find each location by its symbol name.

## Authorization and Budget

- 2026-12-08: the Product Owner authorized recording this plan.
- On 2026-12-08 the owner accepted the decisions D-F4, D-F5, D-F6 and D-F8 below.
- Approval, 2026-12-08, given after the plan was committed (owner statement in Claude Code):
  - The owner approved the whole batch: all 18 tasks, in the plan's order, with the budgets below.
  - The approval includes F6b, authorized in advance; it needs no further answer after F6a. Exception: if F6a finds a material requirement gap about what may be deleted, F6b stays blocked and the question is recorded in this plan.
  - The owner was shown the F1a gap classification (selection and scrolling in a keyword view mark no pending change, classified minor) and did not object.
  - The real-keyboard checks for F2a, F2b, F2c and F7 are post-commit checks in one owner round together with final acceptance. Those tasks are committed after their automated validation and reviews.
  - When a task is blocked by something only the owner can decide or do, the blocker and the exact question are recorded in this plan, and the tasks that do not depend on it continue.
- Owner round, 2026-12-08 (owner statement in Claude Code, translated from Russian): "The checks passed. Q1: the selection, do it. Q2: keep the rule. I accept; no tasks remain." The real-keyboard checks passed, the batch is accepted, and no tasks remain. Q1 is answered with the shown selection and its change is authorized; Q2 keeps the rule.
- Coding tool: Claude Code.
- Budgets:
  - Execution budget: 18 tasks, which are the tasks below. Adding a task needs owner approval.
  - Recovery budget: 18 fix cycles across the batch. Escalate after two unsuccessful cycles on the same blocker (procedure §12).
  - Closure allowance: 1 task and 3 fix cycles for repairs after a rejected acceptance.
- Working-task count: 18. Every task counts as substantive, including the F6a investigation and DOC. Final owner acceptance (`AGENTS.md` §8) applies. Closing the batch also needs the owner's confirmation that no tasks remain.
- Priorities:
  - Do cheap, evidence-producing tasks first.
  - A task changes no behavior unless it says so.
  - Add no new layer.
- Delegated decision areas: none. Module names, symbol names and test placement are ordinary engineering choices.

## Findings and Decisions

**F1. The displayed place has no single owner.** The displayed place is Tree, Agenda, a keyword view, or a workspace tab place. (VERIFIED)

- `src/application/editor-store.ts` derives the Tree location that a save or a tab records. It does this inline, with different validity checks, in these places:
  - the runtime publish callback in the `EditorRuntimeState` constructor arguments;
  - the save capture `currentState`, in the `EditorStore` constructor;
  - `closeKeywordView`, `openingAgendaState`, `showRootTab` (its local `isRoot`), `captureWorkspacePlace`, `notebookOrigin`, `searchResultState`, `navigateToRoot` and `savedActiveView`.
- The rule "Agenda navigation marks no pending change" is copied as an `agendaNotebook === undefined` guard in `noteViewportChange`, `hideSearch`, `revealSearchDestination`, `selectNode`, `enter`, `openSearchResult` and `leave`.
- The renderer repeats these checks: 76 lines reference `agendaNotebook|keywordView` in 12 production modules under `src/renderer`, 47 of them in `App.tsx`.
- The predicate "the Tree root list is displayed" exists in three copies:
  - `App.tsx` `dispatchLeaderCommand`, in the `go-to-root` branch;
  - the `visitDestination` prop that `App.tsx` passes to `GlobalSearchPopup`;
  - `EditorStore.showRootTab` `isRoot`. Only this copy also treats a parent that no longer exists as the root.
- History, reported by the audit:
  - `editor-store.ts` had 98 commits since 2026-11-01, 44 of them fixes.
  - `npm run fix:history` listed 32 fixes in 14 days, under "Possible shared design cause". About 15 are on this theme, for example `a7f5edb1`, `64bf2c31`, `be09586a`, `fe5b8b6f`, `76615a9e`, `bb516077`, `3abd31e4` and `8b7b1f59`.
- INFERRED defect: selecting a row or scrolling in a keyword view marks a pending change, although the save writes the same data.
  - Cause: `selectNode` and `noteViewportChange` exclude only Agenda.
  - The save capture records the keyword-view origin, and a saved tab place records only the origin and the keyword. PRODUCT §20.16.4 says the save records the Tree origin and the row position from when Tree was last visible. The test "keeps the last Tree row measurement when opening keywords from %s" in `editor-store-keywords.test.ts` pins that.
  - Neither `editor-save-scheduler.ts` nor `persistence-coordinator.ts` skips unchanged content.
  - Existing guards: Agenda scrolling in `editor-store-agenda-notebook.test.ts`; keyword-view folds in `editor-store-keywords.test.ts` ("View folds are not a persisted change").
- Decision (audit): add one pure application module that answers four questions:
  - Which Tree location does a save record?
  - What is the saved place?
  - Does this action mark a pending change?
  - Are Tree rows displayed?
- Keep the snapshot shape with optional fields. ADR 0020 and ADR 0035 stay unchanged.
- A discriminated `view` union is out of scope. It needs a separate owner decision.

**F2. An application command has no single definition in the renderer.**

- (a) Four read-only Vim adapters map application-command keys again:
  - the inline `onKeyDown` of the date heading in `src/renderer/AgendaNotebookView.tsx`, with its `dateVisual` ref (VERIFIED);
  - `keyword-heading-keys.ts`;
  - `agenda-row-text-keys.ts`;
  - `vim-help-navigation.ts`.

  The last three have no unit test file (VERIFIED).

- (b) `App.tsx` assembles "prepare before a place change" by hand in about a dozen places. It combines `restoreNotesBeforeViewChange`, `beforeViewChange`, `store.search.interruptNavigation` and the Find cleanup in `prepareWorkspaceTabChange`. These places include `showView`, `switchAgendaView`, `dispatchLeaderCommand` and the `GlobalSearchPopup` props. `prepareVimCommand` (`vim-session-finish.ts`) has 21 call sites in 5 modules.
- (c) Some commands have several bodies (VERIFIED):
  - Toggle keyword: the command panel (`use-command-panel.ts` `run`, `toggleKeyword` service) reads the DOM selection and does not call `prepareVimCommand`. Leader (`toggleKeywordAtCaret` in `keyword-heading-keys.ts`, called from `App.tsx` `dispatchLeaderCommand`) uses the Visual range, with `prepareVimCommand(..., 'text-edit')`.
  - Quit is called three ways: `App.tsx` `dispatchLeaderCommand` uses `void` with no catch; `editor-input-handlers.ts` uses `.catch(store.reportError)`; `use-command-panel.ts` awaits it.
- Fix commits:
  - adapters: `3d830afe`, `c4c14b4f`, `98f85eed`, `18cdb053`, `f0a598a2`, `b88fdaf8`, `36f6309d`, `d5544756`;
  - place change: `8b7b1f59`, `64bf2c31`, `ecd45728`, `cfcd9ac7`, `73c070f4`, `c6c6b333`;
  - entry points: `7c08f572`, `4a11d8a5`, `c231d5aa`, `355e4ba2`, `ec43f1c7`.
- Constraint: ARCHITECTURE §21.1.4 says this is not a shared Vim executor. Tabs and Find already have one router each: `runWorkspaceTabAction` and `searchAction` in `App.tsx`.
- Decision (audit): add no new layer. Make three changes:
  - move the date-heading handler into a pure module;
  - give each application command one renderer definition, holding its body and its preparation;
  - give the renderer one place-change preparation.

**F3. After the undo history fills, attachment cleanup follows every save that contains an edit.**

- `EditorHistory.begin` (`src/application/editor-history.ts`) returns `evicted || discardedRedo`. When the history is full (`HISTORY_LIMIT`), an eviction happens on every new entry. (VERIFIED)
- `EditorStore` queues cleanup on a `true` result, in `editContent` and in `applyStructural`.
- The main-process cleanup is `cleanupAttachments` with `readRecoveryAttachmentIds` in `src/infrastructure/main/file-services.ts`. It reads and parses the primary file, the temporary file and every retained generation (up to `MAX_RETAINED_GENERATIONS`). The cost is INFERRED, not measured.
- ARCHITECTURE §13.10.1 says cleanup is not part of every save cycle and names history eviction as a cleanup trigger.
- `perf/electron/state.spec.ts` measures cleanup durations, not the number of cleanups.
- Decision (audit):
  - `release` reports whether any attachment id left the retained union.
  - `begin` counts an eviction only in that case. The discarded-redo trigger stays as it is.
  - Add a cleanup-count assertion to the performance spec.
  - A per-generation cache in `file-services.ts` is out of scope.

**F4. IPC failures have no contract.** (VERIFIED)

- `src/infrastructure/renderer/electron-services.ts` strips Electron's `Error invoking remote method '<channel>': ` wrapper only for `askAgent`.
- `notesWrite` decides write suspension by `error.message.includes(NOTES_REPLACED_MESSAGE)`. The main side throws that message from `rejectAfterReplacement` in `file-services.ts`. It throws for every state other than `idle`, which includes `recovery-required`.
- `isNotesRecoveryRequired` is a second round trip, used only in the `load` error path.
- 26 E2E lines in 7 specs pin the wrapped text, for example `Changes could not be saved: Error invoking remote method 'tree:save': Error: save blocked`. The specs are `clipboard`, `command-panel`, `notes-export`, `persistence-lock`, `persistence-reliability`, `selection-interruptions` and `shutdown-failures`.
- `e2e/electron` holds 91 `'tree:…'` channel literals that do not import `ipcChannels` (REPORTED; no task).
- D-F4 (owner, 2026-12-08, accepted):
  - Strip the wrapper the same way for every channel, so the user sees the plain message.
  - The notes writes return an explicit "replaced" result instead of the renderer matching a substring.
  - Per-channel error codes are out of scope.

**F5. Search-opened folds are written into the real `ExpansionState`.** (VERIFIED)

- `src/application/editor-search.ts` keeps the side sets `opened` and `notebookDaysOpened`.
- The store must consult the search owner in four places:
  - `closeFoldsLeavingScope`, the runtime before-install hook;
  - `persistentExpansion`, in the save capture;
  - `manualNotebookDay`;
  - `manualFold`, at two sites.
- `update` clears `opened` when `scopeKeyOf` changes. `closeFoldsLeavingScope` computes "leaves" differently: for Tree it compares the current parent or checks whether a keyword view opened.
- History: 10 fixes on the file since 2026-11-12. Five are on this theme: `4eafa7d2`, `609d3067`, `456dfd9f`, `6f30c181`, `bb516077`. The body of `609d3067` proposes a runtime overlay over expansion. No document records that proposal.
- D-F5 (owner, 2026-12-08, accepted):
  - Do not build the overlay now.
  - Record the question in `docs/OPEN_QUESTIONS.md` as `Kind: technical`.
  - Do only the local step: one scope-change predicate shared by `update` and `closeFoldsLeavingScope`.
  - Revisit at the next fix on this theme, or before a new consumer of expansion state.

**F6. The browser version never deletes unreferenced images.** (VERIFIED)

- `cleanupAttachments` in `src/web/services.ts` is empty. Its comment says "Prototype retains image bytes; no production GC policy".
- PRODUCT §17 (`docs/product/images.md`, "Deleting a node must also delete its attachment…") requires deletion and gives no platform exemption.
- D-F6 (owner, 2026-12-08, accepted direction): implement cleanup in the browser.
- The keep-set must cover a running export and a folder backup. The audit did not investigate this part. Desktop solves the equivalent race with `pinAttachments`.
- Order: investigation (F6a), then implementation (F6b). F6b is reserved for owner authorization after F6a. The class is data loss.

**F7. Precedence between global key listeners has no owner.** (VERIFIED)

- 18 `addEventListener('keydown', …)` registrations exist in 16 modules under `src/renderer` and `src/web`, on `window`, `document` or `globalThis`.
- The winner depends on the registration target, on `stopImmediatePropagation`, on different `blocked` prop subsets and on pairwise guards.
- The "is a modal open" selector `dialog[open], [role="dialog"][aria-modal="true"]` is copied 9 times:
  - `App.tsx`;
  - `GlobalSearchPopup.tsx` (×2);
  - `VimHelpView.tsx`;
  - `use-command-panel.ts`;
  - `use-line-numbers.ts`;
  - `use-local-search.ts` (×3).
- `src/renderer/main.tsx` `syncModal` reports a different list to the main process: `#app-about-dialog[open], #agent-tools-dialog[open], dialog[open][role="alertdialog"]`, plus `confirmingQuit`.
- Pairwise fixes: `857b67c5`, `503f8afb`, `06f70006`, `a08a180f`, `ab0a5542`.
- Decision (audit): a single dispatcher is not justified under ARCHITECTURE §20. Instead:
  - add a characterization table test (open surface × key → expected owner);
  - add one exported blocking-surface predicate;
  - record the precedence in `docs/architecture/interaction.md`.

**F8. Tab and menu availability rules are copied across three layers.** (VERIFIED)

- The tab-close rule appears in four places:
  - `closeWorkspaceTab` in `src/application/workspace-tabs.ts`;
  - `EditorStore.closeWorkspaceTab`;
  - `canCloseActiveWorkspaceTab` in `src/renderer/workspace-tab-keys.ts`;
  - `canCloseTab` in `src/electron/main/application-menu.ts`.
- `TabMenuState` in `src/shared/ipc.ts` is a six-value string union. `use-workspace-tabs.ts` builds it, and `application-menu.ts` parses it, including `tabPinned = state.tabs.endsWith('-pinned')`.
- `src/electron/main/index.ts` mirrors renderer-reported state in module-level variables: `notesMenuState`, `tabMenuState`, `rendererModalOpen` and `appUpdateBlocked`. It has 15 `webContents.send` call sites with different delivery preconditions.
- `EditorStore.openSearchResult(nodeId, desktop?)` applies the tab-reuse rule only when the renderer passes `desktop`, which `GlobalSearchPopup.tsx` `visit` does. The same function chooses between `openKeywordSearchResult` and `openKeyword` from the renderer's `workspaceTabsAvailable` prop. The store already has `services.workspaceTabs`, and ARCHITECTURE §7.8 says "the store owns the rule".
- Feature commit `aa4ddb5b` touched 12 production files in 5 layers.
- D-F8 (owner, 2026-12-08, accepted):
  - Replace the string union with an object `{ available, multiple, pinned }`. This is an IPC contract change, and all sides ship in one build.
  - The store reads its own flag.
  - One main-process owner holds the renderer-reported menu state, with one `reset()` and one send helper.

**F9. One API type serves two contracts.** (VERIFIED)

- `TreeApi` (`src/shared/ipc.ts`; 62 members, 42 of them optional) is one type for the desktop and browser contracts.
- `treeApi` in `src/electron/preload/index.ts` is typed with it, so the compiler does not check that the preload is complete.
- `src/renderer/main.tsx` uses 16 non-null assertions on `window.treeApi`.
- On desktop, `imageToText` exists only on Apple Silicon macOS (a conditional spread in the preload).
- Decision (audit): type the preload against a desktop variant that is fully required, and add a parity assertion. No behavior changes.

**F10. One desktop import lifecycle has four owners in two processes.** (REPORTED)

- The owners are:
  - `DesktopDataOperations` (`src/application/notes-archive/desktop-data-operations.ts`);
  - `notesWritesSuspended` in `electron-services.ts`;
  - `State` in `src/electron/main/notes-archive-controller.ts`;
  - `replacementState` in `file-services.ts`.
- The browser coordinates the same flow separately in `src/web/data-menu.ts`.
- Divergence that no document records:
  - On desktop, suspended writes resolve silently (`notesWrite`).
  - In the browser, the `DataSession` write `guard` in `src/web/services.ts` throws `This editing session is no longer active. Reload the page.`, and the failure counts toward the save-failure lock.
- Duplicates: the wording `Replacing Notes…` appears in `desktop-data-operations.ts` and `data-menu.ts`. A 5-second message delay appears as `5_000` in `DesktopDataOperations` and as `SUCCESS_MESSAGE_MILLISECONDS` in `data-menu.ts`.
- Fixes: `396e0945`, `53c8cf51`, `ba7ed963`, `080a5ae7`, `2f582a75`.
- Decision (audit):
  - Do not merge the flows (ADR 0024).
  - Move the duplicated wording and delay to one shared place.
  - Record the divergence.
  - F4 replaces the substring check that this flow depends on, so F10 follows F4.

**Documentation drift.**

- VERIFIED:
  - The `TreeApi.askAgent` comment in `src/shared/ipc.ts` says prompts with the same key "continue one Claude session". ARCHITECTURE §17.2.2 says every request is a new Claude session. The code comment is stale.
  - A comment in `src/domain/document-serialization.ts` says "version 3–6", while versions 3–8 are handled.
  - `keyword-heading-keys.ts` is not named anywhere in `docs/architecture/vim.md`.
- REPORTED, to be checked:
  - ARCHITECTURE §4.2.5 says a reveal returns "notebook state", which `revealView` never sets.
  - The module map in ARCHITECTURE §21.1.1 omits `agenda-row-text-keys.ts` and `vim-help-navigation.ts`.
  - ARCHITECTURE §8.7 omits five consumers of the shortcut profile.
  - ARCHITECTURE §17.2.1 twice says "seven tools", while `ALLOWED_MCP_TOOLS` in `src/electron/main/agent-runner.ts` holds 25 names. That text is a dated record: do not rewrite history; only decide whether a clarifying sentence is needed.

## Tasks

The task order is the execution order.

| ID  | Outcome                                                                                     | Depends on               | Tier     | Status             |
| --- | ------------------------------------------------------------------------------------------- | ------------------------ | -------- | ------------------ |
| F3  | History eviction requests cleanup only when it releases an attachment                       | —                        | High     | Done               |
| F1a | Keyword-view selection and scrolling mark no pending change; characterization tests for F1  | —                        | High     | Done               |
| F1b | One pure displayed-place module replaces the store copies                                   | F1a                      | High     | Done               |
| F1c | The renderer uses the exported predicates instead of its own copies                         | F1b                      | Moderate | Done               |
| F9  | The desktop preload is typed against a fully required desktop API, with a parity test       | —                        | Low      | Done               |
| F8a | The Search result commands read the store's own tab flag                                    | —                        | Moderate | Done               |
| F8b | Tab menu state becomes `{ available, multiple, pinned }`; one tab-close rule                | F9                       | High     | Done               |
| F8c | One main-process owner for renderer-reported menu state                                     | F8b                      | High     | Done               |
| F4  | IPC errors show the plain message; the notes writes return an explicit replaced result      | F9                       | High     | Done               |
| F2a | The Agenda date-heading key handler becomes a pure module with tests                        | F1c                      | Moderate | Done               |
| F2b | One renderer definition each for quit, toggle keyword, show view and toggle fold            | F2a                      | High     | Done               |
| F2c | One place-change preparation in the renderer                                                | F2b                      | Moderate | Done               |
| F7  | Key-precedence table test, one blocking-surface predicate, precedence documented            | F2c                      | Moderate | Done               |
| F6a | Investigation: the browser keep-set and the races                                           | —                        | Minimal  | Done               |
| F6b | The browser deletes unreferenced images                                                     | F6a                      | High     | Done               |
| F5  | One scope-change predicate in `editor-search.ts`; technical open question recorded          | —                        | High     | Done               |
| F10 | Shared archive wording and delay; desktop/browser divergence recorded                       | F4                       | Moderate | Done               |
| DOC | Documentation drift corrected                                                               | F2a                      | Low      | Done               |

Statuses mean the following. `Ready` means authorized by the batch approval of 2026-12-08. F6b is authorized in advance; it becomes `Blocked` instead if F6a finds a material requirement gap about what may be deleted. Run `npm run fix:history` before each fixing task (F3, F1a, F2b, F6b) and report its result.

## Task Details

### F3: Cleanup after eviction only when an attachment leaves history

- Files:
  - `src/application/editor-history.ts`: `release` returns whether an id left `attachmentCounts`; `begin` uses that result for the evicted entry.
  - `src/application/editor-history.test.ts`.
  - `editor-history.property.test.ts`, if the release invariant fits there.
  - `perf/electron/state.spec.ts`: count `tree:cleanup-attachments` calls with the existing probe.
  - `docs/architecture/persistence.md` §13.10.1: qualify the eviction trigger.
- Defect-first: write the failing unit test first. The test: with a full history and no images, `begin` returns `false`; evicting the last entry that references an image returns `true`.
- Acceptance:
  - The unit tests above pass.
  - A performance scenario that makes more than the history limit of text edits without images shows a bounded cleanup count. Record the count before and after.
  - Existing cleanup E2E passes (`e2e/electron/attachment-cleanup.spec.ts`).
- Validation: High (attachment cleanup, scale-sensitive state).
  - `npm run check`
  - `npm run test:e2e`
  - `npm run audit`
  - Performance: `npm run test:perf -- perf/electron/state.spec.ts`, before and after.
- Performance assessment:
  - Removes the main-process read and parse of up to all retained documents per edit once the history is full.
  - Adds a constant-time check per release.
  - Adds no memory.
- Roles: independent reviewer. No user-visible change.
- Result (2026-12-08): the new scenario `large-10000 text edits past the history limit request bounded cleanup` measured 300 edits with 44 saves and 13 cleanups before the fix, and 44 saves with 0 cleanups after it. A file kept only by a pruned generation now waits for the next cleanup trigger, at the latest the next launch (persistence §13.10.1).

### F1a: Keyword view marks no pending change; characterization tests

- Files:
  - `src/application/editor-store.ts`: `selectNode` and `noteViewportChange` also exclude an open keyword view. Change nothing else yet.
  - `src/application/editor-store-keywords.test.ts`: regression tests showing that selection and scrolling in a keyword view request no save.
  - Characterization tests, in the existing store test files, for every copy listed in F1:
    - the Tree location recorded by the save capture and by `captureWorkspacePlace`, for Tree, Agenda and a keyword view;
    - the same with an invalid origin;
    - which actions mark a pending change in each place.
  - Product requirement: `docs/product/persistence.md` §16.1 and/or `docs/product/keywords.md` §20.16.4.
- Requirement gap, classified minor:
  - Gap: selection and scrolling inside a keyword view are not a pending change.
  - Principle: PRODUCT §20.16.4 (a save records only the Tree origin and the last Tree row position, so the view's selection is not saved) and PRODUCT §22.1 (minimize disk writes). It matches the existing Agenda rule.
  - Report it as a decision made on the owner's behalf.
  - If the owner treats any change to save triggering as persistence-material, it needs an explicit answer before this task.
- Acceptance:
  - The regression tests fail before the fix and pass after it.
  - The characterization tests pass on the unchanged rules.
- Validation: High (persistence trigger).
  - `npm run check`
  - `npm run test:e2e`
  - `npm run audit`
  - `npm run test:web:chromium` (shared application code).
  - Performance: no Electron run. The cost is fewer saves, and the unit regression is its guard.
- Roles: independent reviewer. No visible behavior change, so no product verification.
- Result (2026-12-08): the characterization tests are two blocks in `editor-store-workspace-tabs.test.ts`, `the Tree place recorded from each presentation` and `the actions that mark a pending change in each presentation`, and the keyword-view regression in `editor-store-keywords.test.ts`. The requirement is recorded in PRODUCT §20.16.4 (`docs/product/keywords.md`); §16.1 is at its size limit. The review found one exception, now implemented and recorded: once a keyword view's origin no longer exists, a save records the view's own selection, so a selection there still marks a change (`selectionChangesSave`). The task said to change nothing beyond `selectNode` and `noteViewportChange`; `hideSearch` and the Find reveal (`revealSearchDestination`) were changed too, because a Find reveal is a selection in the view and closing Find's folds is a row-position change like scrolling, both within the same minor gap. Without that, F1b would have had to preserve two exceptions.

### F1b: Displayed-place module

- Files:
  - New pure module under `src/application/`, for example `displayed-place.ts`, with tests. It exports:
    - the Tree location a save records;
    - the saved place, which absorbs `savedActiveView`;
    - whether an action marks a pending change;
    - whether Tree rows are displayed.
  - `src/application/editor-store.ts`: replace the copies one at a time, and run the F1a tests after each replacement.
  - A new subsection in `docs/architecture/application.md`: the next free number under §7, 7.9 at planning time. Add it to the Section Map in `docs/ARCHITECTURE.md`.
  - `docs/GLOSSARY.md`, if a new term appears.
- Constraints:
  - Keep the snapshot shape (ADR 0020, ADR 0035).
  - Do not add a discriminated `view` union.
  - Keep the existing validity checks where a characterization test shows they differ on purpose.
- Acceptance:
  - All F1a tests pass unchanged.
  - The listed store sites call the module.
- Validation: High (save capture and tab place are persistence inputs).
  - `npm run check`
  - `npm run test:e2e`
  - `npm run audit`
  - `npm run test:web:chromium`
  - Performance: no Electron run. The predicates are constant-time or perform the same lookups as before, and the call counts do not change. State this in the evidence.
- Roles: independent reviewer.
- Result (2026-12-08): `src/application/displayed-place.ts` (ARCHITECTURE §7.9, glossary term "Displayed place"). It exports the four answers as `savedTreeLocation` with `agendaReturnLocation`, `savedActiveView`, `selectionChangesSave` with `showsTreeRows`, and `showsTreeRows`/`showsTreeRoot`, plus `validKeywordOrigin`, `recordedTreeOrigin` and `backPathParentId`. Every listed store site calls it. `showRootTab` keeps its first-root fallback for a keyword view whose origin is gone; no characterization test shows whether this difference from `navigateToRoot` is intended, so it was preserved, not unified. `keywordState`, outside the F1 list, still derives a new view's origin inline; it equals `recordedTreeOrigin` because its callers close Agenda first.

### F1c: Renderer uses the exported predicates

- Files:
  - `src/renderer/App.tsx`: the `dispatchLeaderCommand` `go-to-root` guard and the `GlobalSearchPopup` `visitDestination` guard.
  - Other renderer modules that re-derive the displayed place, where an exported predicate fits.
  - Their tests.
- Risk: the store predicate treats a missing parent as the root, and the `App.tsx` copies do not. Show with a test whether a published state can reach that case. If behavior changes, classify the change.
- Acceptance:
  - Focused App or hook tests cover both guards.
  - `e2e/electron/global-search.spec.ts`, `vim-leader.spec.ts`, `workspace-tabs.spec.ts` and `keywords.spec.ts` pass.
- Validation: Moderate.
  - `npm run check`
  - The affected E2E specs above.
  - `npm run test:web:chromium`
- Roles: independent reviewer (shared interaction state).
- Result (2026-12-08): `App.tsx` calls `showsTreeRoot` for the `go-to-root` guard, the `visitDestination` guard and the `topLevel` style flag. No behavior change: a rendered location always has an existing current parent (`App.tsx` resolves it with `requireNode` on every render; loading, undo and redo, and returning to a tab validate the location; `assertInvariants` in `editor-store.property.test.ts` checks `isValidLocation` after every generated command), so the missing-parent difference was unreachable. Focused tests: `App.vim-leader.test.tsx` (Leader r from the root list, a nested location, a keyword view and Agenda) and `App.global-search.test.tsx` (Top level from the root list, a nested location and a keyword view); both fail with the guard removed. The other renderer references to `agendaNotebook` and `keywordView` choose presentation, not the displayed place, so no other module changed.

### F9: Typed desktop preload

- Files:
  - `src/shared/ipc.ts`: a desktop variant in which every member is required, except `imageToText`, which stays optional.
  - `src/electron/preload/index.ts`: type `treeApi` against that variant.
  - `src/electron/preload/index.test.ts`: a parity test comparing the runtime keys with the desktop member list.
  - `src/renderer/main.tsx`: optionally, one typed desktop reference instead of 16 `!`, only if it adds no runtime behavior.
- Acceptance:
  - Removing a member from the preload fails `npm run typecheck`.
  - The parity test passes.
  - Runtime code is unchanged.
- Validation: Low. Run `npm run check`. If runtime behavior changes, use High instead.
- Roles: none beyond primary review.
- Result (2026-12-08): `DesktopTreeApi` in `src/shared/ipc.ts`; the preload is typed against it. Removing `showReplacedNotesFolder` from the preload failed `npm run typecheck:node` (TS2375, member missing). The parity test lists the 62 members with `satisfies Record<keyof DesktopTreeApi, true>` and compares them with the runtime keys on Apple Silicon and Intel macOS. The optional `main.tsx` change was skipped: one stored reference would change when `window.treeApi` is read, and a shadowing declaration would be harder to follow than the 16 assertions.

### F8a: Store reads its own tab flag

- Files:
  - `src/application/editor-store.ts`: `openSearchResult(nodeId, cursor?)` chooses the tab-reuse path from `services.workspaceTabs`. It keeps `finishPendingEdits` on the desktop path. One keyword-result command makes the same choice in place of the renderer's choice between `openKeywordSearchResult` and `openKeyword`.
  - `src/renderer/GlobalSearchPopup.tsx` `visit`. The two branches order the live caret and the opening caret differently; characterize that before unifying and keep each order unless a test shows a defect.
  - Store and popup tests.
  - `docs/architecture/application.md` §7.8, if its text no longer matches.
- Acceptance:
  - Store tests cover both flag values with and without a cursor.
  - `global-search.spec.ts` and `workspace-tabs.spec.ts` pass.
- Validation: Moderate.
  - `npm run check`
  - The specs above.
  - `npm run test:web:chromium`
- Roles: independent reviewer.
- Result (2026-12-08): `openSearchResult(nodeId, cursor?)` and `openKeywordSearchResult(key, cursor?)` choose the tab path from `services.workspaceTabs`; without tabs the keyword command opens the view in place through `openKeyword`. The popup always calls these two commands. A characterization test fixed the caret orders first (keyword: caret from opening Search, then live caret; node: live caret, then opening caret), and the orders are unchanged. The new store test failed when the rule was replaced by the old argument-driven choice. The App and browser test harnesses rendered the desktop App over a store without the flag; four App tests failed on that mix, so both harnesses now give the store the flag that matches the rendered App. No production build has that mix.

### F8b: Tab menu state object and one close rule

- Files:
  - `src/shared/ipc.ts`: `TabMenuState` and `isTabMenuState`, which rejects missing, extra and non-boolean fields.
  - `src/renderer/use-workspace-tabs.ts` (builder).
  - `src/electron/main/application-menu.ts` (consumer).
  - `src/electron/main/ipc-handlers.ts`.
  - `src/electron/main/index.ts`.
  - `src/electron/preload/index.ts`.
  - The tab-close rule: one exported function in `src/application/workspace-tabs.ts`, used by `closeWorkspaceTab`, `EditorStore.closeWorkspaceTab` and `src/renderer/workspace-tab-keys.ts`.
  - Tests: `application-menu.test.ts`, `ipc-handlers.test.ts`, `index.test.ts`, `preload/index.test.ts`, `workspace-tab-keys.test.ts`.
  - Docs: `docs/architecture/application.md` §7.8.1.
- Acceptance:
  - Menu tests cover every object combination, with and without a modal.
  - Menu enabling is identical to today.
  - `application-menu.spec.ts` and `workspace-tabs.spec.ts` pass.
- Validation: High (IPC contract).
  - `npm run check`
  - `npm run test:e2e`
  - `npm run audit`
- Roles: independent reviewer.
- Result (2026-12-08): `TabMenuState` is `{ available, multiple, pinned }`; `isTabMenuState` accepts only an object with exactly these three own boolean fields. `canCloseWorkspaceTab` in `workspace-tabs.ts` is the one close rule, used by the domain close, `EditorStore.closeWorkspaceTab`, the shortcut and menu command paths, and the command panel's Close Tab availability (a fifth copy the review found). The menu test covers all 8 states with and without a modal; for the six states the old renderer could send, enabling is unchanged. The renderer now also reports `multiple` while tabs are unavailable, which can add one menu rebuild when the tab count crosses one while unavailable. `npm run audit` was reused from F3 (package files unchanged): 10 moderate development-only findings, 0 with `--omit=dev`.

### F8c: Main-process owner for renderer-reported state

- Files:
  - A new module under `src/electron/main/`, with tests. It owns `notesMenuState`, `tabMenuState`, `rendererModalOpen` and `appUpdateBlocked`, with one `reset()` and one send helper.
  - `src/electron/main/index.ts`.
  - `index.test.ts`.
  - `docs/architecture/electron.md` §§16–17.
- Before unifying, list each `webContents.send` precondition (window present, not destroyed, loaded). Keep any difference that a test or a requirement depends on, and name it.
- Acceptance:
  - The owner's tests cover `reset` and delivery preconditions.
  - Existing main-process tests pass.
- Validation: High (main process).
  - `npm run check`
  - `npm run test:e2e`
  - `npm run audit`
- Roles: independent reviewer.
- Result (2026-12-08): `RendererState` in `src/electron/main/renderer-state.ts` owns the four values, `reset()`, and the sends of `index.ts`. Preconditions before the change, for the 15 sends: window present only for appearance, Vim, Claude answers and always-on-top changes, the notes menu command, the update save request and notes progress (7); present and not destroyed for both update-command refreshes, the update result and its recovery send (4); present, not destroyed and loaded for Find, tab, About and Claude tool access (4). Now `sendToLoaded` keeps the loaded check for the last four, which the main-process tests require; every other send uses `send`, which adds the not-destroyed check to the first seven, since sending to a destroyed window throws. Two unobservable differences: `getUpdateCommands()` is evaluated without a window, and the intermediate menu rebuild during reset sees the reset notes and tab state. The quit handshake in `bootstrap.ts` sends separately, outside this task. `npm run audit` was reused (package files unchanged).

### F4: Plain IPC errors and an explicit replaced result

- Files:
  - The wrapper stripping, in one place. Recommended: one invoke helper in `src/electron/preload/index.ts`, because every channel passes through it, including calls from `main.tsx`. Remove the `askAgent`-only stripping from `electron-services.ts`.
  - The replaced result:
    - `rejectAfterReplacement` in `src/infrastructure/main/file-services.ts`;
    - the save and attachment-write handlers in `src/electron/main/ipc-handlers.ts`;
    - result types in `src/shared/ipc.ts`;
    - `notesWrite` in `electron-services.ts`;
    - the browser `TreeApi` in `src/web/services.ts`.
  - Tests: `electron-services.test.ts`, `preload/index.test.ts`, the file-service and IPC-handler tests.
  - The 26 E2E lines in the seven specs listed in F4.
  - Docs:
    - product: `docs/product/persistence.md` §16.1 and `docs/product/interaction.md` §20.15 (the reason is the main-process message);
    - architecture: `docs/architecture/electron.md` §17 and `docs/architecture/desktop-data.md` §13.13.3.
- Constraints:
  - The `recovery-required` state must keep suspending writes as it does today.
  - No `includes(NOTES_REPLACED_MESSAGE)` remains.
- Requirement gap: none. D-F4 settles the visible text.
- Acceptance:
  - Unit tests show plain messages for a rejected invoke.
  - E2E shows, for example, `Changes could not be saved: save blocked`.
  - A replaced result suspends writes without an error.
- Validation: High.
  - `npm run check`
  - `npm run test:e2e`
  - `npm run audit`
  - `npm run test:web:chromium`
- Roles:
  - independent reviewer;
  - separate product verifier (High Risk, user-visible text);
  - HIG check (PRODUCT §1.3).
- Result (2026-12-08): one `invoke` helper in the preload removes `Error invoking remote method '<channel>': ` and a following `Error: ` for every channel; another error class keeps its name (`SyntaxError: …`), which `docs/architecture/electron.md` §17 records. `save` and `writeAttachment` resolve with `NotesWriteResult` (`written` or `replaced`); every non-idle replacement state, including `recovery-required`, gives `replaced`, which suspends renderer writes; `replaceNotes` still rejects a second replacement with `NOTES_REPLACED_MESSAGE`. The product verifier found no text issue and found five visual baselines with the old text that the plan inventory missed: `error-appearance` `save-error-{light,dark,gray}` and `notes-export` `export-failed-{light,dark}`. They were regenerated and inspected character by character. ADR 0024 received a clarification note. HIG: the text loses internal request names; raw Node codes such as `ENOSPC: …` remain, as D-F4 accepted. `npm run audit` was reused (package files unchanged).

### F2a: Pure Agenda date-heading keys

- Files:
  - New `src/renderer/agenda-heading-keys.ts` with a unit test. It holds the date heading's `onKeyDown` body from `AgendaNotebookView.tsx`; the component keeps its refs and passes them in.
  - `AgendaNotebookView.tsx`.
  - `docs/architecture/vim.md` §21.1.1, for the new module.
  - `docs/VIM_CONFORMANCE.md`, if it cites moved tests.
- No behavior change.
- Before editing, build the affected-path inventory and matrix of DEVELOPMENT §8 (navigation and caret).
- Acceptance:
  - Unit tests cover counts, `g`/`z` prefixes, pending operators, `gd`, `gv` and Standard-editing arrows.
  - `agenda-heading.spec.ts` and `agenda-vim.spec.ts` pass.
- Validation: Moderate.
  - `npm run check`
  - The specs above.
  - `npm run test:web:chromium`
- Roles:
  - independent reviewer;
  - owner real-keyboard check (see Owner Involvement).
- Result (2026-12-08): `src/renderer/agenda-heading-keys.ts` holds the handler (`handleAgendaHeadingKey`) and its helpers, moved line for line; `AgendaNotebookView.tsx` keeps the `dateVisual`, `dateArrivalColumn` and `heading` refs and passes its render-time Vim Normal flag as `normal`, as the inline handler read it. The §8 inventory is the handler's branch list; the reviewer traced every branch against the old code and found no difference. `agenda-heading-keys.test.ts` covers each branch group, including the arrival-column and shared-goal rule, which failed when its key list was narrowed. The owner real-keyboard check of the date heading is in the morning round.

### F2b: One definition per application command

- Files:
  - A renderer module of named commands, each with its body and its preparation: quit, toggle keyword, show view and toggle fold.
  - `use-command-panel.ts`, `App.tsx` (`dispatchLeaderCommand`), `editor-input-handlers.ts`, `keyword-heading-keys.ts`.
  - Their tests.
  - E2E: `command-panel.spec.ts`, `vim-leader.spec.ts`, `keywords.spec.ts`, `shutdown-failures.spec.ts`.
  - The owning requirement for each minor gap, for example PRODUCT §20.16.1.
- Use the input-path list of DEVELOPMENT §8 for every path to each command.
- Requirement gaps, both minor:
  1. Toggle keyword from the command panel in character Visual uses the Visual range, as Leader does. Principle: PRODUCT §20.7 (the same result from every input path).
  2. A rejected quit request is reported from every path. Principle: PRODUCT §20.15.

  Any other difference found must be classified before it is unified.

- Acceptance:
  - Focused tests run each command through every path.
  - The listed E2E specs pass.
- Validation: High (the quit entry points touch shutdown).
  - `npm run check`
  - `npm run test:e2e`
  - `npm run audit`
  - `npm run test:web:chromium`
- Roles:
  - independent reviewer;
  - separate product verifier (cross-state);
  - HIG check;
  - owner real-keyboard check.
- Result (2026-12-08): `src/renderer/application-commands.ts` holds `quitTree`, `toggleKeywordAtCaret`, `toggleSelectedFold`, `showView` and `toggleView`. The command panel, Leader, the node editor's `Cmd+E` and `Cmd+Q`, the browser menu and Search's Agenda destination call them; `showView` checks the update block and leaves Vim help first for every path. Both minor gaps are closed and recorded in PRODUCT §20.16.1 and §9.1: the command in character Visual uses the Visual range and returns to Normal, and `<Leader>q` reports a rejected quit request. `App.application-commands.test.tsx` runs each command through each path; with the old source it failed exactly on these two gaps. A third difference, the keyword toggle with a selection kept in Normal mode, has two reasonable readings: it is left as it was and recorded as Owner Question 1. Paths left on their own handlers, with the same result: the Agenda date heading's `Cmd+E` and `za` (the view's day toggle), Vim `za`, and Vim help's `<Leader>e` on the help outline. The reviewer found no regression; the product verifier and the reviewer both classified the kept-selection case as material. The owner real-keyboard check is in the morning round.

### F2c: One place-change preparation

- Files:
  - `src/renderer/App.tsx`: one `prepareForPlaceChange` replacing the hand-assembled sequences listed in F2(b).
  - Tests.
- First tabulate each site's current steps. The sequences differ: the browser path of `showView` skips `restoreNotesBeforeViewChange`, and only the tab path closes Find. Classify each difference that unification would change; a PRODUCT §20.7 inconsistency is a defect to fix and report. Ask the owner when two readings remain.
- Apply the DEVELOPMENT §8 matrix for Insert, Replace and Visual sessions.
- Acceptance:
  - Focused App tests cover each entry point.
  - `workspace-tabs.spec.ts`, `global-search.spec.ts`, `agenda-view.spec.ts` and `vim-leader.spec.ts` pass.
- Validation: Moderate, broadened E2E (shared interaction infrastructure).
  - `npm run check`
  - The specs above and any found in the inventory.
  - `npm run test:web:chromium`
- Roles:
  - independent reviewer;
  - owner real-keyboard check.
- Result (2026-12-08): `prepareForPlaceChange` in `App.tsx` leaves Vim help, prepares the editor as a view change does, interrupts Find navigation, closes Find with focus back in the editor, and returns the live caret. Workspace tab actions, `showView` (desktop and browser), `<Leader>r`, a Search result and the Search `Top level` destination call it; `ViewChange` now carries `prepare` and `tabs`. Before, the browser view change, `<Leader>r` and a Search result skipped the Find step and relied on the store hiding Find on the scope change. `<Leader>r` from Vim help over the root list changes no place, so it keeps its old steps (leave help, end character Visual) and leaves Find alone. `App.place-change.test.tsx` covers 8 entry points with focused Find, the caret recorded for the place being left, Insert, Replace and Visual, Find folds and the help case; it passes on the old and the new code, so no observed result changed. One write-count difference: when Find had opened Tree folds, the browser view change and a Search result now mark one persisted change through `hideSearch`, as the desktop tab path already did; the saved content is unchanged. Pre-existing and unchanged: the browser keeps Insert through an in-place view change, by analogy with PRODUCT §20.2.5, which names entering or leaving a node, not a view switch. The reviewer found no regression. The owner real-keyboard check is in the morning round.

### F7: Key precedence

- Files:
  - A browser-tier table test, `*.browser.test.tsx` (`npm run test:browser`): open surface × key → expected handler.
  - One exported blocking-surface predicate replacing the 9 copies listed in F7.
  - A new subsection in `docs/architecture/interaction.md` recording the precedence: the next free number under §8, 8.12 at planning time. Add it to the Section Map.
- `main.tsx` `syncModal`: keep its list unless the table shows a defect. Changing it changes application-menu enabling, which is user-visible. Classify such a change, and ask the owner if two readings remain. If it changes, the tier becomes High.
- Acceptance:
  - The table test covers every registered listener.
  - The 9 copies are gone.
  - `npm run test:e2e:changed` and the specs of each affected surface pass.
- Validation: Moderate.
  - `npm run check`
  - The affected E2E specs.
  - `npm run test:web:chromium`
- Roles:
  - independent reviewer;
  - owner real-keyboard check.
- Result (2026-12-08): `blockingSurfaceOpen` in `src/renderer/blocking-surface.ts` replaces the 9 copies; `syncModal`, `inline-modal-dialog.ts`, the command panel's `closest('dialog[open]')` and `window-focus-return.ts` keep their own selectors on purpose. `docs/architecture/interaction.md` §8.12 records the dispatch order, the guards and the owners. `key-precedence.browser.test.tsx` declares all 20 modules that register `keydown` (22 registrations, four through event-name arrays) and runs Escape, `Cmd+F`, `Cmd+1` and `<Leader>s` against the notes and 7 surfaces in Vim editing; the other owned keys are tested in their own modules. The table showed no `syncModal` defect. The review found a pre-existing defect through the inventory: the renderer input lock registered after the tab listener, so tab shortcuts still changed tabs while quit or an update sealed input; fixed separately in 7f228ac9 with a regression test. Observation, not changed: with the image preview or About open, Space activates the focused Close button and the following `s` reaches the note as Vim `s`. The owner real-keyboard check is in the morning round.

### F6a: Browser keep-set investigation

- Read-only investigation. Record the result in this plan under "F6a Result".
- Questions to answer, each with the code that answers it:
  1. Which saved state must the keep-set include besides the live document, history and pending writes (the store's `referencedAttachmentIds`)? For example the IndexedDB head, which is the counterpart of desktop's on-disk documents and of PRODUCT §17's "valid retained recovery document".
  2. Export: the worker reads the head, then each image. How is a running export pinned?
  3. Folder backup: the worker reads the latest head, then images. Same question.
  4. Import and restore:
     - staged images, journaled as `import-staged:<id>`;
     - already-stored images that an import reuses (PRODUCT §24.4 "Import never replaces or deletes a stored image").
  5. Other tabs and the writer lock: which tab may delete, and what a non-writer tab displays.
  6. Cost: key enumeration, transaction size, frequency.
- Output:
  - the recommended keep-set and pins;
  - every requirement gap. Any gap that affects deletion is material.
  - the F6b file list, tests and performance scenarios.
- Validation: Minimal. `npm run format:check:changed`, `npm run check:docs`.

### F6b: Browser attachment cleanup

- Authorized in advance on 2026-12-08, unless F6a finds a material requirement gap about what may be deleted. In that case F6b stays blocked and the question is recorded in this plan.
- Expected files:
  - `src/web/services.ts` (`cleanupAttachments` and pins);
  - the archive and backup owners that F6a names;
  - `src/web/services.test.ts`;
  - browser E2E under `e2e/web/`;
  - `docs/architecture/browser.md`: a new subsection, 13.18 at planning time, added to the Section Map;
  - `docs/product/browser.md`, only if F6a finds a browser-specific rule.
- Defect-first.
- Acceptance:
  - Unreferenced images are deleted.
  - Images needed by a running export, backup, import or restore survive cleanup in tests that interleave the two.
- Validation: High.
  - `npm run check`
  - `npm run test:web:chromium`
  - `npm run test:e2e`
  - `npm run audit`
  - Performance: the browser scenario chosen by F6a, or a new guard.
- Roles:
  - independent reviewer;
  - separate product verifier.
- Result (2026-12-08):
  - **Mechanism.** `cleanupAttachments` in `src/web/services.ts` calls `deleteUnreferencedImages` in `src/web/storage-schema.ts`. Under the Web Lock `tree-browser-image-readers`, taken in exclusive mode with `ifAvailable`, one transaction keeps the union of three sets: the session keep-set, the stored head's ids and the import journal. A busy lock skips the cleanup, and the next trigger retries it.
  - **Readers.** Export, folder backup runs, and import or restore hold the lock in shared mode. Import holds it until its worker ends, because it reuses stored images without journaling them.
  - **Paste race.** Both review passes found the same race: a pasted image written after the caller took the keep-set and before the cleanup transaction was deleted. The fix adds every image whose write starts during a cleanup to that cleanup's keep-set. It was done defect-first: the services test failed before the fix. A Chrome test fails without the addition.
  - **Coverage.** `e2e/web/image-cleanup.spec.mts` covers four cases: deletion after a reload; an import reuse that survives a cleanup at the confirmation and shows after Replace; a cancel that releases the lock; and an export and a backup run that wait for a held lock and then complete with the image.
  - **Performance.** `perf/web/image-cleanup.spec.mts` measured 36 ms to delete 300 orphans from the 100,000-node profile, with 0 long tasks.
  - **Docs.** The design is in `docs/architecture/browser.md` §13.18. PRODUCT §24.4 now says that the images only the replaced notes used are deleted after Replace.
  - **Owner question.** The Vim register is not a reference under PRODUCT §17, which matches desktop. This is Owner Question 2; it does not block F6b.
  - **Audit.** `npm run audit` was reused; the package files are unchanged.

### F5: Scope-change predicate and open question

- Files:
  - `src/application/editor-search.ts`: one private predicate used by `update` and `closeFoldsLeavingScope`.
  - `editor-search.test.ts`, `editor-search-folds.property.test.ts`.
  - `docs/architecture/search.md` §4.2.5.
  - `docs/OPEN_QUESTIONS.md`: a `Kind: technical` entry. Read its template and procedure §5 first.
    - Question: should search reveals become a runtime overlay over expansion? Cite `609d3067`.
    - Owner statement, 2026-12-08: do not build it now; revisit at the next fix on this theme or before a new consumer of expansion state.
    - Status `Idea`, unless the owner sets another.
    - Use the next unused `TD-` number. `TD-005`, in ADR 0034, is the highest found in the tree; check history for higher numbers.
- Characterize both call sites first: `update` compares `scopeKeyOf`, and `closeFoldsLeavingScope` compares the parent and keyword-view opening. If sharing the predicate would change an observable result, stop. Either fix it defect-first with a report, or raise it with the owner.
- Acceptance:
  - Characterization tests pass unchanged.
  - Search folds never reach the save (`persistentExpansion` tests).
- Validation: High (feeds the save capture).
  - `npm run check`
  - `npm run test:e2e`
  - `npm run audit`
  - `npm run test:web:chromium`
- Roles: independent reviewer.
- Result (2026-12-08):
  - **Change.** `changesScope` (`scopeKeyOf(next) !== scopeKeyOf(previous)`) now decides a scope change for `update` and for both parts of `closeFoldsLeavingScope`. The stored `scopeKey` field is gone.
  - **Equivalence.** Outside Agenda, the old fold rule compared the parent, or checked that a keyword view opened. It differed from `scopeKeyOf` only when the previous view was a keyword view. Search there opens no Tree fold (`revealView`), and entering a keyword view clears `opened`, so those cases had nothing to close. No observable result changed.
  - **Tests.** The characterization tests passed on the old code and pass unchanged:
    - a store test for a keyword view that opens, replaces another, and closes at the root;
    - a `keyword` step in the Tree search-fold property.
  - **Review.** The reviewer confirmed the equivalence, including installs without a publication (`publishWorkspaceTabs`). Its test and wording findings are fixed.
  - **Docs.** TD-006 records the overlay question, citing `609d3067` and the owner statement of 2026-12-08. `docs/architecture/search.md` §4.2.5 names the predicate.
  - **Audit.** `npm run audit` was reused; the package files are unchanged.

### F10: Shared archive wording; divergence recorded

- Files:
  - `src/application/notes-archive/archive-messages.ts` (`Replacing Notes…`, and the delay if both 5-second delays implement the same product rule; verify that first).
  - `desktop-data-operations.ts`, `src/web/data-menu.ts`, their tests.
  - Record the divergence in `docs/architecture/browser.md` §13.16.2 and `docs/architecture/desktop-data.md` §13.13.3.
- If the divergence is user-visible, putting it into `docs/product/browser.md` would settle intended behavior. That is material, so ask the owner.
- Acceptance:
  - No duplicate literal remains.
  - Desktop and browser archive tests pass.
- Validation: Moderate.
  - `npm run check`
  - Notes import and export E2E specs.
  - `npm run test:web:chromium`
- Roles: primary review.
- Result (2026-12-08):
  - **Same rule.** Both 5-second delays implement PRODUCT §24.3: a complete export's result closes after five seconds. Desktop export follows §24.3 by §25.2. Both timers run only when no image is missing.
  - **Shared values.** `REPLACING_NOTES_TEXT` and `EXPORT_RESULT_DISMISS_MILLISECONDS` live in `archive-messages.ts`, and both coordinators use them. The tests keep the literal wording, so they still check the text the user sees.
  - **Divergence recorded.** `docs/architecture/browser.md` §13.16.2 and `docs/architecture/desktop-data.md` §13.13.3 now record it:
    - The browser rejects a suspended write. A rejected save counts toward the §16.2 lock.
    - The desktop resolves it silently.
  - **Owner question.** None was asked. A save can start only during the commit, after the flush has left nothing pending, while the dialog blocks input; a successful commit reloads. No product document changed, so no owner question arose. The final report lists it as an observation.

### DOC: Documentation drift

- Files:
  - `src/shared/ipc.ts`: the `askAgent` comment.
  - `src/domain/document-serialization.ts`: the version range comment; confirm the range from the code.
  - `docs/architecture/search.md` §4.2.5.
  - `docs/architecture/vim.md` §21.1.1: add `keyword-heading-keys.ts`, `agenda-row-text-keys.ts` and `vim-help-navigation.ts`.
  - `docs/architecture/interaction.md` §8.7: list the consumers found by searching for `ShortcutProfile`.
  - `docs/architecture/electron.md` §17.2.1: a clarifying sentence only if needed. Do not rewrite the dated record.
- Check every REPORTED item before changing it.
- Validation: Low (two source files change, comments only).
  - `npm run check`
  - `npm run format:check:changed`
- Roles: primary review.
- Result (2026-12-08). Every REPORTED item was checked against the code first.
  - **`ipc.ts`.** The `askAgent` comment now says every prompt starts a new Claude session, and prompts with one conversation key run one after another.
  - **`document-serialization.ts`.** The comment now says "version 3 or later". `hasView` accepts 3 through `currentVersion` (8).
  - **search.md §4.2.5.** Confirmed: `revealView` returns no notebook state, although `SearchView` allows one; only `hideView` returns one. The text now says the reveal records the collapsed day, and `settleAgendaNotebook` opens it when the store installs the new focus.
  - **vim.md §21.1.1.** It now names `keyword-heading-keys.ts`, `agenda-row-text-keys.ts` and `vim-help-navigation.ts`.
  - **interaction.md §8.7.** Confirmed. It now lists all 22 non-test modules that import `shortcut-profile.ts`. Four modules read `metaKey` only to ignore any modified key, and the text states that they need no profile.
  - **electron.md §17.2.** Confirmed with `git show c991bf30`: the list held 7 tools when the owner's checks were recorded; `f8797796` (2026-12-06) extended it. The dated record is unchanged. One sentence now says that it predates the later entries.

## F6a Result

Recorded 2026-12-08. No material requirement gap about what may be deleted was found, so F6b stays Ready.

Answers, with the code that decides each:

1. Saved state besides the store's keep-set (`referencedAttachmentIds` in `editor-store.ts`: live document, history, pending writes):
   - The browser keeps one persisted document, the `head` key of the `document` store (`storage-schema.ts`). It has no temporary file and no generations, so PRODUCT §17's "valid retained recovery document" has no browser counterpart besides the head.
   - The head is normally covered already: `PersistenceCoordinator.runCleanup` runs cleanup only after a successful save in the same cycle or when no document change is pending, and an edit after the save keeps the saved state in history.
   - Recommended anyway, as parity with desktop (architecture persistence §13.10.2 reads the primary document): add the head's attachment ids, read in the cleanup transaction. Measure it on the 100,000-node profile; if the read makes a long task over `LONG_TASK_CEILING_MS` (200 ms, `perf/web/large-profile.mts`), rely on the coordinator rule instead and guard it with a property test (the saved head's ids are a subset of the keep-set whenever cleanup runs).
   - Also keep every id journaled as `import-staged:<id>`. Reading that key range is cheap.
2. Export: `archive.worker.ts` reads the head, then each image in its own transaction (`exportNotesArchive`), and counts a missing image as skipped (PRODUCT §24.3). Nothing pins the images today.
3. Folder backup: each run of `startFolderBackup` (`application/folder-backup.ts`) reads the latest head, then each image not yet in the folder, in separate transactions. The page learns of a run only through `writing` and `saved` messages, which arrive late, so page-side state cannot pin a run.
4. Import and restore (`import-notes.ts`, `import-job.ts`):
   - Staged images are journaled as `import-staged:<id>` in the image's transaction.
   - An image already stored with the same bytes is reused and not journaled (PRODUCT §24.4), so the page cannot name it.
   - The worker keeps the prepared import open through `preparing`, `confirming` and `flushing` (`data-menu.ts`). `flushing` calls `store.flushPersistence()`, which can run a pending cleanup. A cleanup then would delete staged and reused images that the imported head references.
   - During `committing` the session is suspended (`suspendWrites`), so cleanup must not write then.
5. Tabs: only the holder of the `tree-browser-prototype-writer` Web Lock loads the notes (`installBrowserPrototype`). Another tab shows "Tree is already open in another tab" and reads no images. Only the writer tab may delete, and its own workers are the only concurrent readers.
6. Cost:
   - The keep-set needs no new scan (persistence §13.10.1).
   - Enumerating `blobs` with `getAllKeys` reads keys only: 300 images in the large profile.
   - Deletions fit in one readwrite transaction.
   - Frequency follows the store's cleanup triggers: deletes, undo and redo, history eviction that releases an id, and startup. F3 bounded these.

Recommended design:

- **One Web Lock name for image readers.**
  - The export worker holds it in `shared` mode from the head read to the last image read.
  - The backup worker holds it for each run.
  - The import worker holds it from `prepare` until commit or failure. Termination releases a worker's locks.
- **Cleanup in the writer tab.** It requests the lock in `exclusive` mode with `ifAvailable: true`.
  - When the lock is busy, or the session is inactive or suspended, it returns without deleting.
  - That is not a failure. The next cleanup trigger retries it, at the latest the next launch: the rule persistence §13.10.1 already states for desktop.
  - Waiting for the lock instead would deadlock the import, because `flushing` awaits the cleanup while the worker holds the shared lock.
- **Keep-set.** It is the store's ids plus the journaled ids plus the head's ids (point 1). Cleanup deletes only `blobs` keys outside it. The backup folder is never touched (PRODUCT §24.5).
- **Existing orphans.** The first cleanup after F6b removes images that earlier versions kept without references. PRODUCT §17 requires this, and no UI can reach those images.

F6b file list:

- **Production code.**
  - `src/web/services.ts`: `cleanupAttachments`.
  - `src/web/storage-schema.ts`: the lock name, and one function that reads the head and journal ids and deletes in one transaction.
  - `src/web/workers/archive.worker.ts`: export and import holds.
  - `src/web/workers/backup.worker.ts`, plus a hold port on `startFolderBackup` if the run must hold the lock itself.
- **Unit tests.**
  - `services.test.ts`: deletes unreferenced images; keeps referenced, journaled and head images; skips while the lock is held or the session is suspended. The deletion test fails on the current empty method.
  - `storage-schema.test.ts`.
  - `archive-worker.test.ts` and `backup-worker.test.ts`: the hold spans the reads.
- **Browser E2E in `e2e/web/`.**
  - Deleting an image node and reloading removes its blob.
  - An export, a backup run and an import interleaved with a cleanup keep their images.
- **Documentation.** `docs/architecture/browser.md` §13.18 and the Section Map. No browser-specific product rule is needed.
- **Performance.** A browser scenario on the large profile with stored orphan images. It measures the cleanup transaction and the head read against the long-task ceiling while typing.

## Owner Questions

Questions found during the run. Each blocks only the change it names; the tasks continue.

1. F2b, keyword toggle with a selection kept in Normal mode (material: two reasonable readings).
   - State: Vim editing is turned on while text is selected, so Normal mode keeps that selection with the Visual highlight and no block caret (PRODUCT §20.2.3, §20.2.20). Example: `call Carol` selected in `call Carol now`.
   - Current results, unchanged by F2b: `<Leader>tk` marks the word at the selection start (`call`); the `toggle-keyword` command marks the selection extended to words (`call Carol`). The same split applies to a collapsed Normal caret just after an occurrence, for example on an attached image after text that ends in a keyword: the command removes that keyword and `<Leader>tk` does nothing.
   - Question: should both paths act on the shown selection (recommended: it matches what the user sees, and the command already does it; only the Leader Normal branch changes), or both on the word at the selection start, as `<Leader>tk` does now?
   - Change after the answer: one branch in `toggleKeywordAtCaret` (`src/renderer/application-commands.ts`), its tests, and PRODUCT §20.16.1. Whole-node Visual mode, where only the command reaches the toggle and it reads the focused editor's text selection, is unspecified too and can be settled in the same answer.
2. F6b, an image that only the Vim register holds (material: deletion rule; does not block F6b).
   - State: `dd` on an image node, then more than 200 further changes, so undo no longer holds that node. The next cleanup deletes the image, and `p` then pastes a node that shows "Image could not be loaded." (PRODUCT §17.1).
   - PRODUCT §17 lists every reference that keeps an image: the live document, undo/redo history and recovery documents. The register is not one, so the browser now matches the written rule and the desktop, which has always behaved this way. Before F6b the browser deleted no image, so the loss is new there.
   - Question: keep the rule (recommended: the case needs more than 200 changes between cut and paste, and the rule stays the same on both platforms), or make the register a reference on both platforms?
   - Change after "make it a reference": a renderer-to-store port for the register's attachment ids, `referencedAttachmentIds` in `editor-store.ts`, PRODUCT §17, tests on both platforms. After "keep": add the register to the §17 sentence as not a reference.

Answers, 2026-12-08:

1. Both paths act on the shown selection. `toggleKeywordAtCaret` lost its `normalTarget` parameter, so `<Leader>tk` in Normal mode reads the editor's selection as the command does; PRODUCT §20.16.1 and `docs/architecture/command-panel.md` say so. Whole-node Visual mode stays as it was: the answer names the shown text selection, and there Leader does not reach the toggle.
2. Keep the rule. The closure commit adds the register to PRODUCT §17 as not a reference.

## Next Task

Close the plan: add the Q2 sentence to PRODUCT §17, move lasting knowledge to its owners, and remove this plan and its index entry.

## Not Scheduled

These items are speculative. Each needs evidence before it becomes a task, and no batch approval covers them:

- `f:`, `t:` and `r:` may open the command panel instead of completing the Vim command (the colon handler in `use-command-panel.ts`; PRODUCT §20.2.28 may make this intended).
- Vim case change is implemented twice with different primitives: `transformCase` in `vim-text-commands.ts` uses `toLocale…`, and `editor-node-visual-transitions.ts` uses `toLowerCase`/`toUpperCase`.
- `cancelAll` in `agent-runner.ts` sends only SIGTERM.
- `pruneGenerations` in `file-services.ts` calls `Date.now()` instead of the injected `now`.
- `isTrustedRendererUrl` (`ipc-security.ts`) and `isAllowedRendererUrl` (`window.ts`) have identical bodies.
- `visible-rows.ts` uses `rows.push(...)` spread.
- `assertDocumentIds` runs synchronously before a save.
- `imageToTextQueue.reconcile` runs on every publication.
- While an update save holds the renderer input lock, the native Window menu's tab commands stay enabled (`canPinTab` in `application-menu.ts` does not read `updateApplying`), and `runWorkspaceTabAction` does not check the lock, so a menu tab change may still run. Found in the F7 review, not reproduced; PRODUCT §26 does not say whether input stays closed while preparing to restart. Quit is not affected: `confirmingQuit` disables the menu.

Handed to other skills, not part of this batch:

- the flag and ref state machines in `use-node-input-bindings.ts` and `App.tsx`;
- the import lifecycle phases;
- Search result geometry.

Declined, do not propose: extracting the Vim Replace pointer gesture from `use-node-input-bindings.ts` (owner, 2026-11-20).

## Owner Involvement

Working tasks: 18. The owner chose one round after the run: it holds the real-keyboard checks and final acceptance, which also confirms that no tasks remain. No task changes rendering scale, so no Retina check is planned.

| When                  | Task          | Owner action                                                                                                                                                                                                                                                                                                                                                          | Expected result                                                              |
| --------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| End (one round)       | F2a, F2b, F2c | In `npm run dev`, with the real keyboard, try both editing modes. On an Agenda date heading: `j`/`k` with counts, `gd`, `gv`, `v`/`y`, Leader. Run quit, toggle keyword (also in character Visual), Show Agenda/Tree and fold toggle through the command panel, Leader and shortcuts. Change place (tab, Search result, go to root) during Insert, Replace and Visual. | Every path gives the same result. Sessions finish and carets land as before. |
| End (same round)      | F7            | With each surface open (command panel, Search, Find, image preview, quit prompt, About, Vim help), press `Escape`, `Cmd+F`, the tab shortcuts and Leader.                                                                                                                                                                                                             | The surface named in the F7 table handles each key.                          |
| End (same round)      | All           | Final acceptance of the delivered commits, and confirmation that no tasks remain.                                                                                                                                                                                                                                                                                     | The batch closes or records repairs.                                         |

Why automation is insufficient for the keyboard checks: Playwright key dispatch is not native macOS input (DEVELOPMENT §9). They are post-commit checks by the owner's choice. A failed check adds a round.

Capabilities resolved during the run: the container image for `npm run test:web:chromium` was current, and full local E2E ran for every High Risk task. Neither needed an owner action.
