import { expect, it } from 'vitest'
import { nodeFlagsLabel } from './node-flags'

// @requirement PRODUCT.md §2.6
it('names a star and nothing for a plain node', () => {
  expect(nodeFlagsLabel({})).toBeUndefined()
  expect(nodeFlagsLabel({ starred: true })).toBe('Starred')
})
