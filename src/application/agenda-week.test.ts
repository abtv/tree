import { expect, it } from 'vitest'
import fc from 'fast-check'
import { calendarDateOf, dayNumberOf, formatCanonicalDate, weekdayOf } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import type { TreeNode } from '../domain/document'
import { agendaWeekStart } from './agenda-state'
import { EditorStore } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'

const origin = { currentParentId: null, selectedNodeId: 'tree' }

async function open(today: number, agendaDays?: readonly TreeNode[], collapsedDays: number[] = []) {
  const store = new EditorStore(
    {
      today: () => today,
      load: async () => ({
        version: agendaDays === undefined ? 7 : 8,
        document: {
          roots: [{ id: 'tree', text: 'Tree', children: [] }],
          ...(agendaDays === undefined ? {} : { agendaDays }),
        },
        location: origin,
        view: { expandedIds: ['parent'], agendaFolds: { days: collapsedDays, overdueWeeks: [] } },
      }),
      save: async () => undefined,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    },
    () => 'unused',
  )
  await store.initialize()
  store.openAgenda(4)
  return {
    store,
    ready: () => store.getSnapshot() as ReadySnapshot,
    notebook: () => (store.getSnapshot() as ReadySnapshot).agendaNotebook!,
  }
}

// @requirement PRODUCT.md §23.4
it.each([
  [{ year: 0, month: 1, day: 1 }, -1],
  [{ year: 9999, month: 12, day: 31 }, 1],
] as const)('clips weeks to the supported calendar when moving toward %j', async (date, direction) => {
  const boundary = dayNumberOf(date)
  const { store, notebook } = await open(boundary - direction * 7)
  const sections = store.getNotebookSections()
  const last = direction < 0 ? sections[0]! : sections.at(-1)!
  const movement = direction < 0 ? 'up' : 'down'

  store.selectNotebookDay(last.day)
  store.moveSelection(movement, 3)
  expect(agendaWeekStart(notebook().day)).toBe(agendaWeekStart(boundary))
  store.selectNotebookDay(boundary - direction)
  store.moveSelection(movement, 3)
  const atBoundary = notebook()
  expect(atBoundary).toMatchObject({ day: boundary, headingSelected: true })

  store.moveSelection(movement, 3)

  expect(notebook()).toBe(atBoundary)
  const days = store.getNotebookSections().map(({ day }) => day)
  expect(days).toContain(boundary)
  expect(days.every((day) => (direction === -1 ? day >= boundary : day <= boundary))).toBe(true)
})

// @requirement PRODUCT.md §23.1
// @requirement PRODUCT.md §23.3
// @requirement PRODUCT.md §23.4
it('walks over week edges across months and years without losing the column or Tree origin', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: -20000, max: 40000 }),
      fc.constantFrom(-1 as const, 1 as const),
      async (today, direction) => {
        const { store, notebook, ready } = await open(today)
        const days = store.getNotebookSections().map(({ day }) => day)

        expect(days).toHaveLength(7)
        expect(weekdayOf(days[0]!)).toBe(0)
        expect(weekdayOf(days[6]!)).toBe(6)

        const edge = direction < 0 ? days[0]! : days[6]!
        store.selectNotebookDay(edge)
        store.moveSelection(direction < 0 ? 'up' : 'down', 6)

        expect(notebook()).toMatchObject({
          today,
          day: edge + direction,
          headingSelected: true,
          origin: { location: origin, cursor: 4 },
        })
        expect(ready().focus.cursor).toBe(6)
        expect(store.getNotebookSections()[0]?.day).toBe(days[0]! + direction * 7)
      },
    ),
  )
})

// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §23.13
it('opens the day and enters a week note when a command selects its new first child', async () => {
  const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
  const agendaDays = [
    { id: agendaDayId(today), text: '2026-10-08', children: [{ id: 'note', text: 'Note', children: [] }] },
  ]
  const { store, ready, notebook } = await open(today, agendaDays)
  store.selectNode('note', 2)

  // Vim `.` repeating `o` from a day heading creates the first child of the selected note.
  store.createChildWithText('Child')

  expect(ready().location).toEqual({ currentParentId: 'note', selectedNodeId: 'unused' })
  expect(notebook()).toMatchObject({
    mode: 'day',
    day: today,
    headingSelected: false,
    returnToWeek: { day: today, noteId: 'note', cursor: 2 },
  })
  store.leave()
  store.leave()
  expect(notebook()).toMatchObject({ mode: 'week', day: today, headingSelected: false })
  expect(ready().location).toEqual({ currentParentId: agendaDayId(today), selectedNodeId: 'note' })
})

// @requirement PRODUCT.md §23.3
// @requirement PRODUCT.md §23.4
it('derives the shown week from the selected day when the store selects a note of another week', async () => {
  const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
  const agendaDays = [
    { id: agendaDayId(today), text: '2026-10-08', children: [{ id: 'note', text: 'Note', children: [] }] },
    { id: agendaDayId(today - 7), text: '2026-10-01', children: [{ id: 'earlier', text: 'Earlier', children: [] }] },
  ]
  const { store, notebook } = await open(today, agendaDays)
  store.openSearchResult(agendaDayId(today - 7))

  // The renderer offers only displayed rows; this store-level selection guards the derived week directly.
  store.selectNode('note', 0)
  store.leave()

  expect(notebook()).toMatchObject({ mode: 'week', day: today })
  expect(store.getNotebookSections().map(({ day }) => day)).toContain(today)
})

// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §23.5
it.each([false, true])('enters the previous Sunday without opening its fold (folded %s)', async (folded) => {
  const sunday = dayNumberOf({ year: 2026, month: 10, day: 4 })
  const agendaDays = [
    {
      id: agendaDayId(sunday),
      text: '2026-10-04',
      children: [
        { id: 'parent', text: 'Parent', children: [{ id: 'last', text: 'Final visible note', children: [] }] },
      ],
    },
  ]
  const { store, ready, notebook } = await open(sunday + 1, agendaDays, folded ? [sunday] : [])

  store.moveSelection('up', 4)

  expect(notebook()).toMatchObject({ day: sunday, headingSelected: folded })
  expect(notebook().collapsedDays.has(sunday)).toBe(folded)
  expect(ready().focus.cursor).toBe(4)
  if (!folded) expect(ready().location.selectedNodeId).toBe('last')

  store.moveSelection('down', 4)

  expect(notebook()).toMatchObject({ day: sunday + 1, headingSelected: true })
  expect(ready().focus.cursor).toBe(4)
})

// @requirement PRODUCT.md §23.4
it.each([
  { direction: 'down', start: 0, folded: false, landing: 0, next: 0, note: 0 },
  { direction: 'down', start: 0, folded: true, landing: 5, next: 5, note: 5 },
  { direction: 'down', start: 1, folded: false, landing: 5, next: 5, note: 5 },
  { direction: 'down', start: 6, folded: false, landing: 14, next: 15, note: undefined },
  { direction: 'up', start: 0, folded: false, landing: -4, next: -5, note: -5 },
  { direction: 'up', start: -6, folded: false, landing: -14, next: -15, note: undefined },
  { direction: 'up', start: -17, folded: false, landing: -25, next: -26, note: undefined },
] as const)(
  'stops a long $direction move from day $start at day $landing (current fold: $folded)',
  async ({ direction, start, folded, landing, next, note }) => {
    const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
    // Days are stored in creation order, and deleting the last note can leave an empty day root.
    const roots = [16, -5, 3, 0, -16, 5, -2].map((offset) => ({
      id: agendaDayId(today + offset),
      text: formatCanonicalDate(calendarDateOf(today + offset)),
      children: offset === 3 || offset === -2 ? [] : [{ id: `note-${offset}`, text: 'Calendar note', children: [] }],
    }))
    const { store, ready, notebook } = await open(today, roots, folded ? [today] : [])
    store.selectNotebookDay(today + start)

    const skipped = store.skipNotebookHeadings(direction, 8, 4)

    expect(skipped).toBe(Math.abs(landing - start))
    expect(notebook()).toMatchObject({ day: today + landing, headingSelected: true })
    if (skipped > 0) expect(ready().focus.cursor).toBe(4)

    store.moveSelection(direction, 4)

    expect(notebook()).toMatchObject({ day: today + next, headingSelected: note === undefined })
    if (note !== undefined) expect(ready().focus).toMatchObject({ nodeId: `note-${note}`, cursor: 4 })
  },
)

// @requirement PRODUCT.md §23.5
// @requirement PRODUCT.md §23.11
it.each(['week', 'day'] as const)('reveals a new note in a folded date in the %s view', async (mode) => {
  const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
  const roots = [today, today + 1].map((day) => ({
    id: agendaDayId(day),
    text: formatCanonicalDate(calendarDateOf(day)),
    children: [{ id: `existing-${day}`, text: 'Existing note', children: [] }],
  }))
  const { store, ready, notebook } = await open(today, roots, [today, today + 1])
  if (mode === 'day') {
    store.enter()
    store.toggleNotebookDay(today)
    store.selectNotebookDay(today)
  }
  const sectionToday = () => store.getNotebookSections().find(({ day }) => day === today)
  expect(sectionToday()).toMatchObject({ populated: true, collapsed: true, rows: [] })

  expect(store.createNotebookChild()).toBe(true)

  expect(ready().location).toEqual({ currentParentId: agendaDayId(today), selectedNodeId: 'unused' })
  expect(notebook()).toMatchObject({ mode, headingSelected: false })
  expect(sectionToday()).toMatchObject({
    populated: true,
    collapsed: false,
    rows: [{ node: { id: 'unused' } }, { node: { id: `existing-${today}` } }],
  })
  expect(notebook().collapsedDays.has(today + 1)).toBe(true)

  store.closeAgenda()
  store.openAgenda()

  expect(sectionToday()).toMatchObject({ populated: true, collapsed: true, rows: [] })
  await store.flushPersistence()
})

// @requirement PRODUCT.md §23.4
it('keeps vertical motion inside an open day and uses the date caret on returning to its heading', async () => {
  const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
  const parentId = agendaDayId(today)
  const { store, ready, notebook } = await open(today, [
    {
      id: parentId,
      text: '2026-10-08',
      children: [
        { id: 'first', text: 'First', children: [] },
        { id: 'second', text: 'Second', children: [] },
      ],
    },
  ])
  store.selectNotebookDay(today, 'day', 3)

  store.moveSelection('up', 2)

  expect(notebook()).toMatchObject({ day: today, mode: 'day', headingSelected: true })
  expect(ready().focus).toMatchObject({ nodeId: parentId, cursor: 3 })

  store.moveSelection('down', 20)
  expect(ready().focus).toMatchObject({ nodeId: 'first', cursor: 5 })
  store.moveSelection('down', 2)
  expect(ready().focus).toMatchObject({ nodeId: 'second', cursor: 2 })

  store.moveSelection('down', 2)
  expect(notebook()).toMatchObject({ day: today, mode: 'day', headingSelected: false })
  expect(ready().focus).toMatchObject({ nodeId: 'second', cursor: 6 })

  store.moveSelection('up', 2, undefined, 8)
  expect(ready().focus).toMatchObject({ nodeId: 'first', cursor: 2 })
  store.moveSelection('up', 2, undefined, 8)

  expect(notebook()).toMatchObject({ day: today, mode: 'day', headingSelected: true })
  expect(ready().focus).toMatchObject({ nodeId: parentId, cursor: 8 })
})
