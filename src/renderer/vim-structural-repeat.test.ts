import { describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { createVimEditSessionState } from './vim-edit-session'
import { createVimCommandState } from './vim-command-state'
import { cutDeletedNodes, repeatStructural } from './vim-structural-repeat'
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
    vim.commandState.lastChange = { kind: 'structural-shift', direction: 'in', span: 2 }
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

    const session = createVimEditSessionState()

    repeatStructural({ store, session }, { kind: 'structural-delete', span: 1 }, 0, false)

    expect(store.deleteSiblingRange).not.toHaveBeenCalled()
    expect(session.register).toEqual({ kind: 'empty' })
  })

  it.each([
    { kind: 'structural-delete', span: 1 },
    { kind: 'structural-shift', direction: 'in', span: 1 },
  ] as const)('rejects $kind with a missing selected node', (change) => {
    const store = createEditorStoreDouble({
      snapshot: {
        status: 'ready',
        document: { roots: [node('a')] },
        location: { currentParentId: null, selectedNodeId: 'missing' },
      },
    })

    repeatStructural({ store, session: createVimEditSessionState() }, change, 0, false)

    expect(store.deleteSiblingRange).not.toHaveBeenCalled()
    expect(store.shiftNodeVisual).not.toHaveBeenCalled()
  })

  it('rejects deletion when the store refuses the mutation and preserves the register', () => {
    const store = createEditorStoreDouble({
      snapshot: {
        status: 'ready',
        document: { roots: [node('a')] },
        location: { currentParentId: null, selectedNodeId: 'a' },
      },
      deleteSiblingRange: vi.fn(() => undefined),
    })
    const session = createVimEditSessionState()
    const register = session.register

    repeatStructural({ store, session }, { kind: 'structural-delete', span: 1 }, 0, false)

    expect(store.deleteSiblingRange).toHaveBeenCalledOnce()
    expect(store.copyVimContent).not.toHaveBeenCalled()
    expect(session.register).toBe(register)
  })

  it('rejects Visual replay on the current parent', async () => {
    const real = await createRealStoreHarness({
      document: { roots: [node('parent', 'parent', [node('child')])] },
      location: { currentParentId: 'parent', selectedNodeId: 'parent' },
      clock: { setTimeout: () => 0, clearTimeout: () => undefined },
    })

    const shift = vi.spyOn(real.store, 'shiftNodeVisual')

    repeatStructural(
      { store: real.store, session: createVimEditSessionState() },
      { kind: 'structural-shift', direction: 'in', span: 1 },
      0,
      false,
    )

    expect(shift).not.toHaveBeenCalled()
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

    repeatStructural(
      { store: real.store, session: createVimEditSessionState() },
      { kind: 'structural-child-open', text: 'too deep' },
      0,
      false,
    )

    expect(real.snapshot().document).toBe(before)
  })

  it('shifts the current sibling under its preceding sibling', async () => {
    const deps = await setup()

    deps.store.selectNode('b', 0)

    repeatStructural(deps, { kind: 'structural-shift', direction: 'in', span: 1 }, 2, false)

    expect(deps.snapshot().document.roots[0]?.children.map((child) => child.id)).toEqual(['b'])
  })

  it('rejects a deletion whose span exceeds the remaining siblings', async () => {
    const deps = await setup()
    const before = deps.snapshot()
    const register = deps.session.register

    repeatStructural(deps, { kind: 'structural-delete', span: 4 }, 0, false)
    deps.store.selectNode('b', 0)
    repeatStructural(deps, { kind: 'structural-delete', span: 3 }, 0, false)

    expect(deps.snapshot().document).toBe(before.document)
    expect(deps.session.register).toBe(register)
  })

  it.each([1, 2])('records the deleted sibling span of %s in the register', async (span) => {
    const deps = await setup()

    repeatStructural(deps, { kind: 'structural-delete', span }, 0, false)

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

    // The caret is on the image of a node with text, then on a textless image row, then on text.
    repeatStructural(deps, { kind: 'structural-delete', span: 1 }, 0, true)
    repeatStructural(deps, { kind: 'structural-delete', span: 1 }, 0, true)
    repeatStructural(deps, { kind: 'structural-delete', span: 1 }, 0, false)
    repeatStructural(deps, { kind: 'structural-delete', span: 2 }, 0, false)

    expect(copy.mock.calls).toEqual([
      [{ kind: 'image', attachmentId: 'png' }],
      [{ kind: 'image', attachmentId: 'png' }],
      [{ kind: 'text', text: 'c' }],
      [undefined],
    ])
  })

  it.each(['before', 'after'] as const)('opens a sibling %s with captured text', async (position) => {
    const deps = await setup()

    repeatStructural(deps, { kind: 'structural-open', position, text: 'captured' }, 0, false)

    expect(deps.snapshot().document.roots.map((root) => root.text)).toEqual(
      position === 'before' ? ['captured', 'a', 'b', 'c'] : ['a', 'captured', 'b', 'c'],
    )
  })

  it('opens a child with captured text', async () => {
    const deps = await setup()

    repeatStructural(deps, { kind: 'structural-child-open', text: 'child' }, 0, false)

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

    repeatStructural(deps, change, 0, false)

    const roots = deps.snapshot().document.roots

    expect(roots.map((root) => root.text)).toEqual(['a', 'incoming', 'b', 'c'])
    expect(roots[1]?.id).not.toBe('source')
    expect(roots[1]?.children[0]?.id).not.toBe('nested')
    expect(deps.snapshot().location.selectedNodeId).toBe(roots[1]?.id)
  })

  it('rejects a Visual span without an ending sibling', async () => {
    const deps = await setup()

    const before = deps.snapshot().document

    repeatStructural(deps, { kind: 'structural-visual', command: 'd', span: 4 }, 0, false)

    expect(deps.snapshot().document).toBe(before)
  })

  it('keeps the register when a shift is unavailable', async () => {
    const deps = await setup()
    const register = deps.session.register
    const before = deps.snapshot().document

    repeatStructural(deps, { kind: 'structural-shift', direction: 'out', span: 1 }, 2, false)

    expect(deps.snapshot().document).toBe(before)
    expect(deps.session.register).toBe(register)
  })

  it('updates the register after a successful Visual deletion', async () => {
    const deps = await setup()

    repeatStructural(deps, { kind: 'structural-visual', command: 'd', span: 2 }, 0, false)

    expect(deps.snapshot().document.roots.map((root) => root.id)).toEqual(['c'])
    expect(deps.session.register.kind).toBe('nodes')
  })

  it('preserves the register when a Visual put lacks a source', async () => {
    const deps = await setup()
    const register = deps.session.register
    const before = deps.snapshot().document

    repeatStructural(deps, { kind: 'structural-visual', command: 'p', span: 1 }, 0, false)

    expect(deps.snapshot().document).toBe(before)
    expect(deps.session.register).toBe(register)
  })

  it('preserves the register after a successful Visual case change', async () => {
    const deps = await setup()
    const register = deps.session.register

    repeatStructural(deps, { kind: 'structural-visual', command: 'U', span: 2 }, 0, false)

    expect(deps.snapshot().document.roots.map((root) => root.text)).toEqual(['A', 'B', 'c'])
    expect(deps.session.register).toBe(register)
  })
})
