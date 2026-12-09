import { describe, expect, it, vi } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import type { Document, PersistedEditorState, PersistedWorkspaceTabs, TreeNode } from '../domain/document'
import { dayNumberOf, type DayNumber } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import { HISTORY_LIMIT } from './editor-history'

const node = (id: string, children: TreeNode[] = [], text = id): TreeNode => ({ id, text, children })

const day = dayNumberOf({ year: 2026, month: 12, day: 3 })

// a > b > c; a > x; other mentions the keyword Alex.
const document: Document = {
  roots: [node('a', [node('b', [node('c')]), node('x', [], 'x text')]), node('other', [], 'Alex is here')],
  agendaDays: [node(agendaDayId(day), [node('note')], '2026-12-03')],
  keywords: ['Alex'],
}

async function open({
  workspaceTabs = false,
  loaded = {
    version: 8,
    document,
    location: { currentParentId: null, selectedNodeId: 'a' },
    view: { expandedIds: [] },
  } as PersistedEditorState,
  today: launchDay = day,
  beforeInitialize,
}: {
  workspaceTabs?: boolean
  loaded?: PersistedEditorState
  today?: DayNumber
  beforeInitialize?: (store: EditorStore) => void
} = {}): Promise<{
  store: EditorStore
  saves: PersistedEditorState[]
  measure: (top: number) => void
  setToday: (value: DayNumber) => void
}> {
  const saves: PersistedEditorState[] = []
  let today = launchDay
  const services: EditorServices = {
    workspaceTabs,
    today: () => today,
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
  return { store, saves, measure: (value) => (top = value), setToday: (value) => (today = value) }
}

const ready = (store: EditorStore): ReadySnapshot => store.getSnapshot() as ReadySnapshot

function enter(store: EditorStore, measure: (top: number) => void, nodeId: string, top: number): void {
  store.selectNode(nodeId, 0)
  measure(top)
  store.enter()
}

// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.3
describe('workspace tabs in the editor', () => {
  // @requirement PRODUCT.md §20.14.7
  it('opens Top level beside a focused branch and reuses that tab with its live selection and caret', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 100)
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

  // @requirement PRODUCT.md §20.14.7
  it('chooses the existing Top level tab instead of a more recent keyword tab with a root origin', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.selectNode('other', 4)
    store.openKeywordSearchResult('alex', 4)
    store.showAgendaTab(0)

    store.showRootTab(0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ id: 0 }, { id: 1 }, { id: 2 }] })
    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).agendaNotebook).toBeUndefined()
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus.cursor).toBe(4)
  })

  // @requirement PRODUCT.md §20.14.7
  it('opens Top level when an open keyword view lost the branch it was opened from', async () => {
    const { store, measure } = await open({
      workspaceTabs: true,
      loaded: {
        version: 8,
        document: {
          roots: [node('project', [node('child', [], 'Ask Alex')], 'Alex project'), node('other', [], 'Alex is here')],
          keywords: ['Alex'],
        },
        location: { currentParentId: null, selectedNodeId: 'project' },
        view: { expandedIds: [] },
      },
    })
    enter(store, measure, 'project', 120)
    store.openKeyword('alex', 0)
    expect(ready(store).keywordView?.origin.location.currentParentId).toBe('project')
    store.selectNode('project', 0)
    expect(store.deleteSelected()).toBe(true)

    store.showRootTab(0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{}, {}] })
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).keywordView).toBeUndefined()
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
  // @requirement PRODUCT.md §20.16.3
  // @requirement PRODUCT.md §27.3
  describe.each([true, false])('the Search result commands with workspace tabs %s', (workspaceTabs) => {
    it.each([3, undefined])('open a node result with the caret %s', async (cursor) => {
      const { store } = await open({ workspaceTabs })
      store.selectNode('other', 1)

      store.openSearchResult('x', cursor)

      expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
      expect(store.getWorkspaceTabs().tabs).toHaveLength(workspaceTabs ? 2 : 1)
      if (!workspaceTabs) return

      store.switchWorkspaceTab(0, 0)

      // The tab that Search left records the caret the renderer supplied, or else the last focus caret.
      expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: cursor ?? 1 })
    })

    it.each([3, undefined])('open a keyword result with the caret %s', async (cursor) => {
      const { store } = await open({ workspaceTabs })
      store.selectNode('other', 1)

      store.openKeywordSearchResult('alex', cursor)

      expect(ready(store).keywordView).toMatchObject({
        key: 'alex',
        origin: { location: { currentParentId: null, selectedNodeId: 'other' }, cursor: cursor ?? 1 },
      })
      expect(ready(store).keywordView?.keepInWorkspaceTab === true).toBe(workspaceTabs)
      expect(store.getWorkspaceTabs().tabs).toHaveLength(workspaceTabs ? 2 : 1)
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
  it('enters a node with children in a new tab beside its open parent, then reuses the tab that shows it', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 200)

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
  it('finishes pending edits and opens a Tree result in a new tab, not in a keyword tab whose origin shows it', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    store.openKeywordSearchResult('alex', 0)
    store.switchWorkspaceTab(0, 0)
    enter(store, measure, 'a', 100)
    let finished = 0
    store.registerPendingEditFinisher(() => {
      finished++
      return false
    })

    store.openSearchResult('other', 0)

    expect(finished).toBe(1)
    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 2 }, { id: 1 }] })
    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
  })

  // @requirement PRODUCT.md §20.14.7
  it('restores the viewport of a reused Tree tab before revealing a different result', async () => {
    const rows = Array.from({ length: 60 }, (_, index) => node(`row-${index}`))
    const { store, measure } = await open({
      workspaceTabs: true,
      loaded: {
        version: 8,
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

  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §27.1
  it('reuses a Search keyword tab with its live caret and saves its Tree origin with the keyword', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    store.openKeywordSearchResult('alex', 1)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).keywordView?.label).toBe('Alex')
    expect(ready(store).location.selectedNodeId).toBe('other')

    store.switchWorkspaceTab(0, 4)
    await store.flushPersistence()

    expect(saves.at(-1)?.view?.workspaceTabs?.list[1]).toEqual({
      location: { currentParentId: null, selectedNodeId: 'a' },
      keyword: 'Alex',
    })

    store.openKeywordSearchResult('alex', 1)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).keywordView?.label).toBe('Alex')
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 4 })
  })

  // @requirement PRODUCT.md §20.14.7
  it('keeps a reused keyword view that was first opened in place', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    store.openKeyword('alex')

    store.openKeywordSearchResult('alex', 2)
    store.switchWorkspaceTab(0, 2)
    store.openKeywordSearchResult('alex')

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).keywordView?.label).toBe('Alex')
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 2 })
  })

  // @requirement PRODUCT.md §20.16.4
  it.each(['active', 'inactive'])(
    'restores a deleted member after leaving a keyword tab (%s when deleted)',
    async (tab) => {
      const { store } = await open({ workspaceTabs: true })
      store.openKeywordSearchResult('alex')
      store.editText('other', 'No keyword here')
      if (tab === 'inactive') {
        store.switchWorkspaceTab(0, 0)
        store.selectNode('other', 0)
      }

      expect(store.deleteSelected()).toBe(true)
      if (tab === 'active') store.switchWorkspaceTab(0, 0)
      store.switchWorkspaceTab(1, 0)
      store.undo()

      expect(ready(store).keywordView?.label).toBe('Alex')
      expect(store.getVisibleRows().map(({ node }) => node.id)).toContain('other')
    },
  )

  it('drops inactive keyword members once history can no longer restore them', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openKeywordSearchResult('alex')
    store.switchWorkspaceTab(0, 0)
    store.selectNode('other', 0)
    expect(store.deleteSelected()).toBe(true)

    for (let edit = 0; edit < HISTORY_LIMIT; edit++) {
      store.editText('a', `Edit ${edit}`)
      store.endTextSession()
    }
    store.switchWorkspaceTab(1, 0)

    expect(ready(store).keywordView?.members.has('other')).toBe(false)
  })

  it('remembers a new match listed after returning to its keyword tab', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openKeywordSearchResult('alex')
    store.switchWorkspaceTab(0, 0)
    store.editText('a', 'Alex branch')
    store.switchWorkspaceTab(1, 0)
    expect(store.getVisibleRows().map(({ node }) => node.id)).toEqual(['a', 'other'])

    store.switchWorkspaceTab(0, 0)
    store.editText('a', 'Ordinary branch')
    store.switchWorkspaceTab(1, 0)

    expect(store.getVisibleRows().map(({ node }) => node.id)).toEqual(['a', 'other'])
  })

  // @requirement PRODUCT.md §27.1
  it('returns to a keyword tab at its row, with the caret inside the text and the row position it had', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    store.openKeywordSearchResult('alex')
    measure(140)

    store.switchWorkspaceTab(0, 9)
    store.editText('other', 'Alex')
    store.switchWorkspaceTab(1, 0)

    expect(ready(store).keywordView).toMatchObject({ label: 'Alex', headingSelected: false })
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 4, returnRowTop: 140 })
  })

  // @requirement PRODUCT.md §27.1
  it.each([
    { rows: 'another row', headingSelected: false },
    { rows: 'no row', headingSelected: true },
  ])(
    'returns to a keyword tab whose selected row another tab deleted, with $rows left',
    async ({ rows, headingSelected }) => {
      const { store, measure } = await open({ workspaceTabs: true })
      if (rows === 'another row') store.editText('a', 'Alex branch')
      store.openKeywordSearchResult('alex')
      store.selectNode('other', 5)
      measure(140)
      store.switchWorkspaceTab(0, 5)
      store.selectNode('other', 0)
      store.deleteSelected()

      store.switchWorkspaceTab(1, 0)

      expect(ready(store).keywordView).toMatchObject({ label: 'Alex', headingSelected })
      expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
      expect(ready(store).focus).toMatchObject({ nodeId: 'a', cursor: 0 })
      expect(ready(store).focus.returnRowTop).toBeUndefined()
    },
  )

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
    store.openWorkspaceTab(0)
    enter(store, measure, 'a', 180)
    const unsubscribe = store.search.subscribe(() => {
      unsubscribe()
      store.switchWorkspaceTab(1, 0)
    })

    store.switchWorkspaceTab(0, 0)
    store.leave()

    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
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

  // @requirement PRODUCT.md §2.4
  it('closes Agenda to the nearest displayed ancestor when a fold made in another tab hides its Tree origin', async () => {
    const { store } = await open()
    store.toggleExpansion('a')
    store.selectNode('x', 2)
    store.openAgenda()
    store.openWorkspaceTab(0)
    store.closeAgenda()
    store.toggleExpansion('a')
    store.switchWorkspaceTab(0, 0)

    store.closeAgenda()

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'a', cursor: 0 })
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
  it('keeps a pinned tab open, active or not, until it is unpinned', async () => {
    const { store } = await open()
    store.openWorkspaceTab(0)
    store.openWorkspaceTab(0)
    let notified = 0
    store.subscribeWorkspaceTabs(() => notified++)
    const editorPublished = vi.fn()
    store.subscribe(editorPublished)

    store.toggleWorkspaceTabPin(0)
    store.toggleWorkspaceTabPin()

    expect(notified).toBe(2)
    // A change of the list alone keeps the editor snapshot.
    expect(editorPublished).not.toHaveBeenCalled()
    expect(store.getWorkspaceTabs().tabs.map((tab) => tab.pinned === true)).toEqual([true, false, true])
    expect(store.closeWorkspaceTab()).toBe(false)
    expect(store.closeWorkspaceTab(0)).toBe(false)
    expect(store.getWorkspaceTabs()).toMatchObject({ active: 2, tabs: [{}, {}, {}] })

    store.toggleWorkspaceTabPin()

    expect(store.closeWorkspaceTab()).toBe(true)
    expect(store.getWorkspaceTabs().tabs.map((tab) => tab.pinned === true)).toEqual([true, false])
  })

  // @requirement PRODUCT.md §27.5
  it('keeps the pin of a tab through leaving and entering it, and does not pin a tab opened from it', async () => {
    const { store } = await open()
    store.toggleWorkspaceTabPin()

    store.openWorkspaceTab(0)
    store.switchWorkspaceTab(0, 0)

    expect(store.getWorkspaceTabs().tabs.map((tab) => tab.pinned === true)).toEqual([true, false])
    expect(store.getWorkspaceTabs().active).toBe(0)

    store.toggleWorkspaceTabPin(5)

    expect(store.getWorkspaceTabs().tabs.map((tab) => tab.pinned === true)).toEqual([true, false])
  })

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
    store.toggleWorkspaceTabPin()
    expect(store.closeWorkspaceTab()).toBe(false)
    store.toggleWorkspaceTabPin()
    expect(store.closeWorkspaceTab(0)).toBe(true)

    expect(finished).toBe(0)

    store.switchWorkspaceTab(0, 0)

    expect(finished).toBe(1)

    expect(store.closeWorkspaceTab()).toBe(true)

    expect(finished).toBe(2)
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

    store.toggleWorkspaceTabPin(5)
    store.moveWorkspaceTab(1, 1)

    expect([listed, activated]).toEqual([0, 0])

    store.moveWorkspaceTab(1, 0)
    store.toggleWorkspaceTabPin()

    expect([listed, activated]).toEqual([2, 0])

    store.switchWorkspaceTab(1, 0)

    expect([listed, activated]).toEqual([3, 1])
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

    // A tab in Agenda saves the Tree origin of its Agenda.
    store.switchWorkspaceTab(0, 0)
    store.openAgenda()
    store.switchWorkspaceTab(1, 0)
    await store.flushPersistence()
    store.switchWorkspaceTab(0, 0)
    await store.flushPersistence()

    expect(ready(store).agendaNotebook).toBeDefined()
    expect(saves.at(-1)?.location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
  })

  it('stores a keyword view as its Tree origin when the tab is left', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 0)
    store.selectNode('x', 2)
    expect(store.openKeyword('alex', 2)).toBe(true)
    store.openWorkspaceTab(0)

    expect(ready(store).keywordView).toBeDefined()

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 2 })
  })

  // @requirement PRODUCT.md §23.1
  it('returns to Agenda at the shown day with the current Today', async () => {
    const { store, setToday } = await open()
    store.openAgenda()
    store.openWorkspaceTab(0)
    store.closeAgenda()
    setToday(day + 1)

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).agendaNotebook).toMatchObject({ day, today: day + 1 })
    expect(ready(store).location.currentParentId).toBe(agendaDayId(day))
  })

  // @requirement PRODUCT.md §23.1
  it('selects the date heading when Undo in another tab removed the Agenda note the tab showed', async () => {
    const { store } = await open()
    store.openAgenda()
    store.selectNotebookDay(day + 1)
    expect(store.createNotebookChild()).toBe(true)
    const created = ready(store).location.selectedNodeId
    store.openWorkspaceTab(0)

    store.undo()
    store.switchWorkspaceTab(0, 0)

    expect(ready(store).document.agendaDays?.some(({ id }) => id === agendaDayId(day + 1))).toBe(false)
    expect(created).not.toBe(agendaDayId(day + 1))
    expect(ready(store).agendaNotebook).toMatchObject({
      day: day + 1,
      headingSelected: true,
      focusedCollapsed: false,
    })
    expect(ready(store).location.selectedNodeId).not.toBe(created)
  })
})

// @requirement PRODUCT.md §16.1
// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §27.3
describe('the Tree place recorded from each presentation', () => {
  const presentations = ['Tree', 'Agenda', 'keyword view'] as const
  const origin = { currentParentId: null, selectedNodeId: 'other' }

  // 'other' mentions Alex, so a keyword view opened there lists it first and selects it.
  async function showFrom(presentation: (typeof presentations)[number]) {
    const opened = await open({ workspaceTabs: true })
    opened.store.selectNode('other', 3)
    opened.measure(40)
    if (presentation === 'Agenda') opened.store.openAgenda()
    if (presentation === 'keyword view') opened.store.openKeyword('alex', 3)
    opened.measure(90)
    return opened
  }

  it.each(presentations)('saves the Tree location and row position shown before %s', async (presentation) => {
    const { store, saves } = await showFrom(presentation)

    store.toggleWorkspaceTabPin()
    await store.flushPersistence()

    expect(saves.at(-1)?.location).toEqual(origin)
    expect(saves.at(-1)?.view?.selectedRowTop).toBe(presentation === 'Tree' ? 90 : 40)
    expect(saves.at(-1)?.view?.workspaceTabs?.list).toEqual([
      { pinned: true, ...(presentation === 'Agenda' ? { agenda: true } : {}) },
    ])
  })

  it.each(presentations)('stores the Tree origin of %s in a tab that is left', async (presentation) => {
    const { store, saves } = await showFrom(presentation)

    store.openWorkspaceTab(3)
    await store.flushPersistence()

    expect(saves.at(-1)?.view?.workspaceTabs?.list[0]).toEqual({
      location: origin,
      ...(presentation === 'Tree' ? { selectedRowTop: 90 } : {}),
      ...(presentation === 'Agenda' ? { agenda: true } : {}),
    })
  })

  it('records the keyword view location once its origin is gone', async () => {
    const { store, saves } = await showFrom('keyword view')
    expect(store.deleteSelected()).toBe(true)
    const shown = ready(store).location

    store.openWorkspaceTab(0)
    await store.flushPersistence()

    expect(shown).not.toEqual(origin)
    expect(saves.at(-1)?.location).toEqual(shown)
    expect(saves.at(-1)?.view?.workspaceTabs?.list[0]).toEqual({ location: shown })
  })
})

// @requirement PRODUCT.md §16.1
// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §23.1
describe('the actions that mark a pending change in each presentation', () => {
  // The view of Alex lists origin, next and third. Find for "third" has a match in every presentation.
  const places: Document = {
    roots: [
      node('origin', [], 'Alex origin'),
      node('next', [], 'Alex next'),
      node('third', [], 'Alex third'),
      node('folder', [node('inner', [], 'inner text')]),
    ],
    agendaDays: [node(agendaDayId(day), [node('note', [], 'third note')], '2026-12-03')],
    keywords: ['Alex'],
  }
  const presentations = ['Tree', 'Agenda', 'keyword view', 'keyword view without its origin'] as const

  async function show(presentation: (typeof presentations)[number]) {
    const opened = await open({
      loaded: {
        version: 8,
        document: places,
        location: { currentParentId: null, selectedNodeId: 'origin' },
        view: { expandedIds: [] },
      },
    })
    if (presentation === 'Agenda') opened.store.openAgenda()
    if (presentation !== 'Tree' && presentation !== 'Agenda') opened.store.openKeyword('alex', 0)
    // Deleting the selected origin row leaves the view on the next listed row.
    if (presentation === 'keyword view without its origin') expect(opened.store.deleteSelected()).toBe(true)
    return opened
  }

  async function find(store: EditorStore, query: string): Promise<void> {
    store.search.begin(store.searchOrigin(ready(store).focus.cursor))
    store.search.edit(query)
    store.search.confirm()
    await vi.waitFor(() => expect(store.search.getResult()?.destination).toBeDefined())
  }

  // Saves after each action, in the order of `presentations`. A save records a keyword view's own
  // selection only once its origin is gone; the row position is measured only in Tree.
  const actions = [
    { name: 'select another row', act: (store: EditorStore) => store.moveSelection('down', 0), saves: [1, 0, 0, 1] },
    { name: 'scroll', act: (store: EditorStore) => store.noteViewportChange(), saves: [1, 0, 0, 0] },
    { name: 'reveal a Find result', act: (store: EditorStore) => find(store, 'third'), saves: [1, 0, 0, 1] },
    {
      name: 'close the folds Find opened',
      // Find opens the Tree fold around "inner" and the folded Agenda day; a keyword view has no folds to
      // open. Find keeps a fold that shows the selection open, so the selection moves away first.
      prepare: async (store: EditorStore, presentation: string) => {
        if (presentation === 'Agenda') store.toggleNotebookDay(day)
        await find(store, presentation === 'Tree' ? 'inner' : 'third')
        if (presentation === 'Tree') store.selectNode('third', 0)
        if (presentation === 'Agenda') store.moveSelection('up', 0)
      },
      act: (store: EditorStore) => store.hideSearch(),
      saves: [1, 0, 0, 0],
    },
    {
      name: 'open a Tree Search result',
      act: (store: EditorStore) => store.openSearchResult('inner'),
      saves: [1, 1, 1, 1],
    },
    {
      name: 'open an Agenda Search result',
      act: (store: EditorStore) => store.openSearchResult('note'),
      saves: [0, 0, 0, 0],
    },
  ]

  it.each(actions)('saves after "$name" only where it changes the saved place', async (action) => {
    const saved: number[] = []

    for (const presentation of presentations) {
      const { store, saves } = await show(presentation)
      await action.prepare?.(store, presentation)
      await store.flushPersistence()
      const before = saves.length

      await action.act(store)
      await store.flushPersistence()

      saved.push(saves.length - before)
    }

    expect(saved).toEqual(action.saves)
  })
})

const agendaTabs = (store: EditorStore): number[] =>
  store
    .getWorkspaceTabs()
    .tabs.flatMap(({ place }, index) =>
      (index === store.getWorkspaceTabs().active ? ready(store).agendaNotebook : place?.agendaNotebook) === undefined
        ? []
        : [index],
    )

function observeWorkspace(store: EditorStore) {
  const observations: Array<{ active: number; agenda: number[]; selected: string }> = []
  const read = () => {
    const snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') return
    observations.push({
      active: store.getWorkspaceTabs().active,
      agenda: agendaTabs(store),
      selected: snapshot.location.selectedNodeId,
    })
  }
  store.subscribe(read)
  store.subscribeWorkspaceTabs(read)
  return observations
}

// @requirement PRODUCT.md §23.1
// @requirement PRODUCT.md §27.1
describe('Agenda in its own workspace tab', () => {
  it('publishes the active tab and its place together on open, switch and close', async () => {
    const { store } = await open({ workspaceTabs: true })
    const observations = observeWorkspace(store)
    const heading = agendaDayId(day)
    const expectPlace = (active: number, agenda: number[], selected: string) => {
      expect(observations.splice(0)).toEqual([
        { active, agenda, selected },
        { active, agenda, selected },
      ])
    }

    store.showAgendaTab(0)
    expectPlace(1, [1], heading)

    store.openWorkspaceTab(0)
    expectPlace(2, [1], 'a')

    store.showAgendaTab(0)
    expectPlace(1, [1], heading)

    store.closeWorkspaceTab()
    expectPlace(1, [], 'a')
  })

  it('publishes a new Search tab at its destination, never at the place it left', async () => {
    const { store } = await open({ workspaceTabs: true })
    const observations = observeWorkspace(store)

    store.openSearchResult('note', 0)

    expect(observations).toEqual([
      { active: 1, agenda: [1], selected: 'note' },
      { active: 1, agenda: [1], selected: 'note' },
    ])
  })

  it.each(['Search', 'Undo'])(
    'finishes %s in the existing Agenda tab before a subscriber can leave it',
    async (action) => {
      const { store } = await open({ workspaceTabs: true })
      store.showAgendaTab(0)
      if (action === 'Undo') {
        store.selectNode('note', 0)
        store.editText('note', 'changed')
        store.endTextSession()
      }
      store.selectNotebookDay(day + 1)
      store.showTreeTab(0)
      const unsubscribe = store.subscribeWorkspaceTabs(() => {
        unsubscribe()
        store.switchWorkspaceTab(0, 0)
      })

      if (action === 'Search') store.openSearchResult('note', 0)
      else store.undo(0)

      expect(store.getWorkspaceTabs().active).toBe(0)
      expect(agendaTabs(store)).toEqual([1])
      expect(store.getWorkspaceTabs().tabs[1]?.place?.location.selectedNodeId).toBe('note')
      expect(ready(store).document.agendaDays?.[0]?.children[0]?.text).toBe('note')
    },
  )

  it('opens Agenda in a new tab and returns to that tab as the user left it', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 0)
    store.selectNode('x', 2)

    store.showAgendaTab(2)

    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(agendaTabs(store)).toEqual([1])
    expect(ready(store).agendaNotebook).toMatchObject({
      day,
      mode: 'week',
      headingSelected: true,
      origin: { location: { currentParentId: 'a', selectedNodeId: 'x' }, cursor: 2 },
    })

    store.selectNotebookDay(day + 1)
    store.showTreeTab(0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{}, {}] })
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 2 })

    store.showAgendaTab(2)

    expect(store.getWorkspaceTabs().tabs).toHaveLength(2)
    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(ready(store).agendaNotebook).toMatchObject({ day: day + 1 })
  })

  it('returns from Agenda to the most recently active Tree tab', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    store.selectNode('other', 1)
    store.showAgendaTab(1)
    store.switchWorkspaceTab(0, 0)
    store.showAgendaTab(0)

    expect(store.getWorkspaceTabs().active).toBe(2)

    store.showTreeTab(0)

    expect(store.getWorkspaceTabs().active).toBe(0)

    store.switchWorkspaceTab(1, 0)
    store.switchWorkspaceTab(2, 0)
    store.showTreeTab(0)

    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(ready(store).location.selectedNodeId).toBe('other')
  })

  it('finishes pending edits in the Tree tab before Show Agenda opens the Agenda tab', async () => {
    const { store } = await open({ workspaceTabs: true })
    const tabsAtFinish: number[] = []
    store.registerPendingEditFinisher(() => {
      tabsAtFinish.push(store.getWorkspaceTabs().tabs.length)
      return false
    })

    store.showAgendaTab(0)

    expect(tabsAtFinish[0]).toBe(1)
  })

  it('keeps the active Tree tab for Show Tree', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openWorkspaceTab(0)
    store.selectNode('other', 0)

    store.showTreeTab(0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{}, {}] })
    expect(ready(store).location.selectedNodeId).toBe('other')
  })

  it('returns the only tab from Agenda to its Tree origin in place', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 0)
    store.selectNode('x', 2)
    store.showAgendaTab(2)
    store.closeWorkspaceTab(0)

    store.showTreeTab(0)

    expect(store.getWorkspaceTabs().tabs).toHaveLength(1)
    expect(ready(store).agendaNotebook).toBeUndefined()
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
  })

  it('opens a Tree tab at the Agenda origin from the Agenda tab', async () => {
    const { store, measure } = await open({ workspaceTabs: true })
    enter(store, measure, 'a', 0)
    store.selectNode('x', 2)
    store.showAgendaTab(2)
    store.selectNotebookDay(day + 1)

    store.openWorkspaceTab(0)

    expect(store.getWorkspaceTabs().active).toBe(2)
    expect(agendaTabs(store)).toEqual([1])
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 2 })

    store.switchWorkspaceTab(1, 0)

    expect(ready(store).agendaNotebook).toMatchObject({ day: day + 1 })
  })

  // @requirement PRODUCT.md §20.14
  it('opens an Agenda Search result in the tab that shows Agenda and a Tree result in a new tab', async () => {
    const { store } = await open({ workspaceTabs: true })

    store.openSearchResult('note', 0)

    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(agendaTabs(store)).toEqual([1])

    store.openSearchResult('note', 2)

    expect(store.getWorkspaceTabs().tabs).toHaveLength(2)
    expect(ready(store).focus).toMatchObject({ nodeId: 'note', cursor: 2 })

    store.openSearchResult('x', 0)

    expect(store.getWorkspaceTabs().active).toBe(2)
    expect(ready(store).agendaNotebook).toBeUndefined()
    expect(ready(store).location.selectedNodeId).toBe('x')

    store.openSearchResult('note', 0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{}, {}, {}] })
    expect(agendaTabs(store)).toEqual([1])
    expect(ready(store).location.selectedNodeId).toBe('note')
  })

  // @requirement PRODUCT.md §23.1
  it('returns from Agenda to the most recent tab even when that tab shows a keyword', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.openKeywordSearchResult('alex')
    store.showAgendaTab(0)
    store.closeWorkspaceTab(0)

    store.showTreeTab(0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 0, tabs: [{ id: 1 }, { id: 2 }] })
    expect(ready(store).keywordView?.label).toBe('Alex')
    expect(agendaTabs(store)).toEqual([1])
  })

  // @requirement PRODUCT.md §20.14.7
  it('selects a leaf in the open Agenda day while its date heading is selected, and enters a branch of that day', async () => {
    const { store } = await open({
      workspaceTabs: true,
      loaded: {
        version: 8,
        document: {
          ...document,
          agendaDays: [node(agendaDayId(day), [node('branch', [node('child')]), node('leaf')], '2026-12-03')],
        },
        location: { currentParentId: null, selectedNodeId: 'a' },
        view: { expandedIds: [] },
      },
    })
    store.showAgendaTab(0)
    store.selectNotebookDay(day, 'day')
    const weekReturn = ready(store).agendaNotebook?.returnToWeek
    expect(weekReturn).toBeDefined()

    store.openSearchResult('leaf', 0)

    expect(ready(store).location).toEqual({ currentParentId: agendaDayId(day), selectedNodeId: 'leaf' })
    expect(ready(store).agendaNotebook).toMatchObject({ headingSelected: false, returnToWeek: weekReturn })

    store.openSearchResult('branch', 0)

    expect(store.getWorkspaceTabs().tabs).toHaveLength(2)
    expect(ready(store).location).toEqual({ currentParentId: 'branch', selectedNodeId: 'branch' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'branch', cursor: 0 })
    expect(ready(store).agendaNotebook).toMatchObject({ headingSelected: false, returnToWeek: weekReturn })

    store.openSearchResult('leaf', 0)

    expect(ready(store).location).toEqual({ currentParentId: agendaDayId(day), selectedNodeId: 'leaf' })
    expect(ready(store).agendaNotebook).toMatchObject({ headingSelected: false, returnToWeek: weekReturn })
  })

  // @requirement PRODUCT.md §20.14
  it.each(['the week', 'its folded day'])('opens an Agenda Search result as an open day from %s', async (from) => {
    const { store } = await open({ workspaceTabs: true })
    store.showAgendaTab(0)
    if (from === 'the week') store.selectNode('note', 2)
    else {
      store.selectNotebookDay(day, 'day')
      store.toggleNotebookDay(day)
    }

    store.openSearchResult('note', 0)

    expect(ready(store).agendaNotebook).toMatchObject({ day, mode: 'day', headingSelected: false })
    expect(ready(store).agendaNotebook?.focusedCollapsed).not.toBe(true)
    expect(ready(store).location).toEqual({ currentParentId: agendaDayId(day), selectedNodeId: 'note' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'note', cursor: 0 })
  })

  // @requirement PRODUCT.md §20.14
  it('opens a Tree Search result from a Tree tab in a new tab while another tab shows Agenda', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.showAgendaTab(0)
    store.showTreeTab(0)
    store.selectNode('other', 0)

    store.openSearchResult('x', 5)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{}, {}, {}] })
    expect(agendaTabs(store)).toEqual([2])
    expect(ready(store).location.selectedNodeId).toBe('x')

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 5 })
  })

  // @requirement PRODUCT.md §27.3
  it('reveals an Agenda change undone in a Tree tab in the Agenda tab, or in a new one', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.showAgendaTab(0)
    store.selectNotebookDay(day + 1)
    expect(store.createNotebookChild()).toBe(true)
    store.selectNotebookDay(day + 2)
    store.showTreeTab(0)
    store.selectNode('other', 3)

    store.undo()

    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(agendaTabs(store)).toEqual([1])
    expect(ready(store).agendaNotebook).toMatchObject({ day: day + 1, mode: 'week', headingSelected: true })

    store.switchWorkspaceTab(0, 3)

    expect(ready(store).location.selectedNodeId).toBe('other')

    store.closeWorkspaceTab(1)
    store.redo()

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{}, {}] })
    expect(agendaTabs(store)).toEqual([1])
    expect(ready(store).agendaNotebook).toMatchObject({ day: day + 1 })
  })

  it('closes Find and selects the restored note when Undo in a Tree tab reveals an Agenda edit', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.showAgendaTab(0)
    const origin = ready(store).agendaNotebook!.origin
    store.selectNode('note', 0)
    store.editText('note', 'note edited')
    store.endTextSession()
    store.showTreeTab(0)
    store.search.begin({ nodeId: 'a', offset: 0 })
    store.search.edit('Alex')
    store.search.confirm()
    expect(store.search.session.getSnapshot().visible).toBe(true)

    store.undo()

    expect(store.getWorkspaceTabs().active).toBe(1)
    expect(agendaTabs(store)).toEqual([1])
    expect(store.search.session.getSnapshot().visible).toBe(false)
    expect(ready(store).agendaNotebook).toMatchObject({ day, mode: 'week', headingSelected: false, origin })
    expect(ready(store).location.selectedNodeId).toBe('note')
    expect(ready(store).document.agendaDays![0]!.children[0]!.text).toBe('note')
  })

  it('keeps the live caret of the Tree tab that Undo or Redo leaves for Agenda', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.showAgendaTab(0)
    store.selectNode('note', 0)
    store.editText('note', 'note edited')
    store.endTextSession()
    store.showTreeTab(0)
    store.selectNode('other', 0)

    store.undo(4)
    store.showTreeTab(0)

    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 4 })

    store.closeWorkspaceTab(1)
    store.redo(2)

    expect(agendaTabs(store)).toEqual([1])

    store.showTreeTab(0)

    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 2 })
  })

  it('opens no tab for Undo that a Tree tab reveals in Tree', async () => {
    const { store } = await open({ workspaceTabs: true })
    store.selectNode('x', 0)
    store.editText('x', 'x edited')
    store.endTextSession()

    store.undo()

    expect(store.getWorkspaceTabs().tabs).toHaveLength(1)
    expect(ready(store).agendaNotebook).toBeUndefined()
    expect(ready(store).document.roots[0]!.children[1]!.text).toBe('x text')
  })

  it('keeps Agenda in place for Undo on hosts without workspace tabs', async () => {
    const { store } = await open()
    store.openAgenda()
    store.selectNotebookDay(day + 1)
    expect(store.createNotebookChild()).toBe(true)
    store.closeAgenda()

    store.undo()

    expect(store.getWorkspaceTabs().tabs).toHaveLength(1)
    expect(ready(store).agendaNotebook).toMatchObject({ day: day + 1 })
  })
})

const savedTabs = (saves: readonly PersistedEditorState[]) => saves.at(-1)?.view?.workspaceTabs

// @requirement PRODUCT.md §16.1
// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.5
describe('workspace tabs across a restart', () => {
  it('first publishes the restored active tab with its Agenda place already installed', async () => {
    const first = await open({ workspaceTabs: true })
    first.store.showAgendaTab(0)
    await first.store.flushPersistence()
    let observations: ReturnType<typeof observeWorkspace> = []

    await open({
      workspaceTabs: true,
      loaded: first.saves.at(-1)!,
      beforeInitialize: (store) => (observations = observeWorkspace(store)),
    })

    const restored = { active: 1, agenda: [1], selected: agendaDayId(day) }
    expect(observations).toEqual([restored, restored])
  })

  it('saves the tabs, the active tab and pins and reopens them, each tab at its own place', async () => {
    const first = await open({ workspaceTabs: true })
    enter(first.store, first.measure, 'a', 200)
    first.store.selectNode('x', 3)
    first.measure(140)
    first.store.openWorkspaceTab(3)
    first.store.leave()
    first.store.selectNode('other', 2)
    first.store.toggleWorkspaceTabPin()

    await first.store.flushPersistence()

    const saved = first.saves.at(-1)!
    expect(saved.location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(savedTabs(first.saves)).toEqual({
      active: 1,
      list: [{ location: { currentParentId: 'a', selectedNodeId: 'x' }, selectedRowTop: 140 }, { pinned: true }],
    })

    const { store, saves } = await open({ workspaceTabs: true, loaded: saved })
    // Reopening the tabs is not a change to save.
    await store.flushPersistence()

    expect(saves).toHaveLength(0)
    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1, pinned: true }] })
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 0 })

    // The caret starts at the start of the text, and the row returns to where it sat.
    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0, returnRowTop: 140 })
    expect(store.closeWorkspaceTab(1)).toBe(false)

    // Back positions are not saved, so going back from the restored tab finds none, and new tab ids follow
    // the restored ones.
    store.leave()

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(ready(store).focus.returnRowTop).toBeUndefined()

    store.openWorkspaceTab(0)

    expect(store.getWorkspaceTabs().tabs.map(({ id }) => id)).toEqual([0, 2, 1])
  })

  // @requirement PRODUCT.md §23.1
  it('reopens the tab that showed Agenda at the week of Today, not the day it showed', async () => {
    const first = await open({ workspaceTabs: true })
    enter(first.store, first.measure, 'a', 200)
    first.store.selectNode('b', 0)
    first.measure(90)
    first.store.showAgendaTab(0)
    first.store.selectNotebookDay(day + 9, 'day')

    await first.store.flushPersistence()

    const saved = first.saves.at(-1)!
    expect(saved.location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(saved.view?.selectedRowTop).toBe(90)
    expect(savedTabs(first.saves)).toEqual({
      active: 1,
      list: [{ location: { currentParentId: 'a', selectedNodeId: 'b' }, selectedRowTop: 90 }, { agenda: true }],
    })

    const later = day + 1
    const second = await open({ workspaceTabs: true, loaded: saved, today: later })

    expect(ready(second.store).agendaNotebook).toMatchObject({
      today: later,
      day: later,
      mode: 'week',
      headingSelected: true,
      origin: { location: { currentParentId: 'a', selectedNodeId: 'b' }, cursor: 0 },
    })
    // The saved row position belongs to the Tree origin, not to an Agenda row.
    expect(second.store.getRestoredSelectedRowTop()).toBeUndefined()

    second.store.showTreeTab(0)
    await second.store.flushPersistence()

    expect(ready(second.store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(savedTabs(second.saves)).toEqual({ active: 0, list: [{}, { location: saved.location, agenda: true }] })

    // Inactive at launch, it opens the week of Today when it becomes active.
    const { store } = await open({ workspaceTabs: true, loaded: second.saves.at(-1)!, today: day })

    expect(ready(store).agendaNotebook).toBeUndefined()

    store.showAgendaTab(0)

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).agendaNotebook).toMatchObject({ day, mode: 'week', headingSelected: true })
    expect(ready(store).location).toEqual({ currentParentId: agendaDayId(day), selectedNodeId: agendaDayId(day) })

    store.showTreeTab(0)
    store.switchWorkspaceTab(1, 0)
    store.closeAgenda()

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
  })

  // @requirement PRODUCT.md §23.1
  it.each([false, true])('reopens Agenda when it is shown in the only tab, pinned: %s', async (pinned) => {
    const first = await open({ workspaceTabs: true })
    enter(first.store, first.measure, 'a', 0)
    first.store.showAgendaTab(0)
    first.store.closeWorkspaceTab(0)
    if (pinned) first.store.toggleWorkspaceTabPin()

    await first.store.flushPersistence()

    expect(savedTabs(first.saves)).toEqual({ active: 0, list: [{ agenda: true, ...(pinned ? { pinned } : {}) }] })

    const { store } = await open({ workspaceTabs: true, loaded: first.saves.at(-1)! })

    expect(store.getWorkspaceTabs().tabs).toEqual([{ id: 0, ...(pinned ? { pinned } : {}) }])
    expect(ready(store).agendaNotebook).toMatchObject({ day, mode: 'week', headingSelected: true })

    store.showTreeTab(0)

    expect(ready(store).agendaNotebook).toBeUndefined()
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
  })

  // @requirement PRODUCT.md §20.16.4
  it('reopens a keyword view that Search opened over its Tree origin, in the active and an inactive tab', async () => {
    const first = await open({ workspaceTabs: true })
    enter(first.store, first.measure, 'a', 200)
    first.store.selectNode('x', 3)
    first.measure(140)
    first.store.openKeywordSearchResult('alex', 3)

    await first.store.flushPersistence()

    const saved = first.saves.at(-1)!
    expect(saved.location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(savedTabs(first.saves)).toEqual({
      active: 1,
      list: [{ location: { currentParentId: 'a', selectedNodeId: 'x' }, selectedRowTop: 140 }, { keyword: 'Alex' }],
    })

    const second = await open({ workspaceTabs: true, loaded: saved })
    await second.store.flushPersistence()

    expect(second.saves).toHaveLength(0)
    expect(ready(second.store).keywordView).toMatchObject({
      label: 'Alex',
      keepInWorkspaceTab: true,
      origin: { location: { currentParentId: 'a', selectedNodeId: 'x' }, cursor: 0 },
    })
    expect(ready(second.store).focus).toMatchObject({ nodeId: 'other', cursor: 0 })
    // The saved row position belongs to the Tree origin, not to a row of the view.
    expect(second.store.getRestoredSelectedRowTop()).toBeUndefined()

    second.store.switchWorkspaceTab(0, 0)
    await second.store.flushPersistence()

    expect(ready(second.store).keywordView).toBeUndefined()
    expect(ready(second.store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(savedTabs(second.saves)).toEqual({
      active: 0,
      list: [{}, { location: { currentParentId: 'a', selectedNodeId: 'x' }, keyword: 'Alex' }],
    })

    // Inactive at launch, it shows the view when it becomes active and returns to its origin when the view closes.
    const { store } = await open({ workspaceTabs: true, loaded: second.saves.at(-1)! })

    expect(ready(store).keywordView).toBeUndefined()

    store.switchWorkspaceTab(1, 0)

    expect(ready(store).keywordView).toMatchObject({ label: 'Alex', keepInWorkspaceTab: true })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 0 })

    store.leave()

    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
  })

  it('saves a view opened in place once Search chooses it, and keeps it when its keyword opens in place', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    store.openKeyword('alex')
    await store.flushPersistence()

    store.openKeywordSearchResult('alex')
    await store.flushPersistence()

    expect(savedTabs(saves)).toEqual({ active: 0, list: [{ keyword: 'Alex' }] })

    // Cmd+click on an occurrence of the view's own keyword.
    store.openKeyword('alex')

    expect(ready(store).keywordView?.keepInWorkspaceTab).toBe(true)
  })

  // @requirement PRODUCT.md §27.1
  // @requirement PRODUCT.md §27.3
  it('saves a view chosen from Search while its heading is selected and stops restoring it after closing it', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    store.openKeyword('alex')
    store.selectKeywordHeading()
    await store.flushPersistence()

    store.openKeywordSearchResult('alex')
    await store.flushPersistence()

    expect(ready(store).keywordView).toMatchObject({ headingSelected: true, keepInWorkspaceTab: true })
    expect(savedTabs(saves)).toEqual({ active: 0, list: [{ keyword: 'Alex' }] })

    store.leave()
    await store.flushPersistence()

    expect(ready(store).keywordView).toBeUndefined()
    expect(saves).toHaveLength(2)
    expect(savedTabs(saves)).toBeUndefined()
  })

  it('forgets a kept view that another keyword opened in place replaces', async () => {
    const { store, saves } = await open({
      workspaceTabs: true,
      loaded: {
        version: 8,
        document: { ...document, keywords: ['Alex', 'Beta'] },
        location: { currentParentId: null, selectedNodeId: 'a' },
        view: { expandedIds: [] },
      },
    })
    store.openKeywordSearchResult('alex')
    await store.flushPersistence()

    expect(savedTabs(saves)?.list[1]).toEqual({ keyword: 'Alex' })

    store.openKeyword('beta')
    await store.flushPersistence()

    expect(ready(store).keywordView?.keepInWorkspaceTab).toBeUndefined()
    expect(savedTabs(saves)?.list[1]).toEqual({})
  })

  it('saves a Search keyword view shown in the only tab, but not a view opened in place', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    store.openKeywordSearchResult('alex')
    store.closeWorkspaceTab(0)

    await store.flushPersistence()

    expect(savedTabs(saves)).toEqual({ active: 0, list: [{ keyword: 'Alex' }] })

    const inPlace = await open({ workspaceTabs: true })
    inPlace.store.openKeyword('alex')

    await inPlace.store.flushPersistence()

    expect(savedTabs(inPlace.saves)).toBeUndefined()
  })

  // @requirement PRODUCT.md §27.3
  it('reopens the Tree origin of a keyword tab whose keyword was removed', async () => {
    const origin = { currentParentId: 'a', selectedNodeId: 'x' }
    const loaded: PersistedEditorState = {
      version: 8,
      document: { ...document, keywords: ['Other'] },
      location: origin,
      view: {
        expandedIds: [],
        workspaceTabs: { active: 1, list: [{ location: origin, keyword: 'Alex' }, { keyword: 'Alex' }] },
      },
    }

    const { store } = await open({ workspaceTabs: true, loaded })

    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).location).toEqual(origin)

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).location).toEqual(origin)
  })

  it('saves every change of the tab list by the next ordinary save, with no write of its own', async () => {
    const { store, saves } = await open({ workspaceTabs: true })
    const top = { currentParentId: null, selectedNodeId: 'a' }
    const changes: Array<[string, () => void, PersistedWorkspaceTabs | undefined]> = [
      ['open', () => store.openWorkspaceTab(0), { active: 1, list: [{ location: top, selectedRowTop: 0 }, {}] }],
      [
        'pin an inactive tab',
        () => store.toggleWorkspaceTabPin(0),
        { active: 1, list: [{ location: top, selectedRowTop: 0, pinned: true }, {}] },
      ],
      [
        'move',
        () => store.moveWorkspaceTab(0, 1),
        { active: 0, list: [{}, { location: top, selectedRowTop: 0, pinned: true }] },
      ],
      ['unpin', () => store.toggleWorkspaceTabPin(1), { active: 0, list: [{}, { location: top, selectedRowTop: 0 }] }],
      ['close an inactive tab', () => store.closeWorkspaceTab(1), undefined],
      ['pin the only tab', () => store.toggleWorkspaceTabPin(), { active: 0, list: [{ pinned: true }] }],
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
      version: 8,
      document,
      location: { currentParentId: null, selectedNodeId: 'a' },
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 0,
          list: [{ agenda: true }, { location: { currentParentId: 'a', selectedNodeId: 'b' } }],
        },
      },
    }

    const { store, saves } = await open({ loaded })

    expect(store.getWorkspaceTabs().tabs).toHaveLength(1)
    expect(ready(store).agendaNotebook).toBeUndefined()

    store.selectNode('other', 0)
    await store.flushPersistence()

    expect(saves.at(-1)?.view).not.toHaveProperty('workspaceTabs')
  })
})
