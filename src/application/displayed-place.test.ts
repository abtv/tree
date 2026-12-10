import { describe, expect, it } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import { showsTreeRoot } from './displayed-place'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })
// a > b; other.
const document: Document = { roots: [node('a', [node('b')]), node('other')] }

describe('the displayed place', () => {
  it('treats a missing current parent as the root list', () => {
    expect(showsTreeRoot({ document, location: { currentParentId: null, selectedNodeId: 'other' } })).toBe(true)
    expect(showsTreeRoot({ document, location: { currentParentId: 'a', selectedNodeId: 'b' } })).toBe(false)
    expect(showsTreeRoot({ document, location: { currentParentId: 'deleted', selectedNodeId: 'b' } })).toBe(true)
  })
})
