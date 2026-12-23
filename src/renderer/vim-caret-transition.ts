import { imageTextReturnCursor, moveCharacterCursor, normalLineCursor } from './vim-editing'
import { normalEditCursor } from './vim-text-commands'
import { characterStart, moveCharacterOffset } from '../domain/text-characters'

export interface VimCaretState {
  cursor: number
  imageActive: boolean
  imageTextReturnCursor?: number | undefined
}

export interface VimVerticalStep {
  caret: VimCaretState
  crossNode: boolean
  focusCursor: number
}

/** Normalize every published Normal caret against the current text, including saved image returns. */
export function characterCaretTransition(state: VimCaretState, text: string): VimCaretState {
  const cursor = state.imageActive ? text.length : moveCharacterOffset(text, state.cursor, 1, 0)
  const imageTextReturnCursor =
    state.imageTextReturnCursor === undefined || text.length === 0
      ? undefined
      : characterStart(text, state.imageTextReturnCursor)
  return cursor === state.cursor && imageTextReturnCursor === state.imageTextReturnCursor
    ? state
    : { ...state, cursor, imageTextReturnCursor }
}

/**
 * The caret Normal mode can hold for `state`: the image, or a character of the text. It is never past
 * the last character or on the line break that ends a nonempty line (PRODUCT §20.2.33).
 */
export function normalCaretTransition(state: VimCaretState, text: string): VimCaretState {
  const caret = characterCaretTransition(state, text)
  if (caret.imageActive) return caret
  const cursor = normalLineCursor(text, characterStart(text, caret.cursor))
  return cursor === caret.cursor ? caret : { ...caret, cursor }
}

/**
 * The caret that character Visual mode leaves for Normal mode: the active end of its range, or the start
 * for a text edit. A range that never left the image returns to the image.
 */
export function visualExitCaret(
  range: { anchor: number; focus: number },
  at: 'active-end' | 'start',
  textLength: number,
  hasAttachment: boolean,
): VimCaretState {
  const { anchor, focus } = range
  if (hasAttachment && anchor === textLength && focus === textLength)
    return sameNodeImageTransition({ cursor: textLength, imageActive: false }, 'enter', textLength)
  return { cursor: at === 'start' ? Math.min(anchor, focus) : focus, imageActive: false }
}

/** Resolve one vertical key step before asking the store for a different node. */
export function verticalCaretTransition(
  state: VimCaretState,
  direction: 'up' | 'down',
  textLength: number,
  hasAttachment: boolean,
  canCrossNode: boolean,
): VimVerticalStep {
  if (direction === 'down' && hasAttachment && !state.imageActive && state.cursor < textLength) {
    const caret = sameNodeImageTransition(state, 'enter', textLength)
    return { caret, crossNode: false, focusCursor: caret.cursor }
  }
  if (direction === 'up' && hasAttachment && state.imageActive && textLength > 0) {
    // Mutation triage: any action other than `'enter'` is the exit form, so replacing `'exit'` is a no-op.
    const caret = sameNodeImageTransition(state, 'exit', textLength)
    return { caret, crossNode: false, focusCursor: caret.cursor }
  }
  if (!canCrossNode) return { caret: state, crossNode: false, focusCursor: state.cursor }
  // Mutation triage: an upward crossing with the image active only happens for an image-only node,
  // whose cursor is already `0`, so applying the image reset to both directions gives the same result.
  return {
    caret: state,
    crossNode: true,
    focusCursor: direction === 'down' && state.imageActive ? 0 : state.cursor,
  }
}

/** A new focus token replaces local image state; an old token is a true no-op. */
export function focusCaretTransition(
  state: VimCaretState,
  focusCursor: number,
  textLength: number,
  hasAttachment: boolean,
  isNewFocus: boolean,
  preferImage = false,
): VimCaretState {
  if (!isNewFocus) return state
  const imageActive = hasAttachment && (preferImage || focusCursor >= textLength)
  return {
    cursor: imageActive ? textLength : Math.max(0, Math.min(focusCursor, Math.max(0, textLength - 1))),
    imageActive,
    imageTextReturnCursor:
      imageActive && preferImage && textLength > 0 ? Math.max(0, Math.min(focusCursor, textLength - 1)) : undefined,
  }
}

/** Pointer placement is an explicit new caret intent, even on the selected node. */
export function pointerCaretTransition(
  state: VimCaretState,
  pointerCursor: number,
  textLength: number,
  hasAttachment: boolean,
): VimCaretState {
  return focusCaretTransition(state, pointerCursor, textLength, hasAttachment, true)
}

/**
 * The mode and selection a single ordinary press leaves by Vim's cell rule (PRODUCT §20.2.6). The
 * press and the pointer each name the character under them. One character is Normal mode on it; two
 * are character Visual mode from the pressed character to the one under the pointer, both included.
 * The native boundaries draw that range, so the anchor boundary falls before the pressed character
 * for a forward range and after it for a backward one.
 */
export function pointerCellTransition(
  text: string,
  pressCell: number,
  pointerCell: number,
):
  | { mode: 'normal'; cursor: number; anchorBoundary: number }
  | { mode: 'visual'; anchor: number; focus: number; anchorBoundary: number; focusBoundary: number } {
  if (pointerCell === pressCell) return { mode: 'normal', cursor: pressCell, anchorBoundary: pressCell }

  const after = (offset: number): number => moveCharacterOffset(text, offset, 1)
  const forward = pointerCell > pressCell
  return {
    mode: 'visual',
    anchor: pressCell,
    focus: pointerCell,
    anchorBoundary: forward ? pressCell : after(pressCell),
    focusBoundary: forward ? after(pointerCell) : pointerCell,
  }
}

/**
 * The mode a released multi-click or `Shift` text press leaves, from the native selection
 * (PRODUCT §20.2.6). A selection
 * becomes character Visual mode, anchored where the press began and active where it ended; a
 * collapsed caret is Normal mode. Native offsets are boundaries around the selected characters,
 * while Visual endpoints name the first and last selected characters.
 */
export function pointerSelectionTransition(
  text: string,
  selection: { anchor: number; focus: number },
): { mode: 'normal' } | { mode: 'visual'; anchor: number; focus: number } {
  const { anchor, focus } = selection
  if (anchor === focus) return { mode: 'normal' }

  const lastCharacter = (end: number): number => moveCharacterOffset(text, end, -1)
  return anchor < focus
    ? { mode: 'visual', anchor, focus: lastCharacter(focus) }
    : { mode: 'visual', anchor: lastCharacter(anchor), focus }
}

export function sameNodeImageTransition(
  state: VimCaretState,
  action: 'enter' | 'exit',
  textLength: number,
  entryCursor = state.cursor,
): VimCaretState {
  if (action === 'enter') {
    return {
      cursor: textLength,
      imageActive: true,
      imageTextReturnCursor: textLength > 0 ? Math.max(0, Math.min(entryCursor, textLength - 1)) : undefined,
    }
  }
  // Mutation triage: the fallback `textLength - 1` is clamped by the same bound, so widening it is a no-op.
  return {
    cursor: Math.max(0, Math.min(state.imageTextReturnCursor ?? textLength - 1, textLength - 1)),
    imageActive: false,
  }
}

/**
 * The caret an edit, replace, or insert-session commit leaves behind. A true no-op (the clamped
 * result matches the prior state exactly) preserves a saved return position rather than
 * recomputing it, so a bare key pressed while already on the image does not discard where a later
 * exit should land; any other result, including a shortening edit that still ends on the image,
 * is treated as a fresh entry.
 */
export function editCaretTransition(
  state: VimCaretState,
  rawCursor: number,
  textLength: number,
  hasAttachment: boolean,
): VimCaretState {
  const cursor = normalEditCursor(rawCursor, textLength, hasAttachment)
  const imageActive = hasAttachment && cursor === textLength
  if (cursor === state.cursor && imageActive === state.imageActive) return state
  if (!imageActive) return { cursor, imageActive: false }
  return sameNodeImageTransition(state, 'enter', textLength, rawCursor)
}

/** A same-node Normal-mode move over `graphemes` characters; no DOM or store state is read here. */
export function horizontalCaretTransition(
  state: VimCaretState,
  direction: 'left' | 'right',
  graphemes: number,
  text: string,
  hasAttachment: boolean,
): VimCaretState {
  const textLength = text.length
  if (direction === 'left' && state.imageActive && hasAttachment && textLength > 0) {
    // Mutation triage: any action other than `'enter'` is the exit form, so replacing `'exit'` is a no-op.
    const exited = sameNodeImageTransition(state, 'exit', textLength)
    return {
      cursor: moveCharacterCursor(exited.cursor, 'left', text, false, graphemes - 1),
      imageActive: false,
    }
  }

  const cursor = moveCharacterCursor(state.cursor, direction, text, hasAttachment, graphemes)
  const imageActive = hasAttachment && cursor === textLength
  if (!imageActive) return { cursor, imageActive: false }
  if (state.imageActive) return { cursor, imageActive: true, imageTextReturnCursor: state.imageTextReturnCursor }
  // Mutation triage: a leftward move can reach the image only from a cursor past the text, which a
  // text caret never holds, so computing the entry cursor for both directions gives the same result.
  return sameNodeImageTransition(
    state,
    'enter',
    textLength,
    direction === 'right' ? imageTextReturnCursor(state.cursor, graphemes, text) : undefined,
  )
}
