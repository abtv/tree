interface NodeFlags {
  readonly starred?: true
}

/** Names a node's star for tooltips and assistive technology (`docs/PRODUCT.md` §2.6). */
export function nodeFlagsLabel(node: NodeFlags): string | undefined {
  return node.starred ? 'Starred' : undefined
}
