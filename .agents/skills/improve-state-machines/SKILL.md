---
name: improve-state-machines
description: Investigate implicit states, transitions and lifecycle races across flags, callbacks or asynchronous owners. Use for state-model audits.
---

# Improve state machines

Reconstruct the behavior before recommending an explicit model. An audit authorizes analysis and proposals only. Return findings in the conversation. Do not modify files, install dependencies, fix discovered defects, stage or commit. Use permitted focused checks only when the request allows them and the result would settle a material uncertainty.

## Bound the investigation

Respect the requested scope and time. Defaults are all repository areas and **at most 15 minutes per run**, including orientation, checks and reporting. Establish the Git snapshot, relevant local changes and deadline. Check elapsed time between batches and before checks. Reserve time to report. Compaction does not restart the clock. Flag an unavailable clock, overrun or incomplete check. Stop when the question is answered, the owner stops the run or time runs out.

For a narrow request follow only the dependencies needed to establish the behavior. For a broad audit map key user actions, background jobs and resource lifetimes, then prioritize consequential interactions. In Tree use [architecture](../../../docs/ARCHITECTURE.md) to find owners and [product requirements](../../../docs/PRODUCT.md) for expected behavior. [ADR 0014](../../../docs/decisions/0014-single-owner-for-renderer-interaction-state.md) applies specifically to renderer interaction ownership.

## Find the hidden history

Ask when the same event means different things because of earlier events. Trace commands through producers, subscribers, adapters and cleanup. Work backward from consequential effects such as accepting a result, writing data, releasing a resource or restoring focus. A nullable field, a set of flags or an existing reducer alone establishes little.

For credible candidates, reconstruct the smallest reachable sequence. Identify the authoritative owner, independent dimensions, phase-specific data, trigger, prior state, guard, transition and effects. Include initialization, completion, failure, interruption and disposal as applicable. Check invariants at observable intermediate states. A type allowing an invalid combination does not prove that execution reaches it.

For delayed effects, replacement or overlapping requests use [ordering and recovery](references/ordering.md). Check existing defenses in code, contracts and tests. Distinguish an executed reproduction from a possible interleaving. State which missing observation would confirm or refute it.

## Compare representations

Prefer deriving redundant state or consolidating ownership when sufficient. Consider a discriminated union for exclusive phases with different data, a pure reducer for scattered transitions or a dedicated machine only when hierarchy, concurrency or protocol complexity justifies it. Keep independent dimensions separate. Compare against the unchanged design and the smallest local fix.

Assign transitions to the layer that owns the behavior. Keep effects in adapters and identify who returns completion events. Map existing sequences to proposed states, preserving side-effect order, recovery, contracts and stored formats. Separate defect corrections from behavior-preserving changes. Flag reserved decisions and any CPU, memory or disk tradeoff.

## Report

Rank supported findings by consequence, evidence, coordination removed and migration risk. Group common causes. Show the relevant files and symbols, a concrete sequence or invariant, existing safeguards, the smallest useful state sketch and a test that would distinguish the alternatives. Include real boundary evidence when needed. Name worthwhile areas to leave unchanged. Report coverage, uncertainty, elapsed time and the next useful step without implying exhaustive review or starting implementation.
