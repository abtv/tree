# Faster local checks and Electron CI

Status: Deferred

On 2026-12-12 the Product Owner requested a plan for later. Only this document and its index entry are authorized. No task is ready. A generic request to continue leaves this initiative deferred. The owner accepted the first testing review and the second testing stage on 2026-12-20; their plans are retired.

**First task after activation** — W1, measure the complete hidden Electron suite with 4, 6, 8 and 10 workers. Before starting, record the owner's authorization for W1 alone or the whole proposed scope, the agreed budget, the actual starting revision and the next task in this plan and the index. Use Codex. Check for intervening changes since the planning reference `66a287b4`.

On 2026-12-25 [ADR 0053](../docs/decisions/0053-macos-tests-run-locally.md) removed the hosted macOS shards. Task L and the hosted Mac figures below no longer apply as written; revise them with the owner before activation.

## Outcomes and starting evidence

Preserve regression detection and a usable desktop first. Reduce elapsed time for the full local runs, then reduce demand for macOS runners. The owner has more Linux runners available. A slower Linux job can be worthwhile if it releases Mac capacity. Measure the effect on the last required job separately. The earlier goals of 250–350 Electron cases and 100–150 Mac-only cases are exploratory. This initiative preserves the scenario set.

| Workload | Evidence at planning time | Proposed target |
| --- | --- | --- |
| Hidden Electron on the original Mac | [Local comparison at `4dd0a077`](../docs/DEVELOPMENT_REFERENCE.md#desktop-component-coverage-and-private-electron-timing-2026-12-12). Six workers, 421 cases, 463 launches. Playwright median 161.17 s, range 132.83–174.45 s in three runs. Excludes build and native run. | Aim for 120–130 s. Investigate the remaining cost to reach 90 s. Report total command time as well. |
| Chromium components | 344 cases. Local standalone median 13.12 s. One run inside `npm run check` took 19.72 s. | Keep both local component medians at or below 20 s. Report the slowest run too. |
| Full `npm run check` | One local run during development of `66a287b4` took 74.16 s including Vitest durations of 33.64 s for coverage and 14.26 s for Chromium. | Explore 45–50 s. The two test stages alone took 47.90 s, so measure their costs before optimizing static checks alone. |
| Platform coverage | 470 distinct Electron cases. Local private 421 and system 53 overlap on four. Hosted macOS 286 and Linux 210 overlap on 26, leaving 260 Mac-only. | Preserve the exact scenario union, the intentional overlap and every native and pixel obligation. Reduce Mac runner time where portable coverage permits. |

Launch phases used 530.82 of 888.67 summed test seconds at the historical medians. At those costs even perfect scheduling on six workers takes at least 148.1 s. A 90 s run on six workers would require at least 348.67 fewer summed seconds. More workers can change the cost of each launch. Measure this effect before predicting savings.

[GitHub Actions run 49031099998](https://github.com/abtv/tree/actions/runs/49031099998) passed at `5f29a355`. Electron test steps took 224 and 244 s on Mac, 107 and 124 s on Linux. Complete shard jobs totaled 557 Mac and 329 Linux runner-seconds. The native step took another 58 s within a separate 133 s Mac smoke job. The Ubuntu component step took 38 s. These jobs ran different scenarios with different concurrency. Use this run as a reference only.

## Proposed work

Six working tasks, up to 12 repair cycles and one separate closure task after acceptance. None used. A cycle is one repair and its invalidated checks. Stop after two unsuccessful repairs of the same blocker without new evidence. Apply [workflow §8](../docs/AGENT_WORKFLOW.md#8-plans-and-architecture-decisions) and [validation §9](../docs/DEVELOPMENT.md#risk-based-validation). Update this plan in each task commit. A measured decision to retain the existing setup is a valid result. Missing mandatory validation leaves the task blocked.

| ID | Work and expected files | Depends on | Acceptance evidence and validation tier | Status |
| --- | --- | --- | --- | --- |
| W1 | Profile concurrency using `scripts/e2e-diagnose.mts`, `scripts/e2e-timing.mts` and `scripts/e2e-execution.mts` unchanged. Record results in `docs/DEVELOPMENT_REFERENCE.md`. | Explicit activation | Three comparable rounds or a documented safety stop. Identify the best safe candidate, the slowest files and the effect on startup and worker load. Minimal for the report. | Planned |
| W2 | Confirm the candidate. If justified, change only the local hidden default in `config/testing/playwright.config.ts`. Cover the setting in `scripts/electron-platforms.test.mts`. Update `docs/DEVELOPMENT.md` and its reference. | W1 | Apply the decision rule below. Verify full hidden execution, screenshot stability, unchanged CI worker counts and serial system execution. Low for local configuration. | Planned |
| R | Measure existing reuse and audit eligibility against `e2e/electron/fixtures.ts`, `shared-application.spec.ts` and `shared-application-memory.spec.ts` in that directory. Record the recommendation in `docs/DEVELOPMENT_REFERENCE.md`. | W2 | Matched fresh and reload results, fault and memory evidence, and at most one proposed next group with an explicit reset contract or a reason to stop. Minimal for the report. New adoption requires a separate High Risk decision. | Planned |
| L | Move one verified group of portable cases using `config/testing/electron-platforms.ts` or tags in `e2e/electron/*.spec.ts`. Check `scripts/electron-platforms.test.mts` and `scripts/electron-workflow.test.mts`. Update the Development Reference. | W1 | Prove both platform selections and run the affected boundaries. Preserve the four required shards. Report actual hosted cost when available and separate any estimate. Low for allocation only. | Planned |
| C | Profile the eleven stages of `npm run check`. Optimize the largest measured avoidable cost in `package.json`, `config/testing/vitest*.mts` or the affected `scripts/` runner. Cover changes in `scripts/vitest-config.test.mts` or the runner's tests. Update the Development Guide. | W1 | Compare the complete command, stage results, cold and warm runs, coverage reports and failure behavior. Low for orchestration only. | Planned |
| A | Consolidate results and limits in `docs/DEVELOPMENT_REFERENCE.md`, current commands in `docs/DEVELOPMENT.md`, status in this plan and `plans/README.md`. | W2, R, L, C | Show matched before/after results, unchanged coverage, rejected changes, unverified hosted effects and the delivered commit. Minimal for documentation. Mark both records `Awaiting owner acceptance`. | Planned |

Follow the listed order. L and C are independent of a decision to expand reuse. If the owner authorizes a single task, leave the remaining tasks planned until authorized.

## How to run the comparisons

**W1 and W2.** Read [Electron instructions](../e2e/electron/AGENTS.md) and [parallel execution](../docs/decisions/0012-parallel-e2e-execution.md). Record `npm run validation:snapshot`, host, display, power mode, tool versions and the case list from `npm run test:e2e -- --list`. Use the same inputs and reset policy throughout. Run suites sequentially, with no other test or performance run on the machine. Use the supported host execution mode for Electron.

```sh
npm run test:e2e:diagnose -- --workers=6 --json-output=.scratch/test-speed/w6-1.json --reporter=dot,json
node scripts/e2e-timing.mts .scratch/test-speed/w6-1.json
```

Change the worker count and report name for each run. Use orders 6/4/8/10, 10/8/4/6 and 8/6/10/4. Allow roughly 30–40 minutes for this first comparison at historical speeds. Record command and Playwright times, median, range, paired differences, launches, phase totals, resets, teardown and per-worker totals. Record CPU and memory pressure where observable. Stop increasing concurrency if it interferes with work. Treat an unavailable resource measurement as unknown.

Check case identities and require one passing attempt per expected case. Keep failed, skipped, retried or incomplete runs visible and investigate them. Never average them into a passing sample. For the most expensive files, identify the regression that requires Electron and flag any cheaper reliable coverage for future review. Keep all tests in this comparison.

In W2, pair each candidate run with the six-worker run from the same round. If an alternative wins safely in W1, compare it with six workers in two additional pairs with reversed order. Change the default only with at least 10% lower median Playwright wall time, wins in four of five pairs, no regression in total command time, no new instability, no desktop interference and acceptable resource use. Otherwise retain six. Keep `fullyParallel` off and preserve [screenshot checks](../docs/DEVELOPMENT.md#screenshot-rendering-scale). Verify that the local default without an override matches the chosen count. Leave visible and system runs serial, the CI default at four and hosted Mac shards at three workers each.

**R.** Use the [existing controls](../docs/DEVELOPMENT.md#8-tests) at the chosen worker count. Compare `--shared-reset=fresh` and `--shared-reset=reload` with identical selections and unique reports. Start with `navigation.spec.ts`, `tab-structure.spec.ts`, `vim-text-editing.spec.ts` and `vim-navigation-and-visual.spec.ts` under `e2e/electron/`. Confirm whole-suite impact with two pairs in opposite orders. Count actual launches and reset failures separately from deliberate fault probes.

Run `npm run test:e2e -- e2e/electron/shared-application.spec.ts --workers=1`, `npm test -- scripts/e2e-shared-application.test.mts` and `npm run test:e2e:memory`. Check that deliberately retained state or failed resets are detected. Inspect successor state in different orders, delayed IPC and writes, renderer loss, bounded teardown, listener counts and memory growth against fresh controls. Reject expansion if a leak remains unexplained or the full-run saving does not repeat.

Keep fresh processes by default under [ADR 0021](../docs/decisions/0021-worker-owned-e2e-application-reuse.md). Exclude startup, restart, persistence, quit, native shortcuts, custom launches, clocks, media emulation, replaced handlers and unsupported seeds. A failed reset must fail the test and invalidate the owned process. Never conceal it with a retry. An expansion proposal must identify the eligible cases, state to clear, a failure control, expected saving and a way to return to fresh launches.

**L.** Rank Mac-only groups by measured cost. Check [platform rules](../docs/DEVELOPMENT_REFERENCE.md#linux-container-tests) and the [workflow](../.github/workflows/run-electron-e2e-tests.yml). Compare stable case identities before and after, including mode, overlap and both shards per platform. Run `npm run test:e2e:linux` under Xvfb and the affected hidden Mac specs. Keep native paths and [original-host pixel comparisons](../docs/decisions/0039-screenshot-baselines-compared-on-the-capturing-host.md). Keep the held edge drag on Mac until Linux satisfies its original distance assertion. Preserve Linux zero retries, [Mac sharding](../docs/decisions/0034-macos-electron-e2e-shards.md), memory and release gates. Report queue delay, slowest required job and total runner time per platform including setup, build and retries. Include the native smoke step once. Use comparable hosted runs for savings claims.

**C.** Time complete commands on matching inputs, with a cold control and at least three alternating warm pairs. Check repeated setup, expensive coverage files and independent static checks first. Preserve the [eleven stages](../docs/DEVELOPMENT.md#9-full-validation), isolation, thresholds, test discovery, reports, build and nonzero exit for each failed stage. Demonstrate a deliberate failure for each changed path. Aim for at least a 10% reduction in warm median time and wins in at least two of three pairs. Reject stale results, extra contention or a repeatable cold slowdown.

Measure `npm run test:browser` separately and within the full command. Check [quick feedback](../docs/DEVELOPMENT.md#quick-local-checks) with `npm run test:e2e:changed -- --quick src/renderer/use-command-panel.ts` before and after. Preserve its selected tests and hidden execution. Report its duration separately from full validation.

## Owner involvement

The owner can authorize W1 alone or the proposed six-task scope and budget later. Delegate ordering within experiments, representative cases and reversible local tuning within the rules above. Reserve wider process reuse, shared fixture or toolchain changes, new dependencies or permissions, product or architecture changes, validation policy, screenshot ownership, CI topology, pushing, dispatch and release for separate decisions. No new product requirement or ADR is proposed.

| Tasks | Automated verification and unresolved capability | Owner action and timing |
| --- | --- | --- |
| W1, W2, R, L | Check host access and the original Mac display when execution starts. Keep windows hidden, shortcut registration stubbed and clipboard private. Reject popup menus, native dialogs, focus transfer and external launches. | No routine manual checks. Never use a visible or system run on an occupied desktop. |
| R, L | Verify the local Docker service and prepared image for Linux memory and functional coverage. Hosted measurements need a suitable completed run. | If the image is missing or stale, only the owner runs `make setup` before those checks. A hosted comparison may need a later owner-authorized publication or dispatch. |
| W2, L, C | Run affected tests and `npm run check` for executable changes. Verify that the full validation path still detects failures. | No product interaction is planned. Stop before crossing a reserved boundary. |
| Any separately authorized High Risk change | Require independent review, `npm run check`, full hidden `npm run test:e2e`, `npm run audit` and the [system selection](../docs/DEVELOPMENT.md#8-tests) on the same revision. Hidden execution cannot prove real focus, global shortcuts or clipboard behavior. | Possible additional pre-commit round on an explicitly available isolated Mac. No free-desktop permission carries over from earlier work. |
| A | Reuse valid evidence. Verify documentation with `npm run format:check:changed` and `npm run check:docs` for all documentation-only tasks. | One final acceptance round after delivery. Retire this plan and index row only after explicit acceptance. |

No confirmed pre-commit owner verification rounds, keyboard checks or Retina checks are expected in scope. Reassess capabilities at activation. Retain failed evidence during investigation and move durable conclusions into the guide or reference before closing.
