# Vim motion, Search publication and idle input

Status: Awaiting owner acceptance

The owner approved these three recommendations together on 2026-12-26, after the first responsiveness review. This is the entire new review list. Work independently in Codex from `ac2de535` for at most two hours, until 22:34 UTC on 2026-12-26. Local commits only. The earlier review has a separate acceptance decision.

## Scope

Improve regular interaction under [the product principles](../docs/product/overview.md), [Vim](../docs/product/vim.md), [interaction](../docs/product/interaction.md), [Search](../docs/product/search.md) and [performance requirements](../docs/product/non-functional.md). Measure on the owner's Mac with isolated data. Preserve current meaning, presentation, viewport, selection, file behavior and power policy. Reversible local measurement and optimization decisions are delegated. Product changes, compatibility, process boundaries, persistence and substantial tradeoffs remain reserved. No unresolved product choices.

## Tasks

| ID | Outcome and candidate owners | Depends on | Evidence and checks | Status |
| --- | --- | --- | --- | --- |
| V | Reduce CPU per ordinary held Vim movement. Inspect `src/renderer/NodeList.tsx`, `styles.css`, row inputs and related tests, [list rendering](../docs/architecture/list-rendering.md). | Baseline | Compare CPU and frame timing, scrolling and fixed viewports, reversal, focus, text geometry and visible output in Electron. Moderate for isolated renderer work, High Risk for shared or scale-sensitive state. Include navigation and scrolling performance checks. | Done |
| S | Reduce the interruption while Search publishes a large completed list. Inspect `src/application/node-search.ts`, `src/renderer/global-search-session.ts`, the result list and their tests, [Search architecture](../docs/architecture/search.md). | Baseline | Compare real completed results, frame gaps and CPU, interruptions, order, highlights and immediate next actions. High Risk for scale-sensitive state. Run matching, Search performance and changed-module mutation checks as applicable. | Done |
| I | Check the first movement after idle and focus return. Inspect `src/renderer/use-node-input-bindings.ts`, relevant input and viewport owners, `perf/electron/large-window.spec.ts` or adjacent focused tests. | V | Distinguish input delay, first handler, feedback and repeats. Compare short pauses, a minute and focus return with correct caret, viewport and next action. Moderate for isolated renderer work, High Risk for shared state or platform changes. | Done |

Next task: confirm the result and that no tasks remain from this review. Check a scrolled Top level list after hiding and returning to the app, movement into a wrapped note and interruption of broad Search. Only plan and index retirement follows acceptance.

Use the [performance skill](../.agents/skills/improve-perceived-performance/SKILL.md), [risk matrix](../docs/DEVELOPMENT.md#risk-based-validation) and [review policy](../docs/AGENT_WORKFLOW.md#13-completion-criteria). Keep a change only if measured benefits survive noise and correct feedback, resource use and persistence are preserved. An investigation can conclude without a runtime change when evidence rules it out. Low Risk for isolated tests, Minimal for documentation alone.

## Owner involvement

Three substantive tasks. Follow the two unsuccessful repairs rule for an unchanged blocker within this time limit. The owner is away. No extension is authorized. Automated verification uses macOS Chrome, real Electron, system and Linux checks where applicable. No native keyboard handling or display-scale change is planned, so no owner checks before commit. One separate final owner round covers acceptance of this batch and confirmation of no further tasks. Keep this plan and the index until that confirmation. Only plan retirement belongs to the subsequent closure step.
