import type { Dispatch, SetStateAction } from 'react'
import { computeListWindow, ROW_HEIGHT_ESTIMATE, type ListWindow } from './list-window'
import type { VisibleRow } from '../application/visible-rows'

export interface ListLayout {
  offsets: Float64Array
  total: number
  count: number
}

export interface LayoutState {
  key: string
  layout: ListLayout
  structuralVersion: number
  correction: MeasuredScrollCorrection | undefined
}

export interface MeasuredScrollCorrection {
  delta: number
  beforeTop: number
}

export const EMPTY_HEIGHTS: ReadonlyMap<string, number> = new Map()
export const EMPTY_LAYOUT: ListLayout = { offsets: new Float64Array(1), total: 0, count: 0 }

/** Preserve the first visible row's position when the same projection receives new measurements. */
export function measuredScrollDelta(previous: ListLayout, next: ListLayout, viewportStart: number): number {
  if (previous === next || previous.count === 0 || previous.count !== next.count) return 0
  const { start } = computeListWindow({
    count: previous.count,
    offsets: previous.offsets,
    viewportStart,
    viewportEnd: viewportStart,
    overscan: 0,
    focusedIndex: undefined,
  })
  return next.offsets[start]! - previous.offsets[start]!
}

/** Pointer capture belongs to the list, so breadcrumb targets are resolved by geometry. */
export function breadcrumbAtPoint(
  clientX: number,
  clientY: number,
): { parentId: string | null | undefined } | undefined {
  const toolbar = document.querySelector<HTMLElement>('.location-bar')
  if (toolbar === null) return undefined
  const bounds = toolbar.getBoundingClientRect()
  if (clientX >= 0 && clientX < bounds.left && toolbar.parentElement?.classList.contains('tree-app-tab-column')) {
    const root = toolbar.parentElement.querySelector('.tab-column-root')?.getBoundingClientRect()
    const hit = root && clientX >= root.left && clientX < root.right && clientY >= root.top && clientY < root.bottom
    return { parentId: hit ? null : undefined }
  }
  if (clientY < bounds.top || clientY >= bounds.bottom || clientX < bounds.left || clientX >= bounds.right)
    return undefined
  for (const segment of toolbar.querySelectorAll<HTMLElement>('[data-breadcrumb-id]')) {
    const rect = segment.getBoundingClientRect()
    if (clientX >= rect.left && clientX < rect.right) return { parentId: segment.dataset.breadcrumbId || null }
  }
  return { parentId: undefined }
}

export function collectWindowIndices(windowRange: ListWindow): number[] {
  const indices: number[] = []
  for (let index = windowRange.start; index < windowRange.end; index += 1) indices.push(index)
  if (windowRange.pinnedIndex !== undefined) indices.push(windowRange.pinnedIndex)
  return indices
}

type KeyedRow = VisibleRow | { readonly key: string }

// Row arrays are immutable projections. Weak keys release indexes with the retired projection;
// only identities and uniform estimates are cached, never DOM measurements or document content.
const estimatedLayouts = new WeakMap<
  readonly KeyedRow[],
  { layout: ListLayout; height: number; indices: Map<string, number>; indexedCount: number }
>()

function rowKey(row: KeyedRow): string {
  return 'key' in row ? row.key : row.node.id
}

export function buildLayout(
  rows: readonly KeyedRow[],
  heights: ReadonlyMap<string, number>,
  estimate = ROW_HEIGHT_ESTIMATE,
): ListLayout {
  let estimated = estimatedLayouts.get(rows)
  if (estimated?.height !== estimate) {
    const offsets = new Float64Array(rows.length + 1)
    for (let index = 0; index < rows.length; index++) {
      offsets[index + 1] = (index + 1) * estimate
    }
    estimated = {
      layout: { offsets, total: rows.length * estimate, count: rows.length },
      height: estimate,
      indices: estimated?.indices ?? new Map<string, number>(),
      indexedCount: estimated?.indexedCount ?? 0,
    }
    estimatedLayouts.set(rows, estimated)
  }

  // Only nonuniform measurements need an identity lookup. Opening a large projection
  // must not hash every row key just to place its first mounted window.
  const missing = new Set<string>()
  for (const [key, height] of heights) {
    if (height !== estimate && !estimated.indices.has(key)) missing.add(key)
  }
  // Retain the scanned prefix so later measurements never rescan the same row identities.
  while (estimated.indexedCount < rows.length && missing.size > 0) {
    const index = estimated.indexedCount++
    const key = rowKey(rows[index]!)
    estimated.indices.set(key, index)
    missing.delete(key)
  }

  const changes: { index: number; delta: number }[] = []
  for (const [key, height] of heights) {
    const index = estimated.indices.get(key)
    if (index !== undefined && height !== estimate) changes.push({ index, delta: height - estimate })
  }
  if (changes.length === 0) return estimated.layout
  changes.sort((left, right) => left.index - right.index)

  const offsets = estimated.layout.offsets.slice()
  let delta = 0
  for (let index = 0; index < changes.length; index++) {
    const change = changes[index]!
    delta += change.delta
    const end = changes[index + 1]?.index ?? rows.length
    for (let offset = change.index + 1; offset <= end; offset++) offsets[offset]! += delta
  }
  return { offsets, total: estimated.layout.total + delta, count: rows.length }
}

export function pruneHeights(heights: Map<string, number>, rows: readonly KeyedRow[]): void {
  const missing = new Set(heights.keys())
  for (const row of rows) {
    if (missing.size === 0) return
    missing.delete(rowKey(row))
  }
  for (const id of missing) heights.delete(id)
}

export function measureElement(
  nodeId: string,
  element: HTMLElement,
  heights: Map<string, number>,
  setMeasureRevision: Dispatch<SetStateAction<number>>,
  estimate = ROW_HEIGHT_ESTIMATE,
): void {
  const height = element.getBoundingClientRect().height
  if (height <= 0 || heights.get(nodeId) === height) return
  const previous = heights.get(nodeId) ?? estimate
  heights.set(nodeId, height)
  // Confirming an estimate adds a real measurement, but does not change any offset.
  if (previous !== height) setMeasureRevision((revision) => revision + 1)
}
