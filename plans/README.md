# Active Plans

This index lists work that spans multiple sessions: initiatives and review follow-up batches. The linked plan records whether the Product Owner authorized the whole scope or requires task-by-task approval. Read it before continuing its work. The workflow and plan format are in [Development Guide §11](../docs/DEVELOPMENT.md#11-multi-session-initiatives); authorization and session rules are in [AGENTS.md](../AGENTS.md).

| Plan | Status | Next task |
| --- | --- | --- |
| [Agent delegation](agent-delegation.md) | Awaiting owner acceptance | Confirm that no review items remain |
| [Shared skill review](skill-review.md) | Awaiting owner acceptance | Owner deferred client trials. Retire after confirmation that no items remain |
| [Agent workflow review](agent-workflow.md) | Awaiting owner acceptance | Confirm that no review items remain |
| [Testing strategy, second stage](testing-strategy.md) | Awaiting owner acceptance | Owner acceptance of the second stage. Keep the first review separate |
| [Testing review](testing-review.md) | Awaiting owner acceptance | Owner acceptance and confirmation that no review items remain |
| [Deleted Nodes and workspace audit](workspace-audit.md) | Awaiting owner acceptance | Owner keyboard check, acceptance and confirmation that no tasks remain |
| [Vim interaction audit](vim-interaction-audit.md) | Awaiting owner acceptance | Owner keyboard check, acceptance and confirmation that no tasks remain |
| [Faster local checks and Electron CI](test-speed.md) | Deferred | No execution authorized. Start W1 only after explicit owner activation |
| [Remaining row re-render couplings](row-render-couplings.md) | Deferred | I1 delivered. No further execution authorized. Start W1 only after explicit owner activation |

Deferred or paused plans remain indexed to preserve their scope and evidence, but are excluded from ready-task selection. Generic continuation does not resume them.

An empty index means no multi-session or review-batch work is known to be outstanding. Retain initiatives with three or more working tasks as `Awaiting owner acceptance` after implementation; remove their plan and row only after explicit acceptance under `AGENTS.md` §8. Review batches also require confirmation that no further tasks remain. Git history retains the completed record.
