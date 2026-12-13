import { afterEach, expect, it, vi } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import { NotesRecoveryRequiredError } from './editor-store-types'

afterEach(() => vi.useRealTimers())

it('does not write an absent Vim register to an available clipboard service', async () => {
  const writeClipboardContent = vi.fn<NonNullable<EditorServices['writeClipboardContent']>>(async () => undefined)
  const store = await setup({ writeClipboardContent })

  expect(await store.copyVimContent(undefined)).toBe(false)
  expect(writeClipboardContent).not.toHaveBeenCalled()
})

it('invalidates renderer layout after search-result navigation', async () => {
  vi.useFakeTimers()
  const store = await setup()
  const before = store.getSnapshot()
  if (before.status !== 'ready') throw new Error('Expected ready editor')

  store.openSearchResult('other')

  const after = store.getSnapshot()
  if (after.status !== 'ready') throw new Error('Expected ready editor')
  expect(after.structuralVersion).toBeGreaterThan(before.structuralVersion)
})

// @requirement PRODUCT.md §5.1
it('only allows adding a child from the current-parent heading', async () => {
  vi.useFakeTimers()
  const store = await setup()
  store.enter()
  store.selectNode('root', 0)
  const before = store.getSnapshot()

  expect(store.addOutlineItem('below')).toBe(false)
  expect(store.addOutlineItem('duplicate')).toBe(false)
  expect(store.getSnapshot()).toBe(before)

  expect(store.addOutlineItem('child')).toBe(true)
  expect(store.getSnapshot()).toMatchObject({ location: { currentParentId: 'root', selectedNodeId: 'created' } })
})

it('does not save the view when hiding search has no folds to close', async () => {
  vi.useFakeTimers()
  const save = vi.fn<EditorServices['save']>(async () => undefined)
  const store = await setup({ save })
  await store.flushPersistence()
  save.mockClear()

  store.hideSearch()
  await store.flushPersistence()

  expect(save).not.toHaveBeenCalled()
})

it('keeps search ownership of descendants after a nonrecursive manual fold', async () => {
  vi.useFakeTimers()
  const store = await setup({
    load: async () => ({
      version: 1,
      document: {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [{ id: 'context', text: 'Context', children: [{ id: 'match', text: 'needle', children: [] }] }],
          },
          { id: 'other', text: 'Other', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }),
  })
  store.search.begin(store.searchOrigin(0))
  store.search.edit('needle')
  store.search.confirm()
  await vi.advanceTimersByTimeAsync(100)
  store.selectNode('other', 0)

  store.applyFold('open', 'root')
  store.hideSearch()

  expect(store.getVisibleRows().map((row) => row.node.id)).toEqual(['root', 'context', 'other'])
})

it('keeps search ownership of other branches when manually opening one branch', async () => {
  vi.useFakeTimers()
  const store = await setup({
    load: async () => ({
      version: 1,
      document: {
        roots: [
          { id: 'root', text: 'Root', children: [{ id: 'match', text: 'needle', children: [] }] },
          { id: 'other', text: 'Other', children: [{ id: 'child', text: 'Child', children: [] }] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }),
  })
  store.search.begin(store.searchOrigin(0))
  store.search.edit('needle')
  store.search.confirm()
  await vi.advanceTimersByTimeAsync(100)
  store.selectNode('other', 0)

  store.applyFold('open', 'other')
  store.hideSearch()

  expect(store.getVisibleRows().map((row) => row.node.id)).toEqual(['root', 'other', 'child'])
})

it.each(['backspace', 'empty-selection'] as const)('uses the visible preceding descendant for %s', async (command) => {
  vi.useFakeTimers()
  const store = await setup({
    load: async () => ({
      version: 4,
      document: {
        roots: [
          {
            id: 'before',
            text: 'Before',
            children: [{ id: 'child', text: command === 'backspace' ? '' : 'Child', children: [] }],
          },
          { id: 'root', text: command === 'backspace' ? 'Root' : '', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
      view: { expandedIds: ['before'] },
    }),
  })

  if (command === 'backspace') expect(store.backspaceAtStart(0)).toBe(true)
  else store.deleteEmptySelected()

  expect(store.getSnapshot()).toMatchObject({
    document: {
      roots:
        command === 'backspace'
          ? [
              { id: 'before', children: [] },
              { id: 'root', text: 'Root' },
            ]
          : [{ id: 'before', children: [{ id: 'child', text: 'Child' }] }],
    },
    focus: { nodeId: command === 'backspace' ? 'root' : 'child', cursor: command === 'backspace' ? 0 : 5 },
  })
})

it('puts a subtree before an expanded node as its sibling', async () => {
  vi.useFakeTimers()
  const store = await setup({
    load: async () => ({
      version: 4,
      document: { roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
      view: { expandedIds: ['root'] },
    }),
  })

  expect(
    store.pasteNodeForest('root', 'before', {
      nodes: [{ id: 'source', text: 'Pasted', children: [] }],
      sourceIds: [],
    }),
  ).toBe(true)

  expect(store.getSnapshot()).toMatchObject({
    document: {
      roots: [
        { id: 'created', text: 'Pasted', children: [] },
        { id: 'root', children: [{ id: 'child', text: 'Child', children: [] }] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'created' },
  })
})

it.each(['copy', 'vim'] as const)('clears a failed %s write before a later paste', async (kind) => {
  vi.useFakeTimers()
  const fail = async () => {
    throw new Error('Clipboard unavailable')
  }
  const store = await setup({
    writeClipboard: fail,
    writeClipboardContent: fail,
    readClipboard: async () => ({ kind: 'text', text: ' pasted' }),
  })

  await expect(
    kind === 'copy' ? store.copy('root', 0, 4) : store.copyVimContent({ kind: 'text', text: 'root' }),
  ).rejects.toThrow('Clipboard unavailable')
  await store.paste('root', 4)

  expect(store.getSnapshot()).toMatchObject({
    document: { roots: [{ id: 'root', text: 'root pasted' }, { id: 'other' }] },
  })
})

it('retains a finite saved row position when measurement is invalid', async () => {
  vi.useFakeTimers()
  const save = vi.fn<EditorServices['save']>(async () => undefined)
  const store = await setup({
    save,
    load: async () => ({
      version: 4,
      document: { roots: [{ id: 'root', text: 'root', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
      view: { expandedIds: [], selectedRowTop: 40 },
    }),
  })
  store.registerSelectedRowTopReader(() => NaN)

  store.editText('root', 'changed')
  await store.flushPersistence()

  expect(save).toHaveBeenCalled()
  expect(save.mock.calls.at(-1)?.[0].view?.selectedRowTop).toBe(40)
})

async function setup(overrides: Partial<EditorServices> = {}) {
  const store = new EditorStore(
    {
      load: async () => ({
        version: 1,
        document: { roots: ['root', 'other'].map((id) => ({ id, text: id, children: [] })) },
        location: { currentParentId: null, selectedNodeId: 'root' },
      }),
      save: async () => undefined,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
      ...overrides,
    },
    () => 'created',
  )
  await store.initialize()
  return store
}

it('persists the location of an opened search result without requiring an edit', async () => {
  vi.useFakeTimers()
  const save = vi.fn<EditorServices['save']>(async () => undefined)
  const store = await setup({ save })
  store.search.begin({ nodeId: 'root', offset: 0 })
  store.search.edit('root')

  store.openSearchResult('other')
  await store.flushPersistence()

  expect(save).toHaveBeenCalledOnce()
  expect(store.search.session.getSnapshot().visible).toBe(false)
  expect(save.mock.calls[0]?.[0].location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
})

// @requirement PRODUCT.md §20.14
it('enters an opened search result with children and selects it as the parent heading', async () => {
  vi.useFakeTimers()
  const store = await setup({
    load: async () => ({
      version: 1,
      document: {
        roots: [
          { id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] },
          { id: 'leaf', text: 'Leaf', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'leaf' },
    }),
  })

  store.openSearchResult('parent')

  expect(store.getSnapshot()).toMatchObject({
    location: { currentParentId: 'parent', selectedNodeId: 'parent' },
    focus: { nodeId: 'parent', cursor: 0 },
  })

  store.openSearchResult('child')

  expect(store.getSnapshot()).toMatchObject({
    location: { currentParentId: 'parent', selectedNodeId: 'child' },
    focus: { nodeId: 'child', cursor: 0 },
  })
})

it('starts a new typing undo entry after opening the same node from Search', async () => {
  vi.useFakeTimers()
  const store = await setup()
  store.editText('root', 'Typed')

  store.openSearchResult('root')
  store.editText('root', 'Later')
  store.undo()

  expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ id: 'root', text: 'Typed' }, { id: 'other' }] } })
})

// @requirement PRODUCT.md §2.6
// @requirement PRODUCT.md §2.7
it.each(['starred', 'marked'] as const)('finishes pending text before toggling %s', async (flag) => {
  vi.useFakeTimers()
  const store = await setup()
  let pending = true
  store.registerPendingEditFinisher(() => {
    if (!pending) return false
    pending = false
    store.editText('root', 'Buffered text')
    return true
  })
  const root = () => {
    const state = store.getSnapshot()
    if (state.status !== 'ready') throw new Error('Expected ready editor')
    return state.document.roots[0]!
  }
  const originalText = root().text

  const changed = flag === 'starred' ? store.toggleStarNode() : store.toggleMarkNode()

  expect(changed).toBe(true)
  expect(root()).toMatchObject({ text: 'Buffered text', [flag]: true })

  store.editText('root', 'Later text')
  store.undo()

  expect(root()).toMatchObject({ text: 'Buffered text', [flag]: true })

  store.undo()

  expect(root().text).toBe('Buffered text')
  expect(root()[flag]).not.toBe(true)

  store.undo()

  expect(root().text).toBe(originalText)
})

it('cancels a Find jump started during the quit flush even if the final seal is later lifted', async () => {
  vi.useFakeTimers()
  const store = await setup()
  const jumped = vi.fn()
  store.search.onJump(jumped)
  const seal = new AbortController()
  const saving = store.flushPersistence({ sealEditsUntil: seal.signal })

  store.search.begin({ nodeId: 'root', offset: 0 })
  store.search.edit('other')
  store.search.confirm()
  await saving
  seal.abort()
  await vi.runAllTimersAsync()

  expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'root' } })
  expect(jumped).not.toHaveBeenCalled()
})

it('ignores an unchanged text notification without creating an undo step or a save', async () => {
  vi.useFakeTimers()
  const save = vi.fn<EditorServices['save']>(async () => undefined)
  const store = await setup({ save })

  store.editText('root', 'root')
  await store.flushPersistence()

  expect(store.canUndo).toBe(false)
  expect(save).not.toHaveBeenCalled()
})

it('does not read the clipboard for an unselected target', async () => {
  vi.useFakeTimers()
  const readClipboard = vi.fn<EditorServices['readClipboard']>(async () => ({ kind: 'text', text: 'late' }))
  const store = await setup({ readClipboard })

  await store.paste('other', 0)

  expect(readClipboard).not.toHaveBeenCalled()
  expect(store.canUndo).toBe(false)
})

it('blocks a late Find jump during the final save seal and allows it after cancellation', async () => {
  vi.useFakeTimers()
  const store = await setup()
  const seal = new AbortController()
  await store.flushPersistence({ sealEditsUntil: seal.signal })
  const jumped = vi.fn()
  const stop = store.search.onJump(jumped)
  const origin = { nodeId: 'root', offset: 0 }

  store.search.begin(origin)
  store.search.edit('other')
  store.search.confirm()
  await vi.runAllTimersAsync()

  expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'root' } })
  expect(jumped).not.toHaveBeenCalled()

  seal.abort()
  store.search.navigate(origin, 1, 1)
  await vi.runAllTimersAsync()
  stop()

  expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'other' } })
  expect(jumped).toHaveBeenCalledOnce()
})

it('reveals a search match inside a nested scope without expanding ancestors outside that scope', async () => {
  vi.useFakeTimers()
  const store = await setup({
    load: async () => ({
      version: 1,
      document: {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [
              {
                id: 'scope',
                text: 'Scope',
                children: [
                  { id: 'context', text: 'Context', children: [{ id: 'leaf', text: 'needle', children: [] }] },
                ],
              },
            ],
          },
        ],
      },
      location: { currentParentId: 'scope', selectedNodeId: 'context' },
    }),
  })

  store.search.begin({ nodeId: 'context', offset: 0 })
  store.search.edit('needle')
  store.search.confirm()
  await vi.runAllTimersAsync()

  const state = store.getSnapshot()
  if (state.status !== 'ready') throw new Error('Expected ready editor')
  expect(state.location).toEqual({ currentParentId: 'scope', selectedNodeId: 'leaf' })
  expect([...state.expansion.expandedIds]).toEqual(['context'])
  expect(store.getVisibleRows().map((row) => row.node.id)).toEqual(['context', 'leaf'])
})

it.each(['open-all', 'open-recursive'] as const)('retains manual %s folds when hiding search', async (command) => {
  vi.useFakeTimers()
  const store = await setup({
    load: async () => ({
      version: 1,
      document: {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [{ id: 'child', text: 'Child', children: [{ id: 'leaf', text: 'needle', children: [] }] }],
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }),
  })
  store.search.begin({ nodeId: 'root', offset: 0 })
  store.search.edit('needle')
  store.search.confirm()
  await vi.runAllTimersAsync()
  store.selectNode('root', 0)

  store.applyFold(command, 'root')
  store.hideSearch()

  const state = store.getSnapshot()
  if (state.status !== 'ready') throw new Error('Expected ready editor')
  expect([...state.expansion.expandedIds]).toEqual(['root', 'child'])
})

it('persists search navigation without search-owned folds, then the same folds when Find closes', async () => {
  vi.useFakeTimers()
  const save = vi.fn<EditorServices['save']>(async () => undefined)
  const store = await setup({
    save,
    load: async () => ({
      version: 1,
      document: {
        roots: ['root', 'other'].map((id) => ({
          id,
          text: id,
          children: [{ id: `${id}-child`, text: 'needle', children: [] }],
        })),
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }),
  })
  store.search.begin({ nodeId: 'root', offset: 0 })
  store.search.edit('needle')
  store.search.confirm()
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'root-child', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()
  await store.flushPersistence()

  expect(save.mock.calls.at(-1)?.[0].location.selectedNodeId).toBe('other-child')
  expect(save.mock.calls.at(-1)?.[0].view?.expandedIds).toEqual(['other'])

  save.mockClear()
  store.hideSearch()
  await store.flushPersistence()

  // Closing rows moves the selected row, so Find closing saves its position with the same folds.
  expect(save).toHaveBeenCalledOnce()
  expect(save.mock.calls[0]?.[0].view?.expandedIds).toEqual(['other'])
})

it('reports failed emoji preference writes through the editor snapshot', async () => {
  const store = await setup({
    saveEmojiHistory: async () => {
      throw new Error('Emoji write failed')
    },
  })

  store.emojiHistory.remember('rocket')
  await expect(store.emojiHistory.flush()).rejects.toThrow('Emoji write failed')

  expect(store.getSnapshot()).toMatchObject({ status: 'ready', operationError: 'Emoji write failed' })
})

it('keeps initialization available when optional preference reads fail', async () => {
  const store = await setup({
    loadEmojiHistory: async () => {
      throw new Error('Emoji read failed')
    },
  })

  expect(store.getSnapshot()).toMatchObject({ status: 'ready', location: { selectedNodeId: 'root' } })
  expect(store.emojiHistory.suggestions.length).toBeGreaterThan(0)
})

it('marks only a replacement recovery failure as blocking another archive import', async () => {
  const message = 'Could not open the notes'
  const load = vi.fn<EditorServices['load']>()
  load.mockRejectedValueOnce(new NotesRecoveryRequiredError(message)).mockRejectedValueOnce(new Error(message))

  const recoveryFailure = await setup({ load })
  const ordinaryFailure = await setup({ load })

  expect(recoveryFailure.getSnapshot()).toStrictEqual({ status: 'error', message, notesRecoveryRequired: true })
  expect(ordinaryFailure.getSnapshot()).toStrictEqual({ status: 'error', message })
})

it('waits for the newer Vim clipboard write when an older write completes first', async () => {
  vi.useFakeTimers()
  let finishFirst!: () => void
  let finishSecond!: () => void
  const first = new Promise<void>((resolve) => {
    finishFirst = resolve
  })
  const second = new Promise<void>((resolve) => {
    finishSecond = resolve
  })
  const writeClipboardContent = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second)
  const readClipboard = vi.fn<EditorServices['readClipboard']>(async () => ({ kind: 'text', text: 'new' }))
  const store = await setup({ writeClipboardContent, readClipboard })
  const copyFirst = store.copyVimContent({ kind: 'text', text: 'old' })
  const copySecond = store.copyVimContent({ kind: 'text', text: 'new' })
  finishFirst()
  await copyFirst

  const paste = store.paste('root', 4)
  await Promise.resolve()
  await Promise.resolve()

  expect(readClipboard).not.toHaveBeenCalled()

  finishSecond()
  await copySecond
  await paste

  expect(readClipboard).toHaveBeenCalledOnce()
  expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ id: 'root', text: 'rootnew' }, { id: 'other' }] } })
})
