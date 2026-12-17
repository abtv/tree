import { describe, expect, it } from 'vitest'
import {
  parsePersistedState,
  serializeState,
  validatePersistedState,
  type Document,
  type PersistedEditorState,
  type TreeNode,
} from './document'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })

// a > b > c; other.
const document: Document = {
  roots: [node('a', [node('b', [node('c')])]), node('other')],
}
const location = { currentParentId: 'a', selectedNodeId: 'c' }
const elsewhere = { currentParentId: null, selectedNodeId: 'other' }

/** Notes as a build with workspace tabs saved them: the tab list sits beside the active tab's place. */
function savedWithTabs(workspaceTabs: unknown, saved: Partial<PersistedEditorState> & { version?: number } = {}) {
  return {
    version: 7,
    document,
    location,
    ...saved,
    view: { expandedIds: ['a'], selectedRowTop: 40, tabColumnWidth: 260, tabColumnHidden: true, workspaceTabs },
  }
}

/** Loads a stored value as a file read would and saves it again. */
function reopen(stored: unknown): { parsed: PersistedEditorState; saved: PersistedEditorState } {
  const parsed = parsePersistedState(JSON.parse(JSON.stringify(stored)))
  return { parsed, saved: serializeState(parsed.document, parsed.location, parsed.view) }
}

const expectedView = { expandedIds: ['a'], selectedRowTop: 40, tabColumnWidth: 260, tabColumnHidden: true }

// @requirement PRODUCT.md §16.1.3
// @requirement PRODUCT.md §16.1.4
describe('notes saved with workspace tabs', () => {
  it('open at the saved place and save without the tab list, keeping the sidebar width and hidden choice', () => {
    const stored = savedWithTabs({
      active: 1,
      list: [
        { location: elsewhere, selectedRowTop: 120, leftOrder: 0, pinned: true },
        { pinned: true },
        { location: elsewhere, leftOrder: 1 },
      ],
    })

    const { parsed, saved } = reopen(stored)

    expect(parsed).toStrictEqual({ version: 7, document, location, view: expectedView })
    expect(saved).toStrictEqual(parsed)
    expect(JSON.stringify(saved)).not.toContain('workspaceTabs')
  })

  // The saved location always belonged to the live notes, also while Archive was the active tab.
  it('open at the saved live place when the Archive tab was active', () => {
    const archived = node('deleted', [node('deleted-child')])
    const stored = savedWithTabs(
      { active: 1, list: [{ location: elsewhere, selectedRowTop: 8 }, { trash: true }] },
      { version: 9, document: { ...document, trash: [archived] } },
    )

    const { parsed, saved } = reopen(stored)

    expect(parsed.location).toStrictEqual(location)
    expect(parsed.document.trash).toStrictEqual([archived])
    expect(parsed.view).toStrictEqual(expectedView)
    expect(saved.version).toBe(9)
    expect(saved.view).toStrictEqual(expectedView)
  })

  // An earlier build wrote format 9 for an open Archive tab even with nothing archived; older builds read format 7.
  it('save notes with a sole Archive tab and nothing archived in format 7', () => {
    const stored = savedWithTabs({ active: 0, list: [{ trash: true }] }, { version: 9 })

    const { parsed, saved } = reopen(stored)

    expect(parsed).toStrictEqual({ version: 7, document, location, view: expectedView })
    expect(saved.version).toBe(7)
  })

  it('ignore tab fields of removed views and tab places that name missing nodes', () => {
    const stored = savedWithTabs(
      {
        active: 0,
        list: [
          { agenda: true },
          { location: { currentParentId: 'gone', selectedNodeId: 'gone' }, keyword: 'Gone', selectedRowTop: 3 },
        ],
      },
      { version: 8 },
    )

    const { parsed, saved } = reopen(stored)

    expect(parsed).toStrictEqual({ version: 7, document, location, view: expectedView })
    expect(saved).toStrictEqual(parsed)
  })

  // A damaged tab list no longer rejects the file, which would open an older generation and lose recent edits.
  it.each([
    ['no value', null],
    ['an empty list', { active: 0, list: [] }],
    ['an active index outside the list', { active: 3, list: [{}] }],
    ['an active tab with a place', { active: 0, list: [{ location }] }],
    ['an inactive tab without a place', { active: 0, list: [{}, {}] }],
    ['two Archive tabs', { active: 0, list: [{ trash: true }, { location: elsewhere, trash: true }] }],
    ['an Archive marker that is not true', { active: 0, list: [{ trash: false }] }],
    ['a pin that is not true', { active: 0, list: [{ pinned: 'yes' }] }],
    ['a negative row position', { active: 0, list: [{}, { location: elsewhere, selectedRowTop: -1 }] }],
    ['a list that is not an array', { active: 0, list: {} }],
    ['text', 'tabs'],
  ])('open with %s at the saved place', (_label, workspaceTabs) => {
    const stored = savedWithTabs(workspaceTabs, { version: 9 })

    const { parsed, saved } = reopen(stored)

    expect(validatePersistedState(stored)).toStrictEqual({ ...stored, view: expectedView })
    expect(parsed).toStrictEqual({ version: 7, document, location, view: expectedView })
    expect(saved).toStrictEqual(parsed)
  })
})

// @requirement PRODUCT.md §16.1.4
describe('saved sidebar width', () => {
  it('saves and loads the width', () => {
    const saved = serializeState(document, location, { expandedIds: [], tabColumnWidth: 260 })
    const reloaded = parsePersistedState(JSON.parse(JSON.stringify(saved)))

    expect(saved.view).toStrictEqual({ expandedIds: [], tabColumnWidth: 260 })
    expect(reloaded.view).toStrictEqual({ expandedIds: [], tabColumnWidth: 260 })
  })

  // A malformed width does not reject the file, which would load an older generation and lose the latest edits.
  it.each([['wide'], [0], [-40], [Number.NaN], [Number.POSITIVE_INFINITY], [null]])(
    'loads and saves no width for %j',
    (tabColumnWidth) => {
      const parsed = parsePersistedState({ version: 7, document, location, view: { expandedIds: [], tabColumnWidth } })
      const saved = serializeState(document, location, {
        expandedIds: [],
        tabColumnWidth: tabColumnWidth as number,
      })

      expect(parsed.view).toStrictEqual({ expandedIds: [] })
      expect(saved.view).toStrictEqual({ expandedIds: [] })
    },
  )
})

// @requirement PRODUCT.md §16.1.4
describe('saved hidden sidebar', () => {
  it('saves and loads a hidden sidebar', () => {
    const saved = serializeState(document, location, { expandedIds: [], tabColumnHidden: true })
    const reloaded = parsePersistedState(JSON.parse(JSON.stringify(saved)))

    expect(saved.view).toStrictEqual({ expandedIds: [], tabColumnHidden: true })
    expect(reloaded.view).toStrictEqual({ expandedIds: [], tabColumnHidden: true })
  })

  // Only `true` is meaningful; another value does not reject the file and is not saved back.
  it.each([[false], ['true'], [1], [null], [{}]])('loads and saves a shown sidebar for %j', (tabColumnHidden) => {
    const parsed = parsePersistedState({ version: 7, document, location, view: { expandedIds: [], tabColumnHidden } })
    const saved = serializeState(document, location, {
      expandedIds: [],
      tabColumnHidden: tabColumnHidden as true,
    })

    expect(parsed.view).toStrictEqual({ expandedIds: [] })
    expect(saved.view).toStrictEqual({ expandedIds: [] })
  })
})
