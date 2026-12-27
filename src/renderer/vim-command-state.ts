import type { VimFindCommand, VimPendingCommand, VimRepeatChange } from './vim-keyboard-types'
import { moveCharacterOffset } from '../domain/text-characters'

/**
 * The single owner of the renderer-local Vim command state: the pending command being assembled,
 * the last repeatable change and character find, and the character-wise Visual endpoints.
 * `use-node-input-bindings.ts` holds one instance in a ref and exposes it through the keyboard
 * state, so `vim-keyboard-handler.ts` and `editor-input-handlers.ts` read and write the same object
 * and clear pending and Visual state only through the transitions below. This module must stay free
 * of React, DOM, Electron, filesystem, and store dependencies so its behavior is unit-testable
 * without a browser.
 */
export interface VimCommandState {
  /** Desired text-relative x for consecutive Normal motions and character Visual motions in notes. */
  verticalGoal?:
    | {
        nodeId: string
        cursor: number
        left: number
        viewportWidth: number
        focusToken: number | undefined
        text: string
      }
    | undefined
  pending?: VimPendingCommand | undefined
  lastChange?: VimRepeatChange | undefined
  lastFind?: VimFindCommand | undefined
  /**
   * The live character-wise Visual range: the node that owns it and its first and active
   * characters. The three are written and cleared together, and they exist exactly while the editor
   * is in character Visual mode: the hook's mode writer clears them whenever the mode leaves
   * `'visual'` (`docs/PRODUCT.md` §20.2.20).
   */
  visualNodeId?: string | undefined
  visualAnchor?: number | undefined
  visualFocus?: number | undefined
}

export function createVimCommandState(): VimCommandState {
  return {}
}

/** Clear an unfinished command without disturbing dot-repeat, find or Visual state. */
export function clearPending(state: VimCommandState): void {
  state.pending = undefined
}

/** A direct Normal command cancels existing assembly instead of running (PRODUCT §20.2.16). */
export function discardUnfinishedCommand(state: VimCommandState): boolean {
  if (state.pending === undefined) return false
  clearPending(state)
  return true
}

/**
 * Whole-node Visual can accumulate a single g. Every other key consumes the
 * assembly before dispatch, including unsupported keys and commands that may be rejected.
 */
export function takeNodeVisualKey(state: VimCommandState, key: string): { prefixed: boolean } | undefined {
  const prefixed = state.pending?.prefix === 'g'
  if (key === 'g' && !prefixed) {
    state.pending = { prefix: 'g' }
    return undefined
  }

  clearPending(state)
  return { prefixed }
}

/** Begin a character motion or Normal-mode replacement, retaining any operator. */
export function beginVimCharacter(
  state: VimCommandState,
  key: string,
  context: 'normal' | 'visual' | 'operator',
): boolean {
  if (!(['f', 'F', 't', 'T'].includes(key) || (key === 'r' && context === 'normal'))) return false
  const pending = state.pending
  if (pending?.prefix !== undefined) return false
  state.pending = {
    ...(pending?.operator === undefined ? {} : { operator: pending.operator }),
    awaiting: key as NonNullable<VimPendingCommand['awaiting']>,
  }
  return true
}

type VimCharacterInput =
  | { kind: 'cancelled' }
  | { kind: 'replace'; character: string }
  | { kind: 'find'; motion: string; operator: VimPendingCommand['operator'] }

/**
 * Consume the awaited key before command classification. A command-shaped character is data;
 * a non-character cancels, replacement does not overwrite the last find, and a find records its
 * direction even when the caller cannot find a match. Execution stays with the surface adapter.
 */
export function takeVimCharacter(state: VimCommandState, key: string): VimCharacterInput | undefined {
  const pending = state.pending
  if (pending?.awaiting === undefined) return undefined
  clearPending(state)
  if (key.length !== 1) return { kind: 'cancelled' }

  if (pending.awaiting === 'r') return { kind: 'replace', character: key }
  state.lastFind = { kind: pending.awaiting, character: key }
  return { kind: 'find', motion: pending.awaiting + key, operator: pending.operator }
}

/** Record the most recent repeatable change by reference; the last write wins. */
export function recordRepeatChange(state: VimCommandState, change: VimRepeatChange): void {
  state.lastChange = change
}

/** Write the character-wise Visual range as a whole. */
export function setVisualRange(state: VimCommandState, nodeId: string, anchor: number, focus: number): void {
  state.visualNodeId = nodeId
  state.visualAnchor = anchor
  state.visualFocus = focus
}

/**
 * The text the live Visual range covers in `text`, as UTF-16 boundaries: from the first selected
 * character to the end of the last one, clamped to the current text. A range on an attached image
 * or on empty text covers no text. Visual commands act on this range rather than on the native
 * selection, which can differ from it while a pointer drag or a re-render is still settling.
 */
export function visualTextRange(state: VimCommandState, text: string): { start: number; end: number } | undefined {
  if (state.visualAnchor === undefined || state.visualFocus === undefined) return undefined
  const first = Math.min(Math.max(0, Math.min(state.visualAnchor, state.visualFocus)), text.length)
  const last = Math.min(Math.max(state.visualAnchor, state.visualFocus), text.length)
  return { start: first, end: last >= text.length ? text.length : moveCharacterOffset(text, last, 1) }
}

/**
 * The character at the active end of the live Visual range, while the native selection shows that
 * range. Visual commands write the native selection forward, so its direction does not tell the end.
 * Undefined while a held press selects other text.
 */
export function visualActiveEnd(
  state: VimCommandState,
  text: string,
  selection: { start: number; end: number },
): number | undefined {
  const range = visualTextRange(state, text)
  if (range === undefined || range.start !== selection.start || range.end !== selection.end) return undefined
  return state.visualFocus
}

/** The character-wise Visual range only exists as a whole, so clear its node and both ends together. */
export function clearVisualRange(state: VimCommandState): void {
  state.visualNodeId = undefined
  state.visualAnchor = undefined
  state.visualFocus = undefined
}

/**
 * Drop the unfinished command and the desired vertical position. The live Visual range is not part
 * of the assembly: it belongs to character Visual mode and ends only with it, so a command that
 * keeps Visual mode also keeps its range, and one that leaves Visual mode changes the mode, whose
 * writer clears the range (`docs/PRODUCT.md` §20.2.6). Repeat changes and the last character find
 * survive.
 */
export function clearCommandAssembly(state: VimCommandState): void {
  state.verticalGoal = undefined
  clearPending(state)
}
