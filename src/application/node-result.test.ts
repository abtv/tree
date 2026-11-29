import { expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { KeywordMatcher, type KeywordRange } from '../domain/keywords'
import { pathKeywords } from './node-result'

function countingReads(ranges: readonly KeywordRange[], onRead: () => void): readonly KeywordRange[] {
  return new Proxy(ranges, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) onRead()
      return Reflect.get(target, key, receiver) as unknown
    },
  })
}

// @requirement PRODUCT.md §20.16.2
// @requirement PRODUCT.md §22.1
it('reads only the occurrences a long ancestor shows in its path label', () => {
  const ancestor: TreeNode = { id: 'long', text: 'Launch '.repeat(100_000), children: [] }
  const matcher = new KeywordMatcher(['Launch'])
  let reads = 0
  const occurrences = countingReads(matcher.nodeKeywords(ancestor), () => reads++)
  vi.spyOn(matcher, 'nodeKeywords').mockReturnValue(occurrences)

  const ranges = pathKeywords([ancestor], matcher)

  // The 160-character label shows 23 whole occurrences; the next one ends the walk.
  expect(ranges).toHaveLength(23)
  expect(ranges.at(-1)).toEqual({ start: 154, end: 160, key: 'launch' })
  expect(reads).toBeLessThanOrEqual(24)
})
