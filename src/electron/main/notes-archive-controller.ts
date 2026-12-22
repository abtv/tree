import { randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import {
  EXPORT_STOPPED_MESSAGE,
  archiveFileName,
  archiveNotSavedMessage,
  exportFailureMessage,
  importFailureMessage,
} from '../../application/notes-archive/archive-messages'
import type { FileServices, NotesArchiveFileServices } from '../../infrastructure/main/file-services'
import type {
  ArchiveWorkerMessage,
  ArchiveWorkerReply,
  ArchiveWorkerTask,
} from '../../infrastructure/main/notes-archive/archive-worker-protocol'
import { ReplacementIncompleteError } from '../../infrastructure/main/notes-replacement'
import { NOTES_RECOVERY_REQUIRED_MESSAGE } from '../../shared/ipc'
import type {
  NotesArchiveProgress,
  NotesExportResult,
  NotesFileChoice,
  NotesImportCommit,
  NotesImportNotice,
  NotesImportPreparation,
  NotesOperationCanceled,
} from '../../shared/ipc'

/** The part of a `worker_threads` Worker that the controller uses. */
export interface ArchiveWorkerHandle {
  on(event: 'message', listener: (message: ArchiveWorkerMessage) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  postMessage(reply: ArchiveWorkerReply): void
  terminate(): Promise<unknown>
}

export interface FileDialogFilter {
  readonly name: string
  readonly extensions: string[]
}

/** Native panels, shown as sheets on the main window. */
export interface NotesArchiveDialogs {
  showSaveDialog(options: {
    defaultPath: string
    filters: FileDialogFilter[]
  }): Promise<{ canceled: boolean; filePath?: string }>
  showOpenDialog(options: {
    properties: Array<'openFile'>
    filters: FileDialogFilter[]
  }): Promise<{ canceled: boolean; filePaths: string[] }>
}

export interface NotesArchiveControllerDependencies {
  readonly fileServices: Pick<
    FileServices & NotesArchiveFileServices,
    | 'isNotesRecoveryRequired'
    | 'createStagingDirectory'
    | 'discardStagingDirectory'
    | 'replaceNotes'
    | 'takeRecoveredReplacement'
    | 'snapshotDocuments'
    | 'releaseSnapshot'
    | 'pinAttachments'
  >
  readonly attachmentsDirectory: string
  readonly dialogs: NotesArchiveDialogs
  startWorker(task: ArchiveWorkerTask): ArchiveWorkerHandle
  sendProgress(progress: NotesArchiveProgress): void
  showItemInFolder(path: string): void
  /** Logs a failure whose message to the user names no cause. */
  reportError(context: string, error: unknown): void
  readonly homeDirectory: string
  readonly now?: () => Date
  onCanceledChoiceSettled?(): void
}

export interface NotesArchiveController {
  isIdle?: () => boolean
  chooseExportDestination(): Promise<NotesFileChoice>
  startExport(): Promise<NotesExportResult>
  chooseImportArchive(): Promise<NotesFileChoice>
  prepareImport(): Promise<NotesImportPreparation>
  commitImport(): Promise<NotesImportCommit>
  cancel(): Promise<void>
  takeImportNotice(): NotesImportNotice | null
  showReplacedFolder(): void
  /** Cancels export and import preparation and waits for a running replacement; null when idle. */
  shutdown(): Promise<void> | null
}

export const WORKER_STOPPED_MESSAGE = 'The notes archive worker stopped unexpectedly.'
export const BUSY_MESSAGE = 'Another notes export or import is running.'

const ZIP_FILTERS: FileDialogFilter[] = [{ name: 'ZIP Archive', extensions: ['zip'] }]
const CANCELED: NotesOperationCanceled = { ok: false, canceled: true }

type Prepared = { readonly kind: 'prepared'; readonly staging: string; readonly fileName: string }
type Choice = { canceled: boolean }

// An export started from the import confirmation keeps the prepared import as `suspended` and
// returns to it when the export ends (PRODUCT §25.3).
type State =
  | { readonly kind: 'idle' }
  | { readonly kind: 'choosing'; readonly choice: Choice; readonly suspended: Prepared | undefined }
  | { readonly kind: 'export-chosen'; readonly path: string; readonly suspended: Prepared | undefined }
  | { readonly kind: 'import-chosen'; readonly path: string }
  | {
      readonly kind: 'running'
      readonly operation: object
      readonly suspended: Prepared | undefined
      cancel(): Promise<void>
    }
  | Prepared
  | { readonly kind: 'committing'; readonly done: Promise<unknown> }

const IDLE: State = { kind: 'idle' }

const suspendedImport = (state: State): Prepared | undefined => ('suspended' in state ? state.suspended : undefined)

type WorkerOutcome<T> = { readonly value: T } | { readonly crash: unknown }

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))
const ignore = () => undefined

/**
 * Runs desktop notes export and import (PRODUCT §25, ADR 0024). Paths come only from the native
 * panels and stay in this process; one worker per operation does the archive work, and this
 * controller answers its requests, renames a finished export into place and commits an import.
 */
export function createNotesArchiveController(dependencies: NotesArchiveControllerDependencies): NotesArchiveController {
  const { fileServices, dialogs } = dependencies
  const now = dependencies.now ?? (() => new Date())
  let state: State = IDLE
  let closing = false
  let notice: { fileName?: string; folder: string | null } | undefined
  let replacedFolder: string | null = null

  /** Opens a native panel; an export choice keeps a prepared import, while an import choice requires none. */
  const beginChoice = (purpose: 'export' | 'import'): Choice => {
    if (closing) throw new Error('Tree is quitting.')
    if (fileServices.isNotesRecoveryRequired()) throw new Error(NOTES_RECOVERY_REQUIRED_MESSAGE)
    const current = state
    const choice = { canceled: false }
    if (purpose === 'export' && current.kind === 'prepared') {
      state = { kind: 'choosing', choice, suspended: current }
      return choice
    }
    if (current.kind !== 'idle' && current.kind !== 'export-chosen' && current.kind !== 'import-chosen') {
      throw new Error(BUSY_MESSAGE)
    }
    const suspended = suspendedImport(current)
    if (purpose === 'import' && suspended !== undefined) throw new Error(BUSY_MESSAGE)
    state = { kind: 'choosing', choice, suspended }
    return choice
  }

  /** Ends a panel choice or operation, returning to the import it suspended, if any. */
  const resume = (): void => {
    state = suspendedImport(state) ?? IDLE
  }

  const detachSuspended = (): Prepared | undefined => {
    const current = state
    if (!('suspended' in current) || current.suspended === undefined) return undefined
    state = { ...current, suspended: undefined }
    return current.suspended
  }

  const take = <K extends State['kind']>(kind: K, missing: string): Extract<State, { kind: K }> => {
    if (state.kind !== kind) throw new Error(missing)
    return state as Extract<State, { kind: K }>
  }

  /** Answers the worker's requests in order until `handle` returns a final value. */
  const supervise = <T>(
    worker: ArchiveWorkerHandle,
    handle: (message: ArchiveWorkerMessage, reply: (reply: ArchiveWorkerReply) => void) => Promise<T | undefined>,
  ): {
    readonly outcome: Promise<WorkerOutcome<T>>
    terminate(): Promise<void>
    /**
     * Resolves when the worker thread has stopped and no request is being answered, so cleanup
     * sees every file that the worker or a handler created.
     */
    stopped(): Promise<void>
  } => {
    let settled = false
    let stopping: Promise<void> | undefined
    const stop = () => (stopping ??= worker.terminate().then(ignore, ignore))
    let resolveOutcome: (outcome: WorkerOutcome<T>) => void = ignore
    const outcome = new Promise<WorkerOutcome<T>>((resolve) => {
      resolveOutcome = resolve
    })
    const finish = (result: WorkerOutcome<T>) => {
      if (settled) return
      settled = true
      resolveOutcome(result)
      void stop()
    }
    let queue = Promise.resolve()
    worker.on('message', (message) => {
      queue = queue.then(async () => {
        if (settled) return
        try {
          const value = await handle(message, (reply) => {
            if (!settled) worker.postMessage(reply)
          })
          if (value !== undefined) finish({ value })
        } catch (error) {
          finish({ crash: error })
        }
      })
    })
    worker.on('error', (error) => finish({ crash: error }))
    worker.on('exit', () => finish({ crash: new Error(WORKER_STOPPED_MESSAGE) }))
    return {
      outcome,
      async terminate() {
        finish({ crash: new Error('Cancelled.') })
        await stop()
      },
      async stopped() {
        await stop()
        await queue
      },
    }
  }

  /** Runs `body` as the current operation; `cancel` terminates its worker and waits for its cleanup. */
  const runOperation = <T>(
    suspended: Prepared | undefined,
    body: (isCanceled: () => boolean, setWorker: (terminate: () => Promise<void>) => void) => Promise<T>,
  ): Promise<T> => {
    const operation = {}
    let canceled = false
    let terminate: () => Promise<void> = async () => undefined
    const finished = body(
      () => canceled,
      (stop) => {
        terminate = stop
      },
    ).finally(() => {
      if (state.kind === 'running' && state.operation === operation) resume()
    })
    state = {
      kind: 'running',
      operation,
      suspended,
      async cancel() {
        canceled = true
        await terminate()
        await finished.catch(ignore)
      },
    }
    return finished
  }

  /** The worker could not start, or ended without reporting a result (PRODUCT §24.3). */
  const exportStopped = (cause: unknown): NotesExportResult => {
    dependencies.reportError('Notes export stopped', cause)
    return { ok: false, message: EXPORT_STOPPED_MESSAGE }
  }

  const cancel = async (): Promise<void> => {
    // The sheet stays open and owns the choice slot until it responds, but its result is obsolete.
    const choosing = state.kind === 'choosing' ? state : undefined
    if (choosing !== undefined) choosing.choice.canceled = true
    // Detach first so that an operation ending during the discard cannot resume the import.
    const suspended = detachSuspended()
    if (suspended !== undefined) await fileServices.discardStagingDirectory(suspended.staging).catch(ignore)
    if (choosing !== undefined) return
    const current = state
    switch (current.kind) {
      case 'export-chosen':
      case 'import-chosen':
        state = IDLE
        return
      case 'running':
        await current.cancel()
        return
      case 'prepared':
        state = IDLE
        await fileServices.discardStagingDirectory(current.staging).catch(ignore)
        return
      default:
        // A running replacement must finish.
        return
    }
  }

  return {
    isIdle: () => state.kind === 'idle',
    async chooseExportDestination() {
      const choice = beginChoice('export')
      try {
        const result = await dialogs.showSaveDialog({ defaultPath: archiveFileName(now()), filters: ZIP_FILTERS })
        if (closing || choice.canceled || result.canceled || result.filePath === undefined || result.filePath === '') {
          resume()
          return CANCELED
        }
        state = { kind: 'export-chosen', path: result.filePath, suspended: suspendedImport(state) }
        return { ok: true, fileName: basename(result.filePath) }
      } catch (error) {
        resume()
        if (choice.canceled) return CANCELED
        throw error
      } finally {
        if (choice.canceled && !closing) dependencies.onCanceledChoiceSettled?.()
      }
    },

    async startExport() {
      const chosen = take('export-chosen', 'No export destination was chosen.')
      const destination = chosen.path
      const fileName = basename(destination)
      const directory = dirname(destination)
      // Hidden and unique beside the destination, so the final rename stays on one volume.
      const temporaryPath = join(directory, `.${[...fileName].slice(0, 50).join('')}.${randomUUID().slice(0, 8)}.tmp`)
      return runOperation<NotesExportResult>(chosen.suspended, async (isCanceled, setWorker) => {
        let snapshot: string | undefined
        let unpin: () => void = ignore
        let stopped: () => Promise<void> = async () => undefined
        try {
          try {
            snapshot = await fileServices.snapshotDocuments()
          } catch (error) {
            return { ok: false, message: exportFailureMessage(error) }
          }
          if (isCanceled()) return CANCELED
          const run = supervise<{ written: NotesExportResult } | { failed: string }>(
            dependencies.startWorker({
              type: 'export',
              snapshotDirectory: snapshot,
              attachmentsDirectory: dependencies.attachmentsDirectory,
              temporaryPath,
            }),
            async (message, reply) => {
              switch (message.type) {
                case 'progress':
                  dependencies.sendProgress({ imagesDone: message.imagesDone, imageCount: message.imageCount })
                  return undefined
                case 'pin':
                  unpin()
                  unpin = fileServices.pinAttachments(message.ids)
                  reply({ type: 'pinned' })
                  return undefined
                case 'written':
                  return { written: { ok: true, fileName, summary: message.summary } }
                case 'error':
                  return { failed: message.message }
                default:
                  throw new Error(`Unexpected archive worker message: ${message.type}.`)
              }
            },
          )
          setWorker(run.terminate)
          stopped = run.stopped
          const outcome = await run.outcome
          if (isCanceled()) return CANCELED
          if ('crash' in outcome) return exportStopped(outcome.crash)
          if ('failed' in outcome.value) return { ok: false, message: outcome.value.failed }
          // Past this point the archive is complete, so a later cancel no longer removes it.
          try {
            await rename(temporaryPath, destination)
          } catch (error) {
            return { ok: false, message: archiveNotSavedMessage(error) }
          }
          // The complete archive is already in place; a volume that cannot flush a directory keeps it.
          await syncDirectory(directory).catch(ignore)
          return outcome.value.written
        } catch (error) {
          return exportStopped(error)
        } finally {
          // A terminated worker may still finish a file operation, so cleanup waits until it stopped.
          await stopped()
          unpin()
          await rm(temporaryPath, { force: true }).catch(ignore)
          if (snapshot !== undefined) await fileServices.releaseSnapshot(snapshot).catch(ignore)
        }
      })
    },

    async chooseImportArchive() {
      const choice = beginChoice('import')
      try {
        const result = await dialogs.showOpenDialog({ properties: ['openFile'], filters: ZIP_FILTERS })
        const path = result.filePaths[0]
        if (closing || choice.canceled || result.canceled || path === undefined) {
          state = IDLE
          return CANCELED
        }
        state = { kind: 'import-chosen', path }
        return { ok: true, fileName: basename(path) }
      } catch (error) {
        state = IDLE
        if (choice.canceled) return CANCELED
        throw error
      } finally {
        if (choice.canceled && !closing) dependencies.onCanceledChoiceSettled?.()
      }
    },

    async prepareImport() {
      const archivePath = take('import-chosen', 'No archive was chosen.').path
      const fileName = basename(archivePath)
      return runOperation<NotesImportPreparation>(undefined, async (isCanceled, setWorker) => {
        let staging: string | undefined
        let snapshot: string | undefined
        let stopped: () => Promise<void> = async () => undefined
        try {
          staging = await fileServices.createStagingDirectory()
          if (isCanceled()) return CANCELED
          const stagingDirectory = staging
          const run = supervise<NotesImportPreparation>(
            dependencies.startWorker({ type: 'import', archivePath, stagingDirectory }),
            async (message, reply) => {
              switch (message.type) {
                case 'progress':
                  dependencies.sendProgress({ imagesDone: message.imagesDone, imageCount: message.imageCount })
                  return undefined
                case 'staged':
                  snapshot = await fileServices.snapshotDocuments()
                  reply({ type: 'count', snapshotDirectory: snapshot })
                  return undefined
                case 'prepared':
                  return {
                    ok: true,
                    fileName,
                    fileBytes: message.fileBytes,
                    incoming: message.incoming,
                    current: message.current,
                  }
                case 'error':
                  return { ok: false, message: message.message }
                default:
                  throw new Error(`Unexpected archive worker message: ${message.type}.`)
              }
            },
          )
          setWorker(run.terminate)
          stopped = run.stopped
          const outcome = await run.outcome
          if (isCanceled()) return CANCELED
          if ('crash' in outcome) return { ok: false, message: importFailureMessage(outcome.crash) }
          if (outcome.value.ok) {
            // The confirmation decides; until then the staging directory waits for commit or cancel.
            state = { kind: 'prepared', staging: stagingDirectory, fileName }
            staging = undefined
          }
          return outcome.value
        } catch (error) {
          return { ok: false, message: importFailureMessage(error) }
        } finally {
          await stopped()
          if (snapshot !== undefined) await fileServices.releaseSnapshot(snapshot).catch(ignore)
          if (staging !== undefined) await fileServices.discardStagingDirectory(staging).catch(ignore)
        }
      })
    },

    async commitImport() {
      const { staging, fileName } = take('prepared', 'No import is prepared.')
      const done = (async (): Promise<NotesImportCommit> => {
        try {
          const folder = await fileServices.replaceNotes(staging, fileName)
          replacedFolder = folder
          notice = { fileName, folder }
          return { ok: true }
        } catch (error) {
          // Keep this staging only if its own replacement committed. An older journal owns other files.
          if (!(error instanceof ReplacementIncompleteError))
            await fileServices.discardStagingDirectory(staging).catch(ignore)
          return {
            ok: false,
            restartRequired: fileServices.isNotesRecoveryRequired(),
            message: `Your notes could not be replaced: ${reason(error)}`,
          }
        } finally {
          state = IDLE
        }
      })()
      state = { kind: 'committing', done }
      return done
    },

    cancel,

    takeImportNotice() {
      let taken = notice
      notice = undefined
      if (taken === undefined) {
        const recovered = fileServices.takeRecoveredReplacement()
        if (recovered !== undefined) {
          taken = {
            ...(recovered.archive === undefined ? {} : { fileName: recovered.archive }),
            folder: recovered.replacedFolder,
          }
        }
      }
      if (taken === undefined) return null
      if (taken.folder !== null) replacedFolder = taken.folder
      return {
        ...(taken.fileName === undefined ? {} : { fileName: taken.fileName }),
        replacedFolder: taken.folder === null ? null : displayPath(taken.folder, dependencies.homeDirectory),
      }
    },

    showReplacedFolder() {
      // Only a folder that this process created can be revealed; the renderer names none.
      if (replacedFolder === null) throw new Error('There is no Replaced Notes folder to show.')
      dependencies.showItemInFolder(replacedFolder)
    },

    shutdown() {
      closing = true
      const current = state
      if (current.kind === 'committing') return current.done.then(ignore)
      if (current.kind === 'running' || current.kind === 'prepared' || suspendedImport(current) !== undefined) {
        return cancel()
      }
      if (current.kind === 'export-chosen' || current.kind === 'import-chosen') state = IDLE
      return null
    },
  }
}

/** Abbreviates the home directory as `~`, as the Finder's Go to Folder accepts it. */
export function displayPath(path: string, homeDirectory: string): string {
  return path.startsWith(homeDirectory + sep) ? `~${path.slice(homeDirectory.length)}` : path
}

async function syncDirectory(path: string): Promise<void> {
  const directory = await open(path, 'r')
  try {
    await directory.sync()
  } finally {
    await directory.close()
  }
}
