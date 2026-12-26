import { visitStarredNodes, type Document, type TreeNode } from '../domain/document'
import {
  nodePresentation,
  parentPresentation,
  resultText,
  type NodeResult,
  type ParentPresentation,
} from './node-result'

const results = new WeakMap<Document, readonly NodeResult[]>()

/** Empty Search lists live stars in document order (`docs/PRODUCT.md` §20.14.5). */
export function starredNodes(document: Document): readonly NodeResult[] {
  const cached = results.get(document)
  if (cached !== undefined) return cached

  const starred: NodeResult[] = []
  let parent: TreeNode | undefined
  let path: ParentPresentation = { path: null }
  visitStarredNodes(document, (node, ancestors) => {
    const current = ancestors.at(-1)
    if (current !== parent) {
      parent = current
      path = parentPresentation(ancestors)
    }
    starred.push({ id: node.id, text: resultText(node), ...path, ...nodePresentation(node) })
  })
  results.set(document, starred)
  return starred
}
