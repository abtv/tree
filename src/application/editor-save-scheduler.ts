import type { AttachmentId } from '../domain/document'
import type { Clock } from './editor-store-types'
import {
  PersistenceCoordinator,
  type PersistedStateSource,
  type PersistenceFailureKind,
  type PersistenceServices,
} from './persistence-coordinator'
import {
  CLEANUP_MAX_CONSECUTIVE_FAILURES,
  DEFAULT_SAVE_TIMING,
  SAVE_MAX_CONSECUTIVE_FAILURES,
  SAVE_WORD_THRESHOLD,
  type SaveTiming,
} from './save-policy'

export interface SaveSchedulerContext {
  currentState(): PersistedStateSource | undefined
  referencedAttachmentIds(): Iterable<AttachmentId>
  isPersistenceLocked(): boolean
  onPersistenceResult(result: SaveSchedulerResult): void
}

/**
 * `success` means the document holds no failed save. `cleanupError` reports an attachment cleanup
 * that failed beside it.
 */
export type SaveSchedulerResult =
  { status: 'success'; cleanupError?: unknown } | { status: 'failure'; error: unknown; lock: boolean }
type SaveRequestReason = 'automatic' | 'flush'
type TimerPurpose = 'idle-save' | 'cleanup-retry'

export class EditorSaveScheduler {
  private readonly persistence: PersistenceCoordinator
  private timer: { purpose: TimerPurpose; handle: unknown } | undefined
  private changesPending = false
  private insertedWordsWatermark = 0
  private savedWordsWatermark = 0
  private pendingSaveWatermark: number | undefined
  private consecutiveSaveFailures = 0
  private consecutiveCleanupFailures = 0

  public constructor(
    services: PersistenceServices,
    private readonly clock: Clock,
    private readonly context: SaveSchedulerContext,
    private readonly timing: SaveTiming = DEFAULT_SAVE_TIMING,
  ) {
    this.persistence = new PersistenceCoordinator(services, {
      currentState: () => this.context.currentState(),
      referencedAttachmentIds: () => this.context.referencedAttachmentIds(),
      hasPendingDocumentChanges: () => this.changesPending,
      onSaveCaptured: () => this.handleSaveCaptured(),
      onDocumentSaved: () => this.handleDocumentSaved(),
      onResult: (error, kind) => this.handlePersistenceResult(error, kind),
    })
  }

  public hasPendingChanges(): boolean {
    return this.changesPending
  }

  public flush(): Promise<void> {
    return this.persistence.flush()
  }

  public drain(): Promise<void> {
    return this.persistence.drain()
  }

  public requestSave(): void {
    if (this.canRequestSave('automatic')) this.persistence.requestSave()
  }

  public requestAttachmentCleanup(): void {
    this.persistence.requestAttachmentCleanup()
  }

  private cancelTimer(): void {
    if (this.timer === undefined) return
    this.clock.clearTimeout(this.timer.handle)
    this.timer = undefined
  }

  public markPersistedChange(): void {
    this.changesPending = true
    if (this.context.isPersistenceLocked()) return
    this.armTimer('idle-save')
  }

  /**
   * Marks a pending change that must not postpone an idle save already armed for earlier changes.
   * Continuous input such as scrolling would otherwise keep resetting the timer and hold back a
   * pending text edit until the input stopped.
   */
  public markPersistedChangeWithoutDelay(): void {
    this.changesPending = true
    if (this.context.isPersistenceLocked() || this.timer?.purpose === 'idle-save') return
    this.armTimer('idle-save')
  }

  public noteChange(insertedWords: number, saveImmediately: boolean): void {
    if (!this.canRequestSave('automatic')) return
    if (insertedWords > 0) {
      this.insertedWordsWatermark += insertedWords
      if (this.insertedWordsWatermark - this.savedWordsWatermark >= SAVE_WORD_THRESHOLD) saveImmediately = true
    }
    this.markPersistedChange()
    if (saveImmediately) this.requestImmediateSave()
  }

  public requestImmediateSave(reason: SaveRequestReason = 'automatic'): void {
    this.requestPolicySave(reason)
  }

  private canRequestSave(reason: SaveRequestReason): boolean {
    return reason === 'flush' || !this.context.isPersistenceLocked()
  }

  private requestPolicySave(reason: SaveRequestReason = 'automatic'): void {
    if (!this.changesPending || !this.canRequestSave(reason)) return
    this.cancelTimer()
    this.changesPending = false
    this.persistence.requestSave()
  }

  private armTimer(purpose: TimerPurpose): void {
    // The coordinator includes deferred cleanup in the next save. Keep that save's deadline.
    if (purpose === 'cleanup-retry' && this.timer?.purpose === 'idle-save') return
    this.cancelTimer()
    const delay = purpose === 'idle-save' ? this.timing.idleMilliseconds : this.timing.cleanupRetryMilliseconds
    const handle = this.clock.setTimeout(() => {
      this.timer = undefined
      if (purpose === 'idle-save') this.requestPolicySave()
      else this.persistence.requestAttachmentCleanup()
    }, delay)
    this.timer = { purpose, handle }
  }

  private handlePersistenceResult(error: unknown | undefined, kind?: PersistenceFailureKind): void {
    if (error === undefined) {
      this.consecutiveSaveFailures = 0
      this.consecutiveCleanupFailures = 0
      this.context.onPersistenceResult({ status: 'success' })
      return
    }

    if (kind === 'cleanup') {
      // A cleanup runs only after its batch saved the document or found no change to save: a failed
      // save keeps changesPending set until another save is queued.
      this.consecutiveCleanupFailures += 1
      this.consecutiveSaveFailures = 0
      if (this.consecutiveCleanupFailures < CLEANUP_MAX_CONSECUTIVE_FAILURES) this.armTimer('cleanup-retry')
      this.context.onPersistenceResult({ status: 'success', cleanupError: error })
      return
    }

    let lock = false
    // Cleanup-only work can report an earlier save error again without another save attempt.
    if (kind === 'save') this.consecutiveSaveFailures += 1
    this.changesPending = true
    if (this.consecutiveSaveFailures < SAVE_MAX_CONSECUTIVE_FAILURES) this.armTimer('idle-save')
    else {
      this.cancelTimer()
      this.persistence.discardPendingSaves()
      lock = true
    }
    this.context.onPersistenceResult({ status: 'failure', error, lock })
  }

  private handleSaveCaptured(): void {
    this.pendingSaveWatermark = this.insertedWordsWatermark
  }

  private handleDocumentSaved(): void {
    // The coordinator always captures a save before acknowledging it, so this guard is an internal defense.
    if (this.pendingSaveWatermark === undefined) return
    this.savedWordsWatermark = Math.max(this.savedWordsWatermark, this.pendingSaveWatermark)
    this.pendingSaveWatermark = undefined
  }
}
