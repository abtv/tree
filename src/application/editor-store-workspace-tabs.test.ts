import { describe, expect, it } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import type { Document, PersistedEditorState, TreeNode } from '../domain/document'
import { dayNumberOf, type DayNumber } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'

const node = (id: string, children: TreeNode[] = [], text = id): TreeNode => ({ id, text, children })

const day = dayNumberOf({ year: 2026, month: 12, day: 3 })

// a > b > c; a > x; other mentions the keyword Alex.
const document: Document = {
  roots: [node('a', [node('b', [node('c')]), node('x', [], 'x text')]), node('other', [], 'Alex is here')],
  agendaDays: [node(agendaDayId(day), [node('note')], '2026-12-03')],
  keywords: ['Alex'],
}

async function open(): Promise<{
  store: EditorStore
  saves: PersistedEditorState[]
  measure: (top: number) => void
  setToday: (value: DayNumber) => void
}> {
  const saves: PersistedEditorState[] = []
  let today = day
  const services: EditorServices = {
    today: () => today,
    load: async () => ({
      version: 8,
      document,
      location: { currentParentId: null, selectedNodeId: 'a' },
      view: { expandedIds: [] },
    }),
    save: async (state) => {
      saves.push(JSON.parse(JSON.stringify(state)) as PersistedEditorState)
    },
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
  let ids = 0
  const store = new EditorStore(services, () => `new-${ids++}`)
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
  it('keeps the original row position and caret when a Search result opens the same node in a new tab', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 200)
    store.selectNode('x', 3)
    measure(140)

    store.openSearchResult('missing', { cursor: 3 })

    expect(store.getWorkspaceTabs().tabs).toHaveLength(1)

    store.openSearchResult('x', { cursor: 3 })

    expect(store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 0 })

    store.switchWorkspaceTab(0, 0)

    expect(ready(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'x', cursor: 3, returnRowTop: 140 })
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
    expect(ready(store).agendaNotebook).toMatchObject({ day: day + 1, headingSelected: true })
    expect(ready(store).location.selectedNodeId).not.toBe(created)
  })
})
