import { expect, it } from 'vitest'
import { initialSearchHeading, nodeFlagsLabel } from './node-flags'

const star = { starred: true } as const
const mark = { marked: true } as const
const keyword = { keyword: true } as const

// @requirement PRODUCT.md §2.7
it('names a mark before a star and nothing for a plain node', () => {
  expect(nodeFlagsLabel({})).toBeUndefined()
  expect(nodeFlagsLabel(star)).toBe('Starred')
  expect(nodeFlagsLabel(mark)).toBe('Marked')
})

// @requirement PRODUCT.md §20.14.5
it.each([
  [[], 'Marked and starred'],
  [[star], 'Starred'],
  [[mark], 'Marked'],
  [[mark, star], 'Marked and starred'],
  [[keyword], 'Keywords'],
  [[mark, keyword], 'Marked and keywords'],
  [[star, keyword], 'Starred and keywords'],
  [[mark, star, keyword], 'Marked, starred and keywords'],
] as const)('names the parts that are present, and both for an empty list: %j', (items, heading) => {
  expect(initialSearchHeading(items)).toBe(heading)
})
