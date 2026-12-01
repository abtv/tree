import type {
  VimFindCommand,
  VimLeaderPrefix,
  VimPendingCommand,
  VimRepeatChange,
  VimStructuralChange,
} from './vim-keyboard-types'
import { parseCount } from './vim-text-commands'
import { moveCharacterOffset } from '../domain/text-characters'

export type VimStructuralInsertSession =
  | { kind: 'open'; originNodeId: string; position: 'before' | 'after' }
  | { kind: 'child-open'; originNodeId: string }
  | { kind: 'visual'; originNodeId: string; command: 'c' | 's'; span: number }

/**
 * The latest Visual selection, remembered for `gv` (`docs/PRODUCT.md` §20.2.25). A character-wise
 * selection is the node and its two character offsets; a whole-node selection is its two endpoint
 * IDs plus the IDs of the sibling range between them in ascending order, so a node inserted,
 * deleted, or replaced inside the range is detected when the memory is resolved.
 */
export type VimVisualMemory =
  | { kind: 'text'; nodeId: string; anchor: number; focus: number; hadText: boolean }
  | { kind: 'nodes'; anchorId: string; focusId: string; ids: readonly string[] }

/**
 * The single owner of the renderer-local Vim command state: the pending command being assembled,
 * the last repeatable change and character find, the character-wise Visual endpoints, the latest
 * Visual selection for `gv`, and the one
 * structural Insert session. `use-node-input-bindings.ts` holds one instance in a ref and exposes
 * it through the keyboard state, so `vim-keyboard-handler.ts` and `editor-input-handlers.ts` read
 * and write the same object and clear pending and Visual state only through the transitions below.
 * This module must stay free of React, DOM, Electron, filesystem, and store dependencies so its
 * behavior is unit-testable without a browser.
 */
export interface VimCommandState {
  /** Desired text-relative x for consecutive Normal motions and character Visual motions in either view. */
  verticalGoal?:
    | {
        nodeId: string
        agendaKey?: string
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
  /** Survives every clear below: only a later Visual selection replaces it. */
  lastVisual?: VimVisualMemory | undefined
  structuralInsert?: VimStructuralInsertSession | undefined
}

export function createVimCommandState(): VimCommandState {
  return {}
}

/** Clear an unfinished command without disturbing dot-repeat, find, Visual, or structural state. */
export function clearPending(state: VimCommandState): void {
  state.pending = undefined
}

/** A direct Normal command cancels existing assembly instead of running (PRODUCT §20.2.16). */
export function discardUnfinishedCommand(state: VimCommandState): boolean {
  if (state.pending === undefined) return false
  clearPending(state)
  return true
}

export type VimLeaderCommand =
  | 'global-search'
  | 'go-to-root'
  | 'quit'
  | 'toggle-mark'
  | 'toggle-keyword'
  | 'toggle-star'
  | 'toggle-agenda'
  | 'toggle-fold'
  | 'show-about'
  | 'show-vim-help'
  | 'export-notes'
  | 'import-notes'
  | 'toggle-always-on-top'
  | 'cycle-appearance'

const VIM_LEADER_TIMEOUT_MS = 2_000

function isVimLeaderPending(
  pending: VimPendingCommand | undefined,
): pending is Extract<VimPendingCommand, { prefix: VimLeaderPrefix }> {
  return (
    pending?.prefix === 'leader' ||
    pending?.prefix === 'leader-toggle' ||
    pending?.prefix === 'leader-help' ||
    pending?.prefix === 'leader-file'
  )
}

function leaderGroup(key: string): VimLeaderPrefix | undefined {
  if (key === 't') return 'leader-toggle'
  if (key === 'h') return 'leader-help'
  if (key === 'f') return 'leader-file'
  return undefined
}

export function hasPendingVimLeader(state: VimCommandState): boolean {
  return isVimLeaderPending(state.pending)
}

export function cancelVimLeader(state: VimCommandState): void {
  if (hasPendingVimLeader(state)) clearPending(state)
}

/**
 * Whether a Leader sequence is still unfinished at `timeStamp`. The deadline is checked only when a
 * key arrives, so every reader that decides a key's owner asks here and an expired sequence is
 * discarded instead of holding that key back.
 */
export function hasLiveVimLeader(state: VimCommandState, timeStamp?: number): boolean {
  const pending = state.pending
  if (!isVimLeaderPending(pending)) return false
  if (pending.deadline === undefined || timeStamp === undefined || timeStamp <= pending.deadline) return true

  clearPending(state)
  return false
}

/** Resolve Tree's Normal-mode Leader mappings without stealing a Vim command's awaited key. */
export function advanceVimLeader(
  state: VimCommandState,
  key: string,
  repeat: boolean,
  timeStamp?: number,
): VimLeaderCommand | 'consumed' | undefined {
  // Expire before classifying this key so an expired prefix cannot swallow ordinary Vim input.
  hasLiveVimLeader(state, timeStamp)

  const pending = state.pending
  const deadline = timeStamp === undefined ? undefined : timeStamp + VIM_LEADER_TIMEOUT_MS
  if (!isVimLeaderPending(pending)) {
    if (pending !== undefined || key !== ' ') return undefined
    if (!repeat) {
      state.pending = { count: '', motionCount: '', prefix: 'leader', deadline }
      state.verticalGoal = undefined
    }
    return 'consumed'
  }
  if (repeat) return 'consumed'
  const { prefix } = pending
  const group = prefix === 'leader' ? leaderGroup(key) : undefined
  if (group !== undefined) {
    state.pending = { count: '', motionCount: '', prefix: group, deadline }
    return 'consumed'
  }

  clearPending(state)
  if (prefix === 'leader-help') {
    if (key === 'a') return 'show-about'
    return key === 'h' ? 'show-vim-help' : 'consumed'
  }
  if (prefix === 'leader-file') {
    if (key === 'e') return 'export-notes'
    return key === 'i' ? 'import-notes' : 'consumed'
  }
  if (prefix === 'leader-toggle') {
    if (key === 'm') return 'toggle-mark'
    if (key === 'k') return 'toggle-keyword'
    if (key === 's') return 'toggle-star'
    if (key === 't') return 'cycle-appearance'
    return key === 'f' ? 'toggle-always-on-top' : 'consumed'
  }
  if (key === 's') return 'global-search'
  if (key === 'r') return 'go-to-root'
  if (key === 'q') return 'quit'
  if (key === 'p') return 'toggle-agenda'
  if (key === 'e') return 'toggle-fold'
  return 'consumed'
}

/**
 * Accumulate a command or operator-motion count. In the editor, zero extends only the active count.
 * Agenda rows deliberately recognize zero from the command count only and restart a non-operator
 * assembly; editable text retains its assembly.
 * Callers resolve awaited characters and their surface-specific prefixes before offering digits.
 */
export function appendVimCount(state: VimCommandState, key: string, surface: 'editor' | 'agenda-row'): boolean {
  const pending = state.pending ?? { count: '', motionCount: '' }
  const activeCount = surface === 'editor' && pending.operator !== undefined ? pending.motionCount : pending.count
  const zeroContinues = activeCount !== ''
  if (!/^[1-9]$/u.test(key) && !(key === '0' && zeroContinues)) return false

  if (surface === 'agenda-row' && pending.operator === undefined)
    state.pending = { count: pending.count + key, motionCount: '' }
  else
    state.pending =
      pending.operator === undefined
        ? { ...pending, count: pending.count + key }
        : { ...pending, motionCount: pending.motionCount + key }
  return true
}

/** Delete edits a motion count while its operator waits, or returns to idle after the last command digit. */
export function removeVimCountDigit(state: VimCommandState): boolean {
  const pending = state.pending
  if (pending === undefined || pending.prefix !== undefined || pending.awaiting !== undefined) return false
  const typing = pending.operator === undefined ? 'count' : 'motionCount'
  if (pending[typing] === '') return false
  const remaining = pending[typing].slice(0, -1)
  if (remaining === '' && pending.operator === undefined) clearPending(state)
  else state.pending = { ...pending, [typing]: remaining }
  return true
}

/** Begin a character motion or Normal-mode replacement, retaining any operator and its counts. */
export function beginVimCharacter(
  state: VimCommandState,
  key: string,
  context: 'normal' | 'visual' | 'operator',
): boolean {
  if (!(['f', 'F', 't', 'T'].includes(key) || (key === 'r' && context === 'normal'))) return false
  const pending = state.pending ?? { count: '', motionCount: '' }
  if (pending.prefix !== undefined) return false
  state.pending = {
    ...pending,
    awaiting: key as NonNullable<VimPendingCommand['awaiting']>,
  }
  return true
}

type VimCharacterInput =
  | { kind: 'cancelled' }
  | { kind: 'replace'; count: number; character: string }
  | { kind: 'find'; count: number; totalCount: number; motion: string; operator: VimPendingCommand['operator'] }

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

  const count = parseCount(pending.count)
  if (pending.awaiting === 'r') return { kind: 'replace', count, character: key }
  state.lastFind = { kind: pending.awaiting, character: key }
  return {
    kind: 'find',
    count,
    totalCount: count * parseCount(pending.motionCount),
    motion: pending.awaiting + key,
    operator: pending.operator,
  }
}

/** Record the most recent repeatable change by reference; the last write wins. */
export function recordRepeatChange(state: VimCommandState, change: VimRepeatChange): void {
  state.lastChange = change
}

/** Write the character-wise Visual endpoints and the `gv` memory together, so they cannot disagree. */
export function setVisualRange(
  state: VimCommandState,
  nodeId: string,
  anchor: number,
  focus: number,
  hadText: boolean,
): void {
  followVisualRange(state, nodeId, anchor, focus)
  state.lastVisual = { kind: 'text', nodeId, anchor, focus, hadText }
}

/**
 * Write the endpoints of a selection that a held pointer press is still making. The `gv` memory
 * waits for the release, because a press that never settles must leave no selection behind.
 */
export function followVisualRange(state: VimCommandState, nodeId: string, anchor: number, focus: number): void {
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

/** Remember a whole-node Visual selection; `ids` is the sibling range in ascending order. */
export function rememberNodeVisual(
  state: VimCommandState,
  anchorId: string,
  focusId: string,
  ids: readonly string[],
): void {
  state.lastVisual = { kind: 'nodes', anchorId, focusId, ids }
}

/** Exchange the ends of a remembered whole-node range, as `o` does; the sibling IDs are unchanged. */
export function swapNodeVisual(state: VimCommandState): void {
  const memory = state.lastVisual
  if (memory?.kind === 'nodes') state.lastVisual = { ...memory, anchorId: memory.focusId, focusId: memory.anchorId }
}

/** Remember a character-wise selection without making it the live Visual range (after a put). */
export function rememberTextVisual(
  state: VimCommandState,
  nodeId: string,
  anchor: number,
  focus: number,
  hadText: boolean,
): void {
  state.lastVisual = { kind: 'text', nodeId, anchor, focus, hadText }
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
 * writer clears the range (`docs/PRODUCT.md` §20.2.6). Repeat changes, the last character find,
 * the `gv` memory, and the structural insert session survive.
 */
export function clearCommandAssembly(state: VimCommandState): void {
  state.verticalGoal = undefined
  clearPending(state)
}

export function beginStructuralOpen(state: VimCommandState, originNodeId: string, position: 'before' | 'after'): void {
  state.structuralInsert = { kind: 'open', originNodeId, position }
}

export function beginStructuralChildOpen(state: VimCommandState, originNodeId: string): void {
  state.structuralInsert = { kind: 'child-open', originNodeId }
}

export function beginStructuralVisual(
  state: VimCommandState,
  originNodeId: string,
  command: 'c' | 's',
  span: number,
): void {
  state.structuralInsert = { kind: 'visual', originNodeId, command, span }
}

/** Consume the pending structural session, clearing it before the caller can observe it. */
export function takeStructuralInsert(state: VimCommandState): VimStructuralInsertSession | undefined {
  const session = state.structuralInsert
  state.structuralInsert = undefined
  return session
}

/** The repeat-change payload a structural Insert session captures from its typed text. */
export function structuralRepeatChange(session: VimStructuralInsertSession, text: string): VimStructuralChange {
  if (session.kind === 'open') return { kind: 'structural-open', position: session.position, text }
  if (session.kind === 'child-open') return { kind: 'structural-child-open', text }
  return { kind: 'structural-visual', command: session.command, span: session.span, text }
}
