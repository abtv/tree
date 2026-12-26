import type { EditorStore } from '../application/editor-store'
import { findVisibleRowIndex } from '../application/visible-rows'
import { requireNode, type TreeNode } from '../domain/document'
import { characterBoundaries, characterIndexAtOffset, characterStart } from '../domain/text-characters'
import { horizontalCaretTransition, type VimCaretState } from './vim-caret-transition'
import { normalLineCursor } from './vim-editing'

interface CharacterRow {
  text: string
  attachment?: TreeNode['attachment']
}

interface HorizontalNavigationOptions<T extends CharacterRow> {
  node: T
  caret: VimCaretState
  direction: 'left' | 'right'
  adjacent: () => T | undefined
}

/** The heading precedes row zero. */
export function navigateHorizontalRows({
  store,
  ...motion
}: Omit<HorizontalNavigationOptions<TreeNode>, 'adjacent'> & {
  store: Pick<EditorStore, 'getSnapshot' | 'getVisibleRows'>
}) {
  return horizontalNavigation({
    ...motion,
    adjacent: () => {
      const state = store.getSnapshot()
      if (state.status !== 'ready') return undefined
      const heading = state.location.currentParentId
      const rows = store.getVisibleRows()
      const index = findVisibleRowIndex(rows, motion.node.id)
      if (index < 0 && motion.node.id !== heading) return undefined

      const next = index + (motion.direction === 'left' ? -1 : 1)
      if (next === -1 && heading !== null) return requireNode(state.document, heading).node
      return rows[next]?.node
    },
  })
}

/** Move one visible character; ask for another row only at a node boundary. */
export function horizontalNavigation<T extends CharacterRow>({
  node,
  caret,
  direction,
  adjacent,
}: HorizontalNavigationOptions<T>): {
  node: T
  caret: VimCaretState
} {
  if (node.text.length === 0 && node.attachment !== undefined) caret = { cursor: 0, imageActive: true }
  if (direction === 'left' && caret.imageActive && node.text.length > 0)
    return { node, caret: horizontalCaretTransition(caret, direction, 1, node.text, true) }

  const boundaries = characterBoundaries(node.text)
  const last = Math.max(0, boundaries.length - (node.attachment === undefined ? 2 : 1))
  const current = characterIndexAtOffset(boundaries, caret.cursor)
  const step = direction === 'left' ? -1 : 1
  // Only a newline ending a nonempty line is skipped. Consecutive newlines have a stop between them.
  const isStop = (index: number) => normalLineCursor(node.text, boundaries[index]!) === boundaries[index]
  let start = Math.min(current, last)
  if (!isStop(start)) start -= 1
  let target = start + step
  if (target >= 0 && target <= last && !isStop(target)) target += step

  if (target >= 0 && target <= last) {
    // Preserve the fallback for a native selection that starts inside a grapheme.
    const source = boundaries[current] === caret.cursor ? current : 0
    const graphemes = Math.abs(target - source)
    return {
      node,
      caret: horizontalCaretTransition(caret, direction, graphemes, node.text, node.attachment !== undefined),
    }
  }

  const next = adjacent()
  if (next === undefined) return { node, caret }
  return {
    node: next,
    caret: {
      cursor:
        direction === 'left'
          ? next.attachment === undefined
            ? normalLineCursor(next.text, characterStart(next.text, next.text.length))
            : next.text.length
          : 0,
      imageActive: next.attachment !== undefined && (direction === 'left' || next.text.length === 0),
    },
  }
}
