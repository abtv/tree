# Search and Vim responsiveness follow-up

Status: Awaiting owner acceptance

The owner authorized all three recommendations from the 2026-12-26 review of Tree 3.5.1. This is the complete review list. Start at `57381d61` and use Codex independently for at most three hours, until 20:17:04 UTC on 2026-12-26. Commit validated work locally. Do not push, change process priority, alter data or revise product behavior. Look for realistic edge cases within these paths. The owner will inspect the result on return.

## Boundaries

Preserve [the product priorities](../docs/product/overview.md), [Search](../docs/product/search.md), [Vim](../docs/product/vim.md), [viewport and interaction rules](../docs/product/interaction.md) and [responsiveness](../docs/product/non-functional.md). No new product choices or unresolved requirement gaps. Reversible measurement and implementation choices are delegated. Changes to compatibility, storage, process boundaries, input semantics or significant tradeoffs remain reserved. Use [the project checks](../docs/DEVELOPMENT.md#risk-based-validation), the [review rules](../docs/AGENT_WORKFLOW.md#13-completion-criteria) and [the performance skill](../.agents/skills/improve-perceived-performance/SKILL.md).

## Tasks

| ID | Outcome and expected files | Depends on | Acceptance evidence and validation | Status |
| --- | --- | --- | --- | --- |
| S1 | Reduce first empty Search cost. Investigate `src/application/starred-nodes.ts`, related tests and [Search architecture](../docs/architecture/search.md). Check the popup and derived document index only where measurement warrants it. | 3.5.1 | Compare first, warm and after-edit openings on large live documents. Guard current paths, stars, focus, cancellation and Archive isolation. High Risk for scale-sensitive state. Include changed-module mutation coverage and Search performance. | Done |
| S2 | Reduce CPU and forced layout on ordinary and ten-step vertical motions. Investigate `src/renderer/editor-dom.ts`, `vim-vertical-navigation.ts`, their tests and [Vim architecture](../docs/architecture/vim.md). | S1 checkpoint | Compare processing, layout, CPU and timely feedback under repeat at normal and reduced renderer speed. Keep exact focus, wrapping, visible character, images, desired column, reversals and manual scroll behavior. High Risk if shared state changes, otherwise Moderate. Run the affected Vim, scrolling and editing guards and inspect visible Electron. | Done |
| S3 | Guard first opening, large-window navigation and constrained renderer performance in `perf/electron/node-search.spec.ts`, `vertical-repeat.spec.ts` or adjacent focused specs. | S1, S2 | Verify real input and destination, current renderer dimensions, bounded latency and cleanup. Exercise controls to show sensitivity. Keep thresholds with the performance suite. Low Risk for isolated tests, use the higher tier for shared fixtures. Run `npm run check` and the affected performance suite. | Done |

Next task: Owner acceptance. Check the first Search, an edited star and held Vim motion from a nonzero column on the delivered revision. Confirm acceptance of the result and whether any tasks remain from the reviewed list. Only then retire this plan and its index entry.

## Decisions

S1 prepares the live star order on demand, shares only the IDs across content edits and resolves current labels and paths when Search needs them. A star toggle invalidates that order without discarding the parent index. Structural edits discard both. This avoids per-leaf cache entries, keeps launch and closed-popup edits independent of Search traversal, and preserves the current document and Archive boundary.

Checking the first key after opening Search exposed a related S1 cost. For a single term, one scan now keeps both the earliest text match for navigation and the best word boundary for ranking. The original phrase path remains for multiple words. Canceled queries, image matches and ordering retain their existing rules. See [Search matching](../docs/architecture/search.md).

S2 keeps the existing Vim transitions and sticky viewport. It verifies an incoming column, measures adjacent one-line notes together on demand, reuses a DOM range and keeps the active row above adjacent text during Normal navigation. Textarea value ranges reduced synchronous layout but increased the cost of later row removal, so they were discarded. See [Vim navigation](../docs/architecture/vim.md) and [active-line rendering](../docs/architecture/list-rendering.md).

S3 adds large-window Electron checks for the first Search and for scrolling with held Vim keys. The suite verifies the first frame of the starred list after an edit, the precise caret after every movement and the return to the starting row. It measures renderer layout, event latency and native-speed process CPU. Renderer throttling approximates a slow renderer only. The desktop bounds stay within the display work area while Chromium emulates a larger layout at the native scale. See [the large-window scenarios](../perf/electron/large-window.spec.ts) and the [shared vertical input action](../perf/electron/vertical-burst.ts).

## Owner involvement

Three substantive tasks, authorized together. Limit repairs to the remaining time and follow the two-attempt escalation rule for an unchanged blocker. No additional work beyond that time is authorized. No pre-commit owner checks expected, since the input handling, rendering scale and shortcuts are to remain unchanged. Automated checks use the available Mac desktop, macOS Chrome, Electron and the prepared Linux image. A native-input or scale change would require a separate owner check and is outside this plan. One final owner round after delivery covers acceptance of the reviewed result and confirmation that no follow-up tasks remain. Reserve plan retirement alone for that confirmation. Approval of this work does not close the review.
