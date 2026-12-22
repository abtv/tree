import { describe, expect, it, vi } from 'vitest'
import { createOutlineStore } from '../application/read-only-outline'
import type { TreeNode } from '../domain/document'
import { deletedNodeCommands } from './deleted-node-commands'
import { createRealStoreHarness } from './test/real-store-harness'
import { createVimCommandState } from './vim-command-state'
import { createVimEditSessionState } from './vim-edit-session'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })
const image = { id: 'photo', mimeType: 'image/png' } as const

async function setup(trash: TreeNode[] = ['a', 'b', 'c', 'd'].map((id) => node(id))) {
  const real = await createRealStoreHarness({
    document: { roots: [node('live')], trash },
    clock: { setTimeout: () => 0, clearTimeout: () => undefined },
  })
  const outline = createOutlineStore()
  /** React projects the archive after each change of the notes store. */
  const project = () => outline.showDeletedNodes(real.snapshot().document.trash, true)
  real.store.openArchive(0)
  project()
  const vim = { register: { current: createVimEditSessionState().register }, commandState: createVimCommandState() }
  return {
    ...real,
    outline,
    project,
    vim,
    commands: deletedNodeCommands(real.store, outline, vim),
    archived: () => (real.snapshot().document.trash ?? []).map((root) => root.id),
    copied: vi.spyOn(real.store, 'copyVimContent'),
  }
}

// @requirement PRODUCT.md §27.6
describe('Archive sibling ranges', () => {
  it('yanks a reversed range in sibling order and keeps the archive', async () => {
    const f = await setup([node('a'), node('b', [node('child')]), node('c')])

    expect(f.commands.range('y', 'c', 'b')).toBe(true)

    expect(f.vim.register.current).toMatchObject({ kind: 'nodes', value: { sourceIds: ['b', 'c'] } })
    expect(f.archived()).toEqual(['a', 'b', 'c'])
    expect(f.vim.commandState.lastChange).toBeUndefined()
    await vi.waitFor(() => expect(f.clipboard.content).toEqual({ kind: 'text', text: 'b\n    child\nc' }))
  })

  it.each([
    ['b', 'c'],
    ['c', 'b'],
  ])('cuts from %s to %s as one repeatable change', async (anchor, focus) => {
    const f = await setup()

    expect(f.commands.range('d', anchor, focus)).toBe(true)

    expect(f.archived()).toEqual(['a', 'd'])
    expect(f.vim.register.current).toMatchObject({ kind: 'nodes', value: { sourceIds: ['b', 'c'] } })
    expect(f.vim.commandState.lastChange).toEqual({ kind: 'structural-visual', command: 'd', span: 2 })
  })

  it('refuses the heading, a missing end and rows of different parents', async () => {
    const f = await setup([node('a', [node('child')]), node('b')])
    f.outline.enter()
    const register = f.vim.register.current

    for (const command of ['y', 'd'] as const)
      for (const [anchor, focus] of [
        ['a', 'b'],
        ['child', 'b'],
        ['child', 'missing'],
        ['missing', 'child'],
      ] as const)
        expect(f.commands.range(command, anchor, focus)).toBe(false)

    expect(f.archived()).toEqual(['a', 'b'])
    expect(f.vim.register.current).toBe(register)
    expect(f.vim.commandState.lastChange).toBeUndefined()
  })

  it('refuses a range without a register, before the outline loads and for an outdated archive', async () => {
    const f = await setup()
    const { register, commandState } = f.vim
    const before = register.current

    expect(deletedNodeCommands(f.store, f.outline, { commandState }).range('d', 'a', 'a')).toBe(false)
    expect(deletedNodeCommands(f.store, createOutlineStore(), f.vim).range('d', 'a', 'a')).toBe(false)
    expect(register.current).toBe(before)

    expect(f.commands.range('d', 'a', 'a')).toBe(true)
    const cut = register.current
    // The outline still shows the archive from before the cut.
    expect(f.commands.range('d', 'b', 'b')).toBe(false)

    expect(f.archived()).toEqual(['b', 'c', 'd'])
    expect(register.current).toBe(cut)
  })

  it('reports failed clipboard exports and keeps the register', async () => {
    const f = await setup()
    const failure = new Error('clipboard failure')
    const report = vi.spyOn(f.store, 'reportError')
    vi.spyOn(f.store, 'copyVimForest').mockRejectedValue(failure)
    f.copied.mockRejectedValue(failure)

    f.commands.range('y', 'a', 'b')
    await vi.waitFor(() => expect(report.mock.calls).toEqual([[failure]]))
    f.commands.copyText('text')
    await vi.waitFor(() => expect(report.mock.calls).toEqual([[failure], [failure]]))

    expect(f.copied).toHaveBeenCalledWith({ kind: 'text', text: 'text' })
    expect(f.vim.register.current).toMatchObject({ value: { sourceIds: ['a', 'b'] } })
  })
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.19
describe('repeating a change in Archive', () => {
  it('does nothing before the first change and names changes that Archive cannot repeat', async () => {
    const f = await setup()

    expect(f.commands.repeat(1, false)).toBeUndefined()

    f.vim.commandState.lastChange = { kind: 'structural-join', span: 2 }
    expect(f.commands.repeat(1, false)).toBe('read-only')
    f.vim.commandState.lastChange = { kind: 'structural-visual', command: 'U', span: 1 }
    expect(f.commands.repeat(1, false)).toBe('read-only')
    f.vim.commandState.lastChange = { kind: 'structural-shift', direction: 'in', span: 1, count: 1 }
    expect(f.commands.repeat(1, false)).toBe('read-only')

    expect(f.archived()).toEqual(['a', 'b', 'c', 'd'])
  })

  it.each([
    { kind: 'structural-delete', span: 1 },
    { kind: 'structural-visual', command: 'd', span: 1 },
    { kind: 'structural-visual', command: 'x', span: 1 },
  ] as const)('repeats $kind $command exactly as often as its count', async (change) => {
    const f = await setup()
    f.vim.commandState.lastChange = change

    expect(f.commands.repeat(2, false)).toBeUndefined()

    expect(f.archived()).toEqual(['c', 'd'])
    expect(f.vim.register.current).toMatchObject({ value: { sourceIds: ['b'] } })
    // Only `dd` exports what it cuts; a range cut keeps the clipboard and stays a range cut.
    const single = change.kind === 'structural-delete'
    expect(f.copied).toHaveBeenCalledTimes(single ? 2 : 0)
    expect(f.vim.commandState.lastChange).toEqual(single ? change : { ...change, command: 'd' })
  })

  it('continues a counted repeat from the row after each cut', async () => {
    const f = await setup()
    f.outline.selectNode('b', 0)
    f.vim.commandState.lastChange = { kind: 'structural-delete', span: 1 }

    f.commands.repeat(2, false)

    expect(f.archived()).toEqual(['a', 'd'])
  })

  it.each([
    { kind: 'structural-delete', span: 3 },
    { kind: 'structural-visual', command: 'd', span: 3 },
  ] as const)('stops $kind before a range shorter than the change', async (change) => {
    const f = await setup()
    f.vim.commandState.lastChange = change

    f.commands.repeat(2, false)

    expect(f.archived()).toEqual(['d'])
    expect(f.vim.register.current).toMatchObject({ value: { sourceIds: ['a', 'b', 'c'] } })
  })

  it('stops when the archive becomes empty', async () => {
    const f = await setup([node('a'), node('b')])
    f.vim.commandState.lastChange = { kind: 'structural-delete', span: 1 }

    f.commands.repeat(3, false)

    expect(f.archived()).toEqual([])
    expect(f.vim.register.current).toMatchObject({ value: { sourceIds: ['b'] } })
  })

  it('keeps the heading, an excessive count and a view that has not loaded', async () => {
    const f = await setup([node('a', [node('child')]), node('b')])
    f.vim.commandState.lastChange = { kind: 'structural-delete', span: 1 }

    f.commands.repeat(Number.MAX_SAFE_INTEGER, false)
    deletedNodeCommands(f.store, createOutlineStore(), f.vim).repeat(1, false)
    f.outline.enter()
    f.outline.selectNode('a', 0)
    for (const change of [
      { kind: 'structural-delete', span: 1 },
      { kind: 'structural-visual', command: 'd', span: 1 },
    ] as const) {
      f.vim.commandState.lastChange = change
      f.commands.repeat(1, false)
    }

    expect(f.archived()).toEqual(['a', 'b'])
    expect(f.vim.register.current).toEqual({ kind: 'empty' })
  })

  // @requirement PRODUCT.md §20.2.22
  it('exports the image under the caret first, then the image of each row without text', async () => {
    const f = await setup([
      { ...node('a'), attachment: image },
      { ...node('b'), attachment: image },
      { ...node('c'), text: '', attachment: image },
      { ...node('d'), text: '' },
      { ...node('e'), attachment: image },
    ])
    f.vim.commandState.lastChange = { kind: 'structural-delete', span: 1 }

    f.commands.repeat(4, true)
    f.project()
    f.commands.repeat(1, false)

    expect(f.copied.mock.calls.map(([content]) => content)).toEqual([
      { kind: 'image', attachmentId: 'photo' },
      { kind: 'text', text: 'b' },
      { kind: 'image', attachmentId: 'photo' },
      undefined,
      { kind: 'text', text: 'e' },
    ])
  })
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.22
it('yanks the row under the caret through the notes clipboard, and only with a register', async () => {
  const f = await setup([{ ...node('a'), attachment: image }, node('b')])
  const row = f.outline.getVisibleRows()[0]!.node

  deletedNodeCommands(f.store, f.outline, { commandState: f.vim.commandState }).yank(row, 1, false)
  expect(f.copied).not.toHaveBeenCalled()

  f.commands.yank(row, 1, true)
  f.commands.yank(row, 1, false)
  f.commands.yank(row, 2, false)

  expect(f.copied.mock.calls.map(([content]) => content)).toEqual([
    { kind: 'image', attachmentId: 'photo' },
    { kind: 'text', text: 'a' },
    { kind: 'text', text: 'a\nb' },
  ])
  expect(f.vim.register.current).toMatchObject({ kind: 'nodes', value: { sourceIds: ['a', 'b'] } })
  expect(f.archived()).toEqual(['a', 'b'])
})
