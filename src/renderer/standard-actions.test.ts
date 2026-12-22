// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorStore } from '../application/editor-store'
import { createOutlineStore } from '../application/read-only-outline'
import type { TreeNode } from '../domain/document'
import type { OutlineCommand } from '../shared/ipc'
import { setSelectionRange } from './editor-dom'
import {
  availableOutlineCommands,
  runStandardAction,
  useStandardTextTarget,
  type StandardActions,
} from './standard-actions'
import { createEditorStoreDouble } from './test/editor-store-double'
import { createRealStoreHarness, type RealStoreOptions } from './test/real-store-harness'
import { createVimCommandState } from './vim-command-state'
import { createVimEditSessionState, forestRegister } from './vim-edit-session'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })
const image = { id: 'photo', mimeType: 'image/png' } as const

function setupActions(store: EditorStore) {
  const edit = vi.fn()
  const actions: StandardActions = {
    store,
    archive: undefined,
    textTarget: 'outside',
    session: {
      mode: 'normal',
      commandState: createVimCommandState(),
      register: { current: createVimEditSessionState().register },
      setMode: vi.fn(),
    },
    shiftFocusedNode: vi.fn(),
    setSelectAllNodeId: vi.fn(),
    outlineControls: {
      current: {
        vim: { mode: 'normal', commandState: createVimCommandState() },
        prepareOverlay: vi.fn(),
        focusSelectedRow: vi.fn(),
        edit,
        disableVim: vi.fn(),
      },
    },
    showArchive: vi.fn(),
    commands: vi.fn(),
    search: vi.fn(),
  }
  const feedback = vi.fn()
  const show = vi.fn()
  const run = (command: OutlineCommand, id: string) => runStandardAction(actions, command, id, feedback, show)
  return { actions, edit, feedback, show, run }
}

async function setup(options: RealStoreOptions = {}) {
  const real = await createRealStoreHarness({
    document: { roots: [node('a'), node('b', [node('child')]), node('c')] },
    clock: { setTimeout: () => 0, clearTimeout: () => undefined },
    ...options,
  })
  return { ...real, ...setupActions(real.store) }
}

async function setupArchive(trash: TreeNode[] = [node('old', [node('nested')]), node('older')]) {
  const f = await setup({ document: { roots: [node('a')], trash } })
  const archive = createOutlineStore()
  const project = () => archive.showDeletedNodes(f.snapshot().document.trash, true)
  f.store.openArchive(0)
  project()
  f.actions.archive = archive
  return { ...f, archive, project }
}

function focusEditor(text: string, start: number, end = start): HTMLTextAreaElement {
  const input = document.createElement('textarea')
  input.className = 'node-input'
  input.value = text
  document.body.append(input)
  input.focus()
  input.setSelectionRange(start, end)
  return input
}

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

// @requirement PRODUCT.md §9.3
describe('available note actions', () => {
  const always = ['archive', 'commands', 'help']

  it('offers nothing before the notes load', () => {
    const { actions } = setupActions(createEditorStoreDouble())

    expect(availableOutlineCommands(actions)).toEqual([])
  })

  it('offers row actions on a first row and adds indentation on the next one', async () => {
    const { store, actions } = await setup()
    const row = ['below', 'child', 'move', 'star', 'strike', 'copyBranch', 'cutBranch', 'duplicate', 'delete']

    expect(availableOutlineCommands(actions)).toEqual([...row, ...always])
    expect(availableOutlineCommands(actions, 'missing')).toEqual(always)

    store.selectNode('b', 0)

    const next = ['below', 'child', 'indent', ...row.slice(2), ...always]
    expect(availableOutlineCommands(actions)).toEqual(next)
    expect(availableOutlineCommands(actions, 'a')).toEqual([...row, ...always])
  })

  it('offers outdent only while the row stays under the current parent', async () => {
    const document = { roots: [node('parent', [node('child', [node('nested')])])] }
    const top = await setup({ document, expandedIds: ['parent'] })
    const inside = await setup({ document, location: { currentParentId: 'parent', selectedNodeId: 'child' } })

    expect(availableOutlineCommands(top.actions, 'child')).toContain('outdent')
    expect(availableOutlineCommands(inside.actions, 'child')).not.toContain('outdent')
    expect(availableOutlineCommands(inside.actions, 'nested')).toContain('outdent')
  })

  it('keeps the heading but not its place in the tree editable', async () => {
    const { actions } = await setup({
      document: { roots: [node('first'), node('parent', [node('child')])] },
      location: { currentParentId: 'parent', selectedNodeId: 'parent' },
    })

    expect(availableOutlineCommands(actions)).toEqual(['child', 'star', 'strike', 'copyBranch', ...always])
  })

  it('takes text commands from the focused editor', async () => {
    const { actions } = await setup()
    const text = (textTarget: StandardActions['textTarget'], id?: string) =>
      availableOutlineCommands({ ...actions, textTarget }, id).filter((command) =>
        ['cut', 'copy', 'paste', 'selectAll'].includes(command),
      )

    expect(text('outside')).toEqual([])
    expect(text('caret')).toEqual(['paste', 'selectAll'])
    expect(text('range')).toEqual(['cut', 'copy', 'paste', 'selectAll'])
    expect(text('range', 'missing')).toEqual([])
  })

  it('has no text to select in an empty note', async () => {
    const { actions } = await setup({ document: { roots: [{ ...node('a'), text: '' }] } })

    expect(availableOutlineCommands({ ...actions, textTarget: 'caret' })).not.toContain('selectAll')
  })

  it('offers paste branch only for a branch in the register', async () => {
    const { actions } = await setup()

    actions.session.register!.current = { kind: 'text', value: 'text' }
    expect(availableOutlineCommands(actions)).not.toContain('pasteBranch')

    actions.session.register!.current = forestRegister([node('copied')])
    expect(availableOutlineCommands(actions)).toContain('pasteBranch')
  })

  it('follows history and allows only copying while saving is locked', () => {
    const snapshot = {
      status: 'ready',
      document: { roots: [node('a'), node('b')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    } as const
    const { actions } = setupActions(createEditorStoreDouble({ snapshot, canUndo: true, canRedo: true }))
    const locked = setupActions(
      createEditorStoreDouble({ snapshot: { ...snapshot, persistenceLocked: true }, canUndo: true, canRedo: true }),
    )

    expect(availableOutlineCommands(actions).slice(0, 2)).toEqual(['undo', 'redo'])
    expect(availableOutlineCommands({ ...locked.actions, textTarget: 'range' })).toEqual([
      'copy',
      'selectAll',
      'copyBranch',
      ...always,
    ])
  })

  // @requirement PRODUCT.md §27.6
  it('limits Archive to copying and cutting displayed branches', async () => {
    const { store, actions } = await setupArchive()

    store.toggleStarNode('a')

    expect(availableOutlineCommands(actions)).toEqual(['undo', 'copyBranch', 'cutBranch', ...always])
    expect(availableOutlineCommands({ ...actions, textTarget: 'range' })).toEqual([
      'undo',
      'copy',
      'selectAll',
      'copyBranch',
      'cutBranch',
      ...always,
    ])
  })

  // @requirement PRODUCT.md §27.6
  it('offers no branch action in an empty Archive or before it has a view', async () => {
    const empty = await setupArchive([])

    expect(availableOutlineCommands({ ...empty.actions, textTarget: 'range' })).toEqual(always)
    expect(availableOutlineCommands({ ...empty.actions, archive: createOutlineStore() }, 'a')).toEqual(always)
  })
})

// @requirement PRODUCT.md §2.1
describe('running note actions', () => {
  it('opens the shared surfaces without touching the notes', async () => {
    const { actions, show, run, snapshot } = await setup()
    const before = snapshot()

    run('archive', 'a')
    run('commands', 'a')
    run('help', 'a')

    expect(actions.showArchive).toHaveBeenCalledOnce()
    expect(actions.commands).toHaveBeenCalledOnce()
    expect(show.mock.calls).toEqual([['help', 0]])
    expect(snapshot()).toBe(before)
  })

  it('ignores an action that is unavailable for its row', async () => {
    const { actions, feedback, show, run, snapshot } = await setup({
      location: { currentParentId: 'b', selectedNodeId: 'b' },
    })
    const before = snapshot()

    for (const command of ['cutBranch', 'delete', 'below', 'move', 'indent'] as const) run(command, 'b')

    expect(snapshot()).toBe(before)
    expect(feedback).not.toHaveBeenCalled()
    expect(show).not.toHaveBeenCalled()
    expect(actions.shiftFocusedNode).not.toHaveBeenCalled()
  })

  it('undoes and redoes notes, and leaves Archive history to its outline', async () => {
    const f = await setup()
    f.store.toggleStarNode('a')

    f.run('undo', 'a')
    expect(f.node('a').starred).toBeUndefined()
    f.run('redo', 'a')
    expect(f.node('a').starred).toBe(true)
    expect(f.edit).not.toHaveBeenCalled()

    const archive = await setupArchive()
    archive.store.toggleStarNode('a')
    archive.run('undo', 'old')

    expect(archive.edit.mock.calls).toEqual([['undo']])
    expect(archive.node('a').starred).toBe(true)
  })

  // @requirement PRODUCT.md §13.2
  it('runs text commands on the focused editor and Archive text on its outline', async () => {
    const f = await setup()
    const input = focusEditor('a', 0, 1)
    f.actions.textTarget = 'range'

    f.run('copy', 'a')
    await vi.waitFor(() => expect(f.clipboard.current).toMatchObject({ kind: 'text', text: 'a' }))
    f.run('selectAll', 'a')
    await Promise.resolve()
    expect(f.actions.setSelectAllNodeId).toHaveBeenCalledWith('a')

    input.blur()
    f.run('cut', 'a')
    expect(f.node('a').text).toBe('a')
    expect(f.edit).not.toHaveBeenCalled()

    const archive = await setupArchive()
    archive.actions.textTarget = 'range'
    for (const command of ['copy', 'selectAll', 'cut', 'paste'] as const) archive.run(command, 'old')

    expect(archive.edit.mock.calls).toEqual([['copy'], ['selectAll']])
  })

  // @requirement PRODUCT.md §13.2
  it('cuts the selected editor text and pastes over a selection', async () => {
    const f = await setup({ document: { roots: [node('text')] } })
    const input = focusEditor('text', 0, 2)
    f.actions.textTarget = 'range'

    f.run('cut', 'text')
    await vi.waitFor(() => expect(f.node('text').text).toBe('xt'))

    input.value = 'xt'
    input.setSelectionRange(1, 2)
    f.run('paste', 'text')
    await vi.waitFor(() => expect(f.node('text').text).toBe('xte'))
  })

  it('stars another row without moving the selection', async () => {
    const { run, node: read, snapshot } = await setup()

    run('star', 'c')

    expect(read('c').starred).toBe(true)
    expect(snapshot().location.selectedNodeId).toBe('a')
  })

  it('opens Move to with the caret of the selected row and the start of another one', async () => {
    const { store, show, run } = await setup()
    store.selectNode('a', 1)

    run('move', 'a')
    run('move', 'c')
    focusEditor('abc', 2)
    run('move', 'a')
    run('move', 'c')

    expect(show.mock.calls).toEqual([
      ['move', 1],
      ['move', 0],
      ['move', 2],
      ['move', 0],
    ])
    expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'a' } })
  })

  it.each([
    ['below', ['a', 'b', '', 'c'], ['child']],
    ['child', ['a', 'b', 'c'], ['', 'child']],
    ['duplicate', ['a', 'b', 'b', 'c'], ['child']],
  ] as const)('selects another row before %s', async (command, roots, children) => {
    const { run, snapshot } = await setup()

    run(command, 'b')

    const document = snapshot().document
    expect(document.roots.map((root) => root.text)).toEqual(roots)
    expect(document.roots[1]!.children.map((child) => child.text)).toEqual(children)
    expect(snapshot().location.selectedNodeId).not.toBe('a')
  })

  it('leaves the notes alone when another row cannot be selected', () => {
    const store = createEditorStoreDouble({
      snapshot: {
        status: 'ready',
        document: { roots: [node('a'), node('b')] },
        location: { currentParentId: null, selectedNodeId: 'a' },
      },
    })

    setupActions(store).run('duplicate', 'b')

    expect(store.selectNode).toHaveBeenCalledWith('b', 0)
    expect(store.addOutlineItem).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.7
  it('copies a branch with its export and reports it', async () => {
    const { actions, clipboard, feedback, run, snapshot } = await setup()
    const before = snapshot().document

    run('copyBranch', 'b')

    expect(actions.session.register!.current).toMatchObject({ kind: 'nodes', value: { sourceIds: ['b'] } })
    expect(feedback.mock.calls).toEqual([['Branch copied']])
    expect(snapshot().document).toBe(before)
    await vi.waitFor(() => expect(clipboard.content).toEqual({ kind: 'text', text: 'b\n    child' }))
  })

  // @requirement PRODUCT.md §20.2.7
  // @requirement PRODUCT.md §20.2.21
  it('cuts one branch as one dd and pastes it as a repeatable put', async () => {
    const { actions, clipboard, feedback, run, snapshot } = await setup()

    run('cutBranch', 'b')

    expect(snapshot().document.roots.map((root) => root.id)).toEqual(['a', 'c'])
    expect(actions.session.commandState.lastChange).toEqual({ kind: 'structural-delete', span: 1 })
    await vi.waitFor(() => expect(clipboard.content).toEqual({ kind: 'text', text: 'b' }))

    run('pasteBranch', 'c')

    const roots = snapshot().document.roots
    expect(roots.map((root) => root.text)).toEqual(['a', 'c', 'b'])
    expect(roots[2]!.children.map((child) => child.text)).toEqual(['child'])
    expect(actions.session.commandState.lastChange).toMatchObject({
      kind: 'structural-forest-put',
      position: 'after',
      source: { nodes: [{ text: 'b' }] },
    })
    expect(feedback.mock.calls).toEqual([['Branch cut'], ['Branch pasted']])
  })

  // @requirement PRODUCT.md §20.2.21
  it('pastes into an expanded branch as its first child, like p', async () => {
    const { actions, run, node: read } = await setup({ expandedIds: ['b'] })
    actions.session.register!.current = forestRegister([node('copied')])

    run('pasteBranch', 'b')

    expect(read('b').children.map((child) => child.text)).toEqual(['copied', 'child'])
  })

  // @requirement PRODUCT.md §27.6
  it('copies an Archive branch through the notes clipboard', async () => {
    const { clipboard, feedback, run, snapshot } = await setupArchive()

    run('copyBranch', 'old')

    await vi.waitFor(() => expect(clipboard.content).toEqual({ kind: 'text', text: 'old\n    nested' }))
    expect(feedback.mock.calls).toEqual([['Branch copied']])
    expect(snapshot().document.trash).toHaveLength(2)
  })

  // @requirement PRODUCT.md §20.2.22
  it('exports the image of a cut or copied row only when the row has no text', async () => {
    const rows = [
      { ...node('a'), text: '', attachment: image },
      { ...node('b'), attachment: image },
    ]
    const { store, run } = await setup({ document: { roots: [...rows, node('c')] } })
    const copy = vi.spyOn(store, 'copyVimContent')

    for (const id of ['a', 'b']) run('copyBranch', id)
    for (const id of ['a', 'b']) run('cutBranch', id)

    const exported = [
      { kind: 'image', attachmentId: 'photo' },
      { kind: 'text', text: 'b' },
    ]
    expect(copy.mock.calls.map(([content]) => content)).toEqual([...exported, ...exported])
  })

  // @requirement PRODUCT.md §27.6
  it('cuts from Archive with a reminder to paste, and stays silent when the cut is refused', async () => {
    const { store, archive, actions, feedback, run, snapshot } = await setupArchive()

    run('cutBranch', 'older')

    expect(snapshot().document.trash?.map((root) => root.id)).toEqual(['old'])
    expect(actions.session.register!.current).toMatchObject({ kind: 'nodes', value: { sourceIds: ['older'] } })
    expect(feedback.mock.calls).toEqual([['Branch cut. Paste before closing Tree']])

    // The outline still shows the previous archive, so its next cut no longer matches the notes.
    const register = actions.session.register!.current
    run('cutBranch', 'old')

    expect(archive.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'old' } })
    expect(store.getSnapshot()).toMatchObject({ document: { trash: [{ id: 'old' }] } })
    expect(actions.session.register!.current).toBe(register)
    expect(feedback).toHaveBeenCalledOnce()
  })

  it('shifts a row with the editor selection, or with its caret outside the editor', async () => {
    const { store, actions, run } = await setup({ expandedIds: ['b'] })
    store.selectNode('b', 1)

    run('indent', 'b')
    focusEditor('b', 0, 1)
    run('indent', 'b')
    run('outdent', 'child')

    expect(vi.mocked(actions.shiftFocusedNode).mock.calls).toEqual([
      ['b', 'in', { start: 1, end: 1 }, 1],
      ['b', 'in', { start: 0, end: 1 }, 0],
      ['child', 'out', { start: 0, end: 0 }, 0],
    ])
  })

  it('strikes and deletes the chosen row and reports only a finished deletion', async () => {
    const { feedback, run, node: read, snapshot } = await setup()

    run('strike', 'b')
    expect(read('b').struckThrough).toBe(true)
    expect(feedback).not.toHaveBeenCalled()

    run('delete', 'b')
    expect(snapshot().document.roots.map((root) => root.id)).toEqual(['a', 'c'])
    expect(feedback.mock.calls).toEqual([['Branch deleted']])
  })

  it('reports nothing when the store refuses a cut, a deletion or a paste', () => {
    const { actions, feedback, run } = setupActions(
      createEditorStoreDouble({
        snapshot: {
          status: 'ready',
          document: { roots: [node('a')] },
          location: { currentParentId: null, selectedNodeId: 'a' },
          focus: { nodeId: 'a', cursor: 0, token: 1 },
        },
      }),
    )
    const register = forestRegister([node('copied')])
    actions.session.register!.current = register

    for (const command of ['cutBranch', 'delete', 'pasteBranch'] as const) run(command, 'a')

    expect(feedback).not.toHaveBeenCalled()
    expect(actions.session.register!.current).toBe(register)
    expect(actions.session.commandState.lastChange).toBeUndefined()
  })
})

// @requirement PRODUCT.md §9.3
describe('text target of the note actions', () => {
  const select = (input: HTMLElement, start: number, end: number) =>
    act(() => {
      setSelectionRange(input, start, end)
      document.dispatchEvent(new Event('selectionchange'))
    })

  const selectText = (input: HTMLTextAreaElement, start: number, end: number) =>
    act(() => {
      input.setSelectionRange(start, end)
      input.dispatchEvent(new Event('select'))
    })

  function focusText(start: number, end: number): HTMLTextAreaElement {
    const input = focusEditor('text', 0)
    selectText(input, start, end)
    return input
  }

  function focusRow(className: string): HTMLElement {
    const row = document.createElement('div')
    row.className = className
    row.tabIndex = 0
    row.textContent = 'text'
    document.body.append(row)
    act(() => row.focus())
    return row
  }

  it('follows the caret and selection of the focused editor', () => {
    const { result, unmount } = renderHook(() => useStandardTextTarget(true, false))
    expect(result.current.textTarget).toBe('outside')

    const input = focusText(1, 1)
    expect(result.current.textTarget).toBe('caret')
    selectText(input, 1, 3)
    expect(result.current.textTarget).toBe('range')

    const rich = focusRow('node-input')
    select(rich, 2, 2)
    expect(result.current.textTarget).toBe('caret')
    select(rich, 0, 2)
    expect(result.current.textTarget).toBe('range')

    focusRow('read-only-node')
    expect(result.current.textTarget).toBe('outside')
    unmount()
  })

  it.each(['action-palette', 'command-input-line', 'outline-popover'])(
    'keeps the editor target while %s borrows focus',
    (className) => {
      const { result } = renderHook(() => useStandardTextTarget(true, false))
      focusText(0, 2)

      focusRow(className)

      expect(result.current.textTarget).toBe('range')
    },
  )

  // @requirement PRODUCT.md §27.6
  it('reads an Archive row from its native selection or from the outline selection', () => {
    const { result } = renderHook(() => useStandardTextTarget(true, true))
    const row = focusRow('read-only-node')
    select(row, 1, 1)
    expect(result.current.textTarget).toBe('caret')

    select(row, 1, 3)
    expect(result.current.textTarget).toBe('range')

    select(row, 1, 1)
    act(() => result.current.setArchiveRange(true))
    expect(result.current.textTarget).toBe('range')

    focusText(0, 2)
    expect(result.current.textTarget).toBe('outside')
  })

  it('stops following focus while standard actions are off', () => {
    const { result, rerender } = renderHook(({ enabled }) => useStandardTextTarget(enabled, false), {
      initialProps: { enabled: false },
    })
    const input = focusText(0, 2)
    expect(result.current.textTarget).toBe('outside')

    rerender({ enabled: true })
    expect(result.current.textTarget).toBe('range')

    rerender({ enabled: false })
    selectText(input, 1, 1)
    act(() => {
      document.dispatchEvent(new Event('selectionchange'))
      input.blur()
      input.focus()
    })
    expect(result.current.textTarget).toBe('range')
  })
})
