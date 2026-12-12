---
name: improve-perceived-performance
description: Diagnose keyboard lag, flicker, uneven frames and unstable caret or scrolling in Electron and React. Use for perceived responsiveness.
---

# Improve perceived performance

Judge time to correct, stable, visible feedback and continuity through the interaction. Preserve input, focus, accessibility, selection, viewport position and data durability.

## Authority follows the request

Loading this skill grants no additional permissions. Apply the owner's scope, budget and review conditions.

- **Analysis** is the default for questions, discussion and investigation. Inspect code, tests, history and existing measurements. No writes, builds, new probes, running experiments or checkpoints. Explain the evidence, its limits and the smallest useful experiment. Do not claim a measured cause from inspection.
- **Experiment** requires an explicit request to measure or try a hypothesis. Use scoped reversible changes, diagnostic instrumentation, local builds and relevant checks only as needed. Preserve the baseline and useful evidence. On delivery undo your own experimental edits unless the owner asked to inspect them. A pause preserves unfinished work.
- **Optimization** requires an explicit request to improve or fix the behavior. It includes relevant experiments and allows retaining supported fixes within the requested behavior. Remove probes, cover demonstrated failures and complete the applicable validation, review and documentation. Report any outstanding checks.

Keep work uncommitted unless the owner explicitly authorizes a commit. Do not launch CI or push without separate authorization. Respect product and architecture decisions. In Tree use [Tree entry points](references/tree.md) for relevant owners, commands and checkpoint locations.

## Trace the interaction

Follow the reported sequence through input delivery, state publication, render and effects, layout, presentation and relevant background work. Identify who owns focus, selection, scrolling and saving. Check what existing tests actually measure. Separate first use, warm use and sustained bursts. For a broad request prioritize frequent or disruptive interactions and risky handoffs, including reversals and interrupted work.

Distinguish observed defects from inferred causes. For each promising cause identify its predicted effect, what would disprove it and the smallest comparison that isolates it. Fewer renders or shorter synchronous work alone do not establish better feedback.

## Measure only when authorized

Use the [measurement guide](references/measurement.md) for baselines, instrument selection and comparisons. Use synthetic data, isolated profiles and existing Node.js or TypeScript workflows. Do not add dependencies or permanent instrumentation. Confirm visual claims in real Electron and report unavailable evidence.

Accept improvements only when the intended interaction remains correct and the benefit survives measurement noise. Check the next input, save, view change and shutdown for displaced work. Assess interactive CPU, disk writes and retained memory at relevant scale. Compare combined changes to the original baseline.

## Stop and report

Honor any requested time limit across compaction and sessions. Reserve time for checks and cleanup. Stop when the scoped question is answered, the remaining hypotheses have low value, or further work is blocked. For broad work revisit unexplained delays and visual anomalies before stopping. For authorized work that may span sessions follow [pause and resume](references/continuation.md).

Report the recommendation, evidence and uncertainties. For measurements include before and after results, variability, rejected hypotheses, tradeoffs, verification limits and any retained changes. Identify what remains unmeasured or unfinished.
