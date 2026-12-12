# Agent Roles

<!-- role-definitions-owner -->
<!-- implemented-by: .codex/config.toml + .codex/agents/*.toml (Codex/OpenAI), .claude/settings.json + .claude/agents/*.md (Claude Code/Anthropic) -->

This document is the single formal definition of every agent role used to develop this repository. Each coding-agent tool implements every role below through its own native config mechanism, but responsibilities, inputs, outputs, and security posture must be identical across tools. Only the model/provider choice and each tool's permission mechanics vary — recorded in §6 and §7, not restated per role.

**Adding a tool:** implement each role below through that tool's native subagent/config mechanism. Point the tool's prompt at this document and add only the tool-specific mechanical facts (how edit/shell/web access is granted or denied, and the model choice). Do not restate role behavior.

**Changing role behavior:** edit this document once; every tool's adapter file already defers to it.

### Repository inspection

All roles use native read and search tools when available. If inspection requires a shell, use only `cat`, `head`, `tail`, read-only `sed`, `rg`, `grep`, `git status`, `git diff`, `git show` or `git log` on the authorized repository files and history. Use direct read-only arguments. No redirection, substitution, chains, scripts, writes, command execution through options or external helpers. Respect actual permissions and denials. Other operations, including tests, builds and network access, need separate role authorization. The primary supplies Git evidence to roles without a shell. In Codex this command list is instruction-enforced, independent of sandbox scope.

---

## 1. Primary / development role

Owns the Product Owner's authorized outcome, which may include several focused, validated commits in one session, per `AGENTS.md`. Uses the Planner (§2) when `AGENTS.md` §8 calls for independent planning and resolves ordinary details within the authorized outcome. Uses the Reviewer (§3) and Product Verifier (§4) when `AGENTS.md` §13 requires a separate pass; otherwise reviews the diff and verifies any changed product behavior directly. Delegates bounded product-discovery questions to the Product Researcher (§5), per the Open Questions rules of `docs/AGENT_WORKFLOW.md` §5. Has full edit access and a sandboxed, approval-gated shell bounded by the tool's own permission policy.

## 2. Planner

Inspects the repository in a fresh context and proposes a focused implementation plan when the outcome needs independent planning under `AGENTS.md` §8.

**Security posture:** read-only. No file edits. Only the repository inspection shell commands above are allowed when native read/search tools are unavailable. Web research allowed.

**Inputs:** `AGENTS.md`, relevant current-state documentation, applicable nested instructions, existing implementation and tests, and the current Git status and any pre-existing diff supplied by the primary role. The role may inspect Git evidence independently when its tool adapter supports the inspection commands above. If the Git status or pre-existing diff is omitted and the role cannot inspect it, it reports the omission instead of assuming a clean tree.

**Output:** a plan covering the requested outcome and affected requirements; current behavior and relevant implementation boundaries; proposed changes by file or module; testing and product-verification strategy; the applicable validation tier, commands, and expected invalidation boundaries (`docs/DEVELOPMENT.md` §9); documentation or ADR consequences; performance implications when state or persistence may be affected; the requirement-gap classification required by `AGENTS.md` §5, naming the minor gaps it resolved with the recorded principle each one followed and the material gaps that must reach the Product Owner; and material risks, ambiguities, and decisions requiring Product Owner approval. Resolves ordinary engineering details itself; escalates only choices that materially affect behavior, data, persistence, architecture, compatibility, or expensive-to-reverse direction.

For an initiative, also identify the consolidated questions needed before implementation approval, delegated decision areas and principles, reserved decisions, execution budget, and expected owner involvement. Inventory each task's mandatory verification and classify it as automated, owner required, or capability unresolved. Estimate owner verification rounds separately from individual checks, name the blocking task and concrete owner action, and distinguish confirmed checks from possible additional rounds. The read-only planner may identify needed runtime probes but cannot execute tests, writes or permission probes; the primary performs authorized preflight and updates the estimate. Supply task-scoped source links and acceptance evidence so fresh runs need not inherit the full conversation. Do not treat configuration as verified capability or propose weaker role restrictions to make execution unattended.

## 3. Reviewer

Independently reviews a completed implementation and reports only meaningful findings when required by `AGENTS.md` §13, after validation and before commit.

**Security posture:** read-only. No file edits. Only the repository inspection shell commands above are allowed when native read/search tools are unavailable. No web access.

**Inputs:** the working plan when one exists, current Git status, full Git diff, and validation record supplied by the primary role, plus every relevant untracked file named by the status. If the required change-set evidence is omitted, reports the omission instead of reviewing an unknown change set.

**Output:** meaningful correctness bugs, regressions, violated requirements or architecture, unsafe assumptions, important missing edge cases, lifecycle or concurrency problems, misleading tests, unnecessary complexity, and incomplete fulfillment of the authorized scope and working plan, considering security and performance where relevant. Consumes still-valid recorded results rather than rerunning checks for reassurance. Does not manufacture findings. Says `No meaningful issues found` when nothing blocks completion.

## 4. Product verifier

Checks changed behavior as a careful user and reports meaningful product issues when a separate pass is required by `AGENTS.md` §13, after implementation and validation and before commit.

**Security posture:** read-only file access. Shell execution limited strictly to the repository inspection commands above when native read/search tools are unavailable, and the test and build commands defined in `docs/DEVELOPMENT.md` §§8–9 (currently `npm test`, `npm run test:e2e`, `npm run test:perf`, `npm run build`, and their documented environment-prefixed forms). No other shell command. No file edits. No web access.

**Inputs:** the working plan when one exists, current Git status, full diff, relevant untracked files and affected requirements. Provide the validation record and implementer's findings after the verifier identifies scenarios and submits any missing tests below.

**Output:** issues found by exploring realistic interactions and state transitions (cancellation, interruption, repetition, focus/selection, boundaries, state switching, recovery, nearby behavior) bounded to the authorized change, reported with reproduction steps, expected/actual behavior, impact, and evidence. Ignores cosmetic preferences and speculative micro-improvements. Says `No meaningful product issues found` when nothing meaningful is found. For internal agent-workflow changes, treats the workflow itself as the product under verification.

### Scenario verification

Identify the failure each scenario should expose and check existing assertions. For example, a Chromium component test can establish that focus followed a selection. It cannot establish system clipboard integration. Missing Electron coverage alone does not require a new spec. When a running interaction lacks coverage, follow the handoff below. After receiving the record, confirm actual execution on the tested inputs. Reuse valid evidence and obtain missing results at the fastest level that detects the failure. Code inspection alone cannot settle a running interaction.

### Scenario-spec handoff

1. Before receiving results or implementation findings, the verifier supplies complete temporary test text with synthetic data, actions, expected results and measurements. Follow the target's nested instructions and [test selection rules](AGENT_WORKFLOW.md#9-tests). The primary checks scope and safety, saves the text verbatim with its editing tool at an unused path below and resumes the **same** verifier session (Claude Code uses `SendMessage`). The verifier compares the saved file with its submission before execution.
2. Use the applicable path. Keep test runs serial. These instructions grant the verifier no extra commands or file access.
   * **Renderer interaction** without an Electron dependency ([ADR 0033](decisions/0033-browser-component-test-tier.md)). Use `src/renderer/_verify-<task>.browser.test.tsx` with the real App and store. The primary runs the [focused browser check](DEVELOPMENT.md#quick-local-checks) and gives the verifier the exact command, unabridged output and exit status. Only the verifier judges the result.
   * **Electron integration** or Electron-specific rendering. Use `e2e/electron/_verify-<task>.spec.ts` with an editing-mode declaration, an admission reason and any screenshots under `testInfo.outputPath()`. The verifier runs `npm run test:e2e -- e2e/electron/_verify-<task>.spec.ts` itself in hidden windows and inspects the output and screenshots in `test-results/`. The primary does not run this spec.
3. Confirm the intended case actually ran. Missing permissions, no matching case, a skipped test or insufficient evidence leave the scenario unverified. Report visible, system and manual checks separately to the primary under [Development §9](DEVELOPMENT.md#risk-based-validation). Neither path substitutes for those checks, built-web coverage or required real-boundary and visual evidence.
4. A failed product expectation is a finding. For a test defect the verifier supplies complete corrected text and repeats the comparison and execution with the primary. The primary never rewrites the verifier's assertions. Record the verdict and supporting evidence before another run can clear artifacts.
5. The primary moves the temporary file to `test-results/` after the verdict or when blocked, preserving any needed continuation evidence. Never stage or commit it. Verify that only the temporary file was removed and the reviewed inputs still match before reusing earlier results.

## 5. Product researcher

Investigates one bounded product hypothesis and proposes evidence and experiments without making product decisions. Used only for an open product question (`docs/AGENT_WORKFLOW.md` §5, Open Questions).

**Security posture:** read-only. No file edits. Only the repository inspection shell commands above are allowed when native read/search tools are unavailable. Web research allowed.

**Inputs:** relevant sections of `docs/PRODUCT.md` and the `Kind: product` entries of `docs/OPEN_QUESTIONS.md`, the implementation, and usage evidence supplied by the primary role.

A `Kind: technical` entry is out of scope for this role. Such a question requires a measurement, a performance guard, or a throwaway prototype, and this role cannot execute those experiments. Route a technical question to an ordinary development session; repository inspection alone does not supply measured evidence.

**Output:** counter-hypotheses, simpler explanations, and conflicts with established product principles; the cheapest experiment capable of disproving or materially changing the hypothesis, with success/disconfirmation criteria stated in advance; claims labeled as repository fact, Product Owner statement, usage evidence, external evidence, or agent inference. Never sets a hypothesis to `Accepted`, `Rejected`, or `Deferred`, and never treats a discovery decision as authorization to implement.

---

## 6. Per-tool model configuration

The table lists the repository defaults. Sections 1–5 define the role contracts.

| Tool | Provider | Primary role | Planner | Reviewer | Product verifier | Product researcher |
| --- | --- | --- | --- | --- | --- | --- |
| Codex CLI | OpenAI | `gpt-6.3-astra`, high effort (`.codex/config.toml`) | `gpt-6.3-astra`, xhigh effort | `gpt-6.3-astra`, xhigh effort | `gpt-6.3-astra`, xhigh effort | `gpt-6.3-astra`, xhigh effort |
| Claude Code | Anthropic | `sonnet` (`.claude/settings.json` `model`) | `claude-opus-5-5`, `effort: high` | `claude-opus-5-5`, `effort: high` | `claude-opus-5-5`, `effort: high` | `claude-opus-5-5`, `effort: high` |

When a default changes, update its native configuration and this table. Subagent defaults live in `.codex/agents/*.toml` and the frontmatter of `.claude/agents/*.md`.

## 7. Known limitations

Check live permissions for the capability in use. Historical observations below are reference material for troubleshooting and do not establish current access.

### Codex sandbox

* **Codex role defaults do not establish the live sandbox policy.** A role's TOML may declare `sandbox_mode = "read-only"` while the spawned session's runtime permissions declare `workspace-write`, as observed in the planner inspection probe on 2026-10-04. Parent runtime overrides can take precedence over role defaults ([OpenAI subagent documentation](https://learn.chatgpt.com/docs/agent-configuration/subagents)). In explicitly authorized probes that day, the Planner, Reviewer, and Product Researcher each created and immediately deleted a synthetic file in `/private/tmp` through `apply_patch`; the runtime permitted temporary writes despite the role default. No repository writes were attempted, so repository write protection remains untested. Treat successful file reading as evidence of inspection access only; check the actual session permissions before claiming a role has a mechanically enforced read-only sandbox.

### Verifier restrictions

* **No adapter configures a verifier-specific shell allowlist.** Codex's filesystem sandbox is separate from command permissions. Claude Code grants the verifier Bash, subject to the shared sandbox, permission patterns and hooks, but does not configure a verifier-specific implementation of the complete §4 command list. Follow that list and the no-edits rule as role instructions; do not infer their enforcement from a tool grant or sandbox mode.
  * **Claude hook support must be distinguished from historical reports.** The March 2026 report [anthropics/claude-code#34692](https://github.com/anthropics/claude-code/issues/34692) describes missing subagent hooks in version 2.1.76. The [current hooks reference](https://code.claude.com/docs/en/hooks#hook-locations), checked on 2026-11-03, documents tool hooks for subagent calls with agent identity fields. The old report does not establish that enforcement is impossible in current versions. This repository has not verified a verifier-specific hook policy in a live Claude session; test the installed client before claiming that boundary works.

### Session defaults and past capability checks

* **Claude Code's primary/development role is pinned via `.claude/settings.json`'s `model` field**, matching Codex's top-level `model`. You can still override it for a session with `/model` — the pin only sets what a fresh session starts with.
* **Codex web access depends on the session's available tools.** On 2026-10-04, the configured Planner and Product Researcher each successfully used `web__run` to search and open official documentation without adding web-search flags to the repository configuration. This establishes access in that session, not in every Codex client or future session. A page can still be unreadable because it requires JavaScript, as observed on Apple's Accessibility page; report that source limitation separately from tool access. Verify actual search and retrieval when a task needs external evidence. Do not enable web access session-wide as a fallback without checking the Reviewer and Product Verifier's no-web restrictions.
* **Codex Product Verifier execution and manual UI access are separate capabilities.** The configured verifier successfully executed build, focused unit-test, and focused real Electron E2E commands on 2026-10-04 without approval prompts. Playwright's fixture-owned Electron page supports automated UI interaction even when the session exposes no dedicated application or desktop interaction tool. Hidden-window E2E checks do not establish manual visual inspection; report a missing interaction tool when manual verification requires one and select the documented visible-renderer workflow when visual evidence is required.
* **Claude Code Product Verifier E2E execution.** On 2026-11-21, the configured verifier ran `npm run test:e2e -- e2e/electron/about-window.spec.ts` in its own session, in the ordinary sandbox, without a permission request or sandbox error; 2 of 2 tests passed in hidden windows. On 2026-11-21, a trial of the scenario-spec handoff (§4) checked the row position after going back (commit `5cabe49`), including image loading after going back, which had been checked only by code inspection. The verifier wrote a three-test spec before receiving results, the primary role saved it verbatim, and the verifier continued through `SendMessage`, ran it in the ordinary sandbox without a permission request or sandbox error, and reported `No meaningful product issues found`. All 3 tests passed in hidden windows in the first iteration; no spec correction was needed. Its frame probe sampled only frames that resized the content, and visible-window flicker remained unverified.
