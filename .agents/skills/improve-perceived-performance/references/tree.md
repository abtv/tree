# Tree entry points

Use these repository-relative hints for the selected interaction. For analysis use only the relevant read-only sources. Execution and checkpoints below apply only to authorized experiments and optimization.

## Owners and existing coverage

- `AGENTS.md` and relevant sections of `docs/AGENT_WORKFLOW.md` govern scope, experiments, defect reproduction, visual evidence, validation, and reviews. `docs/DEVELOPMENT.md` §§8–10 describe supported workflows and capability checks. Read nested instructions before working in their directories.
- `docs/PRODUCT.md` §22 owns performance commitments; `docs/ARCHITECTURE.md` §§8–9, 13, 16–19 describe rendering/state/persistence/process boundaries. Inspect only sections relevant to the chosen interaction.
- `src/renderer/App.tsx` subscribes to application state with `useSyncExternalStore`; `src/application/editor-store.ts` and its collaborators own application transitions. Follow actual publication and invalidation paths.
- `src/renderer/NodeInput.tsx` includes textarea and contenteditable paths. `use-node-input-bindings.ts`, `caret-projection-state.ts`, and `editor-dom.ts` govern input and caret mechanics. Plain/rich transitions deserve separate observation when relevant.
- `src/renderer/NodeList.tsx`, `node-list-layout.ts`, and `list-window.ts` lead to windowing and measured geometry. Follow save scheduling from `src/application/editor-save-scheduler.ts` into the current infrastructure and IPC owners.
- `perf/electron/` already covers typing, Vim, expansion, scrolling, saves, memory, and other interactions. `e2e/electron/` covers behavior and visual regressions; colocated unit/property tests cover rules and state transitions. Inspect assertions before declaring a gap.

## Reuse the harness, understand its endpoints

`perf/electron/fixtures.ts` provides synthetic seeds, isolated profiles, visible Electron launch, and owned teardown. `config/testing/perf.config.ts` owns execution configuration; `perf/results.ts` owns result recording and baseline comparison. Read `perf/AGENTS.md` and `perf/electron/AGENTS.md` before extending the suite. Keep existing metric definitions and budgets with their owners.

The typing spec records input-event-to-microtask and input-event-to-two-animation-frame timings. These do not include the entire physical-keyboard path or prove that correct pixels were presented. Its Playwright typing burst is not evidence of native held-key repeat, IME composition, or high-refresh behavior. Supplement measurements only where the question requires it; do not silently relabel or compare different endpoints.

On an Apple M4 a key sent after a pause of about half a second runs three to four times slower than the same key in a burst (measured 2026-12-14 and 2026-12-15). Send such keys from the Playwright main process with idle intervals between them. One run of `perf/electron/medium-list.spec.ts` right after a build failed its frame limit and passed three repeats on the same build. The cause was not established, so repeat a single failure before judging it.

The painted frames of a window come from `Page.startScreencast` in a CDP session. The macOS scroll bar fade and the caret blink change late in clean captures. A first-seen image fills its reserved box one or two frames after the text. Do not pass many frames to `app.evaluate` in one call. Two long captures on 2026-12-27 did, and the main process closed with SIGBUS in the `InspectorIo` thread, the debugging channel that Playwright uses. Packaged builds disable Node CLI inspection.

Select affected scenarios through `npm run test:perf -- <specs>`; a full Electron selection is `npm run test:perf -- --project=electron`. `electron` is the only performance project. Use supported host execution for Electron runs and keep performance runs serial and visible. Functional hidden-window tests do not replace visible evidence. Select validation by `docs/DEVELOPMENT.md` §9 and performance scope separately under workflow §10. Do not launch suites merely to inventory them.

Keep disposable probes and evidence in `.scratch/<task>/`, honoring existing fixture-owned profiles and required suite locations. Use Node.js/TypeScript if a missing capability warrants a probe. Preserve a reproducible baseline and evidence through uncommitted review or handoff; follow repository cleanup rules afterward.

When [Tree's working-plan criteria](../../../../AGENTS.md#8-plans-and-architecture-decisions) apply to authorized experiments or optimization, use `WORKING_PLAN.md` for recovery. Preserve unrelated task content. Identify the active investigation, link `.agents/skills/improve-perceived-performance/SKILL.md`, and state its next authorized action so repository bootstrap can recover it from an ordinary "continue". Follow workflow §§8 and 12 for an indexed initiative plan when applicable; link existing evidence instead of maintaining duplicate logs. Keep the checkpoint and evidence available while the investigation is paused, including when all changes remain uncommitted.

## Primary references for instrument selection

Consult only when needed, checking compatibility with the installed versions:

- [Interaction latency decomposition](https://web.dev/articles/optimize-inp): input delay, processing, and presentation; web thresholds are not Tree's acceptance criteria.
- [React Profiler](https://react.dev/reference/react/Profiler): rendering measurements and profiling-build overhead.
- [Electron contentTracing](https://www.electronjs.org/docs/latest/api/content-tracing): Chromium tracing across processes; discover supported categories and output format rather than assuming them.
