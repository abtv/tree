import { expect, it } from 'vitest'
import { dayNumberOf } from './calendar-date'
import { agendaDayOfNode, agendaParentId, dayFromAgendaId } from './document-agenda'
import type { Document } from './document-types'

const firstDay = dayNumberOf({ year: 0, month: 1, day: 1 })
const lastDay = dayNumberOf({ year: 9999, month: 12, day: 31 })

it('reads date identity at the calendar boundaries, including a stored collision suffix', () => {
  expect(dayFromAgendaId(`agenda-day:${firstDay}~12`)).toBe(firstDay)
  expect(dayFromAgendaId(`agenda-day:${lastDay}`)).toBe(lastDay)
})

it.each([
  'legacy-agenda-day:0',
  'agenda-day:0-backup',
  'agenda-day:00',
  'agenda-day:-0',
  'agenda-day:0~0',
  'agenda-day:0~9007199254740992',
  `agenda-day:${firstDay - 1}`,
  `agenda-day:${lastDay + 1}`,
])('rejects the invalid stored day ID %s', (id) => {
  expect(dayFromAgendaId(id)).toBeUndefined()
})

// @requirement PRODUCT.md §22.1
it('resolves an empty Agenda day without traversing unrelated Tree notes', () => {
  const roots = [{ id: 'tree', text: 'Tree note', children: [] }]
  let treeReads = 0
  const document: Document = {
    get roots() {
      treeReads++
      return roots
    },
  }

  const parentId = agendaParentId(document, 0)

  expect(parentId).toBe('agenda-day:0')
  expect(treeReads).toBe(0)
})

// @requirement PRODUCT.md §23.2
it('resolves membership only for notes in an existing calendar subtree', () => {
  const document: Document = {
    roots: [{ id: 'agenda-day:0', text: 'Legacy Tree note', children: [] }],
    agendaDays: [
      {
        id: 'agenda-day:0~1',
        text: '1970-01-01',
        children: [{ id: 'note', text: 'Calendar note', children: [] }],
      },
    ],
  }

  expect(agendaDayOfNode(document, 'agenda-day:0~1')).toBe(0)
  expect(agendaDayOfNode(document, 'note')).toBe(0)
  expect(agendaDayOfNode(document, 'agenda-day:0')).toBeUndefined()
  expect(agendaDayOfNode(document, 'missing-note')).toBeUndefined()
})
