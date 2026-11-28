# Vim Conformance Fixes (EV5)

Status: Awaiting owner acceptance

## Objective

Remove the undocumented Vim divergences that the EV5 conformance audit (2026-11-28, at `f46a638e`) found, so that text editing inside a node behaves as in Vim 9.1 with its defaults (`cpoptions` without `;` or `w`), and apply the three tree-command choices the Product Owner approved.

Sources: [Vim requirements](../docs/product/vim.md) (PRODUCT §20.2), [conformance matrix](../docs/VIM_CONFORMANCE.md), [AGENTS.md §5 Vim divergences](../AGENTS.md#5-product-changes).

## Authorization

* The Product Owner approved the whole batch on 2026-11-28 ("do it" after the audit report). This covers audit items D1–D12 and the recommended option of T1–T3. Coding tool: Claude Code.
* Recorded owner decisions: T1 `{count}gg` behaves as `{count}G`; T2 whole-node Visual adds `~` (toggle case, like `u`/`U`), `D` and `X` as `d`, `Y` as `y`, and `C`, `S` and `R` as `c`; T3 `gj`/`gk` are aliases of `j`/`k`; D8 a count before `.` replaces the count of a repeated text change, so PRODUCT §20.2.19 changes accordingly.
* Out of scope: unsupported Vim commands listed in the audit (`%`, `*`, `#`, registers, macros, marks, `ib`/`iB` aliases, sentence and paragraph objects, block Visual). Adding any of them is a new capability and needs a separate decision.
* Delegated principle for D9: inside a node, line-wise Vim commands act on the logical line, as in Vim. Normal `h`/`l` keep their recorded node-crossing continuity (§20.2.9) and cross a line break as Vim does with `whichwrap+=h,l`; the Normal caret never rests on the line break of a nonempty line.

## Budget

* Execution: 8 working tasks (VC1–VC8). Final owner acceptance applies (8 ≥ 3).
* Recovery: 2 fix cycles per task.
* Closure allowance: 1 task (acceptance record and plan retirement).

## Tasks

Every task is Moderate Risk (renderer behavior within one process): `npm run check`, focused unit tests, affected Electron E2E specs, primary product verification, and an independent reviewer pass because the Vim key handler is shared interaction state. Each task updates `docs/product/vim.md` and `docs/VIM_CONFORMANCE.md` where its behavior is described.

| ID | Outcome | Expected files | Acceptance evidence | Status |
| --- | --- | --- | --- | --- |
| VC1 | D1: `;`/`,` after `t`/`T` with count 1 skip the adjacent match. D11: `f`/`F`/`t`/`T` ranges and targets keep a grapheme cluster whole. | `src/renderer/vim-text-commands.ts`, `vim-keyboard-handler.ts`, tests | Unit regressions fail before the fix; E2E repeated find case | Done |
| VC2 | D2: `ge` is inclusive for operators. D3: `cW` changes through the WORD end. D6: a characterwise yank leaves the caret at the start of the yanked text. | `vim-text-commands.ts`, `vim-editing.ts`, `vim-keyboard-handler.ts`, tests | Unit regressions; E2E for yank caret | Done |
| VC3 | D4/D5: quote objects follow Vim `current_quote` on the current line: forward search, gap between strings, surrounding whitespace for `a`, quotes included for counts of 2 or more. | `vim-editing.ts`, tests | Unit table; E2E text-object case | Done |
| VC4 | D10: Normal and character Visual `←`/`→`/`Home`/`End`/`Backspace` act as `h`/`l`/`0`/`$`/`h`; Normal `Delete` acts as `x`, and removes the last count digit while a count is typed. | `vim-keyboard-handler.ts`, tests | Handler tests; E2E native key dispatch | Done |
| VC5 | D7: counts on `i`, `a`, `I`, `A`, `R` repeat the typed text at Escape. D8: a count before `.` replaces the count of a repeated text change. | `vim-keyboard-handler.ts`, `vim-keyboard-state.ts`, `vim-session-finish.ts`, `vim-text-commands.ts`, `vim-keyboard-types.ts`, PRODUCT §20.2.19, tests | Unit and hook tests; E2E counted insert and counted dot | Done |
| VC6 | D9/D12: logical lines in multiline nodes for `0 ^ $ I A D C Y cc S guu gUU g~~ yss f F t T ; , x X r s ~ p`, Insert Escape, `w`/`b`/`ge` empty-line stops, `dw` at a line end, word objects; counted `$`, `D`, `C`, `Y`. | `vim-text-commands.ts`, `vim-editing.ts`, `vim-keyboard-handler.ts`, `editor-input-handlers.ts`, `src/domain/text-characters.ts` or a new line helper, tests | Unit and property tests; E2E in a multiline Agenda entry | Done |
| VC7 | T1: `{count}gg` = `{count}G`. T3: `gj`/`gk` = `j`/`k`, counts included, in Normal, whole-node Visual and Agenda rows (character Visual in Tree has no `g` prefix). | `vim-keyboard-handler.ts`, tests | Handler tests; E2E | Done |
| VC8 | T2: whole-node Visual `~`, `D`, `X`, `Y`, `C`, `S`, `R`. | `vim-keyboard-handler.ts`, `src/application/editor-store.ts` (toggle case), tests | Store and handler tests; E2E | Done |

Next task: final owner acceptance of the delivered result (see Acceptance below). Closure follows explicit acceptance; a rejection records the issues here as repair tasks.

## Acceptance

* Delivered at the commit that records this status. Commits: `ca816c45` VC1, `6878f7f3` VC2, `4343e247` VC3, `e63ba5bc` VC4, `622341ec` VC1–VC4 review fixes, `a7f7535e` VC5, `57e28df0` VC6, `53393d7c` VC7, `857872ec` VC8, and the VC5–VC8 review-fix commit.
* Evidence: `npm run check` passed for every task; the full `npm run test:e2e` passed 1212/1212 after VC6 and after the VC5–VC8 review fixes; two independent reviews ran, and their confirmed findings were fixed with regression tests.
* Owner checks requested: confirm the PRODUCT §23.4 change (Vim Normal `Left`/`Right`/`Home`/`End`/`Backspace` on Agenda rows without an editor); real-keyboard check in `npm run dev` of Normal arrows, `3ia` then Escape, `;` after `t`, and line commands (`0`, `$`, `A`, `D`, `cc`, `f`) in a multiline Agenda entry.
* Open limitations (not changed, reported for a decision): a text ending with a line break has no Normal position on its empty final line; a counted Insert stays one Undo step only within the typing session's idle boundary; reviewer recollections not verified against Vim's source — a count before `.` after a character Visual operator, and dropping an Insert count after cursor movement inside Insert.

Independent review runs over committed tasks in two batches (after VC4 and after VC8); findings are fixed in follow-up commits before final acceptance.

## Owner Involvement

* Final acceptance round after VC8 (1 round).
* Owner check at acceptance: real-keyboard check in `npm run dev` of the changed input handling (Normal arrows, counted Insert, `;` after `t`, multiline Agenda entry), because Playwright does not drive native macOS text input.
* No pre-commit owner checks are planned.

## Decisions and findings

* The independent review of VC1–VC4 found three defects and one wording error; all were fixed in `622341ec` with regression tests.
* VC6 moved the line and special-key rules into the new PRODUCT §20.2.33 because §20.2.9 reached its size limit. Delegated choice recorded there: `h`/`l` cross a line break inside a node like `whichwrap+=h,l`, following the recorded node-crossing continuity of §20.2.9.
* VC4 changed a recorded Agenda requirement: PRODUCT §23.4 said `Left`, `Right`, `Home` and `End` do nothing in Vim Normal and Visual on rows without an editor. Under the approved D10 they now act as `h`, `l`, `0` and `$` there too, so Tree, Agenda editors and Agenda rows agree. This is reported to the Product Owner at acceptance.

* `npm run fix:history` (2026-11-28) reports `vim-keyboard-handler.ts` and `editor-input-handlers.ts` as central dispatch files with three or more recent fixes. The recent fixes concern unrelated defects (emoji integrity, Visual exit, Agenda Ctrl+o). The shared cause in this batch is the missing logical-line model, which VC6 addresses; no separate structural initiative is proposed.
