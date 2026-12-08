import { describe, expect, it } from 'vitest'
import { calendarDateOf, formatCanonicalDate } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import type { Document, Location, TreeNode } from '../domain/document'
import { settleAgendaNotebook, type AgendaNotebook } from './agenda-notebook'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })
const day = 20000
const dayId = agendaDayId(day)
const treeLocation: Location = { currentParentId: null, selectedNodeId: 'tree' }
// One Tree node, and one Agenda day with a note.
const document: Document = {
  roots: [node('tree')],
  agendaDays: [{ id: dayId, text: formatCanonicalDate(calendarDateOf(day)), children: [node('note')] }],
}

const notebook = (changes: Partial<AgendaNotebook> = {}): AgendaNotebook => ({
  today: day,
  day,
  mode: 'week',
  headingSelected: true,
  collapsedDays: new Set(),
  origin: { location: treeLocation, cursor: 0 },
  ...changes,
})
const after = (previous: AgendaNotebook) => ({ notebook: previous, location: treeLocation, cursor: 0 })

describe('settling the Agenda notebook on a published selection', () => {
  it('keeps the notebook when the selection is outside Agenda, as on a day without notes', () => {
    const empty = notebook({ day: day + 1 })

    expect(settleAgendaNotebook(document, treeLocation, empty, after(empty))).toBe(empty)
  })

  // @requirement PRODUCT.md §23.5
  it('keeps a folded open day folded while its heading is selected and unfolds it for a selected note', () => {
    const folded = notebook({ mode: 'day', focusedCollapsed: true })
    const heading = { currentParentId: dayId, selectedNodeId: dayId }
    const note = { currentParentId: dayId, selectedNodeId: 'note' }

    expect(settleAgendaNotebook(document, heading, folded, after(folded))).toMatchObject({
      day,
      mode: 'day',
      headingSelected: true,
      focusedCollapsed: true,
    })
    expect(settleAgendaNotebook(document, note, folded, after(folded))).toMatchObject({
      day,
      mode: 'day',
      headingSelected: false,
      focusedCollapsed: false,
    })
  })
})
