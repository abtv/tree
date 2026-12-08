import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import type { Location, PersistedView, TreeNode } from '../domain/document'
import { dayNumberOf } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'

const today = dayNumberOf({ year: 2026, month: 10, day: 8 })

function node(id: string, children: TreeNode[] = [], text = id): TreeNode {
  return { id, text, children }
}

// a > b > c > d; a > x > y; other > z. The Tree date does not create an Agenda note.
const roots: TreeNode[] = [
  node('a', [node('b', [node('c', [node('d')])]), node('x', [node('y')])]),
  node('other', [node('z')], '2026-10-08 Other'),
]
const agendaDays = [node(agendaDayId(today), [node('agenda-parent', [node('agenda-child')])], '2026-10-08')]

async function open(
  location: Location = { currentParentId: null, selectedNodeId: 'a' },
  view: PersistedView = { expandedIds: [] },
): Promise<{ store: EditorStore; measure: (top: number) => void }> {
  const services: EditorServices = {
    today: () => today,
    load: async () => ({ version: 8, document: { roots, agendaDays }, location, view }),
    save: async () => undefined,
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
  const store = new EditorStore(services, () => 'unused')
  await store.initialize()
  let top = 0
  store.registerSelectedRowTopReader(() => top)
  return { store, measure: (value) => (top = value) }
}

function snapshot(store: EditorStore): ReadySnapshot {
  return store.getSnapshot() as ReadySnapshot
}

function enter(store: EditorStore, measure: (top: number) => void, nodeId: string, top: number): void {
  store.selectNode(nodeId, 0)
  measure(top)
  store.enter()
}

function returnRowTop(store: EditorStore): number | undefined {
  return snapshot(store).focus.returnRowTop
}

afterEach(() => vi.useRealTimers())

// @requirement PRODUCT.md §7.1
describe('return positions when leaving a node', () => {
  it('returns each entered level to its own position on nested leaves', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 300)
    enter(store, measure, 'b', 120)

    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(returnRowTop(store)).toBe(120)

    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(returnRowTop(store)).toBe(300)
  })

  // @requirement PRODUCT.md §20.7
  it('restores the selected ancestor through the location path and forgets the levels it skips', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 300)
    enter(store, measure, 'b', 120)
    enter(store, measure, 'c', 80)

    store.navigateToAncestor(null)

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(returnRowTop(store)).toBe(300)

    store.openSearchResult('c')
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: 'b', selectedNodeId: 'c' })
    expect(returnRowTop(store)).toBeUndefined()

    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(returnRowTop(store)).toBeUndefined()
  })

  it('uses a position once', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 300)
    store.leave()

    store.openSearchResult('a')
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(returnRowTop(store)).toBeUndefined()
  })

  it('keeps a position while its node stays on the path and forgets it once navigation leaves it', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 300)

    store.openSearchResult('x')
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'x' })
    expect(returnRowTop(store)).toBeUndefined()

    store.leave()

    expect(returnRowTop(store)).toBe(300)

    enter(store, measure, 'a', 250)
    store.openSearchResult('other')
    store.openSearchResult('x')
    store.leave()
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(returnRowTop(store)).toBeUndefined()
  })

  it('forgets an ancestor that Undo removes from the current path even if Redo restores it', async () => {
    const { store, measure } = await open()
    expect(store.moveNodeToParent('other', 'a', 2)).toBe(true)
    enter(store, measure, 'a', 300)
    enter(store, measure, 'other', 120)

    store.undo()

    expect(snapshot(store).location.currentParentId).toBe('other')
    expect(snapshot(store).document.roots.some(({ id }) => id === 'other')).toBe(true)

    store.redo()

    expect(snapshot(store).location.currentParentId).toBe('other')
    expect(snapshot(store).document.roots.some(({ id }) => id === 'other')).toBe(false)

    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'other' })
    expect(returnRowTop(store)).toBe(120)

    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(returnRowTop(store)).toBeUndefined()
  })

  it('keeps both positions when Undo and Redo change text but preserve the path', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 300)
    enter(store, measure, 'b', 120)

    store.editText('b', 'Edited')
    store.undo()
    store.redo()

    expect(snapshot(store).location.currentParentId).toBe('b')
    expect(snapshot(store).document.roots[0]!.children[0]!.text).toBe('Edited')

    store.leave()

    expect(returnRowTop(store)).toBe(120)

    store.leave()

    expect(returnRowTop(store)).toBe(300)
  })

  it('keeps a position while Agenda opens and closes over the entered level', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'a', 300)

    store.openAgenda()
    store.closeAgenda()
    store.leave()

    expect(returnRowTop(store)).toBe(300)
  })

  // @requirement PRODUCT.md §20.16.4
  it('keeps the origin path while a keyword view opens and closes over an entered level', async () => {
    const { store, measure } = await open()
    store.toggleKeywordPhrase('Other')
    enter(store, measure, 'a', 300)
    expect(store.openKeyword('other')).toBe(true)

    store.leave()
    expect(snapshot(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(returnRowTop(store)).toBe(300)
  })

  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §20.2.32
  it('restores the entered root row when navigating directly to the root from a keyword view', async () => {
    const { store, measure } = await open()
    store.toggleKeywordPhrase('Other')
    enter(store, measure, 'a', 300)
    expect(store.openKeyword('other')).toBe(true)

    store.navigateToRoot()

    expect(snapshot(store).keywordView).toBeUndefined()
    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(returnRowTop(store)).toBe(300)
  })

  // @requirement PRODUCT.md §20.16.4
  it('forgets the return position when deleting the keyword origin selection, even after undo', async () => {
    const { store, measure } = await open()
    store.toggleKeywordPhrase('b')
    enter(store, measure, 'a', 300)
    expect(store.openKeyword('b')).toBe(true)
    store.deleteSelected()
    store.undo()

    store.leave()
    expect(snapshot(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    store.leave()

    expect(returnRowTop(store)).toBeUndefined()
  })

  it('restores nothing when going back shows another list than the one the row stood in', async () => {
    const { store, measure } = await open({ currentParentId: null, selectedNodeId: 'a' }, { expandedIds: ['a'] })

    enter(store, measure, 'b', 200)
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b' })
    expect(returnRowTop(store)).toBeUndefined()
  })

  it('records no position for a measurement that is not a finite number', async () => {
    const { store, measure } = await open()

    enter(store, measure, 'a', Number.NaN)
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
    expect(returnRowTop(store)).toBeUndefined()
  })

  it('records no position when entering from Agenda', async () => {
    const { store, measure } = await open()
    store.openAgenda()
    store.selectNode('agenda-parent', 1)
    measure(200)

    store.enter()
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: agendaDayId(today), selectedNodeId: 'agenda-parent' })
    expect(returnRowTop(store)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.4
  it('does not reuse an earlier Tree position when reentering that root node from a keyword view', async () => {
    const { store, measure } = await open()
    store.toggleKeywordPhrase('Other')
    enter(store, measure, 'other', 300)
    expect(store.openKeyword('other')).toBe(true)
    expect(snapshot(store).location.selectedNodeId).toBe('other')
    measure(200)

    store.enter()
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(returnRowTop(store)).toBeUndefined()
  })

  it('keeps the Tree origin return position while entering a separate note in Agenda', async () => {
    const { store, measure } = await open()
    enter(store, measure, 'other', 200)
    store.openAgenda()
    store.selectNode('agenda-parent', 0)
    measure(120)

    store.enter()
    store.closeAgenda()
    store.leave()

    expect(snapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
    expect(returnRowTop(store)).toBe(200)
  })
})
