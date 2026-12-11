import { useState } from 'react'
import type { TreeNode } from '../domain/document'
import { createOutlineStore } from '../application/read-only-outline'
import { ReadOnlyOutline, type ReadOnlyOutlineProps } from './ReadOnlyOutline'

type Shortcut = readonly [keys: string, action: string]

function helpNode(text: string, children: readonly TreeNode[] = []): TreeNode {
  return { id: `vim-help:${text}`, text, children }
}

function shortcutNodes(shortcuts: readonly Shortcut[]): TreeNode[] {
  return shortcuts.map(([keys, action]) => helpNode(`${keys} — ${action}`))
}

function buildHelpOutline(showFloatOnTop: boolean): TreeNode {
  return helpNode('Vim shortcuts', [
    helpNode('In Normal mode, Space starts a Leader command. Press each key in order.'),
    helpNode('Mark, star, keyword and import are available in your notes, not in this reference.'),
    helpNode('Leader shortcuts', [
      helpNode(
        'Space h — Help',
        shortcutNodes([
          ['Space h a', 'About Tree'],
          ['Space h h', 'Open or close Vim shortcuts'],
        ]),
      ),
      ...shortcutNodes([
        ['Space s', 'Open Global Search'],
        ['Space r', 'Go to the Tree root'],
        ['Space q', 'Quit Tree'],
        ['Space e', 'Collapse or expand'],
      ]),
      helpNode(
        'Space f — File',
        shortcutNodes([
          ['Space f e', 'Export notes'],
          ['Space f i', 'Import notes'],
        ]),
      ),
      helpNode(
        'Space t — Toggle',
        shortcutNodes([
          ['Space t m', 'Toggle mark'],
          ['Space t k', 'Toggle keyword'],
          ['Space t s', 'Toggle star'],
          ['Space t t', 'Cycle appearance'],
          ...(showFloatOnTop ? ([['Space t f', 'Float on Top']] as const) : []),
        ]),
      ),
    ]),
  ])
}

export function VimHelpView({
  showFloatOnTop,
  ...props
}: Omit<ReadOnlyOutlineProps, 'store' | 'title'> & {
  showFloatOnTop: boolean
}): React.JSX.Element {
  const [store] = useState(() => {
    const root = buildHelpOutline(showFloatOnTop)
    const expandedIds: string[] = []
    const expand = (node: TreeNode): void => {
      if (node.children.length === 0) return
      expandedIds.push(node.id)
      node.children.forEach(expand)
    }
    expand(root)
    return createOutlineStore([root], { currentParentId: root.id, selectedNodeId: root.id }, expandedIds)
  })
  return <ReadOnlyOutline {...props} title="Vim shortcuts" store={store} />
}
