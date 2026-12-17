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
  type TreeNode,
} from './document-types'
import { isValidLocation } from './document-operations'
import { normalizeLinks } from './document-links'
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

/**
 * The oldest format that holds the document, so every build that can read it does. Only a non-empty Archive
 * needs version 9 or 10. Earlier builds also wrote version 9 for the marker of a saved Archive tab; Tree no
 * longer saves tabs, so such a file with an empty Archive is saved again as version 7.
 */
function versionFor(document: Document): 7 | 9 | 10 {
  const archived = document.trash?.length ?? 0
  if (archived > version9ArchiveLimit) return 10
  return archived > 0 ? 9 : writtenVersion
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

// Older files can reach archive and backup writers without going through the editor.
function withoutRetiredKeywords(document: Document): Document {
  if (!Object.hasOwn(document, 'keywords')) return document
  const copy: Document & { keywords?: unknown } = { ...document }
  delete copy.keywords
  return copy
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
  return {
    version: versionFor(document),
    document: withoutRetiredKeywords(document),
    location: { ...location },
    view: {
      expandedIds,
      ...(starredExpandedIds === undefined ? {} : { starredExpandedIds }),
      ...(view.selectedRowTop === undefined ? {} : { selectedRowTop: view.selectedRowTop }),
      ...(isTabColumnWidth(view.tabColumnWidth) ? { tabColumnWidth: view.tabColumnWidth } : {}),
      ...(view.tabColumnHidden === true ? { tabColumnHidden: true as const } : {}),
    },
  }
}

/**
 * A sidebar width the file keeps: a finite positive number of CSS pixels. The validators accept a value of
 * another shape and parsing drops it, because rejecting the file would load an older generation and lose the
 * latest edits (`docs/PRODUCT.md` §1.1) for a width the next drag restores.
 */
export function isTabColumnWidth(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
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
 * field. `workspaceTabs`, the tab list that earlier desktop builds saved, is not checked, whatever it holds:
 * Tree ignores it and the file opens at its saved `location` (`docs/ARCHITECTURE.md` §13.5.7).
 */
function assertView(value: Record<string, unknown>): void {
  if (!hasView(value.version)) return
  const view = value.view
  // Number.isFinite already rejects non-numbers; removing only typeof is equivalent.
  if (
    !isRecord(view) ||
    !isIdList(view.expandedIds) ||
    (view.starredExpandedIds !== undefined && !isStarredViews(view.starredExpandedIds)) ||
    (view.selectedRowTop !== undefined && !isRowTop(view.selectedRowTop))
  ) {
    throw new Error('The saved view state is invalid.')
  }
}

function isRowTop(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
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
  const state = value as unknown as PersistedEditorState
  const document = withoutRetiredKeywords(state.document)
  // Retired workspace tabs can also contain a keyword. Never carry them into a new copy.
  if (isRecord(value.view) && Object.hasOwn(value.view, 'workspaceTabs')) {
    const view: PersistedView & { workspaceTabs?: unknown } = { ...state.view! }
    delete view.workspaceTabs
    return { ...state, document, view }
  }
  return document === state.document ? state : { ...state, document }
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
    version: versionFor(document),
    document,
    location,
    view,
  }
}

function parseDocument(value: Record<string, unknown>, trash: unknown[] | undefined): Document {
  const nodeIds = new Set<NodeId>()
  const roots = parseNodes(value.roots, nodeIds)
  return {
    roots,
    ...(trash?.length ? { trash: parseNodes(trash, nodeIds) } : {}),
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
  const tabColumnWidth = value.view.tabColumnWidth
  // Known fields only, so a saved `workspaceTabs` list is dropped and the next save omits it.
  return {
    expandedIds,
    ...(starredExpandedIds === undefined ? {} : { starredExpandedIds }),
    ...(typeof selectedRowTop === 'number' ? { selectedRowTop } : {}),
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
