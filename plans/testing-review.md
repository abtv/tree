# Testing review

Status: Blocked

The owner approved the full testing review on 2026-12-12 in Codex. Start at `f9cc2319`. Improve ordinary feedback first, then reduce local Electron launches and macOS CI work. Preserve product behavior, failure cases, real process boundaries, screenshot ownership, release checks and isolation. No publishing, dependency changes or reductions in coverage thresholds. The agent chooses representative cases and test structure under [test selection](../docs/DEVELOPMENT.md#choosing-test-coverage) and [ADR 0033](../docs/decisions/0033-browser-component-test-tier.md). Reserve changes to required validation, native behavior or product requirements for the owner.

Five planned tasks plus the reported window interference, 12 repair cycles shared across tasks (one used for stale conformance documentation), one separate closure task. Escalate two unsuccessful cycles at the same blocker. Tasks use [risk-based validation](../docs/DEVELOPMENT.md#risk-based-validation) and run in order. W precedes further local Electron runs. A blocked native check does not authorize a visible launch on the owner's desktop.

| ID | Scope and acceptance | Tier | Status |
| --- | --- | --- | --- |
| C | Split the checks in `.github/workflows/test-and-build-app.yml` into static, coverage and Chromium Ubuntu jobs. Keep the aggregate required by smoke and publication. Verify the graph in `scripts/web-release/workflows.test.mts` and update the Development Reference. | Low, npm run check | Done |
| W | Prevent the reported window interference. Inspect the hidden test entry, About activation and native focus allocation in Electron specs and Playwright configs. Prove subsequent activation stays hidden and preserve real focus coverage. | High for shared fixtures, full hidden validation, audit and reviewer | Blocked |
| E | Group identical prefixes in `src/domain/emoji-completion.test.ts`. Keep all 19,526 expected pairs for 12,142 distinct queries. Focused runs measured 2.20 s before and 1.40 s after. | Low, focused and static | Done |
| P | Move 20 candidate executions from Electron to renderer tests where equivalent. Six inline-expansion (virtualization and Vim motion/creation), five command-panel (borrowed focus, rich and mode selection), four strikethrough, four counted vim-image-caret motions and workspace-tabs gt/gT with real Shift order. Update Vim conformance and reason counts. | Low, focused, browser, governance and timing | Done |
| A | Audit all 83 original untagged declarations including P and tagged Electron risks. Move supported cases, preserve native representatives, improve admission in the reason checker, tests and Development Guide. Moved 28 more executions. 43 untagged legacy declarations remain. | Low, npm run check and timing | Done |
| L | Reassign portable Electron cases in mixed specs or `config/testing/electron-platforms.ts`, verify discovery, Linux Electron and macOS hidden execution. Compare with the matched pre-migration timing and summarize in Development Reference. | Low, npm run check, Linux and timing | Done |

For P and A map removed assertions to focused and retained Electron coverage, preserve requirement references, inject temporary faults and restore the working inputs. Reuse valid evidence. Compare hidden runs with identical filters. The initial interrupted timing is unusable. CI at 1.2.0 had 367 and 387 seconds for macOS Electron steps and 130 seconds for Linux. Hosted effects remain unmeasured until a later push.

## Owner involvement

No pre-commit product checks expected. W needs a decision on where visible-only scenarios run. If the local dependency image is stale the owner runs `make setup` for L. The agent verifies local tests, CLI and container access on use. After six substantive tasks, one final acceptance round to review the results, limitations and remaining concerns before retirement.

W detected late native show and focus after second-instance. The regression failed before interception and passed afterwards. All 689 hidden cases passed in 183.85 s with the fix. Three explicit native focus tests require a dedicated desktop. Keep W pending the owner's choice of CI plus opt-in local execution or a scheduled full local run. Continue independent migrations without visible windows.

The 48 migrations and 27 platform moves leave 644 Electron cases. The hidden comparison went from 703 to 655 launches and 183.85 to 189.13 seconds. All 641 hidden cases passed with the working guard, all 188 Linux cases passed, and discovery preserved the 22 shared cases. See [measurements](../docs/DEVELOPMENT_REFERENCE.md#electron-and-chromium-allocation-2026-12-12). The separate focus selector is `@native-focus`. The full local suite still includes it. Do not run the full suite while the owner is using the desktop.

Next task — W, await the owner's choice of where to run visible focus checks. Keep the hidden guard in the working tree. No other implementation task is ready.
