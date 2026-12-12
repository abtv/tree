# Shared skill review

The owner authorized the six skill revisions from the 2026-12-12 review of `da42c79e` in Codex. The owner reserved real invocation and behavior trials for later. Do not launch either client for evaluation. Keep this batch separate from the earlier agent workflow review. Preserve the existing skill names, shared Claude links, role and shell permissions, time limits, user data and explicit commit gates.

| Task | Scope and files | Acceptance evidence | Status |
| --- | --- | --- | --- |
| S1 | Align explicit invocation in `.claude/settings.json` and `.agents/skills/{prototype,improve-docs,improve-mutation-tests}/`. | Low Risk. Consistent invocation and prompts. Match prototype checks to the risk, require explicit finalization, distinguish incremental and complete documentation audits and preserve mutation budgets on resume. | Done |
| S2 | After S1, simplify automatic investigations in `.agents/skills/{improve-architecture,improve-state-machines,improve-perceived-performance}/`. | Minimal Risk. Distinct discovery descriptions, evidence-led decisions, conditional references and separate performance analysis, experiment and optimization authority. | Done |

Both tasks update this plan and [index](README.md). Review the diff and check changed formatting, documentation, permissions and skill metadata under [Development §9](../docs/DEVELOPMENT.md#risk-based-validation). S1 also checks the affected client configuration. No runtime changes, new dependencies or product decisions. Two working tasks, up to four repair cycles, one closure commit.

**Next action** — Both changes delivered. Await owner confirmation that no review items remain before retiring this plan and index entry. Live selection and behavior remain unverified by request.

## Owner involvement

No pre-commit owner checks. Client testing is deferred without a deadline and does not block either commit. Retire the review record after one owner confirmation that no items remain.
