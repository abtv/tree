import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import { editNodeContent, toggleMarkNode, toggleStrikethrough } from '../domain/document-operations'
import { markedNodeItems, marksPaneShown, sameMarkedNodeItems } from './marked-nodes'

const node = (id: string, text: string, children: TreeNode[] = [], marked = false): TreeNode => ({
  id,
  text,
  children,
  ...(marked ? { marked: true as const } : {}),
})

const document: Document = {
  roots: [
    node('a', 'Plans', [node('a1', '  Budget  ', [], true), node('a2', 'Notes', [node('a2x', '', [], true)])], true),
    node('b', 'Ideas'),
    node('c', 'Trip', [{ ...node('c1', 'Tickets', [], true), struckThrough: true }]),
  ],
  trash: [node('t', 'Deleted plan', [], true)],
}

// @requirement PRODUCT.md §2.5
// @requirement PRODUCT.md §27.4
describe('markedNodeItems', () => {
  it('lists the marked live nodes in document order with their trimmed titles and strike state', () => {
    expect(markedNodeItems(document)).toEqual([
      { id: 'a', title: 'Plans', struck: false },
      { id: 'a1', title: 'Budget', struck: false },
      { id: 'a2x', title: 'Untitled', struck: false },
      { id: 'c1', title: 'Tickets', struck: true },
    ])
  })

  it('returns the same list for the same document and an equal list after an edit outside marked titles', () => {
    const before = markedNodeItems(document)

    const beside = editNodeContent(document, 'b', 'Ideas and more', [])
    // `a2` lies below the marked `a`, whose item is rebuilt with the same title.
    const below = editNodeContent(document, 'a2', 'Notes and more', [])

    expect(markedNodeItems(document)).toBe(before)
    expect(sameMarkedNodeItems(markedNodeItems(beside), before)).toBe(true)
    expect(sameMarkedNodeItems(markedNodeItems(below), before)).toBe(true)
  })

  it('keeps the same list after an edit outside the only marked branch or in a document without marks', () => {
    const single: Document = { roots: [node('m', 'Marked', [node('m1', 'Child')], true), node('o', 'Other')] }
    const unmarkedOnly: Document = { roots: [node('p', 'Plain'), node('q', 'Plain too')] }

    const singleBefore = markedNodeItems(single)
    const emptyBefore = markedNodeItems(unmarkedOnly)

    expect(markedNodeItems(editNodeContent(single, 'o', 'Other text', []))).toBe(singleBefore)
    expect(markedNodeItems(editNodeContent(unmarkedOnly, 'q', 'Changed', []))).toBe(emptyBefore)
  })

  it('tells a different marked node apart from one with the same title and strike state', () => {
    const untitled: Document = { roots: [node('x', '', [], true), node('y', '')] }
    const moved = toggleMarkNode(toggleMarkNode(untitled, 'x'), 'y')

    expect(markedNodeItems(moved)).toEqual([{ id: 'y', title: 'Untitled', struck: false }])
    expect(sameMarkedNodeItems(markedNodeItems(moved), markedNodeItems(untitled))).toBe(false)
  })

  it('follows a renamed, struck, marked or unmarked node', () => {
    const renamed = editNodeContent(document, 'a1', 'Budget 2027', [])
    const unmarked = toggleMarkNode(document, 'a')
    const marked = toggleMarkNode(document, 'b')
    const struck = toggleStrikethrough(document, 'a1', 'a1')!

    expect(markedNodeItems(struck)[1]).toEqual({ id: 'a1', title: 'Budget', struck: true })
    expect(sameMarkedNodeItems(markedNodeItems(struck), markedNodeItems(document))).toBe(false)

    expect(markedNodeItems(renamed).map(({ title }) => title)).toEqual(['Plans', 'Budget 2027', 'Untitled', 'Tickets'])
    expect(sameMarkedNodeItems(markedNodeItems(renamed), markedNodeItems(document))).toBe(false)
    expect(markedNodeItems(unmarked).map(({ id }) => id)).toEqual(['a1', 'a2x', 'c1'])
    expect(markedNodeItems(marked).map(({ id }) => id)).toEqual(['a', 'a1', 'a2x', 'b', 'c1'])
  })

  it('matches a full preorder walk for any tree', () => {
    const tree: fc.Memo<TreeNode> = fc.memo((depth) =>
      fc
        .record({
          id: fc.uuid(),
          text: fc.string({ maxLength: 4 }),
          marked: fc.boolean(),
          children: depth > 1 ? fc.array(tree(depth - 1), { maxLength: 3 }) : fc.constant([]),
        })
        .map(({ id, text, marked, children }) => node(id, text, [...children], marked)),
    )
    const walk = (nodes: readonly TreeNode[]): string[] =>
      nodes.flatMap((item) => [...(item.marked ? [item.id] : []), ...walk(item.children)])

    fc.assert(
      fc.property(fc.array(tree(4), { minLength: 1, maxLength: 4 }), (roots) => {
        expect(markedNodeItems({ roots }).map(({ id }) => id)).toEqual(walk(roots))
      }),
    )
  })
})

// @requirement PRODUCT.md §27.4
describe('marksPaneShown', () => {
  it.each([
    [false, false, 2, true],
    [false, false, 0, false],
    [false, true, 0, true],
    [true, false, 2, false],
    [true, true, 0, false],
  ])('hidden %s, showing empty %s, %s marks: shown %s', (hidden, showsEmpty, markedCount, shown) => {
    expect(marksPaneShown({ hidden, showsEmpty, markedCount })).toBe(shown)
  })
})
