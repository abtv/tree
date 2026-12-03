import type { DayNumber } from '../domain/calendar-date'
import { agendaParentId, dayFromAgendaId } from '../domain/document-agenda'
import { locateNode, type Document, type Location, type TreeNode } from '../domain/document'
import { agendaWeekDays, offsetAgendaDay } from './agenda-state'
import { buildVisibleRows, type VisibleRow } from './visible-rows'

export interface AgendaNotebook {
  readonly today: DayNumber
  readonly weekStart: DayNumber
  readonly day: DayNumber
  readonly mode: 'week' | 'day'
  readonly headingSelected: boolean
  readonly collapsedDays: ReadonlySet<DayNumber>
  readonly focusedCollapsed?: boolean
  readonly returnToWeek?: {
    readonly weekStart: DayNumber
    readonly day: DayNumber
    readonly noteId?: string
    readonly cursor: number
  }
  readonly origin: { readonly location: Location; readonly cursor: number }
}

export interface AgendaNotebookSection {
  readonly day: DayNumber
  readonly parentId: string
  readonly nodes: readonly TreeNode[]
  readonly rows: readonly VisibleRow[]
  readonly populated: boolean
  readonly collapsed: boolean
}

const noRows: readonly VisibleRow[] = []
const populatedDaysByRoots = new WeakMap<readonly TreeNode[], readonly DayNumber[]>()
const visibleByDayChildren = new WeakMap<
  readonly TreeNode[],
  {
    parentId: string
    expanded: ReadonlySet<string>
    rows: readonly VisibleRow[]
  }
>()

function dayRows(nodes: readonly TreeNode[], parentId: string, expanded: ReadonlySet<string>): readonly VisibleRow[] {
  if (nodes.length === 0) return noRows
  const previous = visibleByDayChildren.get(nodes)
  if (previous?.parentId === parentId && previous.expanded === expanded) return previous.rows
  const rows = buildVisibleRows(nodes, (id) => expanded.has(id), parentId)
  visibleByDayChildren.set(nodes, { parentId, expanded, rows })
  return rows
}

/** Stop before any step that could land on a note. Empty stretches need no intermediate focus intents. */
export function advanceNotebookHeadings(
  document: Document,
  notebook: AgendaNotebook,
  step: -1 | 1,
  count: number,
): DayNumber {
  const { day } = notebook
  const limit = offsetAgendaDay(day, step * count)
  const roots = document.agendaDays
  if (roots === undefined || roots.length === 0) return limit
  let populated = populatedDaysByRoots.get(roots)
  if (populated === undefined) {
    const days: DayNumber[] = []
    for (const root of roots) {
      if (root.children.length === 0) continue
      const date = dayFromAgendaId(root.id)
      if (date !== undefined) days.push(date)
    }
    populated = days.sort((left, right) => left - right)
    populatedDaysByRoots.set(roots, populated)
  }

  let low = 0
  let high = populated.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (populated[mid]! < day) low = mid + 1
    else high = mid
  }

  if (step < 0) {
    const previous = populated[low - 1]
    return previous === undefined ? limit : Math.max(limit, previous + 1)
  }
  const currentPopulated = populated[low] === day
  if (currentPopulated && !notebook.collapsedDays.has(day)) return day
  const next = populated[low + Number(currentPopulated)]
  return next === undefined ? limit : Math.min(limit, next)
}

export function agendaNotebookSections(
  document: Document,
  notebook: AgendaNotebook,
  expanded: ReadonlySet<string>,
): readonly AgendaNotebookSection[] {
  const days = notebook.mode === 'week' ? agendaWeekDays(notebook.weekStart) : [notebook.day]
  return days.map((day) => agendaNotebookSection(document, notebook, expanded, day))
}

export function agendaNotebookSection(
  document: Document,
  notebook: AgendaNotebook,
  expanded: ReadonlySet<string>,
  day: DayNumber,
): AgendaNotebookSection {
  const parentId = agendaParentId(document, day)
  const located = document.agendaDays === undefined ? undefined : locateNode(document, parentId)
  const children = located !== undefined && located.siblings === document.agendaDays ? located.node.children : []
  const folded = notebook.mode === 'day' ? notebook.focusedCollapsed === true : notebook.collapsedDays.has(day)
  const nodes = folded ? [] : children
  return {
    day,
    parentId,
    nodes,
    rows: dayRows(nodes, parentId, expanded),
    collapsed: folded,
    populated: children.length > 0,
  }
}
