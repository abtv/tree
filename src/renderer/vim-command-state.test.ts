import { describe, expect, it } from 'vitest'
import type { VimFindCommand, VimPendingCommand, VimRepeatChange } from './vim-keyboard-types'
import {
  appendVimCount,
  beginVimCharacter,
  clearCommandAssembly,
  clearPending,
  clearVisualRange,
  createVimCommandState,
  recordRepeatChange,
  setVisualRange,
  takeVimCharacter,
  visualTextRange,
  type VimCommandState,
} from './vim-command-state'

const pending: VimPendingCommand = { count: '2', operator: 'd', motionCount: '' }
const find: VimFindCommand = { kind: 'f', character: 'x' }
const change: VimRepeatChange = { kind: 'delete', motion: 'w', count: 1 }

function populatedState(): VimCommandState {
  const state = createVimCommandState()
  state.pending = { ...pending }
  state.lastChange = change
  state.lastFind = find
  state.visualAnchor = 1
  state.visualFocus = 3
  return state
}

describe('createVimCommandState', () => {
  it('keeps the desired vertical column through count assembly but clears it for a new command context', () => {
    const state = populatedState()
    const goal = { nodeId: 'a', cursor: 2, left: 100, viewportWidth: 640, focusToken: 1, text: 'abc' }
    state.verticalGoal = goal

    clearPending(state)

    expect(state.verticalGoal).toBe(goal)

    clearCommandAssembly(state)

    expect(state.verticalGoal).toBeUndefined()
    expect(state.lastChange).toBe(change)
  })

  it('starts with every slot empty', () => {
    const state = createVimCommandState()

    expect(state.pending).toBeUndefined()
    expect(state.lastChange).toBeUndefined()
    expect(state.lastFind).toBeUndefined()
    expect(state.visualAnchor).toBeUndefined()
    expect(state.visualFocus).toBeUndefined()
  })
})

describe('pending command input', () => {
  it.each<VimPendingCommand>([{ count: '2', motionCount: '', prefix: 'g' }])(
    'keeps an unresolved prefix available to its adapter (%j)',
    (pending) => {
      const state = populatedState()
      state.pending = pending

      const accepted = beginVimCharacter(state, 'f', 'normal')

      expect(accepted).toBe(false)
      expect(state.pending).toBe(pending)
      expect(takeVimCharacter(state, 'x')).toBeUndefined()
      expect(state.lastFind).toBe(find)
    },
  )

  it.each(['0', 'g', 'ArrowLeft', 'F1', 'F12', '1️⃣'])(
    'leaves a non-count key available to the command adapter (%s)',
    (key) => {
      const state = createVimCommandState()

      expect(appendVimCount(state, key, 'editor')).toBe(false)
      expect(appendVimCount(state, key, 'read-only-row')).toBe(false)
      expect(state.pending).toBeUndefined()
    },
  )

  it.each(['editor', 'read-only-row'] as const)(
    'accumulates command and operator counts independently (%s)',
    (surface) => {
      const state = createVimCommandState()
      state.lastChange = change
      state.lastFind = find

      appendVimCount(state, '2', surface)
      appendVimCount(state, '0', surface)
      state.pending = { count: state.pending!.count, motionCount: '', operator: 'd' }
      appendVimCount(state, '3', surface)
      appendVimCount(state, '0', surface)
      beginVimCharacter(state, 'f', 'normal')
      const result = takeVimCharacter(state, 'g')

      expect(result).toEqual({ kind: 'find', count: 20, totalCount: 600, motion: 'fg', operator: 'd' })
      expect(state.pending).toBeUndefined()
      expect(state.lastFind).toEqual({ kind: 'f', character: 'g' })
      expect(state.lastChange).toBe(change)
    },
  )

  it.each(['editor', 'read-only-row'] as const)('keeps each surface’s zero and prefix rules (%s)', (surface) => {
    const state = createVimCommandState()
    state.pending = { count: '', motionCount: '2', operator: 'd' }

    expect(appendVimCount(state, '0', surface)).toBe(surface === 'editor')
    expect(state.pending.motionCount).toBe(surface === 'editor' ? '20' : '2')

    state.pending = { count: '2', motionCount: '', prefix: 'g' }
    appendVimCount(state, '3', surface)

    expect(state.pending).toEqual(
      surface === 'editor' ? { count: '23', motionCount: '', prefix: 'g' } : { count: '23', motionCount: '' },
    )
  })

  it.each(['0', '2', 'g', 'd', '<', 'r'])('treats an awaited command-shaped character as data (%s)', (key) => {
    const state = populatedState()

    beginVimCharacter(state, 'F', 'normal')
    const result = takeVimCharacter(state, key)

    expect(result).toEqual({ kind: 'find', count: 2, totalCount: 2, motion: `F${key}`, operator: 'd' })
    expect(takeVimCharacter(state, key)).toBeUndefined()
    expect(state.lastFind).toEqual({ kind: 'F', character: key })
    expect(state.lastChange).toBe(change)
    expect([state.visualAnchor, state.visualFocus]).toEqual([1, 3])
  })

  it('cancels a non-character without overwriting the remembered find', () => {
    const state = populatedState()
    beginVimCharacter(state, 't', 'visual')

    expect(takeVimCharacter(state, 'ArrowLeft')).toEqual({ kind: 'cancelled' })
    expect(state.pending).toBeUndefined()
    expect(state.lastFind).toBe(find)
  })

  it('begins replacement only in Normal and keeps the last find when consuming it', () => {
    const state = populatedState()
    const pending = state.pending

    expect(beginVimCharacter(state, 'r', 'visual')).toBe(false)
    expect(beginVimCharacter(state, 'r', 'operator')).toBe(false)
    expect(beginVimCharacter(state, 'Escape', 'normal')).toBe(false)
    expect(state.pending).toBe(pending)

    beginVimCharacter(state, 'r', 'normal')

    expect(takeVimCharacter(state, '0')).toEqual({ kind: 'replace', count: 2, character: '0' })
    expect(state.lastFind).toBe(find)
  })
})

describe('Visual range', () => {
  it('writes the node and both ends together', () => {
    const state = createVimCommandState()
    setVisualRange(state, 'a', 2, 0)

    setVisualRange(state, 'b', 1, 4)

    expect([state.visualNodeId, state.visualAnchor, state.visualFocus]).toEqual(['b', 1, 4])
  })

  // @requirement PRODUCT.md §20.2.20
  it.each([
    { name: 'forward', anchor: 1, focus: 3, text: 'abcdef', range: { start: 1, end: 4 } },
    { name: 'backward', anchor: 3, focus: 1, text: 'abcdef', range: { start: 1, end: 4 } },
    { name: 'one character', anchor: 2, focus: 2, text: 'abcdef', range: { start: 2, end: 3 } },
    { name: 'a joined emoji', anchor: 0, focus: 1, text: 'a👍🏽b', range: { start: 0, end: 5 } },
    { name: 'the attached image', anchor: 3, focus: 3, text: 'abc', range: { start: 3, end: 3 } },
    { name: 'text that shrank', anchor: 1, focus: 9, text: 'abc', range: { start: 1, end: 3 } },
  ])('covers the characters of a $name Visual range', ({ anchor, focus, text, range }) => {
    const state = createVimCommandState()
    setVisualRange(state, 'a', anchor, focus)

    expect(visualTextRange(state, text)).toEqual(range)
  })

  it('covers nothing without a Visual range', () => {
    expect(visualTextRange(createVimCommandState(), 'abc')).toBeUndefined()
  })
})

describe('clearPending', () => {
  it('clears only the pending command and is idempotent', () => {
    const state = populatedState()

    clearPending(state)
    clearPending(state)

    expect(state.pending).toBeUndefined()
    expect(state.lastChange).toBe(change)
    expect(state.lastFind).toBe(find)
    expect(state.visualAnchor).toBe(1)
    expect(state.visualFocus).toBe(3)
  })
})

describe('recordRepeatChange', () => {
  it('stores the latest descriptor by reference', () => {
    const state = createVimCommandState()
    const first: VimRepeatChange = { kind: 'paste', after: true, text: 'one' }
    const second: VimRepeatChange = { kind: 'case', mode: 'toggle', count: 2 }

    recordRepeatChange(state, first)

    expect(state.lastChange).toBe(first)

    recordRepeatChange(state, second)

    expect(state.lastChange).toBe(second)
  })
})

describe('clearVisualRange', () => {
  it('clears both endpoints together and leaves every other slot alone', () => {
    const state = populatedState()

    clearVisualRange(state)

    expect(state.visualAnchor).toBeUndefined()
    expect(state.visualFocus).toBeUndefined()
    expect(state.lastChange).toBe(change)
    expect(state.lastFind).toBe(find)
  })
})

describe('clearCommandAssembly', () => {
  it('clears the pending command and leaves the Visual range, repeat and insert state alone', () => {
    const state = populatedState()
    const range = [state.visualAnchor, state.visualFocus]

    clearCommandAssembly(state)

    expect(state.pending).toBeUndefined()
    // The range belongs to Visual mode and ends only with it, through the mode writer.
    expect([state.visualAnchor, state.visualFocus]).toEqual(range)
    expect(state.lastChange).toBe(change)
    expect(state.lastFind).toBe(find)
  })
})
