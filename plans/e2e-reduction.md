# E2E Test Reduction and Browser Test Tier

Status: Awaiting owner acceptance
Next task: none until the Product Owner accepts or rejects the result (see Acceptance)

## Objective

Make local and CI checks faster by moving Electron E2E coverage to the lowest level that detects each failure, while keeping distinct native boundary, rendering, native-input and important failure coverage, and stop E2E growth from returning. Requested by the Product Owner on 2026-11-30 after an audit of the suite and its history.

Sources: `AGENTS.md` §§8–10 and 13; `docs/AGENT_WORKFLOW.md` §9 ("Selecting the test level", "Defect-first workflow", "Boundary testing") and §11; `docs/DEVELOPMENT.md` §8 ("Choosing test coverage" with "E2E admission", "Vim end-to-end coverage", "Editing-mode end-to-end coverage"), §9 ("Risk-Based Validation") and §11; `docs/VIM_CONFORMANCE.md`; `docs/DEVELOPMENT_REFERENCE.md` §3 and §4; ADR 0006, ADR 0021; `e2e/electron/AGENTS.md`.

## Scope limits

- No product behavior, production source, persistence or IPC change. A task that would need one stops and records a finding.
- Applies to `e2e/electron/` only. Browser (`e2e/web/`), smoke and perf suites are out of scope.
- Do not change screenshot tolerances, timeouts, retries, isolation, ADR 0021 eligibility or coverage thresholds.
- Keep `AGENT_RULES_MAX_BYTES`; new agent-rule text replaces or shortens existing text.
- Browser-tier tests assert DOM state, focus, caret, selection and geometry. Committed screenshot baselines stay in Electron.
- Audit estimates below are candidates, not quotas.

## Authorization

- Scope: the whole initiative, explicitly authorized by the Product Owner on 2026-11-30 (item 1 policy, item 2 cleanup, item 3 browser tier). Coding tool: Claude Code.
- Owner decision on 2026-11-30: the browser tier uses Vitest Browser Mode with the Playwright provider (`@vitest/browser-playwright`, exactly pinned to the installed `vitest`; add `playwright` only if the provider requires it as a peer).
- Reserved for the Product Owner: any other new dependency or runner (for example `vitest-browser-react`); raising the agent-rule byte budget; any production source change; edits to `.claude/settings.json`.
- Never remove a case that is the last coverage of a native boundary, rendered state, native input path, important failure path or owner-reported defect regression.

## Priorities and delegated decisions

Priorities: (1) lose no distinct coverage; (2) fewer Electron launches and less summed launch time; (3) simpler retained tests.

The agent decides, using these principles:

- **Move, remove or merge.** Use the lowest level that detects the failure: unit or property, real-store App, hook or jsdom, browser tier, then Electron. Keep one representative per distinct dispatch path, editor, rendered state and failure path. When a lower harness cannot set up the production precondition, merge the variants into one launch instead (example: the App harness lost Agenda Replace mode, `docs/DEVELOPMENT_REFERENCE.md` §4).
- **Editing modes.** One mode by default; both only for the mode differences listed in `docs/DEVELOPMENT.md` §8.
- **Fault proof.** For each rule family whose lower-level coverage is new or was matched only by title, add one temporary production fault, show that the retained test fails, restore the code, and record it in `.scratch/e2e-reduction/<task>.md`. Use `npm run test:mutation` only for a small module.
- **Browser harness layout.** Tests are `src/**/*.browser.test.tsx`; shared helpers stay in `src/renderer/test/`; separate `config/testing/vitest.browser.config.mts`; excluded from the unit config and Stryker; Chrome channel on macOS and Chromium on Linux, as in `config/testing/playwright.web.config.ts`; trusted input through `userEvent` from `vitest/browser`.
- **Shared fixtures.** Avoid changing `e2e/electron/fixtures.ts`; a batch that changes it becomes High Risk.

## Budget

- Execution: 15 working tasks (T1, T2, B1, C1–C10, F1, F2). Final owner acceptance applies.
- Recovery: 30 fix cycles in total, at most 4 per task; after the fourth, record a blocker.
- Closure allowance: 1 repair task and 3 fix cycles after a rejected acceptance. Waiting for acceptance uses neither budget.

## Batch procedure (C1–C10)

1. List the runtime cases with `npm run test:e2e -- --list <specs>` before changing anything.
2. Classify each case as keep, merge, move or remove. Map every removed case to its retained tests by name in the scratch evidence. For each removal, find the commit that introduced the case (`git log -S'<title>' -- <spec>`); when it came from a `fix(...)` commit, read the fix and keep the regression at a level that reproduces its mechanism (real focus movement, native default action, layout, IPC or persistence), recording the verdict in the evidence.
3. Add missing lower-level coverage first: App, hook or jsdom with a real store, or the browser tier for layout, caret or trusted input.
4. Remove cases that lower levels cover; merge data or command variants into one launch; remove mode doubling where no mode difference is asserted; delete `screenshot({ path })` captures that nothing compares and every `.scratch/` path; replace setup typing with `seedDocument`.
5. Give every retained case in the touched specs a reason tag and lower its count in `config/testing/e2e-reason-baseline.json`.
6. Delete orphaned snapshots; update `config/testing/electron-platforms.ts` when a spec is deleted; keep `@requirement` markers (boundary sections need one under `e2e/`).
7. Update `docs/VIM_CONFORMANCE.md` and the `docs/DEVELOPMENT.md` §8 text that names retained cases or counts.
8. Validate (Low Risk): `npm run check`; `npm run test:e2e -- <touched specs>`; the new focused tests; `--list` case counts before and after.
9. An independent reviewer checks the mapping against the diff. Commit with the plan update.

## Tasks

Line numbers refer to `685b0fde`. Batch figures give runtime cases and the audit's removable estimate.

| ID | Outcome | Depends | Acceptance evidence | Tier | Status |
| --- | --- | --- | --- | --- | --- |
| T1 | Policy and the `check:e2e-reasons` allowance check | — | `npm run check` passes; the allowance equals the untagged counts | Low | Done (`6c9c4b5d`) |
| T2 | Baseline timing | T1 | Two sequential `npm run test:e2e:timing` runs copied to `.scratch/e2e-reduction/baseline-N.json`; results under Findings | Minimal | Done |
| B1 | Browser test tier, its ADR and one pilot | T1 | Tier runs inside `npm run check` and CI; the pilot fails under a temporary fault; full `npm run test:e2e` passes; `npm run audit` recorded; reviewer finds no blocking issue | High | Done (CI run pending the next push) |
| C1 | Vim text editing batch | B1 | Batch procedure | Low | Done |
| C2 | Vim navigation and Visual batch | B1 | Batch procedure | Low | Done |
| C3 | Structure A batch | B1 | Batch procedure; the App test for the Tab-structure state matrix exists before any removal | Low | Done |
| C4 | Structure B batch | B1 | Batch procedure | Low | Done (three focus-loss reruns pending; see Findings) |
| C5 | Drag batch | B1 | Batch procedure | Low | Done |
| C6 | Agenda batch | B1 | Batch procedure; `agenda-vim.spec.ts:625` runs in one launch | Low | Done |
| C7 | Completion batch | B1 | Batch procedure | Low | Done |
| C8 | Search and panel batch | B1 | Batch procedure | Low | Done |
| C9 | Boundary batch | B1 | Batch procedure; the reviewer confirms the procedure §9 failure-path list | Low | Done |
| C10 | Rendering batch | B1 | Batch procedure | Low | Done |
| F1 | Strict admission | C1–C10 | Untouched specs tagged or reduced; by owner decision A (2026-12-01) the allowance stays as tracked debt for the 115 remaining legacy declarations; `npm run check` passes | Low | Done |
| F2 | Final comparison | F1 | Two timing runs compared with T2; result in `docs/DEVELOPMENT_REFERENCE.md` §4; plan set to `Awaiting owner acceptance` | Minimal plus runs | Done |

### T2: baseline timing

Run `npm run test:e2e:timing` twice in sequence with no other runner active. After each run, copy `test-results/e2e-timing.json` to `.scratch/e2e-reduction/baseline-N.json`. Record HEAD, host, workers, case outcomes and retries, wall and summed time, launches and summed launch phases. A window-focus failure can occur while the owner is away; record it and rerun that spec separately.

### B1: browser test tier

1. Check the provider version on the npm registry; it must match `vitest` exactly.
2. Run `npm install --save-dev --save-exact` with the provider (owner prompt approval).
3. Add `"test:browser": "vitest run -c config/testing/vitest.browser.config.mts"` and put it in `check` after `test:coverage`; add it to `.codex/rules/tests.rules`.
4. After the owner adds the sandbox exclusion, add `test:browser` to the host-check list in `scripts/check-agent-permissions.mts`.
5. In CI, install Chromium and run `npm run test:browser` in the `check` job; adjust its timeout if needed; update `scripts/web-release/workflows.test.mts`.
6. Add one pilot: move an existing E2E case whose assertion needs real layout or trusted input; remove the E2E case only when no Electron-specific path is lost.
7. Documentation: a new ADR for the browser tier and its index entry; `docs/DEVELOPMENT.md` §8 level table and admission text (`@input` and `@render` then mean Electron-only risks), §9 check list; `docs/DEVELOPMENT_REFERENCE.md` §1 and §3; `src/renderer/AGENTS.md`. `docs/AGENT_WORKFLOW.md` must not grow.

Expected files: `package.json`, `package-lock.json`, `config/testing/vitest.browser.config.mts`, `config/testing/vitest.config.mts`, the Stryker configuration, tsconfig and ESLint files as needed, `src/renderer/test/*`, the pilot `src/renderer/*.browser.test.tsx`, `.codex/rules/tests.rules`, `scripts/check-agent-permissions.mts`, `.github/workflows/test-and-build-app.yml`, `scripts/web-release/workflows.test.mts`, the new ADR under `docs/decisions/`, `docs/decisions/README.md`.

### C1–C10: batch scope

- **C1** (162 cases, about 90): `vim-text-editing`, `vim-image-caret`, `vim-leader`, `vim-search`, `vim-clipboard`, `vim-toggle`, `vim-help`. Candidates: `vim-text-editing.spec.ts:551,568`; 1937–2238 (keep 1937); image-caret light/dark baselines at 1088, 1119, 1540, 763, 1046, 311; `VIM_CONFORMANCE.md` rows that cite only E2E. Update the adoption text in `docs/DEVELOPMENT.md` §8.
- **C2** (116 cases, about 55–60): `vim-navigation-and-visual`, `vim-counters`, `vim-line-scroll`, `empty-vim-caret`. Candidates: 4146, 3152, 3208, 706, 826, 884, 939, 3926, 3985, 4091; unasserted screenshots at 593, 939, 3349, 4037. Update the adopted-case counts in `docs/DEVELOPMENT.md` §8.
- **C3** (with C4 and C5: 300 cases, about 115–125, about 40 of them mode doubling): `navigation`, `tab-structure` (write the App matrix for 45 and 217 first), `inline-expansion`, `active-row`, `empty-node`, `deletion`, `blank-press-focus`. Keep the navigation poison regression.
- **C4**: `editing`, `history`, `undo-sessions`, `hyperlink`, `preview`, `selection-interruptions`. Keep the retained cases that `docs/DEVELOPMENT.md` §8 names.
- **C5**: `drag-and-drop`, `drag-and-drop-hierarchy`. Update the breadcrumb and drag text in `docs/DEVELOPMENT.md` §8.
- **C6** (with C7: 175 cases, about 67): `agenda-*` except `agenda-completion`. Keep the cases named in the Agenda paragraph of `docs/DEVELOPMENT.md` §8.
- **C7**: `agenda-completion`, `emoji-completion`, `emoji-caret`, `completion-links`, `completion-presentation`, `date-like-indicator`, `tree-date-visualization`. Follow the completion layering text in `docs/DEVELOPMENT.md` §8.
- **C8** (129 cases, about 35–40): `global-search`, `local-search`, `keywords`, `command-panel`, `image-search`, `image-search-color`, `line-numbers`, `marked-nodes`, `starred-nodes`. Remove the `.scratch/` screenshot paths at `global-search.spec.ts:532` and `command-panel.spec.ts:79,536,569,597`.
- **C9** (with C10: 268 cases, about 80–90): `persistence*`, `shutdown-failures`, `renderer-failures`, `clipboard`, `attachment-*`, `notes-*`, `app-updates`, `csp`. `persistence-reliability.spec.ts:53`: keep one or two real startups and leave the format-version rules to the file-service and serialization tests. Review `notes-replacement-recovery.spec.ts:98`.
- **C10**: `scroll-*`, `tree-scroll-rendering`, `windowed-list`, `layout-density`, `leave-layout-stability`, `node-gutter-alignment`, `strikethrough`, `text-fidelity`, `typed-input` (`:77` becomes one launch), `gray-appearance`, `menu-icons`, `marker-like-text`, `window-appearance`. Keep the scroll walks and lifecycle flash checks.

### F1 and F2

- **F1:** cover specs no batch touched (for example `about-window`, `application-menu`, `shared-application*`). Never give a false tag: a case with no Electron-only reason is moved or removed by the batch procedure. Make `check:e2e-reasons` strict and update its tests, `docs/DEVELOPMENT.md` §8 and `e2e/electron/AGENTS.md`.
- **F2:** run on the same host with the same workers as T2.

## Findings

- Audit (2026-11-30): about 1150–1250 runtime cases from 853 declarations; removable estimate 25–35% after confirmation. 189 of 337 `fix` commits had added Electron E2E.
- Launch phases were about 74% of summed time in the 2026-11-06 sample (`docs/DEVELOPMENT_REFERENCE.md` §4). Shared-application reuse means removals in `navigation`, `tab-structure`, `vim-text-editing` and `vim-navigation-and-visual` save less than one launch each.
- Unit suite at T1: 8219 tests in 387 files passed in `npm run check`.
- Baseline (T2), local macOS host, hidden windows, six workers, runtime inputs of `6c9c4b5d`, `npm run test:e2e:timing`:

  | Run | Cases | Outcome | Wall | Summed | Launches | Launch phases | Teardown |
  | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
  | 1 | 1228 | 1227 passed, 1 failed | 291.0 s | 1532.9 s | 1177 | 877.1 s | 104.7 s |
  | 2 | 1228 | 1228 passed | 296.8 s | 1570.0 s | 1177 | 918.3 s | 105.5 s |

  Launch phases plus teardown are about 64% of summed time. Run 2 by editing mode: single-mode cases 798.3 s, Vim runs of dual-mode cases 392.9 s, Standard runs 378.9 s. Run 1's failure was `about-window.spec.ts:132` (dark): the note read `A s ynthetic note` after an outside click closed About. It passed 10 of 10 isolated repeats and in run 2, so it is an unexplained intermittent failure outside this initiative; investigate it if it recurs.
- B1 (2026-11-30): `@vitest/browser-playwright` 5.1.0 and `playwright` 1.64.1 (required peer) installed. The pilot `src/renderer/typed-input.browser.test.tsx` runs the former 12 Electron typing cases in about 4 s including Chrome startup (they took 15.8 s summed in Electron); a temporary link-caret fault failed its 6 URL cases. Electron keeps one `@render` typing case with the typography baseline; the full suite passed with 1217 cases. Full `npm run audit`: 20 moderate findings, all through `minimatch` in electron-builder, ESLint and Stryker (development only); `npm audit --omit=dev`: 0. The CI check job's Chromium install and 10-minute timeout are unverified until the next push. Until the owner adds the sandbox exclusion, run the tier through `npm run check`; a focused `npm run test:browser` fails inside the Claude Code sandbox with `listen EPERM`.
- C1 (2026-12-01): runtime cases in the seven Vim specs 163 → 113 (16 fresh launches and 34 adopted reloads fewer). Keyboard-only rule cases were removed against focused tests checked by assertion; three moved to `src/renderer/App.vim-text-editing.test.tsx` and the Normal Home/End/Delete native-default case to `src/renderer/vim-normal-keys.browser.test.tsx`, each with a fault proof. Clipboard variants share one launch; 13 duplicate image-caret baselines were retired. Untagged without an Electron-only reason and left for later App or browser coverage: three vim-search cases and two vim-leader cases (Leader `e` and Leader `r`). The removed `@linux` keyboard cases shrink the Linux Electron subset; their rules run in the unit tier on every platform.
- C2 (2026-12-01): runtime cases in the four Vim navigation specs 116 → 62 (14 fresh launches and 40 adopted reloads fewer). Native caret, selection and click cases that need no Electron boundary moved to `src/renderer/vim-navigation.browser.test.tsx`, including the breadcrumb and enter-control Visual exits with real focus movement; level-change rules moved to `src/renderer/App.vim-navigation.test.tsx`; light/dark baseline pairs share one launch. One untagged later candidate: the Agenda day-collapse Visual case in `vim-navigation-and-visual.spec.ts` needs an App test. F1 must also reassess tagged cases that the browser tier may now reproduce: click-only pointer cases tagged `@input` in the Vim specs (C1 and C2 followed the earlier pointer precedent) and wrapped-text cases tagged `@render` only because they resize the Electron window. The `@linux` subset lost 23 keyboard rule cases that still run in the unit tier.
- C3 (2026-12-01): runtime cases in the seven Structure A specs 133 → 61 (47 fresh launches and 26 adopted reloads fewer); `deletion.spec.ts` retired. The Tab state matrix, Cmd+Backspace deletion and empty-node Backspace rules moved to `src/renderer/App.structure.test.tsx`; arrow, link-caret, location-path, disclosure-click and contrast cases moved to `navigation.browser.test.tsx` and `inline-expansion.browser.test.tsx`. Thirteen untagged later candidates remain (active-row 3, empty-node 1, inline-expansion 8, tab-structure 1). `editor-store.test.ts` “selects the next sibling when deleting a middle sibling” seeds a first sibling and passed under a deletion fault; App.structure now detects it, and the store test's title or seed should be corrected.
- Fix-history audit of C1–C3 (2026-12-01): of 120 removed or moved cases, 33 came from fix commits; 31 are reproduced at their new level or by a retained Electron case. The two C1 double-click Replace variants from fix 1268d17b were rule-only and get trusted double-click browser cases in a follow-up. Batch step 2 now requires this check.
- C4 (2026-12-01): runtime cases in editing, history, undo-sessions, hyperlink, preview and selection-interruptions 97 → 39 (58 fresh launches fewer). Typing over a selection, paste at the caret and Standard Escape moved to `src/renderer/editing.browser.test.tsx`; undo-session pause, Vim Insert hold and node switch moved to `src/renderer/App.undo-sessions.test.tsx`; a link-draft correction rule moved to `document-links.test.ts`; preview close paths share one launch with real pointer input. Nine untagged later candidates (editing 4 Enter cases named in §8, hyperlink 1, preview 3, selection-interruptions 1). Pending: the three visible focus-loss cases of `selection-interruptions.spec.ts` (changed only by their tag) failed their `document.hasFocus()` precondition while the owner was away; rerun `npm run test:e2e -- e2e/electron/selection-interruptions.spec.ts` with the owner at the screen before F2.
- C5 (2026-12-01): runtime cases in drag-and-drop, drag-and-drop-hierarchy and external-drop 72 → 37 (35 fresh launches fewer). Drag gesture rules are owned by NodeList and drop-target tests; the Escape-cancel with Find feedback moved to `App.test.tsx`; per-mode reductions keep each destination and expansion state in each editing mode, and presses in an editor (including a drag from an unfocused row) stay in both modes. The over-depth row offer is now asserted in the retained gap-error case. The browser tier was not used: `userEvent.pointer` could drive row drags, but the hold timer would run in real time. Untagged later candidates: drag-and-drop quick click (52) and text selection before the hold (265), both modes; F1 should reassess `@input` row-drag tags against that API.
- C6 (2026-12-01): runtime cases in the Agenda specs except completion 108 → 74 (38 launches fewer); `agenda-week.spec.ts` retired. The seven read-only Replace command variants of `agenda-vim.spec.ts` share one launch with an independent reset per step; Agenda search, week shifting and J/K moved to real App and store tests (`App.agenda-search.test.tsx`, `App.agenda-week.test.tsx`, `App.flat-agenda.test.tsx`). Sixteen untagged later candidates remain (several need the browser tier to load attachment images). For C7: after C6 the only Standard Cmd+V and Cmd+Z in an Agenda editor in Electron are in `agenda-completion.spec.ts`; keep them or an equivalent.
- C7 (2026-12-01): runtime cases in the completion, emoji, link-styling and date-indicator specs 67 → 34 (33 launches fewer). Tree and Agenda editors share one binding set and completion wrapper, so the full date, emoji and paste flows run as complementary view × mode pairs instead of full matrices; relative-unit, coincident-choice and hyperlink-exclusion rules moved to `App.completion.test.tsx`; Vim emoji stepping and the date-like indicator flows moved to the browser tier. The Agenda Standard Cmd+V and Cmd+Z coverage from the C6 note stays in `agenda-completion.spec.ts`. Ten untagged later candidates remain, several needing a colour-scheme switch in the browser tier. For F1: `date-like-indicator.spec.ts` still declares `both` although only its Standard block runs (kept for the `-standard` baseline names).
- C8 (2026-12-01): runtime cases in the search, keyword, command-panel, image-search, line-number, marked and starred specs 129 → 96 (43 launches fewer). Search, Agenda Find (now also in Standard editing), keyword and command-panel rules moved to real App and store tests and `keywords.browser.test.tsx`; the arrow-scroll probe absorbed the duplicate scroll case and its per-repeat limit is now derived from the row height plus the popup edge inset; marked and starred restarts share one real relaunch run. Thirty-six untagged later candidates remain; most are browser-tier candidates for F1. Observation: a day-header click discards an open Find draft but keeps confirmed Find feedback, which matches `docs/product/search.md` (only node-text clicks close the panel).
- C9 (2026-12-01): runtime cases in the 16 boundary specs 162 → 123 (45 launches fewer). Historical formats 2–6, recovery generation ordering, depth rejection, attachment validation variants, clipboard representation rules, Replace quit-flush variants, update consent and notes availability moved to domain, real-temp-file, store and component tests; formats 1 and 7 keep real launches; restarts used only as setup are seeded; notes export and import theme runs share one launch with every baseline. The independent review confirmed that each procedure §9 failure path (pending-save flush, save failure, timeout, retry, duplicate requests, menu quit, window close, renderer unavailability) and each SECURITY.md boundary check keeps a real Electron case. Optional later tidy: move `e2e/document-formats.ts`, now also imported by a domain test, under `src/` as a test utility.
- C10 (2026-12-01): runtime cases in the 23 rendering specs 121 → 74 (49 launches fewer); text-wrapping, sticky-location-bar and location-path retired. Wrapping, scroll-edge fades, windowing, sticky bars, the location path and the tall-viewport Search growth moved to six browser-tier files that set the page size with `page.viewport`; twelve Standard baselines that differed from their kept Vim baselines only by the Vim block caret or the status label were retired (the native Insert caret stays baselined in attachment-validation `image-only-insert-empty` and `image-only-standard-blank-row` with `caret: 'initial'`). Cases whose only Electron reason was a window resize or native wheel were left untagged for F1: scroll-continuity, scroll-selection gg and H/M/L, windowed-list resize, two leave-layout-stability cases and layout-density. F1 should also reassess the row-drag `@input` tags (C5, C10). The unasserted `loading-font.png` capture in window-appearance stays as lifecycle evidence under DEVELOPMENT.md §9.
- Intermediate measurement after C10 (2026-12-01, HEAD 378e19bf, same host and six workers as T2, `npm run test:e2e:timing`): 762 cases (759 passed; the three visible focus-loss cases of `selection-interruptions.spec.ts` failed their `document.hasFocus()` precondition with the owner away), 163.4 s wall, 857.4 s summed (including about 32 s of those three timeouts), 773 launches, 466.8 s launch phases, 55.4 s teardown. Compared with T2: cases −38%, wall −44%, summed −44%, launches −34%. 608 declarations remain, 157 untagged within the allowance.
- F1 part 1 (2026-12-01): every declaration in the 13 specs no batch had touched is tagged or moved (59 → 43 runtime cases, 18 launches fewer): always-on-top collapses to one boundary case with pin layout, tooltip and focus in the browser tier; about-window and context-menu variants share launches; typography and date-like-indicator keep one explicit Standard group for their baselines; the shared-application selector check moved to `scripts/e2e-shared-application.test.mts`; the selection-interruptions preview round trip moved to the browser tier. Two context-menu right-click cases were removed because they still passed with their fixes (f9d79977, 1af79910) reverted; unit tests catch both mechanisms, including a new `NodeList.test.tsx` case for the previously unguarded 1af79910 enter-control press. Totals: 602 declarations, 115 untagged.
- Owner decision (2026-12-01): option A. The 115 remaining untagged declarations, mostly browser-tier candidates (some need attachment loading and a colour-scheme switch in the browser harness), stay within the per-file allowance as tracked debt that cannot grow; their migration is a separate later initiative. Option B (three extra tasks to remove the allowance) was declined for now.
- The three visible focus-loss cases of `selection-interruptions.spec.ts` pending since C4 passed with the owner present (4 of 4).
- Final (F2, 2026-12-01, runtime inputs of `a6879e58`, same host and six workers as T2): 746 cases passed in both runs; wall 157.0 s and 163.9 s; summed 820.1 s and 856.5 s; 755 launches; launch phases 459.6 s and 486.8 s; teardown 56.0 s and 57.9 s. Against T2: cases −39%, launches −36%, wall and summed time about −45%. Recorded in `docs/DEVELOPMENT_REFERENCE.md` §4.

## Acceptance

Implementation is finished; the initiative is not closed. Delivered commits: `6c9c4b5d` (admission policy and check), `be15dac0` (plan), `a9e72869` (baseline), `293f66b4` (browser tier and pilot), `476c6e39` (C1), `f8d8bde0` (C1 follow-up), `994eaf13` (C2), `7e0adc47` (C3), `f218e3d6` (C4), `23901dba` (C5), `ec34f5d2` (C6), `54ab1772` (C7), `fe9b4e76` (C8), `188fcf6d` (C9), `378e19bf` (C10), `a6879e58` (F1 part 1) and the F2 commit. CI on the pushed `5604d834` (2026-12-01): the check job passed in 3 min 41 s, with the Chromium install in 18 s and the browser tier in 12 s. The manually dispatched "Run Electron E2E tests" run and the audit job of "Test and build app" failed at `npm audit --audit-level=high` on a newly published critical advisory, GHSA-ghv9-86vm-4v8m in `cross-spawn` 7.0.6 (command injection on Windows batch files), reached only through ESLint, electron-builder and Stryker, with no fix available; `npm audit --omit=dev` reports none. The owner chose to wait for an upstream fix rather than add an exception (2026-12-01). Limitations: the macOS shard count (four shards of three workers) should be revisited from the job timings of the first Electron E2E run after that fix; workers already match the runner cores; the Linux Electron subset lost keyboard rule cases that now run in the unit and browser tiers on every platform; 115 legacy untagged declarations remain as tracked debt. Owner inspection: run `npm run test:e2e:timing` and compare with the table in `docs/DEVELOPMENT_REFERENCE.md` §4; run `npm run check` to see the unit and browser tiers; optionally push to observe the CI check job. Accepting closes the initiative (plan and index row removed); rejecting records the issues and the next repair task within the closure allowance.
- Electron performance runs: not needed; the dependency is tooling only and no production code changes (procedure §10).

## Owner Involvement

Working tasks: 15. One separate final acceptance round is required (`AGENTS.md` §8).

| Task | Owner action | Why | Timing |
| --- | --- | --- | --- |
| B1 | Approve the `npm install --save-dev --save-exact …` prompt | `npm install` is an ask permission and needs the npm cache outside the sandbox | Blocks the start of B1 |
| B1 | Add `"npm run test:browser"` and `"npm run test:browser *"` to `sandbox.excludedCommands` in `.claude/settings.json`, then restart Claude Code | Vitest starts a local server; agents may not edit these settings | Does not block: `npm run check` is already excluded and runs the tier |
| F2 | Accept the final result | Final initiative gate | After F2 |

No pre-commit owner checks apply: no product, input-handling or rendering behavior changes. Possible extra rounds: the provider needs another package; Chrome cannot launch from Vitest on this host; the owner rejects the result. Unresolved capabilities: Chrome-channel launch through Vitest; Codex loading the new rule; the CI check job timeout.
