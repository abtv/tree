# Held press owner

Status: In progress

On 2026-12-20 the Product Owner approved the whole initiative after the plan was presented in conversation. Approval covers tasks T1–T4 below, in Claude Code. The budget is four working tasks, three fix cycles and one separate closure task. T1–T4 used all four working tasks. One fix cycle is used: at acceptance the owner asked to remove the dead write of the release. A fix cycle is one repair and the checks it invalidated. Four working tasks require final owner acceptance before closure.

**Status** — Awaiting owner acceptance. **Next task** — the separate closure task, after the owner accepts T1–T4.

## Objective and limits

Move the state of a pointer press held on node text out of the listener effect in `src/renderer/use-node-input-bindings.ts` into one pure renderer owner, as [ADR 0014](../docs/decisions/0014-single-owner-for-renderer-interaction-state.md) requires, with a property test over arbitrary event sequences. The initiative transfers behavior. It changes none. The current tests stay unchanged and pass.

Sources of truth: [PRODUCT §20.2.6](../docs/product/vim.md#2026-pointer-presses-and-application-commands), [architecture §8.3.3–8.3.4 and §21.1.1](../docs/architecture/vim.md) and [navigation and caret changes](../docs/DEVELOPMENT.md#navigation-and-caret-changes).

Owner decisions to preserve:

* A key typed while the button is held keeps its result until the release. The owner declined Vim's behavior, where a further drag selects again, on 2026-12-20.
* The owner declined extracting the Replace click gesture on 2026-11-20. Its state stays in `vim-edit-session.ts`. Its settlement timer and the calls to `settleReplaceClick`, `takeReplaceClick`, `replaceClickMoved` and `rememberReplaceWord` stay in the hook, unchanged. Approved on 2026-12-20: the new owner holds the identity of the held pointer, and the hook asks it whether an event belongs to that pointer before it runs those calls.
* A defect found during the transfer that contradicts PRODUCT is reproduced and fixed defect-first in its own commit (ADR 0014). Anything that needs a product choice is reported and left unchanged.
* The selection autoscroll gap of architecture §8.3.4 stays open. See “Autoscroll gap” below.

## Evidence

`git log -G'heldTextPress|heldPointer|keyboardSelection|pointerPhase' -- src/renderer/use-node-input-bindings.ts` lists seven fix commits since the feature commit `0b94eee3` of 2026-11-25: `209e9090`, `34e90e40`, `1fe25289`, `dfcfb1b2`, `88e19c41`, `9947dc03` and `8624f9df`. `npm run fix:history -- src/renderer/use-node-input-bindings.ts` reports a possible shared cause for the file, but the nine other fixes in its window concern other state.

The transfer targets omitted transitions in the event and phase matrix. It does not replace browser and Electron tests: `dfcfb1b2`, part of `209e9090` and the core of `8624f9df` came from Chromium behavior that only those tests show.

The owner reported three Electron observations of 2026-12-20, which architecture §8.3.4 records. They were not rerun for this plan:

1. `preventDefault` on `mousemove` and `pointermove` does not stop Chromium's native selection.
2. Chromium changes the selection after it dispatches the move.
3. With the pointer still inside the window the selection does not grow.

## Current state at `8624f9df`

Four variables hold the state: `pointerPhase`, `heldPointer` with its `keyed` mark and `keyboardSelection` in the effect closure (lines 865–878), and the `heldTextPress` ref (line 201). Reading the code shows three reachable phases. This was not confirmed by execution:

* `pointerPhase === 'held'` exactly when `heldPointer` is defined (lines 915–916, 1219 and 1224).
* `keyed` and `heldTextPress` exclude each other (lines 916, 974–976 and 1164–1165).
* `keyboardSelection` exists only while `keyed` (lines 1095–1104).

Phases: **idle**; **held**, with a text press or without one (a press outside every editor, or after a context menu); **keyed**, after a key gave the press up.

| Event | Current behavior |
| --- | --- |
| Press, `pointerdown` with button 0 (903–963) | Ignored while a press is held when the pointer has another id, is not a mouse and is not a new primary pointer of the held type. Otherwise it takes over: it ends a Visual mode the earlier press followed, drops a kept selection without restoring it and starts a held press. For a press inside an editor it records the editor, `ordinary`, `extending`, the text area offset and, for an ordinary press without `Shift` in Normal, character Visual or whole-node Visual mode, the pressed cell. A cell press in character Visual mode changes to Normal mode. Then, without `Shift`, in Normal or character Visual mode, when the pressed editor has focus, it collapses the selection, unless the press is not ordinary and the mode is Visual or the selection has several characters. |
| Multi-click, `mousedown` with `detail >= 2` (966–969) | Clears the pressed cell of a held text press. |
| Move (1093–1116) | Ignored when idle or from another pointer. Keyed: records the focused editor's selection and text once, when that selection is within the editor. Held text press: updates the point, lets the hook remember the Replace word, and follows when the press is a cell press, ordinary, on the focused editor. |
| Selection change (1119–1130) | Keyed: restores the kept selection, then redraws the authority's Normal block. Held ordinary text press on the focused editor: follows. |
| Key (1152–1181) | Always restores the kept selection first. A held ordinary text press on the focused editor, a key that is not a bare modifier, and Normal, character Visual or whole-node Visual mode: the press becomes keyed. In whole-node Visual mode it places the click caret under the pointer and collapses it unless the key is Escape. Otherwise it settles the press as a release would. |
| Release: `pointerup`, `pointercancel`, window `blur` (1182–1225) | Another pointer's `pointerup` or `pointercancel` while a press is held is ignored, including the Replace settlement. A window `blur` is never ignored. The hook settles the Replace click. The text press is cleared. A `pointerup` on the focused pressed editor in whole-node Visual mode ends that mode, for any text press. A `pointerup` that is a `MouseEvent`, for an ordinary press on the focused editor, takes the release point and settles. Any other end ends a followed Visual mode. A held or keyed press then becomes idle, restores the kept selection, redraws the authority's block when keyed, and redraws the block of the focused editor. |
| Context menu (972–978) | Ends a followed Visual mode. A held or keyed press becomes held without a text press. A kept selection is dropped without restoring it. |
| Drag began, `beginFrozenCaret` (308–359) | Ends a followed Visual mode. The phase stays. |
| Effect cleanup (1245–1260) | Idle. Nothing is written. |

Queries: four Normal block writes skip the editor a held text press is on (lines 299, 697, 763 and 810), and the `ResizeObserver` skips redraws while a press is held (line 1240).

“Ends a followed Visual mode” is `endFollowedVisual` (lines 241–252): it clears `followedMode`, and when that was Visual and the mode is still Visual it clears the range and changes to Normal mode. Its parameter defaults to `heldTextPress.current`, so passing `undefined` reads the ref.

## Test mapping (T1)

Tests are in `src/renderer/use-node-input-bindings.test.tsx`, named by their titles; (new) marks a test T1 added. The fixture gained `changeShortcuts`, which reruns the listener effect.

| Event | Tests |
| --- | --- |
| Press | “keeps a mouse press through another pointer and lets a new press replace a lost one”; (new) “keeps a touch press through the press and release of a primary pen”; “ends the Visual mode a held press followed when a new press ends the press”; (new) “stops keeping the selection a key left, without restoring it, when a new press takes the held press”; “leaves Visual mode at the press itself when a … ends a still press that began in Visual mode”; (new) “keeps character Visual mode and its range for a press outside every editor”; “keeps the selection on presses that do not start a plain Normal-mode text press”; “starts a new selection on an ordinary Visual press and returns to Normal when it releases a caret”; “keeps the mode and selection for modified, touch, pen, cancelled and outside presses”; (new) “keeps a one-character Visual range under a Command press for its own action”; (new) “leaves a field outside the editors alone while the press a key gave up is still held” (its last press); “keeps Normal mode when a Shift press leaves only a caret”; “directs the follow of an undirected text area selection by where the held pointer was last seen”. |
| Multi-click | “keeps the native selection of a … click as character Visual mode”; (new) “leaves the Normal block on the pressed character when a click ends whole-node Visual mode” (a single click keeps the cell). |
| Move | “directs the follow …” (another pointer's move); “keeps the selection … left while the drag that key gave up is still held”; (new) “keeps the selection a key left through several moves before the next selection change”; (new) “leaves a field outside the editors alone …”; “writes the base of a held drag from the … half of a character once and again when it turns”; “does not replace a whole dragged range after a double-click drag” (Replace word). |
| Selection change | “keeps the Normal block where Escape left it while a cancelled … is still held”; “keeps the selection … left while the drag that key gave up is still held”; “follows the selection of a held ordinary press with the mode before the release”; “keeps … mode for a mouse selection”. |
| Key | “keeps the selection … left …” (restore before a key); “writes the exact … range for a key pressed while the drag is held and then stops following the press”; “a modifier key keeps following the press” and “a key before any drag gives up the press”; (new) “keeps following a held press through the … key alone” (Control, Alt, Meta); (new) “leaves the selection of a held Insert-mode press to the browser after a key”; “leaves the Normal block under the pointer when Escape cancels a … held in whole-node Visual mode”; “leaves a caret under the pointer when a key gives up a press held in whole-node Visual mode”. |
| Release | “keeps a Replace text click pending through another pointer and settles it with its own release”; “ends Replace when a text click on another node is released outside every editor”; “ends a Replace click intent on a … that no input receives …”; “ends whole-node Visual mode when a press on the text of … is released”; (new) “leaves the Normal block on the pressed character when a click ends whole-node Visual mode” (also drops a pending count); (new) “keeps whole-node Visual mode when a … ends a press on its text without a release”; “enters character Visual mode when a Normal press releases a … selection”; “ends the Visual mode a held press followed when a … ends the press”; “defers the Normal block caret redraw from a resize notification until the pointer is released”; “keeps the selection on presses …” (a release while idle); (new) “leaves a field outside the editors alone …” (no redraw outside the editors). |
| Context menu | “ends the Visual mode a held press followed when a context menu ends the press”; “stops keeping the selection a key left once a context menu takes the held press”; (new) “stops keeping the selection a key left, without restoring it, when a context menu takes the held press”; “draws the block caret again after a context-menu press that never releases”. |
| Drag began | “ends the Visual mode a held press followed when a node drag ends the press”; “leaves Normal mode when a … ends a held press that began in Visual mode” (node drag). |
| Effect cleanup | (new) “forgets a held press when its listeners are installed again”. |

Queries: the gates at lines 299, 697 and 763 fail tests when removed; (new) “draws no block on the pressed editor for a paste that completes while the press is held” exercises line 299. No test reaches line 810: it needs a deferred Normal caret (`after-edit`, or no registered input) on the pressed editor without a key. The `ResizeObserver` gate has “defers the Normal block caret redraw …”.

Mutation evidence: Stryker on lines 241–359, 697–698, 763–764, 810 and 865–1261 of the hook, with its own incremental file, at `fe7c8fc7`. Before T1: 750 mutants, 144 survived. After: 118 survived. Each new test was also checked against its own hand-made mutant, including the three `keyboardSelection` and `heldTextPress` resets that Stryker does not mutate. The remaining survivors are:

* equivalent while `pointerPhase === 'held'` holds exactly when `heldPointer` is defined: lines 906–908, 976, 1094, 1165, 1185, 1219 and 1221;
* equivalent because a later write repeats or masks them: lines 244–248, 884, 891–894, 955, 961 (the optional chain), 1034–1039, 1068–1071, 1115 and 1172;
* listener exceptions, which jsdom reports without failing the test: lines 920 and 968;
* Replace calls that stay in the hook: lines 315, 1111 and 1189–1195;
* frozen caret details outside the table: lines 257–337 and 764;
* lines 882 and 1185: a kept record written into an editor focus has left, and a release while idle that skips the Replace settlement. Neither has a realistic sequence;
* settle decisions, which T3 moves: lines 1007, 1021, 1031, 1040, 1053–1055, 1081–1087 and 1133–1143. Before moving them, T3 adds tests for the image caret of a settled press (`target.attachment`), the `hadText` flag of the `gv` memory for empty text, and the selection a released cell press writes.

## Design

`src/renderer/held-press.ts` imports nothing from React, the DOM, Electron or the store. `E` is an opaque editor reference compared by identity, because an editor element can be replaced under the same node.

```ts
type HeldPress<E> =
  | { kind: 'idle' }
  | { kind: 'held'; pointer: { id: number; type: string }; text: TextPress<E> | undefined }
  | { kind: 'keyed'; pointer: { id: number; type: string }; kept: KeptSelection<E> | undefined }
```

`TextPress<E>` carries the fields of today's `HeldTextPress` and `KeptSelection<E>` those of `keyboardSelection`. The hook holds one owner instance in a ref beside the other owners, because the projection gates outside the effect read it. The effect cleanup resets it.

* **Events**: press, multi-click, move, selection change, key, release (with its type and, for a `MouseEvent`, its point), context menu, drag began, reset. An event carries cheap facts: pointer id, type, `isPrimary`, button, modifiers, key, the pressed editor.
* **Facts port**: a read-only object the hook supplies. The owner calls it exactly where today's code reads: the mode, whether an editor has focus, the focused editor, the text area offset and the cell at a point, the selection endpoints, whether the selection is within an editor, whether it has several characters, and the text. No transition may add a hit test or a selection read to a path that has none today (architecture §8.3.3, last paragraph).
* **Effects**: each transition returns an ordered list of effects as data. The hook executes them in order with its existing writers. Effects run after the transition returns, so the owner tracks a mode it changed earlier in the same transition instead of reading it again.
* **Guarded effects**: three writes read the DOM after an earlier write of the same handler, so the hook keeps their guards: the redraw of the authority's block (`redrawKeyboardBlock`), the redraw of the focused editor's block (`redraw`) and the click caret of whole-node Visual mode with its collapse.
* **Kept selection**: the owner decides the restore from facts read before any write. This holds because a keyed press has no text press and so never settles in the same handler.
* **Queries**: `ownsSelection(editor)` for the four gates, `isHeld` for the `ResizeObserver`, and the move and release results that tell the hook the event belongs to the held pointer, for the Replace calls.
* **Collapse at press**: today's test is that the active element is a registered editor containing the target. It equals “the pressed editor has focus” because registered editors never nest.

T2 moves the phases, routing, kept selection and non-settling ends. `follow` and `settle` stay coarse effects that the hook executes with `settlePointerSelection` and `settleCellPress`; these report `followedMode` and `anchorBoundary` back through two owner transitions. T3 moves the settle decisions into the owner as a composition of `pointerSelectionTransition` and `pointerCellTransition` from `vim-caret-transition.ts`, with fine effects (write the selection, place the caret with its timing, write or follow the Visual range, change the mode), and removes the two report-back transitions. In both settle functions every read precedes every write, so the decision can be taken before the effects run.

### Property test

`src/renderer/held-press.property.test.ts` generates arbitrary sequences of the events above for several pointers and editors, with keys whose commands change the mode, selection, text or focus arbitrarily, and edits that no key started. A small model of the environment executes the effects. It encodes the three Electron observations: a native drag changes the selection after the move handler returns, cancelling changes nothing, and nothing changes without a move. Invariants:

1. An event of another pointer changes neither the state nor the effects.
2. After its own release, a cancel, a lost window or a reset the state is idle. After a context menu it has no text press and is not keyed. `ownsSelection(editor)` holds exactly for a held text press on that editor.
3. The 2026-12-20 decision: from the key that gave the press up until the release, a context menu or a new press, no transition emits `follow` or `settle`, and after each selection change, key and release the selection equals the one the keyboard left, provided the text did not change. In Normal mode the authority's block stands.
4. Only a settle writes the `gv` memory, at most once per press, from a key or the press's own `pointerup`.
5. A press that ends without settling does not leave a Visual mode it followed.

A counterexample is either a confirmed defect, handled under the decision above, or current behavior, recorded as a named exemption in the test with its reason.

### Autoscroll gap

The owner does not close the gap of architecture §8.3.4. In Insert mode no owner holds the caret, and a selection change without a move carries no cause. The gap becomes one transition branch and one named exemption in invariant 3 for character Visual and Insert mode. Closing it needs a new fact (the selection after each command and edit while keyed), an Electron check of selection autoscroll, and a product decision, because it changes behavior.

## Tasks

| ID | Work and expected files | Depends on | Acceptance evidence and validation tier | Status |
| --- | --- | --- | --- | --- |
| T1 | Map each row of the table above to the existing tests in `src/renderer/use-node-input-bindings.test.tsx`. Add tests for rows without one, passing on the unchanged hook. Record the mapping and the added tests in this plan. No production change. | — | Each row names a test. The new tests pass at this revision. Low: `npm run check`. | Done |
| T2 | Add `src/renderer/held-press.ts`, `held-press.test.ts` and `held-press.property.test.ts` in that directory. Turn the effect, the four gates, `endFollowedVisual` and `beginFrozenCaret` in `src/renderer/use-node-input-bindings.ts` into an adapter. Add a coverage floor in `config/testing/vitest.config.mts` and adjust the hook's floor to its measured coverage. Update `docs/architecture/vim.md` §8.3.3–8.3.4 and §21.1.1, and `src/renderer/AGENTS.md` when its module list changes. | T1 | Existing tests unchanged and passing. Invariants 1–3 and 5 hold. The hook no longer names `pointerPhase`, `heldPointer`, `keyboardSelection` or `heldTextPress`. Moderate: `npm run check`, the E2E specs below, independent review tracing each row of the table, product verification. | Done |
| T3 | First add the settle tests named at the end of “Test mapping (T1)”. Move the settle decisions into `held-press.ts`. The hook's two settle functions become effect execution. Extend the unit and property tests; invariant 4 holds on the owner's own effects. Update the same architecture sections. | T2 | As T2. The two report-back transitions are gone. Moderate, with the same checks. | Done |
| T4 | Run `npm run test:mutation -- --mutate src/renderer/held-press.ts` with its own `--incrementalFile`. Kill survivors with focused tests or explain equivalent ones in source comments. Tests and comments only. | T3 | The surviving mutants are listed with their triage. Low: `npm run check`. | Done |

E2E specs for T2 and T3, run with `npm run test:e2e --` and the paths: `e2e/electron/vim-navigation-and-visual.spec.ts`, `e2e/electron/vim-text-editing.spec.ts`, `e2e/electron/drag-and-drop.spec.ts`, `e2e/electron/context-menu.spec.ts`, `e2e/electron/blank-press-focus.spec.ts` and `e2e/electron/standard-tools.spec.ts`. `src/renderer/vim-pointer.browser.test.tsx` runs inside `npm run check`.

Performance: the state is one bounded object and the transitions read what today's handlers read. No timing run is planned. A task that adds a read on a move must justify it against architecture §8.3.3 or remove it.

## Decisions and findings

* Lead, not verified: while keyed, a kept record is not refreshed when the text changes. A move, an edit that no key started and a second move before any selection change, key or release would then drop the stale record and keep Chromium's later change. Reproduce it in the hook before treating it as a defect.
* The owner instance outlives a rerun of the effect, unlike today's closure variables. The cleanup must reset it. “forgets a held press when its listeners are installed again” fails when the cleanup keeps the text press.
* Lead, found by reading, not verified as a user-visible defect: the cleanup drops a press that followed Visual mode without ending that mode, so after a rerun the followed range stays unsettled. Only a shortcut profile change during a press reruns the effect.
* The release point exists only for a `MouseEvent`. A `pointerup` that is not one ends the press without settling only when the press had no pointer id either, because the release of another pointer is ignored first.
* jsdom reports an exception thrown in a document listener without failing the test. The owner tests must assert outcomes, and a guard whose removal only throws in a listener survives mutation.
* T2: the property test's model gives the mouse the fixed pointer id 1, as Chromium does; two mice held at once produced false counterexamples. It models selection autoscroll as a selection change without a move. The autoscroll gap is its one named exemption to invariant 3, in every mode: with no record waiting, the change stays until the next key. In Normal mode the authority's block is still redrawn over a range, but a collapsed or one-character change stays. The test fails without the exemption.
* T4: Stryker on `src/renderer/held-press.ts` with `reports/mutation/held-press-owner.json`: 509 mutants, 22 survived. Three new owner tests killed three of them: “updates the point of a native press without following it” now holds a range, “writes no collapsed anchor for a cell press past the end of the text”, and “writes back a selection whose anchor alone has moved”. The rerun left 19 survivors, 487 killed and 3 timed out (96.27%). All 19 are equivalent and explained in source comments: the `held` kind tests that only narrow the type, because a press a key gave up has no text press (press, multi-click, context menu, drag, key, release); the Visual test of the press, which only a modified press reaches; the settled press's mode record, which nothing reads after the press has left the state; the two halves of the no-text-press test in `endFollowedVisual`; a press that followed Normal mode, which never finds Visual mode without a key; and the keyed test of `restore`. The owner accepted T1–T4 on 2026-12-20 after the six manual checks below and asked for one fix: the release's early clearing of the text press was dead, since nothing reads the state before the press becomes idle, and all five of its mutants survived. Removing it left 504 mutants: 487 killed, 3 timed out and 14 survived (97.22%), all equivalent as above.
* T3: Stryker on the hook's settle functions at `5ab37ffe` (162 mutants, 47 survived) showed that no test checked the `gv` memory of a native, non-cell press. Two tests were added before the move and checked against hand-made faults: “settles a click past the text of an image node on its last cell” (and of a text node), and “remembers the range of a double-click drag for gv only at its release” (and not at a cancel). The other settle survivors stay as triaged: `hadText` is false only for empty text, which never settles in Visual mode; a released Normal cell press writes a selection that its block overwrites; a cell drag whose focus equals its anchor needs a press past the text; the `fromFocus` argument and the unregistered-editor guards are frozen caret details. The selection a released cell press writes was already covered.
* T3: the owner now decides the follow and the settle with fine effects (`select`, `place-caret`, `visual-range`, `change-mode`, `leave-visual`) and records the followed mode and anchor boundary itself. The facts port gained `node`, `pointerEndpoints`, `nativeAnchor` and `dragExtended`, read where the hook read them. A settle after the release ended whole-node Visual mode, or after a key, reuses the mode the transition already read. The whole-node Visual click caret now skips its hit test for an editor without a ready node, a read the hook made and discarded. The property test checks invariant 4 and caught a key that does not give up the press and a follow that writes the `gv` memory.
* T2: the property test caught each of three hand-made owner faults: a keyed move recording the selection on every move, a context menu that does not end a followed Visual mode, and a takeover that does not end it. `held-press.ts` measured 100% coverage; its floor is 99. The hook's floor was raised to just below its new measurement.

## Owner involvement

| Tasks | Automated verification | Owner action and timing |
| --- | --- | --- |
| T1, T4 | `npm run check`. | None. |
| T2, T3 | `npm run check`, the listed E2E specs, reviewer and product verifier. | None before the commits. |
| After T4 | The evidence of T1–T4, tied to the delivered commit. | One round: the real mouse and keyboard in `npm run dev` ([input changes](../docs/DEVELOPMENT.md#missed-defects-and-input-changes)), together with final acceptance. Check a drag in Normal mode, a key typed during a held drag followed by more movement, Escape during a held drag, a double-click drag, a press held into a node drag, and a context menu during a press. |

One confirmed owner round is expected, and one more is possible after a rejected result. Reviewer and product verifier access is configured and was not exercised during planning.
