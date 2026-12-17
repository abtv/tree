import { exportFailureMessage, importFailureMessage } from '../../application/notes-archive/archive-messages'
import { InvalidPngError } from '../../shared/png-validation'
import { validateArchiveImage } from '../archive/archive-image'
import { runExportJob } from '../archive/export-job'
import { createImportJob, type ImportJob } from '../archive/import-job'
import { blobArchiveFile } from '../archive/blob-archive-file'
import { folderSource } from '../archive/folder-source'
import {
  BLOB_STORE,
  DOCUMENT_STORE,
  HEAD_KEY,
  commitImportedHead,
  discardStagedImages,
  holdStoredImages,
  openDatabase,
  readValue,
  stageImage,
} from '../storage-schema'
import type { ArchiveWorkerMessage, ArchiveWorkerRequest } from './archive-protocol'

// The browser project compiles with the DOM library; declare the worker scope members used here
// instead of adding the conflicting WebWorker library.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ArchiveWorkerRequest>) => void) | null
  postMessage(message: ArchiveWorkerMessage, transfer: Transferable[]): void
}

const post = (message: ArchiveWorkerMessage, transfer: Transferable[] = []) => scope.postMessage(message, transfer)
let importJob: ImportJob | undefined

// One worker runs one operation; the page terminates it to cancel (ADR 0022).
scope.onmessage = async (event) => {
  const request = event.data
  if (request?.type === 'commit-import') {
    await importJob?.commit()
    return
  }
  if (request?.type !== 'export' && request?.type !== 'import' && request?.type !== 'restore') return
  const fail = (error: unknown) =>
    post({
      type: 'error',
      message:
        request.type === 'export'
          ? exportFailureMessage(error)
          : importFailureMessage(error, request.type === 'restore'),
    })
  let db: IDBDatabase
  try {
    db = await openDatabase()
  } catch (error) {
    fail(error)
    return
  }
  let releaseImages: () => Promise<void>
  try {
    // An import reuses stored images without journaling them, so cleanup must not run until the worker ends: the page
    // terminates it after a failure or a cancel and reloads after the commit. An export releases the lock when it ends.
    releaseImages = await holdStoredImages()
  } catch (error) {
    db.close()
    fail(error)
    return
  }
  if (request.type === 'import' || request.type === 'restore') {
    // The connection stays open until the page commits the import or terminates the worker.
    importJob = createImportJob(
      {
        readHead: () => readValue(db, DOCUMENT_STORE, HEAD_KEY),
        writeHead: (head) => commitImportedHead(db, head),
        readImage: (id) => readValue(db, BLOB_STORE, id),
        writeImage: (id, bytes) => stageImage(db, id, bytes),
        // The journal lists exactly the images this import wrote.
        removeImages: () => discardStagedImages(db),
      },
      validateArchiveImage,
      post,
    )
    await importJob.prepare(request.type === 'import' ? blobArchiveFile(request.file) : folderSource(request.folder))
    return
  }
  try {
    await runExportJob(
      {
        readHead: () => readValue(db, DOCUMENT_STORE, HEAD_KEY),
        readImage: (id) => readValue(db, BLOB_STORE, id),
        async isUsableImage(bytes) {
          try {
            await validateArchiveImage(bytes)
            return true
          } catch (error) {
            if (error instanceof InvalidPngError) return false
            if (error instanceof DOMException && error.name === 'InvalidStateError') return false
            throw error
          }
        },
      },
      post,
    )
  } finally {
    void releaseImages()
    db.close()
  }
}
