# Vim state fixes

Status: Accepted. F1–F9 were accepted on 2026-12-23 and the remainder R1–R8 on 2026-12-24. The closure commit of [Vim command subset and state-fix leftovers](vim-command-subset.md) retires this plan; that plan now owns the three observations below as L1–L3

## Objective

Fix the seven confirmed defect groups of the Vim state audit of 2026-12-23 (revision `9dcfd95d`). The common cause of most of them is a mode and its selection that are stored apart and drift apart. The fixes are local. They add no state machine and change no stored format.

Requirements: [Vim-Inspired Editing](../docs/product/vim.md), [Editing](../docs/product/editing.md) and [Clipboard and Paste](../docs/product/clipboard-and-paste.md). Structure: [Vim architecture](../docs/architecture/vim.md) and [Interaction](../docs/architecture/interaction.md). Test inventory: [Vim conformance](../docs/VIM_CONFORMANCE.md). Ownership rule: [ADR 0014](../docs/decisions/0014-single-owner-for-renderer-interaction-state.md).

## Authorization

On 2026-12-23 the Product Owner approved fixing groups 1–7 in separate validated local commits on `main`, with these five decisions:

1. Whole-node Visual mode ends as soon as the focus leaves the active end of its range. This replaces the places where the requirements keep the mode, such as a drag of another node or a paste that moves the focus.
2. Outside Insert mode `Option` and `Cmd` with arrows, `Enter`, `Backspace` and the navigation keys do nothing, unless the combination is an application shortcut.
3. A slow click puts the caret on the character under the pointer, like a quick click.
4. Text typed after `o`, `O`, `cj`, `ck` and whole-node Visual `c` or `s` is undone together with the command.
5. In Vim editing a secondary click moves the focus and the caret to the node under the pointer, even when the menu is dismissed. A click inside a kept selection keeps it.

Later on 2026-12-23 the Product Owner asked to continue without commits and, after the result was reported, approved two local commits: one for F2–F8 and one for F9 with this plan.

Reserved for the Product Owner: pushing, any other change of a command, and a new selection model such as the one Archive uses.

Tool: Claude Code. Execution budget: 9 tasks. Recovery budget: 2 fix cycles per task. Closure allowance: 1 documentation commit.

## Tasks

Every task is defect-first: its regression test fails on the unchanged code. The tier is Moderate unless stated: `npm run check`, the affected E2E specs, independent review and product verification.

| ID | Group | Outcome | Expected production files in `src/renderer/` | Acceptance evidence | Status |
| --- | --- | --- | --- | --- | --- |
| F1 | 1 | A slow click leaves one caret, on the character under the pointer | `use-node-input-bindings.ts` | After a press of 250 ms typed `XY` stays `XY`, with and without Vim editing; `Escape` during the hold leaves a visible Normal caret | Done |
| F2 | 2 | Whole-node Visual mode and its range end together | `use-node-input-bindings.ts` | After every event in the mode the focus is on the active end and the range is highlighted, otherwise the mode is Normal | Done |
| F3 | 2 | Remove the hand-written range clearings that F2 makes redundant; no behavior change | `App.tsx`, `application-commands.ts`, `use-node-input-bindings.ts`, `vim-keyboard-handler.ts`, `vim-node-visual-commands.ts`, `vim-session-finish.ts` | One writer clears both ranges; behavior tests pass unchanged | Done |
| F4 | 3 | A composition or a focus change that replaces the character Visual selection ends the mode | `use-node-input-bindings.ts`, `node-input-text-handlers.ts` | After a composition over a selection `d` does not delete unselected text | Done |
| F5 | 3 | A context menu acts on the node it opens on, equally for a secondary and a `Ctrl` click | `node-input-pointer-handlers.ts` | Select All on node c from a selection in node a selects c, and `d` leaves a unchanged | Done |
| F6 | 4 | `Option` and `Cmd` do not bypass the modes | `editor-input-handlers.ts` | Each combination leaves text and selection unchanged in Normal and both Visual modes | Done |
| F7 | 5 | A press on empty space in Archive keeps the keyboard | `blank-press-focus.ts` | `j` works after the press | Done |
| F8 | 6 | The Normal caret is always on a character or the image and is drawn | `use-node-input-bindings.ts`, `vim-session-finish.ts`, `node-input-pointer-handlers.ts` | The first `x` after each reported sequence deletes the character under the caret | Done |
| F9 | 7 | Structural Insert is one undo step with its command. High Risk if the store history changes | `src/application/editor-store.ts` or its text session owner | One `u` restores the document before `o`, `O`, `cj`, `ck` and `V…c` | Done. The store history is unchanged |

On 2026-12-23 the Product Owner accepted F1–F9 as delivered in `16955d5a`, `b8640fde` and `648626a2`.

Exact next task: none. The plan is retired with the closure of the plan named in the status line.

## Remainder

The audit and the reviews also found smaller defects outside groups 1–7. On 2026-12-23 the Product Owner approved all of R1–R8 as separate validated local commits on `main` without pushing, with 2 fix cycles per task and final owner acceptance, after which a last commit retires this plan. The order is:

* R1. Done, together with `Cmd` and unmapped `Ctrl` combinations, which kept the command in the same way. In Archive `Option` with `Down`, `End`, `Enter` or `Backspace` keeps an unfinished command, so `d`, `Option+Down`, `d` cuts the branch. F6 covers only node editors. Start at `src/renderer/read-only-outline-navigation.ts`.
* R2. Done. `.` omits the text typed after Visual `c` or `s` on an empty node or an image, and after `V…c` it puts the caret at the start of the text.
* R3. Done. A click on a disclosure chevron keeps an unfinished command, while `Cmd+E` drops it.
* R4. Done, together with `W`, `E` and the vertical motions of a one-line node, which failed in the same way. `v` on an image followed by `l`, `w`, `e` or `$` selects the last letter.
* R5. Done, together with a `Shift` click. A `Shift` drag that begins on another node leaves a selection in Normal mode. Chromium extends the selection of the focused node and keeps the focus there, so the mode now follows that node.
* R6. Done, also for `Option+Shift+Tab` and without Vim editing. `Option+Tab` moves the focus out of the editor.
* R7. Done, also for `PageDown`. `Home`, `End` or `PageUp` followed by an arrow within about 100 ms leaves the selected node outside the viewport, also without Vim editing. Chromium went on with its scroll animation after the reveal.
* R8. Done, also for the command panel. Switching Vim Editing from the menu while Search is open brings back the selection of the old mode when Search closes.

Every task is defect-first and Moderate, like F1–F9.

Observed during R2, outside the approved scope:

* Undo of a replacement whose result begins with the whole old text (`new` to `newew`) puts the caret at the end of the old text, not at the start of the change. `nodeChangeSite` in `src/application/editor-undo-focus.ts` compares snapshots, which are ambiguous here.
* A repeated `o` or whole-node Visual `c` whose typed text holds a URL appears to insert it without the link. This was found by reading the code and has not been reproduced.

Observed during R7, outside the approved scope:

* A click while `Home`, `End`, `PageUp` or `PageDown` still scrolls the content often leaves the selection on the old node, because the press and the release land on different rows.

## Owner involvement

The owner's check of F1–F9 is done. The remainder has eight tasks, so its closure needs explicit final acceptance too.
