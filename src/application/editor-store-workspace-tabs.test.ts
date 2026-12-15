import { describe, expect, it, vi } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import { createOutlineStore } from './read-only-outline'
import type { Document, PersistedEditorState, PersistedWorkspaceTabs, TreeNode } from '../domain/document'

const node = (id: string, children: TreeNode[] = [], text = id): TreeNode => ({ id, text, children })

// a > b > c; a > x; other.
const document: Document = {
  roots: [node('a', [node('b', [node('c')]), node('x', [], 'x text')]), node('other', [], 'Alex is here')],
}

async function open({
  workspaceTabs = false,
  loaded = {
    version: 7,
    document,
    location: { currentParentId: null, selectedNodeId: 'a' },
    view: { expandedIds: [] },
  } as PersistedEditorState,
  beforeInitialize,
}: {
  workspaceTabs?: boolean
  loaded?: PersistedEditorState
  beforeInitialize?: (store: EditorStore) => void
} = {}): Promise<{
  store: EditorStore
  saves: PersistedEditorState[]
  measure: (top: number) => void
}> {
  const saves: PersistedEditorState[] = []
  const services: EditorServices = {
    workspaceTabs,
    load: async () => loaded,
    save: async (state) => {
      saves.push(JSON.parse(JSON.stringify(state)) as PersistedEditorState)
    },
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
  let ids = 0
  const store = new EditorStore(services, () => `new-${ids++}`)
  beforeInitialize?.(store)
  await store.initialize()
  let top = 0
  store.registerSelectedRowTopReader(() => top)
  return { store, saves, measure: (value) => (top = value) }
}

const ready = (store: EditorStore): ReadySnapshot => store.getSnapshot() as ReadySnapshot

// @requirement PRODUCT.md §27.6
describe('Archive cuts', () => {
  it('retains a cut after a refused put and distinguishes a later deletion of the same node', async () => {
    const { store } = await open({ workspaceTabs: true })
    const nodes = store.deleteSiblingRange(1)!
    const source = { nodes, sourceIds: ['a'] }

    expect(store.pasteNodeForest('other', 'after', source, 1_000_000_000)).toBe(false)
    expect(ready(store).document.trash).toEqual(nodes)

    store.undo()
    store.selectNode('a', 0)
    store.deleteSelected()
    expect(store.pasteNodeForest('other', 'before', source)).toBe(true)

    expect(ready(store).document.trash).toEqual(nodes)
    expect(ready(store).document.roots[0]!.id).not.toBe('a')
  })

  it.each(['p', 'P'] as const)('completes a cut only once when Visual %s replaces a branch', async (command) => {
    const { store } = await open({ workspaceTabs: true })
    const nodes = store.deleteSiblingRange(1)!
    const source = { nodes, sourceIds: ['a'] }

    store.applyNodeVisual(command, 'other', 'other', source)

    expect(ready(store).document.trash).toEqual([document.roots[1]])
    const inserted = ready(store).location.selectedNodeId
    expect(store.pasteNodeForest(inserted, 'before', source)).toBe(true)
    expect(ready(store).document.trash).toEqual([document.roots[1]])
    expect(ready(store).document.roots).toHaveLength(2)
  })

  it('rejects a cut and undo during the final save lock and never projects archive rows into notes', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.deleteSelected()
    store.openWorkspaceTab(0, 'trash')
    const roots = ready(store).document.trash!
    const outline = createOutlineStore()
    outline.showDeletedNodes(roots, true)
    const lock = new AbortController()
    await store.flushPersistence({ sealEditsUntil: lock.signal })

    store.showDeletedNodes(roots, true)
    expect(store.deleteFromTrash(ready(outline), 1)).toBeUndefined()
    store.undo()

    expect(ready(store).document.trash).toBe(roots)
    expect(ready(store).document.roots).toEqual([document.roots[1]])
    lock.abort()
    expect(store.deleteFromTrash(ready(outline), 1)).toEqual(roots)
  })

  it('keeps the heading, rejects stale views and saves a nested cut without changing the live place', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    store.deleteSelected()
    const roots = ready(store).document.trash!
    const outline = createOutlineStore()
    outline.showDeletedNodes(roots, true)
    outline.enter(0)
    outline.selectNode('a', 0)

    expect(store.deleteFromTrash(ready(outline), 1)).toBeUndefined()
    store.openWorkspaceTab(0, 'trash')
    expect(store.deleteFromTrash(ready(outline), 1)).toBeUndefined()
    outline.selectNode('b', 0)
    const view = ready(outline)
    expect(store.deleteFromTrash(view, 9)).toEqual(roots[0]!.children)
    expect(ready(outline)).toBe(view)
    expect(store.deleteFromTrash(view, 1)).toBeUndefined()
    outline.showDeletedNodes(ready(store).document.trash, true)
    await store.flushPersistence()

    expect(ready(outline).location).toEqual({ currentParentId: 'a', selectedNodeId: 'a' })
    expect(ready(store).document.roots).toEqual([document.roots[1]])
    expect(saves.at(-1)?.document.trash).toEqual([node('a')])
    store.undo()
    expect(ready(store).document.trash).toBe(roots)
    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(store.deleteFromTrash(ready(outline), 1)).toBeUndefined()
    store.redo()
    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(ready(store).document.trash).toEqual([node('a')])
  })
})

// @requirement PRODUCT.md §27.6
it('applies history in the live tab even when the Trash tab has the same underlying place', async () => {
  const { store, saves } = await open({ workspaceTabs: true })
  expect(store.deleteSelected()).toBe(true)
  store.openWorkspaceTab(0, 'trash')

  store.undo()
  expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
  expect(store.getWorkspaceTabs().active).toBe(0)
  expect(ready(store).document.trash).toBeUndefined()
  store.openWorkspaceTab(0, 'trash')
  store.redo()
  await store.flushPersistence()

  expect(store.getWorkspaceTabs().active).toBe(0)
  expect(saves.at(-1)?.document.trash).toEqual([document.roots[0]])
  expect(saves.at(-1)?.view?.workspaceTabs?.list).toHaveLength(2)
})

// @requirement PRODUCT.md §27.6
it('removes empty rows with Backspace without adding them to Trash', async () => {
  const emptyParent = node('empty-parent', [node('kid', [], 'Kid')], '')
  const { store } = await open({
    workspaceTabs: true,
    loaded: {
      version: 7,
      document: {
        roots: [
          node('first', [], 'First'),
          node('blank', [], ''),
          node('next', [], 'Next'),
          node('end', [], ''),
          emptyParent,
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'next' },
      view: { expandedIds: [] },
    },
  })

  expect(store.backspaceAtStart(0)).toBe(true)
  store.selectNode('end', 0)
  store.deleteEmptySelected()
  store.selectNode('empty-parent', 0)
  store.deleteEmptySelected()

  expect(ready(store).document.roots.map(({ id }) => id)).toEqual(['first', 'next'])
  expect(ready(store).document.trash).toEqual([emptyParent])
})

it('keeps ordinary history and no deletion archive on the browser host', async () => {
  const { store } = await open()

  expect(store.deleteSiblingRange(1)).toEqual([document.roots[0]])
  store.openWorkspaceTab(0, 'trash')
  expect(ready(store).document.trash).toBeUndefined()
  expect(store.getWorkspaceTabs().tabs).toHaveLength(1)
  store.undo()

  expect(ready(store).document).toEqual(document)
})

function enter(store: EditorStore, measure: (top: number) => void, nodeId: string, top: number): void {
  store.selectNode(nodeId, 0)
  measure(top)
  store.enter()
}

// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.3
describe('workspace tabs in the editor', () => {
  it.each(['enter', 'leave', 'root', 'search', 'archive'] as const)(
    'waits for a paste before navigating by %s',
    async (action) => {
      const { store } = await open({ workspaceTabs: true })
      store.enter()
      store.selectNode('x', 0)
      const paste = store.paste('x', 0, async () => ({ kind: 'text', text: 'new ' }))

      if (action === 'enter') store.enter(0, 'b')
      if (action === 'leave') store.leave(0)
      if (action === 'root') store.showRootTab(0)
      if (action === 'search') store.openSearchResult('c', 0)
      if (action === 'archive') store.openWorkspaceTab(0, 'trash')

      expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
      expect(store.getWorkspaceTabs().tabs).toHaveLength(1)
      await paste

      expect(ready(store).document.roots[0]!.children[1]!.text).toBe('new x text')
      if (action === 'archive') {
        expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ place: { cursor: 4 } }, { trash: true }] })
      } else if (action === 'enter' || action === 'search') {
        expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'c' })
      } else {
        expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
      }
    },
  )

  // @requirement PRODUCT.md §20.14.7
  it('carries the first match through a Search result that waits for a paste', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.enter()
    store.selectNode('x', 0)
    const paste = store.paste('x', 0, async () => ({ kind: 'text', text: 'new ' }))

    store.openSearchResult('other', 0, 8)
    await paste

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 8, revealLine: true })
  })

  it('keeps the caret published by a paste when the tab switch prepares with a stale caret', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    const paste = store.paste('a', 0, async () => ({ kind: 'text', text: 'new ' }))

    store.switchWorkspaceTab(0, 0, () => 0)
    await paste
    store.switchWorkspaceTab(1, 0)

    expect(ready(store).focus).toMatchObject({ nodeId: 'a', cursor: 4 })
  })

  it('cancels a pending switch when the active tab is chosen again before paste completes', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    const paste = store.paste('a', 0, async () => ({ kind: 'text', text: 'X' }))

    store.switchWorkspaceTab(0, 0)
    store.switchWorkspaceTab(1, 0)
    await paste

    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(ready(store).focus.cursor).toBe(1)
  })

  it('abandons a deferred Enter when its target is deleted before the clipboard returns', async () => {
    const { store } = await open({ workspaceTabs: true })
    const paste = store.paste('a', 0, async () => ({ kind: 'text', text: 'late' }))
    store.enter(0)

    store.deleteSelected()
    await paste

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).document.roots).toEqual([document.roots[1]])
  })

  it('keeps the active tab and its pending edit when preparation refuses a switch or close', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    const before = store.getWorkspaceTabs()
    const finish = vi.fn(() => false)
    store.registerPendingEditFinisher(finish)

    store.switchWorkspaceTab(0, 0, () => false)
    const closed = store.closeWorkspaceTab(1, () => false)

    expect(closed).toBe(false)
    expect(store.getWorkspaceTabs()).toBe(before)
    expect(finish).not.toHaveBeenCalled()
  })

  it('does not expand the original branch when duplicating it', async () => {
    const { store } = await open({ workspaceTabs: true })

    expect(store.addOutlineItem('duplicate')).toBe(true)

    expect(store.getVisibleRows().map((row) => row.node.text)).toEqual(['a', 'a', 'Alex is here'])
  })

  it('reuses Archive at index zero when opening it again from notes', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0, 'trash')
    store.moveWorkspaceTab(1, 0)
    store.switchWorkspaceTab(1, 0)

    store.openWorkspaceTab(0, 'trash')

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ trash: true }, {}] })
  })

  it('does not retry a refused tab close after an unrelated paste', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    const prepare = vi.fn(() => false as const)
    const paste = store.paste('a', 0, async () => ({ kind: 'text', text: 'X' }))

    expect(store.closeWorkspaceTab(1, prepare)).toBe(true)
    await paste
    await store.paste('a', 1, async () => ({ kind: 'text', text: 'Y' }))

    expect(prepare).toHaveBeenCalledOnce()
    expect(store.getWorkspaceTabs().tabs).toHaveLength(2)
  })

  it('records the prepared caret on an immediate switch', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    store.selectNode('other', 0)
    const version = ready(store).structuralVersion

    store.switchWorkspaceTab(0, 0, () => 5)
    expect(ready(store).structuralVersion).toBeGreaterThan(version)
    store.switchWorkspaceTab(1, 0)

    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 5 })
  })

  it('publishes a new background tab when a node is starred without changing the selection', async () => {
    const { store } = await open({ workspaceTabs: true })
    const published = vi.fn(() => store.getWorkspaceTabs())
    store.subscribeWorkspaceTabs(published)

    store.toggleStarNode('other')

    expect(published).toHaveLastReturnedWith(
      expect.objectContaining({ active: 1, tabs: [expect.objectContaining({ flag: 'starred' }), expect.anything()] }),
    )
    expect(ready(store).location.selectedNodeId).toBe('a')
  })

  // @requirement PRODUCT.md §27.5
  it('leaves a starred tab with its caret intact when entering a different branch', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    store.enter()
    store.toggleStarNode('a')
    store.selectNode('x', 0)
    await store.flushPersistence()
    const finish = vi.fn(() => false)
    store.registerPendingEditFinisher(finish)
    const read = vi.fn(() => 75)
    store.registerSelectedRowTopReader(read)
    store.search.begin({ nodeId: 'x', offset: 0 })
    store.search.edit('text')
    const version = ready(store).structuralVersion

    store.enter(3, 'b')

    expect(finish).toHaveBeenCalledOnce()
    expect(store.search.session.getSnapshot().visible).toBe(false)
    expect(read).toHaveBeenCalledWith('b')
    expect(ready(store).structuralVersion).toBeGreaterThan(version)
    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ flag: 'starred' }, {}] })
    expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'c' })
    await store.flushPersistence()
    expect(saves.at(-1)?.location).toEqual(ready(store).location)

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus.cursor).toBe(3)
  })

  it('finishes a paste before closing the requested tabs and honors the latest selection', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    store.openWorkspaceTab(0)
    store.openWorkspaceTab(0)
    let release!: (value: { kind: 'text'; text: string }) => void
    const clipboard = new Promise<{ kind: 'text'; text: string }>((resolve) => {
      release = resolve
    })
    const paste = store.paste('a', 0, () => clipboard)

    expect(store.closeWorkspaceTab()).toBe(true)
    expect(store.closeWorkspaceTab(0)).toBe(true)
    store.switchWorkspaceTab(1, 0)
    expect(store.getWorkspaceTabs().tabs.map((tab) => tab.id)).toEqual([0, 1, 2, 3])
    release({ kind: 'text', text: 'X' })
    await paste

    const { tabs, active } = store.getWorkspaceTabs()
    expect(tabs.map((tab) => tab.id)).toEqual([1, 2])
    expect(tabs[active]!.id).toBe(1)
    expect(ready(store).document.roots[0]?.text).toBe('Xa')
  })

  it.each(['move', 'close', 'stay', 'replace'] as const)(
    'settles a clipboard failure before the latest tab choice after %s',
    async (change) => {
      const { store } = await open({ workspaceTabs: true })
      store.openWorkspaceTab(0)
      store.openWorkspaceTab(0)
      let reject!: (error: Error) => void
      const promise = new Promise<never>((_resolve, fail) => {
        reject = fail
      })
      const paste = store.paste('a', 0, () => promise)
      store.switchWorkspaceTab(0, 1)

      if (change === 'move') store.moveWorkspaceTab(0, 1)
      if (change === 'close') store.closeWorkspaceTab(0)
      if (change === 'stay') store.switchWorkspaceTab(2, 1)
      if (change === 'replace') store.switchWorkspaceTab(1, 1)
      reject(new Error('Clipboard unavailable'))
      await expect(paste).rejects.toThrow('Clipboard unavailable')

      const { tabs, active } = store.getWorkspaceTabs()
      expect(tabs[active]!.id).toBe(change === 'move' ? 0 : change === 'replace' ? 1 : 2)
      if (tabs[active]!.id !== 2) expect(tabs.find((tab) => tab.id === 2)?.place?.cursor).toBe(1)
    },
  )

  // @requirement PRODUCT.md §20.14.7
  it('opens Top level beside a starred branch and reuses that tab with its live selection and caret', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 100)
    store.selectNode('a', 0)
    store.toggleStarNode()
    store.selectNode('x', 0)

    store.showRootTab(3)

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{}, {}] })
    store.selectNode('other', 5)
    store.switchWorkspaceTab(0, 5)
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus.cursor).toBe(3)

    store.showRootTab(3)
    store.showRootTab(1)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{}, {}] })
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus.cursor).toBe(5)
  })

  it('opens a tab at the current place and returns each tab to its own place, caret and row position', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 200)
    store.selectNode('x', 0)
    measure(140)

    store.openWorkspaceTab(3)

    expect(store.getWorkspaceTabs().tabs).toHaveLength(2)
    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })

    store.leave()
    store.selectNode('other', 2)
    store.switchWorkspaceTab(0, 2)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 3, returnRowTop: 140 })

    store.switchWorkspaceTab(1, 0)

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 2 })
  })

  it('gives every opened tab its own id', async () => {
    const { store } = await open()

    store.openWorkspaceTab(0)
    store.openWorkspaceTab(0)

    const ids = store.getWorkspaceTabs().tabs.map(({ id }) => id)
    expect(new Set(ids).size).toBe(3)
  })

  it('shares the document and undo history: an edit in one tab shows in the other and undoes there', async () => {
    const { store } = await open()
    store.openWorkspaceTab(0)
    store.selectNode('x', 0)
    store.editText('x', 'edited in tab two')

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).document.roots[0]!.children[1]!.text).toBe('edited in tab two')

    store.undo()

    expect(ready(store).document.roots[0]!.children[1]!.text).toBe('x text')
  })

  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §27.3
  describe.each([true, false])('the Search result command with workspace tabs %s', (workspaceTabs) => {
    it.each([3, undefined])('open a node result with the caret %s', async (cursor) => {
      const { store } = await open({ workspaceTabs })
      store.selectNode('other', 1)

      store.openSearchResult('x', cursor)

      expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
      expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ id: 0 }] })
      expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0 })
    })
  })

  // @requirement PRODUCT.md §20.14
  it('keeps the active tab and preserves the caret only when Search selects the same node', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 200)
    store.selectNode('b', 3)
    measure(140)

    store.openSearchResult('missing', 3)

    expect(store.getWorkspaceTabs().tabs).toHaveLength(1)

    store.openSearchResult('x', 3)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ id: 0 }] })
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0 })

    store.openSearchResult('x', 3)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ id: 0 }] })
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 3 })
  })

  it.each(['toggleMarkNode', 'toggleStarNode'] as const)(
    'keeps the extra ordinary place after %s and reuses ordinary tabs for unopened destinations',
    async (toggle) => {
      const { store } = await open({ workspaceTabs: true })
      store[toggle]()
      store.selectNode('other', 0)
      store.toggleStarNode()
      store.selectNode('a', 0)
      store[toggle]()

      const original = store.getWorkspaceTabs()
      const ids = original.tabs.map((tab) => tab.id)
      expect(original.active).toBe(2)
      expect(original.tabs.map((tab) => tab.flag)).toEqual(['starred', undefined, undefined])

      store.openSearchResult('c')

      expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'c' })
      expect(store.getWorkspaceTabs().active).toBe(2)
      expect(store.getWorkspaceTabs().tabs[1]!.place?.location.currentParentId).toBe('a')

      store.openSearchResult('other')
      store.showRootTab(3)

      const reused = store.getWorkspaceTabs()
      expect(reused.tabs.map((tab) => tab.id)).toEqual(ids)
      expect(reused.active).toBe(1)
      expect(ready(store).location.currentParentId).toBeNull()
      expect(reused.tabs[2]!.place?.location).toEqual({ currentParentId: 'b', selectedNodeId: 'c' })
      expect(reused.tabs[0]!.place?.cursor).toBe(3)
    },
  )

  // @requirement PRODUCT.md §20.14.7
  it('selects a leaf in the tab that has its parent open, and a top-level leaf in the root tab', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 200)
    store.openWorkspaceTab(0)
    store.navigateToRoot()

    store.openSearchResult('x', 0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0 })

    store.openSearchResult('other', 0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
  })

  // @requirement PRODUCT.md §20.14.7
  it('enters a node with children in a new tab beside its marked parent, then reuses the tab that shows it', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 200)
    store.selectNode('a', 0)
    store.toggleMarkNode()

    store.openSearchResult('b', 0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'b' })

    store.switchWorkspaceTab(0, 0)
    store.openSearchResult('b', 0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'b' })

    store.selectNode('c', 2)
    store.openSearchResult('b', 2)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'b' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'b', cursor: 0 })
  })

  // @requirement PRODUCT.md §20.14.7
  it.each([
    ['a Search result', (store: EditorStore) => store.openSearchResult('b', 0)],
    ['Top level', (store: EditorStore) => store.showRootTab(0)],
  ])('marks the rows changed when the ordinary tab navigates to %s', async (_destination, show) => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 100)
    store.selectNode('x', 0)
    const before = ready(store).structuralVersion

    show(store)

    expect(store.getWorkspaceTabs().active).toBe(0)
    expect(ready(store).structuralVersion).toBeGreaterThan(before)
  })

  // @requirement PRODUCT.md §20.14.7
  it.each([false, true])(
    'places the caret on the first match of a result and asks to reveal its line (tabs: %s)',
    async (workspaceTabs) => {
      const { store } = await open({ workspaceTabs })

      store.openSearchResult('other', 0, 8)

      expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
      expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 8, revealLine: true })

      // A result that the query matched only through other text keeps the start of the node.
      store.openSearchResult('x', 8)

      expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0 })
      expect(ready(store).focus.revealLine).toBeUndefined()
    },
  )

  // @requirement PRODUCT.md §20.14.7
  it('moves the caret of an already selected result to its first match and keeps it without one', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openSearchResult('other', 0)

    store.openSearchResult('other', 3, 8)

    expect(store.getWorkspaceTabs().active).toBe(0)
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 8, revealOnlyIfNeeded: true })

    store.openSearchResult('other', 5)

    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 5 })
  })

  // @requirement PRODUCT.md §20.14.7
  it('places the caret on the first match in a reused tab, also when the result is selected there', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 200)
    store.openWorkspaceTab(0)
    store.navigateToRoot()

    store.openSearchResult('x', 0, 2)

    expect(store.getWorkspaceTabs().active).toBe(0)
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 2, revealLine: true })

    store.switchWorkspaceTab(1, 2)
    store.openSearchResult('x', 0, 4)

    expect(store.getWorkspaceTabs().active).toBe(0)
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 4 })
  })

  // @requirement PRODUCT.md §20.14.7
  it('snaps a match that starts inside a visible character to the start of that character', async () => {
    const { store } = await open({
      loaded: {
        version: 7,
        document: { roots: [node('a'), node('accent', [], 'aéb')] },
        location: { currentParentId: null, selectedNodeId: 'a' },
        view: { expandedIds: [] },
      } as PersistedEditorState,
    })

    // The query is the combining accent alone: it starts one unit into the visible character.
    store.openSearchResult('accent', 0, 2)

    expect(ready(store).focus).toMatchObject({ nodeId: 'accent', cursor: 1 })
  })

  // @requirement PRODUCT.md §20.14.7
  it('prefers the unmarked leaf tab over its active parent and the notes place under Archive', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openSearchResult('x')
    store.toggleMarkNode()
    store.switchWorkspaceTab(0, 0)
    store.toggleMarkNode()
    store.switchWorkspaceTab(1, 4)

    store.openSearchResult('x', 0)

    expect(store.getWorkspaceTabs().active).toBe(0)
    expect(ready(store).location).toEqual({ currentParentId: 'x', selectedNodeId: 'x' })
    expect(ready(store).focus.cursor).toBe(4)

    store.openWorkspaceTab(3, 'trash')
    store.openSearchResult('x', 0)

    expect(store.getWorkspaceTabs().active).toBe(0)
    expect(ready(store).location).toEqual({ currentParentId: 'x', selectedNodeId: 'x' })
    expect(ready(store).focus.cursor).toBe(3)
  })

  // @requirement PRODUCT.md §20.14.7
  it('retains the most recent duplicate destination through a save and restart', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    store.openSearchResult('b')
    store.openWorkspaceTab(0)
    store.switchWorkspaceTab(0, 0)
    await store.flushPersistence()
    const restarted = await open({ workspaceTabs: true, loaded: saves.at(-1)! })

    restarted.store.openSearchResult('c')

    expect(restarted.store.getWorkspaceTabs().active).toBe(2)
    expect(ready(restarted.store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'c' })
  })

  // @requirement PRODUCT.md §20.14.7
  it('reuses the most recently left of two tabs that show a result, with the caret that tab kept', async () => {
    const { store } = await open({
      workspaceTabs: true,
      loaded: {
        version: 7,
        document: { roots: [node('a', [node('b', [node('c')], 'branch text')]), node('other')] },
        location: { currentParentId: null, selectedNodeId: 'a' },
        view: { expandedIds: [] },
      },
    })
    store.openWorkspaceTab(0)
    store.openSearchResult('b', 0)
    store.openWorkspaceTab(2)
    store.switchWorkspaceTab(0, 5)

    store.openSearchResult('b', 0)

    expect(store.getWorkspaceTabs().active).toBe(2)
    expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'b' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'b', cursor: 5 })
  })

  // @requirement PRODUCT.md §20.14
  it('saves the selection that Search changes in the active tab, and nothing when it selects the same node', async () => {
    const { store, saves, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 200)
    store.selectNode('b', 0)
    await store.flushPersistence()
    const saved = saves.length

    store.openSearchResult('x', 0)
    await store.flushPersistence()

    expect(saves).toHaveLength(saved + 1)
    expect(saves.at(-1)?.location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })

    store.openSearchResult('x', 0)
    await store.flushPersistence()

    expect(saves).toHaveLength(saved + 1)
  })

  // @requirement PRODUCT.md §20.14
  it('finishes pending edits and opens a Tree result in the active ordinary tab', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 100)
    let finished = 0
    store.registerPendingEditFinisher(() => {
      finished++
      return false
    })

    store.openSearchResult('other', 0)

    expect(finished).toBe(1)
    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ id: 0 }] })
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
  })

  // @requirement PRODUCT.md §20.14.7
  it('restores the viewport of a reused Tree tab before revealing a different result', async () => {
    const rows = Array.from({ length: 60 }, (_, index) => node(`row-${index}`))
    const { store, measure } = await open({
      workspaceTabs: true,
      loaded: {
        version: 7,
        document: { roots: [node('a', [node('b', [node('child')]), ...rows]), node('other')] },
        location: { currentParentId: null, selectedNodeId: 'a' },
        view: { expandedIds: [] },
      },
    })
    enter(store, measure, 'a', 180)
    store.selectNode('row-20', 3)
    store.registerSelectedRowTopReader(
      () => 140,
      () => 480,
    )
    store.openWorkspaceTab(3)
    store.leave()

    store.openSearchResult('row-5', 1)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'row-5' })
    expect(ready(store).focus).toMatchObject({
      nodeId: 'row-5',
      cursor: 0,
      revealOnlyIfNeeded: true,
      restoreViewportTop: 480,
    })
  })

  // @requirement PRODUCT.md §20.14.7
  it('restores no viewport for a reused Tree tab whose scroll position was not a finite number', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.registerSelectedRowTopReader(
      () => 140,
      () => Number.NaN,
    )
    store.openWorkspaceTab(0)
    store.enter()

    store.openSearchResult('other', 0)

    expect(store.getWorkspaceTabs().active).toBe(0)
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).not.toHaveProperty('restoreViewportTop')
  })

  it('copies Back row positions into a new tab and keeps them for each tab', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 300)
    enter(store, measure, 'b', 120)
    store.openWorkspaceTab(0)

    store.leave()

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(ready(store).focus.returnRowTop).toBe(120)

    store.switchWorkspaceTab(0, 0)
    store.leave()

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(ready(store).focus.returnRowTop).toBe(120)

    store.switchWorkspaceTab(1, 0)
    store.leave()

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(ready(store).focus.returnRowTop).toBe(300)
  })

  it('keeps the Back position when a Find subscriber switches tabs again', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 180)
    store.openWorkspaceTab(0)
    enter(store, measure, 'b', 180)
    const unsubscribe = store.search.subscribe(() => {
      unsubscribe()
      store.switchWorkspaceTab(1, 0)
    })

    store.switchWorkspaceTab(0, 0)
    store.leave()

    expect(store.getWorkspaceTabs().active).toBe(0)
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(ready(store).focus.returnRowTop).toBe(180)
  })

  it('keeps the parent with its heading selected when another tab deleted the selected node', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 0)
    store.selectNode('x', 4)
    store.openWorkspaceTab(4)

    expect(store.deleteSelected()).toBe(true)

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'a' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'a', cursor: 0 })
    expect(ready(store).focus.returnRowTop).toBeUndefined()
  })

  it('selects the surviving root when a different tab deletes the saved top-level selection', async () => {
    const { store } = await open()
    store.openWorkspaceTab(0)
    store.deleteSelected()

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 0 })
  })

  // @requirement PRODUCT.md §2.4
  it('moves a selection that a fold made in another tab hides to its nearest displayed ancestor', async () => {
    const { store, measure } = await open()
    store.toggleExpansion('a')
    store.toggleExpansion('b')
    store.selectNode('c', 1)
    measure(90)
    store.openWorkspaceTab(1)
    store.selectNode('other', 0)

    store.toggleExpansion('a')
    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'a', cursor: 0 })
    expect(ready(store).focus.returnRowTop).toBeUndefined()
  })

  it('records no row position for a measurement that is not a finite number', async () => {
    const { store, measure } = await open()
    store.selectNode('other', 2)
    measure(Number.NaN)
    store.openWorkspaceTab(2)

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 2 })
    expect(ready(store).focus.returnRowTop).toBeUndefined()
  })

  // @requirement PRODUCT.md §27.1
  it('returns to a row shown through an open fold, with its caret and row position', async () => {
    const { store, measure } = await open()
    store.toggleExpansion('a')
    store.selectNode('x', 3)
    measure(90)
    store.openWorkspaceTab(3)
    store.selectNode('other', 0)

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 3, returnRowTop: 90 })
  })

  it('shows the top level when another tab deleted the parent', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 0)
    enter(store, measure, 'b', 0)
    store.openWorkspaceTab(0)
    store.leave()

    expect(store.deleteSelected()).toBe(true)

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
  })

  it('closes the active tab to its neighbor, closes another tab in place and keeps the last tab', async () => {
    const { store } = await open()
    store.openWorkspaceTab(0)
    store.selectNode('other', 0)
    store.openWorkspaceTab(0)
    store.switchWorkspaceTab(1, 0)

    expect(store.closeWorkspaceTab()).toBe(true)
    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(ready(store).location.selectedNodeId).toBe('other')

    expect(store.closeWorkspaceTab(0)).toBe(true)
    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{}] })
    expect(ready(store).location.selectedNodeId).toBe('other')

    expect(store.closeWorkspaceTab()).toBe(false)
  })

  // @requirement PRODUCT.md §27.5
  it.each(['starred', 'marked'] as const)(
    'opens a %s node in the background and keeps its tab when cleared',
    async (flag) => {
      const { store } = await open({ workspaceTabs: true })
      const toggle = () => (flag === 'starred' ? store.toggleStarNode() : store.toggleMarkNode())
      const location = ready(store).location

      toggle()

      expect(ready(store).location).toEqual(location)
      expect(store.getWorkspaceTabs()).toMatchObject({
        active: 1,
        tabs: [{ flag, place: { location: { currentParentId: 'a' } } }, { id: 0 }],
      })
      expect(store.closeWorkspaceTab(0)).toBe(false)

      toggle()

      expect(store.getWorkspaceTabs().tabs[0]?.flag).toBeUndefined()
      expect(store.closeWorkspaceTab(0)).toBe(true)
    },
  )

  // @requirement PRODUCT.md §27.2
  // @requirement PRODUCT.md §27.5
  it('finishes pending edits only for a tab change that leaves the active tab', async () => {
    const { store } = await open()
    store.openWorkspaceTab(0)
    store.openWorkspaceTab(0)
    let finished = 0
    store.registerPendingEditFinisher(() => {
      finished++
      return false
    })

    store.switchWorkspaceTab(2, 0)
    store.switchWorkspaceTab(-1, 0)
    store.switchWorkspaceTab(3, 0)
    expect(store.closeWorkspaceTab(3)).toBe(false)
    expect(store.closeWorkspaceTab(0)).toBe(true)

    expect(finished).toBe(0)

    store.switchWorkspaceTab(0, 0)

    expect(finished).toBe(1)

    expect(store.closeWorkspaceTab()).toBe(true)

    expect(finished).toBe(2)
  })

  it.each(['archive', 'root'] as const)('finishes a buffered edit before opening %s', async (target) => {
    const { store } = await open({ workspaceTabs: true })
    store.enter()
    const finish = vi.fn(() => {
      store.editText('b', 'buffered')
      return true
    })
    store.registerPendingEditFinisher(finish)

    if (target === 'root') store.showRootTab(0)
    else store.openWorkspaceTab(0, 'trash')

    expect(finish).toHaveBeenCalledOnce()
    expect(ready(store).document.roots[0]!.children[0]!.text).toBe('buffered')
  })

  it('ends the typing session when the active tab is left, so later typing is another undo step', async () => {
    const { store } = await open()
    store.openWorkspaceTab(0)
    store.editText('a', 'a1')

    store.switchWorkspaceTab(0, 0)
    store.editText('a', 'a12')
    store.closeWorkspaceTab()
    store.editText('a', 'a123')

    store.undo()
    expect(ready(store).document.roots[0]!.text).toBe('a12')
    store.undo()
    expect(ready(store).document.roots[0]!.text).toBe('a1')
  })

  it('notifies tab subscribers only of a changed list, and activation listeners only of another active tab', async () => {
    const { store } = await open()
    store.openWorkspaceTab(0)
    let listed = 0
    let activated = 0
    store.subscribeWorkspaceTabs(() => listed++)
    store.onWorkspaceTabActivation(() => activated++)

    store.moveWorkspaceTab(1, 1)

    expect([listed, activated]).toEqual([0, 0])

    store.moveWorkspaceTab(1, 0)

    expect([listed, activated]).toEqual([1, 0])

    store.switchWorkspaceTab(1, 0)

    expect([listed, activated]).toEqual([2, 1])
  })

  it('saves the location of the active tab', async () => {
    const { store, saves, measure } = await open()
    store.openWorkspaceTab(0)
    enter(store, measure, 'a', 0)

    store.switchWorkspaceTab(0, 0)
    await store.flushPersistence()

    expect(saves.at(-1)?.location).toEqual({ currentParentId: null, selectedNodeId: 'a' })

    store.switchWorkspaceTab(1, 0)
    await store.flushPersistence()

    expect(saves.at(-1)?.location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
  })
})

// @requirement PRODUCT.md §16.1.4
// @requirement PRODUCT.md §27.3
describe('the Tree place recorded', () => {
  const origin = { currentParentId: null, selectedNodeId: 'other' }

  async function showOther() {
    const opened = await open({ workspaceTabs: true })
    opened.store.selectNode('other', 3)
    opened.measure(90)
    return opened
  }

  it('saves the Tree location and row position shown', async () => {
    const { store, saves } = await showOther()

    await store.flushPersistence()

    expect(saves.at(-1)?.location).toEqual(origin)
    expect(saves.at(-1)?.view?.selectedRowTop).toBe(90)
    expect(saves.at(-1)?.view?.workspaceTabs).toBeUndefined()
  })

  it('stores the Tree place in a tab that is left', async () => {
    const { store, saves } = await showOther()

    store.openWorkspaceTab(3)
    await store.flushPersistence()

    expect(saves.at(-1)?.view?.workspaceTabs?.list[0]).toEqual({ location: origin, selectedRowTop: 90 })
  })
})

// @requirement PRODUCT.md §16.1.1
describe('the actions that mark a pending change', () => {
  const places: Document = {
    roots: [
      node('origin', [], 'Alex origin'),
      node('next', [], 'Alex next'),
      node('third', [], 'Alex third'),
      node('folder', [node('inner', [], 'inner text')]),
    ],
  }

  async function show() {
    return open({
      loaded: {
        version: 7,
        document: places,
        location: { currentParentId: null, selectedNodeId: 'origin' },
        view: { expandedIds: [] },
      },
    })
  }

  async function find(store: EditorStore, query: string): Promise<void> {
    store.search.begin(store.searchOrigin(ready(store).focus.cursor))
    store.search.edit(query)
    store.search.confirm()
    await vi.waitFor(() => expect(store.search.getResult()?.destination).toBeDefined())
  }

  const actions = [
    { name: 'select another row', act: (store: EditorStore) => store.moveSelection('down', 0) },
    { name: 'scroll', act: (store: EditorStore) => store.noteViewportChange() },
    { name: 'reveal a Find result', act: (store: EditorStore) => find(store, 'third') },
    {
      name: 'close the folds Find opened',
      // Find keeps a fold that shows the selection open, so the selection moves away first.
      prepare: async (store: EditorStore) => {
        await find(store, 'inner')
        store.selectNode('third', 0)
      },
      act: (store: EditorStore) => store.hideSearch(),
    },
    { name: 'open a Tree Search result', act: (store: EditorStore) => store.openSearchResult('inner') },
  ]

  it.each(actions)('saves once after "$name"', async (action) => {
    const { store, saves } = await show()
    await action.prepare?.(store)
    await store.flushPersistence()
    const before = saves.length

    await action.act(store)
    await store.flushPersistence()

    expect(saves.length - before).toBe(1)
  })
})

function observeWorkspace(store: EditorStore) {
  const observations: Array<{ active: number; selected: string }> = []
  const read = () => {
    const snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') return
    observations.push({ active: store.getWorkspaceTabs().active, selected: snapshot.location.selectedNodeId })
  }
  store.subscribe(read)
  store.subscribeWorkspaceTabs(read)
  return observations
}

// @requirement PRODUCT.md §27.1
describe('the active workspace tab and its place', () => {
  it('publishes the active tab and its place together on open, switch and close', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 0)
    const observations = observeWorkspace(store)
    const expectPlace = (active: number, selected: string) => {
      expect(observations.splice(0)).toEqual([
        { active, selected },
        { active, selected },
      ])
    }

    store.openWorkspaceTab(0)
    expect(observations.splice(0)).toEqual([{ active: 1, selected: 'b' }])
    store.showRootTab(0)
    expectPlace(1, 'a')

    store.switchWorkspaceTab(0, 0)
    expectPlace(0, 'b')

    store.closeWorkspaceTab()
    expectPlace(0, 'a')
  })

  it('publishes a Search destination in the active ordinary tab', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 0)
    const observations = observeWorkspace(store)

    store.openSearchResult('other', 0)

    expect(observations).toEqual([
      { active: 0, selected: 'other' },
      { active: 0, selected: 'other' },
    ])
  })

  it('shows the deletion site when Redo removes the active branch and its parent has no tab', async () => {
    const { store } = await open({
      workspaceTabs: true,
      loaded: {
        version: 7,
        document: {
          roots: [{ ...node('branch'), starred: true }, node('sibling'), { ...node('other'), starred: true }],
        },
        location: { currentParentId: null, selectedNodeId: 'branch' },
        view: { expandedIds: [] },
      },
    })
    store.deleteSelected()
    store.undo()
    store.openSearchResult('branch')
    const rootTab = store.getWorkspaceTabs().tabs.findIndex((tab) => tab.place?.location.currentParentId === null)
    expect(store.closeWorkspaceTab(rootTab)).toBe(true)

    store.redo()

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'sibling' })
    expect(store.getWorkspaceTabs().tabs).toMatchObject([
      { flag: 'starred', place: { location: { currentParentId: 'other' } } },
      {},
    ])
    expect(store.getWorkspaceTabs().active).toBe(1)
  })

  it.each([false, true])('keeps the active place on an outdent unless its source is protected: %s', async (starred) => {
    const { store } = await open({
      workspaceTabs: true,
      loaded: {
        version: 7,
        document: {
          roots: document.roots.map((root) => (starred && root.id === 'a' ? { ...root, starred: true } : root)),
        },
        location: { currentParentId: 'a', selectedNodeId: 'x' },
        view: {
          expandedIds: [],
          workspaceTabs: { active: 0, list: [{}, { location: { currentParentId: null, selectedNodeId: 'other' } }] },
        },
      },
    })

    store.shiftNodeVisual('out', 'x', 'x')

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'x' })
    const tabs = store.getWorkspaceTabs()
    expect(tabs.active).toBe(starred ? 1 : 0)
    expect(tabs.tabs).toHaveLength(2)
    expect(tabs.tabs[1 - tabs.active]!.place?.location.currentParentId).toBe(starred ? 'a' : null)
  })

  it('keeps the current tab when Undo reveals a change in another branch', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.selectNode('x', 0)
    store.editText('x', 'x edited')
    store.endTextSession()

    store.undo()

    expect(store.getWorkspaceTabs().tabs).toHaveLength(1)
    expect(ready(store).location.currentParentId).toBe('a')
    expect(ready(store).document.roots[0]!.children[1]!.text).toBe('x text')
  })
})

const savedTabs = (saves: readonly PersistedEditorState[]) => saves.at(-1)?.view?.workspaceTabs

// @requirement PRODUCT.md §16.1.4
// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.5
describe('workspace tabs across a restart', () => {
  it('first publishes the restored active tab with its place already installed', async () => {
    const first = await open({ workspaceTabs: true })
    enter(first.store, first.measure, 'a', 0)
    first.store.openWorkspaceTab(0)
    first.store.showRootTab(0)
    first.store.selectNode('other', 0)
    await first.store.flushPersistence()
    let observations: ReturnType<typeof observeWorkspace> = []

    await open({
      workspaceTabs: true,
      loaded: first.saves.at(-1)!,
      beforeInitialize: (store) => (observations = observeWorkspace(store)),
    })

    const restored = { active: 1, selected: 'other' }
    expect(observations).toEqual([restored, restored])
  })

  it('saves the tabs and the active tab and reopens them, each tab at its own place', async () => {
    const first = await open({ workspaceTabs: true })
    enter(first.store, first.measure, 'a', 200)
    first.store.selectNode('x', 3)
    first.measure(140)
    first.store.openWorkspaceTab(3)
    first.store.leave()
    first.store.selectNode('other', 2)

    await first.store.flushPersistence()

    const saved = first.saves.at(-1)!
    expect(saved.location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(savedTabs(first.saves)).toEqual({
      active: 1,
      list: [{ location: { currentParentId: 'a', selectedNodeId: 'x' }, selectedRowTop: 140 }, {}],
    })

    const { store, saves } = await open({ workspaceTabs: true, loaded: saved })
    // Reopening the tabs is not a change to save.
    await store.flushPersistence()

    expect(saves).toHaveLength(0)
    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 0 })

    // The caret starts at the start of the text, and the row returns to where it sat.
    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0, returnRowTop: 140 })

    // Back positions are not saved, so going back from the restored tab finds none, and new tab ids follow
    // the restored ones.
    store.leave()

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus.cursor).toBe(0)

    store.openWorkspaceTab(0)

    expect(store.getWorkspaceTabs().tabs.map(({ id }) => id)).toEqual([0, 1, 2])
  })

  it('saves every change of the tab list by the next ordinary save, with no write of its own', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    const top = { currentParentId: null, selectedNodeId: 'a' }
    const changes: Array<[string, () => void, PersistedWorkspaceTabs | undefined]> = [
      ['open', () => store.openWorkspaceTab(0), { active: 1, list: [{ location: top, selectedRowTop: 0 }, {}] }],
      ['move', () => store.moveWorkspaceTab(0, 1), { active: 0, list: [{}, { location: top, selectedRowTop: 0 }] }],
      ['close an inactive tab', () => store.closeWorkspaceTab(1), undefined],
    ]
    await store.flushPersistence()

    for (const [name, change, expected] of changes) {
      const before = saves.length
      change()
      await Promise.resolve()

      expect(saves, name).toHaveLength(before)

      await store.flushPersistence()

      expect(saves, name).toHaveLength(before + 1)
      expect(savedTabs(saves), name).toEqual(expected)
    }
  })

  it('opens one tab and saves no tabs on a host without workspace tabs', async () => {
    const loaded: PersistedEditorState = {
      version: 7,
      document,
      location: { currentParentId: null, selectedNodeId: 'a' },
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 0,
          list: [{}, { location: { currentParentId: 'a', selectedNodeId: 'b' } }],
        },
      },
    }

    const { store, saves } = await open({ loaded })

    expect(store.getWorkspaceTabs().tabs).toHaveLength(1)

    store.selectNode('other', 0)
    await store.flushPersistence()

    expect(saves.at(-1)?.view).not.toHaveProperty('workspaceTabs')
  })
})

// @requirement PRODUCT.md §27.4
describe('the tab column width across a restart', () => {
  it('saves a dragged width by the next ordinary save, with no write of its own, and reopens with it', async () => {
    const first = await open({ workspaceTabs: true })
    await first.store.flushPersistence()
    const before = first.saves.length

    first.store.setTabColumnWidth(260)
    await Promise.resolve()

    expect(first.saves).toHaveLength(before)

    await first.store.flushPersistence()

    expect(first.saves).toHaveLength(before + 1)
    expect(first.saves.at(-1)?.view?.tabColumnWidth).toBe(260)

    // The same width again, or one of another shape, is no change.
    first.store.setTabColumnWidth(260)
    first.store.setTabColumnWidth(Number.NaN)
    first.store.setTabColumnWidth(-5)
    await first.store.flushPersistence()

    expect(first.saves).toHaveLength(before + 1)

    const { store, saves } = await open({ workspaceTabs: true, loaded: first.saves.at(-1)! })
    // Reopening with the width is not a change to save.
    await store.flushPersistence()

    expect(saves).toHaveLength(0)
    expect(store.getTabColumnWidth()).toBe(260)
  })

  it('keeps and saves no width on a host without workspace tabs', async () => {
    const loaded: PersistedEditorState = {
      version: 7,
      document,
      location: { currentParentId: null, selectedNodeId: 'a' },
      view: { expandedIds: [], tabColumnWidth: 260 },
    }

    const { store, saves } = await open({ loaded })
    store.setTabColumnWidth(300)

    expect(store.getTabColumnWidth()).toBeUndefined()

    store.selectNode('other', 0)
    await store.flushPersistence()

    expect(saves.at(-1)?.view).not.toHaveProperty('tabColumnWidth')
  })
})

// @requirement PRODUCT.md §27.4
describe('the hidden tab column across a restart', () => {
  it('notifies only its own subscribers and saves the choice by the next ordinary save', async () => {
    const first = await open({ workspaceTabs: true })
    await first.store.flushPersistence()
    const before = first.saves.length
    const column = vi.fn()
    const tabs = vi.fn()
    first.store.subscribeTabColumn(column)
    first.store.subscribeWorkspaceTabs(tabs)

    first.store.toggleTabColumn()
    await Promise.resolve()

    expect(first.store.isTabColumnHidden()).toBe(true)
    expect(column).toHaveBeenCalledOnce()
    expect(tabs).not.toHaveBeenCalled()
    expect(first.saves).toHaveLength(before)

    await first.store.flushPersistence()

    expect(first.saves).toHaveLength(before + 1)
    expect(first.saves.at(-1)?.view?.tabColumnHidden).toBe(true)

    const second = await open({ workspaceTabs: true, loaded: first.saves.at(-1)! })
    // Reopening with the column hidden is not a change to save.
    await second.store.flushPersistence()

    expect(second.saves).toHaveLength(0)
    expect(second.store.isTabColumnHidden()).toBe(true)

    second.store.openWorkspaceTab(0)

    expect(second.store.isTabColumnHidden()).toBe(true)

    second.store.toggleTabColumn()
    await second.store.flushPersistence()

    expect(second.store.isTabColumnHidden()).toBe(false)
    expect(second.saves.at(-1)?.view).not.toHaveProperty('tabColumnHidden')
  })

  it('keeps and saves no hidden column on a host without workspace tabs', async () => {
    const loaded: PersistedEditorState = {
      version: 7,
      document,
      location: { currentParentId: null, selectedNodeId: 'a' },
      view: { expandedIds: [], tabColumnHidden: true },
    }
    const column = vi.fn()

    const { store, saves } = await open({ loaded })
    store.subscribeTabColumn(column)
    store.toggleTabColumn()

    expect(store.isTabColumnHidden()).toBe(false)
    expect(column).not.toHaveBeenCalled()

    store.selectNode('other', 0)
    await store.flushPersistence()

    expect(saves.at(-1)?.view).not.toHaveProperty('tabColumnHidden')
  })
})
