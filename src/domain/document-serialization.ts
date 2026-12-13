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
  type PersistedView,
  type PersistedWorkspaceTab,
  type PersistedWorkspaceTabs,
  type TreeNode,
} from './document-types'
import { isValidLocation } from './document-operations'
import { normalizeLinks } from './document-links'
import { normalizeKeywordList } from './keywords'
import { isValidAttachmentId } from './document-attachments'
import { isValidAttachmentDimensions } from './attachment-dimensions'
import { INVALID_ARCHIVE_ERROR, MAX_DOCUMENT_DEPTH_ERROR } from './product-messages'
import { buildNodeIndex, locateNode } from './document-index'

// Documents are immutable. Remember validation, without retaining an ID set for every history snapshot.
const validatedDocuments = new WeakSet<Document>()

/** Older readers must recognize large archives as newer files before attempting recovery. */
const version9ArchiveLimit = 500
const writtenVersion = 7

/**
 * Version 10 lifts the archive size limit from version 9. Version 8 added `document.agendaDays`, the notes of the removed
 * Agenda, with `view.agendaFolds` and an `agenda` flag on a workspace tab. Both readers accept such a
 * file and ignore those fields without checking them, so a file that an earlier build saved never
 * becomes an invalid candidate; parsing drops them (ADR 0040).
 */
const newestReadableVersion = 10

function versionFor(document: Document, tabs: PersistedWorkspaceTabs | undefined): 7 | 9 | 10 {
  if ((document.trash?.length ?? 0) > version9ArchiveLimit) return 10
  return document.trash?.length || tabs?.list.some((tab) => tab.trash) ? 9 : writtenVersion
}

export function hasNewerDocumentVersion(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.version === 'number' &&
    Number.isInteger(value.version) &&
    value.version > newestReadableVersion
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
  /** An inactive tab's place may no longer apply to the document; it is saved as §27.3 would show it. */
  readonly workspaceTabs?: PersistedWorkspaceTabs
  readonly tabColumnWidth?: number
  readonly tabColumnHidden?: true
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
  if (!isValidLocation(document, location)) {
    throw new Error('The selected node is not valid for the persisted location.')
  }
  const nodeIndex = buildNodeIndex(document)
  const exists = (id: NodeId): boolean => nodeIndex.has(id)
  const expandedIds: NodeId[] = []
  for (const id of view.expandedIds) if (exists(id)) expandedIds.push(id)
  const starredExpandedIds = starredViews(document, starredViewEntries(view.starredExpandedIds), exists)
  const workspaceTabs =
    view.workspaceTabs === undefined ? undefined : settledWorkspaceTabs(document, view.workspaceTabs)
  return {
    version: versionFor(document, workspaceTabs),
    document,
    location: { ...location },
    view: {
      expandedIds,
      ...(starredExpandedIds === undefined ? {} : { starredExpandedIds }),
      ...(view.selectedRowTop === undefined ? {} : { selectedRowTop: view.selectedRowTop }),
      ...(workspaceTabs === undefined ? {} : { workspaceTabs }),
      ...(isTabColumnWidth(view.tabColumnWidth) ? { tabColumnWidth: view.tabColumnWidth } : {}),
      ...(view.tabColumnHidden === true ? { tabColumnHidden: true as const } : {}),
    },
  }
}

/**
 * A tab column width the file keeps (`docs/PRODUCT.md` §27.4): a finite positive number of CSS pixels. The
 * validators accept a value of another shape and parsing drops it, because rejecting the file would load an
 * older generation and lose the latest edits (§1.1) for a width the next drag restores.
 */
export function isTabColumnWidth(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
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
      const flags = {
        ...(tab.pinned === true ? { pinned: true as const } : {}),
        ...(tab.trash === true ? { trash: true as const } : {}),
      }
      if (index === tabs.active || tab.location === undefined) return flags
      const location = settledTabLocation(document, tab.location)
      const kept = location === tab.location && tab.selectedRowTop !== undefined
      return {
        location: { currentParentId: location.currentParentId, selectedNodeId: location.selectedNodeId },
        ...(kept ? { selectedRowTop: tab.selectedRowTop } : {}),
        ...(tab.leftOrder === undefined ? {} : { leftOrder: tab.leftOrder }),
        ...flags,
      }
    }),
  }
}

/**
 * A saved place, or the place that replaces it when it no longer applies: its current parent with the
 * heading selected while that parent exists, otherwise the top level (`docs/PRODUCT.md` §27.3).
 */
function settledTabLocation(document: Document, location: Location): Location {
  if (isValidLocation(document, location)) return location
  const parentId = location.currentParentId
  if (parentId !== null && isValidLocation(document, { currentParentId: parentId, selectedNodeId: parentId }))
    return { currentParentId: parentId, selectedNodeId: parentId }
  return { currentParentId: null, selectedNodeId: document.roots[0]!.id }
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
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 && version <= newestReadableVersion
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
    (view.workspaceTabs !== undefined && !isWorkspaceTabs(view.workspaceTabs))
  ) {
    throw new Error('The saved view state is invalid.')
  }
}

function isRowTop(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * A tab list with at least one tab and an active index inside it. Only inactive tabs carry a place. A place
 * may name nodes the document no longer contains; parsing replaces it as §27.3 does. The `agenda` flag of a
 * tab that showed the removed Agenda (ADR 0040) and the `keyword` of a tab that showed the removed keyword view
 * (ADR 0041) are ignored, so that tab reopens at its saved Tree place.
 */
function isWorkspaceTabs(value: unknown): value is PersistedWorkspaceTabs {
  if (!isRecord(value) || !Array.isArray(value.list) || value.list.length === 0) return false
  const { active, list } = value
  if (typeof active !== 'number' || !Number.isInteger(active) || active < 0 || active >= list.length) return false
  let hasTrashTab = false
  return list.every((tab: unknown, index) => {
    if (
      !isRecord(tab) ||
      (tab.pinned !== undefined && tab.pinned !== true) ||
      (tab.trash !== undefined && tab.trash !== true) ||
      (tab.leftOrder !== undefined &&
        (typeof tab.leftOrder !== 'number' ||
          !Number.isInteger(tab.leftOrder) ||
          tab.leftOrder < 0 ||
          tab.leftOrder >= list.length)) ||
      (tab.selectedRowTop !== undefined && !isRowTop(tab.selectedRowTop))
    )
      return false
    if (tab.trash === true) {
      if (hasTrashTab) return false
      hasTrashTab = true
    }
    return index === active
      ? tab.location === undefined && tab.selectedRowTop === undefined && tab.leftOrder === undefined
      : isLocationShape(tab.location)
  })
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
  if (roots.length === 0) {
    throw new Error('The saved document must contain at least one root node.')
  }
  if ((typeof currentParentId !== 'string' && currentParentId !== null) || typeof selectedNodeId !== 'string') {
    throw new Error('The saved document location is invalid.')
  }
  if (!isLocationReachable(selectedFound, currentParentFound, currentParentId, selectedNodeId, parentOf)) {
    throw new Error('The saved document location does not match its tree.')
  }
  const trash = trashRoots(value.document.trash, value.version)
  if (trash !== undefined) walkNodes(trash, nodeIds, false)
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

  // Domain documents are immutable and already normalized, so one validated in memory is kept, not copied.
  const known = value.document as unknown as Document
  const trash = trashRoots(value.document.trash, value.version)
  const document = validatedDocuments.has(known) ? known : parseDocument(value.document, trash)
  if (document.roots.length === 0) {
    throw new Error('The saved document must contain at least one root node.')
  }
  const currentParentId = value.location.currentParentId
  const selectedNodeId = value.location.selectedNodeId
  if ((typeof currentParentId !== 'string' && currentParentId !== null) || typeof selectedNodeId !== 'string') {
    throw new Error('The saved document location is invalid.')
  }
  const location = { currentParentId, selectedNodeId }
  if (!isValidLocation(document, location)) {
    throw new Error('The saved document location does not match its tree.')
  }
  validatedDocuments.add(document)
  const view = parseView(value, document)
  return {
    version: versionFor(document, view.workspaceTabs),
    document,
    location,
    view,
  }
}

function parseDocument(value: Record<string, unknown>, trash: unknown[] | undefined): Document {
  const nodeIds = new Set<NodeId>()
  const keywords = parseKeywords(value.keywords)
  const roots = parseNodes(value.roots, nodeIds)
  return {
    roots,
    ...(trash?.length ? { trash: parseNodes(trash, nodeIds) } : {}),
    ...(keywords.length === 0 ? {} : { keywords }),
  }
}

function parseView(value: Record<string, unknown>, document: Document): PersistedView {
  if (!hasView(value.version) || !isRecord(value.view)) return EMPTY_PERSISTED_VIEW
  const index = buildNodeIndex(document)
  const exists = (id: NodeId): boolean => index.has(id)
  const expandedIds = (value.view.expandedIds as string[]).filter(exists)
  const savedStarredViews = value.view.starredExpandedIds as Record<NodeId, NodeId[]> | undefined
  const starredExpandedIds = starredViews(document, starredViewEntries(savedStarredViews), exists)
  const selectedRowTop = value.view.selectedRowTop
  const savedTabs = value.view.workspaceTabs as PersistedWorkspaceTabs | undefined
  const workspaceTabs = savedTabs === undefined ? undefined : settledWorkspaceTabs(document, savedTabs)
  const tabColumnWidth = value.view.tabColumnWidth
  return {
    expandedIds,
    ...(starredExpandedIds === undefined ? {} : { starredExpandedIds }),
    ...(typeof selectedRowTop === 'number' ? { selectedRowTop } : {}),
    ...(workspaceTabs === undefined ? {} : { workspaceTabs }),
    ...(isTabColumnWidth(tabColumnWidth) ? { tabColumnWidth } : {}),
    // As with the width, another value is dropped rather than rejecting the file (ARCHITECTURE.md §13.5.7).
    ...(value.view.tabColumnHidden === true ? { tabColumnHidden: true as const } : {}),
  }
}

export function assertDocument(document: Document): void {
  assertDocumentIds(document)
}

function trashRoots(value: unknown, version = newestReadableVersion): unknown[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || (version <= 9 && value.length > version9ArchiveLimit)) {
    throw new Error(INVALID_ARCHIVE_ERROR)
  }
  return value
}

function assertDocumentIds(document: Document): Set<NodeId> {
  if (!Array.isArray(document.roots) || document.roots.length === 0) {
    throw new Error('A document must contain at least one root node.')
  }
  const nodeIds = new Set<NodeId>()
  walkNodes(document.roots, nodeIds, false)
  const trash = trashRoots(document.trash)
  if (trash !== undefined) walkNodes(trash, nodeIds, false)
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
