import { normalizeVisibleLocation, releaseNodeIndex, type NodeId } from '../domain/document'
import type { EditorSnapshot, FocusIntent } from './editor-store-types'
import { activateExpansionView, isNodeExpanded } from './expansion-state'

export type ReadySnapshot = Extract<EditorSnapshot, { status: 'ready' }>

export class EditorRuntimeState {
  private readonly listeners = new Set<() => void>()
  private structuralVersion = 0
  private focusToken = 0
  public snapshot: EditorSnapshot = { status: 'loading' }

  public constructor(
    private readonly beforePublish: (state: ReadySnapshot) => void = () => undefined,
    /**
     * Adjusts the next snapshot before expansion activation, which can copy expansion into a starred view.
     */
    private readonly beforeInstall: (next: ReadySnapshot, previous: EditorSnapshot) => void = () => undefined,
  ) {}

  public getSnapshot = (): EditorSnapshot => this.snapshot

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public getStructuralVersion(): number {
    return this.structuralVersion
  }

  public newFocus(nodeId: NodeId, cursor: number): FocusIntent {
    this.focusToken += 1
    return { nodeId, cursor, token: this.focusToken }
  }

  public ready(): ReadySnapshot {
    if (this.snapshot.status !== 'ready') throw new Error('The editor is not ready.')
    return this.snapshot
  }

  public replaceReady(state: ReadySnapshot, changedStructure = false): void {
    this.installReady(state, changedStructure)
    this.emit()
  }

  /** Installs a ready snapshot without notifying subscribers, for a coordinated workspace publication. */
  public installReady(state: ReadySnapshot, changedStructure = false): void {
    const previous = this.snapshot
    if (changedStructure) this.structuralVersion += 1
    const next = { ...state, structuralVersion: this.structuralVersion }
    // Any navigation to a real parent, and Agenda, leave the keyword view.
    if (next.keywordView !== undefined && (next.agendaNotebook !== undefined || next.location.currentParentId !== null))
      delete next.keywordView
    // A new focus for a row takes the selection from the keyword heading, unless the command set the view.
    if (
      next.keywordView?.headingSelected === true &&
      previous.status === 'ready' &&
      previous.keywordView === next.keywordView &&
      previous.focus.token !== next.focus.token
    )
      next.keywordView = { ...next.keywordView, headingSelected: false }
    this.beforeInstall(next, previous)
    this.showTreeLocation(next, previous)
    // Both branches install the same snapshot; the delete only drops an explicit `operationError: undefined` key.
    if (next.operationError === undefined) {
      this.snapshot = next
    } else {
      delete next.operationError
      this.snapshot = next
    }
    // The status operand only narrows the type: a loading snapshot has no document, so releasing `undefined` is a no-op.
    if (previous.status === 'ready' && previous.document !== this.snapshot.document) {
      releaseNodeIndex(previous.document)
    }
  }

  /**
   * Settles the displayed Tree location and the view of the starred node that governs it
   * (`docs/PRODUCT.md` §2.4). On a return to Tree, or when the view changes, a selection the view hides
   * moves to its nearest displayed ancestor with the caret at the beginning.
   */
  private showTreeLocation(next: ReadySnapshot, previous: EditorSnapshot): void {
    // Undefined while the editor was loading.
    const previousTree = previous.status === 'ready' ? previous : undefined
    // A keyword view selection can sit under a Tree fold, and a fold can close while Agenda is open, as in
    // another workspace tab, so a return from either must settle the selection in Tree.
    const returnedToTree =
      (previousTree?.keywordView !== undefined && next.keywordView === undefined) ||
      (previousTree?.agendaNotebook !== undefined && next.agendaNotebook === undefined)
    if (
      previousTree !== undefined &&
      !returnedToTree &&
      previousTree.document === next.document &&
      previousTree.location.currentParentId === next.location.currentParentId &&
      previousTree.expansion.viewOwnerId === next.expansion.viewOwnerId
    )
      return

    const expansion = activateExpansionView(next.expansion, next.document, next.location.currentParentId)
    const switched = expansion !== next.expansion
    next.expansion = expansion

    // A keyword view lists nodes whose ancestors may be folded; its selection is always displayed.
    if ((previousTree === undefined || switched || returnedToTree) && next.keywordView === undefined) {
      const location = normalizeVisibleLocation(next.document, next.location, (id) => isNodeExpanded(expansion, id))
      if (location !== next.location) {
        next.location = location
        next.focus = this.newFocus(location.selectedNodeId, 0)
      }
    }
  }

  public emit(): void {
    if (this.snapshot.status === 'ready') this.beforePublish(this.snapshot)
    this.listeners.forEach((listener) => listener())
  }
}
