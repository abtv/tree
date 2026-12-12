# Testing strategy, second stage

Status: Awaiting owner acceptance

The Product Owner authorized this eight-task initiative in Codex on 2026-12-12, starting at `18be54f0`. Keep [the first review](testing-review.md) pending separate acceptance. The owner initially requested uncommitted changes and authorized local commits on 2026-12-12 after validation. Final acceptance is separate. No remote push, hosted dispatch, release, new dependencies or product changes. The local desktop window ended at 18:14 UTC on 2026-12-12. Require a free isolated Mac or explicit permission for any further native run. Keep ordinary local checks nonintrusive regardless of worker count.

Preserve real integration failures, input paths, snapshots, thresholds and release gates. Keep native checks mandatory for high-risk changes alongside safe local validation. Retain the original screenshot host per [ADR 0039](../docs/decisions/0039-screenshot-baselines-compared-on-the-capturing-host.md). Choose representative cases and local engineering details under [test selection](../docs/DEVELOPMENT.md#choosing-test-coverage). Reserve product, application architecture, dependency, release and further validation policy changes for the owner. Apply [risk tiers](../docs/DEVELOPMENT.md#risk-based-validation), [browser component coverage](../docs/decisions/0033-browser-component-test-tier.md) and [bounded reuse](../docs/decisions/0021-worker-owned-e2e-application-reuse.md). Prefer Linux when the boundary allows it, even where a hosted Linux job is slower. The owner has more Linux runner capacity. Assess Mac demand and parallel completion separately.

Budget: eight working tasks, 16 repair cycles (15 used), stop after two unsuccessful cycles on one blocker without new evidence. One separate closure task after acceptance.

| ID | Files, outcome and acceptance | Dependencies and tier | Status |
| --- | --- | --- | --- |
| I | Isolate local clipboard, shortcuts, focus, dialogs, menus and external actions in `e2e/electron/`, Playwright configs and `scripts/electron-platforms.test.mts`. Exercise real system cases separately, retain all pixel comparisons, test prohibitions and update the development guides and nested instructions. | High, check, full safe and native runs, audit, Linux, scale guards and reviewer | Validated locally |
| T | Extend `scripts/e2e-timing.mts`, fixture annotations and focused tests. Report launches, reset, teardown, lock requests, attempts, worker totals and failures separately. Compare equivalent scopes. | I, Low for reporting, High for shared fixture | Validated locally |
| P | Pilot pointer, image caret, scrolling, selection and keyboard coverage using `src/renderer/test/browser-harness.tsx`, browser tests and corresponding `e2e/electron/` specs. Measure costly repeated keys in `windowed-list.browser.test.tsx`. Prove sensitivity with known defects or controlled faults. | I, T, Low for test-only migrations, High for shared fixtures | Validated locally |
| E | Move proven editing, Vim, search, tabs, expansion and command cases to focused and Chromium tests. Update `docs/VIM_CONFORMANCE.md`, references and `config/testing/e2e-reason-baseline.json`. Preserve separate dispatch, mode, pending-session and native paths. | P, Low, focused, static, governance and timings | Validated locally |
| G | Move proven layout, drag, virtualization, scrolling and image cases between the same owners. Keep actual frame, glyph, scale, image I/O, failure and snapshot evidence. | P, E, Low, same checks | Validated locally |
| C | Update `config/testing/electron-platforms.ts`, Playwright configs, `.github/workflows/`, workflow and discovery tests and development docs. Require native CI coverage, close Mac-only branches in renderer failure and undo, verify exact union, overlap, Linux and retained screenshot owners. Split functional steps only where portable. | I, E, G, Low for selection, High if shared fixtures change | Validated locally |
| R | Compare fresh and reload in remaining eligible groups under ADR 0021. Inspect `e2e/electron/fixtures.ts`, reset probes, media, options and memory. Keep fresh by default. Expand only for reproducible savings above noise (target 5% overall), clean successors in varied order and passing failure and memory controls. | T, C, High if changing reuse, Linux memory and reviewer | Validated locally |
| A | Compare sequential six-worker measurements on the same host with no other suites, target five matched pairs. Record medians, range, composition, time outside Playwright and available CI costs in `docs/DEVELOPMENT_REFERENCE.md`. Report all unresolved verification and seek acceptance. | All, Minimal for documentation, applicable validation for changed inputs | Validated locally |

The starting inventory has 644 scenarios, 641 hidden, 655 launches in 189.13 s and 168 browser cases in 8.23 s locally and 23.75 s on hosted Ubuntu. Goals guide experiments. Aim for 382–424 Electron cases, 130 s comparable local median, 20–25 s local Chromium and 35–45 s Ubuntu. Investigate 90 s and 250–350 cases only while coverage permits. Record work moved out of the local run separately. Prioritize coverage and desktop safety over counts. Do not report hosted timing from local data.

## Owner involvement

No manual product checks are planned. One final owner acceptance round follows the eight tasks. Local Docker and GitHub log inspection are available. Hosted execution of changes is unavailable without publishing a revision. A required native check after the local window may need one further free-desktop round. No native keyboard or Retina product check is expected without a change to application input or rendering scale.

I retains all 644 scenarios. The 593 private and 55 native cases overlap on four pixel checks. A real Playwright regression showed that Electron’s main-process input event alone missed clipboard shortcuts. The test-owned session preload now blocks them. Both review findings were corrected and rechecked.

T confirms 59.7% launch share of summed time in the first complete guarded run. No native lock requests. Report clean samples separately from errors, retries and skips.

P moved 13 cases. Chromium reproduced trusted press, hold, remount, selection, focus, image-only navigation and scroll geometry. All ten injected faults were detected. The seven windowed-list tests took 2.56 s after batching separate key events versus 5.57 s before, once. The complete browser run took 8.98 s for 181 cases.

E and the first G pilots moved 89 more cases to Chromium. Both editing modes now check the different typing path after shortcut dismissal in Electron. Chromium passed 261 cases in 8.70 s and all nine new history and blank-row scenarios separately. Native undo selectors, real drag capture, restarts and attachment files retain their own Electron coverage.

G moved 22 more cases, including 13 wrapped line and viewport scenarios, four image interactions and five held drag paths. Chromium checks both unexpanded and expanded nested walks. Compare the exact last row and bottom before and after measuring hidden rows. Keep native gesture timing, actual image reads and all pixel assertions in Electron. The dark Visual screenshot now uses a fresh process to isolate its media override.

C selects 521 Electron cases in CI. Linux has 240 across two shards (130 and 110 in discovery). Mac has 307 including 26 shared, leaving 281 Mac-only. The final 240 all passed in the local 244-case Linux run. Return four delayed clipboard cases to Mac after discovery found their inherited system tag. Every native case must run on Mac. The hosted smoke job includes the explicit system suite. The local 472 hidden and 53 system tests overlap on four screenshot cases. Compare the original Mac baselines in the hidden run only.

An offline component experiment ran all 293 on Linux ARM64 in 20.12 s. The standard local check ran them on Chrome in 10.40 s. A permanent local Linux component command would require new project-level execution permissions. Keep the experiment out of the shipped scripts. No permission changes. GitHub Ubuntu already runs the standard component command.

R measured 61 cases in four previously eligible files. One fresh control took 22.85 s and 61 launches, existing reload took 20.21 s and 41 launches. Ten Linux memory and detector tests passed. Retain the explicit allowlist and fresh default. No expansion is justified by a single subset pair. Native memory, Chromium session caches and main-process listeners can survive a renderer reload.

A measured five chronological samples per group, with no other suites. The private median fell from 172.07 to 149.50 s. The [measurement summary](../docs/DEVELOPMENT_REFERENCE.md#desktop-isolation-and-renderer-coverage-2026-12-12) distinguishes that comparison from the separate native run. The initial delivery check passed 8,137 focused tests and 293 Chromium tests in 13.03 s for the component stage. The Linux component experiment predates the last explicit Shift and undo checks. Hosted Electron timings remain unknown. The dependency audit found ten moderate development-only vulnerabilities and none in production.

After delivery, [the Ubuntu component run at `e62d530e`](https://github.com/abtv/tree/actions/runs/49022990642) passed 291 of 293 cases. The expanded Vim walk exceeded 15 s. Local Chrome at 7× CPU slowdown reproduced both failures and recorded 154 late `k` events during the next test. Separate walks now check every row in both directions and finish pending input before the next test. All four walks passed under the same slowdown. A forced timeout left zero late keys. The owner requested local validation and a commit only. Hosted verification of the repair remains open.

Use 150 s as the current local private median reference, 130 s as a stretch goal and 20 s for local components. A consistent 90 s and the proposed Electron and Mac-only counts are unproved. The system profile remains a separate mandatory boundary. No real desktop is available for further native work without permission.

Next task — owner acceptance of the second stage. Review the changes since `18be54f0` and the measurement summary above. Keep [the first review](testing-review.md) separate. The local handoff is in `.scratch/testing-strategy/A.md`. Inspect `.scratch/testing-strategy/cases.tsv` for the original expanded scenarios, their assessment, replacements and timings.

## Verified replacements

Line numbers refer to `18be54f0`. Each entry covers every expansion of the declaration. The first column names a file in `e2e/electron`, the third names its replacement in `src/renderer` with the suffix `.browser.test.tsx`. All other original cases retain Electron coverage. The original inventory below records the lowest plausible level, including candidates whose transitions, geometry or real inputs have not yet been proved equivalent. The application did not change.

| Original spec and declaration lines | Cases | Chromium owners | Failure detected and retained boundary |
| --- | ---: | --- | --- |
| `clipboard` 323 | 2 | `row-drag` | Wrong link selection or focus. Keep native formats and actual paste. |
| `command-panel` 568, 610 | 3 | `command-panel` | Lost backward selection, failed mode restoration or incorrect undo. Keep menu, shortcut, save and restart. |
| `drag-and-drop-hierarchy` 266, 319, 371, 454, 492, 535, 562 | 17 | `breadcrumb-drag`, `row-drag` | Wrong hit region, ancestor, fold, remounted caret or undo. Keep native image drag, depth, pixels and gap restart. |
| `drag-and-drop` 70, 121, 178, 311 | 7 | `row-drag` | Changed selection under capture, bad cancel or release. Keep paused-clock threshold, real reorder and pixel checks. |
| `empty-node` 17, 58 | 4 | `structure-history` | Wrong focus, inserted text or join offset. Keep native undo sessions and editing dispatch. |
| `history` 26, 72, 138 | 5 | `structure-history` | Wrong restored identity, edit grouping or hidden changed line. Keep paste, image files and real reorder. |
| `inline-expansion` 57, 122, 177, 229, 311, 522, 612, 642 | 13 | `inline-expansion` | Wrong fold, visible level, mode, history or caret. Keep persistence, images and relaunch. |
| `scroll-selection` 230, 249 | 2 | `scroll-selection` | Wrong clipped or oversized destination. Keep wheel and frame continuity in Electron. |
| `vim-image-caret` 106, 173, 285, 334, 365, 388, 492, 545, 698, 741, 785, 853, 927, 959, 992, 1015, 1050, 1155, 1240, 1285, 1368, 1403, 1455, 1497, 1541, 1569, 1596, 1639 | 29 | `vim-image-caret`, `vim-image-navigation` | Wrong image indicator, focus or return column. Keep file reads, preview and comparisons. |
| `vim-navigation-and-visual` 66, 174, 226, 336, 400, 559, 672, 743, 1675, 1697, 1856, 1895, 1931, 2024, 2099, 2147, 2180 | 21 | `vim-wrapped-lines`, `vim-interruptions`, `vim-viewport` | Lost selections, wrapped column, interrupted commands or scroll position. Keep real gesture, clock, glyph and screenshot cases. |
| `vim-search` 132, 264, 312, 420 | 4 | `vim-search` | Lost origin, wrong highlight or missing virtualized match. Keep pending search, shortcuts and rendering. |
| `vim-text-editing` 203, 236, 343, 385, 418, 456, 494, 792, 819, 910, 971, 1041 | 12 | `vim-interruptions` | Commands or dot replay survive the wrong interruption. Keep actual clipboard, composition and native commands. |
| `workspace-tab-groups` 76, 117, 161, 205 | 5 | `workspace-tab-groups` | Wrong group, active tab, restored focus or undo. Keep stored tabs and tab dragging. |

The 124 migrated executions include 64 previously assigned to Linux and 60 assigned to macOS. The new Chromium suite adds the fully expanded edge walk. The Mac shortcut case now also tests Vim’s different return to typing. Discovery, rather than title arithmetic, checks the final coverage.

## What would make another move safe

The initial R/C/P groups contained 9, 169 and 84 cases. Chromium now owns 6, 86 and 32 respectively. In the remaining 138, the original hypothesis often isolates just one part of a test. Seven still need system input. Other cases combine dispatch, persistence, rendering or a measured frame sequence. Even transferring all 138 would leave 383 Electron cases including the added Vim shortcut. Of the 281 Mac-only cases, 43 are in those groups and 17 more were proposed for Linux. Moving all 60 would still leave 221. These are arithmetic scenarios, not commitments or a lower bound on future designs. A Linux label alone cannot replace the 95 original V/W cases with Mac image comparisons.

| Further investigation | Smallest useful experiment | Keep or stop when |
| --- | --- | --- |
| Search and completion | Seed the real store with matches and expanded ancestors. Exercise field remount, scroll clipping and selection through Chromium, including wrapped and image rows. Test filtering and result ordering directly. | Drop one representative input at a time. The component must catch a wrong target and a stale selection. Keep the Electron menu, clipboard, restart and pixel paths. |
| Fold, cursor and scrolling | Use deterministic row measurements to test the viewport calculation independently. Compare the destination, caret and distance to each edge in Chromium with cold and measured rows. | Keep continuous wheel, first paint and repeated frame checks until the same faults fail under both drivers. Splitting a production calculation out of a hook needs a separate proposal if it changes application boundaries. |
| Process and file failures | Drive the file service against temporary files and exercise rejected, delayed and reordered replies at the existing IPC adapter. Retain a real launch per distinct protocol, failure surface and restart. | Require a failed control at the lower level before removing a real scenario. Never simulate the only check of a preload method, quit flush or attachment read. |
| CI capacity | Compare the slowest shard, queue delay, Linux minutes and total Mac minutes on equivalent revisions. Include the new system step on the Mac smoke job. | Keep the full discovery union, zero retries on Linux and the existing release gates. Consider changing grouping only after observing actual job imbalance. |

The current result needs owner review. Publishing for hosted measurements, changing the screenshot host, increasing process reuse beyond the reviewed groups, adding a permanent Linux component workflow with new permissions or changing the application architecture are separate decisions. No such changes are included.

## Candidate inventory at 18be54f0

This is a hypothesis for migration. Before deleting any case, identify the failure, focused replacement and retained real boundary. Preserve a failing control for distinct defects. R covers focused rules, App or file-service integration, C is Chromium, P needs a successful Chromium pilot, L is Linux Electron, M is Mac Electron, S is both. V and W retain the original Mac pixel assertion. V may move functional steps to Linux and W keeps them on Mac. Each line names an Electron spec, default, then declaration-line exceptions. Pairs use standard then Vim. Clipboard 107 uses C in both modes for three lines and M for 160. Persistence reliability 58 uses versions 1, 7, 8. Vim image caret 228 uses first then last.

```text
about-window                  W
active-row                    C | V 171 | P 425 | W 476
always-on-top                 M
app-updates                   M | W 457,545,576
appearance-preference         M
attachment-cleanup            L
attachment-dimensions         L | P 87
attachment-validation         W | L 28,51,72
blank-press-focus             P | C 6 | M 161
claude-answers                L | M 328,596 | CL 521
clipboard                     M | L 377,412,451 | P 75,323 | S 133,247 | CCMM 107
command-panel                 M | L 258,300,320 | C 472,568,610 | V 435,533
completion-links              C | VC 33
completion-presentation       C
context-menu                  M | L 78,118
csp                           L
date-completion               C | VL 188
date-like-indicator           V
drag-and-drop-hierarchy       P | V 416,611,672
drag-and-drop                 P | C 121 | M 257 | W 374 | MP 136
editing                       M | C 97
emoji-caret                   C
emoji-completion              C | L 343 | P 463
empty-node                    C
empty-vim-caret               V
error-appearance              V
external-drop                 L
global-search                 C | P 327,498,658,807,895 | R 120 | V 171 | L 557
gray-appearance               V | M 20 | W 156
history                       C | R 138 | P 197 | M 256
hyperlink                     L | M 58 | V 126 | C 170
image-search-color            M
image-search                  W | L 156,246 | V 307
initial-state                 S
inline-expansion              C | L 379,410,426,464 | V 339,723 | CM 274
keywords                      V | C 106
layout-density                C | P 103
leave-layout-stability        P | C 134,160
line-numbers                  V | C 124
local-search                  L | C 21,358 | P 269,401 | MC 101
marked-nodes                  V | L 126
marker-like-text              P | C 93
menu-icons                    M | V 37
navigation                    M | C 52
node-gutter-alignment         V | C 297
notes-archive-boundary        L
notes-export                  L | W 134
notes-import-dialog           L
notes-import                  L | V 77
notes-replacement-recovery    L
persistence-lock              L | M 232
persistence-reliability       L | M 368,415,546 | LRL 58
persistence                   L | M 248,263
pointer-cursor                C
preview                       C | L 192 | M 264 | WC 78
renderer-failures             L | S 53
screenshot-stability          M
scroll-continuity             P | M 72
scroll-edges                  W
scroll-frames                 M
scroll-selection              P | V 102,279,315 | C 230,249
selection-interruptions       M | L 294
shared-application            S
shortcut                      M
shutdown-failures             M | L 33,181,294,370
spellcheck                    L
starred-nodes                 V
strikethrough                 V | CL 39
tab-structure                 L | C 150,219
text-fidelity                 M
trash                         L | C 215,258,535 | M 290,701 | LV 68
tree-date-visualization       V | C 85,205
tree-scroll-rendering         P
typed-input                   V
typography                    V
undo-sessions                 L | S 69
vim-clipboard                 M | W 75
vim-composition               M | L 47
vim-counters                  S
vim-image-caret               C | V 615,882,1104,1323 | L 70,446,1666 | R 853,1497,1639 | P 698,741 | W 1191 | VC 228
vim-line-scroll               M | C 71
vim-navigation-and-visual     C | P 559,920,984,1016,1068,1100,1155,1206,1330,1441,1617,1856,1931 | V 141,440,484,620,1501,1545 | M 702,863,1271,1374,2294 | L 777,2333,2385 | W 792,1967,2250 | R 2147
vim-search                    C | L 20,191 | P 79 | V 350
vim-text-editing              C | M 40,180,850,882,938 | L 572,605,1076,1103 | P 343,523 | V 652,695 | W 290
vim-toggle                    L | M 23,101 | V 234,276 | C 259
window-appearance             M
window-visibility             M
windowed-list                 M | W 104 | L 230
workspace-tab-groups          C | L 264,382 | P 4 | R 161
workspace-tab-interruptions   M | C 73 | P 109
workspace-tabs                M | C 728,822,864,891 | L 615,782 | P 665 | V 931
```
