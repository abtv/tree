# Held press owner

Status: In progress

On 2026-12-20 the Product Owner approved the whole initiative after the plan was presented in conversation. Approval covers tasks T1–T4 below, in Claude Code. The budget is four working tasks, three fix cycles and one separate closure task. None is used. A fix cycle is one repair and the checks it invalidated. Four working tasks require final owner acceptance before closure.

**Next task** — T1.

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
| T1 | Map each row of the table above to the existing tests in `src/renderer/use-node-input-bindings.test.tsx`. Add tests for rows without one, passing on the unchanged hook. Record the mapping and the added tests in this plan. No production change. | — | Each row names a test. The new tests pass at this revision. Low: `npm run check`. | Ready |
| T2 | Add `src/renderer/held-press.ts`, `held-press.test.ts` and `held-press.property.test.ts` in that directory. Turn the effect, the four gates, `endFollowedVisual` and `beginFrozenCaret` in `src/renderer/use-node-input-bindings.ts` into an adapter. Add a coverage floor in `config/testing/vitest.config.mts` and adjust the hook's floor to its measured coverage. Update `docs/architecture/vim.md` §8.3.3–8.3.4 and §21.1.1, and `src/renderer/AGENTS.md` when its module list changes. | T1 | Existing tests unchanged and passing. Invariants 1–3 and 5 hold. The hook no longer names `pointerPhase`, `heldPointer`, `keyboardSelection` or `heldTextPress`. Moderate: `npm run check`, the E2E specs below, independent review tracing each row of the table, product verification. | Planned |
| T3 | Move the settle decisions into `held-press.ts`. The hook's two settle functions become effect execution. Extend the unit and property tests; invariant 4 holds on the owner's own effects. Update the same architecture sections. | T2 | As T2. The two report-back transitions are gone. Moderate, with the same checks. | Planned |
| T4 | Run `npm run test:mutation -- --mutate src/renderer/held-press.ts` with its own `--incrementalFile`. Kill survivors with focused tests or explain equivalent ones in source comments. Tests and comments only. | T3 | The surviving mutants are listed with their triage. Low: `npm run check`. | Planned |

E2E specs for T2 and T3, run with `npm run test:e2e --` and the paths: `e2e/electron/vim-navigation-and-visual.spec.ts`, `e2e/electron/vim-text-editing.spec.ts`, `e2e/electron/drag-and-drop.spec.ts`, `e2e/electron/context-menu.spec.ts`, `e2e/electron/blank-press-focus.spec.ts` and `e2e/electron/standard-tools.spec.ts`. `src/renderer/vim-pointer.browser.test.tsx` runs inside `npm run check`.

Performance: the state is one bounded object and the transitions read what today's handlers read. No timing run is planned. A task that adds a read on a move must justify it against architecture §8.3.3 or remove it.

## Decisions and findings

* Lead, not verified: while keyed, a kept record is not refreshed when the text changes. A move, an edit that no key started and a second move before any selection change, key or release would then drop the stale record and keep Chromium's later change. Reproduce it in the hook before treating it as a defect.
* The owner instance outlives a rerun of the effect, unlike today's closure variables. The cleanup must reset it.
* The release point exists only for a `MouseEvent`; a plain `Event` named `pointerup` ends the press without settling.

## Owner involvement

| Tasks | Automated verification | Owner action and timing |
| --- | --- | --- |
| T1, T4 | `npm run check`. | None. |
| T2, T3 | `npm run check`, the listed E2E specs, reviewer and product verifier. | None before the commits. |
| After T4 | The evidence of T1–T4, tied to the delivered commit. | One round: the real mouse and keyboard in `npm run dev` ([input changes](../docs/DEVELOPMENT.md#missed-defects-and-input-changes)), together with final acceptance. Check a drag in Normal mode, a key typed during a held drag followed by more movement, Escape during a held drag, a double-click drag, a press held into a node drag, and a context menu during a press. |

One confirmed owner round is expected, and one more is possible after a rejected result. Reviewer and product verifier access is configured and was not exercised during planning.
