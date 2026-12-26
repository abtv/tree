import type { KeyboardEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import { requireNode, type TreeNode } from '../domain/document'
import type { DeletedNodeCommands } from './deleted-node-commands'
import { lineOffset, type OutlinePosition } from './outline-input'
import type { VimCaretState } from './vim-caret-transition'
import { visualLineCursor, visualTextGeometry } from './editor-dom'
import { beginVimCharacter, clearPending, takeNodeVisualKey, takeVimCharacter } from './vim-command-state'
import { FOLD_COMMANDS } from './vim-keyboard-handler'
import { isNeutralKeydown, NATIVE_KEYS } from './vim-key-aliases'
import type { VimViewportMotion } from './vim-keyboard-types'
import type { VimTextCommandState } from './vim-session-finish'
import { isTextMotion, isTextObjectKey } from './vim-text-commands'
import { navigateVertically, withRowGeometry } from './vim-vertical-navigation'
import { viewportSelection } from './vim-viewport-motion'
import type { ShortcutProfile } from './shortcut-profile'

const VIEWPORT_KEYS: Readonly<Record<string, VimViewportMotion>> = {
  H: 'top',
  M: 'middle',
  L: 'bottom',
  PageDown: 'half-down',
  PageUp: 'half-up',
}

interface KeyboardContext {
  event: KeyboardEvent<HTMLElement>
  store: EditorStore
  node: TreeNode
  position: OutlinePosition
  vim: VimTextCommandState
  standard: boolean
  shortcuts: ShortcutProfile
  viewport: HTMLElement
  rowElement(id: string): HTMLElement | null
  place(position: OutlinePosition, preserveViewport?: boolean): void
  onBlockedEdit(): void
  branches: DeletedNodeCommands | undefined
  /** Going back from the outline's top list, which leaves the outline (`docs/PRODUCT.md` §27.6). */
  onLeaveTop?: (() => void) | undefined
}

/**
 * The keys of Archive (`docs/PRODUCT.md` §27.6). A row has a selected display line or image and no caret, so the
 * keys move by lines and rows and act on whole branches. Text is read-only and is never selected or copied: the
 * motions and commands that act inside a line take their keys and do nothing. The notes store handles branch cuts.
 */
export function navigateReadOnlyOutline({
  event,
  store,
  node,
  position,
  vim,
  standard,
  shortcuts,
  viewport,
  rowElement,
  place,
  onBlockedEdit,
  branches,
  onLeaveTop,
}: KeyboardContext): void {
  const { key } = event
  if (isNeutralKeydown(key) || event.nativeEvent.isComposing || (key === 'Tab' && !event.ctrlKey)) return
  const state = store.getSnapshot()
  if (state.status !== 'ready') return
  const commands = vim.commandState
  const pending = commands.pending
  const heading = state.location.currentParentId
  const normal = vim.mode === 'normal'
  const vertical = ['j', 'k', 'J', 'K', 'ArrowDown', 'ArrowUp'].includes(key)
  const viewportMotion = VIEWPORT_KEYS[key]
  const select = (id: string, offset: number): void => place({ key: id, offset })
  const sibling = (key: string, steps = 1): string => {
    const { siblings, index } = requireNode(state.document, node.id)
    const last = siblings.length - 1
    if (key === 'g') return siblings[0]!.id
    if (key === 'G') return siblings[last]!.id
    const delta = key.toLowerCase() === 'j' ? steps : -steps
    return siblings[Math.max(0, Math.min(last, index + delta))]!.id
  }
  const selectNodes = (anchorId: string, focusId: string): void => {
    if (!branches || focusId === heading) return
    vim.setMode('visual-node')
    const next = focusId === node.id ? position : { key: focusId, offset: 0 }
    place({ ...next, nodeAnchorId: anchorId })
  }
  const boundary = (edge: 'first' | 'last'): void => {
    const rows = store.getVisibleRows()
    const target =
      heading !== null && (edge === 'first' || rows.length === 0)
        ? requireNode(state.document, heading).node
        : rows[edge === 'first' ? 0 : rows.length - 1]?.node
    if (target !== undefined) select(target.id, 0)
  }
  const visit = (): void => {
    if (node.children.length > 0 && node.id !== heading) store.enter()
  }
  const back = (): void => {
    if (heading === null && onLeaveTop !== undefined) onLeaveTop()
    else store.leave()
  }
  const viewportMove = (motion: VimViewportMotion): void => {
    const bounds = viewport.getBoundingClientRect()
    const viewRows = Array.from(viewport.querySelectorAll<HTMLElement>('.node-row'), (row) => {
      const { top, bottom } = row.getBoundingClientRect()
      return { nodeId: row.dataset.nodeId, top, bottom }
    }).sort((a, b) => a.top - b.top)
    const { targetId, preserveViewport } = viewportSelection(viewRows, bounds, node.id, motion, viewport)
    if (targetId !== undefined) place({ key: targetId, offset: 0 }, preserveViewport)
  }

  // These combinations have no command, but they cancel an unfinished one (docs/PRODUCT.md §20.2.27).
  const nativeKey = !standard && NATIVE_KEYS.has(key)
  const unmappedCtrl = !standard && event.ctrlKey && !event.metaKey && !shortcuts.isPrimary(event) && key !== 'Control'
  if (event.altKey || (event.metaKey && !shortcuts.isPrimary(event))) {
    if (nativeKey) {
      event.preventDefault()
      clearPending(commands)
    }
    return
  }
  if (shortcuts.isPrimary(event) || event.ctrlKey) {
    const lower = key.toLowerCase()
    if (normal && !standard && event.ctrlKey && !event.metaKey && ['a', 'x'].includes(lower)) {
      event.preventDefault()
      clearPending(commands)
      if (pending === undefined) onBlockedEdit()
      return
    }
    if (normal && event.ctrlKey && !event.metaKey && ['d', 'u', 'o'].includes(lower)) {
      event.preventDefault()
      clearPending(commands)
      if (pending !== undefined || event.shiftKey) return
      if (lower === 'o') back()
      else viewportMove(lower === 'd' ? 'half-down' : 'half-up')
    } else if (shortcuts.isPrimary(event) && !event.shiftKey && ['.', ',', 'e'].includes(lower)) {
      event.preventDefault()
      clearPending(commands)
      if (lower !== 'e') vim.setMode('normal')
      if (lower === '.') visit()
      else if (lower === ',') back()
      else store.applyFold('toggle', node.id)
    } else if (shortcuts.isPrimary(event) && !event.shiftKey && (lower === 'a' || lower === 'c')) {
      // Select All and Copy have no text to act on here, and the browser must not select the page.
      event.preventDefault()
      if (lower === 'a') clearPending(commands)
    } else if (nativeKey || unmappedCtrl || ['v', 'x', 'z', 'backspace', 'enter', 'p'].includes(lower)) {
      // Do not give editing shortcuts or the primary-modifier Print shortcut to the browser.
      event.preventDefault()
      clearPending(commands)
      const edit = ['v', 'x', 'backspace'].includes(lower) || (lower === 'enter' && !event.shiftKey)
      if (shortcuts.isPrimary(event) && edit) onBlockedEdit()
    }
    return
  }

  event.preventDefault()
  // Holding a destructive key must not start or complete another cut.
  if (event.repeat && (pending?.operator === 'd' || ['d', 'D', 'x', 'X', '.'].includes(key))) return
  if (position.nodeAnchorId !== undefined && branches) {
    const input = takeNodeVisualKey(commands, key)
    if (!input) return
    const anchor = position.nodeAnchorId
    // Ending the selection moves nothing, so the list stays where it is, as it does on Escape.
    const exit = (): void => {
      vim.setMode('normal')
      place(position, true)
    }
    if (key === 'V') exit()
    else if (key === 'g' || (!input.prefixed && ['j', 'k', 'J', 'K', 'G'].includes(key))) {
      // A motion clamped at the first or last sibling still reveals the row after manual scrolling.
      selectNodes(anchor, sibling(key, key === 'J' || key === 'K' ? 10 : 1))
    } else if (!input.prefixed && key === 'o') selectNodes(node.id, anchor)
    else if (!input.prefixed && ['y', 'Y', 'd', 'D', 'x', 'X'].includes(key)) {
      const command = key.toLowerCase() === 'y' ? 'y' : 'd'
      if (branches.range(command, anchor, node.id)) {
        if (command === 'y') exit()
        else vim.setMode('normal')
      }
    } else if (!input.prefixed && key.length === 1 && 'csCSRpPuU~><'.includes(key)) onBlockedEdit()
    return
  }
  if (pending?.operator !== undefined) {
    // Consume the entire motion even where it does nothing or is a forbidden text edit. The dot in df. is data.
    const { operator, prefix } = pending
    if (pending.awaiting) {
      clearPending(commands)
      if (operator !== 'y' && key.length === 1) onBlockedEdit()
      return
    }
    if (prefix) {
      clearPending(commands)
      if (operator !== 'y' && prefix !== 'g' && isTextObjectKey(key)) onBlockedEdit()
      return
    }
    if (beginVimCharacter(commands, key, 'operator')) return
    if (key === 'i' || key === 'a' || key === 'g') {
      commands.pending = { operator, prefix: key }
      return
    }
    clearPending(commands)
    if (!branches) return
    if ((operator === 'd' || operator === 'y') && (key === 'j' || key === 'k')) {
      if (node.id !== heading) branches.range(operator, node.id, sibling(key))
    } else if (operator === 'd' && key === 'd') branches.cut(!!position.image)
    else if (operator === 'y') {
      // A yank of text inside the line takes nothing: only whole nodes are copied.
      if (key === 'y') branches.yank(node, !!position.image)
    } else if (
      isTextMotion(key) ||
      key === ';' ||
      key === ',' ||
      (operator === 'c' && (key === 'j' || key === 'k')) ||
      operator === key
    ) {
      onBlockedEdit()
    }
    return
  }
  if (pending?.awaiting !== undefined) {
    // A find motion takes its character and goes nowhere. A replacement would edit the text.
    if (takeVimCharacter(commands, key)?.kind === 'replace') onBlockedEdit()
    return
  }
  if (pending?.prefix === 'z') {
    clearPending(commands)
    const fold = FOLD_COMMANDS[key]
    if (fold !== undefined) store.applyFold(fold, node.id)
    return
  }
  if (pending?.prefix === 'g') {
    clearPending(commands)
    if (key === 'g') boundary('first')
    else if (key === 'd') visit()
    return
  }
  clearPending(commands)
  if (key === 'V') selectNodes(node.id, node.id)
  else if (key === '.') {
    if (branches?.repeat(!!position.image) === 'read-only') onBlockedEdit()
  } else if (key === 'g' || key === 'z') {
    commands.pending = { prefix: key }
  } else if (key === 'd' || key === 'c' || key === 'y') {
    commands.pending = { operator: key }
  } else if (viewportMotion !== undefined) viewportMove(viewportMotion)
  else if (key === 'G') boundary('last')
  else if (key === 'Enter') visit()
  else if (vertical) {
    const direction = key.toLowerCase() === 'k' || key === 'ArrowUp' ? 'up' : 'down'
    const measure = (target: TreeNode) => {
      const row = rowElement(target.id)
      return row === null ? undefined : visualTextGeometry(row)
    }
    const caret: VimCaretState = {
      cursor: position.offset,
      imageActive: position.image !== undefined,
      imageTextReturnCursor: position.image?.returnOffset,
    }
    const placeStep = (id: string, next: VimCaretState): void => {
      if (!next.imageActive) select(id, next.cursor)
      else if (!standard) place({ key: id, offset: next.cursor, image: { returnOffset: next.imageTextReturnCursor } })
      // Standard editing has no stop on an image: a row entered from below shows its last line.
      else select(id, next.imageTextReturnCursor ?? (direction === 'down' ? 0 : next.cursor))
    }
    withRowGeometry(measure, (geometry) => {
      // No caret keeps a column, so every step lands on the first character of its display line.
      const line = (row: TreeNode, offset: number, entering = false): number | undefined => {
        const measured = geometry(row)
        // A row outside the mounted window has no layout. It is entered at its first line from above and at the
        // line of its last character from below, never at the offset carried over from the row that was left.
        if (!measured) return entering ? lineOffset(row.text, direction === 'down' ? 0 : row.text.length) : undefined
        const target = visualLineCursor(row.text, measured.position, offset, direction, 0, entering)
        return target === undefined ? undefined : lineOffset(row.text, target)
      }
      navigateVertically({
        store,
        // Without the image, the last line of a row is followed by the next row.
        node: standard ? { id: node.id, text: node.text, children: node.children } : node,
        caret,
        direction,
        count: key === 'J' || key === 'K' ? 10 : 1,
        textLineCursor: line,
        applyCaretState: placeStep,
      })
    })
  } else if (!beginVimCharacter(commands, key, 'normal')) {
    if (key === 'Delete' || (key.length === 1 && 'iaIAoOxXsDCS~pP'.includes(key))) onBlockedEdit()
  }
}
