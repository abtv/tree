import { describe, expect, it } from 'vitest'
import { dayNumberOf } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import type { Document, Location, TreeNode } from '../domain/document'
import type { AgendaNotebook } from './agenda-notebook'
import {
  agendaReturnLocation,
  backPathParentId,
  isRootLocation,
  recordedTreeOrigin,
  savedActiveView,
  savedTreeLocation,
  selectionChangesSave,
  showsTreeRoot,
  showsTreeRows,
  validKeywordOrigin,
  type DisplayedPlace,
} from './displayed-place'
import { COLLAPSED_EXPANSION_STATE } from './expansion-state'
import type { KeywordViewState } from './keyword-view'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })
const day = dayNumberOf({ year: 2026, month: 12, day: 8 })
// a > b; other; an Agenda day with one note.
const document: Document = {
  roots: [node('a', [node('b')]), node('other')],
  agendaDays: [node(agendaDayId(day), [node('note')])],
}
const inA: Location = { currentParentId: 'a', selectedNodeId: 'b' }
const gone: Location = { currentParentId: 'a', selectedNodeId: 'deleted' }
const shown: Location = { currentParentId: null, selectedNodeId: 'other' }

const notebook = (location: Location): AgendaNotebook => ({
  today: day,
  day,
  mode: 'week',
  headingSelected: true,
  collapsedDays: new Set(),
  origin: { location, cursor: 2 },
})
const keywordView = (location: Location, keepInWorkspaceTab = false): KeywordViewState => ({
  key: 'alex',
  label: 'Alex',
  ...(keepInWorkspaceTab ? { keepInWorkspaceTab: true as const } : {}),
  origin: { location, cursor: 3 },
  members: new Set(['other']),
  expansion: COLLAPSED_EXPANSION_STATE,
  headingSelected: false,
})

const tree: DisplayedPlace = { document, location: inA }
const agenda = (origin: Location): DisplayedPlace => ({ document, location: shown, agendaNotebook: notebook(origin) })
const keywords = (origin: Location, kept = false): DisplayedPlace => ({
  document,
  location: shown,
  keywordView: keywordView(origin, kept),
})

describe('the displayed place', () => {
  it('displays Tree rows only without Agenda or a keyword view', () => {
    expect([tree, agenda(inA), keywords(inA), keywords(gone)].map(showsTreeRows)).toEqual([true, false, false, false])
  })

  it('saves a new selection in Tree and in a keyword view whose origin is gone', () => {
    expect([tree, agenda(inA), agenda(gone), keywords(inA), keywords(gone)].map(selectionChangesSave)).toEqual([
      true,
      false,
      false,
      false,
      true,
    ])
  })

  it('treats a missing current parent as the root list', () => {
    expect(isRootLocation(document, { currentParentId: null, selectedNodeId: 'a' })).toBe(true)
    expect(isRootLocation(document, inA)).toBe(false)
    expect(isRootLocation(document, { currentParentId: 'deleted', selectedNodeId: 'b' })).toBe(true)

    expect(showsTreeRoot({ document, location: shown })).toBe(true)
    expect(showsTreeRoot(tree)).toBe(false)
    expect(showsTreeRoot(agenda(shown))).toBe(false)
    expect(showsTreeRoot(keywords(shown))).toBe(false)
  })

  it('saves the Tree location behind each presentation', () => {
    expect(savedTreeLocation(tree)).toBe(inA)
    expect(savedTreeLocation(agenda(inA))).toBe(inA)
    expect(savedTreeLocation(keywords(inA))).toBe(inA)
  })

  it('saves the first root for Agenda and the shown location for a keyword view once the origin is gone', () => {
    const firstRoot = { currentParentId: null, selectedNodeId: 'a' }
    const inAgenda = { currentParentId: agendaDayId(day), selectedNodeId: 'note' }

    expect(savedTreeLocation(agenda(gone))).toEqual(firstRoot)
    expect(agendaReturnLocation(document, notebook(inAgenda))).toEqual(firstRoot)
    expect(savedTreeLocation(keywords(gone))).toBe(shown)
    expect(validKeywordOrigin(keywords(gone))).toBeUndefined()
    expect(validKeywordOrigin(keywords(inA))).toEqual({ location: inA, cursor: 3 })
  })

  it('records the origin as recorded, before any validity check', () => {
    expect(recordedTreeOrigin(tree, 5)).toEqual({ location: inA, cursor: 5 })
    expect(recordedTreeOrigin(agenda(gone), 5)).toEqual({ location: gone, cursor: 2 })
    expect(recordedTreeOrigin(keywords(gone), 5)).toEqual({ location: gone, cursor: 3 })
  })

  it('keeps Back positions along the Agenda origin as recorded or the displayed parent', () => {
    expect(backPathParentId(tree)).toBe('a')
    expect(backPathParentId(agenda(gone))).toBe('a')
    expect(backPathParentId(keywords(inA))).toBeNull()
  })

  it('saves Agenda and a keyword kept in its tab as the active view', () => {
    expect(savedActiveView(tree)).toEqual({})
    expect(savedActiveView(agenda(inA))).toEqual({ agenda: true })
    expect(savedActiveView(keywords(inA))).toEqual({})
    expect(savedActiveView(keywords(inA, true))).toEqual({ keyword: 'Alex' })
  })
})
