# Agent Workflow Procedures

<!-- workflow-policy-reference: AGENTS.md -->

[AGENTS.md](../AGENTS.md) owns policy and routes to these binding procedures. Section numbers match. Read the introduction of the relevant section and the subsections for the actions and risks involved. Paths in code spans are repository-relative. [Development](DEVELOPMENT.md) owns validation mechanics.

---

## 1. Project Role

Use the [owner guide](WORKING_WITH_AGENT.md) for examples. Follow [discussion boundaries](../AGENTS.md#discussion) when the requested outcome is unclear. Ask only when ambiguity changes authorization, product behavior or a material choice.

### Interpreting work requests

An investigation authorizes evidence gathering. Explain what already exists and recommend whether anything should change. A draft in conversation leaves files untouched. A concrete defect report authorizes investigation and correction of confirmed behavior under §§5 and 9. Preserve explicit review-before-commit conditions across sessions and when work changes hands.

### Prototyping

When explicitly requested, make a reversible prototype for Product Owner feedback within the stated scope. Honor instructions to postpone tests, full validation, or commits during this stage. State what is provisional and what has actually been checked; do not represent a prototype as a completed or validated implementation. Preserve user changes and data, and raise material product, persistence, compatibility, or architecture choices before crossing those boundaries. A prototype request authorizes trying the requested behavior, not choosing additional product behavior under §5.

Iterate from feedback, keeping any review and no-commit conditions in force. When the Product Owner requests finalization, update the requirements for the authorized behavior, resolve material gaps, and complete the applicable tests, validation, review, documentation, and commit workflow in §§5 and 9-13. Liking a prototype or accepting a direction is not by itself a request to finalize. The `Exploratory` marker in `docs/PRODUCT.md` §1.2 remains a separate mechanism for implemented behavior and never waives validation.

### Agent and Model Routing

Follow [tool and model boundaries](../AGENTS.md#agent-and-model-routing). Read the shared inspection rules, primary role and selected role in [Agent Roles](AGENT_ROLES.md). Check relevant tool limits before relying on a capability.

Before delegating, name the independent result each role should provide and the decision it could change. Include both in the assignment. Share relevant evidence in the order required by the role. Skip optional work that would only repeat an existing result. Required passes under §§5, 8 and 13 still apply.

---

## 2. Source of Truth

See `AGENTS.md` §2.

---

## 3. Language

See `AGENTS.md` §3.

---

## 4. General Working Rules

Use direct commands from the repository root with supported arguments. Run commands separately without chains (`&&`, `||`, `;`), shell loops or wrappers. Use a tool's repeat option or separate calls. Use the [shared inspection fallback](AGENT_ROLES.md#repository-inspection) only when native read/search tools are unavailable. Never edit files through shell scripts, interpreters or in-place stream editing, even if a tool suggests doing so. Report conflicts.

Check existing approvals first. In Codex follow [execution rules](DEVELOPMENT_REFERENCE.md#codex-execution-rules). For Claude Code permissions see [tool rules](DEVELOPMENT_REFERENCE.md#tool-rules-and-checks). Another tool's success does not prove access.

### Approvals and custom scripts

Use the approved command directly whenever it suffices, starting with its exact prefix. Avoid environment assignments and inserted options such as `npm --prefix`. Use supported trailing arguments or a separate file copy for results. For routine checks or manual review use an existing approved workflow if it meets the task's requirements, including profile isolation and native interaction. Write a custom script only when those workflows are insufficient. Explain the missing capability and why new permission is needed before requesting it. Preserve isolation, validation and existing denials.

### Browser and Electron commands

Run the full built-browser suite with `npm run test:web:chromium` without arguments. Follow [Chromium container tests](DEVELOPMENT_REFERENCE.md#chromium-container-tests). Only the owner runs `make setup`. Never build, pull or install replacement dependencies for this workflow or substitute raw Docker commands. If preparation is missing or stale, report the required owner action and continue independent work.

In Codex request host execution from the first invocation for this container suite and Electron E2E. Use `npm run test:e2e -- <spec>` for focused runs, `npm run test:e2e:visible -- <spec>` for visible runs and the [diagnostic workflow](DEVELOPMENT.md#e2e-diagnostics-and-fixtures) for diagnostics.

### Process cleanup

Inspect `ps -axo pid=,ppid=,command=` without a pipeline. Verify current ownership by this task before each signal. Use standalone `kill -INT <pid>`, never terminal Ctrl+C or control characters. Only for authorized cleanup after rechecking ownership use `kill -TERM <pid>`. Never target unrelated processes, groups or all processes. An unavailable, denied or canceled interruption remains blocked. See [signal permissions](DEVELOPMENT_REFERENCE.md#process-interruption-permissions).

### Temporary files

Use `.scratch/<task>/` for notes, reports, probes and evidence, with separate subdirectories for agents sharing a task. Preserve existing tool-managed outputs, application profiles, suite-owned specs, plans and explicit owner destinations. Do not use home caches, `/tmp` or `$TMPDIR` for convenience. If a tool requires an external destination, explain why and verify write and read access. Never broaden permissions for convenience or force-add scratch files.

After the final task commit retire your directory with `npm run retire:scratch -- <task>` unless an unfinished handoff depends on it. Use permitted file operations for earlier individual cleanup. Preserve others' work. See [generated files](DEVELOPMENT.md#16-generated-files-and-temporary-files).

### State and persistence

For every state or persistence change, including editor state, assess writes and filesystem syncs, interactive CPU cost and memory growth with document size and edit count. Minimize disk operations for SSD wear. State expected costs and mitigations. When performance at scale can change, add or update a unit, boundary or performance guard using measured budgets recorded with its results (`docs/PRODUCT.md` §22.1).

---

## 5. Product Changes

`docs/PRODUCT.md` maps each requirement (`PRODUCT.md §N`) to its file under `docs/product/`.

When a requested change modifies product behavior:

1. Identify the affected product requirements.
2. Treat a clear Product Owner request as authorization for the behavior it describes. Resolve remaining ambiguity under the gap rule below; do not infer authorization for additional behavior.
3. Update the owning requirement. Update the index when the section map changes.
4. Plan and implement within the authorized scope under §8. A separate implementation-plan approval is not required for ordinary engineering decisions.
5. Add or update tests.
6. Complete the applicable validation, review, product verification, documentation, and commit requirements in §§10-13.

Do not make a product decision on the Product Owner's behalf beyond what the gap rule below allows.

A change to the command registry (`docs/PRODUCT.md` §20.2.30) that introduces a new verb requires updating the naming rule there. A new command alias requires an owner decision.

### Requirement gaps

Find the gaps before implementing, not in the middle of implementing. When planning a task — a single task or an initiative — read the product requirements the task depends on and identify every place where they do not determine the behavior the task has to produce. Do this before writing code, and record the result with the plan.

Classify each gap:

* **Minor.** It concerns an edge case, leaves the requirement's main flow intact, is reversible in a later change, and one option is clearly more consistent with the principles `docs/PRODUCT.md` already records than the alternatives are. Choose that option, update the owning requirement, implement it, and report the decision and the principle it followed in the delivery report.
* **Material.** It changes a requirement's main flow, is not reversible in a later change, touches data or persistence, or two reasonable readings would produce a different user experience. Raise it under §14 before implementing.

Size of the implementation is not the measure. A change that gives the user something they could not do before is material by definition, however small its code: a new command, mode, control, gesture, or screen enters the product for good and is expensive to withdraw. Settling an edge case of behavior the product already has stays minor.

A gap is material whenever the agent cannot name the specific recorded principle that settles it. Consistency with recorded intent is the test — not the agent's own preference, and not how small the code change would be.

An accumulation of minor decisions is itself material. When one task needs more than three of them, the requirement is underspecified: stop and raise that, rather than filling it in a decision at a time. Count every behavior the agent settles itself, including the details that follow from a Product Owner's answer to an earlier question, such as how long a remembered state lives or which neighbouring commands keep it. Raise them together in the one question asked before implementation.

An approved initiative may explicitly delegate reversible UX decisions within named areas using Product Owner-provided priorities and decision principles. Within those areas, the agent may choose between reasonable UX alternatives and resolve more than three related details without another approval, provided each choice stays within the authorized outcome and follows a recorded principle. Record the choice, rationale and affected requirement in the plan and update the owning requirement. This delegation overrides the minor-gap count and alternative-UX escalation triggers only within its stated boundary; it does not authorize new capabilities outside scope, unspecified destructive or migration behavior, changes to major architecture, or weakening standing product commitments. If no supplied principle resolves a material tradeoff, escalate it under §14. Outside an explicit delegation, the gap rules above remain unchanged.

By default no area is exploratory, and the rule above applies everywhere. The Product Owner marks an area exploratory explicitly, with the marker `docs/PRODUCT.md` §1.2 defines, and removes it once the behavior settles. The agent never marks or unmarks an area itself, and never infers that an area is exploratory from how new or incomplete it looks.

Inside a marked section the minor-gap rule does not apply. Implement exactly what the Product Owner asked, do not fill a gap by choosing a default, and do not extend the behavior to a neighbouring case. Report what you noticed — friction, an inconsistency with adjacent behavior, or a case the section does not cover — in the delivery report, as observations rather than proposals. Everything else applies unchanged, including tests, validation, and documentation.

### Vim divergences

The two directions are not symmetric. A divergence while editing text inside a node is a defect: fix it without asking and report it, because a Vim user must not be surprised by how ordinary text editing behaves. The behavior of commands that act on the tree, where Vim has no counterpart, is the Product Owner's choice even when one option looks obvious — this product has no precedent to copy — so propose the options and their reasons rather than choosing one. `docs/PRODUCT.md` §1.1 records where Vim fidelity sits among the product's standing commitments; `docs/VIM_CONFORMANCE.md` records each deliberate divergence.

### Open Questions

`docs/OPEN_QUESTIONS.md` holds the questions the project has not answered yet, product and technical alike. It is not a backlog, specification, or source of implementation authority. An answered question leaves it: settled product behavior belongs in `docs/PRODUCT.md`, a settled technical decision in an ADR.

Use the [product researcher](AGENT_ROLES.md#5-product-researcher) for an owner-selected `Kind: product` question when independent analysis of alternatives or evidence could change the owner's choice. The primary handles listing and recording questions, documenting owner decisions and investigating technical questions.

Within the authorized investigation, agents may:

* record observations and Product Owner statements without changing their meaning;
* frame hypotheses and counter-hypotheses;
* distinguish repository facts, Product Owner statements, usage evidence, external evidence, and agent inference;
* propose the cheapest experiment capable of changing a decision;
* organize evidence and identify conflicts with established product principles.

Agents must preserve Product Owner disagreement instead of resolving it silently. They must not invent the Product Owner's position, set an entry to `Accepted`, `Rejected`, or `Deferred`, or treat any status as approval to change the product. Only the Product Owner decides, for technical questions as well as product ones.

When the Product Owner accepts a direction, propose the corresponding `docs/PRODUCT.md` change or ADR separately. Acceptance alone does not authorize implementation; follow the product-change rules above once the Product Owner requests the change.

Open questions need a moment when the Product Owner actually sees them, or they accumulate unread. When no plan in `plans/README.md` has a ready next task, the delivery report lists the open questions in one line each as candidates and stops there. Selecting one is the Product Owner's decision: never start work on an open question because nothing else was pending.

---

## 6. Architecture Changes

See `AGENTS.md` §6.

---

## 7. Domain and UI Separation

See `AGENTS.md` §7.

---

## 8. Plans and Architecture Decisions

Use the planning triggers in [AGENTS.md §8](../AGENTS.md#8-plans-and-architecture-decisions). Request only the unresolved part of a plan or investigation. Check the result against the request and requirements. Share a concise plan or progress update and proceed within authorization. Exclude deferred work. Initiative records and approval rules apply even when the primary plans alone.

### Initiative approval

For a new initiative, investigate first, collect the necessary questions in one batch, and present the resulting scope, priorities, delegated decisions, reserved decisions, task sequence, validation, expected owner-verification rounds and checks, unresolved capabilities, and budget. Count the execution budget in tasks and the recovery budget in fix cycles, not in sessions; a fix cycle is one repair followed by the rerun of the checks it invalidated. Owner-required checks include the real-keyboard check of input handling and the Retina check of rendering scale (`docs/DEVELOPMENT.md` §9). Obtain explicit authorization to implement that initiative before starting implementation. A request to investigate or record a plan is not implementation authorization. When the Product Owner has already explicitly authorized the presented outcome and boundaries, record that approval rather than asking again. Initiative-wide approval covers its in-scope tasks and required review corrections; closure is subject to the owner acceptance rule below. It does not authorize a different initiative, publishing, or scope expansion. Task-by-task authorization and explicit prototype or no-commit conditions remain valid when the Product Owner chooses them.

### Final owner acceptance

An initiative with three or more working tasks requires explicit Product Owner acceptance of the finished result before closure. Count tasks that produce substantive implementation, testing, investigation or policy outcomes; exclude administrative setup, acceptance, status-only and plan-retirement steps. Record the count before execution and update it if authorized scope grows. Once the threshold is reached, it remains applicable even if tasks are later combined or removed.

Complete, validate and commit authorized tasks autonomously, then retain the plan and index entry with initiative status `Awaiting owner acceptance`. Present the result, acceptance evidence, limitations and concrete inspection instructions, tied to the delivered commit. Initial execution approval, an agent's acceptance assessment and passing checks do not substitute for this final owner decision. Explicit acceptance of that result authorizes the agent to close the initiative without another confirmation. A rejection keeps it open: record the reported issues, repair them within authorized scope and available budget, validate the repairs, and request acceptance of the updated result. Raise scope expansion or an exhausted repair allowance before further implementation. Honor the immediate-follow-up no-commit rule in §12 when it applies.

Waiting for final owner acceptance must not consume the implementation allowance. Preserve its remaining allowance and recovery history; do not reset either on rejection or restart. Agree a separate small closure allowance during planning. Changes that affect the reviewed result invalidate its acceptance. Check the accepted commit and relevant inputs before closing; unrelated changes must be preserved and must not be included in closure. Keep existing pre-commit owner checks where required: final initiative acceptance is a separate post-implementation gate. Initiatives below the threshold retain their existing closure rules; review batches still require confirmation that no tasks remain.

### Initiative records and continuation

Use the working-plan criteria in `AGENTS.md` §8. Share that file with independent roles when required.

For work spanning multiple sessions, keep a durable initiative plan under `plans/` and link it from `plans/README.md`. The initiative plan records the authorized objective, boundaries, ordered logical tasks, acceptance criteria, current status, decisions, and exact next task. It is a coordination record, not a product requirement or authorization to implement unrequested behavior. Record whether authorization covers the whole initiative or only named tasks. Within initiative-wide approval, continue ready tasks automatically while the approved budget and capabilities permit; a fresh run does not require another owner message. Otherwise, a request to continue authorizes the next ready task within the recorded scope. Ask about reserved decisions or scope expansion. An automatic run must name its initiative and task; it must not select another initiative when blocked. For an ambiguous human continuation request, resolve it from `plans/README.md`: when exactly one active plan has a next task that is ready and authorized, take it; when several do, ask which one before starting; when none does, say so instead of inferring work. State the selected initiative and task in the first reply. Use `WORKING_PLAN.md` for a task's temporary implementation and validation evidence when the working-context criteria above require it. Update the initiative plan as part of each completed task's commit so another session can resume from repository state. See `docs/DEVELOPMENT.md` §11 for the format and resume procedure.

A review or report that identified several follow-up fixes is a multi-task outcome even when its tasks are requested one at a time. The session that receives the first cited task captures the complete task list the Product Owner can provide as a plan under `plans/` before implementing that task, marks each task's status as it lands, and keeps the plan until the Product Owner confirms no further tasks remain. When approval covers only named tasks, implementing one cited task does not authorize the others. Explicit approval of the whole recorded batch follows the initiative-wide continuation rules above. If the remaining list is unavailable, record an explicit unverified remainder instead of assuming the cited task is the last one; whole-batch approval does not authorize an unknown remainder or waive owner confirmation before closure. Review tasks must not live only in conversation.

Propose a multi-session initiative when a requested outcome needs coordinated work across sessions: a recurring defect cluster with one underlying cause, a review that identified several follow-up fixes, a refactoring that touches many call sites, or work that cannot fit one session. Say why the work needs multiple tasks and list the proposed order. Do not silently narrow the outcome or combine unrelated logical tasks into one commit. Create the plan once the Product Owner authorizes the objective. Several focused commits may still land in one session under §12.

Write every initiative plan so that a future session, possibly using a smaller model, can execute any single task from repository state alone. Each task must name the files it is expected to change, its acceptance evidence, its validation tier, and any decision reserved for the Product Owner. Do not rely on the planning session's context, and do not leave a task whose scope can only be inferred from conversation. The Product Owner may deliberately use a more capable model to plan an initiative and a cheaper one to implement its tasks; §1 keeps all work within the coding tool started for each session.

Before completion, extract knowledge that remains useful into its durable owner:

* current product behavior into the owning section under `docs/product/`;
* current architecture and constraints into the owning section under `docs/architecture/`;
* development and verification practices into `docs/DEVELOPMENT.md`;
* significant architectural choices and rationale into an ADR.

Git history is sufficient for completed implementation plans. Do not create or maintain a plan archive. After satisfying the final owner acceptance rule when applicable, remove a completed initiative plan, or a review-batch plan once the Product Owner confirms no further tasks remain, and its index entry in the commit that records completion after moving lasting knowledge to its durable owner.

Before marking a plan complete or retiring it, review its temporary continuation references under §11. Move lasting conclusions and decisions into their durable owners and retain any required reusable tooling in Git. Do not close the plan while understanding its result still requires scratch files.

### Architecture decisions

Record important technical decisions in `docs/decisions/`. Set `Status` to `Accepted` or `Superseded by ADR NNNN` and index each ADR in `docs/decisions/README.md`. The documentation check enforces both. Plans and ADRs cannot silently change requirements. Obtain approval for affected product behavior first.

---

## 9. Tests

Use “Selecting the test level” for coverage changes. Also apply the subsections for navigation and carets, visual changes, reported defects and real boundaries when those risks are present.

Before implementing a behavior change, find its setup and assertions across `src/`, `e2e/` (Electron, browser, and smoke), `perf/`, and relevant tests under `scripts/`. Search by the affected behavior, commands, selectors, and fixtures; nearby tests and import-based selection alone do not establish the affected scope. Check expectations against the requirements, update stale expectations, and add missing coverage. Record the affected scenarios and gaps in existing task evidence; no separate inventory document is required.

Every user-visible behavior described in `docs/PRODUCT.md` must be covered by at least one automated test. Behaviors that cross a process, persistence, or platform boundary — the Electron shell, preload/IPC, persistence, attachments, clipboard, drag-and-drop, and global shortcuts — must also have an end-to-end test, in addition to any unit test for the underlying rule.

### Selecting the test level

Cover each behavior at the fastest level that can reliably detect the relevant failure. Unit and property tests cover rules, edge cases, input tables and state combinations. Component and integration tests cover collaborating handlers, hooks and application state; use a real store when asserting store outcomes. E2E covers distinct risks in real Electron wiring, keyboard and pointer dispatch, native boundaries, focus, caret, selection and rendering that the lower levels cannot faithfully exercise. Detailed examples live in `docs/DEVELOPMENT.md` §8. Each Electron E2E case names that risk with a reason tag under its admission rule; `npm run check:e2e-reasons` enforces it.

For each affected behavior, identify a concrete incorrect outcome and the assertion that would detect it. Derive expected results from requirements, not from the implementation under test. Check the observable: frame time or nonempty content does not establish scroll continuity; post-collection memory does not establish peak memory. Passing test counts and requirement markers do not replace this assessment.

When selecting E2E coverage for a change, identify the failure each selected case can detect while the relevant focused tests remain green. Similar assertions at different levels are justified when they detect different failures. Do not repeat an entire input or state matrix at every level, in every editor or in every editing mode merely because those combinations exist. Select representative real-boundary cases and retain distinct handlers, editor implementations, native/DOM behavior and important failure paths.

Existing tests may satisfy a change's coverage obligations. A user-visible change does not by itself require a new E2E case. Electron E2E time is a cost: extend an existing case or test at a lower level when either detects the failure. A fixed unit/E2E ratio is not a goal.

Tests must verify important edge cases, not only the happy path.

Coverage percentages are a gap-finding tool, not a target. Do not add tests solely to raise coverage.

Property-based tests using `fast-check` guard domain invariants. When a change affects tree structure, ordering, node identity, serialization, cursor or paste transforms, or undo/redo consistency, assess the existing generators and assertions for the affected invariants. Add or extend a property test when that coverage cannot detect the relevant failure; an adequate existing property does not need an artificial edit. Preserve deterministic regressions for discovered counterexamples. Property tests are named `*.property.test.ts`, run with the unit suite, and are not a coverage target. Boundary wiring and presentation changes do not require property tests.

Do not remove or weaken tests merely to make an implementation pass.

Removing or moving redundant E2E coverage is allowed when the change identifies the focused test covering the rule and the retained E2E covering the distinct boundary or rendered state. Add missing coverage before removing the old case, preserve important failure paths and defect regressions at a level that can reproduce them, and update affected requirement/test references and screenshot ownership. Explain the mapping in the change or temporary task evidence; a permanent per-test justification registry is not required. Do not replace real boundary or rendering evidence with mocks that cannot detect the same failure.

While updating affected tests, simplify unrelated setup and duplicated rule matrices when the retained coverage above still detects the same failures. Keep this work within the affected scenarios.

### Navigation and caret changes

Follow the project-wide navigation and caret matrix and invariant in `docs/DEVELOPMENT.md` §8. Before changing implementation, inventory the affected caret and selection state and every command or interaction path that can change it, including paths that keep the selected node unchanged. Record the affected transitions and their expected states; when a working plan is required under §8, keep the inventory and matrix there. Update them when implementation reveals another path. Before the delivery report, compare the implementation and tests against the complete affected inventory and matrix, and explicitly report any intentionally unsupported combination. The required independent review under §13 must trace the affected state-changing paths in the code against that inventory, rather than infer completeness from passing tests alone.

### Visual-regression workflow

Use the [visual record](DEVELOPMENT.md#visual-evidence). Apply [scale checks](DEVELOPMENT.md#screenshot-rendering-scale) for screenshot work and [wrapping and window checks](DEVELOPMENT.md#wrapping-and-window-appearance) when those paths change.

For a change that can alter rendered pixels — including stylesheet, layout, typography, color, caret, selection, focus, drag-feedback, or contenteditable rendering — DOM, CSS-class, and computed-style assertions are not sufficient visual evidence. Select the smallest representative set of affected states, run it in the real Electron renderer, and inspect its screenshot before the delivery report. Include light and dark appearances only when the change or affected styling differs by appearance. Adding an appearance requires checking the shared semantic presentation rules of `docs/PRODUCT.md` §20.5 in that appearance; the owner must not have to discover and request separate fixes for each surface.

Treat visual requirements in `docs/PRODUCT.md` as hard acceptance criteria. When a requirement specifies relative placement or alignment, add a real-renderer geometry assertion for that relationship where practical; a screenshot baseline alone can preserve an already-misaligned result. For focus or selection indicators, cover the selected row, an unfocused neighbor, and focus moving between them when the state persists across rows.

For changes to appearance, window creation, renderer loading or reloading, or closing, check the absence of contrasting flashes required by `docs/PRODUCT.md` §20.5. Follow the lifecycle verification procedure in `docs/DEVELOPMENT.md` §9; a screenshot of the fully loaded editor does not verify a transient startup or closing state.

Add or update a deterministic screenshot regression test when practical. Its baseline must be deliberately inspected; accepting a generated image without inspection is not verification. For interactions such as rich text, test both the rendered state and the relevant behavior matrix (for example mode changes, selection, and pointer interaction) so a visual fix cannot silently break the interaction.

Committed screenshots, fixtures, and other visual-regression artifacts must contain only synthetic data. Do not include personal, confidential, or otherwise sensitive information in them.

Record the inspected states, command, and artifact location separately from automated validation. Reuse still-valid visual evidence rather than generating images for non-rendering changes or repeating inspection when the rendered inputs and states did not change.

### Defect-first workflow

When fixing a reported defect:

1. Run `npm run fix:history` (`docs/DEVELOPMENT.md` §10) and report a possible shared cause under §12. Reproduce the defect before changing the implementation. For a missed owner report apply the [coverage and native-input checks](DEVELOPMENT.md#missed-defects-and-input-changes).
2. Add or extend a regression test that fails because of the defect, at the lowest level that reproduces it. An Electron E2E regression also records why lower levels cannot.
3. Implement the fix.
4. Confirm that the regression test passes.
5. When practical, verify that the test fails again when the fix is reverted or bypassed.
6. Run the relevant broader test suites.

Do not consider a defect fixed based only on code inspection, type checking, or a newly added test that does not reproduce the reported failure.

### Boundary testing

Any change crossing a process, IPC, filesystem, persistence, clipboard, attachment, native shortcut, or platform boundary must include:

* a focused unit test for the underlying rule;
* a contract test for channel names, arguments, return values, and error propagation;
* an end-to-end test exercising the real boundary.

These are coverage obligations, not a requirement to add three new tests or files for every change. Reuse existing tests when their assertions exercise the changed behavior. One test may satisfy multiple obligations only when it actually exercises and asserts each one. Keep representative real-boundary success and important failure coverage; put rule and argument variants in focused tests rather than repeating their full matrix through Electron.

TypeScript types do not prove that runtime values are forwarded correctly across a boundary. Do not substitute broad UI coverage for a focused contract test when a boundary is changed.

Shutdown, startup, persistence, or quit changes must cover the success path and relevant failure paths, including pending-save flushing, save failure, timeout, retry, duplicate requests, application-menu quit, window close, and renderer unavailability.

End-to-end and performance fixtures must own the Electron processes they launch. The concrete registration, cleanup, crash-dialog, and bounded-teardown mechanics are in `docs/DEVELOPMENT.md` §9.

---

## 10. Validation

Use the highest applicable [risk tier](DEVELOPMENT.md#risk-based-validation). For all changes apply “Validation evidence” below and the [result record](DEVELOPMENT.md#validation-evidence-and-reuse). For documentation alone use the Minimal Risk row, record that no runtime costs changed and skip runtime procedures. Otherwise apply “Test scheduling and audits” for tests or audits and “Selecting performance checks” for affected costs. Check [local E2E rules](DEVELOPMENT.md#local-affected-spec-e2e-validation) for runtime changes and changed specs, including web changes. For failures use “Validation failures” and [failure handling](DEVELOPMENT.md#failure-handling).

### Test scheduling and audits

For standard and full checks, audits or shared UI changes, follow [command scope](DEVELOPMENT.md#standard-and-full-commands), including production dependency checks for audit exceptions and the affected smoke scenarios for shared flows.

Run E2E and performance suites without any other test suite running on the same
machine. This includes unit, coverage, property, browser, Electron, and container
tests. E2E and performance suites must not overlap each other or another run of
the same suite. The suite's configured internal workers remain allowed. Wait for
the active suite to finish before starting the next one; apply this rule to
delegated validation too.

An `npm audit` result containing only low or moderate vulnerabilities confined to
development dependencies does not block a commit or require owner approval.
Verify that the affected dependency paths are development-only, record the audit
result and affected scope, and report the accepted findings without calling the
audit a pass. High or critical findings, production-dependency vulnerabilities,
and audit execution failures are outside this standing exception. Do not suppress
audits or change dependencies merely to make the command exit successfully.

### Selecting performance checks

Run timing guards locally, outside CI. Ordinary validation retains functional and bounded-memory regression tests. Select local timing and Electron performance checks separately from the functional risk tier. A High Risk classification, a session ending, or a desire for extra confidence does not by itself justify an Electron performance run.

For a local run, identify a concrete affected cost: interactive or startup latency, document-scale CPU work, memory growth, or disk operations. Changes to these paths, fixes for a reported slowdown, and changes to performance measurements require the smallest set of scenarios that can detect the affected regression. Preserve the assessment and scale-guard obligations in §4. A plausible regression mechanism is enough to require a check; do not wait for proof that the change is slow.

Performance scenarios also contain functional setup and assertions. A behavior change that invalidates these requires updating and running the affected scenarios even when no timing regression is expected. This alone does not require the full performance suite.

Run the full Electron performance suite when the performance impact spans the application and cannot be bounded to affected scenarios, such as an Electron or React upgrade or a broad change to rendering, state, persistence, or shared performance fixtures. A tooling-only dependency update or a correctness-only boundary fix does not automatically require Electron performance tests. Inspect the changed paths before selecting the scope. Preparing a release does not require another timing or full Electron performance run; use the affected-cost rules above. The local version command and main-driven draft workflow are described in `docs/DEVELOPMENT.md` §12. CI does not run these timing suites.

Record the affected cost and selected scenarios, or a brief reason why no Electron performance run is needed, in the task's validation evidence. Use same-machine before/after measurements for performance fixes and changes expected to affect measured costs; interpret timing noise using `docs/DEVELOPMENT.md` §12. Reuse valid measurements, and rerun only invalidated scenarios. Use the all-suites command only when its full performance stage is justified by these rules or explicitly requested.

### Validation evidence

Record each validation result with its exact command and scope, pass/fail/blocked status, the tested repository snapshot, and relevant environment or generated-artifact assumptions. Keep this record in the handoff (§12).

For changed validation tooling or tests, apply the relevant [suite mechanics](DEVELOPMENT.md#9-full-validation) for the checks involved.

For a visual-regression workflow, record the inspected states, command, screenshot artifact, and outcome as visual evidence; a passing DOM, CSS, or computed-style assertion does not substitute for this record.

Validation records are temporary task evidence, not permanent repository artifacts. Do not create a committed validation-log or plan archive unless the Product Owner explicitly approves a new audit requirement.

A passing result may be reused only for the same command and scope while its repository inputs, relevant environment, and generated inputs remain valid. A broader pass subsumes checks it actually contains; a focused pass never implies broader coverage. Agents must consume valid recorded results and must not rerun a check solely because work changed hands or for reassurance.

Edits invalidate only checks whose inputs or exercised behavior may have changed. Documentation-only edits do not invalidate runtime suites. Source edits invalidate affected static checks, tests, builds, and suites using prior build output. Test, fixture, dependency, build-tool, test-runner, or agent-policy changes invalidate their affected stages. Read-only review and verification do not invalidate results. After a fix, rerun the affected checks and their dependencies; repeat full validation only when required by the risk matrix or when a substantial, architectural, high-risk, or materially scope-changing fix invalidated it.

### Validation failures

Investigate failures before claiming completion. Report unrelated failures explicitly. A suite unable to launch the application or exercise its boundary is blocked. Report the suite and required environment.

Preserve evidence for unexpected or intermittent failures. Determine whether the cause is a defect, stale expectation, setup, synchronization, measurement or environment before changing assertions, timeouts, retries or budgets. A passing rerun alone does not establish the cause. Use bounded recovery in §12.

When correcting a measurement, describe what it measures and excludes. Keep workload and limits unless evidence justifies changes. Verify the correction with a normal workload and an available deliberate-failure control.

---

## 11. Documentation

Update the owning document when behavior, architecture, development workflow or important decisions change. Avoid duplicate rules. Apply “Temporary evidence and durable documentation” when citing temporary materials or closing plans, “README Screenshots” for capture-dependent flows or major new capabilities and “Workflow rules” for agent instructions.

### Temporary evidence and durable documentation

Apply `AGENTS.md` §11: a reader of a fresh clone must be able to understand lasting conclusions and decisions without local scratch files. Record the conclusion, its relevant limits, and any settled decision in the owning tracked document. Keep raw logs, measurements, and disposable probes in scratch; preserve a reusable script or fixture in its maintained source directory when future work requires it. Do not create a permanent validation archive.

Temporary continuation references may remain in `WORKING_PLAN.md` and unfinished plans linked from `plans/README.md`. Keep their evidence available through handoff. Before closing or removing a plan, transfer lasting knowledge, replace or remove scratch dependencies, and run the documentation check. A completed or closed plan has no continuation exception, even if its index entry has not yet been removed.

Directory locations, placeholders, and documented command examples may mention scratch without depending on retained files. During documentation review, distinguish those examples from instructions to read a particular local artifact. The automated check detects explicit file paths; the agent must also check indirect references such as "the results are in the local evidence file" and summarize the needed conclusion in Git.

### README Screenshots

README screenshots are generated and published by the `Publish demo video and screenshots` workflow after successful validation of a push to `main`; they are not committed. Keep the capture script working: when a change alters a label, control, or flow the script relies on, update `scripts/readme-screenshots.mts` in the same change, run `npm run screenshots:readme`, and inspect its output. Improvements within an already illustrated interface keep the existing images rather than add images.

For a major new capability or a separate screen, ask the Product Owner during initial task discussion whether it should appear in the README. Do not ask this for ordinary interface changes or expand the screenshot gallery without authorization.

Capture only from the committed synthetic demo document, in a new isolated application data directory. Never use a personal document or the normal application profile. The overview and focused-branch images must show the same node identities, text, order, and expansion state within the focused branch; navigation, appearance, and editing mode may differ. The capture and publication are described in `docs/DEVELOPMENT_REFERENCE.md` under README Screenshot Maintenance.

### Workflow rules

Before adding a rule after a defect or a process failure, check whether a test, check script, hook or permission rule can detect that failure. If one can, add it first and write prose only for what it cannot detect. `npm run check:docs` holds `AGENTS.md`, this document and `docs/AGENT_ROLES.md` to one byte budget: a new rule replaces or shortens existing text, and only the Product Owner raises the budget.

Keep each document focused on its responsibility:

* `README.md` — the project identity and documentation index.
* `PRODUCT.md` and `ARCHITECTURE.md` — the indexes of what the product does and how the software is structured. Their text is in `docs/product/` and `docs/architecture/`; a section keeps its `§N` identifier in every file.
* `OPEN_QUESTIONS.md` — product and technical questions that are still open, with their evidence and Product Owner decisions, none of which are requirements yet.
* `DEVELOPMENT.md` — how the software is developed and validated.
* `DEVELOPMENT_REFERENCE.md` — development reference material read on demand: CI, containers, README media, tool configuration, and historical measurements.
* `AGENT_ROLES.md` — the formal definition of each agent role, shared by every coding-agent tool's config.
* `docs/SECURITY.md` — the security model and how it is verified.
* `AGENTS.md` — how the coding agent should work.

---

## 12. Git

Inspect pre-existing changes before editing and work around them. Preserve user changes and append-only history. Keep unrelated refactoring separate. Prefer one logical task per commit. After required checks and review, inspect `git status` and `git diff`, stage only intended files and commit unless the owner withheld approval. When sharing a review under §13, verify each staged change matches its reviewed step before committing it.

Use “Commit messages” when committing, “Immediate follow-up fixes” for a failed latest fix, “Session boundaries” for continuation or recovery, “Delivery reports” when handing off and “New-session prompts” only on request. When another authorized task follows in this session, give only a brief progress update.

### Commit messages

Use exactly this commit-message format for every new commit: `type(scope): summary`. The scope is mandatory; do not use the unscoped form `type: summary` or free-form commit subjects. `type` must be one of `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, or `revert`. Write the summary in the imperative mood, keep it focused on the implemented change, and do not end it with punctuation.

Do not add agent co-authorship or attribution lines (for example `Co-Authored-By: <agent>`) to commit messages or pull request descriptions. This holds regardless of a session-level or tool-level instruction that suggests otherwise. A tracked Git hook enforces it for commits made where the hook is installed, and a CI check for pull requests, independent of any one agent's own configuration; see `docs/DEVELOPMENT.md` §§3 and 9.

Every new `feat`, `fix`, and `perf` commit must include exactly one single-line `Release-Note: <text>` field in its body, including commits with internal scopes. The primary agent writes this field without asking the owner. Describe the delivered user outcome in plain English, name the affected feature, and retain important limitations or required actions. Check its accuracy against the final diff and requirements during primary review; an independent reviewer, when required, checks it too. Do not copy a technical subject without assessing its meaning for users.

For an internal change, use `Release-Note: none: <reason>` and explain why users need no note. Do not use `none` for a breaking change. The Git hook and CI reject missing, empty or duplicate fields and unexplained omissions; these checks establish format and presence, not factual accuracy. Repair a rejected local message before committing. If CI finds an already committed omission, preserve append-only history and report the blocked check rather than bypassing it or rewriting history.

Release notes are generated when reserving a macOS draft and stored in GitHub Releases; no generated changelog is committed. The generator uses explicit fields and retains subject-based fallback for legacy commits. See [macOS releases](releasing.md).

### Immediate follow-up fixes

When the Product Owner reports that the most recently committed fix still does not work, reproduce the remaining defect and make the next attempt without committing. Ask the Product Owner to verify the uncommitted result. After they confirm the defect is fixed, run the required validation and create a separate follow-up commit. Do not rewrite the earlier commit.

### Session boundaries

A session may cover any number of logical tasks within one Product Owner-authorized outcome; no task limit applies per session. Keep each commit focused and independently validated. Do not infer authorization for unrelated work from permission to continue.

Apply the task-state, compaction and stopping rules of `AGENTS.md` §12. Record a task's next step and conversation-only facts in the commit that completes it. Do not infer completion from a checkbox when the change is uncommitted or validation is incomplete.

A failed check, unresolved review finding or suspected defect prevents advancement to the next task, but does not by itself require asking the Product Owner or ending the current task. Investigate and repair within authorized scope, rerun invalidated checks and repeat review when §13 requires it. Escalate after two unsuccessful recovery attempts at the same blocker without new evidence, or when the approved budget is exhausted. A permission or authentication denial blocks the affected stage immediately; do not retry through another command or tool to bypass it. Stop dependent work for missing mandatory verification, a reserved decision, contradictory requirements or a discovery that invalidates the authorized outcome. Preserve unfinished work and evidence. Each task keeps its own commit and validation.

If a session stops before a commit, leave any `WORKING_PLAN.md` and the worktree intact, record the blocker in the handoff, and resume that same task next time.

### Delivery reports

For a requested security audit, use the full structured report in [Security Audit](SECURITY_AUDIT.md), including findings, coverage and evidence. The summary-only restrictions below (length, headings, tables and technical evidence) do not apply to that report. They still apply to delivery of changes to the audit instructions themselves.

For completed or interrupted repository work, provide an explicit delivery report: the conversation summary below. The handoff is the technical evidence listed below, kept in `WORKING_PLAN.md` or `.scratch/<task>/` and given on request. A requested prompt for another session uses the separate procedure below.

The conversation report is a bottom-line summary of at most three short lines, in this order: what was delivered and its completion status, with the commit; what failed, remains unverified or is blocked; and whether a Product Owner decision or action is needed. For a completed task requiring no action, say so rather than requesting confirmation. Add a line only for decisions made on the Product Owner's behalf (product decisions under §5 and delegated decisions under §14), listing every one of them with its principle rather than the most prominent one; observations from an exploratory section (§5); the open-question candidates of §5 when no plan has a ready task, one line each; a possible shared cause reported by `npm run fix:history`; or, for an interface change, a link to representative inspected screenshots or recordings from the required visual evidence. Do not add headings, tables, check lists or mechanism explanations to the conversation report. Do not invent a manual application check for documentation or internal changes.

Keep the handoff out of the conversation report. When work is interrupted or unfinished, link the handoff in one line; never link a deleted working plan. Failures, blockers and the next action always stay in the summary. Detailed evidence remains required under §10 and the list below. Do not create a permanent validation archive.

The handoff states, without restating work that Git records:

* for a defect fix, the output of `npm run fix:history`, and, when it reports a possible shared cause, a proposed structural initiative under §8 or a stated reason why none is needed;
* every product decision made on the Product Owner's behalf under §5, with the recorded principle each one followed;
* which validation passed;
* which validation failed or was blocked;
* whether unresolved failures remain;
* the exact next authorized task, if one remains;
* enough saved context for “continue” to resume identifiable authorized work in another session; supply a short task selector only when multiple unfinished outcomes would otherwise be ambiguous.

Never leave unresolved validation failures without identifying the next action needed to investigate them.

The direct follow-up rule above still applies when the Product Owner reports that the most recently committed fix does not work.

### New-session prompts

When the Product Owner asks for a prompt to start another session, provide one complete, concise, pasteable prompt on the first attempt. Include the new objective and the relevant context the receiving agent cannot recover from the repository: the owner's motivation, concrete observations and their verification status, decisions or rejected suggestions, unresolved alternatives, and task-specific authorization or review conditions. Include only what this conversation establishes and the new task needs; do not invent missing evidence or promote an agent suggestion into an owner decision.

The receiving agent owns bootstrap and repository inspection. Omit copied permanent rules, reminders to read instructions, Git state, and repository-recoverable task history. Keep a conversation-only constraint when it changes the new task's scope, even if it resembles a standing rule. A request to discuss a new objective remains a discussion; it is not a continuation of an unrelated initiative or a delivery report for the preceding task.

Before sending, check the prompt against the relevant conversation: can the next agent start the requested work without asking the owner to repeat known context? If the owner challenges an omission or redundant policy, reassess the whole prompt and return a complete corrected one, not just the explanation or the latest missing fragment. Drafting a prompt in conversation does not authorize repository edits.

---

## 13. Completion Criteria

Check scope, repository coherence and the highest applicable passing validation tier. Resolve missing coverage, documentation, required real-boundary tests and blocked checks. For every user-visible change check Apple's Human Interface Guidelines and the platform convention in `docs/PRODUCT.md` §1.3. Report unrecorded conflicts under §14.

When a working plan is required, satisfy it and extract durable knowledge before deleting it.

The primary reviews every completed diff against the request, tests, policy and validation evidence, including the affected-test assessment in §9.

Use an independent [reviewer](AGENT_ROLES.md#3-reviewer) for shared interaction state, process or persistence boundaries, major architecture and High Risk changes under Development §9. Also require review for bulk test removals or migrations that risk losing coverage and for rewrites that could lose requirements, exceptions or architectural constraints. These risks apply even to Low or Minimal Risk changes.

Verify changed user-visible behavior and nearby states. The primary checks contained flows. A separate [product verifier](AGENT_ROLES.md#4-product-verifier) checks changes across interaction states or process/platform boundaries and other High Risk user-visible changes. Ordinary internal edits outside the review triggers need neither role.

One reviewer pass may cover related, authorized tasks with a common review question. Before the first commit, validate each intended revision and have the reviewer assess each step and their combined effect. For A then B, supply the diff and evidence for A, the incremental diff for B and the cumulative diff and evidence for A+B. Preserve task order, budgets, records, product verification and separate commits. Review separately if a step needs earlier approval, review or commit, or if any intermediate revision cannot be verified.

After validation, the two roles may work in parallel on the same revision in separate contexts if they can avoid contention for files, artifacts and test resources. Keep test runs serial under §10. Give the reviewer the validation record immediately. Follow [Agent Roles §4](AGENT_ROLES.md#4-product-verifier) for the verifier's independent scenario selection and evidence order. Keep the two assessments independent until both report.

Resolve meaningful findings and rerun affected checks. Repeat a pass only when corrections materially invalidate it. A full repeat is required only for substantial, architectural, high-risk or likely-regressive corrections. `No meaningful issues found` and `No meaningful product issues found` are successful outcomes when those roles are used.

---

## 14. When to Ask the Product Owner

Ask the Product Owner instead of guessing when:

* two reasonable interpretations would produce different user experiences outside the explicit principle-directed delegation in §5;
* a material requirement gap is outside that delegation, or requirements contradict one another;
* a proposed behavior change extends beyond what the Product Owner requested or authorized;
* a proposed data or persistence-model change extends beyond what the Product Owner requested or authorized;
* a major architectural decision has not been explicitly authorized;
* a technical choice is reserved by `AGENTS.md` §6 or explicitly reserved by the Product Owner;
* backward compatibility or migration behavior is unclear;
* destructive behavior is not explicitly defined;
* an implementation choice could significantly constrain future product development.

For ordinary implementation details that do not affect these areas, make a reasonable decision and proceed.

When requesting an optional preference on a reversible choice already within delegated authority, recommend one concrete action and state “if you do not answer, I will do X.” Give the owner a reasonable opportunity to respond and continue independent work meanwhile. If the answer is required for a reserved decision, explicit confirmation, platform permission, destructive action, or final acceptance, state that the dependent action waits for an answer. Silence never supplies that authorization. Do not turn routine engineering choices into questions merely to attach a default.

Ask once, early. Collect the material gaps, scope boundaries, priorities, delegated decision areas, verification obligations and budget needed for initiative approval in one exchange. After approval, interrupt only for the reserved decisions above, a missing mandatory capability or owner check, a permission/authentication action that requires the owner, exhausted recovery or budget under §12, or a discovery that invalidates the authorized outcome. Resolve ordinary engineering choices and explicitly delegated details autonomously, record the reasoning in the handoff, and list delegated decisions in the delivery report. An initial approval does not waive a newly discovered reserved decision. Report a new manual-verification obligation promptly with its cause and the revised estimate; never defer a required pre-commit check merely to reduce interruptions.

These are not reasons to interrupt: wanting an already-authorized piece of work confirmed, wanting reassurance that an approach is acceptable, reporting progress, or asking whether to carry on with the task in hand.
