# Responsiveness under load

Status: Awaiting owner acceptance

The plan covers the complete three-item review after Tree 3.5.2 (`436fa049`, 2026-12-26 UTC). On 2026-12-27 the owner approved all three tasks with local commits, use of the Mac and the budget below. Nothing may be pushed. The owner's priority is interface responsiveness and low CPU use. The starting revision is `fc8d1c03`. The earlier Search and Vim review has its own acceptance decision. This plan stands alone.

**Next task.** Owner acceptance. All three tasks and the combined check are done, and no task used a repair cycle. The steps below stay as the record of the approach: reproduce the observations on the current checkout before changing runtime code. The previous measurements guide the investigation. Keep performance budgets in the suite.

## Scope and order

Prioritize correct, stable feedback in Vim Normal mode on a busy Mac. Reduce CPU time during real use. Check retained memory and disk activity so an improvement does not move the cost elsewhere. Follow [performance requirements](../docs/product/non-functional.md), the [performance skill](../.agents/skills/improve-perceived-performance/SKILL.md) and its [measurement guide](../.agents/skills/improve-perceived-performance/references/measurement.md).

| Task | Outcome | Starting point for the full run | Status |
| --- | --- | --- | --- |
| A | Explain and reduce a rare delay at the start of an automatic save | Current clean baseline | Done |
| B | Spend less CPU completing and refining broad Search queries | After A, with and without a concurrent save | Done |
| C | Keep Vim motion smooth across mixed content and reversals | After B, including the next motion after Search | Done, no slowdown found |

The order isolates costs and ends with a combined check. Reuse A’s input timing for B and C. Each task can also run independently on its own baseline. For each one, first establish the effect, then try the smallest reversible change that addresses the measured cause. Keep only reproducible improvements, with a regression check. If no useful gain survives controls, report the result and retain only justified coverage. A missing measurement or failed check is an outstanding issue.

The proposed budget covers three working tasks. Full approval would include local experiments, implementation, review corrections and a validated local commit for each outcome. Allow up to two repair cycles per task, each a correction plus its invalidated checks. Track use across sessions. Reserve one separate plan and index retirement after final acceptance. Earlier time limits belong to earlier reviews. No push or release.

Keep behavior, appearance, data, process priorities and compatibility intact. Reserve changes to product rules, saving guarantees, storage format, architecture, process boundaries, dependencies or material resource tradeoffs for the owner. Avoid background warm-up loops and permanent tracing.

## A. First key during automatic save

**Result.** Confirmed: the synchronous walk caused the delay. A key sent as the idle callback began waited 12–17 ms after a text edit of 100,000 nodes, 3.1–3.4 ms after a selection change and under 0.6 ms with no save. A text edit now carries the validation of the document it started from ([§13.9.3](../docs/architecture/persistence.md#1393-save-payload-encoding-and-validation-reuse)), and the key waits 3.2–4.1 ms. The rest is one encoding slice. Writes, syncs, later encoding and the main process are unchanged. A save after a structural edit still walks the tree and holds the key for 14–21 ms. Skipping walk frames for leaves did not shorten that and was dropped. Removing it would need validation of structural edits or an interruptible walk in the save path, which this review does not include. The new case in `save-responsiveness.spec.ts` fails at 15.4 ms without the change.

**Evidence.** On `efb096a6`, one key waited 15.5 ms near the idle save after a text edit in a 100,000-node document. A deliberately aligned test on that revision gave these median input queue delays in milliseconds. Measure `performance.now() - event.timeStamp` at the start of the renderer's `keydown` capture listener. Each row used six edits and two navigation controls. This small sample measures the cost of overlap. It does not establish how often it happens or explain every pause.

| Nodes | Renderer | Text edited | Only selection changed |
| ---: | --- | ---: | ---: |
| 10,000 | Native | 2.1 | 2.35 |
| 100,000 | Native | 12.8 | 1.8 |
| 50,000 | 4× slower | 9.8 | 2.35 |
| 100,000 | 4× slower | 16.85 | 2.55 |

**Trace.** Read [§16](../docs/product/persistence.md), [save scheduling](../docs/architecture/save-scheduling.md) and [encoding and validation](../docs/architecture/persistence.md#1393-save-payload-encoding-and-validation-reuse). Start at `src/application/editor-save-scheduler.ts`, `editor-store.ts` (`currentState`) and `persistence-coordinator.ts`. In `src/domain/document-operations.ts`, `editNodeText` shares the index with a new immutable document. In `src/domain/document-serialization.ts`, `serializeState` checks validation by document identity. A new identity can trigger a synchronous `assertDocumentIds` walk of live and archived nodes before `src/infrastructure/renderer/electron-services.ts` reaches `encodeJson` in `encode-json.ts`. Test that explanation first.

1. Extend `perf/electron/save-responsiveness.spec.ts` to time the first input before the save crosses the process boundary. Its typing case delays a save already in flight. Seed short siblings at the sizes above. Compare a one-character Vim Insert edit followed by Escape, a selection change alone after that document has saved, and an equally long pause with no pending change. Keep the index warm and expansion identical. Check a structural edit separately.
2. Use `SAVE_IDLE_MILLISECONDS` from [save-policy.ts](../src/application/save-policy.ts) to schedule `j` from the main process just before, at and after the idle deadline. Avoid renderer polling. Count confirmed overlaps, misses and early moves that reset the timer separately. For repeatable overlap, signal the main process from the start of the idle callback in a test-only probe. Sending from the renderer or waiting for `tree:save` misses the first synchronous work.
3. Separate view capture, validation, index and expansion work, first encoding yield, later encoding, dispatch and durable completion. Compare queue delay, key handling and frame timing. If validation does not explain the difference, follow the longest measured phase. The main process validates the received payload in `src/electron/main/ipc-handlers.ts` before `src/infrastructure/main/file-services.ts` queues the write.

**Acceptance.** Reduce the measured pause without a new scan on typing or slower completion. If the walk dominates, first evaluate reusing validation only across a valid text-only edit of an already validated immutable document. Prove that the exact transformation preserves every invariant. Sharing an index is insufficient. Keep full checks for unknown inputs and main-process payloads. Test duplicate IDs across Archive and live nodes, invalid data, view and location, intervening edits, save order, recovery, retry, lock, cleanup and quit. Compare writes and syncs, then reopen and verify the latest committed text and view.

Use `document-serialization.test.ts`, `document.property.test.ts`, `persistence-coordinator.test.ts`, `encode-json.test.ts` and `src/electron/main/ipc-handlers.test.ts`. Check `persistence-reliability.spec.ts`, `persistence-lock.spec.ts` and `shutdown-failures.spec.ts` in Electron. Observe real save requests only through the test-owned `__treeIpc` registry. Keep deterministic functional checks on `fireIdleSave`. Reserve real waiting for the timing investigation. **High Risk** for persistence changes. Run the save responsiveness and state performance specs.

## B. CPU cost of completing and refining Search

**Result.** Resuming nested generators at every checkpoint cost more than matching short notes. Notes and terms within the native limits are now matched by plain calls, and the traversal counts work units to keep slices bounded ([§13.3.2](../docs/architecture/search.md#1332-document-matcher-and-highlights)). Four runs each at 100,000 nodes and native speed, before and after: process CPU for `e` 96–99 and 65–68 ms, for `e` → `ed` → `edi` → Backspace 175–179 and 135–145 ms. At 4× slowdown the complete list took 359–373 and 163–175 ms, with the publication gap unchanged within noise (25–31 and 29–32 ms). Misses, two terms, parent groups and Cyrillic improved too. Escape and `j` during the scan and the ranking waited under 2 ms. Retained memory grows by one 64 KiB table. About 36 ms per query remains outside matching: input, layout estimates and painting. `search-cpu.spec.ts` guards the result and failed in all four runs on the previous code.

**Evidence.** `1b78e8c5` combined the single-term scan and ranking decision. `efb096a6` made large sorts interruptible. In the 3.5.2 release check, a query matching all 100,000 nodes took a median 363 ms to complete at 4× slowdown over three launches. The gap around publishing results was 30.5 ms. Neither number measures CPU time or the delay in accepting a key.

**Trace.** Follow [Search §20.14](../docs/product/search.md) and [Search architecture](../docs/architecture/search.md). Start with `src/renderer/global-search-session.ts`, `EditorStore.searchAll`, `src/application/node-search.ts` and `search-scheduler.ts`. Trace matching into `src/domain/text-search.ts`, result construction into `src/application/node-result.ts`, then publication into `src/renderer/GlobalSearchPopup.tsx` and `search-result-layout.ts`.

1. Reuse the broad-query case in `perf/electron/large-window.spec.ts`. Open with `/`, type `e`, wait for completion and check the total including both destinations. Measure elapsed time and native process CPU per completed query separately. Clear between samples so identical terms cannot reuse a completed request. Verify each completion. Compare smaller trees, many parent groups, misses, Cyrillic and multiple terms.
2. Measure a fixed typing sequence such as `e` → `ed` → `edi` → Backspace without waiting for intermediate results. Interrupt once during scanning and once near ranking with Escape then `j`. Verify the interrupted request was pending. Track CPU across the entire sequence, canceled work, input delay, final results and focus. Include a simultaneous save as a control.
3. Separate scan, rank, result construction, layout estimates and painting. Profile the largest contribution before trying to reduce repeated matching or allocations. Previous per-item generator yields increased total time. Preserve bounded slices, immediate cancellation and atomic publication. No query history, persistent index, deferred first keystroke or partial list.

**Acceptance.** Show a repeatable CPU reduction at native speed on the targeted workload. Keep completion, input responsiveness, publication and memory at least as good within noise. Compare ordered IDs, sibling groups, stars, paths, Unicode smart case, overlaps, image and ancestor matches, highlights and first-match destination against the baseline. Verify that pending rows cannot open. Check clearing, Archive isolation, Enter on a completed result, Escape and the next command.

Cover affected cases in `node-search-ranking.test.ts`, its property suite, `node-search.performance.test.ts`, `global-search-session.test.ts`, `global-search.spec.ts` and `image-search.spec.ts`. **High Risk** for scale-sensitive matching or shared state. Run the large-window, node-search and affected image or save performance cases.

## C. Vim motion through mixed rows

**Result.** The suspected slowdown is not confirmed, so the application is unchanged. At native speed held `j` and `k` cost 7.5–8.3 ms of process CPU per key on plain rows and 8.0–8.6 ms on mixed ones. `J`, `K` and 4× slowdown show no larger gap. Held keys, an immediate reversal, `J` and `K`, a narrow window after a resize and the first motion after Search all followed the route of single steps. Every painted frame showed one highlight, on the focused row and in view, and the page turned around only once, also before the images had loaded. `mixed-row-motion.spec.ts` keeps these checks, and `observeVerticalMotion` now records rich text and images too. Manual scrolling during a pending reveal was not repeated here. `viewport-reveal.test.ts` covers it.

**Combined check.** The same spec edits a note among 100,000, refines a query during the save, leaves Search and moves through mixed rows. The final row and text survive reopening. Two runs each took 811–828 ms of process CPU per round at `fc8d1c03` and 770–796 ms after the three tasks. Three later runs of the same result took 781–838 ms, so this scenario does not prove a gain. The share of each step was not measured. The application mutation shard scores 95.99%, above its 93% gate, with `node-search.ts` at 92.87%.

**Evidence.** In 3.5.2, repeated `j` and `k` on short plain rows used about 7.6–7.7 ms of combined process CPU per key. The large-window test starts these keys at column zero. Its nonzero-column case uses `J` and `K`. The 50,000-character plain text entry case is a separate stress test. A slowdown when alternating real row types remains unconfirmed.

**Trace.** Read [motions §20.2.9](../docs/product/vim.md#2029-motions-and-undo), [reveal §20.8](../docs/product/interaction.md#208-keeping-the-selection-in-view), [Vim architecture](../docs/architecture/vim.md) and [list rendering](../docs/architecture/list-rendering.md). Follow `src/renderer/vim-vertical-navigation.ts`, `vim-caret-transition.ts`, `editor-dom.ts`, `use-node-input-bindings.ts`, `active-line-highlight.ts`, `NodeList.tsx` and `viewport-reveal.ts`. Keep the existing caret authority.

1. Build a repeatable outline with short and empty rows, soft wraps, hard breaks, links, expanded children, a row with both text and an image, and an image-only row. Use the `solidPng` fixture pattern in `perf/electron/search-image-excerpts.spec.ts` for realistic image heights. `seedAttachmentFiles` only writes one-pixel images. Compare the same route on plain rows. Start midway across a line, hold `j`, reverse with `k` during scrolling, then compare `J` and `K` with ten single steps. Repeat after resize and after returning from Search. Include a narrow window where text wraps more often.
2. Use `sendVerticalBurst` in `perf/electron/vertical-burst.ts` to send repeats from the main process without waiting for each render. Its companion `observeVerticalMotion` records caret offsets only for textareas. Extend the test observation for rich selection and the active image, with an independent expected route. Record each delivered key and destination, including same-node movement. Inspect actual frames near mixed boundaries, late image load and direction reversal. Compare fixed and scrolling viewports. Isolate focus, text measurement, style/layout, row mounting and reveal before optimizing. Earlier overscan batching and extra compositor layers failed to show reliable gains.
3. Check that a short line clamps the caret and the next long line restores its horizontal position. From the last text line, `j` enters the image and `k` restores the saved position. Downward exit into the next text starts at zero and resets the desired column. Verify one active caret, the correct line highlight, manual scroll canceling a pending reveal, then an edit and undo.

**Acceptance.** Improve a reproduced stall, incorrect frame or CPU cost without skipped steps, wrong focus, scroll jumps or regressions on plain text. Complete the [caret matrix](../docs/DEVELOPMENT.md#navigation-and-caret-changes) and check [Vim conformance](../docs/VIM_CONFORMANCE.md). Start with `vim-vertical-navigation-rows.test.ts`, `visual-line-motion.property.test.ts`, `vim-wrapped-lines.browser.test.tsx`, `vim-image-navigation.browser.test.tsx` and Electron `vim-line-scroll.spec.ts`, `vim-image-caret.spec.ts` and `selection-interruptions.spec.ts`. **High Risk** for shared motion, windowing or scale-sensitive changes. Run the large-window, vertical-repeat, long-row-navigation and affected scrolling performance cases.

## Running and validating a task

Start from [AGENTS.md](../AGENTS.md), Git status, this table and any `WORKING_PLAN.md`. Preserve unrelated work. Read the nested instructions for each affected directory. Record the current baseline with `npm run validation:snapshot`. Use [the defect workflow](../docs/AGENT_WORKFLOW.md#defect-first-workflow) for confirmed defects, including `npm run fix:history` for a reported defect. Inventory affected behavior and coverage before edits.

Use real, visible Electron with [isolated fixtures](../perf/electron/fixtures.ts) and synthetic data. Adapt the committed specs and record retained scenarios through `perf/results.ts`. Run the relevant starting command from the repository root. These correspond to A, B and C in order.

```sh
npm run test:perf -- perf/electron/save-responsiveness.spec.ts perf/electron/state.spec.ts
npm run test:perf -- perf/electron/large-window.spec.ts perf/electron/node-search.spec.ts --grep 'Search|search|query|multiline result'
npm run test:perf -- perf/electron/large-window.spec.ts perf/electron/vertical-repeat.spec.ts perf/electron/long-row-navigation.spec.ts --grep 'Vim'
```

These commands exercise existing controls. Add the new cases to each selection and verify they ran. Use the Mac's largest work area and the 1920 × 1200 layout in `inLargeWindow` at native scale. Record actual and emulated dimensions, scale, power, refresh rate and background load. Compare repeated runs in alternating order on the same Mac. Separate first use, warm repeats and pauses. Use `processCpu` in the large-window spec as the reference for main, renderer and GPU process CPU at native speed. Keep the same process IDs within a sample and check for deferred work after the last key. Treat 4× renderer throttling as a stress condition only. Record sample counts, median, range and tails where supported. Two animation frames measure scheduling. Inspect visible feedback separately. Keep heavy tracing out of timing runs.

Follow [risk-based validation](../docs/DEVELOPMENT.md#risk-based-validation) and [review requirements](../docs/AGENT_WORKFLOW.md#13-completion-criteria). Run suites serially. High Risk requires `npm run check`, `npm run test:e2e`, `npm run test:e2e -- --config=config/testing/playwright.system.config.ts` on a free Mac, and `npm run audit`. Preserve unit, property, contract and real boundary coverage. Use `npm run test:performance` for affected timing guards. Follow [Development §12](../docs/DEVELOPMENT.md#12-testing-strategy) for whole-file mutation checks and baseline survivors. Include affected smoke and memory cases. Request independent review for High Risk or shared state and product verification for affected cross-state or High Risk user-visible work. Use the tier for the actual diff if narrower. Inspect real Electron screenshots for any pixel change.

Keep evidence of commands, inputs, failures, before/after measurements and limits. Rerun invalidated checks only. Update the linked architecture sections for retained changes. In each task commit update this plan with findings, remaining budget and the next action. Keep the index in sync. Compare the combined result with the original baseline. After an edit, refine Search during a save, dismiss it with Escape and immediately move through mixed rows. Verify the final selection and saved data after reopening. Once all three tasks are done, retain this plan and its index row as `Awaiting owner acceptance`.

## Owner involvement

The owner chooses full or named-task implementation in the next session. No product decisions are pending. The Mac, visible Electron, Chrome, system checks and offline Linux image worked during 3.5.2 preparation. Confirm availability for the new session. A missing free desktop blocks visible or system checks. System checks use visible windows, the system clipboard and a global shortcut. If needed, arrange a time when the desktop is free for these checks. Only the owner can prepare a missing or stale Linux image with `make setup`.

| When | Owner check | Expected result |
| --- | --- | --- |
| Before commit, only if B or C changes input handling | Use the physical keyboard in `npm run dev` for the affected query, held keys and immediate reversal | Correct keys, focus, mode and selection, including native repeat |
| After all three tasks | Review the delivered revision and limits. Try editing then moving after a pause, refining and dismissing Search, and reversing through mixed rows | Confirm the result and that no tasks remain in this review |

Expect no pre-commit manual checks on the intended paths. Allow one possible keyboard round per affected task. Rendering scale changes are outside scope and would require the separate Retina check. One final acceptance round covers all three scenarios and is separate from implementation approval.
