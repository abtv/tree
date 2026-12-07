import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { flushSync } from 'react-dom'
import type { EditorStore } from '../application/editor-store'
import type { SearchImageExcerpt } from '../application/node-result'
import { keywordQueryMatches } from '../domain/keywords'
import type { TextMatch } from '../domain/text-search'
import type { KeywordRange } from '../domain/keywords'
import { resultExcerpt } from './search-result-excerpt'
import { underlinedKeywords } from './keyword-decoration'
import type { AttachmentImageCache } from '../infrastructure/renderer/attachment-image-cache'
import type { ShortcutProfile } from './shortcut-profile'
import { captureFocusRestoration, getCaret } from './editor-dom'
import {
  effectiveQuery,
  GlobalSearchSession,
  hasGroupHeading,
  hasSavedResultsHeading,
  startsSearchGroup,
  type SearchDestination,
} from './global-search-session'
import { OutlineRootIcon } from './LocationBar'
import { AgendaIcon } from './AgendaLocationBar'
import { KeywordIcon } from './KeywordIcon'
import { SearchPendingLabel } from './SearchPendingLabel'
import { matchingSearchDestinations, SEARCH_DESTINATIONS } from './search-destinations'
import { useSearchDecorations } from './search-decorations'
import { ResultTextPieces } from './search-result-pieces'
import { computeListWindow, ROW_HEIGHT_ESTIMATE } from './list-window'
import { isCommittedCompositionInput } from './editor-composition'
import { initialSearchHeading } from './node-flags'
import { AttachmentThumbnail } from './AttachmentPreview'
import { computeSearchResultWindow, SEARCH_RESULT_VIEWPORT_ROWS } from './search-result-window'
import { SearchResultLayout } from './search-result-layout'
import { estimateSearchThumbnailBlockHeight } from './search-thumbnail-layout'

const RESULT_EDGE_INSET = 12
const IMAGE_EXCERPT_LINE_HEIGHT = 16
const DESTINATIONS = SEARCH_DESTINATIONS

function updateResultEdges(element: HTMLElement): void {
  element.toggleAttribute('data-scroll-before', element.scrollTop > 1)
  element.toggleAttribute('data-scroll-after', element.scrollHeight - element.clientHeight - element.scrollTop > 1)
}

function revealResult(row: HTMLElement, first: boolean): void {
  const list = row.closest<HTMLElement>('.node-search-results')
  if (list === null) return
  const viewport = list.getBoundingClientRect()
  const rowBox = row.getBoundingClientRect()
  if (
    first &&
    rowBox.bottom - row.parentElement!.getBoundingClientRect().top <= list.clientHeight - RESULT_EDGE_INSET
  ) {
    list.scrollTop = 0
    updateResultEdges(list)
    return
  }

  const target =
    rowBox.height > list.clientHeight - RESULT_EDGE_INSET * 2
      ? (row.querySelector('.node-search-match')?.getBoundingClientRect() ?? rowBox)
      : rowBox
  const top = viewport.top + RESULT_EDGE_INSET
  const bottom = viewport.bottom - RESULT_EDGE_INSET
  if (target.top < top) list.scrollTop = Math.max(0, list.scrollTop + target.top - top)
  else if (target.bottom > bottom) {
    list.scrollTop += target.height > bottom - top ? target.top - top : target.bottom - bottom
  }
  updateResultEdges(list)
}

const NO_MATCHES = [] as const

function ImageExcerpt({
  excerpt,
  struck = false,
}: {
  excerpt: SearchImageExcerpt
  struck?: boolean
}): React.JSX.Element {
  const fromAncestor = excerpt.ancestor !== undefined
  return (
    <span className="recent-node-image-excerpt" data-replaces-title={excerpt.replacesTitle} title={excerpt.ancestor}>
      <svg
        className="recent-node-image-recognition"
        viewBox="0 0 16 16"
        role={fromAncestor ? undefined : 'img'}
        aria-hidden={fromAncestor || undefined}
        aria-label={fromAncestor ? undefined : 'Text in image'}
        focusable="false"
      >
        {!fromAncestor && <title>Text in image</title>}
        <path d="M5 2H2v3m9-3h3v3m0 6v3h-3m-6 0H2v-3M5 6h6M5 8h6M5 10h4" />
      </svg>
      <span className={`recent-node-image-content${struck ? ' node-text-struck' : ''}`}>
        {fromAncestor && (
          <>
            <span className="recent-node-image-source">Ancestor image</span>
            {' · '}
          </>
        )}
        {excerpt.matches.map((match, index) => (
          <Fragment key={match.start}>
            {excerpt.text.slice(excerpt.matches[index - 1]?.end ?? 0, match.start)}
            <strong className="node-search-match">{excerpt.text.slice(match.start, match.end)}</strong>
          </Fragment>
        ))}
        {excerpt.text.slice(excerpt.matches.at(-1)?.end ?? 0)}
      </span>
    </span>
  )
}

interface SearchMeasurement {
  epoch: symbol
  layout: SearchResultLayout
  viewportHeight: number
}

function SearchResultText({
  text,
  query,
  queryMatcher,
  revealKey,
  onReveal,
  struckMatches = NO_MATCHES,
  keywordMatches = NO_MATCHES,
  excerpt = false,
}: {
  text: string
  query: string
  /** Finds the matches of `query` instead of Search highlighting, as keyword results compare text. */
  queryMatcher?: ((text: string, query: string) => readonly TextMatch[]) | undefined
  revealKey?: symbol | undefined
  onReveal(): void
  struckMatches?: readonly TextMatch[] | undefined
  /** Keyword occurrences in a node's text or path (`docs/PRODUCT.md` §20.16.2). */
  keywordMatches?: readonly KeywordRange[] | undefined
  excerpt?: boolean
}): React.JSX.Element {
  const searched = useSearchDecorations(text, queryMatcher === undefined ? query : '', true)
  const found = useMemo(() => queryMatcher?.(text, query), [queryMatcher, text, query])
  const matches = found ?? searched
  const firstMatch = useRef<HTMLElement>(null)
  const reveal = useRef<{ key: symbol; ready: boolean }>(undefined)
  useEffect(() => {
    if (revealKey === undefined) {
      reveal.current = undefined
      return
    }
    const ready = firstMatch.current !== null
    // Layout already reveals a match that was ready when selection arrived. A late first
    // match may finish that reveal once, but highlight edits do not start a new reveal.
    if (reveal.current?.key !== revealKey) reveal.current = { key: revealKey, ready }
    else if (ready && !reveal.current.ready) {
      reveal.current.ready = true
      onReveal()
    }
  }, [matches, onReveal, revealKey])

  // The spans below are rendered in text order, so one cursor walks each range list once.
  const pieces = new ResultTextPieces(struckMatches, keywordMatches, underlinedKeywords(text, keywordMatches))

  /** Splits a span at struck-through and keyword boundaries; each piece carries the classes covering it. */
  function renderText(start: number, end: number): React.ReactNode {
    return pieces.split(start, end).map(({ start: from, end: to, struck, keyword, keywordUnderlined }) => {
      const classes = [
        ...(struck ? ['node-text-struck'] : []),
        ...(keyword ? ['keyword-text'] : []),
        ...(keywordUnderlined ? ['keyword-adjacent'] : []),
      ]
      return classes.length === 0 ? (
        text.slice(from, to)
      ) : (
        <span className={classes.join(' ')} key={from}>
          {text.slice(from, to)}
        </span>
      )
    })
  }

  const first = matches[0]
  const clipped = excerpt && text.length > 180
  const { from, to } = clipped ? resultExcerpt(text, first) : { from: 0, to: text.length }
  const visible = clipped ? matches.filter((match) => match.start >= from && match.start < to) : matches
  return (
    <>
      {from > 0 && '…'}
      {visible.map((match, index) => (
        <Fragment key={match.start}>
          {renderText(visible[index - 1]?.end ?? from, match.start)}
          <strong ref={index === 0 ? firstMatch : undefined} className="node-search-match">
            {renderText(match.start, Math.min(to, match.end))}
          </strong>
        </Fragment>
      ))}
      {renderText(visible.at(-1)?.end ?? from, to)}
      {to < text.length && '…'}
    </>
  )
}

export function GlobalSearchPopup({
  store,
  shortcuts,
  blocked,
  isEditorComposing,
  beforeOpen,
  beforeVisit,
  visitDestination,
  workspaceTabsAvailable = false,
  openRef,
  attachmentImages,
}: {
  store: EditorStore
  shortcuts: ShortcutProfile
  blocked: boolean
  isEditorComposing(target: EventTarget | null): boolean
  beforeOpen(): void
  beforeVisit(): void
  visitDestination?(destination: SearchDestination): void
  workspaceTabsAvailable?: boolean
  openRef?: { current: (() => void) | undefined }
  attachmentImages?: AttachmentImageCache
}): React.JSX.Element | null {
  const session = useMemo(
    () =>
      new GlobalSearchSession({
        initial: () => {
          const results = store.initialSearchResults()
          return workspaceTabsAvailable ? [...DESTINATIONS, ...results] : results
        },
        search: (query, publish) => {
          if (!workspaceTabsAvailable) return store.searchAll(query, publish)
          const destinations = matchingSearchDestinations(query)
          return store.searchAll(query, (results) => {
            publish(destinations.length === 0 ? results : [...destinations, ...results])
          })
        },
      }),
    [store, workspaceTabsAvailable],
  )
  const { items, selected, selectedPart, query, completedQuery, pending } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
  )
  const highlightQuery = useMemo(() => effectiveQuery(completedQuery), [completedQuery])
  const [resultViewport, setResultViewport] = useState({ items, top: 0 })
  if (resultViewport.items !== items) {
    // Select the first window before committing replacement rows, not after measuring the old offset.
    setResultViewport({ items, top: 0 })
  }
  const windowTop = resultViewport.top
  const setWindowTop = useCallback((top: number) => {
    setResultViewport((current) => (current.top === top ? current : { ...current, top }))
  }, [])
  const measurementEpoch = useMemo(() => Symbol(`results:${items?.length ?? 0}`), [items])
  const [measurement, setMeasurement] = useState<SearchMeasurement>()
  const currentMeasurement = measurement?.epoch === measurementEpoch ? measurement : undefined
  const viewportHeight = currentMeasurement?.viewportHeight ?? 560
  const estimatedLayout = useMemo(
    () =>
      SearchResultLayout.estimate(items?.length ?? 0, (index) => {
        const item = items![index]!
        const hasPath = workspaceTabsAvailable ? item.path !== null : hasGroupHeading(items!, index)
        const heading = hasPath ? ROW_HEIGHT_ESTIMATE : 0
        const sectionHeading =
          (workspaceTabsAvailable && index === 0) || hasSavedResultsHeading(items!, index) ? ROW_HEIGHT_ESTIMATE : 0
        // The first window should load images for the rows that actually fit in it.
        const thumbnailHeight = estimateSearchThumbnailBlockHeight(item.attachment?.width, item.attachment?.height)
        const excerptHeight = item.imageExcerpt && !item.imageExcerpt.replacesTitle ? IMAGE_EXCERPT_LINE_HEIGHT : 0
        return ROW_HEIGHT_ESTIMATE + heading + sectionHeading + thumbnailHeight + excerptHeight
      }),
    [items, workspaceTabsAvailable],
  )
  const layout = currentMeasurement?.layout ?? estimatedLayout
  // The heading depends only on the listed items, so selection moves and scrolling do not rescan them.
  const initialHeading = useMemo(() => initialSearchHeading(items ?? []), [items])
  // Both counter numbers reserve room for every result, so no digit or separator moves while typing or navigating.
  const capacityDigits = useMemo(() => {
    if (items === undefined) return 0
    return String(store.searchResultCapacity() + (workspaceTabsAvailable ? DESTINATIONS.length : 0)).length
  }, [items, store, workspaceTabsAvailable])
  const input = useRef<HTMLInputElement>(null)
  const open = items !== undefined
  const popup = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const panelSize = useRef({ width: 0, height: 0 })
  const scrollAnchor = useRef<
    { index: number; inset: number; atEnd: boolean; measurement: SearchMeasurement } | undefined
  >(undefined)
  const revealPending = useRef(false)
  const [revealRevision, setRevealRevision] = useState(0)
  const resultRevealKey = useMemo(
    () => Symbol(`search-selection:${items?.length ?? 0}:${selected}:${selectedPart}`),
    [items, selected, selectedPart],
  )
  const requestReveal = useCallback(() => {
    revealPending.current = true
    setRevealRevision((revision) => revision + 1)
  }, [])
  const restore = useRef<() => void>(() => undefined)
  const openingCaret = useRef<number | undefined>(undefined)

  const resultWindow = computeSearchResultWindow(
    items ?? [],
    layout.offsetAt,
    windowTop,
    viewportHeight,
    selected,
    workspaceTabsAvailable,
  )
  const renderedIndices = Array.from(
    { length: resultWindow.end - resultWindow.start },
    (_, offset) => resultWindow.start + offset,
  )
  if (resultWindow.pinnedIndex !== undefined) renderedIndices.push(resultWindow.pinnedIndex)

  const visit = (index?: number, part = selectedPart): void => {
    const target = session.takeResult(index, part)
    if (target === undefined) return
    restore.current()
    if (target.kind === 'destination') {
      visitDestination?.(target.destination)
      return
    }
    beforeVisit()
    // From Help the notes editor takes focus back only in `beforeVisit`.
    const active = document.activeElement
    const caret = active instanceof HTMLElement && active.matches('.node-input') ? getCaret(active) : undefined
    if (target.kind === 'keyword') {
      const cursor = openingCaret.current ?? caret
      if (workspaceTabsAvailable) store.openKeywordSearchResult(target.id, cursor)
      else store.openKeyword(target.id, cursor)
    } else if (workspaceTabsAvailable) {
      store.openSearchResult(target.id, { cursor: caret ?? openingCaret.current })
    } else {
      store.openSearchResult(target.id)
    }
  }

  useEffect(
    () => () => {
      session.close()
    },
    [session],
  )

  useEffect(
    () =>
      session.subscribe(() => {
        if (session.getSnapshot().items === undefined) setMeasurement(undefined)
      }),
    [session],
  )

  useEffect(() => {
    const close = (): void => {
      if (session.close()) restore.current()
    }
    const show = (): void => {
      if (
        blocked ||
        isEditorComposing(document.activeElement) ||
        store.getSnapshot().status !== 'ready' ||
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
      )
        return
      const active = document.activeElement
      openingCaret.current =
        active instanceof HTMLElement && active.matches('.node-input') ? getCaret(active) : undefined
      beforeOpen()
      restore.current = captureFocusRestoration()
      session.open()
    }
    if (openRef !== undefined) openRef.current = show
    const keydown = (event: KeyboardEvent): void => {
      if (blocked || isEditorComposing(event.target)) return
      const queryComposing = event.target === input.current && (event.isComposing || session.isComposing())
      if (queryComposing && (event.key === 'Tab' || event.key === 'Escape')) {
        // Browser defaults would tab out of the modal or clear the native search input while the
        // input method owns the key. Clearing the field can end composition without a notification.
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if (event.isComposing || queryComposing) return
      const searchShortcut =
        shortcuts.isPrimary(event) &&
        !event.shiftKey &&
        !event.altKey &&
        !shortcuts.hasNonPrimaryCtrl(event) &&
        (event.key === ';' || (workspaceTabsAvailable && event.key.toLowerCase() === 't'))
      if (items !== undefined) {
        if (searchShortcut) {
          event.preventDefault()
          event.stopImmediatePropagation()
          input.current?.focus({ preventScroll: true })
          return
        }
        if (event.key === 'Escape') close()
        else if (pending && ['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
          event.preventDefault()
          event.stopImmediatePropagation()
          return
        } else if (event.key === 'Enter') {
          visit()
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          session.moveResult(event.key === 'ArrowDown' ? 1 : -1, !workspaceTabsAvailable)
        } else if (event.key !== 'Tab') return
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if (
        !searchShortcut ||
        store.getSnapshot().status !== 'ready' ||
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      show()
    }
    const outside = (event: PointerEvent): void => {
      if (
        blocked ||
        items === undefined ||
        (event.target instanceof Element && event.target.closest('.global-search-popup'))
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      const gesture = new AbortController()
      const cancel = (): void => gesture.abort()
      document.addEventListener('pointerdown', cancel, { capture: true, once: true, signal: gesture.signal })
      document.addEventListener('pointercancel', cancel, { capture: true, once: true, signal: gesture.signal })
      window.addEventListener('blur', cancel, { once: true, signal: gesture.signal })
      document.addEventListener(
        'click',
        (click) => {
          click.preventDefault()
          click.stopImmediatePropagation()
          cancel()
        },
        { capture: true, once: true, signal: gesture.signal },
      )
      close()
    }
    document.addEventListener('keydown', keydown, true)
    // Switching to another application keeps Search open; returning restores the input focus.
    document.addEventListener('pointerdown', outside, true)
    return () => {
      if (openRef !== undefined) openRef.current = undefined
      document.removeEventListener('keydown', keydown, true)
      document.removeEventListener('pointerdown', outside, true)
    }
  })

  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true })
  }, [open])

  useLayoutEffect(() => {
    // Keep the old viewport in place while its rows are still displayed. Reset only with the
    // replacement list, before measurement and reveal run for its rows.
    scrollAnchor.current = undefined
    if (panel.current !== null) panel.current.scrollTop = 0
  }, [items])

  useLayoutEffect(() => {
    if (!open || workspaceTabsAvailable) return
    const element = popup.current
    if (element === null) return
    const center = (): void => {
      element.style.removeProperty('--search-top')
      const top = (window.innerHeight - element.getBoundingClientRect().height) / 2
      element.style.setProperty('--search-top', `${top}px`)
    }
    center()
    window.addEventListener('resize', center)
    return () => window.removeEventListener('resize', center)
  }, [open, workspaceTabsAvailable])

  useLayoutEffect(() => {
    const element = panel.current
    if (element === null) return
    const update = (): void => updateResultEdges(element)
    update()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    observer?.observe(element)
    return () => observer?.disconnect()
  }, [items])

  useLayoutEffect(() => {
    revealPending.current = !pending
  }, [items, selected, selectedPart, pending])

  useLayoutEffect(() => {
    const element = panel.current
    if (element === null) {
      scrollAnchor.current = undefined
      panelSize.current = { width: 0, height: 0 }
      return
    }
    const measure = (fromObserver: boolean): void => {
      const size = { width: element.clientWidth, height: element.clientHeight }
      const viewportGrew = size.height > panelSize.current.height
      const widthChanged = panelSize.current.width !== size.width
      let changed = currentMeasurement === undefined || widthChanged || panelSize.current.height !== size.height
      if (widthChanged) revealPending.current = true
      panelSize.current = size
      const base = widthChanged ? estimatedLayout : layout
      const heights = new Map<number, number>()
      for (const row of element.querySelectorAll<HTMLElement>('.recent-node-entry')) {
        const index = Number(row.dataset.resultIndex)
        const height = row.getBoundingClientRect().height
        if (height > 0 && Math.abs(base.heightAt(index) - height) > 0.001) {
          heights.set(index, height)
          changed = true
        }
      }
      if (changed) {
        const next = {
          epoch: measurementEpoch,
          layout: base.withMeasurements(heights),
          // Until the panel has a measurable box, keep the usable viewport estimate.
          viewportHeight: size.width === 0 && size.height === 0 ? viewportHeight : size.height,
        }
        const anchor = computeListWindow({
          count: items?.length ?? 0,
          offsets: layout.offsetAt,
          viewportStart: element.scrollTop,
          viewportEnd: element.scrollTop,
          overscan: 0,
          focusedIndex: undefined,
        }).start
        scrollAnchor.current = revealPending.current
          ? undefined
          : {
              index: anchor,
              atEnd: element.scrollTop > 0 && element.scrollHeight - size.height - element.scrollTop <= 1,
              inset: element.scrollTop - layout.offsetAt(anchor),
              measurement: next,
            }
        const publish = () => setMeasurement(next)
        // Recentering can expose more rows in the next paint. Mount them during resize delivery.
        if (fromObserver && viewportGrew) flushSync(publish)
        else publish()
      }
      updateResultEdges(element)
    }
    measure(false)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => measure(true))
    observer?.observe(element)
    element.querySelectorAll('.recent-node-entry').forEach((row) => observer?.observe(row))
    return () => observer?.disconnect()
  }, [
    items,
    measurement,
    currentMeasurement,
    measurementEpoch,
    estimatedLayout,
    layout,
    viewportHeight,
    resultWindow.start,
    resultWindow.end,
    resultWindow.pinnedIndex,
  ])

  useLayoutEffect(() => {
    const anchor = scrollAnchor.current
    const element = panel.current
    if (anchor?.measurement !== measurement) return
    scrollAnchor.current = undefined
    if (anchor !== undefined && element !== null) {
      element.scrollTop = anchor.atEnd ? element.scrollHeight : layout.offsetAt(anchor.index) + anchor.inset
      setWindowTop(element.scrollTop)
    }
  }, [layout, measurement, setWindowTop])

  useLayoutEffect(() => {
    if (!revealPending.current) return
    const row = panel.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (row && !pending) {
      revealResult(row, selected === 0)
      const top = panel.current!.scrollTop
      if (top !== windowTop) setWindowTop(top)
      else revealPending.current = false
    }
  }, [items, selected, selectedPart, pending, windowTop, layout, revealRevision, setWindowTop])

  useEffect(() => {
    if (!open) return
    const initial = store.getSnapshot()
    let document = initial.status === 'ready' ? initial.document : undefined
    return store.subscribe(() => {
      if (session.getSnapshot().items === undefined) return
      const state = store.getSnapshot()
      if (state.status !== 'ready') {
        session.close()
        return
      }
      if (state.document === document) return
      document = state.document
      session.refresh()
    })
  })

  if (items === undefined) return null
  const resultTotal = String(items.length)
  const counterWidth = `${Math.max(capacityDigits, resultTotal.length)}ch`
  const heading = items[0]?.destination ? 'Destinations' : completedQuery === '' ? initialHeading : 'Results'
  // The list after the destinations names what it holds: marked, starred and keywords, or search results.
  const afterDestinationsHeading = completedQuery === '' ? initialHeading : 'Results'
  const emptyText = completedQuery !== '' ? 'No results' : 'No marked or starred nodes'
  const resultKeys = '↑↓ Select   ↵ Open   Esc Close'
  const position = (items.length > 0 || workspaceTabsAvailable) && (
    <output
      className="node-search-position"
      style={items.length ? undefined : { visibility: 'hidden' }}
      aria-label={items.length ? 'Result position' : undefined}
      title={`Result ${selected + 1} of ${resultTotal}`}
    >
      <span className="node-search-position-index" style={{ inlineSize: counterWidth }}>
        {selected + 1}
      </span>
      {' / '}
      <span className="node-search-position-total" style={{ inlineSize: counterWidth }}>
        {resultTotal}
      </span>
    </output>
  )
  const resultsHeading = (
    <div className="node-search-section-title node-search-results-heading">
      <span>{heading}</span>
      {!workspaceTabsAvailable && position}
    </div>
  )

  return (
    <div ref={popup} className="global-search-popup" role="dialog" aria-modal="true" aria-label="Search">
      <div className="node-search-query-line">
        <input
          ref={input}
          type="search"
          className="node-search-input"
          aria-label="Search query"
          placeholder="Search text"
          value={query}
          data-editor-focus-borrow=""
          onChange={(event) => {
            const { value } = event.currentTarget
            if (session.isComposing() && isCommittedCompositionInput(event.nativeEvent)) session.endComposition(value)
            else session.edit(value)
          }}
          onCompositionStart={() => {
            session.beginComposition()
          }}
          onCompositionEnd={(event) => {
            if (!session.isComposing()) return
            session.endComposition(event.currentTarget.value)
          }}
        />
        {workspaceTabsAvailable && position}
      </div>
      {(!workspaceTabsAvailable || items.length === 0) && resultsHeading}
      <div
        ref={panel}
        role="listbox"
        aria-label="Search results"
        aria-busy={pending}
        className="node-search-results"
        style={{
          flexBasis: items.length > 0 ? layout.total : undefined,
          maxHeight: `calc(${SEARCH_RESULT_VIEWPORT_ROWS - Number(hasSavedResultsHeading(items, 1) || hasSavedResultsHeading(items, 2))} * var(--node-row-min-height))`,
        }}
        onScroll={(event) => {
          updateResultEdges(event.currentTarget)
          // Retained paint and replacement rows must move together in this external scroll event.
          flushSync(() => setWindowTop(event.currentTarget.scrollTop))
        }}
        data-editor-focus-borrow=""
        aria-activedescendant={items[selected] === undefined ? undefined : `recent-${selectedPart}-${selected}`}
      >
        {items.length === 0 ? (
          <div className="recent-node-empty">{emptyText}</div>
        ) : (
          <div
            style={{
              height: layout.total + (layout.total > viewportHeight ? RESULT_EDGE_INSET : 0),
              position: 'relative',
              overflow: 'clip',
            }}
          >
            <div style={{ position: 'sticky', top: 0, height: 0 }}>
              {renderedIndices.map((index) => {
                const item = items[index]!
                const startsGroup = startsSearchGroup(items, index)
                const active = index === selected
                const headingSelected = active && selectedPart === 'heading'
                const nodeSelected = active && selectedPart === 'node'
                const kind = item.destination !== undefined ? 'destination' : item.keyword ? 'keyword' : 'node'
                const thumbnail = item.attachment && (
                  <AttachmentThumbnail
                    attachmentId={item.attachment.id}
                    width={item.attachment.width}
                    height={item.attachment.height}
                    originalImages={attachmentImages}
                  />
                )
                const groupPath = !workspaceTabsAvailable && startsGroup && item.path !== null && (
                  <div
                    id={`recent-heading-${index}`}
                    role="option"
                    aria-selected={headingSelected}
                    className={`recent-node-group-path recent-node-path${headingSelected ? ' command-row-selected' : ''}`}
                    onClick={() => visit(index, 'heading')}
                  >
                    <SearchResultText
                      text={item.path}
                      query={highlightQuery}
                      struckMatches={item.pathStruckMatches}
                      keywordMatches={store.pathKeywordRanges(item.parentId, item.path)}
                      revealKey={headingSelected && !pending ? resultRevealKey : undefined}
                      onReveal={requestReveal}
                    />
                  </div>
                )
                const title = item.imageExcerpt?.replacesTitle ? null : (
                  <SearchResultText
                    text={item.text}
                    excerpt={workspaceTabsAvailable === true && !item.keyword}
                    query={highlightQuery}
                    queryMatcher={item.keyword ? keywordQueryMatches : undefined}
                    keywordMatches={
                      item.keyword || item.destination ? undefined : store.keywordRanges(item.id, item.text)
                    }
                    revealKey={nodeSelected && !pending ? resultRevealKey : undefined}
                    onReveal={requestReveal}
                  />
                )
                return (
                  <div
                    key={`${kind}:${item.id}`}
                    className="recent-node-entry"
                    data-result-id={item.keyword || item.destination ? undefined : item.id}
                    data-search-destination={item.destination}
                    data-result-index={index}
                    onMouseDown={(event) => event.preventDefault()}
                    style={{
                      position: 'absolute',
                      top: layout.offsetAt(index) - windowTop,
                      width: '100%',
                      boxSizing: 'border-box',
                    }}
                  >
                    {startsGroup &&
                      index > 0 &&
                      (!workspaceTabsAvailable || (index !== selected && index !== selected + 1)) && (
                        <div className="recent-node-group-divider" aria-hidden="true" />
                      )}
                    {workspaceTabsAvailable && index === 0 && resultsHeading}
                    {hasSavedResultsHeading(items, index) && (
                      <div className="node-search-section-title">{afterDestinationsHeading}</div>
                    )}
                    {groupPath}
                    <div
                      id={`recent-node-${index}`}
                      role="option"
                      aria-selected={nodeSelected}
                      aria-description={item.path ?? undefined}
                      className={`recent-node-row${nodeSelected ? ' command-row-selected' : ''}`}
                      onClick={() => visit(index, 'node')}
                    >
                      <span className="recent-node-title-line">
                        {item.destination !== undefined ? (
                          <span className="recent-node-root recent-node-leading-icon location-icon" aria-hidden="true">
                            {item.destination === 'root' ? <OutlineRootIcon /> : <AgendaIcon />}
                          </span>
                        ) : item.keyword ? (
                          <span
                            className="recent-node-root recent-node-leading-icon location-icon"
                            role="img"
                            aria-label="Keyword"
                            title="Keyword"
                          >
                            <KeywordIcon />
                          </span>
                        ) : item.starred ? (
                          <span className="node-star" role="img" aria-label="Starred">
                            ★
                          </span>
                        ) : item.marked ? (
                          <span className="node-mark" role="img" aria-label="Marked" />
                        ) : null}
                        <span
                          className={`recent-node-text${item.struckThrough && item.imageExcerpt === undefined ? ' node-text-struck' : ''}${item.keyword ? ' keyword-text' : ''}`}
                        >
                          {item.imageExcerpt?.ancestor !== undefined && <ImageExcerpt excerpt={item.imageExcerpt} />}
                          {title && item.imageExcerpt !== undefined ? (
                            <span className={item.struckThrough ? 'node-text-struck' : undefined}>{title}</span>
                          ) : (
                            title
                          )}
                          {item.imageExcerpt !== undefined && item.imageExcerpt.ancestor === undefined && (
                            <ImageExcerpt
                              excerpt={item.imageExcerpt}
                              struck={item.struckThrough === true && item.imageExcerpt.replacesTitle === true}
                            />
                          )}
                          {!workspaceTabsAvailable && thumbnail}
                        </span>
                        {item.destination === undefined && !item.keyword && item.path === null ? (
                          <span
                            className="recent-node-root location-icon"
                            role="img"
                            aria-label="Top level"
                            title="Top level"
                          >
                            <OutlineRootIcon />
                          </span>
                        ) : null}
                      </span>
                      {workspaceTabsAvailable && item.path !== null && (
                        <span className="recent-node-path" aria-hidden="true">
                          <SearchResultText
                            text={item.path}
                            query={highlightQuery}
                            struckMatches={item.pathStruckMatches}
                            keywordMatches={store.pathKeywordRanges(item.parentId, item.path)}
                            revealKey={nodeSelected && !pending ? resultRevealKey : undefined}
                            onReveal={requestReveal}
                          />
                        </span>
                      )}
                      {workspaceTabsAvailable && thumbnail && <span className="recent-node-preview">{thumbnail}</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
      <div className="node-search-footer">{pending ? <SearchPendingLabel previous={resultKeys} /> : resultKeys}</div>
    </div>
  )
}
