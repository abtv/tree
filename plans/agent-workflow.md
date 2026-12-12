# Agent workflow review

On 2026-12-12 the owner approved starting with the first two changes recommended in the Claude Code and Codex workflow review of `a9df1730`. Use Codex. Minimize unrelated reading and duplicate work while retaining existing product decisions, security boundaries, validation coverage and independent review. Two working tasks, up to four repair cycles in total, and one administrative closure commit. Follow [workflow §8](../docs/AGENT_WORKFLOW.md#8-plans-and-architecture-decisions). No product changes or delegated UX decisions.

| ID | Outcome and files | Acceptance evidence | Status |
| --- | --- | --- | --- |
| A (P1, routing part of P4) | Shorten `AGENTS.md`, route by action in `docs/AGENT_WORKFLOW.md`, separate shared inspection from role history in `docs/AGENT_ROLES.md`, align `docs/DEVELOPMENT.md` and `docs/DEVELOPMENT_REFERENCE.md`. | Core near 8–12 KiB. Compare required reading with the same task under the old rules. Check authorization, continuation, risk selection, evidence and Git controls. | Done |
| B (P3), after A | Align `docs/AGENT_ROLES.md` §4, `docs/AGENT_WORKFLOW.md` §13 and relevant `docs/DEVELOPMENT.md` sections with [ADR 0033](../docs/decisions/0033-browser-component-test-tier.md). | Check an already covered browser interaction, missing coverage, a native risk and unavailable permissions. Keep verifier independence, no edits and no broader client permissions. | Done |

Both tasks update this plan and index. Minimal Risk under [Development §9](../docs/DEVELOPMENT.md#risk-based-validation). Run changed formatting, documentation and agent permission checks. Review each diff. Compare text size as a proxy only. Actual client loading, latency, tokens, costs and quality require matched runs in each client.

The review also proposed calibrating delegation (P2), changing decision thresholds and prototype checks (rest of P4), and tuning effort (P5) after evidence. Keep these proposals separate from A and B. Preserve the current thresholds, roles, prototype guarantees, models and effort. No automated use of personal agent accounts. A future comparison would replay documentation, refactoring, Vim, UI, persistence and ambiguous requests, measuring first action, elapsed time, tokens, interruptions, delegation, missed defects and authority violations.

**Next action** — Await owner confirmation that this review batch has no remaining tasks. Then retire the plan and index entry together. Both tasks are delivered. Three review correction cycles used in A. No changes to the clients, model defaults or project permissions.

## Owner involvement

No pre-commit owner checks or runtime prerequisites. After B, one review-batch confirmation that no further items remain before retiring this record. No third working task is scheduled.
