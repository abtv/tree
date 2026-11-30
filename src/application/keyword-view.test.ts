import { expect, it } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import { nodesWithKeyword } from '../domain/keywords'
import { expansionFromIds } from './expansion-state'
import { departedKeywordMembers, keywordViewRows, openKeywordView, releaseKeywordMembers } from './keyword-view'

function node(id: string, text: string, children: readonly TreeNode[] = []): TreeNode {
  return { id, text, children }
}

function openView(document: Document) {
  const origin = { location: { currentParentId: null, selectedNodeId: document.roots[0]!.id }, cursor: 0 }
  return openKeywordView(document, 'alex', 'Alex', origin, nodesWithKeyword(document, 'alex'))
}

// @requirement PRODUCT.md §20.16.4
it('indents expanded children and shows a matching descendant only once', () => {
  const branch = node('branch', 'Plain branch', [node('leaf', 'Alex leaf')])
  const root = node('root', 'Alex root', [branch, node('sibling', 'Alex sibling')])
  const document: Document = { roots: [root], keywords: ['Alex'] }
  const view = { ...openView(document), expansion: expansionFromIds(['root', 'branch']) }

  const rows = keywordViewRows(document, view)

  expect(rows.map(({ node, depth, pathLabel }) => [node.id, depth, pathLabel])).toEqual([
    ['root', 0, undefined],
    ['branch', 1, undefined],
    ['leaf', 2, undefined],
    ['sibling', 1, undefined],
  ])
})

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §22.1
it('tracks only listed nodes that leave the document when history records a departure', () => {
  const kept = node('kept', 'Alex stays')
  const removed = node('removed', 'Alex leaves')
  const unlisted = node('unlisted', 'Also leaves')
  const recorded: Document = { roots: [kept, removed, unlisted], keywords: ['Alex'] }
  const replacement = { ...recorded, roots: [kept] }
  const view = openView(recorded)

  expect(departedKeywordMembers(view, recorded, replacement)).toEqual(['removed'])
  expect(departedKeywordMembers(view, recorded, recorded)).toEqual([])
})

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §22.1
it('keeps a previously listed row that history restored without a keyword occurrence', () => {
  const before: Document = {
    roots: [node('restored', 'Alex returns'), node('gone', 'Alex leaves')],
    keywords: ['Alex'],
  }
  const view = openView(before)
  const current = { ...before, roots: [node('restored', 'No longer a match')] }

  const retained = releaseKeywordMembers(view, current, ['restored', 'gone'])

  expect(releaseKeywordMembers(view, current, ['restored'])).toBe(view)
  expect([...retained.members]).toEqual(['restored'])
  expect(keywordViewRows(current, retained).map(({ node }) => node.id)).toEqual(['restored'])
})
