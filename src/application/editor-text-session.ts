import type { NodeId } from '../domain/document'
import type { Clock } from './editor-store-types'

const TEXT_SESSION_BOUNDARY_MILLISECONDS = 5_000

export class EditorTextSession {
  private activeNodeId: NodeId | undefined
  private timer: unknown
  private standaloneNextEdit = false
  /** While held, as during Vim Insert mode, a pause does not end the session (`docs/PRODUCT.md` §10). */
  private held = false

  public constructor(private readonly clock: Clock) {}

  public end(): void {
    this.activeNodeId = undefined
    if (this.timer !== undefined) {
      this.clock.clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  public isActive(nodeId: NodeId): boolean {
    return this.activeNodeId === nodeId
  }

  public begin(nodeId: NodeId): void {
    this.activeNodeId = nodeId
  }

  public markNextEditStandalone(): void {
    this.end()
    this.standaloneNextEdit = true
  }

  public scheduleBoundary(): void {
    if (this.timer !== undefined) {
      this.clock.clearTimeout(this.timer)
      this.timer = undefined
    }
    if (this.held) return
    this.timer = this.clock.setTimeout(() => this.end(), TEXT_SESSION_BOUNDARY_MILLISECONDS)
  }

  /**
   * Holding stops the pause boundary of the active session. Releasing the hold ends that session,
   * because the end of Vim Insert mode, including Vim editing being disabled, ends its undo step.
   */
  public setHeld(held: boolean): void {
    if (this.held === held) return
    this.held = held
    if (held) {
      if (this.activeNodeId !== undefined) this.scheduleBoundary()
      return
    }
    this.end()
  }

  public endIfStandalone(): void {
    if (!this.standaloneNextEdit) return
    this.standaloneNextEdit = false
    this.end()
  }
}
