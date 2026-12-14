import { describe, expect, it } from 'vitest'
import { historicalNotes, readHistoricalNotes } from '../../e2e/document-formats'
import {
  MAX_DOCUMENT_DEPTH,
  assertDocument,
  hasNewerDocumentVersion,
  MAX_DOCUMENT_DEPTH_ERROR,
  parsePersistedState,
  serializeState,
  validatePersistedState,
} from './document'

interface PersistedStateCase {
  readonly name: string
  readonly state: unknown
  readonly decision: 'accept' | 'reject'
  readonly error?: string
}

interface ValidatorOutcome {
  readonly decision: 'accept' | 'reject'
  readonly error: string | undefined
}

const validState = {
  version: 2,
  document: { roots: [{ id: 'root', text: 'Root', children: [] }] },
  location: { currentParentId: null, selectedNodeId: 'root' },
}

const rootLocation = { currentParentId: null, selectedNodeId: 'root' }

// @requirement PRODUCT.md §16
it('distinguishes a newer document version from malformed recovery metadata', () => {
  const written = serializeState(validState.document, validState.location).version
  const newestReadable = 10
  const newer = newestReadable + 1

  expect(written).toBe(7)
  expect(hasNewerDocumentVersion({ version: newer })).toBe(true)
  for (const value of [
    null,
    { version: written },
    { version: 8 },
    { version: newestReadable },
    { version: newer + 0.5 },
    { version: String(newer) },
  ]) {
    expect(hasNewerDocumentVersion(value)).toBe(false)
  }
})

// @requirement PRODUCT.md §27.6
it('round trips the Archive forest and tab without adding their nodes to the saved live view', () => {
  const child = { id: 'child', text: 'Child', children: [] }
  const deleted = { id: 'deleted', text: 'Deleted', children: [child] }
  const document = { ...validState.document, trash: [deleted] }
  const workspaceTabs = { active: 1, list: [{ location: rootLocation }, { trash: true as const }] }

  const saved = serializeState(document, rootLocation, { expandedIds: ['root', 'deleted'], workspaceTabs })
  const loaded = parsePersistedState(JSON.parse(JSON.stringify(saved)))

  expect(saved.version).toBe(9)
  expect(loaded).toEqual(saved)
  expect(loaded.view?.expandedIds).toEqual(['root'])
  expect(serializeState(validState.document, rootLocation, { expandedIds: [], workspaceTabs }).version).toBe(9)
})

// @requirement PRODUCT.md §22.1
it('keeps an in-memory document it validated instead of rebuilding it', () => {
  const document = {
    roots: [{ id: 'deleted', text: 'Deleted', children: [{ id: 'child', text: 'Child', children: [] }] }],
  }
  const saved = serializeState(document, { currentParentId: null, selectedNodeId: 'deleted' })

  const reopened = parsePersistedState(saved)
  const fromFile = parsePersistedState(JSON.parse(JSON.stringify(saved)))

  expect(reopened.document).toBe(document)
  expect(fromFile.document).not.toBe(document)
  expect(fromFile.document).toEqual(document)
})

// @requirement PRODUCT.md §16.1.3
// @requirement PRODUCT.md §27.6
it('uses version 10 only beyond the capacity of older readers', () => {
  const trash = Array.from({ length: 501 }, (_, index) => ({ id: `archived-${index}`, text: 'Entry', children: [] }))
  const document = { ...validState.document, trash }

  const saved = serializeState(document, rootLocation)
  const disk = JSON.parse(JSON.stringify(saved))

  expect(saved.version).toBe(10)
  expect(validatePersistedState(disk)).toEqual(saved)
  expect(parsePersistedState(disk)).toEqual(saved)
  expect(parsePersistedState(saved).document).toBe(document)

  const atLimit = serializeState({ ...document, trash: trash.slice(1) }, rootLocation)
  const legacyDisk = JSON.parse(JSON.stringify(atLimit))

  expect(atLimit.version).toBe(9)
  expect(validatePersistedState(legacyDisk)).toEqual(atLimit)
  expect(parsePersistedState(legacyDisk)).toEqual(atLimit)

  // Reject a mislabeled file even if the immutable document was already validated.
  const mislabeled = { ...saved, version: 9 }
  expect(() => validatePersistedState(mislabeled)).toThrow('The saved archive is invalid.')
  expect(() => parsePersistedState(mislabeled)).toThrow('The saved archive is invalid.')
  expect(() => parsePersistedState({ ...disk, version: 9 })).toThrow('The saved archive is invalid.')
})

// @requirement PRODUCT.md §27.6
it.each([
  { reason: 'a false marker', list: [{ trash: false }] },
  { reason: 'two Archive tabs', list: [{ trash: true }, { location: rootLocation, trash: true }] },
])('rejects a saved tab list with $reason', ({ list }) => {
  const workspaceTabs = { active: 0, list }
  const saved = { ...validState, version: 9, view: { expandedIds: [], workspaceTabs } }

  expect(() => validatePersistedState(saved)).toThrow('The saved view state is invalid.')
  expect(() => parsePersistedState(saved)).toThrow('The saved view state is invalid.')
})

it.each([
  [validState.document.roots, 'Node IDs must be unique.'],
  [null, 'The saved archive is invalid.'],
  [[{ id: 'broken', text: '', children: null }], 'Node children must be an array.'],
])('rejects malformed deleted nodes before saving or loading (case %#)', (trash, message) => {
  const saved = {
    ...validState,
    version: 9,
    view: { expandedIds: [] },
    document: { ...validState.document, trash },
  }

  expect(() => validatePersistedState(saved)).toThrow(message)
  expect(() => parsePersistedState(saved)).toThrow(message)
  expect(() => assertDocument(saved.document as Parameters<typeof assertDocument>[0])).toThrow(message)
})

// @requirement PRODUCT.md §15.1
it('opens a saved image with recognized text at the size limit', () => {
  const searchText = 'x'.repeat(1_048_576)
  const root = {
    ...validState.document.roots[0]!,
    attachment: { id: 'image', mimeType: 'image/png', searchText },
  }
  const state = { ...validState, document: { roots: [root] } }

  expect(validatePersistedState(state)).toBe(state)
  expect(parsePersistedState(state).document.roots[0]!.attachment?.searchText).toBe(searchText)
})

/**
 * `validatePersistedState` discards `normalizeLinks`' result and returns the caller's object, while
 * `parsePersistedState` uses the normalized links it builds. A denormalized link (here the covered
 * text no longer matches the URL) is therefore accepted by both validators; only the returned
 * document differs. The conformance table records the shared decision and the test below records the
 * intended difference, so neither side can drift silently.
 */
const denormalizedLinkState = {
  version: 2,
  document: {
    roots: [
      {
        id: 'root',
        text: 'httpsXYZ://example.com',
        links: [{ start: 0, end: 22, url: 'https://example.com' }],
        children: [],
      },
    ],
  },
  location: { currentParentId: null, selectedNodeId: 'root' },
}

const attachmentWithInvalidIdState = {
  version: 2,
  document: {
    roots: [{ id: 'root', text: '', attachment: { id: '../escape', mimeType: 'image/png' }, children: [] }],
  },
  location: { currentParentId: null, selectedNodeId: 'root' },
}

const linkWithInvalidDestinationState = {
  version: 2,
  document: {
    roots: [{ id: 'root', text: 'unsafe', links: [{ start: 0, end: 6, url: 'javascript:alert(1)' }], children: [] }],
  },
  location: { currentParentId: null, selectedNodeId: 'root' },
}

function overDepthRoot(): Record<string, unknown> {
  let node: Record<string, unknown> = { id: `n${MAX_DOCUMENT_DEPTH}`, text: '', children: [] }
  for (let index = MAX_DOCUMENT_DEPTH - 1; index >= 0; index -= 1) {
    node = { id: `n${index}`, text: '', children: [node] }
  }
  return node
}

function outcome(validate: (value: unknown) => unknown, state: unknown): ValidatorOutcome {
  try {
    validate(state)
    return { decision: 'accept', error: undefined }
  } catch (error) {
    return { decision: 'reject', error: error instanceof Error ? error.message : String(error) }
  }
}

const cases: PersistedStateCase[] = [
  {
    name: 'accepts a valid version two state',
    state: validState,
    decision: 'accept',
  },
  {
    name: 'accepts a valid version one state',
    state: { ...validState, version: 1 },
    decision: 'accept',
  },
  {
    name: 'accepts a state whose link matches its covered text',
    state: {
      version: 2,
      document: {
        roots: [
          {
            id: 'root',
            text: 'https://example.com',
            links: [{ start: 0, end: 19, url: 'https://example.com' }],
            children: [],
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    },
    decision: 'accept',
  },
  {
    name: 'accepts a denormalized link that only the load parser normalizes',
    state: denormalizedLinkState,
    decision: 'accept',
  },
  {
    name: 'rejects an attachment identifier containing a path separator',
    state: attachmentWithInvalidIdState,
    decision: 'reject',
    error: 'A saved attachment is invalid.',
  },
  {
    name: 'rejects a non-HTTP(S) persisted link destination',
    state: linkWithInvalidDestinationState,
    decision: 'reject',
    error: 'Saved link URLs must use HTTP or HTTPS.',
  },
  {
    name: 'rejects a non-record state',
    state: null,
    decision: 'reject',
    error: 'The saved document has an unsupported format.',
  },
  {
    name: 'rejects an unsupported version',
    state: { ...validState, version: 11, view: { expandedIds: [] } },
    decision: 'reject',
    error: 'The saved document has an unsupported format.',
  },
  ...[0, 3.5, '7'].map((version): PersistedStateCase => ({
    name: `rejects ${JSON.stringify(version)} as a document schema version`,
    state: { ...validState, version, view: { expandedIds: [] } },
    decision: 'reject',
    error: 'The saved document has an unsupported format.',
  })),
  {
    name: 'accepts version 7 keywords, including entries that parsing normalizes away',
    state: {
      ...validState,
      version: 7,
      document: { ...validState.document, keywords: ['Alex', ' alex ', '!'] },
      view: { expandedIds: [] },
    },
    decision: 'accept',
  },
  {
    name: 'rejects keywords that are not an array',
    state: {
      ...validState,
      version: 7,
      document: { ...validState.document, keywords: 'Alex' },
      view: { expandedIds: [] },
    },
    decision: 'reject',
    error: 'Saved keywords are invalid.',
  },
  {
    name: 'rejects a keyword that is not a string',
    state: {
      ...validState,
      version: 7,
      document: { ...validState.document, keywords: ['Alex', 4] },
      view: { expandedIds: [] },
    },
    decision: 'reject',
    error: 'Saved keywords are invalid.',
  },
  {
    name: 'accepts a version four state with a struck-through node',
    state: {
      ...validState,
      version: 4,
      document: { roots: [{ id: 'root', text: 'Done', struckThrough: true, children: [] }] },
      view: { expandedIds: [] },
    },
    decision: 'accept',
  },
  {
    name: 'rejects a version four state without a view',
    state: { ...validState, version: 4 },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'rejects a strikethrough flag that is not true',
    state: {
      ...validState,
      version: 4,
      document: { roots: [{ id: 'root', text: 'Done', struckThrough: false, children: [] }] },
      view: { expandedIds: [] },
    },
    decision: 'reject',
    error: 'A saved node is invalid.',
  },
  {
    name: 'rejects a nested strikethrough flag that is not a boolean',
    state: {
      ...validState,
      version: 4,
      document: {
        roots: [
          { id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', struckThrough: 'yes', children: [] }] },
        ],
      },
      view: { expandedIds: [] },
    },
    decision: 'reject',
    error: 'A saved node is invalid.',
  },
  {
    name: 'accepts a version three state with expansion and a selected row position',
    state: { ...validState, version: 3, view: { expandedIds: ['root'], selectedRowTop: 120 } },
    decision: 'accept',
  },
  {
    name: 'accepts a version three expanded id that names no node',
    state: { ...validState, version: 3, view: { expandedIds: ['missing'] } },
    decision: 'accept',
  },
  {
    name: 'rejects a version three state without a view',
    state: { ...validState, version: 3 },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'rejects expanded ids that are not non-empty strings',
    state: { ...validState, version: 3, view: { expandedIds: ['root', ''] } },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'rejects a negative selected row position',
    state: { ...validState, version: 3, view: { expandedIds: [], selectedRowTop: -1 } },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'rejects a non-finite selected row position',
    state: { ...validState, version: 3, view: { expandedIds: [], selectedRowTop: Number.POSITIVE_INFINITY } },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'accepts starred views, including an empty view and views naming no node',
    state: { ...validState, version: 5, view: { expandedIds: [], starredExpandedIds: { root: [], gone: ['x'] } } },
    decision: 'accept',
  },
  {
    name: 'rejects starred views stored as an array',
    state: { ...validState, version: 5, view: { expandedIds: [], starredExpandedIds: [['root', []]] } },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'rejects an unnamed starred view alongside a valid view',
    state: { ...validState, version: 5, view: { expandedIds: [], starredExpandedIds: { root: [], '': ['root'] } } },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'rejects a starred view that is not a list of non-empty strings',
    state: { ...validState, version: 5, view: { expandedIds: [], starredExpandedIds: { root: ['a', ''] } } },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'rejects a starred view that is not a list',
    state: { ...validState, version: 5, view: { expandedIds: [], starredExpandedIds: { root: 'a' } } },
    decision: 'reject',
    error: 'The saved view state is invalid.',
  },
  {
    name: 'rejects a non-record document',
    state: { ...validState, document: 'roots' },
    decision: 'reject',
    error: 'The saved document has an unsupported format.',
  },
  {
    name: 'rejects a non-record location',
    state: { ...validState, location: [] },
    decision: 'reject',
    error: 'The saved document has an unsupported format.',
  },
  {
    name: 'rejects a document without root nodes',
    state: { ...validState, document: { roots: [] } },
    decision: 'reject',
    error: 'The saved document must contain at least one root node.',
  },
  {
    name: 'rejects roots that are not an array',
    state: { ...validState, document: { roots: 'not an array' } },
    decision: 'reject',
    error: 'Node children must be an array.',
  },
  {
    name: 'rejects a non-string current parent ID',
    state: { ...validState, location: { currentParentId: 7, selectedNodeId: 'root' } },
    decision: 'reject',
    error: 'The saved document location is invalid.',
  },
  {
    name: 'rejects a missing selected node ID',
    state: { ...validState, location: { currentParentId: null } },
    decision: 'reject',
    error: 'The saved document location is invalid.',
  },
  {
    name: 'rejects a selected node that is not in the tree',
    state: { ...validState, location: { currentParentId: null, selectedNodeId: 'missing' } },
    decision: 'reject',
    error: 'The saved document location does not match its tree.',
  },
  {
    name: 'rejects a current parent that is not in the tree',
    state: { ...validState, location: { currentParentId: 'missing', selectedNodeId: 'root' } },
    decision: 'reject',
    error: 'The saved document location does not match its tree.',
  },
  {
    name: "rejects a selected node outside the current parent's subtree",
    state: {
      version: 2,
      document: { roots: [{ id: 'root', text: '', children: [{ id: 'child', text: '', children: [] }] }] },
      location: { currentParentId: 'child', selectedNodeId: 'root' },
    },
    decision: 'reject',
    error: 'The saved document location does not match its tree.',
  },
  {
    name: 'rejects an invalid node',
    state: { ...validState, document: { roots: [{ id: '', text: '', children: [] }] } },
    decision: 'reject',
    error: 'A saved node is invalid.',
  },
  {
    name: 'rejects duplicate node IDs',
    state: {
      ...validState,
      document: { roots: [{ id: 'root', text: '', children: [{ id: 'root', text: '', children: [] }] }] },
    },
    decision: 'reject',
    error: 'Node IDs must be unique.',
  },
  {
    name: 'rejects node children that are not an array',
    state: { ...validState, document: { roots: [{ id: 'root', text: '', children: {} }] } },
    decision: 'reject',
    error: 'Node children must be an array.',
  },
  {
    name: 'rejects links that are not an array',
    state: { ...validState, document: { roots: [{ id: 'root', text: '', links: {}, children: [] }] } },
    decision: 'reject',
    error: 'Saved links are invalid.',
  },
  {
    name: 'rejects a link with a non-string URL',
    state: {
      ...validState,
      document: { roots: [{ id: 'root', text: 'hello', links: [{ start: 0, end: 5, url: 7 }], children: [] }] },
    },
    decision: 'reject',
    error: 'Saved links are invalid.',
  },
  {
    name: 'rejects a malformed attachment',
    state: { ...validState, document: { roots: [{ id: 'root', text: '', attachment: {}, children: [] }] } },
    decision: 'reject',
    error: 'A saved attachment is invalid.',
  },
  {
    name: 'rejects a document deeper than the maximum',
    state: { ...validState, document: { roots: [overDepthRoot()] } },
    decision: 'reject',
    error: MAX_DOCUMENT_DEPTH_ERROR,
  },
  {
    name: 'accepts workspace tabs whose inactive place names a missing node',
    state: workspaceTabsState({
      active: 1,
      list: [{ location: { currentParentId: 'gone', selectedNodeId: 'gone' }, selectedRowTop: 0 }, { pinned: true }],
    }),
    decision: 'accept',
  },
  ...[
    { name: 'an empty tab list', tabs: { active: 0, list: [] } },
    { name: 'an active index past the last tab', tabs: { active: 1, list: [{}] } },
    { name: 'a fractional active index', tabs: { active: 0.5, list: [{}] } },
    { name: 'an active tab with a place', tabs: { active: 0, list: [{ location: rootLocation }] } },
    { name: 'an active tab with a row position', tabs: { active: 0, list: [{ selectedRowTop: 4 }] } },
    { name: 'an inactive tab without a place', tabs: { active: 0, list: [{}, {}] } },
    {
      name: 'an inactive place with an empty node id',
      tabs: { active: 0, list: [{}, { location: { currentParentId: null, selectedNodeId: '' } }] },
    },
    {
      name: 'an inactive place with a numeric parent',
      tabs: { active: 0, list: [{}, { location: { currentParentId: 3, selectedNodeId: 'root' } }] },
    },
    {
      name: 'a negative row position',
      tabs: { active: 0, list: [{}, { location: rootLocation, selectedRowTop: -1 }] },
    },
    { name: 'a visit rank on the active tab', tabs: { active: 0, list: [{ leftOrder: 0 }] } },
    ...[-1, 0.5, 2, '0'].map((leftOrder) => ({
      name: 'invalid inactive visit rank ' + JSON.stringify(leftOrder),
      tabs: { active: 0, list: [{}, { location: rootLocation, leftOrder }] },
    })),
    { name: 'a pin that is not true', tabs: { active: 0, list: [{ pinned: false }] } },
    { name: 'no value', tabs: null },
    { name: 'a list wrapper that is an array', tabs: [] },
    { name: 'no tab list', tabs: { active: 0 } },
    { name: 'a tab list that is not an array', tabs: { active: 0, list: {} } },
    { name: 'a tab that is null', tabs: { active: 0, list: [null] } },
    { name: 'a tab that is not a record', tabs: { active: 0, list: ['tab'] } },
    { name: 'an active index that is not a number', tabs: { active: '0', list: [{}] } },
    // These keep every inactive place valid, so only the active index can make them invalid.
    { name: 'a negative active index', tabs: { active: -1, list: [{ location: rootLocation }] } },
    { name: 'an active index equal to the tab count', tabs: { active: 1, list: [{ location: rootLocation }] } },
    { name: 'a fractional active index among valid places', tabs: { active: 0.5, list: [{ location: rootLocation }] } },
    {
      name: 'an inactive place with an empty parent id',
      tabs: { active: 0, list: [{}, { location: { currentParentId: '', selectedNodeId: 'root' } }] },
    },
    {
      name: 'an inactive place with a numeric selected node',
      tabs: { active: 0, list: [{}, { location: { currentParentId: null, selectedNodeId: 3 } }] },
    },
    {
      name: 'an inactive place without a selected node',
      tabs: { active: 0, list: [{}, { location: { currentParentId: null } }] },
    },
  ].map(({ name, tabs }) => ({
    name: `rejects workspace tabs with ${name}`,
    state: workspaceTabsState(tabs),
    decision: 'reject' as const,
    error: 'The saved view state is invalid.',
  })),
  ...removedAgendaCases(),
  ...removedKeywordViewCases(),
  // Parsing drops a tab column width of another shape instead of rejecting the file (ARCHITECTURE.md §13.5.7).
  ...[260, 'wide', -1, null, { width: 260 }].map((tabColumnWidth): PersistedStateCase => ({
    name: `accepts the tab column width ${JSON.stringify(tabColumnWidth)}`,
    state: { ...validState, version: 7, view: { expandedIds: [], tabColumnWidth } },
    decision: 'accept',
  })),
  // The same holds for the hidden tab column flag (ARCHITECTURE.md §13.5.7).
  ...[true, false, 'true', null, { hidden: true }].map((tabColumnHidden): PersistedStateCase => ({
    name: `accepts the tab column flag ${JSON.stringify(tabColumnHidden)}`,
    state: { ...validState, version: 7, view: { expandedIds: [], tabColumnHidden } },
    decision: 'accept',
  })),
]

function workspaceTabsState(workspaceTabs: unknown): unknown {
  return { ...validState, version: 8, view: { expandedIds: [], workspaceTabs } }
}

/**
 * Version 8 stored the removed Agenda. Its fields are not read, so no value in them can make a file that
 * an earlier build saved an invalid candidate (ADR 0040).
 */
function removedAgendaCases(): PersistedStateCase[] {
  const day = { id: 'agenda-day:20791', text: '2026-12-03', children: [{ id: 'dated', text: 'Dated', children: [] }] }
  const withDays = (agendaDays: unknown): unknown => ({
    ...validState,
    version: 8,
    document: { ...validState.document, agendaDays },
    view: { expandedIds: [] },
  })
  const withFolds = (agendaFolds: unknown): unknown => ({
    ...validState,
    version: 8,
    view: { expandedIds: [], agendaFolds },
  })

  return [
    { name: 'the days of the removed Agenda', state: withDays([day]) },
    { name: 'a day of the removed Agenda that repeats a Tree id', state: withDays([{ ...day, id: 'root' }]) },
    { name: 'days of the removed Agenda that are not a list', state: withDays('not a list') },
    { name: 'a day of the removed Agenda that is not a record', state: withDays([null]) },
    { name: 'the fold choices of the removed Agenda', state: withFolds({ days: [20791], overdueWeeks: [] }) },
    { name: 'fold choices of the removed Agenda that are not a record', state: withFolds('folded') },
    {
      name: 'workspace tabs that showed the removed Agenda',
      state: workspaceTabsState({ active: 0, list: [{ agenda: true }, { location: rootLocation, agenda: true }] }),
    },
    {
      name: 'a workspace tab flag of the removed Agenda that is not true',
      state: workspaceTabsState({ active: 0, list: [{ agenda: 'yes' }] }),
    },
  ].map(({ name, state }): PersistedStateCase => ({ name: `accepts ${name}`, state, decision: 'accept' }))
}

/**
 * A workspace tab could show the removed keyword view. Its `keyword` is not read, so no value in it can make a
 * file that an earlier build saved an invalid candidate (ADR 0041).
 */
function removedKeywordViewCases(): PersistedStateCase[] {
  return [
    {
      name: 'workspace tabs that showed the removed keyword view',
      state: workspaceTabsState({
        active: 0,
        list: [{ keyword: 'Gone' }, { location: rootLocation, keyword: 'Gone' }],
      }),
    },
    {
      name: 'a workspace tab keyword of the removed keyword view that is not text',
      state: workspaceTabsState({ active: 0, list: [{ keyword: 1 }] }),
    },
  ].map(({ name, state }): PersistedStateCase => ({ name: `accepts ${name}`, state, decision: 'accept' }))
}

describe('persisted state validator conformance', () => {
  // @requirement PRODUCT.md §22.1
  it('reuses parsing validation for the first save of the same immutable document', () => {
    const parsed = parsePersistedState(JSON.parse(JSON.stringify(validState)))
    const root = parsed.document.roots[0]!
    const text = root.text
    let reads = 0
    // Observe validation work without changing the parsed node's text value.
    Object.defineProperty(root, 'text', {
      get() {
        reads += 1
        return text
      },
    })

    const saved = serializeState(parsed.document, parsed.location, parsed.view)

    expect(saved.document).toBe(parsed.document)
    expect(saved.location).toEqual(parsed.location)
    expect(reads).toBe(0)
  })

  // @requirement PRODUCT.md §22.1
  it('reuses validation when serializing the same immutable document again', () => {
    let reads = 0
    const document = {
      roots: [
        {
          id: 'root',
          get text() {
            reads += 1
            return 'Root'
          },
          children: [],
        },
      ],
    }
    const location = { currentParentId: null, selectedNodeId: 'root' }
    const first = serializeState(document, location)
    const before = reads

    const repeated = serializeState(document, location)

    expect(repeated.document).toBe(first.document)
    expect(repeated.location).toEqual(location)
    expect(before).toBeGreaterThan(0)
    expect(reads).toBe(before)
  })

  it('rejects non-string node fields and non-PNG attachment references independently', () => {
    for (const node of [
      { id: 7, text: '', children: [] },
      { id: 'bad', text: 7, children: [] },
      { id: 'bad', text: '', children: [], attachment: { id: 'image', mimeType: 'image/jpeg' } },
    ]) {
      const state = { ...validState, document: { roots: [validState.document.roots[0]!, node] } }
      const expected = 'attachment' in node ? 'A saved attachment is invalid.' : 'A saved node is invalid.'

      expect(() => validatePersistedState(state)).toThrow(expected)
      expect(() => parsePersistedState(state)).toThrow(expected)
    }
  })

  it('rejects expansion IDs with a length property that are not strings', () => {
    const state = { ...validState, version: 3, view: { expandedIds: [{ length: 1 }] } }

    expect(() => validatePersistedState(state)).toThrow('The saved view state is invalid.')
    expect(() => parsePersistedState(state)).toThrow('The saved view state is invalid.')
  })

  it('rejects an empty document when asserting or preparing it for saving', () => {
    expect(() => assertDocument({ roots: [] })).toThrow('A document must contain at least one root node.')
    expect(() => serializeState({ roots: [] }, validState.location)).toThrow(
      'A document must contain at least one root node.',
    )
  })
  it('reports the exact invalid-location error when saving an unreachable selection', () => {
    expect(() => serializeState(validState.document, { currentParentId: null, selectedNodeId: 'missing' })).toThrow(
      'The selected node is not valid for the persisted location.',
    )
  })

  it.each([{ expandedIds: [] }, { expandedIds: ['root'], selectedRowTop: 0 }])(
    'accepts a valid view without treating optional fields as errors: %j',
    (view) => {
      const state = { ...validState, version: 3, view }

      expect(validatePersistedState(state)).toBe(state)
      expect(parsePersistedState(state).view).toEqual(view)
    },
  )

  it('rejects an unrelated parent even when both IDs exist', () => {
    const state = {
      ...validState,
      document: { roots: [validState.document.roots[0]!, { id: 'other', text: '', children: [] }] },
      location: { currentParentId: 'other', selectedNodeId: 'root' },
    }

    expect(() => validatePersistedState(state)).toThrow('The saved document location does not match its tree.')
    expect(() => parsePersistedState(state)).toThrow('The saved document location does not match its tree.')
  })

  it('omits absent optional fields when loading saved nodes and views', () => {
    const parsed = parsePersistedState({ ...validState, version: 3, view: { expandedIds: [] } })

    expect(parsed.view).not.toHaveProperty('selectedRowTop')
    expect(parsed.document.roots[0]).not.toHaveProperty('attachment')
    expect(parsed.document.roots[0]).not.toHaveProperty('links')
    expect(parsed.document.roots[0]).not.toHaveProperty('struckThrough')
  })

  it('keeps a version four parent flag that differs from its children and saves it unchanged', () => {
    const state = {
      version: 4,
      document: {
        roots: [
          {
            id: 'root',
            text: 'Task',
            struckThrough: true,
            children: [{ id: 'child', text: 'Step', children: [] }],
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
      view: { expandedIds: ['root'] },
    }

    const parsed = parsePersistedState(state)

    expect(parsed.version).toBe(7)
    expect(parsed.document.roots[0]).toHaveProperty('struckThrough', true)
    expect(parsed.document.roots[0]!.children[0]).not.toHaveProperty('struckThrough')
    expect(parsed.view).toEqual({ expandedIds: ['root'] })

    const saved = serializeState(parsed.document, parsed.location, parsed.view)

    expect(saved.version).toBe(7)
    expect(saved.document.roots[0]).toHaveProperty('struckThrough', true)
    expect(parsePersistedState(JSON.parse(JSON.stringify(saved)))).toEqual(parsed)
  })

  it.each([1, 2, 3])('loads a schema version %i file with no struck-through node', (version) => {
    const parsed = parsePersistedState({ ...validState, version, view: { expandedIds: [] } })

    expect(parsed.version).toBe(7)
    expect(parsed.document.roots[0]).not.toHaveProperty('struckThrough')
  })

  it.each([1, 2])('ignores view fields from schema version %i', (version) => {
    expect(
      parsePersistedState({ ...validState, version, view: { expandedIds: ['root'], selectedRowTop: 120 } }).view,
    ).toEqual({ expandedIds: [] })
  })

  // The same fixtures open through real files in the Electron and browser end-to-end suites.
  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'opens historical format %i and saves its notes in the current format',
    (version) => {
      const stored = historicalNotes(version)
      const read = readHistoricalNotes(version)

      expect(validatePersistedState(stored)).toBe(stored)

      const parsed = parsePersistedState(JSON.parse(JSON.stringify(stored)))
      const saved = serializeState(parsed.document, parsed.location, parsed.view)

      expect(saved).toStrictEqual({
        version: 7,
        document: read.document,
        location: read.location,
        view: {
          ...(read.view ?? { expandedIds: [] }),
          // The store omits a single unpinned tab; serialization itself keeps the list it is given.
          ...(version >= 8 ? { workspaceTabs: { active: 0, list: [{}] } } : {}),
        },
      })
    },
  )

  // @requirement PRODUCT.md §27.1
  it('reads a file saved with the removed Agenda without its days, fold choices and tab flags', () => {
    const tree = { currentParentId: null, selectedNodeId: 'root' }
    const stored = {
      ...validState,
      version: 8,
      document: {
        ...validState.document,
        // A note of the removed Agenda may repeat a Tree id; the days are not read.
        agendaDays: [{ id: 'agenda-day:20734', text: '2026-10-08', children: [validState.document.roots[0]] }],
      },
      view: {
        expandedIds: [],
        agendaFolds: { days: [20734], overdueWeeks: [] },
        workspaceTabs: { active: 1, list: [{ location: tree, selectedRowTop: 12, agenda: true }, { pinned: true }] },
      },
    }

    expect(validatePersistedState(stored)).toBe(stored)

    const parsed = parsePersistedState(JSON.parse(JSON.stringify(stored)))

    // The tab that showed Agenda reopens as an ordinary tab at its saved Tree place.
    expect(parsed).toStrictEqual({
      version: 7,
      document: validState.document,
      location: validState.location,
      view: {
        expandedIds: [],
        workspaceTabs: { active: 1, list: [{ location: tree, selectedRowTop: 12 }, { pinned: true }] },
      },
    })
  })

  // @requirement PRODUCT.md §27.1
  it('reopens a tab that showed the removed keyword view at its saved Tree place', () => {
    const tree = { currentParentId: null, selectedNodeId: 'root' }
    const stored = {
      ...validState,
      version: 8,
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 1,
          list: [
            { location: tree, selectedRowTop: 12, keyword: 'Alex' },
            { keyword: 'Alex', pinned: true },
          ],
        },
      },
    }

    expect(validatePersistedState(stored)).toBe(stored)

    const parsed = parsePersistedState(JSON.parse(JSON.stringify(stored)))

    expect(parsed).toStrictEqual({
      version: 7,
      document: validState.document,
      location: validState.location,
      view: {
        expandedIds: [],
        workspaceTabs: { active: 1, list: [{ location: tree, selectedRowTop: 12 }, { pinned: true }] },
      },
    })
  })

  it('validates node text without rereading it to construct unused copies', () => {
    const reads = { root: 0, archived: 0 }
    const node = (id: keyof typeof reads) => ({
      id,
      get text() {
        reads[id] += 1
        return id
      },
      children: [],
    })
    const document = { roots: [node('root')], trash: [node('archived')] }
    const saved = { ...validState, version: 9, document, view: { expandedIds: [] } }

    expect(validatePersistedState(saved).document).toBe(document)
    // Type validation and link validation each need the text.
    expect(reads).toEqual({ root: 2, archived: 2 })

    reads.root = 0
    reads.archived = 0

    assertDocument(document)
    expect(reads).toEqual({ root: 2, archived: 2 })
  })

  it('rejects an empty root array with the exact empty-document error', () => {
    expect(() => validatePersistedState({ ...validState, document: { roots: [] } })).toThrow(
      'The saved document must contain at least one root node.',
    )
  })

  it('accepts selecting the parent heading in a tree containing other nodes', () => {
    const state = {
      ...validState,
      document: { roots: [{ ...validState.document.roots[0]!, children: [{ id: 'child', text: '', children: [] }] }] },
      location: { currentParentId: 'root', selectedNodeId: 'root' },
    }

    expect(validatePersistedState(state)).toBe(state)
    expect(parsePersistedState(state).location).toEqual(state.location)
  })

  it('accepts selecting the parent heading when it is the only node', () => {
    const state = { ...validState, location: { currentParentId: 'root', selectedNodeId: 'root' } }

    expect(validatePersistedState(state)).toBe(state)
    expect(parsePersistedState(state).location).toEqual(state.location)
  })

  it('accepts attachment IDs generated by the application', () => {
    const state = {
      version: 2,
      document: {
        roots: [
          {
            id: 'root',
            text: '',
            attachment: { id: '2d08108e-8913-45a3-a91b-8c6bef24cb12', mimeType: 'image/png' },
            children: [],
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }

    expect(validatePersistedState(state)).toBe(state)
  })

  for (const { name, state, decision, error } of cases) {
    it(name, () => {
      const guard = outcome(validatePersistedState, state)
      const parser = outcome(parsePersistedState, state)

      // The main-process guard and the renderer load parser must make the same accept/reject decision
      // and report the same error, so a state one accepts can never be rejected by the other.
      expect(parser).toEqual(guard)
      expect(guard.decision).toBe(decision)
      if (decision === 'reject') expect(guard.error).toBe(error)
    })
  }

  it('keeps the intended normalization difference: validate preserves a denormalized link that parse drops', () => {
    expect(validatePersistedState(denormalizedLinkState)).toBe(denormalizedLinkState)
    expect(parsePersistedState(denormalizedLinkState).document.roots[0]!.links).toBeUndefined()
  })
})

// @requirement PRODUCT.md §2.4
describe('starred expansion views', () => {
  const document = {
    roots: [
      {
        id: 'work',
        text: 'Work',
        starred: true as const,
        children: [{ id: 'project', text: 'Project', children: [{ id: 'task', text: 'Task', children: [] }] }],
      },
      { id: 'home', text: 'Home', children: [{ id: 'garden', text: 'Garden', starred: true as const, children: [] }] },
    ],
  }
  const location = { currentParentId: null, selectedNodeId: 'work' }

  it('saves the views of existing starred nodes with existing ids, keeping an empty view', () => {
    const saved = serializeState(document, location, {
      expandedIds: ['work'],
      starredExpandedIds: new Map([
        ['work', ['project', 'deleted']],
        ['garden', []],
        ['home', ['garden']],
        ['missing', ['work']],
      ]),
    })

    expect(saved.view).toEqual({ expandedIds: ['work'], starredExpandedIds: { work: ['project'], garden: [] } })
  })

  it('omits starred views when no starred node has one', () => {
    const saved = serializeState(document, location, {
      expandedIds: [],
      starredExpandedIds: new Map([['home', ['garden']]]),
    })

    expect(saved.view).toEqual({ expandedIds: [] })
  })

  it('loads the views of starred nodes and drops views of missing or unstarred nodes', () => {
    const parsed = parsePersistedState({
      version: 5,
      document,
      location,
      view: { expandedIds: [], starredExpandedIds: { work: ['project', 'deleted'], home: [], missing: [] } },
    })

    expect(parsed.view).toEqual({ expandedIds: [], starredExpandedIds: { work: ['project'] } })
  })

  it('round-trips a parsed view unchanged through saving', () => {
    const parsed = parsePersistedState({
      version: 5,
      document,
      location,
      view: { expandedIds: ['work'], starredExpandedIds: { work: ['project'], garden: [] } },
    })

    const saved = serializeState(parsed.document, parsed.location, parsed.view)

    expect(saved.view).toEqual(parsed.view)
  })

  it('keeps an id named like an object prototype key as an ordinary own view', () => {
    const prototypeDocument = { roots: [{ id: '__proto__', text: 'Odd', starred: true as const, children: [] }] }
    const prototypeLocation = { currentParentId: null, selectedNodeId: '__proto__' }

    const saved = serializeState(prototypeDocument, prototypeLocation, {
      expandedIds: [],
      starredExpandedIds: new Map([['__proto__', []]]),
    })
    const reloaded = parsePersistedState(JSON.parse(JSON.stringify(saved)))

    expect(Object.entries(reloaded.view!.starredExpandedIds!)).toEqual([['__proto__', []]])
    expect(Object.getPrototypeOf(reloaded.view!.starredExpandedIds)).toBe(Object.prototype)
  })
})
