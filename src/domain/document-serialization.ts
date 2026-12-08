import {
  EMPTY_PERSISTED_VIEW,
  MAX_DOCUMENT_DEPTH,
  type AttachmentReference,
  type BuildNode,
  type Document,
  type LinkRange,
  type Location,
  type NodeId,
  type PersistedEditorState,
  type PersistedAgendaFolds,
  type PersistedView,
  type PersistedWorkspaceTab,
  type PersistedWorkspaceTabs,
  type TreeNode,
} from './document-types'
import { isValidLocation } from './document-operations'
import { normalizeLinks } from './document-links'
import { findKeyword, keywordKey, normalizeKeywordList } from './keywords'
import { isValidAttachmentId } from './document-attachments'
import { isValidAttachmentDimensions } from './attachment-dimensions'
import { MAX_DOCUMENT_DEPTH_ERROR } from './product-messages'
import { buildNodeIndex, locateNode } from './document-index'
import { calendarDateOf, dayNumberOf, formatCanonicalDate, weekdayOf } from './calendar-date'
import { agendaDayOfNode, dayFromAgendaId } from './document-agenda'

// Documents are immutable. Remember validation, without retaining an ID set for every history snapshot.
const validatedDocuments = new WeakSet<Document>()
const agendaSchemaVersion = 8
const currentVersion = agendaSchemaVersion

function assertAgendaDays(value: unknown, version = currentVersion): void {
  if (value === undefined) return
  if (version < agendaSchemaVersion) throw new Error('The saved Agenda needs document format version 8.')
  if (!Array.isArray(value)) throw new Error('Agenda days must be an array.')
  const days = new Set<number>()
  for (const root of value) {
    const day = isRecord(root) && typeof root.id === 'string' ? dayFromAgendaId(root.id) : undefined
    if (
      day === undefined ||
      days.has(day) ||
      !isRecord(root) ||
      root.text !== formatCanonicalDate(calendarDateOf(day)) ||
      root.links !== undefined ||
      root.attachment !== undefined ||
      root.marked !== undefined ||
      root.starred !== undefined ||
      root.struckThrough !== undefined
    )
      throw new Error('The saved Agenda day is invalid.')
    days.add(day)
  }
}

export function hasNewerDocumentVersion(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.version === 'number' &&
    Number.isInteger(value.version) &&
    value.version > currentVersion
  )
}

/**
 * The view state to persist. `expandedIds` is the root view and `starredExpandedIds` the views of
 * starred nodes; either may hold ids of nodes the document no longer contains, and the second may hold
 * views of nodes that are missing or no longer starred.
 */
export interface ViewState {
  readonly expandedIds: Iterable<NodeId>
  readonly starredExpandedIds?: StarredViews
  readonly selectedRowTop?: number
  readonly agendaFolds?: PersistedAgendaFolds
  /** An inactive tab's place may no longer apply to the document; it is saved as §27.3 would show it. */
  readonly workspaceTabs?: PersistedWorkspaceTabs
}

/** Starred views as the running session keeps them, or as a parsed file holds them. */
type StarredViews = ReadonlyMap<NodeId, Iterable<NodeId>> | Readonly<Record<NodeId, readonly NodeId[]>>

function starredViewEntries(views: StarredViews | undefined): Iterable<readonly [NodeId, Iterable<NodeId>]> {
  if (views === undefined) return []
  return isViewMap(views) ? views : Object.entries(views)
}

function isViewMap(views: StarredViews): views is ReadonlyMap<NodeId, Iterable<NodeId>> {
  return views instanceof Map
}

/**
 * Serializes the current schema. Expansion choices are remembered for the running session, including
 * for nodes an undo could restore, but only ids of nodes the saved document contains are written, and
 * only starred nodes' views, so the file never accumulates choices for deleted nodes or removed stars.
 */
export function serializeState(
  document: Document,
  location: Location,
  view: ViewState = EMPTY_PERSISTED_VIEW,
): PersistedEditorState {
  if (!validatedDocuments.has(document)) {
    assertDocumentIds(document)
    validatedDocuments.add(document)
  }
  if (!isValidLocation(document, location) || agendaDayOfNode(document, location.selectedNodeId) !== undefined) {
    throw new Error('The selected node is not valid for the persisted location.')
  }
  const nodeIndex = buildNodeIndex(document)
  const exists = (id: NodeId): boolean => nodeIndex.has(id)
  const expandedIds: NodeId[] = []
  for (const id of view.expandedIds) if (exists(id)) expandedIds.push(id)
  const starredExpandedIds = starredViews(document, starredViewEntries(view.starredExpandedIds), exists)
  const agendaFolds = normalizeAgendaFolds(view.agendaFolds)
  const workspaceTabs =
    view.workspaceTabs === undefined ? undefined : settledWorkspaceTabs(document, view.workspaceTabs)
  return {
    version: document.agendaDays === undefined ? 7 : currentVersion,
    document,
    location: { ...location },
    view: {
      expandedIds,
      ...(starredExpandedIds === undefined ? {} : { starredExpandedIds }),
      ...(view.selectedRowTop === undefined ? {} : { selectedRowTop: view.selectedRowTop }),
      ...(agendaFolds === undefined ? {} : { agendaFolds }),
      ...(workspaceTabs === undefined ? {} : { workspaceTabs }),
    },
  }
}

/**
 * Copies the tab list field by field and settles each inactive tab's place against the document: a place
 * that no longer applies is replaced as a tab that becomes active replaces it (`docs/PRODUCT.md` §27.3),
 * so the file never names a node it does not contain.
 */
function settledWorkspaceTabs(document: Document, tabs: PersistedWorkspaceTabs): PersistedWorkspaceTabs {
  return {
    active: tabs.active,
    list: tabs.list.map((tab, index): PersistedWorkspaceTab => {
      // A removed keyword leaves the tab at its Tree origin, as a restart then shows it.
      const keyword = tab.keyword === undefined ? undefined : findKeyword(document, keywordKey(tab.keyword))
      const flags = {
        ...(tab.agenda === true ? { agenda: true as const } : {}),
        ...(keyword === undefined ? {} : { keyword }),
        ...(tab.pinned === true ? { pinned: true as const } : {}),
      }
      if (index === tabs.active || tab.location === undefined) return flags
      const location = settledTabLocation(document, tab.location)
      const kept = location === tab.location && tab.agenda !== true && tab.selectedRowTop !== undefined
      return {
        location: { currentParentId: location.currentParentId, selectedNodeId: location.selectedNodeId },
        ...(kept ? { selectedRowTop: tab.selectedRowTop } : {}),
        ...flags,
      }
    }),
  }
}

/**
 * A saved Tree place, or the place that replaces it when it no longer applies: its current parent with the
 * heading selected while that parent is a Tree node, otherwise the top level (`docs/PRODUCT.md` §27.3).
 */
function settledTabLocation(document: Document, location: Location): Location {
  if (isTreeLocation(document, location)) return location
  const parentId = location.currentParentId
  if (parentId !== null && isTreeLocation(document, { currentParentId: parentId, selectedNodeId: parentId }))
    return { currentParentId: parentId, selectedNodeId: parentId }
  return { currentParentId: null, selectedNodeId: document.roots[0]!.id }
}

function isTreeLocation(document: Document, location: Location): boolean {
  return isValidLocation(document, location) && agendaDayOfNode(document, location.selectedNodeId) === undefined
}

/**
 * Keeps the views of starred nodes the document contains and, within them, ids of existing nodes. An
 * empty view is kept: it records that every fold is closed, unlike a missing view, which is inherited.
 * `Object.fromEntries` defines each id as an own property, so no id can reach the object prototype.
 */
function starredViews(
  document: Document,
  views: Iterable<readonly [NodeId, Iterable<NodeId>]>,
  exists: (id: NodeId) => boolean,
): Readonly<Record<NodeId, readonly NodeId[]>> | undefined {
  const entries: Array<[NodeId, NodeId[]]> = []
  for (const [ownerId, ids] of views) {
    if (locateNode(document, ownerId)?.node.starred !== true) continue
    entries.push([ownerId, [...ids].filter(exists)])
  }
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

function isSupportedVersion(version: unknown): version is PersistedEditorState['version'] {
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 && version <= currentVersion
}

/** Version 3 added the view block; subsequent content schema versions retain it. */
function hasView(version: unknown): boolean {
  return isSupportedVersion(version) && version >= 3
}

/**
 * Checks the view shape of a state of version 3 or later. An expanded id or a starred view that names no node is
 * tolerated, since it cannot display anything; a malformed view is rejected like any other malformed
 * field.
 */
function assertView(value: Record<string, unknown>): void {
  if (!hasView(value.version)) return
  const view = value.view
  // Number.isFinite already rejects non-numbers; removing only typeof is equivalent.
  if (
    !isRecord(view) ||
    !isIdList(view.expandedIds) ||
    (view.starredExpandedIds !== undefined && !isStarredViews(view.starredExpandedIds)) ||
    (view.selectedRowTop !== undefined && !isRowTop(view.selectedRowTop)) ||
    (view.agendaFolds !== undefined && !isAgendaFolds(view.agendaFolds)) ||
    (view.workspaceTabs !== undefined && !isWorkspaceTabs(view.workspaceTabs))
  ) {
    throw new Error('The saved view state is invalid.')
  }
}

function isRowTop(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * A tab list with at least one tab, an active index inside it, and at most one tab that shows Agenda
 * (`docs/PRODUCT.md` §23.1). Only inactive tabs carry a place. A place may name nodes the document no longer
 * contains; parsing replaces it as §27.3 does. A tab that shows Agenda names no keyword; a keyword the document
 * no longer has is dropped when parsed.
 */
function isWorkspaceTabs(value: unknown): value is PersistedWorkspaceTabs {
  if (!isRecord(value) || !Array.isArray(value.list) || value.list.length === 0) return false
  const { active, list } = value
  if (typeof active !== 'number' || !Number.isInteger(active) || active < 0 || active >= list.length) return false
  let agendaTabs = 0
  const valid = list.every((tab: unknown, index) => {
    if (
      !isRecord(tab) ||
      (tab.agenda !== undefined && tab.agenda !== true) ||
      (tab.keyword !== undefined && (typeof tab.keyword !== 'string' || tab.agenda === true)) ||
      (tab.pinned !== undefined && tab.pinned !== true) ||
      (tab.selectedRowTop !== undefined && !isRowTop(tab.selectedRowTop))
    )
      return false
    if (tab.agenda === true) agendaTabs += 1
    return index === active
      ? tab.location === undefined && tab.selectedRowTop === undefined
      : isLocationShape(tab.location)
  })
  return valid && agendaTabs <= 1
}

function isLocationShape(value: unknown): value is Location {
  return (
    isRecord(value) &&
    (value.currentParentId === null || (typeof value.currentParentId === 'string' && value.currentParentId !== '')) &&
    typeof value.selectedNodeId === 'string' &&
    value.selectedNodeId !== ''
  )
}

function isIdList(value: unknown): value is NodeId[] {
  return Array.isArray(value) && value.every((id) => typeof id === 'string' && id.length > 0)
}

function isStarredViews(value: unknown): value is Record<NodeId, NodeId[]> {
  return isRecord(value) && Object.entries(value).every(([ownerId, ids]) => ownerId.length > 0 && isIdList(ids))
}

const firstDay = dayNumberOf({ year: 0, month: 1, day: 1 })
const lastDay = dayNumberOf({ year: 9999, month: 12, day: 31 })
const firstWeek = firstDay - weekdayOf(firstDay)
const lastWeek = lastDay - weekdayOf(lastDay)

function isAgendaFolds(value: unknown): value is PersistedAgendaFolds {
  return (
    isRecord(value) &&
    Array.isArray(value.days) &&
    value.days.every((day) => Number.isInteger(day) && day >= firstDay && day <= lastDay) &&
    Array.isArray(value.overdueWeeks) &&
    value.overdueWeeks.every(
      (week) => Number.isInteger(week) && week >= firstWeek && week <= lastWeek && weekdayOf(week) === 0,
    )
  )
}

function normalizeAgendaFolds(value: PersistedAgendaFolds | undefined): PersistedAgendaFolds | undefined {
  if (value === undefined || (value.days.length === 0 && value.overdueWeeks.length === 0)) return undefined
  return { days: [...new Set(value.days)], overdueWeeks: [...new Set(value.overdueWeeks)] }
}

export function validatePersistedState(value: unknown): PersistedEditorState {
  if (
    !isRecord(value) ||
    !isSupportedVersion(value.version) ||
    !isRecord(value.document) ||
    !isRecord(value.location)
  ) {
    throw new Error('The saved document has an unsupported format.')
  }
  assertView(value)
  assertKeywords(value.document.keywords)

  const roots = value.document.roots
  // walkNodes repeats this array check with the same error before reading any root.
  if (!Array.isArray(roots)) {
    throw new Error('Node children must be an array.')
  }
  const currentParentId = value.location.currentParentId
  const selectedNodeId = value.location.selectedNodeId
  const parentOf = new Map<NodeId, NodeId | null>()
  let selectedFound = false
  // Parent membership is a fast rejection. Even if this flag/check is bypassed,
  // the selected node's validated parent chain cannot reach a missing/unrelated ID.
  let currentParentFound = false
  const nodeIds = new Set<NodeId>()
  walkNodes(roots, nodeIds, false, (id, parentId) => {
    parentOf.set(id, parentId)
    if (id === selectedNodeId) selectedFound = true
    if (id === currentParentId) currentParentFound = true
  })
  const days = value.document.agendaDays
  assertAgendaDays(days, value.version)
  if (days !== undefined) walkNodes(days, nodeIds, false)
  if (roots.length === 0) {
    throw new Error('The saved document must contain at least one root node.')
  }
  if ((typeof currentParentId !== 'string' && currentParentId !== null) || typeof selectedNodeId !== 'string') {
    throw new Error('The saved document location is invalid.')
  }
  if (!isLocationReachable(selectedFound, currentParentFound, currentParentId, selectedNodeId, parentOf)) {
    throw new Error('The saved document location does not match its tree.')
  }
  return value as unknown as PersistedEditorState
}

/**
 * Mirrors `isValidLocation` (`document-operations.ts`) for the pre-parse structural check: the
 * selected node must be the current parent itself or any of its descendants, at any depth, since
 * inline expansion can display and select a descendant below a direct child.
 */
function isLocationReachable(
  selectedFound: boolean,
  currentParentFound: boolean,
  currentParentId: NodeId | null,
  selectedNodeId: NodeId,
  parentOf: ReadonlyMap<NodeId, NodeId | null>,
): boolean {
  if (!selectedFound) return false
  if (currentParentId === null) return true
  if (!currentParentFound) return false
  let cursor: NodeId | null | undefined = selectedNodeId
  // The first cursor is a validated string; subsequent cursors use ?? null, never undefined.
  while (cursor !== null && cursor !== undefined) {
    if (cursor === currentParentId) return true
    cursor = parentOf.get(cursor) ?? null
  }
  return false
}

/**
 * Parses and migrates a saved state to the current schema. A version 1 or 2 file predates persisted
 * view state and loads with every node collapsed; expanded ids that name no node are dropped. A
 * version 1 to 3 file predates strikethrough, so none of its nodes is struck through.
 */
export function parsePersistedState(value: unknown): PersistedEditorState {
  if (
    !isRecord(value) ||
    !isSupportedVersion(value.version) ||
    !isRecord(value.document) ||
    !isRecord(value.location)
  ) {
    throw new Error('The saved document has an unsupported format.')
  }
  assertView(value)

  const nodeIds = new Set<NodeId>()
  const keywords = parseKeywords(value.document.keywords)
  const roots = parseNodes(value.document.roots, nodeIds)
  const days = value.document.agendaDays
  assertAgendaDays(days, value.version)
  const document: Document = {
    roots,
    ...(days === undefined ? {} : { agendaDays: parseNodes(days, nodeIds) }),
    ...(keywords.length === 0 ? {} : { keywords }),
  }
  if (document.roots.length === 0) {
    throw new Error('The saved document must contain at least one root node.')
  }
  const currentParentId = value.location.currentParentId
  const selectedNodeId = value.location.selectedNodeId
  if ((typeof currentParentId !== 'string' && currentParentId !== null) || typeof selectedNodeId !== 'string') {
    throw new Error('The saved document location is invalid.')
  }
  const location = { currentParentId, selectedNodeId }
  if (!isValidLocation(document, location) || agendaDayOfNode(document, selectedNodeId) !== undefined) {
    throw new Error('The saved document location does not match its tree.')
  }
  validatedDocuments.add(document)
  return {
    version: document.agendaDays === undefined ? 7 : currentVersion,
    document,
    location,
    view: parseView(value, nodeIds, document),
  }
}

function parseView(value: Record<string, unknown>, nodeIds: ReadonlySet<NodeId>, document: Document): PersistedView {
  if (!hasView(value.version) || !isRecord(value.view)) return EMPTY_PERSISTED_VIEW
  const exists = (id: NodeId): boolean => nodeIds.has(id)
  const expandedIds = (value.view.expandedIds as string[]).filter(exists)
  const savedStarredViews = value.view.starredExpandedIds as Record<NodeId, NodeId[]> | undefined
  const starredExpandedIds = starredViews(document, starredViewEntries(savedStarredViews), exists)
  const selectedRowTop = value.view.selectedRowTop
  const agendaFolds = normalizeAgendaFolds(value.view.agendaFolds as PersistedAgendaFolds | undefined)
  const savedTabs = value.view.workspaceTabs as PersistedWorkspaceTabs | undefined
  const workspaceTabs = savedTabs === undefined ? undefined : settledWorkspaceTabs(document, savedTabs)
  return {
    expandedIds,
    ...(starredExpandedIds === undefined ? {} : { starredExpandedIds }),
    ...(typeof selectedRowTop === 'number' ? { selectedRowTop } : {}),
    ...(agendaFolds === undefined ? {} : { agendaFolds }),
    ...(workspaceTabs === undefined ? {} : { workspaceTabs }),
  }
}

export function assertDocument(document: Document): void {
  assertDocumentIds(document)
}

function assertDocumentIds(document: Document): Set<NodeId> {
  if (!Array.isArray(document.roots) || document.roots.length === 0) {
    throw new Error('A document must contain at least one root node.')
  }
  const nodeIds = new Set<NodeId>()
  walkNodes(document.roots, nodeIds, false)
  assertAgendaDays(document.agendaDays)
  if (document.agendaDays !== undefined) walkNodes(document.agendaDays, nodeIds, false)
  return nodeIds
}

function parseNodes(value: unknown, nodeIds: Set<NodeId>): TreeNode[] {
  return walkNodes(value, nodeIds, true)
}

type NodeObserver = (id: NodeId, parentId: NodeId | null) => void

function walkNodes(value: unknown, nodeIds: Set<NodeId>, build: false, observe?: NodeObserver): void
function walkNodes(value: unknown, nodeIds: Set<NodeId>, build: true, observe?: NodeObserver): TreeNode[]
function walkNodes(
  value: unknown,
  nodeIds: Set<NodeId>,
  build: boolean,
  observe?: NodeObserver,
): TreeNode[] | undefined {
  if (!Array.isArray(value)) {
    throw new Error('Node children must be an array.')
  }

  const output: BuildNode[] | undefined = build ? [] : undefined
  const stack: Array<{
    input: unknown[]
    index: number
    output: BuildNode[] | undefined
    depth: number
    parentId: NodeId | null
  }> = [{ input: value, index: 0, output, depth: 1, parentId: null }]

  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!
    if (frame.index >= frame.input.length) {
      stack.pop()
      continue
    }
    const candidate = frame.input[frame.index]
    frame.index += 1
    if (frame.depth > MAX_DOCUMENT_DEPTH) {
      throw new Error(MAX_DOCUMENT_DEPTH_ERROR)
    }
    if (
      !isRecord(candidate) ||
      typeof candidate.id !== 'string' ||
      candidate.id.length === 0 ||
      typeof candidate.text !== 'string' ||
      (candidate.struckThrough !== undefined && candidate.struckThrough !== true) ||
      (candidate.starred !== undefined && candidate.starred !== true) ||
      (candidate.marked !== undefined && candidate.marked !== true)
    ) {
      throw new Error('A saved node is invalid.')
    }
    if (nodeIds.has(candidate.id)) {
      throw new Error('Node IDs must be unique.')
    }
    nodeIds.add(candidate.id)
    observe?.(candidate.id, frame.parentId)
    const attachment = parseAttachment(candidate.attachment)
    const links = parseLinks(candidate.links, candidate.text)
    const children = candidate.children
    if (!Array.isArray(children)) {
      throw new Error('Node children must be an array.')
    }
    let childOutput: BuildNode[] | undefined
    if (frame.output !== undefined) {
      const node: BuildNode = {
        id: candidate.id,
        text: candidate.text,
        ...(links.length === 0 ? {} : { links }),
        ...(attachment === undefined ? {} : { attachment }),
        ...(candidate.struckThrough === true ? { struckThrough: true as const } : {}),
        ...(candidate.starred === true && candidate.marked !== true ? { starred: true as const } : {}),
        ...(candidate.marked === true ? { marked: true as const } : {}),
        children: [],
      }
      frame.output.push(node)
      childOutput = node.children
    }
    stack.push({ input: children, index: 0, output: childOutput, depth: frame.depth + 1, parentId: candidate.id })
  }

  return output
}

/** Version 7 keywords: absent, or an array of strings (ADR 0032). */
function assertKeywords(value: unknown): void {
  if (value !== undefined && (!Array.isArray(value) || !value.every((keyword) => typeof keyword === 'string'))) {
    throw new Error('Saved keywords are invalid.')
  }
}

function parseKeywords(value: unknown): readonly string[] {
  assertKeywords(value)
  return value === undefined ? [] : normalizeKeywordList(value as string[])
}

function parseLinks(value: unknown, text: string): LinkRange[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('Saved links are invalid.')
  return normalizeLinks(
    value.map((candidate) => {
      if (
        !isRecord(candidate) ||
        !Number.isInteger(candidate.start) ||
        !Number.isInteger(candidate.end) ||
        typeof candidate.url !== 'string'
      ) {
        throw new Error('Saved links are invalid.')
      }
      return { start: candidate.start as number, end: candidate.end as number, url: candidate.url }
    }),
    text,
    true,
    true,
  )
}

function parseAttachment(value: unknown): AttachmentReference | undefined {
  if (value === undefined) {
    return undefined
  }
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !isValidAttachmentId(value.id) ||
    value.mimeType !== 'image/png' ||
    (value.searchText !== undefined && (typeof value.searchText !== 'string' || value.searchText.length > 1_048_576))
  ) {
    throw new Error('A saved attachment is invalid.')
  }
  // Unlike searchText, an invalid size does not reject the document: it is dropped here and read again
  // from the image header after load (`docs/ARCHITECTURE.md` §13).
  const sized = isValidAttachmentDimensions(value.width, value.height)
  return {
    id: value.id,
    mimeType: value.mimeType,
    ...(value.searchText === undefined ? {} : { searchText: value.searchText as string }),
    ...(sized ? { width: value.width as number, height: value.height as number } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
