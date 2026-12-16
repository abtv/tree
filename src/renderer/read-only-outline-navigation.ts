import type { KeyboardEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import { requireNode, type TreeNode } from '../domain/document'
import { handleRowTextKey } from './row-text-keys'
import type { DeletedNodeCommands } from './deleted-node-commands'
import type { OutlineCaret } from './outline-input'
import type { VimCaretState } from './vim-caret-transition'
import { visualLineCursor, visualTextGeometry } from './editor-dom'
import {
  appendVimCount,
  beginVimCharacter,
  clearPending,
  isVimCountDigit,
  takeNodeVisualKey,
  takeVimCharacter,
} from './vim-command-state'
import { rememberNodeRange, resolveVisualMemory } from './vim-visual-memory'
import { firstNonWhitespace, normalLineCursor } from './vim-editing'
import { navigateHorizontalRows } from './vim-horizontal-navigation'
import { FOLD_COMMANDS } from './vim-keyboard-handler'
import { isNeutralKeydown } from './vim-key-aliases'
import type { VimViewportMotion } from './vim-keyboard-types'
import type { VimTextCommandState } from './vim-session-finish'
import { isTextMotion, isTextObjectKey, parseCount, repeatedFindMotion, textMotion } from './vim-text-commands'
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
  caret: OutlineCaret
  vim: VimTextCommandState
  standard: boolean
  shortcuts: ShortcutProfile
  viewport: HTMLElement
  rowElement(id: string): HTMLElement | null
  place(caret: OutlineCaret, preserveViewport?: boolean): void
  copy(text: string): void
  onBlockedEdit(): void
  branches: DeletedNodeCommands | undefined
  /** Going back from the outline's top list, which leaves the outline (`docs/PRODUCT.md` §27.6). */
  onLeaveTop?: (() => void) | undefined
}

// Archive keeps text read-only. The notes store handles whole-branch cuts.
export function navigateReadOnlyOutline({
  event,
  store,
  node,
  caret,
  vim,
  standard,
  shortcuts,
  viewport,
  rowElement,
  place,
  copy,
  onBlockedEdit,
  branches,
  onLeaveTop,
}: KeyboardContext): void {
  const { key } = event
  if (isNeutralKeydown(key) || event.nativeEvent.isComposing || key === 'Tab') return
  const state = store.getSnapshot()
  if (state.status !== 'ready') return
  const commands = vim.commandState
  const pending = commands.pending
  const count = parseCount(pending?.count ?? '')
  const heading = state.location.currentParentId
  const normal = vim.mode === 'normal'
  const vertical = ['j', 'k', 'J', 'K', 'ArrowDown', 'ArrowUp'].includes(key)
  const viewportMotion = VIEWPORT_KEYS[key]
  const position = (id: string, cursor: number): void => place({ key: id, anchor: cursor, focus: cursor })
  const sibling = (key: string, steps: number): string => {
    const { siblings, index } = requireNode(state.document, node.id)
    const last = siblings.length - 1
    if (key === 'g') return siblings[0]!.id
    if (key === 'G') return siblings[last]!.id
    const delta = key.toLowerCase() === 'j' ? steps : -steps
    return siblings[Math.max(0, Math.min(last, index + delta))]!.id
  }
  const selectNodes = (anchorId: string, focusId: string): void => {
    if (!branches || focusId === heading) return
    rememberNodeRange(branches.commandState, state.document, anchorId, focusId)
    vim.setMode('visual-node')
    const next = focusId === node.id ? caret : { key: focusId, anchor: 0, focus: 0 }
    place({ ...next, nodeAnchorId: anchorId })
  }
  const yankText = (motion: string, steps: number): void => {
    if (!branches || caret.image) return
    const range = textMotion(node.text, caret.focus, motion, steps, false, true)
    if (!range || range.end <= range.start) return
    const value = node.text.slice(range.start, range.end)
    if (branches.register) branches.register.current = { kind: 'text', value }
    branches.copyText(value)
    if (range.start !== caret.focus) position(node.id, range.start)
  }
  const motionCaret = (): VimCaretState => ({
    cursor: caret.focus,
    imageActive: caret.image !== undefined,
    imageTextReturnCursor: caret.image?.returnCursor,
  })
  const placeMotion = (key: string, next: VimCaretState): void => {
    if (next.imageActive)
      place({ key, anchor: next.cursor, focus: next.cursor, image: { returnCursor: next.imageTextReturnCursor } })
    else position(key, next.cursor)
  }
  const boundary = (edge: 'first' | 'last'): void => {
    const rows = store.getVisibleRows()
    const index = pending?.count ? Math.min(rows.length, count) - 1 : edge === 'first' ? 0 : rows.length - 1
    const target =
      !pending?.count && heading !== null && (edge === 'first' || rows.length === 0)
        ? requireNode(state.document, heading).node
        : rows[index]?.node
    if (target !== undefined) position(target.id, firstNonWhitespace(target.text))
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
    const { targetId, preserveViewport } = viewportSelection(viewRows, bounds, node.id, motion, count, viewport)
    if (targetId === undefined) return
    const cursor = firstNonWhitespace(requireNode(state.document, targetId).node.text)
    place({ key: targetId, anchor: cursor, focus: cursor }, preserveViewport)
  }

  if (event.altKey || (event.metaKey && !shortcuts.isPrimary(event))) return
  if (shortcuts.isPrimary(event) || event.ctrlKey) {
    const lower = key.toLowerCase()
    if (normal && !standard && event.ctrlKey && !event.metaKey && ['a', 'x'].includes(lower)) {
      event.preventDefault()
      clearPending(commands)
      if (!pending?.operator && !pending?.prefix && !pending?.awaiting) onBlockedEdit()
      return
    }
    if (shortcuts.isPrimary(event) && lower === 'c' && document.getSelection()?.isCollapsed === false) return
    if (shortcuts.isPrimary(event) && lower === 'a' && !event.shiftKey) {
      clearPending(commands)
      document.getSelection()?.removeAllRanges()
      if (vim.mode === 'visual-node') vim.setMode('normal')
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
    } else if (
      handleRowTextKey({
        event,
        vim: standard ? undefined : vim,
        shortcuts,
        text: node.text,
        caret,
        setCaret: place,
        copy,
      })
    ) {
      event.preventDefault()
    } else if (['v', 'x', 'z', 'backspace', 'enter', 'p'].includes(lower)) {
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
  const startsG = key === 'g' && !pending?.operator && !pending?.prefix && !pending?.awaiting
  if (!vertical && !startsG && !isVimCountDigit(key, pending?.count ?? '')) commands.verticalGoal = undefined
  if (caret.nodeAnchorId !== undefined && branches) {
    const input = takeNodeVisualKey(commands, key)
    if (!input) return
    const anchor = caret.nodeAnchorId
    const exit = (): void => {
      vim.setMode('normal')
      place(caret)
    }
    if (key === 'V') exit()
    else if (key === 'j' || key === 'k' || key === 'g' || (!input.prefixed && ['J', 'K', 'G'].includes(key))) {
      const target = sibling(key, input.count * (key === 'J' || key === 'K' ? 10 : 1))
      if (target !== node.id) selectNodes(anchor, target)
    } else if (!input.prefixed && key === 'o') selectNodes(node.id, anchor)
    else if (!input.prefixed && ['y', 'Y', 'd', 'D', 'x', 'X'].includes(key)) {
      const command = key.toLowerCase() === 'y' ? 'y' : 'd'
      if (branches.range(command, anchor, node.id)) {
        if (command === 'y') exit()
        else vim.setMode('normal')
      }
    } else if (input.prefixed ? key === 'J' : key.length === 1 && 'csCSRpPuU~><'.includes(key)) onBlockedEdit()
    return
  }
  if (pending?.operator !== undefined) {
    // Consume the entire motion even for a forbidden text edit. The dot in df. is data.
    const { operator, prefix } = pending
    const total = count * parseCount(pending.motionCount)
    if (pending.awaiting) {
      if (operator === 'y') {
        const found = takeVimCharacter(commands, key)
        if (found?.kind === 'find') yankText(found.motion, found.totalCount)
      } else {
        clearPending(commands)
        if (key.length === 1) onBlockedEdit()
      }
      return
    }
    if (prefix) {
      clearPending(commands)
      if (prefix === 'g' ? key === 'e' : isTextObjectKey(key)) {
        if (operator === 'y') yankText(prefix + key, total)
        else onBlockedEdit()
      }
      return
    }
    if (appendVimCount(commands, key, 'editor') || beginVimCharacter(commands, key, 'operator')) return
    if (key === 'i' || key === 'a' || key === 'g') {
      commands.pending = { ...pending, prefix: key }
      return
    }
    clearPending(commands)
    if (!normal || !branches) return
    if ((operator === 'd' || operator === 'y') && (key === 'j' || key === 'k')) {
      if (node.id !== heading) branches.range(operator, node.id, sibling(key, total))
    } else if (operator === 'd' && key === 'd' && !pending.motionCount) branches.cut(count, !!caret.image)
    else if (operator === 'y') {
      if (key === 'y' && !pending.motionCount) branches.yank(node, count, !!caret.image)
      else if (isTextMotion(key)) yankText(key, total)
      else if (key === ';' || key === ',') {
        const motion = repeatedFindMotion(commands.lastFind, key === ',')
        if (motion) yankText(motion, total)
      }
    } else if (
      isTextMotion(key) ||
      key === ';' ||
      key === ',' ||
      (operator === 'c' && (key === 'j' || key === 'k')) ||
      (operator === key && !pending.motionCount)
    ) {
      onBlockedEdit()
    }
    return
  }
  const textKey = (visualLine?: (offset: number, direction: 'up' | 'down', steps: number) => number): boolean =>
    handleRowTextKey({
      event,
      vim,
      shortcuts,
      text: node.text,
      caret,
      setCaret: place,
      copy: branches?.copyText ?? copy,
      visualLine,
    })
  if (pending?.awaiting !== undefined) {
    if (pending.awaiting === 'r' && key.length === 1) onBlockedEdit()
    textKey()
    return
  }
  if (pending?.prefix === 'z') {
    clearPending(commands)
    const fold = FOLD_COMMANDS[key]
    if (fold !== undefined) store.applyFold(fold, node.id)
    return
  }
  if (pending?.prefix === 'g' && key !== 'j' && key !== 'k') {
    if (key === 'e' && textKey()) return
    clearPending(commands)
    if (key === 'u' || key === 'U' || key === '~') {
      if (normal) commands.pending = { operator: key, count: pending.count, motionCount: '' }
      else onBlockedEdit()
      return
    }
    if (!normal) return
    if (key === 'g') boundary('first')
    else if (key === 'd') visit()
    else if (key === 'J' || key === 'p' || key === 'P') onBlockedEdit()
    else if (key === 'v' && branches) {
      const restore = resolveVisualMemory(
        branches.commandState.lastVisual,
        state.document,
        heading,
        (id) => id === heading || store.getVisibleRows().some((row) => row.node.id === id),
      )
      if (restore?.kind === 'nodes') selectNodes(restore.anchorId, restore.focusId)
      else if (restore?.kind === 'text') {
        vim.setMode('visual')
        place({ key: restore.nodeId, anchor: restore.anchor, focus: restore.focus })
      }
    }
    return
  }
  if (pending?.prefix === 'g') commands.pending = { count: pending.count, motionCount: '' }
  if (appendVimCount(commands, key, 'read-only-row')) return
  if (normal && key === 'V') {
    clearPending(commands)
    selectNodes(node.id, node.id)
  } else if (normal && key === '.') {
    clearPending(commands)
    if (branches?.repeat(count, !!caret.image) === 'read-only') onBlockedEdit()
  } else if (key === 'g' || (normal && key === 'z')) {
    commands.pending = { prefix: key, count: key === 'z' ? '' : (pending?.count ?? ''), motionCount: '' }
  } else if (normal && ['d', 'c', 'y'].includes(key)) {
    commands.pending = { operator: key as 'd' | 'c' | 'y', count: pending?.count ?? '', motionCount: '' }
  } else if (normal && key === 'Y') {
    clearPending(commands)
    yankText('$', count)
  } else if (normal && (viewportMotion !== undefined || ['G', 'Enter', 'Home', 'End'].includes(key))) {
    clearPending(commands)
    if (viewportMotion !== undefined) viewportMove(viewportMotion)
    else if (key === 'G') boundary('last')
    else if (key === 'Enter') visit()
    else if (key === 'Home' || key === 'End') {
      const range = textMotion(node.text, caret.focus, key === 'Home' ? '0' : '$', 1)
      if (range !== undefined) position(node.id, range.target)
    }
  } else if (normal && ['h', 'l', 'ArrowLeft', 'ArrowRight'].includes(key)) {
    clearPending(commands)
    const left = key === 'h' || key === 'ArrowLeft'
    const target = navigateHorizontalRows({
      store,
      node,
      caret: motionCaret(),
      direction: left ? 'left' : 'right',
      count,
    })
    placeMotion(target.node.id, target.caret)
  } else if (vertical) {
    const direction = key.toLowerCase() === 'k' || key === 'ArrowUp' ? 'up' : 'down'
    const measure = (target: TreeNode) => {
      const row = rowElement(target.id)
      return row === null ? undefined : visualTextGeometry(row)
    }
    withRowGeometry(measure, (geometry) => {
      const width = viewport.clientWidth
      const previous = commands.verticalGoal
      let left =
        previous?.nodeId === node.id &&
        previous.cursor === caret.focus &&
        previous.viewportWidth === width &&
        previous.focusToken === state.focus.token &&
        previous.text === node.text
          ? previous.left
          : (geometry(node)?.position(caret.focus).left ?? 0)
      const line = (row: TreeNode, offset: number, entering = false, resetColumn = false): number | undefined => {
        if (resetColumn) left = 0
        const measured = geometry(row)
        if (!measured) return undefined
        const target = visualLineCursor(row.text, measured.position, offset, direction, left, entering)
        return normal && !standard && target !== undefined ? normalLineCursor(row.text, target) : target
      }

      if (normal) {
        clearPending(commands)
        navigateVertically({
          store,
          node,
          caret: motionCaret(),
          direction,
          count: count * (key === 'J' || key === 'K' ? 10 : 1),
          textLineCursor: line,
          applyCaretState: placeMotion,
        })
      } else {
        const moved = textKey((offset, _direction, steps) => {
          while (steps-- > 0) {
            const next = line(node, offset)
            if (next === undefined) break
            offset = next
          }
          return offset
        })
        if (!moved) return
      }

      // Both Normal and Visual placement can publish a new focus token, even within one row.
      const latest = store.getSnapshot()
      if (latest.status !== 'ready') return
      const { nodeId, cursor, token } = latest.focus
      commands.verticalGoal = {
        nodeId,
        cursor,
        left,
        viewportWidth: width,
        focusToken: token,
        text: requireNode(latest.document, nodeId).node.text,
      }
    })
  } else if (!textKey()) {
    clearPending(commands)
    const edits = normal ? 'iaIAoORxXsDCS~pP' : 'dxcsuU~pP><'
    if (key === 'Delete' || (key.length === 1 && edits.includes(key))) onBlockedEdit()
  }
}
