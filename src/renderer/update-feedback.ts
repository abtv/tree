import type { AppUpdateStatus } from '../shared/ipc'

type Message = { text: string; error: boolean }

function messageFor(status: AppUpdateStatus): Message | null {
  switch (status) {
    case null:
      return null
    case 'failed':
      return { text: 'Update failed. Check for Updates to retry.', error: true }
    case 'download-failed':
      return { text: 'Download failed. Try Download Update again.', error: true }
    case 'available':
      return { text: 'Update available. Choose Download Update.', error: false }
    case 'ready':
      return { text: 'Update ready', error: false }
    case 'installing':
      return { text: 'Preparing to restart…', error: false }
    default:
      return { text: `Downloading update… ${status}%`, error: false }
  }
}

/** A menu refresh repeats the current state. Only a transition produces a new message. */
export class UpdateFeedback {
  private status: AppUpdateStatus = null
  private notesActivity = false
  private message: Message | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly listeners = new Set<() => void>()

  getSnapshot = () => (this.notesActivity ? null : this.message)
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  update(status: AppUpdateStatus): void {
    if (status === this.status) return
    this.status = status
    this.show(messageFor(status))
  }

  installationFailed = (text: string): void => {
    // Rollback republishes the ready package immediately after the failure.
    this.status = 'ready'
    this.show({ text, error: true })
  }

  dismissError = (): void => {
    if (this.message?.error) this.show(null)
  }

  setNotesActivity(active: boolean): void {
    if (active === this.notesActivity) return
    this.notesActivity = active
    this.show(this.message)
  }

  private show(message: Message | null): void {
    clearTimeout(this.timer)
    this.message = this.notesActivity && message?.error ? null : message
    if (this.message?.error) this.timer = setTimeout(this.dismissError, 15_000)
    for (const listener of this.listeners) listener()
  }
}
