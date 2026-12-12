# Testing review

Status: Awaiting owner acceptance

The owner approved the full testing review on 2026-12-12 in Codex. Start at `f9cc2319`. Improve ordinary feedback first, then reduce local Electron launches and macOS CI work. Preserve product behavior, failure cases, real process boundaries, screenshot ownership, release checks and isolation. No publishing, dependency changes or reductions in coverage thresholds. The agent chooses representative cases and test structure under [test selection](../docs/DEVELOPMENT.md#choosing-test-coverage) and [ADR 0033](../docs/decisions/0033-browser-component-test-tier.md). Reserve changes to required validation, native behavior or product requirements for the owner.

Six working tasks including the reported window interference. Two of 12 repair cycles used for a stale conformance reference and import formatting. Escalate two unsuccessful cycles at the same blocker. One separate closure task remains. Tasks use [risk-based validation](../docs/DEVELOPMENT.md#risk-based-validation).

| ID | Scope and acceptance | Tier | Status |
| --- | --- | --- | --- |
| C | Split the checks in `.github/workflows/test-and-build-app.yml` into static, coverage and Chromium Ubuntu jobs. Keep the aggregate required by smoke and publication. Verify the graph in `scripts/web-release/workflows.test.mts` and update the Development Reference. | Low, npm run check | Done |
| W | Prevent the reported window interference. Inspect the hidden test entry, About activation and native focus allocation in Electron specs and Playwright configs. Prove subsequent activation stays hidden and preserve real focus coverage. | High for shared fixtures, full hidden validation, audit and reviewer | Done |
| E | Group identical prefixes in `src/domain/emoji-completion.test.ts`. Keep all 19,526 expected pairs for 12,142 distinct queries. Focused runs measured 2.20 s before and 1.40 s after. | Low, focused and static | Done |
| P | Move 20 candidate executions from Electron to renderer tests where equivalent. Six inline-expansion (virtualization and Vim motion/creation), five command-panel (borrowed focus, rich and mode selection), four strikethrough, four counted vim-image-caret motions and workspace-tabs gt/gT with real Shift order. Update Vim conformance and reason counts. | Low, focused, browser, governance and timing | Done |
| A | Audit all 83 original untagged declarations including P and tagged Electron risks. Move supported cases, preserve native representatives, improve admission in the reason checker, tests and Development Guide. Moved 28 more executions. 43 untagged legacy declarations remain. | Low, npm run check and timing | Done |
| L | Reassign portable Electron cases in mixed specs or `config/testing/electron-platforms.ts`, verify discovery, Linux Electron and macOS hidden execution. Compare with the matched pre-migration timing and summarize in Development Reference. | Low, npm run check, Linux and timing | Done |

The owner approved the visible-only cases in macOS CI and on explicit local request. All six tasks are delivered in `48b3eeff`, `bf05a0cf`, `bbfeb3eb`, `a984bff2`, `8fc55b43` and the W commit setting this status.

## Acceptance

The 48 migrations and 27 platform moves leave 644 Electron cases, with 22 shared between platforms. The [local comparison](../docs/DEVELOPMENT_REFERENCE.md#electron-and-chromium-allocation-2026-12-12) reduced launches from 703 to 655. It showed no wall-time saving in that pair. The hosted timing impact remains unmeasured until a later push.

W reproduced native show and focus after a second launch and blocked both in the test entry. `npm run check` passed. The ordinary `npm run test:e2e` passed all 641 hidden cases without a filter. The Linux container passed all 188 cases. The [visible selection](../docs/DEVELOPMENT.md#8-tests) matched exactly three `@native-focus` cases under `--list`. The final local validation did not run those focus cases. Real focus transfer on GitHub Actions remains unverified. The dependency audit reported ten moderate development-only findings and no production findings. Independent review found no meaningful issues.

Next task — wait for the owner to accept the delivered result and confirm no further review items remain. Check the default selection with `npm run test:e2e -- --list` and the focus selection with `npm run test:e2e:visible -- --grep @native-focus --list` without opening windows. Retire the plan and index entry after acceptance. Ten repair cycles and one closure task remain.
