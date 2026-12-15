# Remaining row re-render couplings

Status: Deferred

On 2026-12-15 the Product Owner asked to record this work for later. Only this document and its index entry are authorized. No task is ready. A generic request to continue leaves this plan deferred.

**First task after activation** — I1, stop the image caret from rendering every mounted row. Before starting, record the owner's authorization for I1 alone or for both tasks, the agreed budget, the coding tool, the actual starting revision and the next task in this plan and the index. Check for intervening changes to the files named below since the planning reference `fe7fc7fd`.

## Objective and starting evidence

Keep key handling inside a list proportional to the rows a key affects. Preserve appearance and editor behavior and move no work onto other actions.

Commit `fe7fc7fd` made the callbacks that every row receives read the selected node and the Vim mode when called. A move between text rows now renders two rows, and a mode change on a text row in the desktop editor renders none. `src/renderer/App.row-renders.test.tsx` guards both counts. On an Apple M4 at 60 Hz, with keys sent after a pause, the row-move handler went from 7.0 to 4.3 ms at 40 rows and from 8.5 to 6.0 ms at 99 rows. A windowed list of 300 rows did not change. The time from key to frame fell by about 3 ms at 40 and 99 rows, which is not visible by itself.

Two couplings in `src/renderer/App.tsx` still give every mounted row a new `renderInput` prop. [List rendering §8.4.1](../docs/architecture/list-rendering.md#841-windowing-and-row-mounting) records both. Both follow from the dependency list of `renderInput` and were confirmed in review. Neither has a measured render count or timing yet.

- **Image caret.** `activeImageId` is derived from the selected node, the Vim mode and `imageCaretNodeId`. `isImageCaretActive` depends on it and `renderInput` depends on `isImageCaretActive`. Every mounted row therefore renders when the image caret appears, moves or disappears: a row move onto or off an image row, a mode change on an image row, and a caret move between the text and the image of one row.
- **Deferred rich editing in the browser build.** `src/web/main.tsx` passes `deferRichEditing`. `richEditingEnabled` then changes on each switch between Normal and Insert or Replace, and `renderInput` depends on it. [Overview §2.2](../docs/architecture/overview.md#22-browser-deferred-rich-editing) requires every mounted input to change its `contenteditable` attribute on that switch, so the inputs must update. The desktop editor is not affected.

The expected gain of I1 is of the same order as the delivered change, a few milliseconds of handler time after a pause in lists of up to about 100 rows. Treat it as a hypothesis until measured.

## Proposed work

Two working tasks and up to four repair cycles. None used. A cycle is one repair and its invalidated checks. Stop after two unsuccessful repairs of the same blocker without new evidence. Two working tasks stay below the final owner acceptance threshold. Apply [workflow §8](../docs/AGENT_WORKFLOW.md#8-plans-and-architecture-decisions), [tests §9](../docs/AGENT_WORKFLOW.md#9-tests) and the [risk matrix](../docs/DEVELOPMENT.md#risk-based-validation). Update this plan in each task commit. Requirements: [Product §22.1 and §22.2](../docs/product/non-functional.md#22-non-functional-requirements).

| ID | Work and expected files | Depends on | Acceptance evidence and validation tier | Status |
| --- | --- | --- | --- | --- |
| I1 | Give the image-caret state only to the rows it concerns. Expected files: `src/renderer/App.tsx`, `src/renderer/NodeList.tsx`, `src/renderer/NodeRow.tsx`, `src/renderer/App.row-renders.test.tsx` and the paragraph in `docs/architecture/list-rendering.md` §8.4.1. | Explicit activation | New cases in `src/renderer/App.row-renders.test.tsx` fail before the change and pass after it: a row move onto and off an image row renders only the rows that lose and gain focus, and a mode change on an image-only row renders only that row. The existing text-row cases keep their counts. Moderate Risk with shared interaction infrastructure: `npm run check`, the full `npm run test:e2e` including `e2e/electron/vim-image-caret.spec.ts`, `perf/electron/medium-list.spec.ts` and an independent review. | Planned |
| W1 | Measure the mode switch in the browser build, then decide. Expected files for a change: `src/renderer/App.tsx`, `src/renderer/NodeInput.tsx`, a browser-mode render-count test beside `src/renderer/App.row-renders.test.tsx`, `docs/architecture/overview.md` §2.2 and `docs/architecture/list-rendering.md` §8.4.1. | I1 | Render counts and handler time for Normal to Insert and back at 40 and 99 rows with `deferRichEditing`. Change the code only if the switch costs more than the rows it must update and the fix keeps every mounted input's `contenteditable` behavior. A measured decision to keep the current code is a valid result and is recorded in the two architecture sections. Minimal for a report. Moderate Risk as for I1 for a code change, plus the browser build's own tests. | Planned |

Follow the listed order. If the owner authorizes I1 alone, W1 stays planned.

## Notes for the implementing session

**I1.** Run `npm run fix:history` first. A possible shape: `App` passes the active image node ID to `NodeList`, each row receives its own boolean, and `renderInput` takes that boolean as an argument, so `isImageCaretActive` leaves the dependency list of `renderInput`. The current-parent input in `App.tsx` also reads `isImageCaretActive` and is not a row. `NodeRow` is memoized and `NodeInput` renders whenever its row does, so the count of rendered inputs equals the count of rendered rows. The render-count test replaces `./NodeInput` with a wrapper that records `props.node.id` per render. Use synthetic attachment data. Confirm that no row relied on the full re-render to refresh its image caret, including after the caret leaves a row through a pointer selection.

**W1.** Narrowing native editing to the focused row is a behavior change, because a pointer press on another row during Insert must still place a native caret there. That choice is reserved for the Product Owner. Options that keep behavior deliver the flag to `NodeInput` without changing `renderInput`, so rows skip their own render while inputs still update.

**Measurement.** After a pause the performance cores of an Apple M4 run three to four times slower, and a busy thread, a profiler or a wide trace hides the effect. Send keys from the Playwright main process after an idle interval and compare the same build before and after. Run E2E and performance suites serially with no other test command on the machine. One run of `perf/electron/medium-list.spec.ts` right after a build failed its frame limit during the delivered change and passed three of three repeats on the same build. The cause was not established, so repeat a single failure before judging it.

## Owner involvement

| Task | Check or action | Rounds |
| --- | --- | --- |
| Activation | Authorize I1 alone or both tasks and agree the budget and coding tool. | One |
| I1 | None required. A keyboard check of moves across image rows is optional. | None |
| W1 | Decide only if the measured result calls for a behavior change in the browser build. | At most one |

Working-task count: two. No final acceptance round applies. No unresolved capability is known.
