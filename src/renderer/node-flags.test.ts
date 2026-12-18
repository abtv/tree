import { expect, it } from 'vitest'
import { nodeFlagsLabel } from './node-flags'

const star = { starred: true } as const
const mark = { marked: true } as const

// @requirement PRODUCT.md §2.7
it('names a mark before a star and nothing for a plain node', () => {
  expect(nodeFlagsLabel({})).toBeUndefined()
  expect(nodeFlagsLabel(star)).toBe('Starred')
  expect(nodeFlagsLabel(mark)).toBe('Marked')
})
