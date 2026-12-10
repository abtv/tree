import { describe, expect, it } from 'vitest'
import { parsePersistedState, serializeState, type Document, type TreeNode } from './document'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })

// a > b > c; other.
const document: Document = {
  roots: [node('a', [node('b', [node('c')])]), node('other')],
}
const location = { currentParentId: null, selectedNodeId: 'a' }

// @requirement PRODUCT.md §16.1
// @requirement PRODUCT.md §27.1
describe('saved workspace tabs', () => {
  it('saves the order, the active tab, pins and each inactive Tree place with its row position', () => {
    const workspaceTabs = {
      active: 1,
      list: [
        { location: { currentParentId: 'a', selectedNodeId: 'c' }, selectedRowTop: 120, pinned: true as const },
        { pinned: true as const },
        { location },
      ],
    }

    const saved = serializeState(document, location, { expandedIds: [], workspaceTabs })
    const reloaded = parsePersistedState(JSON.parse(JSON.stringify(saved)))

    expect(saved.view?.workspaceTabs).toEqual(workspaceTabs)
    expect(reloaded.view?.workspaceTabs).toEqual(workspaceTabs)
  })

  it('omits the tabs when there are none to save, as a single unpinned tab', () => {
    expect(serializeState(document, location, { expandedIds: [] }).view).toEqual({ expandedIds: [] })
  })

  // @requirement PRODUCT.md §27.3
  it('saves an inactive place that no longer applies as the tab would show it, without its row position', () => {
    const saved = serializeState(document, location, {
      expandedIds: [],
      workspaceTabs: {
        active: 0,
        list: [
          {},
          // The selected node is gone: the parent with its heading selected.
          { location: { currentParentId: 'a', selectedNodeId: 'deleted' }, selectedRowTop: 40 },
          // The parent is gone: the top level.
          { location: { currentParentId: 'deleted', selectedNodeId: 'c' }, selectedRowTop: 40 },
          // The selected node is outside the parent.
          { location: { currentParentId: 'b', selectedNodeId: 'other' } },
        ],
      },
    })

    expect(saved.view?.workspaceTabs?.list).toEqual([
      {},
      { location: { currentParentId: 'a', selectedNodeId: 'a' } },
      { location: { currentParentId: null, selectedNodeId: 'a' } },
      { location: { currentParentId: 'b', selectedNodeId: 'b' } },
    ])
  })

  it('loads a place that no longer applies as the tab would show it and keeps only known fields', () => {
    const parsed = parsePersistedState({
      version: 8,
      document,
      location,
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 0,
          list: [
            { pinned: true, extra: 1 },
            { location: { currentParentId: 'a', selectedNodeId: 'deleted', extra: 1 }, selectedRowTop: 8 },
            { location: { currentParentId: 'b', selectedNodeId: 'c', extra: 1 }, selectedRowTop: 8, extra: 1 },
          ],
        },
      },
    })

    expect(parsed.view?.workspaceTabs).toEqual({
      active: 0,
      list: [
        { pinned: true },
        { location: { currentParentId: 'a', selectedNodeId: 'a' } },
        { location: { currentParentId: 'b', selectedNodeId: 'c' }, selectedRowTop: 8 },
      ],
    })
  })

  // @requirement PRODUCT.md §20.16.4
  it('saves the keyword of a tab in its stored spelling and drops a keyword the document no longer has', () => {
    const withKeyword: Document = { ...document, keywords: ['Alex'] }

    const saved = serializeState(withKeyword, location, {
      expandedIds: [],
      workspaceTabs: {
        active: 1,
        list: [{ location, keyword: 'ALEX' }, { keyword: 'alex' }, { location, keyword: 'Removed' }],
      },
    })
    const reloaded = parsePersistedState(JSON.parse(JSON.stringify(saved)))

    const expected = [{ location, keyword: 'Alex' }, { keyword: 'Alex' }, { location }]
    expect(saved.view?.workspaceTabs?.list).toStrictEqual(expected)
    expect(reloaded.view?.workspaceTabs?.list).toStrictEqual(expected)
    // Loading a file whose document lost the keyword reopens those tabs at their Tree origin.
    expect(parsePersistedState({ ...saved, document }).view?.workspaceTabs?.list).toStrictEqual([
      { location },
      {},
      { location },
    ])
  })

  // A tab that showed the removed Agenda reopens as an ordinary tab at its saved Tree place (ADR 0040).
  it('loads a tab that showed the removed Agenda as an ordinary tab at its saved place', () => {
    const parsed = parsePersistedState({
      version: 8,
      document,
      location,
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 0,
          list: [{ agenda: true }, { location: { currentParentId: 'a', selectedNodeId: 'c' }, agenda: true }],
        },
      },
    })

    expect(parsed.view?.workspaceTabs).toStrictEqual({
      active: 0,
      list: [{}, { location: { currentParentId: 'a', selectedNodeId: 'c' } }],
    })
  })

  it('writes no row position field for an unchanged place that never recorded one', () => {
    const place = { currentParentId: 'a', selectedNodeId: 'c' }

    const saved = serializeState(document, location, {
      expandedIds: [],
      workspaceTabs: { active: 0, list: [{}, { location: place }, { location: place, pinned: true }] },
    })

    expect(saved.view?.workspaceTabs?.list).toStrictEqual([{}, { location: place }, { location: place, pinned: true }])
  })

  it('never saves a place for the active tab, so the file stays loadable', () => {
    const place = { currentParentId: 'a', selectedNodeId: 'c' }

    const saved = serializeState(document, location, {
      expandedIds: [],
      workspaceTabs: {
        active: 1,
        // The active tab's place is the state's own location, so a stale copy must not reach the file.
        list: [{ location: place }, { location: place, selectedRowTop: 12, pinned: true }],
      },
    })

    expect(saved.view?.workspaceTabs?.list).toStrictEqual([{ location: place }, { pinned: true }])
    expect(parsePersistedState(JSON.parse(JSON.stringify(saved))).view?.workspaceTabs).toStrictEqual(
      saved.view?.workspaceTabs,
    )
  })
})
