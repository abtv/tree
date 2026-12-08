import { expect, it, vi } from 'vitest'
import { calendarDateOf, dayNumberOf, formatCanonicalDate } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import {
  collectAttachmentIds,
  locateNode,
  parsePersistedState,
  validatePersistedState,
  type PersistedEditorState,
} from '../domain/document'
import { EditorStore, type EditorServices } from './editor-store'
import type { SearchResult } from './keyword-search'

const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
const treeLocation = { currentParentId: null, selectedNodeId: 'tree' }
const oldState: PersistedEditorState = {
  version: 7,
  document: { roots: [{ id: 'tree', text: '2026-10-08 Same title', marked: true, children: [] }] },
  location: treeLocation,
  view: { expandedIds: [] },
}

async function initialize(saved = oldState) {
  let id = 0
  const save = vi.fn<EditorServices['save']>(async () => undefined)
  const store = new EditorStore(
    {
      today: () => today,
      load: async () => saved,
      save,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    },
    () => `note-${++id}`,
  )
  await store.initialize()
  return { store, save }
}

function ready(store: EditorStore) {
  const state = store.getSnapshot()
  if (state.status !== 'ready') throw new Error('Expected ready notes')
  return state
}

// @requirement PRODUCT.md §23.2
// @requirement PRODUCT.md §23.7
// @requirement PRODUCT.md §16
it('starts empty on old notes and saves independently edited days and Tree in the same file', async () => {
  const { store, save } = await initialize()
  const original = ready(store).document.roots
  let measuredRowTop = 120
  store.registerSelectedRowTopReader(() => measuredRowTop)

  store.openAgenda()
  measuredRowTop = 720
  store.noteViewportChange()
  await store.flushPersistence()

  expect(save).not.toHaveBeenCalled()
  expect(store.getNotebookSections().map(({ nodes }) => nodes)).toEqual(Array.from({ length: 7 }, () => []))
  expect(store.toggleMarkNode()).toBe(false)
  expect(store.createNotebookChild()).toBe(true)
  store.editText('note-1', '2030-01-01 does not move the node')
  store.selectNotebookDay(today, 'day')
  await store.flushPersistence()

  expect(store.getNotebookSections()[0]?.nodes.map(({ id }) => id)).toEqual(['note-1'])
  expect(ready(store).document.roots).toBe(original)
  const saved = save.mock.lastCall![0]
  expect(saved.version).toBe(8)
  expect(saved.location).toEqual(treeLocation)
  expect(saved.view?.selectedRowTop).toBe(120)
  expect(parsePersistedState(saved).document).toEqual(saved.document)

  const restarted = (await initialize(saved)).store
  expect(ready(restarted).location).toEqual(treeLocation)
  restarted.openAgenda()
  expect(restarted.getNotebookSections().find(({ day }) => day === today)?.nodes).toMatchObject([
    { id: 'note-1', text: '2030-01-01 does not move the node' },
  ])
})

// @requirement PRODUCT.md §23.8
// @requirement PRODUCT.md §23.12
it('preserves the date during moves and puts undo and redo focus on the moved node', async () => {
  const { store } = await initialize()
  store.openAgenda()
  store.createNotebookChild()
  store.createSibling('after')
  store.selectNotebookDay(today + 1)
  store.createNotebookChild()
  store.selectNode('note-2', 0)

  expect(store.moveNodeToParent('note-2', agendaDayId(today + 1), 0)).toBe(false)
  expect(store.moveNodeToParent('note-2', null, 0)).toBe(false)
  expect(store.moveNodeToParent('note-2', 'note-1', 0)).toBe(true)

  store.undo()
  expect(locateNode(ready(store).document, 'note-2')?.parent?.id).toBe(agendaDayId(today))
  expect(ready(store).focus.nodeId).toBe('note-2')
  store.redo()
  expect(locateNode(ready(store).document, 'note-2')?.parent?.id).toBe('note-1')
  expect(ready(store).focus.nodeId).toBe('note-2')
  await store.flushPersistence()
})

// @requirement PRODUCT.md §23.5
it('saves a week fold without folding the opened day', async () => {
  const { store, save } = await initialize()
  store.openAgenda()
  store.createNotebookChild()
  store.editText('note-1', 'A note on Thursday')

  store.toggleNotebookDay(today)
  expect(ready(store).agendaNotebook?.headingSelected).toBe(true)
  expect(store.getNotebookSections().find(({ day }) => day === today)).toMatchObject({ collapsed: true, rows: [] })
  store.enter()
  expect(store.getNotebookSections()[0]).toMatchObject({ day: today, collapsed: false, nodes: [{ id: 'note-1' }] })
  await store.flushPersistence()

  const saved = save.mock.lastCall![0]
  expect(saved.view?.agendaFolds?.days).toEqual([today])
  const restarted = (await initialize(saved)).store
  restarted.openAgenda()
  expect(restarted.getNotebookSections().find(({ day }) => day === today)).toMatchObject({ collapsed: true, rows: [] })
})

// @requirement PRODUCT.md §23.5
it('folds the opened day only from that day and keeps the fold until another day or mode is chosen', async () => {
  const tomorrow = dayNumberOf({ year: 2026, month: 10, day: 9 })
  const { store } = await initialize()
  store.openAgenda()
  store.createNotebookChild()
  store.selectNotebookDay(tomorrow)
  store.createNotebookChild()
  store.selectNotebookDay(today, 'day')
  const folded = () => ready(store).agendaNotebook?.focusedCollapsed

  store.selectNotebookDay(today)
  expect(folded()).toBe(false)

  store.toggleNotebookDay(tomorrow)
  expect(folded()).toBe(false)

  store.toggleNotebookDay(today)
  store.selectNotebookDay(today)
  expect(folded()).toBe(true)

  store.selectNotebookDay(today, 'day')
  expect(folded()).toBe(false)

  store.toggleNotebookDay(today)
  store.selectNotebookDay(tomorrow)
  expect(folded()).toBe(false)
})

// @requirement PRODUCT.md §23.6
it('selects a note of another day under that day, and a note of the entered branch inside the branch', async () => {
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        {
          id: agendaDayId(today),
          text: '2026-10-08',
          children: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }],
        },
        { id: agendaDayId(today + 1), text: '2026-10-09', children: [{ id: 'next', text: 'Next', children: [] }] },
      ],
    },
  })
  store.openAgenda()
  store.selectNode('parent', 0)

  store.selectNode('next', 1)

  expect(ready(store).location).toEqual({ currentParentId: agendaDayId(today + 1), selectedNodeId: 'next' })
  expect(ready(store).agendaNotebook).toMatchObject({ day: today + 1, headingSelected: false })

  store.selectNode('parent', 0)
  store.enter()
  store.selectNode('child', 1)

  expect(ready(store).location).toEqual({ currentParentId: 'parent', selectedNodeId: 'child' })
  expect(ready(store).focus).toMatchObject({ nodeId: 'child', cursor: 1 })

  // Above the first row of an entered note stands the note, not the date.
  store.moveSelection('up', 0)

  expect(ready(store).location).toEqual({ currentParentId: 'parent', selectedNodeId: 'parent' })
  expect(ready(store).agendaNotebook?.headingSelected).toBe(false)
})

// @requirement PRODUCT.md §23.7
it('does not strike through a date heading', async () => {
  const day = agendaDayId(today)
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [{ id: day, text: '2026-10-08', children: [{ id: 'note', text: 'Note', children: [] }] }],
    },
  })
  store.openAgenda()
  const before = ready(store).document

  expect(ready(store).location).toEqual({ currentParentId: day, selectedNodeId: day })
  expect(store.toggleStrikethrough(day, day)).toBe(false)
  expect(ready(store).document).toBe(before)
})

// @requirement PRODUCT.md §23.1
it('keeps the shown day and the Tree origin when Agenda is opened while it is open', async () => {
  const { store } = await initialize()
  store.openAgenda(4)
  store.selectNotebookDay(today + 1)

  store.openAgenda(9)

  expect(ready(store).agendaNotebook).toMatchObject({
    day: today + 1,
    origin: { location: treeLocation, cursor: 4 },
  })
})

// @requirement PRODUCT.md §23.5
it('lists no day sections outside Agenda, and selecting a day changes no list structure', async () => {
  const { store } = await initialize()
  const nextDay = dayNumberOf({ year: 2026, month: 10, day: 9 })

  expect(store.getNotebookSections()).toEqual([])

  store.openAgenda()
  const version = ready(store).structuralVersion
  store.selectNotebookDay(nextDay)

  expect(ready(store).agendaNotebook).toMatchObject({ day: nextDay, mode: 'week', headingSelected: true })
  expect(ready(store).structuralVersion).toBe(version)
})

// @requirement PRODUCT.md §23.1
it('takes Today from the local calendar date when the platform supplies no date', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date(2026, 0, 31, 12))
    const store = new EditorStore(
      {
        load: async () => oldState,
        save: async () => undefined,
        readClipboard: async () => ({ kind: 'text', text: '' }),
        writeAttachment: async () => undefined,
        cleanupAttachments: async () => undefined,
      },
      () => 'unused',
    )
    await store.initialize()

    store.openAgenda()

    expect(ready(store).agendaNotebook?.today).toBe(dayNumberOf({ year: 2026, month: 1, day: 31 }))
  } finally {
    vi.useRealTimers()
  }
})

it('folds no day outside Agenda or from inside a note, and selects the date when its fold hides the selection', async () => {
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        {
          id: agendaDayId(today),
          text: '2026-10-08',
          children: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }],
        },
      ],
    },
  })
  store.toggleNotebookDay(today)

  expect(store.createNotebookChild()).toBe(false)
  expect(ready(store).agendaNotebook).toBeUndefined()

  store.openAgenda()
  store.selectNode('parent', 2)

  expect(store.createNotebookChild()).toBe(false)

  store.toggleNotebookDay(today)

  expect(ready(store).agendaNotebook).toMatchObject({ mode: 'week', headingSelected: true })
  expect(ready(store).location).toEqual({ currentParentId: agendaDayId(today), selectedNodeId: agendaDayId(today) })

  store.toggleNotebookDay(today)
  store.selectNode('parent', 2)
  store.selectNotebookDay(today, 'day')
  store.selectNode('parent', 2)
  store.enter()
  store.toggleNotebookDay(today)

  expect(ready(store).location.currentParentId).toBe('parent')
  expect(ready(store).agendaNotebook?.focusedCollapsed).not.toBe(true)
})

// @requirement PRODUCT.md §23.1
// @requirement PRODUCT.md §23.15
it('restores the same week and note and does not save when only browsing', async () => {
  const { store, save } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        {
          id: agendaDayId(today),
          text: formatCanonicalDate(calendarDateOf(today)),
          children: [{ id: 'note', text: 'A note on Thursday', children: [] }],
        },
      ],
    },
  })

  store.openAgenda()
  store.selectNode('note', 3)
  store.enter()
  store.leave()

  expect(ready(store).agendaNotebook).toMatchObject({ mode: 'day', day: today })
  store.moveSelection('up', 3)
  store.leave()

  expect(ready(store).agendaNotebook).toMatchObject({ mode: 'week', day: today })
  expect(ready(store).location.selectedNodeId).toBe('note')
  expect(ready(store).focus.cursor).toBe(3)
  store.closeAgenda()
  await store.flushPersistence()

  expect(save).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §23.15
it('keeps the week return position after undo and redo inside a note', async () => {
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        {
          id: agendaDayId(today),
          text: '2026-10-08',
          children: [
            {
              id: 'parent',
              text: 'Calendar parent',
              children: [{ id: 'child', text: 'Original child', children: [] }],
            },
          ],
        },
      ],
    },
  })
  store.openAgenda()
  store.selectNode('parent', 4)
  store.enter()
  store.editText('child', 'Edited child')

  store.undo()
  store.redo()
  store.leave()
  store.leave()

  expect(ready(store).agendaNotebook).toMatchObject({ mode: 'week', day: today, headingSelected: false })
  expect(ready(store).focus).toMatchObject({ nodeId: 'parent', cursor: 4 })
})

// @requirement PRODUCT.md §23.15
it('returns to the date heading when the note selected in the week was deleted', async () => {
  const day = agendaDayId(today)
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        {
          id: day,
          text: '2026-10-08',
          children: [
            { id: 'original', text: 'Original note', children: [] },
            { id: 'remaining', text: 'Remaining note', children: [] },
          ],
        },
      ],
    },
  })
  store.openAgenda()
  store.selectNode('original', 3)
  store.enter()
  store.leave()
  expect(store.deleteSelected()).toBe(true)
  expect(ready(store).location.selectedNodeId).toBe('remaining')

  store.leave()

  expect(ready(store).agendaNotebook).toMatchObject({ day: today, mode: 'week', headingSelected: true })
  expect(ready(store).location).toEqual({ currentParentId: day, selectedNodeId: day })
  expect(ready(store).focus).toMatchObject({ nodeId: day, cursor: 0 })
  await store.flushPersistence()
})

// @requirement PRODUCT.md §23.15
it('returns from another opened day to the week note that the first opened day left', async () => {
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        { id: agendaDayId(today), text: '2026-10-08', children: [{ id: 'original', text: 'Original', children: [] }] },
      ],
    },
  })
  store.selectNotebookDay(today, 'day')

  expect(ready(store).agendaNotebook).toBeUndefined()

  store.openAgenda()
  store.selectNode('original', 3)
  store.selectNotebookDay(today, 'day')
  store.selectNotebookDay(today + 1, 'day')

  store.leave()

  expect(ready(store).agendaNotebook).toMatchObject({ mode: 'week', day: today, headingSelected: false })
  expect(ready(store).focus).toMatchObject({ nodeId: 'original', cursor: 3 })
})

// @requirement PRODUCT.md §23.5
// @requirement PRODUCT.md §23.15
it.each([
  { fold: false, selected: 'nested', cursor: 4 },
  { fold: true, selected: 'branch', cursor: 0 },
])('returns to a visible week note after visiting its day (folded: $fold)', async ({ fold, selected, cursor }) => {
  const day = agendaDayId(today)
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        {
          id: day,
          text: '2026-10-08',
          children: [
            {
              id: 'branch',
              text: 'Branch',
              children: [{ id: 'nested', text: 'Nested note', children: [] }],
            },
          ],
        },
      ],
    },
    view: { expandedIds: ['branch'] },
  })
  store.openAgenda()
  store.selectNode('nested', 4)
  store.enter()
  store.leave()
  store.leave()
  if (fold) store.toggleExpansion('branch')

  store.leave()

  expect(ready(store).agendaNotebook).toMatchObject({ day: today, mode: 'week', headingSelected: false })
  expect(ready(store).location).toEqual({ currentParentId: day, selectedNodeId: selected })
  expect(ready(store).focus).toMatchObject({ nodeId: selected, cursor })
  await store.flushPersistence()
})

// @requirement PRODUCT.md §23.8
it.each(['Tree', 'another week'])('reveals the date when its first note is undone from %s', async (from) => {
  const { store } = await initialize()
  store.openAgenda()
  const moveToNextWeek = (): void => {
    store.selectNotebookDay(store.getNotebookSections().at(-1)!.day)
    store.moveSelection('down', 0)
  }
  moveToNextWeek()
  const editedDay = ready(store).agendaNotebook!.day
  store.createNotebookChild()
  if (from === 'Tree') store.closeAgenda()
  else moveToNextWeek()

  store.undo()

  expect(ready(store).agendaNotebook).toMatchObject({ day: editedDay, headingSelected: true })
  expect(store.getNotebookSections().find(({ day }) => day === editedDay)?.rows).toEqual([])
  store.redo()
  expect(ready(store).focus.nodeId).toBe('note-1')
})

// @requirement PRODUCT.md §23.8
it.each(['removes its only note', 'changes one of its notes'])(
  'opens the day with the Tree place as its origin when Undo from Tree %s',
  async (change) => {
    const { store } = await initialize()
    store.openAgenda()
    store.createNotebookChild()
    if (change === 'changes one of its notes') store.createSibling('after')
    store.closeAgenda()
    store.selectNode('tree', 3)

    store.undo()

    expect(ready(store).agendaNotebook).toEqual({
      today,
      day: today,
      mode: 'day',
      headingSelected: change === 'removes its only note',
      focusedCollapsed: false,
      origin: { location: treeLocation, cursor: 3 },
      collapsedDays: new Set(),
    })

    store.closeAgenda()

    expect(ready(store).location).toEqual(treeLocation)
    expect(ready(store).focus).toMatchObject({ nodeId: 'tree', cursor: 3 })
  },
)

// @requirement PRODUCT.md §23.8
// @requirement PRODUCT.md §23.15
it('shows a nested note that Undo restores in the week under its day, with its folded parent opened', async () => {
  const day = agendaDayId(today)
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        {
          id: day,
          text: '2026-10-08',
          children: [
            {
              id: 'parent',
              text: 'Parent',
              children: [
                { id: 'first', text: 'First', children: [] },
                { id: 'second', text: 'Second', children: [] },
              ],
            },
          ],
        },
      ],
    },
    view: { expandedIds: ['parent'] },
  })
  store.openAgenda()
  store.selectNode('first', 0)
  store.deleteSelected()
  store.selectNode('parent', 0)
  store.toggleExpansion('parent')

  store.undo()

  expect(ready(store).agendaNotebook).toMatchObject({ day: today, mode: 'week', headingSelected: false })
  expect(ready(store).location).toEqual({ currentParentId: day, selectedNodeId: 'first' })
  expect(ready(store).focus.nodeId).toBe('first')
  expect(ready(store).expansion.expandedIds.has('parent')).toBe(true)
  expect(
    store
      .getNotebookSections()
      .find((section) => section.day === today)
      ?.rows.map((row) => row.node.id),
  ).toEqual(['parent', 'first', 'second'])
})

// @requirement PRODUCT.md §23.2
// @requirement PRODUCT.md §23.11
it('creates calendar content without changing a legacy Tree node whose ID names that day', async () => {
  const base = agendaDayId(today)
  const roots = [base, `${base}~1`].map((id) => ({ id, text: 'Imported Tree note', children: [] }))
  const { store, save } = await initialize({
    ...oldState,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: roots[0]!.id },
  })
  store.openAgenda()

  expect(store.createNotebookChild()).toBe(true)
  store.editText('note-1', 'Separate calendar note')
  await store.flushPersistence()

  expect(ready(store).document.roots).toEqual(roots)
  const saved = save.mock.lastCall![0]
  const restarted = (await initialize(parsePersistedState(validatePersistedState(saved)))).store
  restarted.openSearchResult('note-1')
  expect(ready(restarted).location).toEqual({ currentParentId: `${base}~2`, selectedNodeId: 'note-1' })
  expect(restarted.getNotebookSections().find(({ day }) => day === today)?.nodes[0]?.text).toBe(
    'Separate calendar note',
  )
})

// @requirement PRODUCT.md §23.2
// @requirement PRODUCT.md §23.3
it('leaves an empty date empty when its default heading ID names a Tree branch', async () => {
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      roots: [
        ...oldState.document.roots,
        {
          id: agendaDayId(today),
          text: 'Legacy Tree branch',
          children: [{ id: 'tree-child', text: 'Only in Tree', children: [] }],
        },
      ],
      agendaDays: [
        {
          id: agendaDayId(today + 1),
          text: formatCanonicalDate(calendarDateOf(today + 1)),
          children: [{ id: 'calendar-note', text: 'Only in Agenda', children: [] }],
        },
      ],
    },
  })

  store.openAgenda()

  expect(store.getNotebookSections().find(({ day }) => day === today)).toMatchObject({ populated: false, rows: [] })
  expect(store.getNotebookSections().find(({ day }) => day === today + 1)?.rows).toMatchObject([
    { node: { id: 'calendar-note' } },
  ])
})

// @requirement PRODUCT.md §23.9
it('does not let a late clipboard read operate on the hidden Tree origin', async () => {
  const { store, save } = await initialize()
  type Clipboard = Awaited<ReturnType<EditorServices['readClipboard']>>
  let finishClipboard!: (value: Clipboard) => void
  const clipboard = new Promise<Clipboard>((resolve) => (finishClipboard = resolve))
  const pending = store.paste('tree', 0, () => clipboard)

  store.openAgenda()
  finishClipboard({ kind: 'text', text: 'late paste' })
  await pending
  await store.flushPersistence()

  expect(ready(store).document).toEqual(oldState.document)
  expect(save).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §23.10
it('does not let deleting a day heading delete the hidden Tree origin', async () => {
  const { store } = await initialize()
  store.openAgenda()

  expect(store.deleteSelected()).toBe(false)
  expect(ready(store).document).toEqual(oldState.document)
  await store.flushPersistence()
})

// @requirement PRODUCT.md §23.10
it('returns focus to the day after deleting its final note and restores that note with Undo', async () => {
  const { store } = await initialize()
  store.openAgenda()
  expect(store.createNotebookChild()).toBe(true)
  store.editText('note-1', 'Only note today')
  const original = ready(store).document.roots

  expect(store.deleteSelected()).toBe(true)

  expect(ready(store).document.roots).toBe(original)
  expect(ready(store).agendaNotebook).toMatchObject({ day: today, headingSelected: true })
  expect(store.getNotebookSections().find(({ day }) => day === today)?.rows).toEqual([])

  store.undo()

  expect(ready(store).focus.nodeId).toBe('note-1')
  expect(store.getNotebookSections().find(({ day }) => day === today)?.nodes).toMatchObject([
    { id: 'note-1', text: 'Only note today' },
  ])
})

// @requirement PRODUCT.md §23.8
it('reveals a note that redo removes from Tree at its empty day heading', async () => {
  const { store, save } = await initialize()
  store.openAgenda()
  store.createNotebookChild()
  store.deleteSelected()
  store.closeAgenda()
  store.undo()
  store.closeAgenda()

  store.redo()

  const day = agendaDayId(today)
  expect(ready(store).location).toEqual({ currentParentId: day, selectedNodeId: day })
  expect(ready(store).agendaNotebook).toMatchObject({ day: today, headingSelected: true })
  await store.flushPersistence()
  expect(save.mock.lastCall![0].location).toEqual(treeLocation)
})

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §23.8
it('keeps a Tree selection when undo in a keyword view restores an Agenda change', async () => {
  const { store, save } = await initialize({
    ...oldState,
    document: { ...oldState.document, keywords: ['zebra'] },
  })
  store.openAgenda()
  store.createNotebookChild()
  store.editText('note-1', 'Agenda note')
  store.closeAgenda()
  store.createSibling('after')
  store.openKeyword('zebra')

  store.undo()
  store.undo()

  expect(ready(store).keywordView?.headingSelected).toBe(true)
  expect(ready(store).location).toEqual(treeLocation)
  await store.flushPersistence()
  expect(save.mock.lastCall![0].location).toEqual(treeLocation)
})

// @requirement PRODUCT.md §23.7
it('marks and stars a real Agenda note without changing its day', async () => {
  const { store } = await initialize()
  store.openAgenda()
  expect(store.toggleMarkNode()).toBe(false)
  expect(store.toggleStarNode()).toBe(false)
  expect(store.createNotebookChild()).toBe(true)
  store.editText('note-1', 'Calendar note')

  expect(store.toggleMarkNode()).toBe(true)
  expect(locateNode(ready(store).document, 'note-1')?.node.marked).toBe(true)
  expect(store.toggleStarNode()).toBe(true)

  expect(locateNode(ready(store).document, 'note-1')).toMatchObject({
    parent: { id: agendaDayId(today) },
    node: { starred: true },
  })
  expect(ready(store).agendaNotebook).toMatchObject({ day: today, headingSelected: false })
})

// @requirement PRODUCT.md §16
it.each([parsePersistedState, validatePersistedState])(
  'rejects unversioned or invalid Agenda data in %p',
  (validate) => {
    const day = { id: agendaDayId(today), text: formatCanonicalDate(calendarDateOf(today)), children: [] }
    const saved = { ...oldState, version: 8, document: { ...oldState.document, agendaDays: [day] } }

    expect(() => validate({ ...saved, version: 7 })).toThrow('document format version 8')
    expect(() =>
      validate({ ...saved, document: { ...saved.document, agendaDays: [{ ...day, text: 'Bad' }] } }),
    ).toThrow('Agenda day')
    expect(() =>
      validate({ ...saved, document: { ...saved.document, agendaDays: [day, { ...day, id: `${day.id}~1` }] } }),
    ).toThrow('Agenda day')
    expect(() =>
      validate({
        ...saved,
        document: { ...saved.document, agendaDays: [{ ...day, children: oldState.document.roots }] },
      }),
    ).toThrow('unique')
    expect(() => validate({ ...saved, location: { currentParentId: day.id, selectedNodeId: day.id } })).toThrow(
      'does not match',
    )
  },
)

// @requirement PRODUCT.md §20.14
it('indexes matching Agenda text and image text, then lands in the exact nested location', async () => {
  const { store } = await initialize({
    ...oldState,
    version: 8,
    document: {
      ...oldState.document,
      agendaDays: [
        {
          id: agendaDayId(today - 14),
          text: formatCanonicalDate(calendarDateOf(today - 14)),
          children: [
            {
              id: 'parent',
              text: 'Parent',
              children: [
                {
                  id: 'result',
                  text: 'Same title',
                  attachment: {
                    id: 'agenda_image',
                    mimeType: 'image/png',
                    searchText: 'Synthetic attachment transcript',
                  },
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    },
  })

  const search = (query: string) => new Promise<readonly SearchResult[]>((resolve) => store.searchAll(query, resolve))
  expect(await search('Same title')).toMatchObject([{ id: 'tree' }, { id: 'result', path: '2026-09-24 › Parent' }])
  expect(await search('transcript')).toMatchObject([{ id: 'result' }])
  expect(collectAttachmentIds(ready(store).document)).toEqual(new Set(['agenda_image']))

  store.openSearchResult('result')
  expect(ready(store).agendaNotebook).toMatchObject({ day: today - 14, mode: 'day' })
  expect(ready(store).location).toEqual({ currentParentId: 'parent', selectedNodeId: 'result' })
  store.closeAgenda()
  expect(ready(store).location).toEqual(treeLocation)
  await store.flushPersistence()
})
