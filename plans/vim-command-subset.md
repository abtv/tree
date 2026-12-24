# Vim command subset and state-fix leftovers

Status: Awaiting owner acceptance

## Objective

Reduce the commands behind the `g` prefix to those the Product Owner uses, repair the three defects left over from the Vim state fixes plan, and list every Vim command for a later decision about a smaller set.

Requirements: [Vim-Inspired Editing](../docs/product/vim.md), [Interaction](../docs/product/interaction.md) and [Editing](../docs/product/editing.md). Decision: [ADR 0052](../docs/decisions/0052-remove-rarely-used-g-commands.md). Test inventory: [Vim conformance](../docs/VIM_CONFORMANCE.md).

## Authorization

On 2026-12-24 the Product Owner, in one conversation:

1. decided to remove `ge` instead of repairing its motion from an attached image;
2. chose to remove `gj` and `gk`, `gp` and `gP`, the case operators `gu`, `gU` and `g~`, and `gJ`, and to keep `gg` and `gd`;
3. chose to repair the three leftovers below, each in its own commit and defect-first; a leftover that cannot be reproduced, or that resists two fix cycles, is recorded here and left to the owner;
4. accepted R1–R8 of Vim state fixes and approved retiring that plan when this night's work ends. The closure commit of this plan removed `plans/vim-state-fixes.md`; Git history keeps its record;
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
| D1 | A list of every Vim command with what removing it would save | This plan | The section “Command inventory” below names each command family, where it is implemented and what depends on it | Done |

Exact next task: none. P1–P5, L1, L3 and D1 are delivered as local commits on `main`, and L2 waits for the owner's choice. The owner reads the delivery report, accepts or returns the result, decides L2 and decides which further commands from the inventory to remove.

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

Written on 2026-12-24 from `docs/product/vim.md` §20.2 and the handlers named below. It decides nothing: removing any row needs a new owner decision.

Line counts are production lines, estimated from the size of the functions and branches that serve only that family. They are not measured by removal. Tests are several times larger and leave with the code. Every motion and yank is implemented twice, once for node editors (`src/renderer/vim-keyboard-handler.ts`, 687 lines) and once for Archive rows (`src/renderer/read-only-outline-navigation.ts`, 384 lines, and `row-text-keys.ts`, 182 lines), so a removed motion saves in both.

“Core” marks a family the rest depends on. “Cheap” marks one whose removal saves little because it is a few lines over shared code. “Candidate” marks a family that is self-contained and saves real code or rules, if the owner does not use it.

### Modes and entry

| Keys | Where | Removal saves | Note |
| --- | --- | --- | --- |
| Normal, Insert, `Escape`, `i`, `a`, `I`, `A` | `vim-keyboard-handler.ts`, `vim-session-finish.ts`, `use-node-input-bindings.ts` | Nothing separable | Core |
| `o`, `O` | `vim-keyboard-handler.ts`, `vim-keyboard-state.ts`, store `createSibling` and `createChild` | About 40 lines plus their dot repeat | Core for an outliner |
| `v` character Visual with `o`, `y`, `d`, `x`, `c`, `s`, `u`, `U`, `~`, `p`, `P`, `>`, `<` | `vim-keyboard-handler.ts`, `vim-command-state.ts` | About 150 lines for the whole mode. A pointer selection also enters it (§20.2.6), so the mode cannot leave without a new pointer rule | Core; its single commands are cheap |
| `V` whole-node Visual with `j`, `k`, `J`, `K`, `gg`, `G`, `o`, `y`, `d`, `x`, `c`, `s`, `u`, `U`, `~`, `p`, `P`, `>`, `<` | `vim-node-visual-commands.ts` (160), `src/application/editor-node-visual-transitions.ts` (286), the highlight and drop rules of §20.2.8 and §20.2.23 | About 450 lines for the whole mode | Core for moving and deleting several nodes |
| Whole-node Visual aliases `D`, `X`, `Y`, `C`, `S`, `R` | `NODE_VISUAL_ALIASES` | About 10 lines | Cheap |

### Motions

| Keys | Where | Removal saves | Note |
| --- | --- | --- | --- |
| `h`, `l`, `0`, `^`, `$` | `vim-horizontal-navigation.ts` (93), `vim-text-commands.ts` | Nothing separable | Core |
| `j`, `k`, arrows, the desired column, the image step | `vim-vertical-navigation.ts` (234), `editor-dom.ts` | Nothing separable | Core |
| `J`, `K` as ten steps | Three branches in the two handlers | About 10 lines | Cheap; Tree's own binding |
| `w`, `b`, `e` | `wordMotionTarget` and `wordScanner` in `vim-editing.ts` | Nothing separable | Core |
| `W`, `B`, `E` | A flag on the same scanner | About 10 lines and one bullet of §20.2.9 | Cheap |
| `f`, `F`, `t`, `T`, `;`, `,` | `findCharacter` in `vim-editing.ts`, the awaited-character state in `vim-command-state.ts`, `repeatedFindMotion` | About 90 lines in both handlers and the rule that a digit or `u` after `f` is the character | Candidate |
| `gg`, `G` | `moveBoundary` | About 15 lines | `gg` kept by the owner on 2026-12-24 |
| `H`, `M`, `L` | `vim-viewport-motion.ts` (101), a special case in `viewport-reveal.ts`, a subsection of §20.8 | About 120 lines and the reveal exception for commands that must not scroll | Candidate |
| `Ctrl+d`, `Ctrl+u` | The same module, `editor-input-handlers.ts` | About 30 of those lines | Cheap while `H`, `M`, `L` stay |
| `gd`, `Ctrl+o`, Normal `Enter` | One branch each over application commands | About 10 lines | Cheap; `gd` kept by the owner |
| Special keys as motions: arrows, `Shift` with an arrow, `Home`, `End`, `Backspace`, `Space`, `Delete` | `vim-key-aliases.ts` (82) | About 50 lines and the alias rule of §20.2.33 | Cheap |

### Editing

| Keys | Where | Removal saves | Note |
| --- | --- | --- | --- |
| `d`, `y`, `c` with a motion; `dd`, `yy`, `cc`; `x`, `s`; `p`, `P`; `u`, `Ctrl+r` | `calculateTextChange` in `vim-text-commands.ts` (306 in the module), `vim-keyboard-handler.ts` | Nothing separable | Core |
| `D`, `C`, `Y`, `S`, `X` | One branch each | About 15 lines together | Cheap |
| `r{character}` | A branch in `calculateTextChange` and the awaited-character state | About 20 lines. With `f`, `F`, `t`, `T` gone too, the awaited-character state leaves, about 40 more | Cheap alone |
| `~` in Normal; `u`, `U`, `~` in both Visual modes | `caseEdits` and `changeCaseOutsideLinks` in `src/domain/document-links.ts`, the `case` change and its dot repeat | About 90 lines and the hyperlink-case rule of §20.2.11 | Candidate; the operators `gu`, `gU`, `g~` already left |
| `dj`, `dk`, `yj`, `yk`, `cj`, `ck` | `verticalOperator` in `vim-node-visual-commands.ts` | About 50 lines. `Vjd` does the same with one more key | Candidate |
| Text objects `iw`, `aw`, `iW`, `aW`, quotes, brackets | `textObjectRange`, `quoteObjectRange`, `wordObjectRange` in `vim-editing.ts`, the `i` and `a` prefixes | About 160 lines and §20.2.17. Quote and bracket objects alone are about 90 | Candidate in part: quotes and brackets |
| `Ctrl+A`, `Ctrl+X` | `src/domain/vim-number.ts` (63), `handleVimNumberKey`, the `number` change | About 90 lines, two test files and two bullets of §20.2.10 | Candidate; fully self-contained |
| `>` and `<` in both Visual modes | `shiftNodeVisual`, `shiftCurrentNode` | About 40 lines in the renderer. The store command stays because `Tab` and `Shift+Tab` use it | Cheap |
| Folds `zc`, `zo`, `za`, `zC`, `zO`, `zM`, `zR` | `FOLD_COMMANDS`, `vim.fold`, store `applyFold`, `src/application/expansion-state.ts` | About 25 lines for the keys. The recursive and all-fold commands have no other caller and would take about 60 more | Candidate in part: `zC`, `zO`, `zM`, `zR` |

### Repeat, registers and clipboard

| Keys | Where | Removal saves | Note |
| --- | --- | --- | --- |
| `.` for text changes | Recording in `vim-session-finish.ts` (282) and `vim-edit-session.ts` (121), the replay paths of `calculateTextChange`, `replayLinkedTextSplices` | About 250 lines and most of §20.2.19 | Core for a Vim user; the largest single block |
| `.` for structural changes: `dd`, puts, shifts, `o`, `O`, whole-node Visual mutations | `vim-structural-repeat.ts` (85), the `structural-*` changes, store `createSiblingWithText` and `createChildWithText` | About 180 lines, two store commands and the interruption rules of §20.2.19 | Candidate; R2 and L3 were defects in this part |
| The local register and the system clipboard copies | `vim-edit-session.ts`, `src/application/vim-clipboard-content.ts` (41), §20.2.22 | Nothing separable from yank and delete | Core |

### Observations

* The `g` prefix now serves only `gg` and `gd`. If both moved to other keys, the prefix and its pending state would leave both handlers: about 40 lines, the six “has no command” bullets of §20.2.27 and the whole-node Visual `g` finding above.
* The three largest separable blocks are structural dot repeat, text objects, and `H`, `M`, `L` with the half-page keys: about 460 production lines together.
* The least used candidates are probably `Ctrl+A` and `Ctrl+X`, the quote and bracket objects, `zC`, `zO`, `zM`, `zR`, and `dj`, `dk`, `yj`, `yk`, `cj`, `ck`. That is a guess about use, not a measurement.

## Owner involvement

Nine working tasks, so the result needs explicit final acceptance. One round is expected, in the morning of 2026-12-24: read the delivery report, try the removed sequences and the repaired leftovers, and decide which further commands from the inventory to remove.
