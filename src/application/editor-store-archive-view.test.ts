import { describe, expect, it, vi } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import { createOutlineStore } from './read-only-outline'
import { MAX_DOCUMENT_DEPTH, type Document, type PersistedEditorState, type TreeNode } from '../domain/document'

const node = (id: string, children: TreeNode[] = [], text = id): TreeNode => ({ id, text, children })

// a > b > c; a > x; other.
const document: Document = {
  roots: [node('a', [node('b', [node('c')]), node('x', [], 'x text')]), node('other', [], 'Alex is here')],
}

async function open({
  readOnly = false,
  loaded = {
    version: 7,
    document,
    location: { currentParentId: null, selectedNodeId: 'a' },
    view: { expandedIds: [] },
  } as PersistedEditorState,
}: {
  readOnly?: boolean
  loaded?: PersistedEditorState
} = {}): Promise<{
  store: EditorStore
  saves: PersistedEditorState[]
  cleanups: string[][]
  measure: (top: number) => void
}> {
  const saves: PersistedEditorState[] = []
  const cleanups: string[][] = []
  const services: EditorServices = {
    readOnly,
    load: async () => loaded,
    save: async (state) => {
      saves.push(JSON.parse(JSON.stringify(state)) as PersistedEditorState)
    },
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async (referencedIds) => {
      cleanups.push([...referencedIds].sort())
    },
  }
  let ids = 0
  const store = new EditorStore(services, () => `new-${ids++}`)
  await store.initialize()
  let top = 0
  store.registerSelectedRowTopReader(() => top)
  return { store, saves, cleanups, measure: (value) => (top = value) }
}

const ready = (store: EditorStore): ReadySnapshot => store.getSnapshot() as ReadySnapshot

function enter(store: EditorStore, measure: (top: number) => void, nodeId: string, top: number): void {
  store.selectNode(nodeId, 0)
  measure(top)
  store.enter()
}

/** Archive as the renderer shows it: the deleted branches in a separate outline. */
function archiveOutline(store: EditorStore) {
  const outline = createOutlineStore()
  outline.showDeletedNodes(ready(store).document.trash, true)
  return outline
}

// @requirement PRODUCT.md §27.6
describe('Archive cuts', () => {
  it('retains a cut after a refused put and distinguishes a later deletion of the same node', async () => {
    const { store } = await open()
    const nodes = store.deleteSiblingRange(1)!
    const source = { nodes, sourceIds: ['a'] }
    let tooDeep = node('leaf')
    for (let level = 0; level < MAX_DOCUMENT_DEPTH; level += 1) tooDeep = node(`level-${level}`, [tooDeep])

    expect(store.pasteNodeForest('other', 'after', { ...source, nodes: [...nodes, tooDeep] })).toBe(false)
    expect(ready(store).document.trash).toEqual(nodes)

    store.undo()
    store.selectNode('a', 0)
    store.deleteSelected()
    expect(store.pasteNodeForest('other', 'before', source)).toBe(true)

    expect(ready(store).document.trash).toEqual(nodes)
    expect(ready(store).document.roots[0]!.id).not.toBe('a')
  })

  it.each(['p', 'P'] as const)('completes a cut only once when Visual %s replaces a branch', async (command) => {
    const { store } = await open()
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
    const { store } = await open()
    store.deleteSelected()
    store.openArchive(0)
    const roots = ready(store).document.trash!
    const outline = archiveOutline(store)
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

  it('cuts only while Archive is shown, rejects stale views and keeps the notes place', async () => {
    const { store, saves } = await open()
    store.deleteSelected()
    const roots = ready(store).document.trash!
    const outline = archiveOutline(store)
    outline.enter(0)
    outline.selectNode('a', 0)

    expect(store.deleteFromTrash(ready(outline), 1)).toBeUndefined()
    store.openArchive(0)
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
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(saves.at(-1)?.document.trash).toEqual([node('a')])

    store.closeArchive()
    outline.selectNode('a', 0)

    expect(store.deleteFromTrash(ready(outline), 1)).toBeUndefined()
  })

  // @requirement PRODUCT.md §17
  it('requests attachment cleanup after a cut removes an image from Archive', async () => {
    const image: TreeNode = { ...node('picture'), attachment: { id: 'image', mimeType: 'image/png' } }
    const { store, cleanups } = await open({
      loaded: {
        version: 9,
        document: { ...document, trash: [image] },
        location: { currentParentId: null, selectedNodeId: 'a' },
        view: { expandedIds: [] },
      } as PersistedEditorState,
    })
    await store.flushPersistence()
    cleanups.length = 0
    store.openArchive(0)

    expect(store.deleteFromTrash(ready(archiveOutline(store)), 1)).toEqual([image])
    await store.flushPersistence()

    // Undo can still restore the image, so the cleanup keeps it.
    expect(cleanups).toEqual([['image']])
  })

  // @requirement PRODUCT.md §17
  it('keeps the images a register can still paste until the register is released', async () => {
    const image: TreeNode = { ...node('picture'), attachment: { id: 'image', mimeType: 'image/png' } }
    const { store, cleanups } = await open()
    await store.flushPersistence()
    const release = store.registerAttachmentSources(() => [undefined, { nodes: [image], sourceIds: ['picture'] }])

    store.deleteSelected()
    await store.flushPersistence()
    const held = cleanups.at(-1)
    release()
    store.deleteSelected()
    await store.flushPersistence()

    expect(held).toEqual(['image'])
    expect(cleanups.at(-1)).toEqual([])
  })

  it('refuses to cut a deleted root while Archive is not shown', async () => {
    const { store } = await open()
    store.deleteSelected()
    const trash = ready(store).document.trash
    const outline = archiveOutline(store)
    outline.selectNode('a', 0)

    expect(store.deleteFromTrash(ready(outline), 1)).toBeUndefined()
    expect(ready(store).document.trash).toBe(trash)
  })

  it('keeps every deleted root when the cut rows inside one root equal the number of roots', async () => {
    const trash = [node('p', [node('q'), node('r')]), node('s')]
    const { store } = await open({
      loaded: {
        version: 9,
        document: { ...document, trash },
        location: { currentParentId: null, selectedNodeId: 'a' },
        view: { expandedIds: [] },
      } as PersistedEditorState,
    })
    store.openArchive(0)
    const outline = archiveOutline(store)
    outline.selectNode('p', 0)
    outline.enter()
    outline.selectNode('q', 0)

    expect(store.deleteFromTrash(ready(outline), 2)?.map(({ id }) => id)).toEqual(['q', 'r'])
    expect(ready(store).document.trash).toEqual([node('p'), node('s')])
  })

  it('removes empty rows with Backspace without adding them to Archive', async () => {
    const emptyParent = node('empty-parent', [node('kid', [], 'Kid')], '')
    const { store } = await open({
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

  it('neither saves nor cleans up attachments from a read-only store', async () => {
    const { store, saves, cleanups } = await open({ readOnly: true })

    store.selectNode('other', 0)
    store.toggleExpansion('a')
    await store.flushPersistence()

    expect(saves).toEqual([])
    expect(cleanups).toEqual([])
  })

  it('deletes nothing and opens no Archive view in a read-only store', async () => {
    const { store } = await open({ readOnly: true })
    const views = vi.fn()
    store.subscribeWorkspaceView(views)

    expect(store.deleteSiblingRange(1)).toBeUndefined()
    store.openArchive(0)

    expect(store.isArchiveOpen()).toBe(false)
    expect(store.wasArchiveOpened()).toBe(false)
    expect(views).not.toHaveBeenCalled()
    expect(ready(store).document).toEqual(document)
  })
})

// @requirement PRODUCT.md §27.6
describe('Archive in the main view', () => {
  it('keeps the notes place, caret and row position while Archive is shown', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 200)
    store.selectNode('x', 0)
    measure(140)
    const before = ready(store)

    store.openArchive(3)

    expect(store.isArchiveOpen()).toBe(true)
    expect(store.wasArchiveOpened()).toBe(true)
    expect(ready(store)).toBe(before)

    store.closeArchive()

    expect(store.isArchiveOpen()).toBe(false)
    expect(store.wasArchiveOpened()).toBe(true)
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 3, returnRowTop: 140 })
  })

  it('keeps the Back row positions across a visit to Archive', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 300)
    enter(store, measure, 'b', 120)

    store.openArchive(0)
    store.closeArchive()
    store.leave()

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(ready(store).focus.returnRowTop).toBe(120)

    store.leave()

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(ready(store).focus.returnRowTop).toBe(300)
  })

  it('records no row position for a measurement that is not a finite number', async () => {
    const { store, measure } = await open()
    store.selectNode('other', 2)
    measure(Number.NaN)

    store.openArchive(2)
    store.closeArchive()

    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 2 })
    expect(ready(store).focus.returnRowTop).toBeUndefined()
  })

  it('opens Archive once and closes it only while it is shown', async () => {
    const { store } = await open()
    const views = vi.fn()
    store.subscribeWorkspaceView(views)
    const before = ready(store)

    store.closeArchive()

    expect(views).not.toHaveBeenCalled()
    expect(ready(store)).toBe(before)

    store.openArchive(0)
    store.openArchive(0)

    expect(views).toHaveBeenCalledOnce()
  })

  it.each(['open Archive', 'leave Archive', 'leave Archive for the notes Top level'] as const)(
    'ends the Insert session before it goes to %s',
    async (target) => {
      const { store } = await open()
      store.enter()
      if (target !== 'open Archive') store.openArchive(0)
      const shown = store.isArchiveOpen()
      const end = vi.fn(() => store.isArchiveOpen())
      store.registerInsertSessionEnd(end)

      if (target === 'open Archive') store.openArchive(0)
      else if (target === 'leave Archive') store.closeArchive()
      else store.showNotesRoot(0)

      expect(end).toHaveBeenCalledOnce()
      expect(end).toHaveReturnedWith(shown)
      expect(store.isArchiveOpen()).toBe(!shown)
    },
  )

  it('ends the typing session when Archive opens, so later typing is another undo step', async () => {
    const { store } = await open()
    store.editText('a', 'a1')

    store.openArchive(0)
    store.closeArchive()
    store.editText('a', 'a12')

    store.undo()

    expect(ready(store).document.roots[0]!.text).toBe('a1')
  })

  it('tells the editor about each change of view, so Vim can end its mode', async () => {
    const { store } = await open()
    const activated = vi.fn()
    const views = vi.fn()
    store.onViewActivation(activated)
    store.subscribeWorkspaceView(views)

    store.showNotesRoot(0)

    expect([activated.mock.calls.length, views.mock.calls.length]).toEqual([0, 0])

    store.openArchive(0)

    expect([activated.mock.calls.length, views.mock.calls.length]).toEqual([1, 1])

    store.closeArchive()

    expect([activated.mock.calls.length, views.mock.calls.length]).toEqual([2, 2])

    store.openArchive(0)
    store.openSearchResult('x', 0)

    expect([activated.mock.calls.length, views.mock.calls.length]).toEqual([4, 4])
  })

  it('tells a listener nothing more about the view after it unsubscribes', async () => {
    const { store } = await open()
    const activated = vi.fn()
    const views = vi.fn()
    const stopActivated = store.onViewActivation(activated)
    const stopViews = store.subscribeWorkspaceView(views)
    store.openArchive(0)

    stopActivated()
    stopViews()
    store.closeArchive()

    expect(activated).toHaveBeenCalledOnce()
    expect(views).toHaveBeenCalledOnce()
  })

  it('publishes the notes place before the view change when Archive closes', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 0)
    const observations: Array<{ archive: boolean; selected: string }> = []
    const read = () =>
      observations.push({ archive: store.isArchiveOpen(), selected: ready(store).location.selectedNodeId })
    store.subscribe(read)
    store.subscribeWorkspaceView(read)

    store.openArchive(0)

    expect(observations.splice(0)).toEqual([{ archive: true, selected: 'b' }])

    store.closeArchive()

    expect(observations.splice(0)).toEqual([
      { archive: false, selected: 'b' },
      { archive: false, selected: 'b' },
    ])
  })
})

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §27.6
describe('the notes Top level', () => {
  it('goes to the notes top level from Archive with the Back row position', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 100)
    store.selectNode('x', 0)
    store.openArchive(0)

    store.showNotesRoot(0)

    expect(store.isArchiveOpen()).toBe(false)
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(ready(store).focus.returnRowTop).toBe(100)
  })

  it('returns to the kept top-level place, with its caret, from Archive', async () => {
    const { store } = await open()
    store.selectNode('other', 0)
    store.openArchive(5)

    store.showNotesRoot(0)

    expect(store.isArchiveOpen()).toBe(false)
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 5 })
  })

  it('in the notes goes to the top level as the breadcrumb does', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 100)
    store.selectNode('x', 0)
    const before = ready(store).structuralVersion

    store.showNotesRoot(0)

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(ready(store).focus.returnRowTop).toBe(100)
    expect(ready(store).structuralVersion).toBeGreaterThan(before)
  })
})

// @requirement PRODUCT.md §10
// @requirement PRODUCT.md §27.6
describe('Undo and Redo while Archive is shown', () => {
  it('stays in Archive for a change confined to deleted branches', async () => {
    const { store } = await open()
    store.deleteSelected()
    const roots = ready(store).document.trash!
    store.openArchive(0)
    const outline = archiveOutline(store)
    outline.enter(0)
    outline.selectNode('b', 0)
    expect(store.deleteFromTrash(ready(outline), 1)).toEqual([roots[0]!.children[0]])
    const cut = ready(store).document.trash
    const location = ready(store).location

    store.undo()

    expect(store.isArchiveOpen()).toBe(true)
    expect(ready(store).document.trash).toBe(roots)
    expect(ready(store).location).toEqual(location)

    store.redo()

    expect(store.isArchiveOpen()).toBe(true)
    expect(ready(store).document.trash).toEqual(cut)
  })

  it('leaves Archive and shows a change involving the notes there', async () => {
    const { store, saves } = await open()
    expect(store.deleteSelected()).toBe(true)
    store.openArchive(0)

    store.undo()

    expect(store.isArchiveOpen()).toBe(false)
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(ready(store).document.trash).toBeUndefined()

    store.openArchive(0)
    store.redo()
    await store.flushPersistence()

    expect(store.isArchiveOpen()).toBe(false)
    expect(ready(store).document.roots).toEqual([document.roots[1]])
    expect(saves.at(-1)?.document.trash).toEqual([document.roots[0]])
  })

  it('shows an edit in another branch in the notes', async () => {
    const { store } = await open()
    store.selectNode('x', 0)
    store.editText('x', 'x edited')
    store.endTextSession()
    store.openArchive(0)

    store.undo()

    expect(store.isArchiveOpen()).toBe(false)
    expect(ready(store).location.currentParentId).toBe('a')
    expect(ready(store).document.roots[0]!.children[1]!.text).toBe('x text')
  })
})

describe('Search results in the main view', () => {
  it.each([false, true])('opens a leaf in its parent (read-only: %s)', async (readOnly) => {
    const { store } = await open({ readOnly })
    store.selectNode('other', 1)

    store.openSearchResult('x', 3)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0 })
  })

  it('opens a node with children as the current parent', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 100)
    store.selectNode('x', 0)
    const before = ready(store).structuralVersion

    store.openSearchResult('b', 0)

    expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'b' })
    expect(ready(store).structuralVersion).toBeGreaterThan(before)
  })

  it('keeps the node the notes show as their current parent, with the caret', async () => {
    const loaded = {
      version: 7,
      document,
      location: { currentParentId: 'x', selectedNodeId: 'x' },
      view: { expandedIds: [] },
    } as PersistedEditorState
    const notes = await open({ loaded })
    const readOnly = await open({ readOnly: true, loaded })

    notes.store.openSearchResult('x', 4)
    readOnly.store.openSearchResult('x', 4)

    expect(ready(notes.store).location).toEqual({ currentParentId: 'x', selectedNodeId: 'x' })
    expect(ready(notes.store).focus.cursor).toBe(4)
    expect(ready(readOnly.store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
  })

  it('returns from Archive to the notes for a live result, with the caret on the first match', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 100)
    store.openArchive(0)

    store.openSearchResult('x', 0, 2)

    expect(store.isArchiveOpen()).toBe(false)
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 2, revealLine: true })

    store.leave()

    expect(ready(store).focus.returnRowTop).toBe(100)
  })

  it('keeps the current parent and preserves the caret only when Search selects the same node', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 200)
    store.selectNode('b', 3)

    store.openSearchResult('missing', 3)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })

    store.openSearchResult('x', 3)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0, revealOnlyIfNeeded: true })

    store.openSearchResult('x', 3)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 3 })
  })

  it.each([false, true])(
    'places the caret on the first match of a result and asks to reveal its line (read-only: %s)',
    async (readOnly) => {
      const { store } = await open({ readOnly })

      store.openSearchResult('other', 0, 8)

      expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
      expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 8, revealLine: true })

      // A result that the query matched only through other text keeps the start of the node.
      store.openSearchResult('x', 8)

      expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0 })
      expect(ready(store).focus.revealLine).toBeUndefined()
    },
  )

  it('moves the caret of an already selected result to its first match and keeps it without one', async () => {
    const { store } = await open()
    store.openSearchResult('other', 0)

    store.openSearchResult('other', 3, 8)

    expect(ready(store).focus).toMatchObject({
      nodeId: 'other',
      cursor: 8,
      revealOnlyIfNeeded: true,
      revealLine: true,
    })

    store.openSearchResult('other', 5)

    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 5, revealOnlyIfNeeded: true })
    expect(ready(store).focus.revealLine).toBeUndefined()
  })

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

  it('saves the selection that Search changes, and nothing when it selects the same node', async () => {
    const { store, saves, measure } = await open()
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

  it('ends the Insert session before it opens a result', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 100)
    const end = vi.fn()
    store.registerInsertSessionEnd(end)

    store.openSearchResult('other', 0)

    expect(end).toHaveBeenCalledOnce()
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
  })
})

// @requirement PRODUCT.md §27.6
describe('navigation during a cut or paste', () => {
  it.each(['enter', 'leave', 'root', 'search', 'archive'] as const)(
    'waits for a paste before navigating by %s',
    async (action) => {
      const { store } = await open()
      store.enter()
      store.selectNode('x', 0)
      const paste = store.paste('x', 0, async () => ({ kind: 'text', text: 'new ' }))

      if (action === 'enter') store.enter(0, 'b')
      if (action === 'leave') store.leave(0)
      if (action === 'root') store.showNotesRoot(0)
      if (action === 'search') store.openSearchResult('c', 0)
      if (action === 'archive') store.openArchive(0)

      expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
      expect(store.isArchiveOpen()).toBe(false)
      await paste

      expect(ready(store).document.roots[0]!.children[1]!.text).toBe('new x text')
      if (action === 'archive') {
        expect(store.isArchiveOpen()).toBe(true)
        store.closeArchive()
        expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 4 })
      } else if (action === 'enter' || action === 'search') {
        expect(ready(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'c' })
      } else {
        expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
      }
    },
  )

  it('keeps the caret given with a deferred Archive request when the paste does not move the caret', async () => {
    const { store } = await open()
    store.enter()
    store.selectNode('x', 0)
    const paste = store.paste('x', 0, async () => ({ kind: 'text', text: '' }))

    store.openArchive(3)
    await paste
    store.closeArchive()

    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 3 })
  })

  it('waits for a paste before it leaves Archive', async () => {
    const { store } = await open()
    store.openArchive(0)
    const paste = store.paste('a', 0, async () => ({ kind: 'text', text: 'X' }))

    store.closeArchive()

    expect(store.isArchiveOpen()).toBe(true)

    await paste

    expect(store.isArchiveOpen()).toBe(false)
  })

  it('waits for a paste before the house button leaves Archive for the top level', async () => {
    const { store } = await open()
    store.openArchive(0)
    const paste = store.paste('a', 0, async () => ({ kind: 'text', text: 'X' }))

    store.showNotesRoot(0)

    expect(store.isArchiveOpen()).toBe(true)

    await paste

    expect(store.isArchiveOpen()).toBe(false)
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
  })

  // @requirement PRODUCT.md §20.14.7
  it('carries the first match through a Search result that waits for a paste', async () => {
    const { store } = await open()
    store.enter()
    store.selectNode('x', 0)
    const paste = store.paste('x', 0, async () => ({ kind: 'text', text: 'new ' }))

    store.openSearchResult('other', 0, 8)
    await paste

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 8, revealLine: true })
  })

  it('abandons a deferred Enter when its target is deleted before the clipboard returns', async () => {
    const { store } = await open()
    const paste = store.paste('a', 0, async () => ({ kind: 'text', text: 'late' }))
    store.enter(0)

    store.deleteSelected()
    await paste

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).document.roots).toEqual([document.roots[1]])
  })

  it('does not expand the original branch when duplicating it', async () => {
    const { store } = await open()

    expect(store.addOutlineItem('duplicate')).toBe(true)

    expect(store.getVisibleRows().map((row) => row.node.text)).toEqual(['a', 'a', 'Alex is here'])
  })
})

// @requirement PRODUCT.md §16.1.4
// @requirement PRODUCT.md §27.6
describe('the place saved', () => {
  it('saves the Tree location and row position shown, and no tabs', async () => {
    const { store, saves, measure } = await open()
    store.selectNode('other', 3)
    measure(90)

    await store.flushPersistence()

    expect(saves.at(-1)?.location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(saves.at(-1)?.view?.selectedRowTop).toBe(90)
    expect(saves.at(-1)?.view).not.toHaveProperty('workspaceTabs')
  })

  it('saves the notes place while Archive is shown, and a launch opens the notes', async () => {
    const { store, saves, measure } = await open()
    enter(store, measure, 'a', 0)
    store.selectNode('x', 2)
    store.openArchive(2)

    store.noteViewportChange()
    await store.flushPersistence()

    const saved = saves.at(-1)!
    expect(saved.location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(saved.view).not.toHaveProperty('workspaceTabs')

    const restarted = await open({ loaded: saved })

    expect(restarted.store.isArchiveOpen()).toBe(false)
    expect(restarted.store.wasArchiveOpened()).toBe(false)
    expect(ready(restarted.store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
  })

  it('saves the row position of the notes place kept while Archive is shown', async () => {
    const { store, saves, measure } = await open()
    store.selectNode('other', 3)
    measure(46)
    store.openArchive(3)
    measure(Number.NaN)

    store.noteViewportChange()
    await store.flushPersistence()

    expect(saves.at(-1)?.view?.selectedRowTop).toBe(46)
  })

  it('opens old notes with saved tabs, including an active Archive tab, at the saved place', async () => {
    const loaded = {
      version: 7,
      document,
      location: { currentParentId: 'a', selectedNodeId: 'x' },
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 1,
          list: [{ location: { currentParentId: null, selectedNodeId: 'other' } }, { trash: true }],
        },
      },
    } as unknown as PersistedEditorState

    const { store, saves } = await open({ loaded })
    store.selectNode('b', 0)
    await store.flushPersistence()

    expect(store.isArchiveOpen()).toBe(false)
    expect(saves.at(-1)?.location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(saves.at(-1)?.view).not.toHaveProperty('workspaceTabs')
  })

  it('opens old notes with a saved sidebar width and hidden choice and saves neither again', async () => {
    const loaded = {
      version: 7,
      document,
      location: { currentParentId: 'a', selectedNodeId: 'x' },
      view: { expandedIds: [], selectedRowTop: 12, tabColumnWidth: 260, tabColumnHidden: true },
    } as unknown as PersistedEditorState

    const { store, saves } = await open({ loaded })
    store.selectNode('b', 0)
    await store.flushPersistence()

    expect(saves.at(-1)?.location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(saves.at(-1)?.view).not.toHaveProperty('tabColumnWidth')
    expect(saves.at(-1)?.view).not.toHaveProperty('tabColumnHidden')
  })

  // @requirement PRODUCT.md §16.1.1
  it.each([
    ['select another row', (store: EditorStore) => store.moveSelection('down', 0)],
    ['scroll', (store: EditorStore) => store.noteViewportChange()],
    ['open a Search result', (store: EditorStore) => store.openSearchResult('x')],
    ['leave Archive', (store: EditorStore) => store.closeArchive()],
  ])('saves once after "%s"', async (name, act) => {
    const { store, saves } = await open()
    if (name === 'leave Archive') store.openArchive(0)
    await store.flushPersistence()
    const before = saves.length

    act(store)
    await store.flushPersistence()

    expect(saves.length - before).toBe(1)
  })

  it('saves nothing for opening Archive alone', async () => {
    const { store, saves } = await open()
    await store.flushPersistence()
    const before = saves.length

    store.openArchive(0)
    await store.flushPersistence()

    expect(saves).toHaveLength(before)
  })
})
