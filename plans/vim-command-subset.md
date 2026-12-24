# Vim command subset and state-fix leftovers

Status: In progress

## Objective

Reduce the commands behind the `g` prefix to those the Product Owner uses, repair the three defects left over from [Vim state fixes](vim-state-fixes.md), and list every Vim command for a later decision about a smaller set.

Requirements: [Vim-Inspired Editing](../docs/product/vim.md), [Interaction](../docs/product/interaction.md) and [Editing](../docs/product/editing.md). Decision: [ADR 0052](../docs/decisions/0052-remove-rarely-used-g-commands.md). Test inventory: [Vim conformance](../docs/VIM_CONFORMANCE.md).

## Authorization

On 2026-12-24 the Product Owner, in one conversation:

1. decided to remove `ge` instead of repairing its motion from an attached image;
2. chose to remove `gj` and `gk`, `gp` and `gP`, the case operators `gu`, `gU` and `g~`, and `gJ`, and to keep `gg` and `gd`;
3. chose to repair the three leftovers below, each in its own commit and defect-first; a leftover that cannot be reproduced, or that resists two fix cycles, is recorded here and left to the owner;
4. accepted R1–R8 of Vim state fixes and approved retiring that plan when this night's work ends;
5. asked for a list of every Vim command with notes on what could be removed. Removing anything beyond item 2 needs a new decision.

The approval covers the whole plan. Commits are local on `main`. Pushing is reserved for the Product Owner.

Tool: Claude Code. Execution budget: 9 tasks. Recovery budget: 2 fix cycles per task. Closure allowance: 1 documentation commit.

Delegated: the key that follows `g` in a removed sequence ends the pending command and changes nothing, as `gv` does (ADR 0051). A removed editing command shows no read-only message in Archive.

## Tasks

The tier is Moderate: `npm run check`, the full hidden Electron suite (`npm run test:e2e`, under two minutes here) and a review of the full diff. L1–L3 change shared interaction state, so they also need the independent reviewer, and L1 the product verifier. Each removal updates `docs/product/vim.md`, `docs/VIM_CONFORMANCE.md` and the tests that name the command; search key arrays such as `'g', 'e'` as well as strings, because the first search for `ge` missed four tests.

| ID | Outcome | Expected production files | Acceptance evidence | Status |
| --- | --- | --- | --- | --- |
| P1 | `ge` has no command | `src/renderer/vim-editing.ts`, `vim-text-commands.ts`, `vim-keyboard-handler.ts`, `row-text-keys.ts`, `read-only-outline-navigation.ts` | `ge`, `dge` and `vge` change nothing in a node editor; `ge`, `yge` and `dge` change nothing and show no message in Archive | Done |
| P2 | `gj` and `gk` have no command | `src/renderer/vim-keyboard-handler.ts`, `vim-command-state.ts`, `read-only-outline-navigation.ts` | In Normal and both Visual modes and in Archive `gj` and `gk` leave the caret, the range and the desired column's node unchanged; `j` and `k` work as before. A `g` now ends the desired column, because no vertical motion can follow it | Done |
| P3 | `gp` and `gP` have no command | `src/renderer/vim-keyboard-handler.ts`, `vim-text-commands.ts`, `vim-structural-repeat.ts`, `src/application/editor-store.ts` when its `past` argument has no other caller | `gp` and `gP` put nothing; `p`, `P` and their dot repeat work as before. The store and the put transition lost their select-after option, which had no other caller | Done |
| P4 | The case operators have no command | `src/renderer/vim-keyboard-handler.ts`, `vim-text-commands.ts`, `read-only-outline-navigation.ts`, `row-text-keys.ts` | `guw`, `gUU`, `g~$` and character Visual `gu` change nothing; Normal `~` and Visual `u`, `U` and `~` work as before; `gu` no longer waits for a motion (`docs/product/vim.md` §20.2.16). The `u` after `g` applies no undo; the next `u` is a plain undo, also in Archive. The pending operator is `d`, `y` or `c` only, and a case change no longer carries a motion | Done |
| P5 | `gJ` has no command and the store's join command is gone | `src/renderer/vim-keyboard-handler.ts`, `vim-node-visual-commands.ts`, `vim-structural-repeat.ts`, `src/application/editor-store.ts`, `editor-node-visual-transitions.ts` | `gJ` changes nothing in Normal and whole-node Visual mode and shows no read-only message in Archive. `EditorStore.joinNodes`, its two transitions, the `structural-join` repeat and the error `Cannot join nodes that both have attachments` are removed. The domain `joinSiblingRange` stays because `Backspace` at the start of a node uses it (`PRODUCT.md` §8.3). §20.2.14 is retired. Two Electron tests and two performance tests of the join left with it | Done |
| L1 | A click while `Home`, `End`, `PageUp` or `PageDown` still scrolls selects the node under the pointer | Start at `src/renderer/node-input-pointer-handlers.ts` and `viewport-reveal.ts` | The press and the release land on different rows because the content moves between them; after the click the node under the release, or under the press if the owner's rule says so, is selected and shown. Reproduce in the browser tier with the key commands of `native-scroll-keys.browser.test.tsx` | Ready |
| L2 | Undo of a replacement whose result begins with the whole old text puts the caret at the start of the change | `src/application/editor-undo-focus.ts` (`nodeChangeSite` compares snapshots, which are ambiguous here) | After `new` becomes `newew` and one undo, the caret is where the change began, not at the end of the old text | Planned |
| L3 | A repeated `o` or whole-node Visual `c` whose typed text holds a URL keeps the link | Reproduce first; found by reading, never reproduced | `.` after `o` plus a typed URL inserts a node whose text carries the hyperlink range. If it does not reproduce, record that and close the task | Planned |
| D1 | A list of every Vim command with what removing it would save | This plan | The section “Command inventory” below names each command family, where it is implemented and what depends on it | Planned |

Exact next task: L1.

## Findings

* The `ge` defect that started this: `wordMotionTarget` read a cursor after the text, where the image caret is, as a cursor on the last letter, so `ge` from the image skipped the last word. Removing the command removed the defect. Archive clamps the image caret to the last letter before every text motion (`src/renderer/row-text-keys.ts`), so `b` over a one-letter last word, `F` and `T` from an image there still start on the last letter. This is not in scope.
* In whole-node Visual mode a `g` before `y`, `d`, `x`, `c`, `s` and their capital aliases does not stop the command: `Vgd` deletes the range. Vim runs no such command there. `gp`, `gP`, `gu`, `gU`, `g~`, `gj` and `gk` now do nothing; the others are left for the owner, because `src/renderer/use-node-input-bindings.vim-structure.test.tsx` records the present behavior as intended.
* R7 of Vim state fixes was checked in real Electron on 2026-12-24 with a temporary spec: with the fix all 12 arrow cases passed, and with `KEY_SCROLL_IDLE_MS` set to 0 all 12 failed. Trackpad inertia and Linux stay unchecked.

## Command inventory

Not written yet (D1).

## Owner involvement

Nine working tasks, so the result needs explicit final acceptance. One round is expected, in the morning of 2026-12-24: read the delivery report, try the removed sequences and the repaired leftovers, and decide which further commands from the inventory to remove.
