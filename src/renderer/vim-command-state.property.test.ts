import fc from 'fast-check'
import { expect, it } from 'vitest'
import type { VimFindCommand, VimPendingCommand, VimRepeatChange } from './vim-keyboard-types'
import {
  beginVimCharacter,
  clearCommandAssembly,
  clearPending,
  clearVisualRange,
  createVimCommandState,
  recordRepeatChange,
  takeVimCharacter,
} from './vim-command-state'

const characterKey = fc.integer({ min: 0x20, max: 0x7e }).map((code) => String.fromCharCode(code))

it('treats every awaited character as find data and consumes each sequence once', () => {
  fc.assert(
    fc.property(fc.constantFrom('f', 'F', 't', 'T'), characterKey, (command, character) => {
      const state = createVimCommandState()
      const remembered = { kind: 'delete' as const, motion: 'w' }
      state.lastChange = remembered

      state.pending = { operator: 'd' }
      beginVimCharacter(state, command, 'operator')
      const completed = takeVimCharacter(state, character)

      expect(completed).toEqual({ kind: 'find', motion: command + character, operator: 'd' })
      expect(takeVimCharacter(state, character)).toBeUndefined()
      expect(state.lastChange).toBe(remembered)
      expect(state.lastFind).toEqual({ kind: command, character })
    }),
  )
})

type WriteOp =
  | { slot: 'pending'; value: VimPendingCommand | undefined }
  | { slot: 'lastChange'; value: VimRepeatChange | undefined }
  | { slot: 'lastFind'; value: VimFindCommand | undefined }
  | { slot: 'visualAnchor'; value: number | undefined }
  | { slot: 'visualFocus'; value: number | undefined }
  | { slot: 'recordRepeatChange'; value: VimRepeatChange }
  | { slot: 'clearPending' }
  | { slot: 'clearVisualRange' }
  | { slot: 'clearCommandAssembly' }

const operator = fc.constantFrom('d' as const, 'y' as const, 'c' as const, 'u' as const, 'U' as const, '~' as const)
const pendingArbitrary: fc.Arbitrary<VimPendingCommand | undefined> = fc.option(
  fc.oneof(
    fc.record({ operator }),
    fc.record({ prefix: fc.constantFrom('g' as const, 'i' as const, 'a' as const, 'z' as const) }),
    fc.record({ operator, prefix: fc.constantFrom('g' as const, 'i' as const, 'a' as const) }),
    fc.record({
      awaiting: fc.constantFrom('f' as const, 'F' as const, 't' as const, 'T' as const, 'r' as const),
    }),
    fc.record({
      operator,
      awaiting: fc.constantFrom('f' as const, 'F' as const, 't' as const, 'T' as const),
    }),
  ),
  { nil: undefined },
)
const repeatChangeArbitrary: fc.Arbitrary<VimRepeatChange> = fc.oneof(
  fc.record({
    kind: fc.constant('delete' as const),
    motion: fc.constantFrom('w', 'x', '$', 'ge'),
    characters: fc.integer({ min: 1, max: 9 }),
  }),
  fc.record({ kind: fc.constant('overwrite' as const), text: fc.string({ maxLength: 10 }), replaced: fc.nat(10) }),
)
const optionalRepeatChangeArbitrary: fc.Arbitrary<VimRepeatChange | undefined> = fc.option(repeatChangeArbitrary, {
  nil: undefined,
})
const findArbitrary: fc.Arbitrary<VimFindCommand | undefined> = fc.option(
  fc.record({ kind: fc.constantFrom('f' as const, 'F' as const, 't' as const, 'T' as const), character: characterKey }),
  { nil: undefined },
)
const cursorArbitrary = fc.option(fc.nat(500), { nil: undefined })

const writeOpArbitrary: fc.Arbitrary<WriteOp> = fc.oneof(
  fc.record({ slot: fc.constant('pending' as const), value: pendingArbitrary }),
  fc.record({ slot: fc.constant('lastChange' as const), value: optionalRepeatChangeArbitrary }),
  fc.record({ slot: fc.constant('lastFind' as const), value: findArbitrary }),
  fc.record({ slot: fc.constant('visualAnchor' as const), value: cursorArbitrary }),
  fc.record({ slot: fc.constant('visualFocus' as const), value: cursorArbitrary }),
  fc.record({ slot: fc.constant('recordRepeatChange' as const), value: repeatChangeArbitrary }),
  fc.record({ slot: fc.constant('clearPending' as const) }),
  fc.record({ slot: fc.constant('clearVisualRange' as const) }),
  fc.record({ slot: fc.constant('clearCommandAssembly' as const) }),
)

it('keeps each direct owner write in one slot and each transition scoped to its slots', () => {
  fc.assert(
    fc.property(fc.array(writeOpArbitrary, { maxLength: 40 }), (ops) => {
      const state = createVimCommandState()
      const model: {
        pending: VimPendingCommand | undefined
        lastChange: VimRepeatChange | undefined
        lastFind: VimFindCommand | undefined
        visualAnchor: number | undefined
        visualFocus: number | undefined
      } = {
        pending: undefined,
        lastChange: undefined,
        lastFind: undefined,
        visualAnchor: undefined,
        visualFocus: undefined,
      }

      for (const op of ops) {
        if (op.slot === 'pending') {
          state.pending = op.value
          model.pending = op.value
        } else if (op.slot === 'lastChange') {
          state.lastChange = op.value
          model.lastChange = op.value
        } else if (op.slot === 'lastFind') {
          state.lastFind = op.value
          model.lastFind = op.value
        } else if (op.slot === 'visualAnchor') {
          state.visualAnchor = op.value
          model.visualAnchor = op.value
        } else if (op.slot === 'visualFocus') {
          state.visualFocus = op.value
          model.visualFocus = op.value
        } else if (op.slot === 'recordRepeatChange') {
          recordRepeatChange(state, op.value)
          model.lastChange = op.value
        } else if (op.slot === 'clearPending') {
          clearPending(state)
          model.pending = undefined
        } else if (op.slot === 'clearVisualRange') {
          clearVisualRange(state)
          model.visualAnchor = undefined
          model.visualFocus = undefined
        } else {
          // The Visual range belongs to Visual mode, not to the command assembly.
          clearCommandAssembly(state)
          model.pending = undefined
        }
      }

      expect(state.pending).toBe(model.pending)
      expect(state.lastChange).toBe(model.lastChange)
      expect(state.lastFind).toBe(model.lastFind)
      expect(state.visualAnchor).toBe(model.visualAnchor)
      expect(state.visualFocus).toBe(model.visualFocus)
    }),
  )
})
