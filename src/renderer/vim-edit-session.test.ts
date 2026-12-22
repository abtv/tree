import {
  beginInsertSession,
  createVimEditSessionState,
  diffTypedText,
  insertRepeatChange,
  structuralRepeatChange,
  forestRegister,
  registerSource,
  takeInsertSession,
  visualCommandRegister,
} from './vim-edit-session'
import { describe, expect, it } from 'vitest'
import type { NodeForest } from '../application/editor-store'
import type { TreeNode } from '../domain/document'
import type { VimRegister } from './vim-keyboard-types'

describe('diffTypedText', () => {
  it('reports no change when the final text matches the baseline', () => {
    expect(diffTypedText('abc', 'abc', 1)).toEqual({ insertedText: '', insertOffset: 2, deleteCount: 0 })
  })

  it('finds an insertion in the middle of the baseline', () => {
    expect(diffTypedText('ac', 'abc', 1)).toEqual({ insertedText: 'b', insertOffset: 0, deleteCount: 0 })
  })

  it('finds a deletion with no insertion', () => {
    expect(diffTypedText('abc', 'ac', 1)).toEqual({ insertedText: '', insertOffset: 0, deleteCount: 1 })
  })

  it('treats a full replacement as one insertion spanning the whole baseline', () => {
    expect(diffTypedText('abc', 'xyz', 0)).toEqual({ insertedText: 'xyz', insertOffset: 0, deleteCount: 3 })
  })

  it('never lets the matched suffix overlap the matched prefix', () => {
    expect(diffTypedText('aa', 'aaa', 1)).toEqual({ insertedText: 'a', insertOffset: 1, deleteCount: 0 })
    expect(diffTypedText('aaa', 'aa', 1)).toEqual({ insertedText: '', insertOffset: 1, deleteCount: 1 })
    expect(diffTypedText('abab', 'ababab', 2)).toEqual({ insertedText: 'ab', insertOffset: 2, deleteCount: 0 })
  })

  it('handles an empty baseline as a pure insertion', () => {
    expect(diffTypedText('', 'new', 0)).toEqual({ insertedText: 'new', insertOffset: 0, deleteCount: 0 })
  })

  it('handles typing that ends empty as a pure deletion', () => {
    expect(diffTypedText('abc', '', 0)).toEqual({ insertedText: '', insertOffset: 0, deleteCount: 3 })
  })
})

describe('VimEditSessionState', () => {
  it('starts with an empty register and no pending session', () => {
    const state = createVimEditSessionState()

    expect(state.register).toEqual({ kind: 'empty' })
    expect(state.insert).toBeUndefined()
  })

  it('takes a pending Insert session exactly once and leaves the register untouched', () => {
    const state = createVimEditSessionState()
    const register: VimRegister = { kind: 'text', value: 'kept' }
    state.register = register
    const session = {
      nodeId: 'a',
      baseline: 'abc',
      position: 1,
      change: { kind: 'insert', entry: 'i' } as const,
    }

    beginInsertSession(state, session)

    expect(takeInsertSession(state)).toBe(session)
    expect(takeInsertSession(state)).toBeUndefined()
    expect(state.register).toBe(register)
  })

  it('replaces a prior session rather than accumulating one', () => {
    const state = createVimEditSessionState()

    beginInsertSession(state, { nodeId: 'a', baseline: 'a', position: 0, change: { kind: 'insert', entry: 'i' } })
    beginInsertSession(state, { nodeId: 'b', baseline: 'b', position: 0, change: { kind: 'insert', entry: 'a' } })

    expect(takeInsertSession(state)?.nodeId).toBe('b')
    expect(takeInsertSession(state)).toBeUndefined()
  })
})

describe('insertRepeatChange', () => {
  const session = { nodeId: 'a', baseline: 'abc', position: 1, change: { kind: 'insert', entry: 'i' } as const }

  it('captures a changed Insert session as a node-agnostic diff', () => {
    expect(insertRepeatChange(session, 'aXbc')).toEqual({
      kind: 'insert',
      entry: 'i',
      insertedText: 'X',
      insertOffset: 0,
      deleteCount: 0,
    })
  })

  it('skips an unchanged plain Insert session', () => {
    expect(insertRepeatChange(session, 'abc')).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.19
  it('keeps a large substitute count because it counts removed characters, not copies of typed text', () => {
    const change = { kind: 'substitute', count: 600_000 } as const

    const saved = insertRepeatChange({ nodeId: 'a', baseline: '', position: 0, change }, 'ok')

    expect(saved).toEqual({ ...change, insertedText: 'ok', insertOffset: 0, deleteCount: 0 })
  })

  it('still captures a zero-length diff for an unchanged change or substitute session', () => {
    expect(
      insertRepeatChange(
        { nodeId: 'a', baseline: 'abc', position: 1, change: { kind: 'change', motion: 'w', count: 1 } },
        'abc',
      ),
    ).toEqual({
      kind: 'change',
      motion: 'w',
      count: 1,
      insertedText: '',
      insertOffset: 2,
      deleteCount: 0,
    })
    expect(
      insertRepeatChange(
        { nodeId: 'a', baseline: 'abc', position: 1, change: { kind: 'substitute', count: 1 } },
        'abc',
      ),
    ).toEqual({
      kind: 'substitute',
      count: 1,
      insertedText: '',
      insertOffset: 2,
      deleteCount: 0,
    })
  })

  it('does not capture a session whose kind is not a text change', () => {
    expect(
      insertRepeatChange(
        { nodeId: 'a', baseline: 'abc', position: 1, change: { kind: 'delete', motion: 'w', count: 1 } },
        'a',
      ),
    ).toBeUndefined()
  })
})

describe('register transitions', () => {
  const node: TreeNode = { id: 'a', text: 'A', children: [] }
  const forest: NodeForest = { nodes: [node], sourceIds: ['a'] }

  it('passes a nodes register through as the put source', () => {
    expect(registerSource({ kind: 'nodes', value: forest })).toBe(forest)
  })

  it('has no source for empty or text registers', () => {
    expect(registerSource({ kind: 'empty' })).toBeUndefined()
    expect(registerSource({ kind: 'text', value: 'x' })).toBeUndefined()
  })

  it('writes a nodes register for whole-node Visual y/d/x/c/s/p results only', () => {
    // `p` exchanges: the removed selection becomes the register.
    for (const command of ['y', 'd', 'x', 'c', 's', 'p'] as const) {
      expect(visualCommandRegister(command, forest)).toEqual({ kind: 'nodes', value: forest })
    }
    // `P` keeps the incoming register; case changes never touch it.
    for (const command of ['u', 'U', 'P'] as const) {
      expect(visualCommandRegister(command, forest)).toBeUndefined()
    }
  })

  it('snapshots yanked or deleted sibling subtrees as one forest and keeps their IDs', () => {
    const second: TreeNode = { id: 'b', text: 'B', children: [{ id: 'b1', text: 'B1', children: [] }] }

    const register = forestRegister([node, second])
    if (register.kind !== 'nodes') throw new Error('expected a nodes register')

    expect(register.value.sourceIds).toEqual(['a', 'b'])
    expect(register.value.nodes).toEqual([node, second])
    expect(register.value.nodes[0]).not.toBe(node)
    expect(register.value.nodes[1]).not.toBe(second)
    expect(forestRegister([node])).toEqual({ kind: 'nodes', value: forest })
  })
})

describe('structural insert session', () => {
  it('takes each begun kind exactly once and replaces a prior session', () => {
    const state = createVimEditSessionState()
    const open = { kind: 'open', originNodeId: 'a', position: 'after' } as const
    const child = { kind: 'child-open', originNodeId: 'b' } as const
    const visual = { kind: 'visual', originNodeId: 'c', command: 'c', span: 4 } as const

    beginInsertSession(state, { nodeId: 'new', structural: open })

    expect(takeInsertSession(state)).toEqual({ nodeId: 'new', structural: open })
    expect(takeInsertSession(state)).toBeUndefined()

    beginInsertSession(state, { nodeId: 'child', structural: child })

    expect(takeInsertSession(state)).toEqual({ nodeId: 'child', structural: child })

    beginInsertSession(state, { nodeId: 'first', structural: open })
    beginInsertSession(state, { nodeId: 'last', structural: visual })

    expect(takeInsertSession(state)).toEqual({ nodeId: 'last', structural: visual })
    expect(takeInsertSession(state)).toBeUndefined()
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
