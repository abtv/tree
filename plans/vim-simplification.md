# Remove rarely used Vim features

Status: Awaiting owner acceptance

## Objective

Reduce the cost of developing and testing Vim editing by removing three features the Product Owner does not use: Replace mode (`R`), restoring a selection (`gv`) and command counts. Requirements: [Vim-Inspired Editing](../docs/product/vim.md). Structure: [Vim architecture](../docs/architecture/vim.md). Test inventory: [Vim conformance](../docs/VIM_CONFORMANCE.md).

## Authorization

On 2026-12-22 the Product Owner approved the whole initiative: remove `R`, `gv` and all counts, including `10G` and `10 Ctrl+A`, in three separate steps. Dot repeat (`.`) stays.

Settled behavior:

* `R` in Normal mode has no command. `r` stays. Whole-node Visual `R` stays an alias of `c`.
* `gv` has no command. It ends the pending `g` like any unknown continuation.
* Digits `1` to `9` have no command in Normal and both Visual modes, in notes and in Archive. `0` always moves to the line start. A digit awaited by `f`, `F`, `t`, `T` or `r` stays that character.
* `J` and `K` keep moving ten steps. `.` keeps the number of sibling nodes the original command changed.

Reserved for the Product Owner: removing any other command, and changing pointer selection or the image caret.

Tool: Claude Code. Execution budget: 3 tasks. Recovery budget: 2 fix cycles per task. Closure allowance: 1 documentation commit.

## Tasks

| ID | Outcome | Depends on | Expected files | Tier | Acceptance evidence | Status |
| --- | --- | --- | --- | --- | --- | --- |
| V1 | Remove Replace mode | None | `src/renderer/vim-edit-session.ts`, `vim-session-finish.ts`, `vim-keyboard-*.ts`, `vim-editing.ts`, `vim-text-commands.ts`, `editor-input-handlers.ts`, `node-input-*-handlers.ts`, `use-node-input-bindings.ts`, `NodeInput.tsx`, styles, `src/application/editor-store.ts`, their tests, affected E2E, smoke and perf specs, owning documents | High Risk: quit, export and clipboard paths lose a pending edit | `R` changes nothing in Normal; quit, export, update and clipboard specs pass; no Replace state remains | Done |
| V2 | Remove `gv` | V1 | `src/renderer/vim-visual-memory.ts`, `vim-command-state.ts`, `vim-node-visual-commands.ts`, `vim-keyboard-*.ts`, `read-only-outline-navigation.ts`, `ReadOnlyOutline.tsx`, `held-press.ts` (also its result fields that only tests read since V1), `use-node-input-bindings.ts`, their tests, owning documents | Moderate | `gv` changes nothing in notes and Archive; Visual entry, exit and pointer selection are unchanged | Done |
| V3 | Remove counts | V2 | `src/domain/vim-repeat-limits.ts`, `src/renderer/vim-command-state.ts`, `vim-keyboard-*.ts`, `vim-text-commands.ts`, `vim-editing.ts`, `vim-structural-repeat.ts`, `vim-node-visual-commands.ts`, `vim-viewport-motion.ts`, `vim-key-aliases.ts`, `read-only-outline-navigation.ts`, `row-text-keys.ts`, `deleted-node-commands.ts`, `src/application/editor-store.ts`, their tests, owning documents | High Risk: shared command state and structural edits | Digits change nothing and do not alter the next command; `J`, `K`, `V` ranges and `.` are unchanged | Done |

Exact next task: the owner's real-keyboard check and final acceptance.

## Owner involvement

Working tasks: 3, so closure needs explicit final acceptance. Expected rounds: one, after V3. Check with a real keyboard in `npm run dev` that `R`, `gv` and digits do nothing, and that `r`, `.`, `J`, `K`, `V` and `0` still work. No capability is known to be missing. A blocked native system E2E selection would add a round.
