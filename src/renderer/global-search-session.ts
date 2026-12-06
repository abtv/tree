import type { SearchResult } from '../application/keyword-search'
import { moveSuggestionIndex } from './completion-controller'

export type SearchDestination = 'root' | 'agenda'
export type GlobalSearchItem = SearchResult & {
  readonly destination?: SearchDestination
  /** A destination listed because it matches the query; the initial list's destinations omit this. */
  readonly matched?: true
}

interface SearchSource {
  initial(): readonly GlobalSearchItem[]
  search(query: string, publish: (results: readonly GlobalSearchItem[]) => void): () => void
}

interface GlobalSearchSnapshot {
  readonly items: readonly GlobalSearchItem[] | undefined
  readonly query: string
  /** The query whose results are displayed; their matches are highlighted for it. */
  readonly completedQuery: string
  readonly pending: boolean
  readonly selected: number
  readonly selectedPart: 'node' | 'heading'
}

const firstResult = { selected: 0, selectedPart: 'node' } as const

const closed: GlobalSearchSnapshot = {
  items: undefined,
  query: '',
  completedQuery: '',
  pending: false,
  ...firstResult,
}

export function startsSearchGroup(items: readonly GlobalSearchItem[], index: number): boolean {
  const item = items[index]!
  const previous = items[index - 1]
  return (
    item.path !== previous?.path ||
    item.parentId !== previous?.parentId ||
    item.keyword !== previous?.keyword ||
    (previous?.matched === true && item.matched !== true)
  )
}

export function hasGroupHeading(items: readonly GlobalSearchItem[], index: number): boolean {
  return items[index]!.path !== null && startsSearchGroup(items, index)
}

export function hasSavedResultsHeading(items: readonly GlobalSearchItem[], index: number): boolean {
  const previous = items[index - 1]
  return previous?.destination !== undefined && previous.matched !== true && items[index]?.destination === undefined
}

/** Repeated terms and whitespace change neither results nor highlights, so they start no new work. */
export function effectiveQuery(query: string): string {
  return [...new Set(query.match(/\S+/gu))].join(' ')
}

/** Owns one global Search session; DOM focus and result geometry remain with its adapter. */
export class GlobalSearchSession {
  private snapshot = closed
  private composing = false
  private request: { query: string; completedQuery: string; cancel?: () => void } | undefined
  private readonly listeners = new Set<() => void>()

  public constructor(private readonly source: SearchSource) {}

  public getSnapshot = (): GlobalSearchSnapshot => this.snapshot

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public open(): void {
    this.cancel()
    this.composing = false
    this.set({ ...closed, items: this.source.initial() })
  }

  public close(): boolean {
    if (this.snapshot.items === undefined) return false
    this.cancel()
    this.composing = false
    this.set(closed)
    return true
  }

  public edit(query: string): void {
    if (this.snapshot.items === undefined) return
    if (query === '') {
      this.cancel()
      this.set({ ...closed, items: this.source.initial() })
      return
    }

    this.search(query, 'edit')
  }

  public refresh(): void {
    const { items, query } = this.snapshot
    if (items === undefined) return
    if (query === '') this.edit(query)
    else this.search(query, 'refresh')
  }

  public beginComposition(): void {
    this.composing = true
  }

  public isComposing(): boolean {
    return this.composing
  }

  public endComposition(query: string): void {
    this.composing = false
    this.edit(query)
  }

  public moveResult(direction: -1 | 1): void {
    const { items, selected, selectedPart, pending } = this.snapshot
    if (pending || !items?.length) return
    if (direction === 1 && selectedPart === 'heading') {
      this.set({ ...this.snapshot, selectedPart: 'node' })
      return
    }
    if (direction === -1 && selectedPart === 'node' && hasGroupHeading(items, selected)) {
      this.set({ ...this.snapshot, selectedPart: 'heading' })
      return
    }
    const next = moveSuggestionIndex(selected, direction, items.length)
    this.set({
      ...this.snapshot,
      selected: next,
      selectedPart: direction === 1 && hasGroupHeading(items, next) ? 'heading' : 'node',
    })
  }

  /** Close before the adapter finishes buffered edits: that can synchronously refresh the document. */
  public takeResult(
    index = this.snapshot.selected,
    part = this.snapshot.selectedPart,
  ): { id: string; kind: 'node' | 'keyword' } | { kind: 'destination'; destination: SearchDestination } | undefined {
    if (this.snapshot.pending) return undefined
    const item = this.snapshot.items?.[index]
    if (item?.destination !== undefined) {
      this.close()
      return { kind: 'destination', destination: item.destination }
    }
    const target = part === 'heading' ? item?.parentId : item?.id
    if (target === undefined) return undefined
    this.close()
    return { id: target, kind: item?.keyword ? 'keyword' : 'node' }
  }

  private search(query: string, change: 'edit' | 'refresh'): void {
    const terms = effectiveQuery(query)
    if (change !== 'refresh' && this.request?.query === terms) {
      this.request.completedQuery = query
      this.set({ ...this.snapshot, query, ...(!this.snapshot.pending && { completedQuery: query }) })
      return
    }

    this.cancel()
    const request: NonNullable<typeof this.request> = { query: terms, completedQuery: query }
    this.request = request
    this.set({ ...this.snapshot, query, pending: true })
    // Snapshot subscribers can close or replace the request during either publication.
    if (this.request !== request) return
    const cancel = this.source.search(terms, (items) => {
      if (this.request !== request) return
      this.set({
        ...this.snapshot,
        items,
        completedQuery: request.completedQuery,
        ...firstResult,
        pending: false,
      })
    })
    if (this.request === request) request.cancel = cancel
    else cancel()
  }

  private cancel(): void {
    const request = this.request
    this.request = undefined
    request?.cancel?.()
  }

  private set(snapshot: GlobalSearchSnapshot): void {
    this.snapshot = snapshot
    this.listeners.forEach((listener) => listener())
  }
}
