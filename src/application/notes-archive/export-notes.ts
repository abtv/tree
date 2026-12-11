import {
  attachmentSummary,
  EMPTY_PERSISTED_VIEW,
  isValidLocation,
  validatePersistedState,
  type AttachmentId,
  type PersistedEditorState,
} from '../../domain/document'
import {
  ARCHIVE_LIMITS,
  ArchiveBudget,
  DOCUMENT_ENTRY_NAME,
  NotesArchiveError,
  attachmentEntryName,
  type ArchiveLimits,
} from './archive-policy'

/** Export only the live notes and the places that can reopen in them. */
function withoutTrash(saved: PersistedEditorState): PersistedEditorState {
  const { trash, ...document } = saved.document
  const { workspaceTabs: tabs, selectedRowTop, ...view } = saved.view ?? EMPTY_PERSISTED_VIEW
  const hasTrashTab = tabs?.list.some((tab) => tab.trash) === true
  if (trash === undefined && !hasTrashTab) return saved
  const live = { ...saved, version: 7 as const, document }
  if (!hasTrashTab) return live

  const remaining = tabs.list.flatMap((tab, index) => (tab.trash ? [] : [{ tab, index }]))
  if (remaining.length === 0) return { ...live, view }

  // If Trash was active, choose the same neighboring notes tab as Close Tab.
  const next = remaining.findIndex(({ index }) => index >= tabs.active)
  const active = next < 0 ? remaining.length - 1 : next
  const destination = remaining[active]!.tab
  const savedPlace = destination.location
  const validPlace = savedPlace !== undefined && isValidLocation(document, savedPlace)
  const rowTop = savedPlace === undefined ? selectedRowTop : validPlace ? destination.selectedRowTop : undefined
  const orders = [
    ...new Set(remaining.flatMap(({ tab }) => (tab.leftOrder === undefined ? [] : [tab.leftOrder]))),
  ].sort((a, b) => a - b)
  const ranks = new Map(orders.map((order, rank) => [order, rank]))
  const list = remaining.map(({ tab }, index) => {
    if (index === active) return tab.pinned ? { pinned: true as const } : {}
    return tab.leftOrder === undefined ? tab : { ...tab, leftOrder: ranks.get(tab.leftOrder)! }
  })
  return {
    ...live,
    location: validPlace ? savedPlace : saved.location,
    view: {
      ...view,
      ...(rowTop === undefined ? {} : { selectedRowTop: rowTop }),
      ...(list.length === 1 ? {} : { workspaceTabs: { active, list } }),
    },
  }
}

/** Reads the saved notes. Each call reads one value, so a caller holds at most one image. */
export interface NotesArchiveSource {
  readHead(): Promise<unknown>
  /** Returns the stored bytes, or `undefined` when the image is missing. */
  readImage(id: AttachmentId): Promise<unknown>
}

/** Appends archive entries in order; implementations stream the produced bytes elsewhere. */
export interface NotesArchiveWriter {
  /** Archive bytes produced so far. */
  readonly bytesWritten: number
  addDeflated(name: string, bytes: Uint8Array): void
  addStored(name: string, bytes: Uint8Array): void
  finish(): void
}

export interface NotesArchiveProgress {
  readonly imagesDone: number
  readonly imageCount: number
}

export interface NotesArchiveSummary {
  /** Images written to the archive. */
  readonly imageCount: number
  /** Referenced images that were missing or unusable in storage and were skipped (PRODUCT §24.3). */
  readonly missingImageCount: number
  readonly archiveBytes: number
}

export const NO_NOTES_MESSAGE = 'There are no saved notes to export.'
export const INVALID_NOTES_MESSAGE = 'The saved notes are invalid, so they cannot be exported.'
export const TOO_MANY_IMAGES_MESSAGE = 'Your notes have too many images to export as one archive.'
export const DOCUMENT_TOO_LARGE_MESSAGE = 'Your notes are too large to export as one archive.'
export const ARCHIVE_TOO_LARGE_MESSAGE = 'Your notes and images are too large to export as one archive.'

/**
 * Writes the saved head and every referenced, available image as a notes archive. The head is
 * validated before anything is written, and every limit is checked before the entry that would
 * exceed it, so a refused export never finishes an archive.
 */
export async function exportNotesArchive(
  source: NotesArchiveSource,
  writer: NotesArchiveWriter,
  onProgress: (progress: NotesArchiveProgress) => void = () => {},
  limits: ArchiveLimits = ARCHIVE_LIMITS,
): Promise<NotesArchiveSummary> {
  const head = await source.readHead()
  if (head === undefined) throw new NotesArchiveError(NO_NOTES_MESSAGE)
  let ids: AttachmentId[]
  let exported: PersistedEditorState
  try {
    const saved = validatePersistedState(head)
    ids = [...attachmentSummary(saved.document).keys()].sort()
    exported = withoutTrash(saved)
  } catch {
    throw new NotesArchiveError(INVALID_NOTES_MESSAGE)
  }
  if (ids.length >= limits.entries) throw new NotesArchiveError(TOO_MANY_IMAGES_MESSAGE)
  const documentBytes = new TextEncoder().encode(JSON.stringify(exported))
  if (documentBytes.byteLength > limits.documentBytes) throw new NotesArchiveError(DOCUMENT_TOO_LARGE_MESSAGE)

  const budget = new ArchiveBudget(limits)
  writer.addDeflated(DOCUMENT_ENTRY_NAME, documentBytes)
  budget.add(DOCUMENT_ENTRY_NAME)
  onProgress({ imagesDone: 0, imageCount: ids.length })
  let imageCount = 0
  let missingImageCount = 0
  for (const [index, id] of ids.entries()) {
    const bytes = await source.readImage(id)
    // Stored bytes were validated when written; this rejects only values an archive reader refuses.
    if (bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= limits.imageBytes) {
      const name = attachmentEntryName(id)
      if (!budget.fits(writer.bytesWritten, name, bytes.byteLength)) {
        throw new NotesArchiveError(ARCHIVE_TOO_LARGE_MESSAGE)
      }
      writer.addStored(name, bytes)
      budget.add(name)
      imageCount += 1
    } else {
      missingImageCount += 1
    }
    onProgress({ imagesDone: index + 1, imageCount: ids.length })
  }
  writer.finish()
  return { imageCount, missingImageCount, archiveBytes: writer.bytesWritten }
}
