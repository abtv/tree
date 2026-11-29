interface NodeFlags {
  readonly starred?: true
  readonly marked?: true
}

/** Names a node's mark and star for tooltips and assistive technology (`docs/PRODUCT.md` §§2.6, 2.7). */
export function nodeFlagsLabel(node: NodeFlags): string | undefined {
  if (node.marked) return 'Marked'
  return node.starred ? 'Starred' : undefined
}

/**
 * The heading names the categories in the empty-query Search list (§20.14).
 */
export function initialSearchHeading(items: readonly (NodeFlags & { readonly keyword?: true })[]): string {
  const marked = items.some((item) => item.marked)
  const starred = items.some((item) => item.starred)
  if (items.some((item) => item.keyword)) {
    if (marked && starred) return 'Marked, starred and keywords'
    if (marked || starred) return marked ? 'Marked and keywords' : 'Starred and keywords'
    return 'Keywords'
  }
  if (marked !== starred) return marked ? 'Marked' : 'Starred'
  return 'Marked and starred'
}
