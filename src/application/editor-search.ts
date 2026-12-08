import { locateNode, type Location } from '../domain/document'
import { agendaDayOfNode, agendaParentId } from '../domain/document-agenda'
import type { SearchScope } from '../domain/search-scope'
import type { ReadySnapshot } from './editor-runtime-state'
import { SearchSession } from './search-session'
import type { SearchDestination, SearchPosition, SearchResult } from './search-executor'
import { keywordViewRows, type KeywordViewState } from './keyword-view'
import { agendaWeekStart } from './agenda-state'
import { expandNode, governingViewOwner, isNodeExpanded, type ExpansionState } from './expansion-state'
import type { EditorSnapshot, FocusIntent } from './editor-store-types'
import { agendaNotebookDays, type AgendaNotebook } from './agenda-notebook'
import type { DayNumber } from '../domain/calendar-date'

type Navigation = Extract<SearchResult, { kind: 'navigate' }>
type NavigationQueue = { direction: -1 | 1; count: number; repeats: number }[]

type SearchView = { kind: 'tree'; expansion: ExpansionState; agendaNotebook?: AgendaNotebook }

export type SearchReveal = SearchView & { location: Location; focus: Omit<FocusIntent, 'token'> }

function notebookSearchParent(state: ReadySnapshot): string | undefined {
  const notebook = state.agendaNotebook
  const parent = state.location.currentParentId
  return notebook?.mode === 'day' &&
    !notebook.headingSelected &&
    parent !== null &&
    parent !== agendaParentId(state.document, notebook.day)
    ? parent
    : undefined
}

/**
 * The displayed rows search works in. A keyword view opened at the root keeps the root location, yet its key differs
 * from the Tree's, because the Tree rows are left.
 */
function scopeKeyOf(state: ReadySnapshot): string {
  const notebook = state.agendaNotebook
  if (notebook !== undefined) {
    return notebook.mode === 'week'
      ? `notebook-week:${agendaWeekStart(notebook.day)}`
      : `notebook-day:${notebook.day}:${notebookSearchParent(state) ?? ''}`
  }
  if (state.keywordView !== undefined) return `keyword:${state.keywordView.key}`
  return `tree:${state.location.currentParentId ?? ''}`
}

/** Search closes, and the folds it opened end, when a publication changes the scope (`docs/PRODUCT.md` §20.2.31). */
function changesScope(next: ReadySnapshot, previous: ReadySnapshot | undefined): boolean {
  return previous === undefined || scopeKeyOf(next) !== scopeKeyOf(previous)
}

/**
 * Closing Find keeps the folds that show the Tree selection. Publication may install a location that
 * the runtime corrects afterwards, so a missing selection keeps nothing instead of throwing.
 */
function selectedPath(state: ReadySnapshot): Set<string> {
  return new Set(locateNode(state.document, state.location.selectedNodeId)?.ancestors.map((node) => node.id) ?? [])
}

/** A keyword view's rows, listed only when Find first reads them, so typing without Find costs nothing. */
function lazyRowScope(state: ReadySnapshot, view: KeywordViewState): SearchScope {
  let nodeIds: readonly string[] | undefined
  return {
    kind: 'rows',
    get nodeIds() {
      nodeIds ??= keywordViewRows(state.document, view).map((row) => row.node.id)
      return nodeIds
    },
  }
}

function lazyNotebookScope(state: ReadySnapshot): SearchScope {
  const notebook = state.agendaNotebook!
  const parent = notebookSearchParent(state)
  let sections: Extract<SearchScope, { kind: 'notebook' }>['days'] | undefined
  return {
    kind: 'notebook',
    get days() {
      sections ??= agendaNotebookDays(notebook).map((day) => {
        const located = locateNode(state.document, parent ?? agendaParentId(state.document, day))
        const nodes =
          located === undefined
            ? []
            : parent !== undefined
              ? [located.node]
              : located.siblings === state.document.agendaDays
                ? located.node.children
                : []
        return { day, nodes }
      })
      return sections
    },
  }
}

/** Owns search navigation and its temporary folds; the store publishes view changes and schedules saves. */
export class EditorSearch {
  public readonly session = new SearchSession()
  private readonly opened = new Set<string>()
  private readonly notebookDaysOpened = new Set<DayNumber>()
  private state: ReadySnapshot | undefined
  private revision = 0
  private scope: SearchScope = { kind: 'tree', parentId: null }
  private navigation: NavigationQueue | undefined
  private applying = false
  private anchor: SearchDestination | undefined
  private result: Navigation | undefined
  private readonly listeners = new Set<() => void>()
  private readonly jumpListeners = new Set<() => void>()

  public constructor(private readonly apply: (destination: SearchDestination) => boolean) {
    this.session.subscribe(() => this.listeners.forEach((listener) => listener()))
  }

  public getResult = (): Navigation | undefined => this.result
  public onJump(listener: () => void): () => void {
    this.jumpListeners.add(listener)
    return () => this.jumpListeners.delete(listener)
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public update(state: ReadySnapshot): void {
    const previous = this.state
    this.state = state
    // A keyword view's rows change with its own folds and listed members, not only with the document.
    const changedProjection =
      state.keywordView !== undefined &&
      (previous?.keywordView?.members !== state.keywordView.members ||
        previous.keywordView.expansion !== state.keywordView.expansion)
    const changedScope = changesScope(state, previous)
    const changedDocument = previous?.document !== state.document
    // A fold belongs to the expansion view it opened in.
    if (previous !== undefined && previous.expansion.viewOwnerId !== state.expansion.viewOwnerId) this.opened.clear()
    if (!this.applying && previous?.focus !== state.focus && this.session.getSnapshot().draft === undefined)
      this.interruptNavigation()
    if (!changedScope && !changedDocument && !changedProjection) return
    this.cancelNavigation()
    if (changedDocument) this.revision++
    if (changedScope) this.opened.clear()
    this.scope =
      state.agendaNotebook !== undefined
        ? lazyNotebookScope(state)
        : state.keywordView !== undefined
          ? lazyRowScope(state, state.keywordView)
          : { kind: 'tree', parentId: state.location.currentParentId }
    this.session.replaceContext({
      document: state.document,
      revision: this.revision,
      scopeKey: scopeKeyOf(state),
      scope: this.scope,
    })
  }

  public begin(origin: SearchPosition): void {
    this.cancelNavigation()
    this.session.begin(origin)
  }

  public edit(query: string): void {
    this.cancelNavigation()
    this.session.edit(query)
  }

  public cancelDraft(): void {
    if (this.session.getSnapshot().draft === undefined) return
    this.cancelNavigation()
    this.session.cancelDraft()
  }

  public confirm(direction: -1 | 1 = 1): void {
    if (this.session.getSnapshot().draft === undefined) return
    this.cancelNavigation()
    const queue: NavigationQueue = []
    this.navigation = queue
    this.session.confirm((result) => this.publish(result, queue), direction)
    if (!this.session.getSnapshot().visible && this.navigation === queue) this.navigation = undefined
  }

  public hide(): void {
    this.cancelNavigation()
    this.session.hide()
  }

  public origin(state: ReadySnapshot, offset: number): SearchPosition {
    const notebook = state.agendaNotebook
    if (notebook !== undefined) {
      return notebook.headingSelected
        ? { beforeDay: notebook.day, offset: 0 }
        : { nodeId: state.location.selectedNodeId, day: notebook.day, offset }
    }
    // The keyword heading stands above the first row, so Find from it starts before every displayed match:
    // an offset before the first row's text puts even a match at its start after the origin.
    const view = state.keywordView
    if (view?.headingSelected === true) {
      const first = keywordViewRows(state.document, view)[0]
      if (first !== undefined) return { nodeId: first.node.id, offset: -1 }
    }
    return { nodeId: state.location.selectedNodeId, offset }
  }

  /** Release search-owned folds except ancestors needed to keep the current selection visible. */
  public hideView(state: ReadySnapshot): SearchView | undefined {
    const expansion = this.closeTreeFolds(state)
    const agendaNotebook = this.closeNotebookDays(state.agendaNotebook)
    this.hide()
    return expansion === state.expansion && agendaNotebook === state.agendaNotebook
      ? undefined
      : { kind: 'tree', expansion, ...(agendaNotebook === undefined ? {} : { agendaNotebook }) }
  }

  private closeNotebookDays(notebook: AgendaNotebook | undefined, keep = notebook): AgendaNotebook | undefined {
    if (this.notebookDaysOpened.size === 0) return notebook
    const reopened = [...this.notebookDaysOpened]
    this.notebookDaysOpened.clear()
    if (notebook === undefined) return notebook
    const collapsedDays = new Set(notebook.collapsedDays)
    for (const day of reopened) if (keep?.day !== day || keep.headingSelected) collapsedDays.add(day)
    return collapsedDays.size === notebook.collapsedDays.size ? notebook : { ...notebook, collapsedDays }
  }

  public manualNotebookDay(day: DayNumber): void {
    this.notebookDaysOpened.delete(day)
  }

  /** Ends ownership of Tree folds, closing those that do not show the selected node. */
  private closeTreeFolds(state: ReadySnapshot): ExpansionState {
    const expansion = this.treeFoldsEscapeLeaves(state)
    this.opened.clear()
    return expansion
  }

  /** The one Tree fold policy shared by Escape and saves (§20.2.31): only the selected path stays open. */
  private treeFoldsEscapeLeaves(state: ReadySnapshot): ExpansionState {
    if (this.opened.size === 0) return state.expansion
    const keep = selectedPath(state)
    const expandedIds = new Set(state.expansion.expandedIds)
    for (const id of this.opened) if (!keep.has(id)) expandedIds.delete(id)
    return expandedIds.size === state.expansion.expandedIds.size ? state.expansion : { ...state.expansion, expandedIds }
  }

  /** Resolve a destination and retain ownership only of folds opened to reveal it. */
  public revealView(state: ReadySnapshot, destination: SearchDestination): SearchReveal | undefined {
    const found = locateNode(state.document, destination.nodeId)
    if (found === undefined) return undefined
    const notebook = state.agendaNotebook
    let parentId = state.location.currentParentId
    if (notebook !== undefined) {
      if (destination.day === undefined || agendaDayOfNode(state.document, destination.nodeId) !== destination.day)
        return undefined
      parentId = notebookSearchParent(state) ?? agendaParentId(state.document, destination.day)
      if (notebook.mode === 'week' && notebook.collapsedDays.has(destination.day))
        this.notebookDaysOpened.add(destination.day)
    }
    // A keyword view searches only its displayed rows, so a match needs no fold and Tree's stay as they are.
    if (state.keywordView !== undefined)
      return {
        kind: 'tree',
        expansion: state.expansion,
        location: { ...state.location, selectedNodeId: destination.nodeId },
        focus: { nodeId: destination.nodeId, cursor: destination.caret, revealLine: true },
      }
    let expansion = state.expansion
    let inScope = parentId === null
    for (const ancestor of found.ancestors) {
      if (ancestor.id === parentId) {
        inScope = true
        continue
      }
      if (inScope && !isNodeExpanded(expansion, ancestor.id)) {
        this.recordOpenedFold(ancestor.id)
        expansion = expandNode(expansion, ancestor.id)
      }
    }
    return {
      kind: 'tree',
      expansion,
      location: { currentParentId: parentId, selectedNodeId: destination.nodeId },
      focus: { nodeId: destination.nodeId, cursor: destination.caret, revealLine: true },
    }
  }

  /** Newer user input takes authority without hiding the confirmed search. */
  public interruptNavigation(): void {
    if (!this.navigation && this.anchor === undefined) return
    this.navigation = undefined
    this.anchor = undefined
    this.session.interruptNavigation()
  }

  public navigate(origin: SearchPosition, direction: -1 | 1, count: number): void {
    const snapshot = this.session.getSnapshot()
    if (!snapshot.confirmed || snapshot.draft !== undefined) return
    if (this.navigation) {
      const last = this.navigation.at(-1)
      if (last?.direction === direction && last.count === count) last.repeats++
      else this.navigation.push({ direction, count, repeats: 1 })
      return
    }
    const queue: NavigationQueue = []
    this.navigation = queue
    this.startJump(origin, direction, count, queue)
  }

  private startJump(origin: SearchPosition, direction: -1 | 1, count: number, queue: NavigationQueue): void {
    const anchor = this.anchor
    const position =
      anchor !== undefined &&
      anchor.nodeId === origin.nodeId &&
      anchor.day === origin.day &&
      anchor.caret === origin.offset
        ? { ...anchor, offset: anchor.start }
        : origin
    this.session.navigate(position, direction, count, (result) => this.publish(result, queue))
  }

  public recordOpenedFold(key: string): void {
    this.opened.add(key)
  }

  /** End search ownership, returning only folds that do not contain the current selection. */
  public takeFoldsToClose(keep: ReadonlySet<string>): string[] {
    const close = [...this.opened].filter((key) => !keep.has(key))
    this.opened.clear()
    return close
  }

  /**
   * Search folds end with their scope or view: a Tree location change, opening Agenda or a keyword view, a
   * star change that switches the expansion view, or a change of Agenda week or focused day. They close as Escape closes
   * them, before the runtime activates the next view, so a view that copies its expansion never inherits
   * them. Closing Agenda discards its folds, and the Tree view kept none of search's.
   */
  public closeFoldsLeavingScope(next: ReadySnapshot, previous: EditorSnapshot): void {
    if (previous.status !== 'ready') return
    const leaves = changesScope(next, previous)
    if (leaves && previous.agendaNotebook !== undefined) {
      const notebook = this.closeNotebookDays(next.agendaNotebook, previous.agendaNotebook)
      if (notebook !== undefined) next.agendaNotebook = notebook
    }
    // Search in a keyword view opens no Tree fold (`revealView`), so a scope left from a keyword view has none here.
    if (this.opened.size === 0) return
    if (next.expansion.viewOwnerId !== previous.expansion.viewOwnerId) return
    // Only a document change, such as a star, can change the view that governs an unchanged location.
    const switchesView =
      !leaves &&
      next.document !== previous.document &&
      governingViewOwner(next.document, next.location.currentParentId) !== next.expansion.viewOwnerId
    if (!leaves && !switchesView) return
    // Escape in the view being left keeps the path to the selection there, not to where the change leads.
    next.expansion = this.closeTreeFolds({ ...next, location: previous.location })
  }

  /** Tree expansion as a save stores it: search-owned folds stay runtime state, as if Find had closed. */
  public persistentExpansion(state: ReadySnapshot): ExpansionState {
    return this.treeFoldsEscapeLeaves(state)
  }

  /** Explicit manual choices transfer fold ownership away from search. */
  public manualFold(nodeId?: string, recursive = false): void {
    if (nodeId === undefined) this.opened.clear()
    else {
      this.opened.delete(nodeId)
      if (recursive && this.state !== undefined) {
        for (const id of this.opened) {
          if (locateNode(this.state.document, id)?.ancestors.some((node) => node.id === nodeId)) this.opened.delete(id)
        }
      }
    }
  }

  private cancelNavigation(): void {
    this.navigation = undefined
    this.anchor = undefined
    this.result = undefined
  }

  private publish(result: Navigation, queue: NavigationQueue): void {
    if (queue !== this.navigation) return
    if (result.destination !== undefined) {
      this.anchor = result.destination
      this.applying = true
      try {
        // Moving away from a pinned Agenda occurrence can invalidate the ordinal during apply.
        // The editor still needs the actual arrival to finish its Visual or Replace session.
        if (this.apply(result.destination)) this.jumpListeners.forEach((listener) => listener())
      } finally {
        this.applying = false
      }
    }
    if (queue !== this.navigation) return
    this.result = result
    const next = result.destination && queue[0]
    if (next === undefined) this.navigation = undefined
    this.listeners.forEach((listener) => listener())
    if (next && result.destination && queue === this.navigation) {
      if (--next.repeats === 0) queue.shift()
      this.startJump({ ...result.destination, offset: result.destination.caret }, next.direction, next.count, queue)
    }
  }
}
