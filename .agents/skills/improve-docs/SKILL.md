---
name: improve-docs
description: Audit or reconcile Tree Markdown across a change or the whole repository. Use only on explicit invocation.
---

# Improve docs

An audit or review is read-only. A request to fix or reconcile authorizes unambiguous documentation edits only. **Do not stage or commit without explicit approval of the reviewed result.** Keep that condition across continuations. Follow [Tree's documentation rules](../../../docs/AGENT_WORKFLOW.md#11-documentation).

## Choose the scope

- **Incremental** by default. Use the requested files, change or revision range. Otherwise inspect staged, unstaged and nonignored untracked changes. Trace affected claims to their sources and follow inbound links, examples, commands and cross-references. Include documentation affected by changed code or configuration. If the tree is clean and no target is identifiable, report that and ask for a scope.
- **Full** when the owner requests a complete audit. Inventory and read all repository-authored Markdown, including tracked and nonignored untracked files, hidden skills, nested instructions, plans and decisions. Account for exclusions such as dependencies, generated output, scratch and Git internals. Apply the [source restrictions](../../../AGENTS.md#2-source-of-truth) to open questions. Record any exclusions. Stay inside the repository. Search helps locate claims but cannot establish full coverage.

Use the requested budget or **30 minutes per run**, including checks and reporting. Set a deadline from the clock, reserve time for validation and never reset the deadline on compaction. For work that permits file changes, save scope, baseline, reviewed and pending paths, exclusions, decisions, changes, checks and next action under `.scratch/tree-docs-consistency/` for unfinished work or review. For a read-only audit report remaining work in the conversation. On explicit continuation start a fresh bounded run from that queue, preserving unrelated work and rechecking changed inputs. Never silently expand the scope.

## Resolve discrepancies

Compare the owning requirement, architecture or decision with actual code, tests, scripts and configuration. Distinguish current rules, historical records and proposals. Check names, terminology, examples, links including anchors, duplication, missing qualifications and unsupported guarantees. A passing test establishes only the behavior it exercises.

In a read-only audit, report discrepancies. When edits are authorized, fix clear drift in descriptive text and verify related references. Preserve product intent, security commitments, historical decisions, owner disagreement and deferred work. Report possible code defects separately. Leave ambiguous claims, major restructuring, deletion, moves and renames for the owner. Never execute a publishing, installation, destructive or release command to check a claim.

## Finish the run

Keep working on independent areas when one is blocked. Group questions with evidence and recommendations at the end. Interrupt early only if all safe work is blocked or a mandatory permission or decision cannot wait. Use approved checks that fit the remaining time. Preserve incomplete work and report partial coverage when time runs out.

For edits, inspect the complete diff and run the [applicable checks](../../../docs/DEVELOPMENT.md#risk-based-validation). Report scope, corrections, gaps, validation and uncommitted changes concisely in the owner's language. Ask for commit approval only for a validated result or independent subset. Recheck the diff before staging only the approved changes. Substantive feedback requires fresh review and approval.
