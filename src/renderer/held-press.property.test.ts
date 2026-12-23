import fc from 'fast-check'
import { expect, it } from 'vitest'
import { propertyRuns } from '../test/property-runs'
import { HeldPressOwner, type HeldPressEffect, type HeldPressFacts } from './held-press'
import type { VimMode } from './vim-editing'

type Editor = 'a' | 'b'
type Focus = Editor | 'field' | undefined

interface Range {
  anchor: number
  focus: number
}

/**
 * A small page and browser. It executes the owner's effects as the hook does and encodes the
 * Electron observations of architecture §8.3.4: the native drag changes the focused editor's
 * selection after the move handler returns, cancelling the move changes nothing, nothing changes
 * without a move, and an edit reports its own selection change before the next move. A press the
 * owner ignores changes nothing natively either.
 */
interface Page {
  mode: VimMode
  focused: Focus
  text: Record<Editor, string>
  selection: Record<Editor, Range>
  authority: { editor: Editor; cursor: number } | undefined
  down: Set<number>
}

interface Command {
  mode: VimMode
  anchor: number
  focus: number
  text: string | null
  moveFocus: Focus | null
}

type Step =
  | {
      kind: 'press'
      pointerId: number
      type: 'mouse' | 'touch' | 'pen'
      isPrimary: boolean
      button: number
      shiftKey: boolean
      metaKey: boolean
      target: Editor | 'outside'
      x: number
    }
  | { kind: 'multi-click'; detail: number }
  | { kind: 'move'; pointerId: number; x: number }
  | { kind: 'selection-change' }
  | { kind: 'autoscroll'; x: number }
  | { kind: 'key'; key: string; command: Command }
  | { kind: 'edit'; text: string; caret: number }
  | { kind: 'release'; pointerId: number; type: 'pointerup' | 'pointercancel'; mouse: boolean; x: number }
  | { kind: 'blur' }
  | { kind: 'context-menu' }
  | { kind: 'drag-began' }
  | { kind: 'reset' }

const MODIFIERS = ['Shift', 'Control', 'Alt', 'Meta']
const isEditor = (focus: Focus): focus is Editor => focus === 'a' || focus === 'b'
const isMulti = (range: Range): boolean => Math.abs(range.anchor - range.focus) > 1

// Weighted toward one mouse drag, so that sequences reach a press a key gave up and keep moving.
const pointerId = fc.constantFrom(1, 1, 1, 2, 3)
const rarely = fc.constantFrom(false, false, false, true)
const offset = fc.integer({ min: 0, max: 8 })
const mode = fc.constantFrom<VimMode>('normal', 'visual', 'visual-node', 'insert')
const key: fc.Arbitrary<Step> = fc.record({
  kind: fc.constant('key' as const),
  key: fc.constantFrom('Shift', 'Meta', 'x', 'd', 'y', 'Escape'),
  command: fc.record({
    mode,
    anchor: offset,
    focus: offset,
    text: fc.option(fc.constantFrom('abc', 'uvwxyz', ''), { nil: null }),
    moveFocus: fc.option(fc.constantFrom<Focus>('a', 'b', 'field'), { nil: null, freq: 2 }),
  }),
})
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('press' as const),
      pointerId,
      type: fc.constantFrom('mouse' as const, 'mouse' as const, 'touch' as const, 'pen' as const),
      isPrimary: fc.boolean(),
      button: fc.constantFrom(0, 0, 0, 2),
      shiftKey: rarely,
      metaKey: rarely,
      target: fc.constantFrom('a' as const, 'b' as const, 'outside' as const),
      x: offset,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('multi-click' as const), detail: fc.integer({ min: 1, max: 3 }) }),
  },
  { weight: 7, arbitrary: fc.record({ kind: fc.constant('move' as const), pointerId, x: offset }) },
  { weight: 4, arbitrary: fc.constant({ kind: 'selection-change' as const }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('autoscroll' as const), x: offset }) },
  { weight: 3, arbitrary: key },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('edit' as const),
      text: fc.constantFrom('aXYb', 'pasted'),
      caret: offset,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('release' as const),
      pointerId,
      type: fc.constantFrom('pointerup' as const, 'pointercancel' as const),
      mouse: fc.boolean(),
      x: offset,
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'blur' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'context-menu' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'drag-began' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'reset' as const }) },
)

// Each drag starts with an ordinary mouse press, and every other one with a key right after it, so
// that sequences often reach a press a key gave up and go on moving, through edits that no key
// started; the steps after it can still press, release or end it in any way.
const drag: fc.Arbitrary<Step> = fc.record({
  kind: fc.constant('press' as const),
  pointerId: fc.constant(1),
  type: fc.constant('mouse' as const),
  isPrimary: fc.constant(true),
  button: fc.constant(0),
  shiftKey: rarely,
  metaKey: fc.constant(false),
  target: fc.constantFrom('a' as const, 'b' as const),
  x: offset,
})
const sequence = fc
  .array(fc.tuple(drag, fc.option(key, { nil: null, freq: 1 }), fc.array(step, { maxLength: 12 })), {
    minLength: 1,
    maxLength: 4,
  })
  .map((drags) => drags.flatMap(([press, givenUp, rest]) => [press, ...(givenUp === null ? [] : [givenUp]), ...rest]))

/** A mouse press after a reset lost a held pen: the pen's later move must not extend the mouse's drag. */
const pressAfterReset: Step[] = [
  {
    kind: 'press',
    pointerId: 3,
    type: 'pen',
    isPrimary: false,
    button: 0,
    shiftKey: false,
    metaKey: false,
    target: 'a',
    x: 0,
  },
  { kind: 'reset' },
  {
    kind: 'press',
    pointerId: 1,
    type: 'mouse',
    isPrimary: true,
    button: 0,
    shiftKey: false,
    metaKey: false,
    target: 'a',
    x: 0,
  },
  { kind: 'key', key: 'Escape', command: { mode: 'insert', anchor: 0, focus: 0, text: null, moveFocus: null } },
  { kind: 'move', pointerId: 3, x: 1 },
  { kind: 'selection-change' },
]

function factsOf(page: Page): HeldPressFacts<Editor> {
  return {
    mode: () => page.mode,
    editorContaining: (target) => (target === 'a' || target === 'b' ? target : undefined),
    hasFocus: (editor) => page.focused === editor,
    focusedEditor: () => (isEditor(page.focused) ? page.focused : undefined),
    textAreaOffsetAt: () => undefined,
    cellAt: (_editor, point) => point.x,
    hasMultiCharacterSelection: (editor) => isMulti(page.selection[editor]),
    // The keyboard never leaves a selection outside its editor.
    isSelectionWithin: () => true,
    selectionEndpoints: (editor) => ({ ...page.selection[editor] }),
    text: (editor) => page.text[editor],
    node: (editor) => ({ id: editor, text: page.text[editor], image: false }),
    pointerEndpoints: (editor) => ({ ...page.selection[editor] }),
    nativeAnchor: (editor) => page.selection[editor].anchor,
    dragExtended: (editor) => page.selection[editor].anchor !== page.selection[editor].focus,
  }
}

/** The hook's side of each effect, reduced to what the invariants observe. */
function execute(page: Page, effects: readonly HeldPressEffect<Editor>[]): void {
  const block = (editor: Editor, cursor: number): void => {
    page.selection[editor] = { anchor: cursor, focus: cursor + 1 }
    page.authority = { editor, cursor }
  }
  for (const effect of effects) {
    switch (effect.kind) {
      case 'leave-visual':
      case 'end-node-visual':
        page.mode = 'normal'
        break
      case 'collapse': {
        const { focus } = page.selection[effect.input]
        page.selection[effect.input] = { anchor: focus, focus }
        break
      }
      case 'select':
        page.selection[effect.input] = { anchor: effect.anchor, focus: effect.focus }
        break
      case 'place-caret':
        if (!effect.keepSelection) block(effect.node.id as Editor, effect.cursor)
        break
      case 'visual-range':
        break
      case 'change-mode':
        page.mode = effect.mode
        break
      case 'click-caret': {
        const cursor = effect.press.point.x
        if (effect.collapse) page.selection[effect.press.input] = { anchor: cursor, focus: cursor }
        else block(effect.press.input, cursor)
        break
      }
      case 'restore':
        page.selection[effect.input] = { anchor: effect.anchor, focus: effect.focus }
        break
      case 'redraw-authority-block': {
        const authority = page.authority
        if (authority === undefined) break
        if (page.mode === 'normal' && authority.editor === page.focused && isMulti(page.selection[authority.editor]))
          block(authority.editor, authority.cursor)
        break
      }
      case 'redraw-focused-block': {
        const focused = page.focused
        if (page.mode === 'normal' && isEditor(focused) && !isMulti(page.selection[focused]))
          block(focused, Math.min(page.selection[focused].anchor, page.selection[focused].focus))
        break
      }
    }
  }
}

/** A key's command: any mode, selection, text or focus, as the keyboard handler may leave them. */
function runCommand(page: Page, command: Command): void {
  page.mode = command.mode
  if (command.moveFocus !== null) page.focused = command.moveFocus
  const editor = page.focused
  if (!isEditor(editor)) return
  if (command.text !== null) page.text[editor] = command.text
  if (command.mode === 'normal') {
    page.selection[editor] = { anchor: command.anchor, focus: command.anchor + 1 }
    page.authority = { editor, cursor: command.anchor }
  } else if (command.mode === 'visual')
    page.selection[editor] = {
      anchor: command.anchor,
      focus: command.focus === command.anchor ? command.anchor + 2 : command.focus,
    }
  else page.selection[editor] = { anchor: command.anchor, focus: command.anchor }
}

it('keeps the held press transitions within the pointer, keyboard and Visual invariants', () => {
  fc.assert(
    fc.property(sequence, (steps) => {
      const owner = new HeldPressOwner<Editor>()
      const page: Page = {
        mode: 'normal',
        focused: 'a',
        text: { a: 'abcdef', b: 'uvwxyz' },
        selection: { a: { anchor: 1, focus: 2 }, b: { anchor: 0, focus: 1 } },
        authority: { editor: 'a', cursor: 1 },
        down: new Set(),
      }
      const facts = factsOf(page)
      // The selection the keyboard left while a key holds the press given up, with its editor's text.
      let keyboard: { editor: Editor; range: Range; text: string } | undefined
      const keepsKeyboardSelection = (): void => {
        if (keyboard === undefined || page.focused !== keyboard.editor) return
        if (page.text[keyboard.editor] !== keyboard.text) return
        expect(page.selection[keyboard.editor]).toEqual(keyboard.range)
      }
      const rememberKeyboardSelection = (): void => {
        const editor = page.focused
        keyboard =
          owner.state.kind === 'keyed' && isEditor(editor)
            ? { editor, range: { ...page.selection[editor] }, text: page.text[editor] }
            : undefined
      }

      for (const current of steps) {
        const before = owner.state
        const snapshot = JSON.stringify(before)
        const heldId = before.kind === 'idle' ? undefined : before.pointer.id
        // Invariant 4: the press followed a Visual mode that no command has changed since.
        const followedVisual =
          before.kind === 'held' && before.text?.followedMode === 'visual' && page.mode === 'visual'
        let effects: readonly HeldPressEffect<Editor>[] = []
        let foreign = false

        switch (current.kind) {
          case 'press': {
            // Chromium gives the one mouse a fixed pointer id.
            const id = current.type === 'mouse' ? 1 : current.pointerId
            foreign =
              current.button === 0 &&
              before.kind !== 'idle' &&
              id !== heldId &&
              current.type !== 'mouse' &&
              !(current.isPrimary && current.type === before.pointer.type)
            effects = owner.press(
              {
                button: current.button,
                pointer: { id, type: current.type },
                isPrimary: current.isPrimary,
                metaKey: current.metaKey,
                ctrlKey: false,
                altKey: false,
                shiftKey: current.shiftKey,
                point: { x: current.x, y: 0 },
                target: current.target,
              },
              facts,
            )
            execute(page, effects)
            const takesOver = current.button === 0 && !foreign
            if (followedVisual && takesOver) expect(page.mode).toBe('normal')
            // A secondary button leaves the press alone.
            if (current.button !== 0) expect(JSON.stringify(owner.state)).toBe(snapshot)
            if (takesOver) {
              // A press that takes over proves that the earlier one ended. The native press focuses
              // the pressed editor and places its caret. The earlier press can also be one that a reset
              // made the owner forget, so every pointer still down has ended.
              page.down.clear()
              page.down.add(id)
              const text = owner.state.kind === 'held' ? owner.state.text : undefined
              if (text?.extended !== undefined)
                // Chromium extends the selection of the editor that had the focus and leaves it there.
                page.selection[text.extended] = { anchor: page.selection[text.extended].anchor, focus: current.x }
              else if (current.target !== 'outside') {
                page.focused = current.target
                page.selection[current.target] = { anchor: current.x, focus: current.x }
              }
            }
            break
          }
          case 'multi-click':
            owner.multiClick(current.detail)
            break
          case 'move': {
            foreign = before.kind !== 'idle' && current.pointerId !== heldId
            effects = owner.move(current.pointerId, { x: current.x, y: 0 }, facts)
            execute(page, effects)
            // The browser extends its drag only after it dispatched the move.
            const focused = page.focused
            if (page.down.has(current.pointerId) && isEditor(focused))
              page.selection[focused] = { anchor: page.selection[focused].anchor, focus: current.x }
            break
          }
          case 'selection-change':
            effects = owner.selectionChange(facts)
            execute(page, effects)
            if (before.kind === 'keyed') keepsKeyboardSelection()
            break
          case 'autoscroll': {
            // Selection autoscroll extends a held drag without a move (architecture §8.3.4).
            const focused = page.focused
            if (page.down.size === 0 || !isEditor(focused)) break
            const gap = before.kind === 'keyed' && before.kept === undefined
            page.selection[focused] = { anchor: page.selection[focused].anchor, focus: current.x }
            effects = owner.selectionChange(facts)
            execute(page, effects)
            if (!gap) {
              if (before.kind === 'keyed') keepsKeyboardSelection()
              break
            }
            // Named exemption, the autoscroll gap: no move recorded the selection the keyboard left,
            // so the change stays until the next key, in every mode. Normal mode still redraws the
            // authority's block over a range; a collapsed or one-character change stays.
            keyboard = undefined
            if (page.mode === 'normal' && page.authority?.editor === focused)
              expect(isMulti(page.selection[focused])).toBe(false)
            break
          }
          case 'key': {
            effects = owner.keyDown(current.key, facts)
            execute(page, effects)
            if (before.kind === 'keyed') keepsKeyboardSelection()
            if (!MODIFIERS.includes(current.key)) runCommand(page, current.command)
            if (owner.state.kind === 'keyed' && (before.kind !== 'keyed' || !MODIFIERS.includes(current.key)))
              rememberKeyboardSelection()
            break
          }
          case 'edit': {
            // An edit that no key started, such as a paste whose clipboard read was pending, always
            // changes the text and writes its own caret, as the mode shows it. The browser reports
            // that selection change before it dispatches the next move (architecture §8.3.4).
            const editor = page.focused
            if (!isEditor(editor)) break
            page.text[editor] += current.text
            if (page.mode === 'normal') {
              page.selection[editor] = { anchor: current.caret, focus: current.caret + 1 }
              page.authority = { editor, cursor: current.caret }
            } else page.selection[editor] = { anchor: current.caret, focus: current.caret }
            // That caret replaces the selection the keyboard left: until the next key it is the one
            // that the pointer's later movement and its release must not change.
            rememberKeyboardSelection()
            effects = owner.selectionChange(facts)
            execute(page, effects)
            if (before.kind === 'keyed') keepsKeyboardSelection()
            break
          }
          case 'release': {
            foreign = before.kind !== 'idle' && current.pointerId !== heldId
            effects = owner.release(
              {
                type: current.type,
                pointerId: current.pointerId,
                point: current.mouse ? { x: current.x, y: 0 } : undefined,
              },
              facts,
            )
            execute(page, effects)
            page.down.delete(current.pointerId)
            if (!foreign) {
              expect(owner.state).toEqual({ kind: 'idle' })
              // A release that does not settle into Visual mode ends the one the press followed.
              if (followedVisual && !effects.some((effect) => effect.kind === 'visual-range'))
                expect(page.mode).toBe('normal')
              if (before.kind === 'keyed') keepsKeyboardSelection()
            }
            break
          }
          case 'blur':
            effects = owner.release({ type: 'blur', pointerId: undefined, point: undefined }, facts)
            execute(page, effects)
            page.down.clear()
            expect(owner.state).toEqual({ kind: 'idle' })
            if (followedVisual) expect(page.mode).toBe('normal')
            if (before.kind === 'keyed') keepsKeyboardSelection()
            break
          case 'context-menu':
            effects = owner.contextMenu(facts)
            execute(page, effects)
            expect(owner.state.kind === 'held' ? owner.state.text : undefined).toBeUndefined()
            expect(owner.state.kind).not.toBe('keyed')
            if (followedVisual) expect(page.mode).toBe('normal')
            break
          case 'drag-began':
            // A key cancels the pending hold, so a press it gave up never becomes a node drag.
            if (before.kind === 'keyed') break
            effects = owner.dragBegan(facts)
            execute(page, effects)
            if (followedVisual) expect(page.mode).toBe('normal')
            // The drag clears the selection and blurs the pressed editor (PRODUCT §11, §20.2.8). The
            // editor that a `Shift` press extended keeps the focus, and the press no longer follows it.
            if (page.mode === 'visual') page.mode = 'normal'
            if (before.kind === 'held' && before.text?.extended !== undefined && page.focused === before.text.extended)
              expect(owner.state).toEqual({ kind: 'keyed', pointer: before.pointer, kept: undefined })
            else page.focused = undefined
            break
          case 'reset':
            owner.reset()
            expect(owner.state).toEqual({ kind: 'idle' })
            break
        }

        // Invariant 1: another pointer's event changes neither the state nor the page.
        if (foreign) {
          expect(effects).toEqual([])
          expect(JSON.stringify(owner.state)).toBe(snapshot)
        }
        // Invariant 3: after the key that gave the press up and until a new press, nothing follows
        // or settles it: the press only writes back the keyboard's selection and redraws blocks.
        if (before.kind === 'keyed' && current.kind !== 'press')
          for (const effect of effects)
            expect(['restore', 'redraw-authority-block', 'redraw-focused-block']).toContain(effect.kind)
        if (owner.state.kind !== 'keyed') keyboard = undefined
        // Invariant 2: the press owns exactly the selection of the editor it holds text on, and an
        // ordinary `Shift` press also owns the one it can extend in the editor that had the focus.
        const state = owner.state
        const text = state.kind === 'held' ? state.text : undefined
        if (text?.extended !== undefined) expect(text.ordinary && text.extending).toBe(true)
        for (const editor of ['a', 'b'] as const)
          expect(owner.ownsSelection(editor)).toBe(
            text !== undefined && (text.input === editor || text.extended === editor),
          )
      }
    }),
    { numRuns: propertyRuns(1000), examples: [[pressAfterReset]] },
  )
})
