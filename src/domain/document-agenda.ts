import { calendarDateOf, formatCanonicalDate, type DayNumber } from './calendar-date'
import { indexedAgendaRootId, locateNode } from './document-index'
import type { Document, LocatedNode, NodeId, TreeNode } from './document-types'

export function agendaDayId(day: DayNumber): NodeId {
  return `agenda-day:${day}`
}

export function dayFromAgendaId(id: NodeId): DayNumber | undefined {
  const match = /^agenda-day:(-?\d+)(?:~([1-9]\d*))?$/.exec(id)
  if (match === null) return undefined
  const day = Number(match[1])
  if (String(day) !== match[1] || (match[2] !== undefined && !Number.isSafeInteger(Number(match[2])))) return undefined
  try {
    calendarDateOf(day)
    return day
  } catch {
    return undefined
  }
}

/** The stored ID can have a suffix when the default ID is already used by an ordinary note. */
export function agendaParentId(document: Document, day: DayNumber): NodeId {
  const canonical = agendaDayId(day)
  return indexedAgendaRootId(document, canonical) ?? canonical
}

export function agendaRootOf(document: Document, located: LocatedNode): TreeNode | undefined {
  const root = located.ancestors[0] ?? located.node
  return document.agendaDays?.includes(root) ? root : undefined
}

export function agendaDayOfNode(document: Document, id: NodeId): DayNumber | undefined {
  const located = locateNode(document, id)
  const root = located === undefined ? undefined : agendaRootOf(document, located)
  return root === undefined ? undefined : dayFromAgendaId(root.id)
}

export function withAgendaDay(document: Document, day: DayNumber): Document {
  const canonical = agendaDayId(day)
  if (indexedAgendaRootId(document, canonical) !== undefined) return document
  let id = canonical
  for (let suffix = 1; locateNode(document, id) !== undefined; suffix++) id = `${canonical}~${suffix}`
  const root = { id, text: formatCanonicalDate(calendarDateOf(day)), children: [] }
  return { ...document, agendaDays: [...(document.agendaDays ?? []), root] }
}
