import type { VimTextCommandState } from './vim-session-finish'
import { beginVimCharacter, clearPending, takeVimCharacter } from './vim-command-state'
import { wordMotionTarget } from './vim-editing'
import { copyRange, clampCaret, selectionRange, type RowCaret, type RowCaretMode } from './row-caret'
import { isTextMotion, parseCount, repeatedFindMotion, textMotion } from './vim-text-commands'
import { moveCharacterOffset } from '../domain/text-characters'
import { APPLE_SHORTCUTS, type ShortcutModifierEvent, type ShortcutProfile } from './shortcut-profile'

export interface RowTextKeyContext {
  event: ShortcutModifierEvent & { key: string; shiftKey: boolean; altKey: boolean }
  vim: VimTextCommandState | undefined
  text: string
  caret: RowCaret
  setCaret: (caret: RowCaret, revealLine?: boolean) => void
  /**
   * The offset `steps` displayed lines above or below `focus` in this row, clamped at its first and
   * last line; absent where the row's line geometry cannot be measured.
   */
  visualLine?: ((focus: number, direction: 'up' | 'down', steps: number) => number) | undefined
  /** Writes plain text to the system clipboard. */
  copy: (text: string) => void
  /** The platform's primary-modifier profile; Apple conventions when absent. */
  shortcuts?: ShortcutProfile | undefined
}

export function rowCaretMode(vim: VimTextCommandState | undefined): RowCaretMode {
  if (vim === undefined) return 'insert'
  if (vim.mode === 'normal') return 'normal'
  if (vim.mode === 'visual') return 'visual'
  return vim.mode === 'visual-node' ? 'hidden' : 'insert'
}

/**
 * Caret motion, selection and copy over the text of a read-only row, such as a row of the Vim shortcut
 * reference (`docs/PRODUCT.md` §20.2.32). It never changes the document: every other key stays inert there.
 * Returns whether the key was consumed; the caller prevents the default action either way.
 */
export function handleRowTextKey(context: RowTextKeyContext): boolean {
  const { event, vim, text, setCaret, copy, shortcuts = APPLE_SHORTCUTS } = context
  const mode = rowCaretMode(vim)
  // Meta is only ever the primary modifier (Cmd); on other platforms it has no command and no text motion.
  if (mode === 'hidden' || shortcuts.hasNonPrimaryCtrl(event) || (event.metaKey && !shortcuts.isPrimary(event)))
    return false
  const length = text.length
  const caret = clampCaret(context.caret, text, mode)
  const key = event.key
  const place = (anchor: number, focus: number): void => {
    setCaret(
      clampCaret(
        {
          key: caret.key,
          anchor,
          focus,
        },
        text,
        mode === 'normal' && anchor !== focus ? 'visual' : mode,
      ),
    )
  }
  const vimText = mode === 'normal' || mode === 'visual'
  if (shortcuts.isPrimary(event)) {
    if (event.altKey) return false
    const lower = key.toLowerCase()
    if (lower === 'c' && !event.shiftKey) {
      const range = copyRange(caret, text, mode)
      if (range.end > range.start) copy(text.slice(range.start, range.end))
      return true
    }
    if (lower === 'a' && !event.shiftKey) {
      if (length === 0) return true
      if (vimText) {
        vim?.setMode('visual')
        place(0, length - 1)
      } else place(0, length)
      return true
    }
    if (!vimText && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      // Where Ctrl is primary, Ctrl+Left/Right are word motions and Home/End reach the line edges.
      if (!shortcuts.primaryArrowToLineEdge) return handleThinKey(context, caret, place)
      const target = key === 'ArrowLeft' ? 0 : length
      place(event.shiftKey ? caret.anchor : target, target)
      return true
    }
    return false
  }
  if (!vimText) return handleThinKey(context, caret, place)
  if (event.altKey) return false
  const commandState = vim!.commandState
  const pending = commandState.pending
  const visual = mode === 'visual'
  const move = (target: number): void => {
    if (visual) place(caret.anchor, target)
    else place(target, target)
  }
  const motion = (name: string, count: number): void => {
    const range = textMotion(text, caret.focus, name, count)
    if (range !== undefined) move(range.target)
  }
  const character = takeVimCharacter(commandState, key)
  if (character !== undefined) {
    if (character.kind === 'find') motion(character.motion, character.count)
    return true
  }
  if (pending?.prefix === 'g') {
    if (key !== 'e') return false
    clearPending(commandState)
    motion('ge', parseCount(pending.count))
    return true
  }
  if (pending !== undefined && (pending.prefix !== undefined || pending.operator !== undefined)) return false
  if (beginVimCharacter(commandState, key, visual ? 'visual' : 'normal')) return true
  const count = parseCount(pending?.count ?? '')
  if (key === ';' || key === ',') {
    clearPending(commandState)
    const repeated = repeatedFindMotion(commandState.lastFind, key === ',')
    if (repeated !== undefined) motion(repeated, count)
    return true
  }
  if (isTextMotion(key)) {
    clearPending(commandState)
    motion(key, count)
    return true
  }
  if (visual && context.visualLine !== undefined && ['j', 'k', 'J', 'K'].includes(key)) {
    clearPending(commandState)
    const direction = key.toLowerCase() === 'j' ? 'down' : 'up'
    const focus = context.visualLine(caret.focus, direction, count * (key === 'J' || key === 'K' ? 10 : 1))
    setCaret(clampCaret({ key: caret.key, anchor: caret.anchor, focus }, text, mode), true)
    return true
  }
  if (key === 'v') {
    clearPending(commandState)
    if (visual) {
      vim!.setMode('normal')
      place(caret.focus, caret.focus)
    } else {
      vim!.setMode('visual')
      place(caret.focus, caret.focus)
    }
    return true
  }
  if (visual && key === 'o') {
    clearPending(commandState)
    place(caret.focus, caret.anchor)
    return true
  }
  if (visual && key === 'y') {
    clearPending(commandState)
    const range = selectionRange(caret, text, mode)
    if (range.end > range.start) {
      const yanked = text.slice(range.start, range.end)
      if (vim!.register !== undefined) vim!.register.current = { kind: 'text', value: yanked }
      copy(yanked)
    }
    vim!.setMode('normal')
    place(range.start, range.start)
    return true
  }
  return false
}

function handleThinKey(
  context: RowTextKeyContext,
  caret: RowCaret,
  place: (anchor: number, focus: number) => void,
): boolean {
  const { event, text, shortcuts = APPLE_SHORTCUTS } = context
  const key = event.key
  const length = text.length
  const start = Math.min(caret.anchor, caret.focus)
  const end = Math.max(caret.anchor, caret.focus)
  const extend = (focus: number): void => place(event.shiftKey ? caret.anchor : focus, focus)
  if (key === 'Home' || key === 'End') {
    extend(key === 'Home' ? 0 : length)
    return true
  }
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return false
  // Alt is no word-motion modifier where Ctrl is primary, so it leaves the arrow inert.
  if (event.altKey && !shortcuts.isWordMotion(event)) return false
  const left = key === 'ArrowLeft'
  if (shortcuts.isWordMotion(event)) {
    const word = wordMotionTarget(text, caret.focus, left ? 'b' : 'e')
    extend(left ? word : moveCharacterOffset(text, word, 1))
    return true
  }
  if (!event.shiftKey && start !== end) {
    place(left ? start : end, left ? start : end)
    return true
  }
  extend(adjacentBoundary(text, caret.focus, left ? -1 : 1))
  return true
}

/** The next caret position by user-perceived character, so an emoji or a combined letter is one step. */
export function adjacentBoundary(text: string, offset: number, direction: -1 | 1): number {
  return moveCharacterOffset(text, offset, direction)
}
