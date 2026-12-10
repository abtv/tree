import { expect, it } from 'vitest'
import { tabColumnWidth, workspaceTabDragStep } from './workspace-tab-drag'

// @requirement PRODUCT.md §27.4
it.each([
  ['stays before half a tab', 49, 100, 1, { index: 1, originShift: 0, offset: 49 }],
  ['swaps with the lower neighbor past half a tab', 51, 100, 1, { index: 2, originShift: 100, offset: -49 }],
  ['swaps with the upper neighbor past half a tab', -51, 100, 1, { index: 0, originShift: -100, offset: 49 }],
  ['passes several tabs in one fast step', 260, 100, 0, { index: 3, originShift: 300, offset: -40 }],
  ['stops at the last tab and keeps it within the column', 900, 100, 2, { index: 3, originShift: 100, offset: 0 }],
  ['keeps the first tab within the column', -30, 100, 0, { index: 0, originShift: 0, offset: 0 }],
  ['swaps nothing without a measured height', 40, 0, 1, { index: 1, originShift: 0, offset: 40 }],
])('%s', (_, offset, height, index, step) => {
  expect(workspaceTabDragStep(offset, height, index, 4)).toEqual(step)
})

// @requirement PRODUCT.md §27.4
it.each([
  ['keeps a width inside the range', 260, 260],
  ['rounds to whole pixels', 260.6, 261],
  ['keeps the narrowest width', 120, 120],
  ['widens a narrower width to the narrowest', 20, 120],
  ['keeps the widest width', 480, 480],
  ['narrows a wider width to the widest', 900, 480],
])('the tab column %s', (_, requested, width) => {
  expect(tabColumnWidth(requested)).toBe(width)
})
