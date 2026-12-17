import {
  attachmentSummary,
  EMPTY_PERSISTED_VIEW,
  validatePersistedState,
  type AttachmentId,
  type PersistedEditorState,
  type PersistedView,
} from '../../domain/document'
import {
  ARCHIVE_LIMITS,
  ArchiveBudget,
  DOCUMENT_ENTRY_NAME,
  NotesArchiveError,
  attachmentEntryName,
  type ArchiveLimits,
} from './archive-policy'

/** A saved view as validation returns it: it may still hold the tab list that an earlier desktop build saved. */
type SavedView = PersistedView & { readonly workspaceTabs?: unknown }

/**
 * Export only the live notes. The saved location already names a live place, also when an earlier build
 * saved an active Archive tab. A saved tab list is left out, because Tree ignores it (§13.5.7). Only the
 * Archive needs format 9 or 10, so the live notes are written as format 7.
 */
function liveNotes(saved: PersistedEditorState): PersistedEditorState {
  const { trash, ...document } = saved.document
  const { workspaceTabs, ...view }: SavedView = saved.view ?? EMPTY_PERSISTED_VIEW
  if (trash === undefined && workspaceTabs === undefined && saved.version < 9) return saved
  return {
    ...saved,
    version: saved.version >= 9 ? 7 : saved.version,
    document,
    ...(workspaceTabs === undefined ? {} : { view }),
  }
}

/** Reads the saved notes. Each call reads one value, so a caller holds at most one image. */
export interface NotesArchiveSource {
  readHead(): Promise<unknown>
  /** Returns the stored bytes, or `undefined` when the image is missing. */
  readImage(id: AttachmentId): Promise<unknown>
}

export interface NotesExportSource extends NotesArchiveSource {
  /** Check the stored bytes with the same PNG validator as import. */
  isUsableImage(bytes: Uint8Array): Promise<boolean>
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
  source: NotesExportSource,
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
    exported = liveNotes(saved)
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
    if (
      bytes instanceof Uint8Array &&
      bytes.byteLength > 0 &&
      bytes.byteLength <= limits.imageBytes &&
      (await checkImage(source, bytes))
    ) {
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

async function checkImage(source: NotesExportSource, bytes: Uint8Array): Promise<boolean> {
  try {
    return await source.isUsableImage(bytes)
  } catch {
    // The bytes were read successfully. A validator failure must stop the export.
    throw new NotesArchiveError('The export stopped unexpectedly.')
  }
}
