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
| L1 | A press on the text of the selected node while `Home`, `End`, `PageUp` or `PageDown` still scrolls ends the scroll and shows that node | `src/renderer/viewport-reveal.ts` | In real Electron a primary press on the selected node right after each of the four keys, held 0 ms and 90 ms, in Vim Insert and standard editing, leaves the node focused and shown; an uninterrupted `End` still scrolls to the end. The recorded cause was wrong, see Findings | Done |
| L2 | Undo of a replacement whose result begins with the whole old text puts the caret at the start of the change | `src/application/editor-undo-focus.ts` (`nodeChangeSite` compares snapshots, which are ambiguous here) | After `new` becomes `newew` and one undo, the caret is where the change began, not at the end of the old text | Left for the owner: the repair reverses ADR 0015, see Findings |
| L3 | A repeated `o`, `O` or whole-node Visual `c` or `s` whose typed text holds a URL keeps the link | `src/application/editor-store.ts`, `editor-node-visual-transitions.ts` | Reproduced for all four commands. `.` now creates a node whose text carries the hyperlink range, and the inserted hyperlink is saved at once (`PRODUCT.md` §16.1.1) | Done |
| D1 | A list of every Vim command with what removing it would save | This plan | The section “Command inventory” below names each command family, where it is implemented and what depends on it | Ready |

Exact next task: D1.

## Findings

* The `ge` defect that started this: `wordMotionTarget` read a cursor after the text, where the image caret is, as a cursor on the last letter, so `ge` from the image skipped the last word. Removing the command removed the defect. Archive clamps the image caret to the last letter before every text motion (`src/renderer/row-text-keys.ts`), so `b` over a one-letter last word, `F` and `T` from an image there still start on the last letter. This is not in scope.
* In whole-node Visual mode a `g` before `y`, `d`, `x`, `c`, `s` and their capital aliases does not stop the command: `Vgd` deletes the range. Vim runs no such command there. `gp`, `gP`, `gu`, `gU`, `g~`, `gj` and `gk` now do nothing; the others are left for the owner, because `src/renderer/use-node-input-bindings.vim-structure.test.tsx` records the present behavior as intended.
* R7 of Vim state fixes was checked in real Electron on 2026-12-24 with a temporary spec: with the fix all 12 arrow cases passed, and with `KEY_SCROLL_IDLE_MS` set to 0 all 12 failed. Trackpad inertia and Linux stay unchecked.
* L1, probed in real Electron on 2026-12-24 with 200 rows. The recorded cause, a press and a release on different rows, was wrong: a press on the text of another node moves the focus at the press and already ended the scroll, wherever the release landed. Three cases remained.
  * A primary press on the text of the node already selected brought no focus change, so nothing ended the scroll and the node left the viewport in 8 of 8 `End` and `PageDown` runs. This is the repaired defect.
  * A press on the blank margin of a row, between two text fields, keeps the focus by the blank-press rule (`docs/product/interaction.md` §20) and leaves the scroll alone. This is the documented behavior and easy to hit while the content moves. It is left for the owner.
  * A secondary press, or a press with `Cmd`, `Ctrl` or `Option`, on the text of the selected node still leaves the scroll alone, because its reveal would move the content under a menu or a link click.
  * In Vim Normal mode the four keys do not scroll, so the defect cannot occur there.
  * A press held until it becomes a node drag ends the scroll and leaves the node where it rests, also clipped, on the selected node and on another node alike. The product verifier ran 20 real-press scenarios; a long hold on another node whose row leaves the pointer stayed unverified, as did a trackpad and touch.
* L2 is not repaired. [ADR 0015](../docs/decisions/0015-undo-redo-caret-from-snapshot-comparison.md) decides that undo and redo derive the caret from the two document snapshots and that the history stays a pure document store. `new` to `newew` is the same pair of snapshots after `A` and `ew`, where the caret belongs at the end of `new`, and after `cc` and `newew`, where Vim puts it at the start. The comparison answers for the first and far more common case. Only a change start recorded with the history entry can tell the two apart, which is the alternative that ADR rejected, so the choice is the owner's. The ADR rejected it for the cost of passing a position through every command that changes text, and its list of accepted approximations does not name this case yet. The recommendation is to accept the approximation and add it to that list: the caret is one motion away and no text is affected.
* L3: the repeat created its node from the text alone. `createSiblingWithText`, `createChildWithText` and the whole-node Visual change now recognize the URLs of that text as a paste does, which also covers a repeated `cj` and `ck`. The repeat follows the whole-word rule of §13, so it differs from the typed node in one rare case: after `foo https://example.com` with the space then deleted, the typed node keeps its link inside the joined word and the repeated node has none. A repeated whole-node Visual `c` or `s` still does not count its words toward the ten-word save, unlike a repeated `o`; this is left as it was.

## Command inventory

Not written yet (D1).

## Owner involvement

Nine working tasks, so the result needs explicit final acceptance. One round is expected, in the morning of 2026-12-24: read the delivery report, try the removed sequences and the repaired leftovers, and decide which further commands from the inventory to remove.
