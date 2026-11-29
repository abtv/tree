import type { NodeResult } from '../application/node-result'
import { foldKeywordText } from '../domain/keywords'
import { moveSuggestionIndex } from './completion-controller'

interface SearchSource {
  /** The list shown for empty input: marked, then starred nodes. */
  initial(): readonly NodeResult[]
  search(query: string, publish: (results: readonly NodeResult[]) => void): () => void
  /** Every document keyword as a list row whose id is the keyword's identity. */
  keywords?(): readonly NodeResult[]
}

/**
 * `all` is global Search; `marked` and `starred` list and filter only nodes with that flag;
 * `keywords` lists the document's keywords instead of nodes.
 */
export type SearchScope = 'all' | 'marked' | 'starred' | 'keywords'

function inScope(scope: SearchScope, items: readonly NodeResult[]): readonly NodeResult[] {
  if (scope === 'all' || scope === 'keywords') return items
  return items.filter((item) => (scope === 'marked' ? item.marked : item.starred) === true)
}

interface GlobalSearchSnapshot {
  readonly items: readonly NodeResult[] | undefined
  readonly scope: SearchScope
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
  scope: 'all',
  query: '',
  completedQuery: '',
  pending: false,
  ...firstResult,
}

export function startsSearchGroup(items: readonly NodeResult[], index: number): boolean {
  const item = items[index]!
  const previous = items[index - 1]
  return item.path !== previous?.path || item.parentId !== previous?.parentId
}

export function hasGroupHeading(items: readonly NodeResult[], index: number): boolean {
  return items[index]!.path !== null && startsSearchGroup(items, index)
}

/** Repeated terms and whitespace change neither results nor highlights, so they start no new work. */
export function effectiveQuery(query: string): string {
  return [...new Set(query.match(/\S+/gu))].join(' ')
}

/** The distinct words of a Keyword List query, folded as keywords compare text; they alone decide the list. */
function keywordTerms(query: string): readonly string[] {
  return [...new Set(foldKeywordText(query).split(/\s+/u).filter(Boolean))]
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

  public open(scope: SearchScope = 'all'): void {
    this.cancel()
    this.composing = false
    this.set({ ...closed, scope, items: this.initialItems(scope) })
  }

  private initialItems(scope: SearchScope): readonly NodeResult[] {
    return scope === 'keywords' ? (this.source.keywords?.() ?? []) : inScope(scope, this.source.initial())
  }

  /**
   * The keyword list filters locally by a substring of each word of the query, compared as keywords
   * compare text (`foldKeywordText`). The query is folded once, as is: lowercasing it first would turn `İ`
   * into `i` with a combining dot, which keyword folding never produces. The popup highlights with
   * `keywordQueryMatches`, which finds the same substrings.
   */
  private filterKeywords(query: string, change: 'edit' | 'refresh'): void {
    const terms = keywordTerms(query)
    // As in Search, spacing and repeated words keep the list and its selection (§20.14.2); a document
    // change still rebuilds it.
    if (change === 'edit' && terms.join(' ') === keywordTerms(this.snapshot.completedQuery).join(' ')) {
      this.set({ ...this.snapshot, query, completedQuery: query })
      return
    }
    const items = (this.source.keywords?.() ?? []).filter((item) =>
      terms.every((term) => foldKeywordText(item.text).includes(term)),
    )
    this.set({ ...closed, scope: 'keywords', query, completedQuery: query, items })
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
    if (this.snapshot.scope === 'keywords') {
      this.filterKeywords(query, 'edit')
      return
    }
    if (query === '') {
      this.cancel()
      const { scope } = this.snapshot
      this.set({ ...closed, scope, items: this.initialItems(scope) })
      return
    }

    this.search(query, 'edit')
  }

  public refresh(): void {
    const { items, query } = this.snapshot
    if (items === undefined) return
    if (this.snapshot.scope === 'keywords') this.filterKeywords(query, 'refresh')
    else if (query === '') this.edit(query)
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
  public takeResult(index = this.snapshot.selected, part = this.snapshot.selectedPart): string | undefined {
    if (this.snapshot.pending) return undefined
    const item = this.snapshot.items?.[index]
    const target = part === 'heading' ? item?.parentId : item?.id
    if (target === undefined) return undefined
    this.close()
    return target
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
      const scoped = inScope(this.snapshot.scope, items)
      this.set({
        ...this.snapshot,
        items: scoped,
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
