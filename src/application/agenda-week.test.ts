import { expect, it } from 'vitest'
import fc from 'fast-check'
import { dayNumberOf, weekdayOf } from '../domain/calendar-date'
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
  expect(notebook().weekStart).toBe(agendaWeekStart(boundary))
  store.selectNotebookDay(boundary)
  const atBoundary = notebook()
  store.moveSelection(movement, 3)

  expect(notebook()).toBe(atBoundary)
  expect(atBoundary).toMatchObject({ day: boundary, weekStart: agendaWeekStart(boundary), headingSelected: true })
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
        const start = notebook()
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
          weekStart: start.weekStart + direction * 7,
          headingSelected: true,
          origin: { location: origin, cursor: 4 },
        })
        expect(ready().focus.cursor).toBe(6)
      },
    ),
  )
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

  expect(notebook()).toMatchObject({ weekStart: agendaWeekStart(sunday), day: sunday, headingSelected: folded })
  expect(notebook().collapsedDays.has(sunday)).toBe(folded)
  expect(ready().focus.cursor).toBe(4)
  if (!folded) expect(ready().location.selectedNodeId).toBe('last')

  store.moveSelection('down', 4)

  expect(notebook()).toMatchObject({ weekStart: sunday + 1, day: sunday + 1, headingSelected: true })
  expect(ready().focus.cursor).toBe(4)
})
