import type { EditorStore } from '../application/editor-store'
import { findVisibleRowIndex, type VisibleRow } from '../application/visible-rows'
import { requireNode, type TreeNode } from '../domain/document'
import { characterBoundaries, characterStart } from '../domain/text-characters'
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
  count: number
  adjacent: (node: T) => T | undefined
}

/** The heading precedes row zero. Focus changes only after the entire horizontal command. */
export function navigateHorizontalRows({
  store,
  ...motion
}: Omit<HorizontalNavigationOptions<TreeNode>, 'adjacent'> & {
  store: Pick<EditorStore, 'getSnapshot' | 'getVisibleRows'>
}) {
  const state = store.getSnapshot()
  let rows: readonly VisibleRow[] | undefined
  let index = -1
  return horizontalNavigation({
    ...motion,
    adjacent: () => {
      if (state.status !== 'ready') return undefined
      const heading = state.location.currentParentId
      if (rows === undefined) {
        rows = store.getVisibleRows()
        if (motion.node.id !== heading) {
          index = findVisibleRowIndex(rows, motion.node.id)
          if (index < 0) return undefined
        }
      }

      index += motion.direction === 'left' ? -1 : 1
      if (index === -1 && heading !== null) return requireNode(state.document, heading).node
      return rows[index]?.node
    },
  })
}

/** Consume visible-character steps in batches; ask for another row only at a node boundary. */
export function horizontalNavigation<T extends CharacterRow>({
  node,
  caret,
  direction,
  count,
  adjacent,
}: HorizontalNavigationOptions<T>): {
  node: T
  caret: VimCaretState
} {
  if (node.text.length === 0 && node.attachment !== undefined) caret = { cursor: 0, imageActive: true }
  let remaining = count
  while (remaining > 0) {
    if (direction === 'left' && caret.imageActive && node.text.length > 0) {
      caret = horizontalCaretTransition(caret, direction, 1, node.text, true)
      remaining -= 1
      continue
    }
    const boundaries = characterBoundaries(node.text)
    const last = boundaries.length - (node.attachment === undefined ? 2 : 1)
    // Caret stops: every character, the image, and an empty line, but not the line break that ends a
    // nonempty line, which `h` and `l` cross like Vim's `whichwrap+=h,l`.
    const stops = boundaries.filter(
      (boundary, index) => index <= Math.max(0, last) && normalLineCursor(node.text, boundary) === boundary,
    )
    const index = Math.max(
      0,
      stops.findLastIndex((stop) => stop <= caret.cursor),
    )
    const distance = direction === 'left' ? index : stops.length - 1 - index
    if (distance > 0) {
      const steps = Math.min(remaining, distance)
      const target = stops[direction === 'left' ? index - steps : index + steps]!
      const graphemes = Math.abs(boundaries.indexOf(target) - Math.max(0, boundaries.indexOf(caret.cursor)))
      caret = horizontalCaretTransition(caret, direction, graphemes, node.text, node.attachment !== undefined)
      remaining -= steps
      if (remaining === 0) break
    }
    const next = adjacent(node)
    if (next === undefined) break
    node = next
    caret = {
      cursor:
        direction === 'left'
          ? node.attachment === undefined
            ? normalLineCursor(node.text, characterStart(node.text, node.text.length))
            : node.text.length
          : 0,
      imageActive: node.attachment !== undefined && (direction === 'left' || node.text.length === 0),
    }
    remaining -= 1
  }
  return { node, caret }
}
