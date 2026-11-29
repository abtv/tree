import { afterEach, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { KeywordMatcher } from '../domain/keywords'
import { pathKeywords } from './node-result'

afterEach(() => {
  vi.restoreAllMocks()
})

// @requirement PRODUCT.md §20.16.2
// @requirement PRODUCT.md §22.1
it('recognizes only the start of a long ancestor that its path label shows', () => {
  const ancestor: TreeNode = { id: 'long', text: 'Launch '.repeat(100_000), children: [] }
  const matcher = new KeywordMatcher(['Launch'])
  // Every regular-expression search, including those of a whole-text scan, goes through `exec`.
  const exec = vi.spyOn(RegExp.prototype, 'exec')

  const ranges = pathKeywords([ancestor], matcher)

  // The 160-character label shows 23 whole occurrences.
  expect(ranges).toHaveLength(23)
  expect(ranges.at(-1)).toEqual({ start: 154, end: 160, key: 'launch' })
  // A few searches per labelled character; a whole-text scan makes one per occurrence, here 100,000.
  expect(exec.mock.calls.length).toBeLessThanOrEqual(1_000)
})
