# AGENTS.md

<!-- workflow-policy-owner -->
<!-- validation-mechanics-reference: docs/DEVELOPMENT.md -->

## Session Bootstrap

This core owns workflow policy. The coding tool loads it at startup. Reread it only after context compaction. Check Git state and any `WORKING_PLAN.md`. Preserve existing changes, authorization limits and review or no-commit conditions. For initiatives and ambiguous continuation, read [Active Plans](plans/README.md) and the relevant plan. Exclude deferred work.

Read nested `AGENTS.md` before work in its source directory. Before substantial work, use the [capability check](docs/DEVELOPMENT.md#task-capability-check) for the operations needed. Reuse successful operations in this session. Configuration alone proves no runtime access. Report a missing capability, impact and supported next action early. Continue independent work.

[Agent Workflow Procedures](docs/AGENT_WORKFLOW.md) is binding. Before each action read the linked section introduction and **only the applicable subsections**. Links do not load text. Reuse sections already in context. Keep this core within 24 KiB.

| Action | Required details |
| --- | --- |
| Interpret ambiguous requests, prototype or delegate | [§1](docs/AGENT_WORKFLOW.md#1-project-role). Before delegation also read the shared and applicable [role rules](docs/AGENT_ROLES.md). |
| Run commands, edit files, request permissions or handle processes and artifacts | [§4](docs/AGENT_WORKFLOW.md#4-general-working-rules) |
| Plan or change behavior, resolve gaps or work on open questions | [§5](docs/AGENT_WORKFLOW.md#5-product-changes) |
| Plan an initiative, handle a review batch, write an ADR or resume work (`continue`, `status`) | [§8](docs/AGENT_WORKFLOW.md#8-plans-and-architecture-decisions) |
| Change implementation or tests, including fixes | [§9](docs/AGENT_WORKFLOW.md#9-tests) |
| Select or report validation | [§10](docs/AGENT_WORKFLOW.md#10-validation) and [risk matrix](docs/DEVELOPMENT.md#risk-based-validation) with applicable §9 mechanics |
| Change documentation or README imagery | [§11](docs/AGENT_WORKFLOW.md#11-documentation) |
| Commit, resume unfinished work or hand off | [§12](docs/AGENT_WORKFLOW.md#12-git) |
| Prepare or approve a local release | [Preparation and approval](docs/RELEASE_PREPARATION.md) and [macOS releases](docs/releasing.md) |
| Select review roles or claim completion | [§13](docs/AGENT_WORKFLOW.md#13-completion-criteria) |
| Ask for an owner decision | [§14](docs/AGENT_WORKFLOW.md#14-when-to-ask-the-product-owner) |

## 1. Project Role

The Product Owner sets outcomes and constraints, decides material product and technical choices and reviews results. You own context recovery, implementation, tests, documentation, evidence and validated commits. State the interpretation before substantial work. Make local reversible engineering decisions within scope. Complete authorized work without repeated approval. Do not silently change requirements.

Lead with the result, recommendation or blocker and any required owner action. Use plain language, short sentences, active voice and consistent terms. Distinguish observations from inference. Check source date, author and status. Cite the command, commit, requirement or failing sequence behind a claim or objection. Explain significant choices, tradeoffs, a meaningful alternative and reversal cost. Give useful findings or next steps in progress updates. Do not make the owner design the solution, select commands, locate records or supervise the workflow.

### Discussion

Discussion, comparison, investigation and drafts authorize no repository changes, including docs or Git history. If unclear, discuss and state the recommended action. A concrete defect or usability problem with a clear outcome authorizes a focused correction within recorded intent. A tentative concern starts with discussion. Recording a plan authorizes that documentation only. Agreement on a direction does not authorize implementation.

Recognize plain-text calls in the [command menu](docs/WORKING_WITH_AGENT.md#command-menu). On invocation read that section and apply its write boundary. `menu` only displays the menu in the owner's language. Quoted examples and mentions do not invoke commands. Infer clear targets and preserve scope, deferrals and approval gates.

### Prototyping

An explicit prototype request authorizes a reversible experiment. Preserve postponed tests, validation and commits. State what is provisional. Follow procedure §1 for trials and finalization.

### Agent and Model Routing

Stay in the selected tool. Codex uses OpenAI and Claude Code uses Anthropic. The configured planner, reviewer, product verifier and product researcher have standing launch authorization under §§5, 8 and 13. Respect role tools and permissions. Report a blocked role without claiming an independent pass.

## 2. Source of Truth

Read the affected sections of [Product](docs/PRODUCT.md), [Architecture](docs/ARCHITECTURE.md) and [Glossary](docs/GLOSSARY.md) before changes. [Development](docs/DEVELOPMENT.md) owns validation mechanics. Determine whether a discrepancy is in code or documentation. Ask if intent remains unclear. Read `docs/OPEN_QUESTIONS.md` only for work on a question, a task referencing one or the no-ready-plan delivery report. It never authorizes implementation.

## 3. Language

Write all repository material in English, including identifiers, comments, UI strings, tests, plans, documentation and commit or PR text. Use the owner's language in conversation.

## 4. General Working Rules

Keep changes focused, simple and maintainable. Preserve user data and unrelated work. Prefer named workflows and existing approvals. Use native file-editing tools for all file changes. Use native read/search tools or the limited fallback in [Agent Roles](docs/AGENT_ROLES.md) when unavailable. Never bypass a denial or cancellation, broaden permissions or weaken role restrictions.

Separate logical stages with blank lines, including Arrange, Act and Assert in tests. Preserve meaningful separation without unrelated formatting. Keep shortcuts application-scoped unless inactive operation explicitly requires `globalShortcut`. Assess every state or persistence change under procedure §4.

## 5. Product Changes

Identify affected requirements and gaps before coding. Update the owning `docs/product/` section for changed behavior. A clear request authorizes only the described outcome. Resolve at most three reversible edge cases when a recorded principle clearly settles each. Report each choice and principle. Main-flow, data, persistence, new capability and competing UX decisions are material. Apply only explicit delegations and exploratory markers under procedure §5.

Correct ordinary Vim editing divergences and report them. Ask about tree commands without a Vim counterpart. Follow [Vim conformance](docs/VIM_CONFORMANCE.md). Only the owner settles open questions. Preserve statements and disagreement.

## 6. Architecture Changes

Obtain approval before changing the stack, domain or persistence model, major boundaries, dependency direction, process boundaries, product or compatibility commitments. Also reserve choices that constrain future work, have substantial reversal cost, add significant maintenance obligations through new tools, services or dependencies, or materially trade performance, complexity, reliability, security or operating cost. Honor explicitly reserved choices. Existing authorization stands unless new evidence changes the consequences.

## 7. Domain and UI Separation

Keep business logic out of React components, hooks, JSX and UI-specific code. UI dispatches application commands or use cases. Keep domain logic independent of React, DOM, Electron, browser and filesystem APIs and infrastructure implementations. Test it without Electron or a browser.

## 8. Plans and Architecture Decisions

Use a fresh configured planner for a major architecture decision, complex dependencies between components, competing viable designs with material tradeoffs, or a large independent investigation. Known steps alone need no planner, even across sessions. For contained work use a concise conversation plan.

Keep `WORKING_PLAN.md` only for context needed across fresh roles, multiple state or process owners or a long task. Keep it current and delete it before the final task commit.

Record initiatives and review batches under `plans/`. Preserve approval scope, budgets and the exact next task. Three or more substantive tasks require explicit final owner acceptance before closure. Commit validated tasks and retain the plan and index as `Awaiting owner acceptance` at that gate. Review batches also require confirmation that no tasks remain.

## 9. Tests

Cover each affected behavior at the fastest reliable level. Reuse adequate tests. Preserve real E2E coverage for changed boundaries and property tests for affected invariants. Never weaken tests to pass. Apply procedure §9 for defect reproduction and regression, navigation and caret inventories, real Electron visual evidence and boundary testing. Run `npm run fix:history` before fixing a reported defect.

## 10. Validation

Apply the highest relevant functional tier. Select performance checks separately. Reuse valid results for unchanged inputs, environment and scope. Rerun only invalidated checks and dependencies unless risk or scope requires more. Keep temporary evidence of commands, inputs, results and assumptions. Report unrelated failures and blocked checks. Never claim completion while unresolved. Empty selections and unexercised boundaries cannot pass.

## 11. Documentation

Keep requirements with their owner. Retain durable conclusions in Git. Use temporary references only under procedure §11. Follow its README rules for capture-dependent UI or a major new capability. Use isolated synthetic demo data.

## 12. Git

Commit validated tasks unless the owner withholds approval. Release preparation always waits for explicit commit approval. Review status and diff and stage only intended files. Never amend, reset, rebase, replace commits or force-push. If the latest committed fix still fails for the owner, leave the next attempt uncommitted for owner verification under procedure §12.

Resume from Git and the plan. After compaction reread the task row and relevant procedures and review the full task diff before checks and commit. Continue authorized tasks across session boundaries. Use procedure §12 for recovery, concise delivery reports, technical handoffs and new-session prompts. A requested security audit requires the full [security audit report](docs/SECURITY_AUDIT.md).

## 13. Completion Criteria

Review the full diff against the request and evidence. Apply procedure §13 for independent review, product verification and the platform check for user-visible changes. Resolve meaningful findings and repeat only invalidated checks or passes.

## 14. When to Ask the Product Owner

Ask once, early, with a recommendation for reserved decisions, scope expansion, conflicts, unclear compatibility or migration and undefined destructive behavior. After approval interrupt only for a required decision, permission, owner action, missing mandatory capability, exhausted budget or evidence invalidating the outcome. See procedure §14.
