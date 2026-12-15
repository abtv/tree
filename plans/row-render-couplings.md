# Remaining row re-render couplings

Status: Deferred

On 2026-12-15 the Product Owner asked to record this work for later. Later that day the owner authorized I1 alone, in Claude Code, starting at `4766f183`, and asked to review the result before its commit. The owner stated no separate budget, so the allowance proposed below applied. No repair cycle was used. I1 is delivered. W1 is not authorized and no task is ready. A generic request to continue leaves this plan deferred.

**First task after activation** — W1, measure the mode switch in the browser build. Before starting, record the owner's authorization for W1, the agreed budget, the coding tool, the actual starting revision and the next task in this plan and the index. Check for intervening changes to the files named below since the I1 commit.

## Objective and starting evidence

Keep key handling inside a list proportional to the rows a key affects. Preserve appearance and editor behavior and move no work onto other actions.

Commit `fe7fc7fd` made the callbacks that every row receives read the selected node and the Vim mode when called. A move between text rows now renders two rows, and a mode change on a text row in the desktop editor renders none. `src/renderer/App.row-renders.test.tsx` guards both counts. On an Apple M4 at 60 Hz, with keys sent after a pause, the row-move handler went from 7.0 to 4.3 ms at 40 rows and from 8.5 to 6.0 ms at 99 rows. A windowed list of 300 rows did not change. The time from key to frame fell by about 3 ms at 40 and 99 rows, which is not visible by itself.

I1 removed the first of two couplings in `src/renderer/App.tsx` that gave every mounted row a new `renderInput` prop. `activeImageId` is derived from the selected node, the Vim mode and `imageCaretNodeId`, and `renderInput` depended on it. `NodeList` now gives each row its own image-caret boolean, which the row passes to `renderInput`. A row move onto or off an image row renders the two rows that lose and gain focus. A mode change on an image-only row and a caret move between the text and the image of one row render that row alone.

I1 was measured on the same machine in a list with one image-only row, with each key sent after a pause of 0.5 to 0.9 s and 40 keys per case. The median row-move handler across the image row went from 7.2 to 5.9 ms at 40 rows and from 10.3 to 6.1 ms at 99 rows. The same moves between text rows were the control and stayed at 6.3 ms at 40 rows and at 6.7 and 6.5 ms at 99 rows. The median time from key to the second animation frame changed by less than 2 ms, so the gain is not visible by itself. A temporary probe in `perf/electron/` took these numbers and was removed after the comparison.

One coupling remains. [List rendering §8.4.1](../docs/architecture/list-rendering.md#841-windowing-and-row-mounting) records it. It follows from the dependency list of `renderInput` and was confirmed in review. It has no measured render count or timing yet.

- **Deferred rich editing in the browser build.** `src/web/main.tsx` passes `deferRichEditing`. `richEditingEnabled` then changes on each switch between Normal and Insert or Replace, and `renderInput` depends on it. [Overview §2.2](../docs/architecture/overview.md#22-browser-deferred-rich-editing) requires every mounted input to change its `contenteditable` attribute on that switch, so the inputs must update. The desktop editor is not affected.

## Proposed work

Two working tasks, of which I1 is done, and up to four repair cycles. None used. A cycle is one repair and its invalidated checks. Stop after two unsuccessful repairs of the same blocker without new evidence. Two working tasks stay below the final owner acceptance threshold. Apply [workflow §8](../docs/AGENT_WORKFLOW.md#8-plans-and-architecture-decisions), [tests §9](../docs/AGENT_WORKFLOW.md#9-tests) and the [risk matrix](../docs/DEVELOPMENT.md#risk-based-validation). Update this plan in each task commit. Requirements: [Product §22.1 and §22.2](../docs/product/non-functional.md#22-non-functional-requirements).

| ID | Work and expected files | Depends on | Acceptance evidence and validation tier | Status |
| --- | --- | --- | --- | --- |
| I1 | Give the image-caret state only to the rows it concerns. Expected files: `src/renderer/App.tsx`, `src/renderer/NodeList.tsx`, `src/renderer/NodeRow.tsx`, `src/renderer/App.row-renders.test.tsx` and the paragraph in `docs/architecture/list-rendering.md` §8.4.1. | Explicit activation | New cases in `src/renderer/App.row-renders.test.tsx` fail before the change and pass after it: a row move onto and off an image row renders only the rows that lose and gain focus, and a mode change on an image-only row renders only that row. The existing text-row cases keep their counts. Moderate Risk with shared interaction infrastructure: `npm run check`, the full `npm run test:e2e` including `e2e/electron/vim-image-caret.spec.ts`, `perf/electron/medium-list.spec.ts` and an independent review. All passed on 2026-12-15: three new cases, 436 Electron cases and a review with no finding in code or tests. | Done |
| W1 | Measure the mode switch in the browser build, then decide. Expected files for a change: `src/renderer/App.tsx`, `src/renderer/NodeInput.tsx`, a browser-mode render-count test beside `src/renderer/App.row-renders.test.tsx`, `docs/architecture/overview.md` §2.2 and `docs/architecture/list-rendering.md` §8.4.1. | I1 | Render counts and handler time for Normal to Insert and back at 40 and 99 rows with `deferRichEditing`. Change the code only if the switch costs more than the rows it must update and the fix keeps every mounted input's `contenteditable` behavior. A measured decision to keep the current code is a valid result and is recorded in the two architecture sections. Minimal for a report. Moderate Risk as for I1 for a code change, plus the browser build's own tests. | Planned |

The owner authorized I1 alone, so W1 stays planned.

## Notes for the implementing session

**Render counts.** `NodeRow` is memoized and `NodeInput` renders whenever its row does, so the count of rendered inputs equals the count of rendered rows. The render-count test replaces `./NodeInput` with a wrapper that records `props.node.id` per render. Use synthetic attachment data.

**W1.** Narrowing native editing to the focused row is a behavior change, because a pointer press on another row during Insert must still place a native caret there. That choice is reserved for the Product Owner. Options that keep behavior deliver the flag to `NodeInput` without changing `renderInput`, so rows skip their own render while inputs still update.

**Measurement.** After a pause the performance cores of an Apple M4 run three to four times slower, and a busy thread, a profiler or a wide trace hides the effect. Send keys from the Playwright main process after an idle interval and compare the same build before and after. Run E2E and performance suites serially with no other test command on the machine. One run of `perf/electron/medium-list.spec.ts` right after a build failed its frame limit during the delivered change and passed three of three repeats on the same build. The cause was not established, so repeat a single failure before judging it.

## Owner involvement

| Task | Check or action | Rounds |
| --- | --- | --- |
| Activation | Authorize W1 and agree the budget and coding tool. | One |
| I1 | The owner asked to review the result before its commit. | One |
| W1 | Decide only if the measured result calls for a behavior change in the browser build. | At most one |

Working-task count: two. No final acceptance round applies. No unresolved capability is known.
