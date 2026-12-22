import { describe, expect, it } from 'vitest'
import type { NodeResult } from '../application/node-result'
import { hasSavedResultsHeading, type GlobalSearchItem } from './global-search-session'
import { computeSearchResultWindow } from './search-result-window'

const rows: readonly NodeResult[] = Array.from({ length: 60 }, (_, index) => ({
  id: `result-${index}`,
  text: '',
  path: null,
  attachment: { id: `image-${index}` },
}))
const offsetAt = (index: number): number => index * 75

describe('Search thumbnail window', () => {
  it.each([
    [11, 6, 18],
    [12, 8, 18],
    [15, 8, 20],
  ])('adds a bounded lead only near the selected edge at row %i', (selected, start, end) => {
    const window = computeSearchResultWindow(rows, offsetAt, 750, 450, selected)

    expect(window).toEqual({ start, end, pinnedIndex: undefined })
  })

  // The visible rows are 10 to 15. A selection outside the overscan stays mounted on its own.
  it.each([
    [5, { start: 8, end: 18, pinnedIndex: 5 }],
    [10, { start: 6, end: 18, pinnedIndex: undefined }],
    [13, { start: 8, end: 20, pinnedIndex: undefined }],
    [16, { start: 8, end: 18, pinnedIndex: undefined }],
    [18, { start: 8, end: 18, pinnedIndex: 18 }],
  ])('mounts the selection at row %i around the visible rows', (selected, expected) => {
    expect(computeSearchResultWindow(rows, offsetAt, 750, 450, selected)).toEqual(expected)
  })

  // The visible rows are 10 to 46, so 37 of the 40 rows are taken before any overscan.
  it.each([
    [20, { start: 8, end: 48, pinnedIndex: undefined }],
    [8, { start: 8, end: 48, pinnedIndex: undefined }],
    [9, { start: 8, end: 48, pinnedIndex: undefined }],
    [47, { start: 8, end: 48, pinnedIndex: undefined }],
    [48, { start: 9, end: 49, pinnedIndex: undefined }],
    [55, { start: 9, end: 48, pinnedIndex: 55 }],
  ])('fills the row limit exactly with the selection at row %i', (selected, expected) => {
    expect(computeSearchResultWindow(rows, offsetAt, 750, 75 * 37, selected)).toEqual(expected)
  })

  it('does not add initial reads or expand a window of text-only results', () => {
    const textRows = rows.map(({ id, text, path }) => ({ id, text, path }))

    expect(computeSearchResultWindow(rows, offsetAt, 0, 150, 0)).toEqual({
      start: 0,
      end: 4,
      pinnedIndex: undefined,
    })
    expect(computeSearchResultWindow(textRows, offsetAt, 750, 450, 15)).toEqual({
      start: 8,
      end: 18,
      pinnedIndex: undefined,
    })
  })

  it('reserves both headings when the first saved result is pinned outside the window', () => {
    const initial: readonly GlobalSearchItem[] = [
      { id: 'root', destination: 'root', text: 'Top level', path: null },
      ...rows.map((row, index) => ({ ...row, path: 'Group', parentId: `p-${index}` })),
    ]

    const { start, end, pinnedIndex } = computeSearchResultWindow(initial, offsetAt, 750, 75 * 18, 1)

    expect(pinnedIndex).toBe(1)
    const mounted = [pinnedIndex!, ...Array.from({ length: end - start }, (_, index) => start + index)]
    const count = mounted.reduce(
      (sum, index) => sum + 1 + Number(index === 0) + Number(hasSavedResultsHeading(initial, index)),
      0,
    )
    expect(count).toBeLessThanOrEqual(40)
  })

  it('keeps a pinned first row and its heading within the row limit', () => {
    const { start, end, pinnedIndex } = computeSearchResultWindow(rows, offsetAt, 750, 75 * 38, 0)
    const mounted = [pinnedIndex!, ...Array.from({ length: end - start }, (_, index) => start + index)]

    expect(pinnedIndex).toBe(0)
    expect(mounted.reduce((sum, index) => sum + 1 + Number(index === 0), 0)).toBeLessThanOrEqual(40)
  })
})
