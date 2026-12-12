---
name: improve-architecture
description: Audit Tree architecture for recurring change costs, unclear ownership and boundary drift. Use for design reviews, not routine edits.
---

# Improve architecture

Identify the smallest behavior-preserving change that would remove a demonstrated cost. Report recommendations in the conversation. An audit grants no edits, dependency changes, staging or commits, even when you find a confirmed defect.

## Scope and evidence

Default to the whole repository and **at most 15 minutes**, including the report. Honor a narrower target or different time limit. Record the Git snapshot and relevant local changes. Set the deadline once, check the clock between batches and reserve reporting time. Compaction does not reset the clock. Report unverifiable limits or incomplete coverage. Stop early when the question is answered.

Use [architecture](../../../docs/ARCHITECTURE.md) to locate owners and [product requirements](../../../docs/PRODUCT.md) to identify behavior to preserve. Use the [glossary](../../../docs/GLOSSARY.md) and relevant [decisions](../../../docs/decisions/README.md) to check intent. Follow other areas only to explain the selected boundary.

Start from evidence of costly changes. Look for repeated cross-layer edits, clusters of related fixes and churn after a feature settled. Use scoped Git history and, for repeated fixes, `npm run fix:history` with production paths. State the history window and paths. Account for renames, broad commits and new code. History identifies candidates. Confirm what actually makes the next change expensive or risky in code, tests or review evidence.

## Evaluate a candidate

Choose the relevant questions from [design checks](references/design.md) for a suspected coupling, duplicated rule, dependency, contract or resource cost. Trace a representative change through actual callers. Verify cited architecture claims against the named symbols. Report drift with both locations and the evidence for which side is stale.

Challenge the proposal with the strongest existing defense, such as a guard, deliberate platform difference or rejected alternative. Compare leaving things alone, a local correction and a structural change. Respect [layering and invariants](../../../docs/architecture/overview.md) and reserved decisions. If new evidence challenges an ADR, identify the changed premise and the decision the owner would need to revisit.

Keep detailed transition analysis, measurement experiments and documentation fixes separate. Name a follow-up only when it would resolve an important uncertainty. Do not start it automatically.

## Result

Rank findings by evidence, recurring cost removed and regression risk. Combine common causes. Give a concrete example, the affected owners, proposed responsibility change and smallest safe migration with tests and affected requirements. Mention documentation, glossary or decision changes where relevant. Distinguish verified facts from inference. State actual scope, exclusions, elapsed time and the next useful decision. Recommend no change when the evidence or benefit is insufficient.
