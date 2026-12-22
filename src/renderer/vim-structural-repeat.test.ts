import { describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { createVimEditSessionState } from './vim-edit-session'
import { createVimCommandState } from './vim-command-state'
import { canRepeatStructuralChange, cutDeletedNodes, repeatStructural } from './vim-structural-repeat'
import { createRealStoreHarness } from './test/real-store-harness'
import { createEditorStoreDouble } from './test/editor-store-double'

const node = (id: string, text = id, children: TreeNode[] = []): TreeNode => ({ id, text, children })

async function setup(roots: TreeNode[] = [node('a'), node('b'), node('c')]) {
  const real = await createRealStoreHarness({
    document: { roots },
    clock: { setTimeout: () => 0, clearTimeout: () => undefined },
  })
  return { ...real, session: createVimEditSessionState() }
}

// @requirement PRODUCT.md §27.6
describe('cutting from Archive', () => {
  // @requirement PRODUCT.md §20.2.19
  it('records the actual cut span for dot in notes and keeps it when the next cut is refused', () => {
    const store = createEditorStoreDouble()
    const outline = createEditorStoreDouble()
    const register = { current: createVimEditSessionState().register }
    const vim = { register, commandState: createVimCommandState() }
    vim.commandState.lastChange = { kind: 'structural-join', span: 2 }
    vi.mocked(store.deleteFromTrash).mockReturnValueOnce([node('a'), node('b')])

    expect(cutDeletedNodes(store, outline, vim, 4, false)).toBe(true)
    expect(vim.commandState.lastChange).toEqual({ kind: 'structural-delete', span: 2 })

    expect(cutDeletedNodes(store, outline, vim, 1, false)).toBe(false)
    expect(vim.commandState.lastChange).toEqual({ kind: 'structural-delete', span: 2 })
  })

  it('preserves both clipboards if the register is absent or the store refuses the cut', () => {
    const store = createEditorStoreDouble()
    const outline = createEditorStoreDouble()
    const previous = { kind: 'text', value: 'keep' } as const
    const register = { current: previous }
    const commandState = createVimCommandState()

    expect(cutDeletedNodes(store, outline, { commandState }, 1, false)).toBe(false)
    expect(store.deleteFromTrash).not.toHaveBeenCalled()
    expect(cutDeletedNodes(store, outline, { register, commandState }, 2, false)).toBe(false)

    expect(store.deleteFromTrash).toHaveBeenCalledWith(outline.getSnapshot(), 2)
    expect(register.current).toBe(previous)
    expect(store.copyVimContent).not.toHaveBeenCalled()
  })

  it('keeps the branch in the register and exports only the focused text or image', () => {
    const store = createEditorStoreDouble()
    const outline = createEditorStoreDouble()
    const register = { current: createVimEditSessionState().register }
    const attachment = { id: 'photo', mimeType: 'image/png' } as const
    const vim = { register, commandState: createVimCommandState() }
    const branch = { ...node('a', 'Title', [node('child')]), attachment }
    vi.mocked(store.deleteFromTrash)
      .mockReturnValueOnce([branch])
      .mockReturnValueOnce([branch])
      .mockReturnValueOnce([{ ...branch, text: '' }])

    expect(cutDeletedNodes(store, outline, vim, 1, false)).toBe(true)
    expect(register.current).toEqual({ kind: 'nodes', value: { nodes: [branch], sourceIds: ['a'] } })
    expect(store.copyVimContent).toHaveBeenCalledWith({ kind: 'text', text: 'Title' })

    expect(cutDeletedNodes(store, outline, vim, 1, true)).toBe(true)
    expect(store.copyVimContent).toHaveBeenLastCalledWith({ kind: 'image', attachmentId: 'photo' })

    expect(cutDeletedNodes(store, outline, vim, 1, true)).toBe(true)
    expect(store.copyVimContent).toHaveBeenLastCalledWith({ kind: 'image', attachmentId: 'photo' })
  })
})

describe('structural repeat replay', () => {
  it('counts one copy per dot for a Visual put recorded without an explicit count', () => {
    const source = { nodes: [node('a')], sourceIds: ['a'] }
    const change = { kind: 'structural-visual', command: 'P', span: 1, source } as const

    expect(canRepeatStructuralChange(change, 2)).toBe(true)
    expect(canRepeatStructuralChange(change, Number.MAX_SAFE_INTEGER)).toBe(false)
  })

  it('bounds the combined text of replayed node opens or replacements', () => {
    const text = 'x'.repeat(524_289)

    const changes = [
      { kind: 'structural-open', position: 'after', text },
      { kind: 'structural-child-open', text },
      { kind: 'structural-visual', command: 'c', span: 1, text },
      { kind: 'structural-visual', command: 's', span: 1, text },
    ] as const

    for (const change of changes) {
      expect(canRepeatStructuralChange(change, 1)).toBe(true)
      expect(canRepeatStructuralChange(change, 2)).toBe(false)
    }
    expect(canRepeatStructuralChange({ kind: 'structural-visual', command: 'c', span: 1 }, 2)).toBe(true)
  })

  it('bounds total node copies even when the outer repeat is within its limit', () => {
    const source = { nodes: [node('a')], sourceIds: ['a'] }
    const changes = [
      { kind: 'structural-forest-put', source, position: 'after' },
      { kind: 'structural-visual', source, command: 'P', span: 1 },
      { kind: 'structural-visual', source, command: 'p', span: 1 },
    ] as const

    for (const change of changes) {
      expect(canRepeatStructuralChange({ ...change, repeat: 100 }, 100)).toBe(true)
      expect(canRepeatStructuralChange({ ...change, repeat: 101 }, 100)).toBe(false)
    }
    expect(canRepeatStructuralChange({ kind: 'structural-visual', command: 'p', span: 1 }, 1)).toBe(false)
  })

  it.each(['loading', 'locked'] as const)('rejects a %s store', (status) => {
    const store = createEditorStoreDouble({
      snapshot:
        status === 'loading'
          ? { status: 'loading' }
          : {
              status: 'ready',
              document: { roots: [node('a')] },
              location: { currentParentId: null, selectedNodeId: 'a' },
              persistenceLocked: true,
            },
    })

    expect(
      repeatStructural({ store, session: createVimEditSessionState() }, { kind: 'structural-delete', span: 1 }, 0),
    ).toBe(false)
  })

  it.each(['structural-delete', 'structural-join'] as const)('rejects %s with a missing selected node', (kind) => {
    const store = createEditorStoreDouble({
      snapshot: {
        status: 'ready',
        document: { roots: [node('a')] },
        location: { currentParentId: null, selectedNodeId: 'missing' },
      },
    })
    const change = { kind, span: 1 }

    expect(repeatStructural({ store, session: createVimEditSessionState() }, change, 0)).toBe(false)
  })

  it('rejects deletion when the store refuses the mutation and preserves the register', () => {
    const store = createEditorStoreDouble({
      snapshot: {
        status: 'ready',
        document: { roots: [node('a')] },
        location: { currentParentId: null, selectedNodeId: 'a' },
      },
      deleteSiblingRange: () => undefined,
    })
    const session = createVimEditSessionState()
    const register = session.register

    expect(repeatStructural({ store, session }, { kind: 'structural-delete', span: 1 }, 0)).toBe(false)
    expect(session.register).toBe(register)
  })

  it('rejects Visual replay on the current parent', async () => {
    const real = await createRealStoreHarness({
      document: { roots: [node('parent', 'parent', [node('child')])] },
      location: { currentParentId: 'parent', selectedNodeId: 'parent' },
      clock: { setTimeout: () => 0, clearTimeout: () => undefined },
    })

    expect(
      repeatStructural(
        { store: real.store, session: createVimEditSessionState() },
        { kind: 'structural-join', span: 1 },
        0,
      ),
    ).toBe(false)
  })

  it('rejects opening a child beyond the depth limit', async () => {
    const root = Array.from({ length: 20 }, (_, index) => node(`depth-${index}`)).reduceRight<TreeNode | undefined>(
      (child, parent) => ({ ...parent, children: child === undefined ? [] : [child] }),
      undefined,
    )!
    const real = await createRealStoreHarness({
      document: { roots: [root] },
      location: { currentParentId: 'depth-18', selectedNodeId: 'depth-19' },
      clock: { setTimeout: () => 0, clearTimeout: () => undefined },
    })
    const before = real.snapshot().document

    expect(
      repeatStructural(
        { store: real.store, session: createVimEditSessionState() },
        { kind: 'structural-child-open', text: 'too deep' },
        0,
      ),
    ).toBe(false)
    expect(real.snapshot().document).toBe(before)
  })

  it('shifts the current sibling under its preceding sibling', async () => {
    const deps = await setup()

    deps.store.selectNode('b', 0)

    expect(repeatStructural(deps, { kind: 'structural-shift', direction: 'in', span: 1, count: 1 }, 2)).toBe(true)
    expect(deps.snapshot().document.roots[0]?.children.map((child) => child.id)).toEqual(['b'])
  })

  it('rejects a deletion whose span exceeds the remaining siblings', async () => {
    const deps = await setup()
    const before = deps.snapshot()
    const register = deps.session.register

    expect(repeatStructural(deps, { kind: 'structural-delete', span: 4 }, 0)).toBe(false)
    deps.store.selectNode('b', 0)
    expect(repeatStructural(deps, { kind: 'structural-delete', span: 3 }, 0)).toBe(false)
    expect(deps.snapshot().document).toBe(before.document)
    expect(deps.session.register).toBe(register)
  })

  it.each([1, 2])('records the deleted sibling span of %s in the register', async (span) => {
    const deps = await setup()

    expect(repeatStructural(deps, { kind: 'structural-delete', span }, 0)).toBe(true)
    expect(deps.snapshot().document.roots.map((root) => root.id)).toEqual(span === 1 ? ['b', 'c'] : ['c'])
    expect(deps.session.register).toEqual({
      kind: 'nodes',
      value:
        span === 1
          ? { nodes: [node('a')], sourceIds: ['a'] }
          : { nodes: [node('a'), node('b')], sourceIds: ['a', 'b'] },
    })
  })

  // @requirement PRODUCT.md §20.2.22
  it('copies a repeated single deletion as the dd it repeats and leaves a wider one off the clipboard', async () => {
    const image = { id: 'png', mimeType: 'image/png' } as const
    const deps = await setup([
      { ...node('a', 'alpha'), attachment: image },
      { ...node('b', ''), attachment: image },
      { ...node('c'), attachment: image },
      node('d'),
      node('e'),
    ])
    const copy = vi.spyOn(deps.store, 'copyVimContent')

    // The first repetition starts from the caret it is given: here, the image of a node with text.
    expect(repeatStructural(deps, { kind: 'structural-delete', span: 1 }, 0, true)).toBe(true)
    // A later repetition starts at offset 0 of the selected row, which is the image of a textless row.
    expect(repeatStructural(deps, { kind: 'structural-delete', span: 1 }, 0)).toBe(true)
    expect(repeatStructural(deps, { kind: 'structural-delete', span: 1 }, 0)).toBe(true)
    expect(repeatStructural(deps, { kind: 'structural-delete', span: 2 }, 0, false)).toBe(true)

    expect(copy.mock.calls).toEqual([
      [{ kind: 'image', attachmentId: 'png' }],
      [{ kind: 'image', attachmentId: 'png' }],
      [{ kind: 'text', text: 'c' }],
      [undefined],
    ])
  })

  it.each(['before', 'after'] as const)('opens a sibling %s with captured text', async (position) => {
    const deps = await setup()

    expect(repeatStructural(deps, { kind: 'structural-open', position, text: 'captured' }, 0)).toBe(true)
    expect(deps.snapshot().document.roots.map((root) => root.text)).toEqual(
      position === 'before' ? ['captured', 'a', 'b', 'c'] : ['a', 'captured', 'b', 'c'],
    )
  })

  it('opens a child with captured text', async () => {
    const deps = await setup()

    expect(repeatStructural(deps, { kind: 'structural-child-open', text: 'child' }, 0)).toBe(true)
    expect(deps.snapshot().document.roots[0]?.children.map((child) => child.text)).toEqual(['child'])
  })

  it('replays a put with captured subtrees and fresh identities', async () => {
    const deps = await setup()
    const source = node('source', 'incoming', [node('nested')])
    const change = {
      kind: 'structural-forest-put',
      position: 'after',
      source: { nodes: [source], sourceIds: ['source', 'nested'] },
    } as const

    expect(repeatStructural(deps, change, 0)).toBe(true)

    const roots = deps.snapshot().document.roots

    expect(roots.map((root) => root.text)).toEqual(['a', 'incoming', 'b', 'c'])
    expect(roots[1]?.id).not.toBe('source')
    expect(roots[1]?.children[0]?.id).not.toBe('nested')
    expect(deps.snapshot().location.selectedNodeId).toBe(roots[1]?.id)
  })

  it('replays a counted put past the captured destination', async () => {
    const deps = await setup()
    const change = {
      kind: 'structural-forest-put',
      position: 'before',
      source: { nodes: [node('source', 'incoming')], sourceIds: ['source'] },
      repeat: 2,
      past: true,
    } as const

    expect(repeatStructural(deps, change, 0)).toBe(true)
    expect(deps.snapshot().document.roots.map((root) => root.text)).toEqual(['incoming', 'incoming', 'a', 'b', 'c'])
  })

  it('rejects a Visual span without an ending sibling', async () => {
    const deps = await setup()

    expect(repeatStructural(deps, { kind: 'structural-join', span: 4 }, 0)).toBe(false)
  })

  it('joins the exact sibling span', async () => {
    const deps = await setup()

    expect(repeatStructural(deps, { kind: 'structural-join', span: 2 }, 0)).toBe(true)
    expect(deps.snapshot().document.roots.map((root) => root.text)).toEqual(['ab', 'c'])
  })

  it('keeps the register when a shift is unavailable', async () => {
    const deps = await setup()
    const register = deps.session.register

    expect(repeatStructural(deps, { kind: 'structural-shift', direction: 'out', span: 1, count: 1 }, 2)).toBe(false)
    expect(deps.session.register).toBe(register)
  })

  it('updates the register after a successful Visual deletion', async () => {
    const deps = await setup()

    expect(repeatStructural(deps, { kind: 'structural-visual', command: 'd', span: 2 }, 0)).toBe(true)
    expect(deps.snapshot().document.roots.map((root) => root.id)).toEqual(['c'])
    expect(deps.session.register.kind).toBe('nodes')
  })

  it('preserves the register when a Visual put lacks a source', async () => {
    const deps = await setup()
    const register = deps.session.register

    expect(repeatStructural(deps, { kind: 'structural-visual', command: 'p', span: 1 }, 0)).toBe(false)
    expect(deps.session.register).toBe(register)
  })

  it('preserves the register after a successful Visual case change', async () => {
    const deps = await setup()
    const register = deps.session.register

    expect(repeatStructural(deps, { kind: 'structural-visual', command: 'U', span: 2 }, 0)).toBe(true)
    expect(deps.snapshot().document.roots.map((root) => root.text)).toEqual(['A', 'B', 'c'])
    expect(deps.session.register).toBe(register)
  })
})
