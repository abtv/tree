import { expect, it } from 'vitest'
import { workspaceTabDragStep } from './workspace-tab-drag'

// @requirement PRODUCT.md §27.4
it.each([
  ['stays before half a tab', 49, 100, 1, { index: 1, originShift: 0, offset: 49 }],
  ['swaps with the right neighbor past half a tab', 51, 100, 1, { index: 2, originShift: 100, offset: -49 }],
  ['swaps with the left neighbor past half a tab', -51, 100, 1, { index: 0, originShift: -100, offset: 49 }],
  ['passes several tabs in one fast step', 260, 100, 0, { index: 3, originShift: 300, offset: -40 }],
  ['stops at the last tab and keeps it within the strip', 900, 100, 2, { index: 3, originShift: 100, offset: 0 }],
  ['keeps the first tab within the strip', -30, 100, 0, { index: 0, originShift: 0, offset: 0 }],
  ['swaps nothing without a measured width', 40, 0, 1, { index: 1, originShift: 0, offset: 40 }],
])('%s', (_, offset, width, index, step) => {
  expect(workspaceTabDragStep(offset, width, index, 4)).toEqual(step)
})
