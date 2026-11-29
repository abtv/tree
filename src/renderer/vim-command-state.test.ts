import { describe, expect, it } from 'vitest'
import type { VimFindCommand, VimPendingCommand, VimRepeatChange } from './vim-keyboard-types'
import {
  advanceVimLeader,
  appendVimCount,
  beginVimCharacter,
  beginStructuralChildOpen,
  beginStructuralOpen,
  beginStructuralVisual,
  cancelVimLeader,
  clearCommandAssembly,
  clearPending,
  clearVisualRange,
  followVisualRange,
  createVimCommandState,
  hasLiveVimLeader,
  recordRepeatChange,
  rememberNodeVisual,
  rememberTextVisual,
  setVisualRange,
  structuralRepeatChange,
  swapNodeVisual,
  takeStructuralInsert,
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
  state.structuralInsert = { kind: 'open', originNodeId: 'a', position: 'after' }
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
    expect(state.structuralInsert).toBeUndefined()
  })
})

describe('pending command input', () => {
  it.each<VimPendingCommand>([
    { count: '2', motionCount: '', prefix: 'g' },
    { count: '', motionCount: '', surround: { stage: 'replacement', target: '(', count: 1 } },
  ])('keeps an unresolved prefix or surround available to its adapter (%j)', (pending) => {
    const state = populatedState()
    state.pending = pending

    const accepted = beginVimCharacter(state, 'f', 'normal')

    expect(accepted).toBe(false)
    expect(state.pending).toBe(pending)
    expect(takeVimCharacter(state, 'x')).toBeUndefined()
    expect(state.lastFind).toBe(find)
  })

  it.each(['0', 'g', 'ArrowLeft', 'F1', 'F12', '1️⃣'])(
    'leaves a non-count key available to the command adapter (%s)',
    (key) => {
      const state = createVimCommandState()

      expect(appendVimCount(state, key, 'editor')).toBe(false)
      expect(appendVimCount(state, key, 'agenda-row')).toBe(false)
      expect(state.pending).toBeUndefined()
    },
  )

  it.each(['editor', 'agenda-row'] as const)(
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

  it.each(['editor', 'agenda-row'] as const)('keeps each surface’s zero and prefix rules (%s)', (surface) => {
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

// @requirement PRODUCT.md §20.2.32
describe('Normal-mode Leader assembly', () => {
  it.each([
    [[' ', 's'], 'global-search'],
    [[' ', 'r'], 'go-to-root'],
    [[' ', ' '], 'consumed'],
    [[' ', 'm'], 'consumed'],
    [[' ', 'k'], 'consumed'],
    [[' ', 'q'], 'quit'],
    [[' ', 'p'], 'toggle-agenda'],
    [[' ', 'e'], 'toggle-fold'],
    [[' ', 'h', 'a'], 'show-about'],
    [[' ', 'h', 'h'], 'show-vim-help'],
    [[' ', 'f', 'e'], 'export-notes'],
    [[' ', 'f', 'i'], 'import-notes'],
    [[' ', 't', 'f'], 'toggle-always-on-top'],
    [[' ', 't', 'm'], 'toggle-mark'],
    [[' ', 't', 'k'], 'toggle-keyword'],
    [[' ', 't', 's'], 'toggle-star'],
    [[' ', 't', 't'], 'cycle-appearance'],
  ] as const)('assembles %j as exactly one %s command', (keys, result) => {
    const state = createVimCommandState()
    state.lastChange = change

    const results = keys.map((key) => advanceVimLeader(state, key, false))

    expect(results).toEqual([...keys.slice(1).map(() => 'consumed'), result])
    expect(state.pending).toBeUndefined()
    expect(state.lastChange).toBe(change)
  })

  it.each([
    ['Escape', 'leader'],
    ['x', 'leader-toggle'],
    ['p', 'leader-toggle'],
    ['q', 'leader-toggle'],
    ['q', 'leader-help'],
    ['m', 'leader-help'],
    ['s', 'leader-help'],
    ['t', 'leader-help'],
    ['m', 'leader-file'],
    ['s', 'leader-file'],
    ['t', 'leader-file'],
  ] as const)('cancels the unfinished sequence with %s and consumes the key (%s)', (key, prefix) => {
    const state = createVimCommandState()
    state.pending = { prefix, count: '', motionCount: '' }

    expect(advanceVimLeader(state, key, false)).toBe('consumed')
    expect(advanceVimLeader(state, 't', false)).toBeUndefined()
  })

  it.each(['f', 'r'] as const)('leaves a literal space available to %s', (awaiting) => {
    const state = createVimCommandState()
    state.pending = { awaiting, count: '', motionCount: '' }

    expect(advanceVimLeader(state, ' ', false)).toBeUndefined()
    expect(state.pending).toMatchObject({ awaiting })
  })

  it('starts a fresh Leader after an interruption during the toggle sequence', () => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)
    advanceVimLeader(state, 't', false, 100)

    cancelVimLeader(state)
    const start = advanceVimLeader(state, ' ', false, 200)
    const command = advanceVimLeader(state, 's', false, 300)

    expect(start).toBe('consumed')
    expect(command).toBe('global-search')
  })

  it('refreshes the deadline when starting help and expires it before the next command', () => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)
    advanceVimLeader(state, 'h', false, 1_500)

    expect(hasLiveVimLeader(state, 3_500)).toBe(true)
    expect(advanceVimLeader(state, 'a', false, 3_501)).toBeUndefined()
    expect(state.pending).toBeUndefined()
  })

  it('leaves a repeated export key pending until a separate press or cancellation', () => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)
    advanceVimLeader(state, 'f', false, 1)

    expect(advanceVimLeader(state, 'e', true, 2)).toBe('consumed')
    cancelVimLeader(state)

    expect(advanceVimLeader(state, 'i', false, 3)).toBeUndefined()
    expect(state.pending).toBeUndefined()
  })

  it('does not advance a mapping on a repeated keydown', () => {
    const state = createVimCommandState()

    expect(advanceVimLeader(state, ' ', true)).toBe('consumed')
    expect(state.pending).toBeUndefined()
    advanceVimLeader(state, ' ', false)
    expect(advanceVimLeader(state, ' ', true)).toBe('consumed')
    advanceVimLeader(state, 't', false)
    expect(advanceVimLeader(state, 't', true)).toBe('consumed')

    expect(advanceVimLeader(state, 't', false)).toBe('cycle-appearance')
  })

  it('clears an expired Leader before classifying the next key', () => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)

    const result = advanceVimLeader(state, 't', false, 2_001)

    expect(result).toBeUndefined()
    expect(state.pending).toBeUndefined()
  })

  it('starts a fresh Leader when Space arrives after the deadline', () => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)

    const restart = advanceVimLeader(state, ' ', false, 2_001)
    const result = advanceVimLeader(state, 's', false, 2_002)

    expect(restart).toBe('consumed')
    expect(result).toBe('global-search')
    expect(state.pending).toBeUndefined()
  })

  it.each([
    [1_999, true],
    [2_000, true],
    [2_001, false],
  ])('reports an unfinished Leader at %i ms as live: %s', (timeStamp, live) => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)

    const result = hasLiveVimLeader(state, timeStamp)

    expect(result).toBe(live)
    expect(state.pending === undefined).toBe(!live)
  })

  it('does not report or clear another pending command as a live Leader', () => {
    const state = createVimCommandState()
    state.pending = { prefix: 'g', count: '', motionCount: '' }

    const result = hasLiveVimLeader(state, 5_000)

    expect(result).toBe(false)
    expect(state.pending).toMatchObject({ prefix: 'g' })
  })

  it('accepts a continuation exactly two seconds later', () => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)

    const result = advanceVimLeader(state, 's', false, 2_000)

    expect(result).toBe('global-search')
  })

  it('does not extend the Leader deadline on a repeated keydown', () => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)
    const repeated = advanceVimLeader(state, ' ', true, 1_500)

    const result = advanceVimLeader(state, 't', false, 2_001)

    expect(repeated).toBe('consumed')
    expect(result).toBeUndefined()
    expect(state.pending).toBeUndefined()
  })

  it('restarts the interval after a valid continuation', () => {
    const state = createVimCommandState()
    advanceVimLeader(state, ' ', false, 0)
    advanceVimLeader(state, 't', false, 1_500)

    const result = advanceVimLeader(state, 's', false, 3_000)

    expect(result).toBe('toggle-star')
  })
})

describe('Visual memory for gv', () => {
  it('writes the live endpoints and the memory together and survives every clear', () => {
    const state = createVimCommandState()

    setVisualRange(state, 'a', 2, 0, true)

    expect([state.visualAnchor, state.visualFocus]).toEqual([2, 0])
    expect(state.lastVisual).toEqual({ kind: 'text', nodeId: 'a', anchor: 2, focus: 0, hadText: true })

    clearVisualRange(state)
    clearCommandAssembly(state)

    expect(state.visualAnchor).toBeUndefined()
    expect(state.lastVisual).toEqual({ kind: 'text', nodeId: 'a', anchor: 2, focus: 0, hadText: true })
  })

  it('follows a selection still being made without remembering it', () => {
    const state = createVimCommandState()
    setVisualRange(state, 'a', 2, 0, true)

    followVisualRange(state, 'b', 1, 4)

    expect([state.visualNodeId, state.visualAnchor, state.visualFocus]).toEqual(['b', 1, 4])
    expect(state.lastVisual).toEqual({ kind: 'text', nodeId: 'a', anchor: 2, focus: 0, hadText: true })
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
    setVisualRange(state, 'a', anchor, focus, true)

    expect(visualTextRange(state, text)).toEqual(range)
  })

  it('covers nothing without a Visual range', () => {
    expect(visualTextRange(createVimCommandState(), 'abc')).toBeUndefined()
  })

  it('keeps only the latest selection, whatever its kind', () => {
    const state = createVimCommandState()

    setVisualRange(state, 'a', 0, 1, true)
    rememberNodeVisual(state, 'b', 'c', ['b', 'c'])

    expect(state.lastVisual).toEqual({ kind: 'nodes', anchorId: 'b', focusId: 'c', ids: ['b', 'c'] })

    rememberTextVisual(state, 'a', 3, 5, true)

    expect(state.lastVisual).toEqual({ kind: 'text', nodeId: 'a', anchor: 3, focus: 5, hadText: true })
  })

  it('exchanges the ends of a remembered whole-node range and leaves any other memory alone', () => {
    const state = createVimCommandState()

    swapNodeVisual(state)

    expect(state.lastVisual).toBeUndefined()

    rememberNodeVisual(state, 'b', 'c', ['b', 'c'])
    swapNodeVisual(state)

    expect(state.lastVisual).toEqual({ kind: 'nodes', anchorId: 'c', focusId: 'b', ids: ['b', 'c'] })

    setVisualRange(state, 'a', 0, 2, true)
    swapNodeVisual(state)

    expect(state.lastVisual).toEqual({ kind: 'text', nodeId: 'a', anchor: 0, focus: 2, hadText: true })
  })

  it('remembers a text selection without making it the live Visual range', () => {
    const state = createVimCommandState()

    rememberTextVisual(state, 'a', 1, 2, true)

    expect(state.visualAnchor).toBeUndefined()
    expect(state.visualFocus).toBeUndefined()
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
    expect(state.structuralInsert).toEqual({ kind: 'open', originNodeId: 'a', position: 'after' })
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
    expect(state.structuralInsert).toEqual({ kind: 'open', originNodeId: 'a', position: 'after' })
  })
})

describe('structural insert session', () => {
  it('takes each begun kind exactly once and replaces a prior session', () => {
    const state = createVimCommandState()

    beginStructuralOpen(state, 'a', 'after')
    const open = takeStructuralInsert(state)

    expect(open).toEqual({ kind: 'open', originNodeId: 'a', position: 'after' })
    expect(takeStructuralInsert(state)).toBeUndefined()

    beginStructuralChildOpen(state, 'b')

    expect(takeStructuralInsert(state)).toEqual({ kind: 'child-open', originNodeId: 'b' })

    beginStructuralOpen(state, 'first', 'before')
    beginStructuralVisual(state, 'c', 'c', 4)

    expect(takeStructuralInsert(state)).toEqual({ kind: 'visual', originNodeId: 'c', command: 'c', span: 4 })
    expect(takeStructuralInsert(state)).toBeUndefined()
  })

  it('maps each session kind to its repeat-change descriptor', () => {
    expect(structuralRepeatChange({ kind: 'open', originNodeId: 'a', position: 'before' }, 'typed')).toEqual({
      kind: 'structural-open',
      position: 'before',
      text: 'typed',
    })
    expect(structuralRepeatChange({ kind: 'child-open', originNodeId: 'a' }, 'typed')).toEqual({
      kind: 'structural-child-open',
      text: 'typed',
    })
    expect(structuralRepeatChange({ kind: 'visual', originNodeId: 'a', command: 's', span: 3 }, 'typed')).toEqual({
      kind: 'structural-visual',
      command: 's',
      span: 3,
      text: 'typed',
    })
  })
})
