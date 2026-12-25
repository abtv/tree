import { describe, expect, it } from 'vitest'
import { attachmentSummary, joinSiblingRange, nodeLinks, type Document, type TreeNode } from './document'

const image = { id: 'image', mimeType: 'image/png' as const }

function node(id: string, text: string, children: TreeNode[] = [], attached = false): TreeNode {
  return { id, text, ...(attached ? { attachment: image } : {}), children }
}

function joined(document: Document, firstId: string, count: number) {
  const result = joinSiblingRange(document, firstId, count)
  if (result.kind !== 'joined') throw new Error(`expected a join, got ${result.kind}`)
  return result
}

describe('joinSiblingRange', () => {
  it('preserves all whitespace in later texts', () => {
    const document = { roots: [node('a', 'alpha'), node('b', 'beta  gamma'), node('c', ' delta')] }

    const result = joined(document, 'a', 3)

    expect(result.document.roots[0]!.text).toBe('alphabeta  gamma delta')
    expect(result.cursor).toBe(5)
  })

  const document: Document = {
    roots: [node('a', 'alpha', [node('a1', 'one')]), node('b', 'beta', [node('b1', 'two')]), node('c', 'gamma')],
  }

  it('keeps the first ID and appends the children of every joined node in order', () => {
    const result = joined(document, 'a', 2)

    expect(result.document.roots.map((entry) => entry.id)).toEqual(['a', 'c'])
    expect(result.document.roots[0]).toEqual(node('a', 'alphabeta', [node('a1', 'one'), node('b1', 'two')]))
    // Descendants and untouched siblings are shared, not copied.
    expect(result.document.roots[0]!.children[0]).toBe(document.roots[0]!.children[0])
    expect(result.document.roots[0]!.children[1]).toBe(document.roots[1]!.children[0])
    expect(result.document.roots[1]).toBe(document.roots[2])
    expect(document.roots).toHaveLength(3)
  })

  it('joins a longer range left to right and reports the first join point', () => {
    const result = joined(document, 'a', 3)

    expect(result.document.roots).toHaveLength(1)
    expect(result.document.roots[0]!.text).toBe('alphabetagamma')
    expect(result.cursor).toBe('alpha'.length)
  })

  it('preserves whitespace at the join point', () => {
    const padded: Document = { roots: [node('a', 'alpha  \t'), node('b', '  beta')] }

    const raw = joined(padded, 'a', 2)

    expect(raw.document.roots[0]!.text).toBe('alpha  \t  beta')
    expect(raw.cursor).toBe('alpha  \t'.length)
  })

  it('preserves empty and whitespace-only texts', () => {
    const empties: Document = { roots: [node('a', ''), node('b', 'beta'), node('c', '   '), node('d', 'delta')] }

    expect(joined(empties, 'a', 2).document.roots[0]!.text).toBe('beta')
    expect(joined(empties, 'a', 2).cursor).toBe(0)
    expect(joined(empties, 'b', 2).document.roots[1]!.text).toBe('beta   ')
    expect(joined(empties, 'b', 3).document.roots[1]!.text).toBe('beta   delta')
  })

  it('moves hyperlinks with their text and makes one word of two that meet at a join point', () => {
    const url = 'https://example.com'
    const lastUrl = 'https://example.org'
    const linked: Document = {
      roots: [node('a', `see ${url} `), node('b', ` ${url} end`), node('c', ` ${lastUrl}`), node('d', '/path')],
    }
    const prefix = `see ${url}  ${url} end `

    const separate = joined(linked, 'a', 3)
    const met = joined(linked, 'a', 4)

    expect(separate.document.roots[0]!.text).toBe(prefix + lastUrl)
    expect(nodeLinks(separate.document.roots[0]!)).toEqual([
      { start: 4, end: 4 + url.length, url },
      { start: 6 + url.length, end: 6 + 2 * url.length, url },
      { start: prefix.length, end: prefix.length + lastUrl.length, url: lastUrl },
    ])
    expect(nodeLinks(met.document.roots[0]!).at(-1)).toEqual({
      start: prefix.length,
      end: prefix.length + lastUrl.length + 5,
      url: `${lastUrl}/path`,
    })
  })

  it('carries the single attachment to the retained node and keeps the summary', () => {
    const attached: Document = { roots: [node('a', 'alpha'), node('b', 'beta', [node('b1', 'x', [], true)], true)] }

    const result = joined(attached, 'a', 2)

    expect(result.document.roots[0]!.attachment).toEqual(image)
    expect([...attachmentSummary(result.document)]).toEqual([['image', 2]])

    const first: Document = { roots: [node('a', 'alpha', [], true), node('b', 'beta')] }

    expect(joined(first, 'a', 2).document.roots[0]!.attachment).toEqual(image)
  })

  it('rejects a range with two attached nodes, even with the same attachment', () => {
    const both: Document = { roots: [node('a', 'alpha', [], true), node('b', 'beta'), node('c', 'gamma', [], true)] }

    expect(joinSiblingRange(both, 'a', 3)).toEqual({ kind: 'attachments' })
    expect(joinSiblingRange(both, 'a', 2).kind).toBe('joined')

    // An attachment on a descendant is not a participating attachment.
    const nested: Document = { roots: [node('a', 'alpha', [node('a1', 'x', [], true)], true), node('b', 'beta')] }

    expect(joinSiblingRange(nested, 'a', 2).kind).toBe('joined')
  })

  it('is impossible with fewer than two nodes or a range past the last sibling', () => {
    expect(joinSiblingRange(document, 'c', 2)).toEqual({ kind: 'impossible' })
    expect(joinSiblingRange(document, 'a', 1)).toEqual({ kind: 'impossible' })
    expect(joinSiblingRange(document, 'b', 3)).toEqual({ kind: 'impossible' })
  })

  it('joins siblings inside a parent and leaves the rest of the tree shared', () => {
    const nested: Document = { roots: [node('p', 'parent', [node('x', 'x'), node('y', 'y')]), node('q', 'q')] }

    const result = joined(nested, 'x', 2)

    expect(result.document.roots[0]).toEqual(node('p', 'parent', [node('x', 'xy')]))
    expect(result.document.roots[1]).toBe(nested.roots[1])
  })
})
