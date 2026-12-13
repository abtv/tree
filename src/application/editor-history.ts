import {
  attachmentSummary,
  isValidLocation,
  locateNode,
  type AttachmentId,
  type AttachmentSummary,
  type Document,
  type Location,
  type NodeId,
} from '../domain/document'

export const HISTORY_LIMIT = 200

export type AttachmentSummaryProvider = (document: Document) => AttachmentSummary

/**
 * The owners of expansion views (`ExpansionState`) whose nodes `recorded` contains and `replacement`
 * lacks, that is, the views whose nodes leave the document when `replacement` replaces it.
 */
export type DepartedViewOwners = (recorded: Document, replacement: Document) => readonly NodeId[]

const NO_VIEW_OWNERS: readonly NodeId[] = []

interface HistoryEntry {
  document: Document
  archiveOnly: boolean
  summary: AttachmentSummary
  /** The view owners whose nodes left the document when this snapshot was replaced. */
  departedViewOwners: readonly NodeId[]
}

export interface HistoryRestore {
  document: Document
  location: Location
  archiveOnly?: true
}

export class EditorHistory {
  get canUndo(): boolean {
    return this.past.length > 0
  }
  get canRedo(): boolean {
    return this.future.length > 0
  }

  private readonly past: HistoryEntry[] = []
  private readonly future: HistoryEntry[] = []
  private readonly attachmentCounts = new Map<AttachmentId, number>()
  private readonly summaryRefCounts = new Map<AttachmentSummary, number>()
  private readonly departureCounts = new Map<NodeId, number>()
  private readonly releasedViewOwners = new Set<NodeId>()

  public constructor(
    private readonly summarize: AttachmentSummaryProvider = attachmentSummary,
    private readonly departedViewOwners: DepartedViewOwners = () => NO_VIEW_OWNERS,
  ) {}

  /**
   * Records `document` as an undo entry; `replacement` replaces it, and by default holds the same nodes.
   * Returns whether attachment reachability may have changed: an eviction released the last retained
   * reference to an attachment, or the redo branch was discarded.
   */
  public begin(document: Document, replacement: Document = document): boolean {
    // Background image enrichment can later rebuild the two snapshots' live arrays independently.
    const archiveOnly = document.roots === replacement.roots && document.trash !== replacement.trash
    this.past.push(this.retain(document, replacement, archiveOnly))
    // Once history is full, every entry evicts one; most evictions release no attachment.
    const evictionReleased = this.past.length > HISTORY_LIMIT && this.release(this.past.shift()!)
    const discardedRedo = this.future.length > 0
    for (const entry of this.future) this.release(entry)
    this.future.length = 0
    return evictionReleased || discardedRedo
  }

  public undo(document: Document, location: Location): HistoryRestore | undefined {
    const previous = this.past.pop()
    if (previous === undefined) return undefined
    this.release(previous)
    this.future.push(this.retain(document, previous.document, previous.archiveOnly))
    // begin bounds past + future; undo transfers one entry without changing that total.
    // The overflow body is unreachable through the public API, but >= would evict a valid entry.
    if (this.future.length > HISTORY_LIMIT) this.release(this.future.shift()!)
    return this.restore(previous, document, location)
  }

  public redo(document: Document, location: Location): HistoryRestore | undefined {
    const next = this.future.pop()
    if (next === undefined) return undefined
    this.release(next)
    this.past.push(this.retain(document, next.document, next.archiveOnly))
    // Like undo, redo transfers an entry within the already bounded total.
    if (this.past.length > HISTORY_LIMIT) this.release(this.past.shift()!)
    return this.restore(next, document, location)
  }

  private restore(entry: HistoryEntry, current: Document, location: Location): HistoryRestore {
    const { document, archiveOnly } = entry
    if (archiveOnly) return { document, location, archiveOnly }
    return { document, location: reconcileLocation(document, current, location) }
  }

  public documents(): Iterable<Document> {
    return [...this.past, ...this.future].map((entry) => entry.document)
  }

  /** Derived attachment metadata changes neither history order nor attachment reachability. */
  public enrichAttachments(enrich: (document: Document) => Document): void {
    for (const entry of this.past) entry.document = enrich(entry.document)
    for (const entry of this.future) entry.document = enrich(entry.document)
  }

  public attachmentIds(): Iterable<AttachmentId> {
    return this.attachmentCounts.keys()
  }

  /**
   * The view owners whose departure no retained snapshot records any longer, collected since the previous
   * call. A snapshot records the owners that left as it was replaced, and it is the last history state
   * that can restore them (`expansion-view-retention.ts`). When undo or redo restores that snapshot, its
   * document holds them again, so the caller keeps an owner that the current document contains.
   */
  public takeReleasedViewOwners(): readonly NodeId[] {
    if (this.releasedViewOwners.size === 0) return NO_VIEW_OWNERS
    const released = [...this.releasedViewOwners].filter((ownerId) => !this.departureCounts.has(ownerId))
    this.releasedViewOwners.clear()
    return released
  }

  private retain(document: Document, replacement: Document, archiveOnly: boolean): HistoryEntry {
    const summary = this.summarize(document)
    const refs = this.summaryRefCounts.get(summary) ?? 0
    if (refs === 0) {
      for (const id of summary.keys()) {
        this.attachmentCounts.set(id, (this.attachmentCounts.get(id) ?? 0) + 1)
      }
    }
    this.summaryRefCounts.set(summary, refs + 1)
    const departedViewOwners = this.departedViewOwners(document, replacement)
    for (const ownerId of departedViewOwners) {
      this.departureCounts.set(ownerId, (this.departureCounts.get(ownerId) ?? 0) + 1)
    }
    return { document, summary, departedViewOwners, archiveOnly }
  }

  /** Returns whether an attachment id left the history's retained union. */
  private release(entry: HistoryEntry): boolean {
    for (const ownerId of entry.departedViewOwners) {
      const remaining = (this.departureCounts.get(ownerId) ?? 0) - 1
      if (remaining > 0) {
        this.departureCounts.set(ownerId, remaining)
      } else {
        this.departureCounts.delete(ownerId)
        this.releasedViewOwners.add(ownerId)
      }
    }
    const refs = (this.summaryRefCounts.get(entry.summary) ?? 0) - 1
    if (refs > 0) {
      this.summaryRefCounts.set(entry.summary, refs)
      return false
    }
    this.summaryRefCounts.delete(entry.summary)
    let released = false
    for (const id of entry.summary.keys()) {
      const remaining = (this.attachmentCounts.get(id) ?? 0) - 1
      if (remaining > 0) {
        this.attachmentCounts.set(id, remaining)
      } else {
        this.attachmentCounts.delete(id)
        released = true
      }
    }
    return released
  }
}

function reconcileLocation(document: Document, previousDocument: Document, previousLocation: Location): Location {
  if (isValidLocation(document, previousLocation)) return previousLocation

  // A lookup of null also returns undefined because valid node IDs are strings;
  // bypassing this container fast path changes lookup work, not the resulting location.
  const current =
    previousLocation.currentParentId === null
      ? undefined
      : locateNode(previousDocument, previousLocation.currentParentId)
  const candidates =
    // The document container has no node ancestors; its fallback is the first root.
    current === undefined ? [] : [...current.ancestors.map((node) => node.id), current.node.id].reverse()
  for (const candidate of candidates) {
    if (locateNode(document, candidate) !== undefined) {
      return { currentParentId: candidate, selectedNodeId: candidate }
    }
  }
  const root = document.roots[0]
  // Every retained editor document has a root; this error only defends invalid internal snapshots.
  if (root === undefined) throw new Error('An undo state must contain a root node.')
  return { currentParentId: null, selectedNodeId: root.id }
}
