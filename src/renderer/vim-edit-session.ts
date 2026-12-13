import type { NodeForest, NodeVisualCommand } from '../application/editor-store'
import { cloneNode, type TreeNode } from '../domain/document'
import { characterBoundaries, moveCharacterOffset } from '../domain/text-characters'
import { canRepeatVimText } from '../domain/vim-repeat-limits'
import type { VimRegister, VimStructuralChange, VimTextChange } from './vim-keyboard-types'

export interface VimTextDiff {
  insertedText: string
  insertOffset: number
  deleteCount: number
}

/** The minimal insert/delete diff between an Insert session's baseline and its final text. */
export function diffTypedText(baseline: string, finalText: string, position: number): VimTextDiff {
  let prefix = 0
  // Mutation triage: an index past either string reads `undefined` against a defined character, so the
  // element comparison already stops the loop and every bound here is redundant.
  while (prefix < baseline.length && prefix < finalText.length && baseline[prefix] === finalText[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < baseline.length - prefix &&
    suffix < finalText.length - prefix &&
    baseline[baseline.length - 1 - suffix] === finalText[finalText.length - 1 - suffix]
  )
    suffix += 1
  return {
    insertedText: finalText.slice(prefix, finalText.length - suffix),
    insertOffset: prefix - position,
    deleteCount: baseline.length - prefix - suffix,
  }
}

export interface VimReplaceCommit {
  finalText: string
  replacedStart: number
  replacedEnd: number
  rawCursor: number
}

/** The text a pending Replace session commits, or undefined when nothing was typed. */
export function resolveReplaceCommit(session: {
  baseline: string
  position: number
  typed: string
  selectionEnd?: number
}): VimReplaceCommit | undefined {
  if (session.typed === '') return undefined
  const replaced = replaceLength(session)
  const finalText =
    session.baseline.slice(0, session.position) + session.typed + session.baseline.slice(session.position + replaced)
  return {
    finalText,
    replacedStart: session.position,
    replacedEnd: session.position + replaced,
    rawCursor: session.position + session.typed.length,
  }
}

export interface VimInsertSession {
  nodeId: string
  baseline: string
  position: number
  change: VimTextChange
}

export type VimStructuralInsert =
  | { kind: 'open'; originNodeId: string; position: 'before' | 'after' }
  | { kind: 'child-open'; originNodeId: string }
  | { kind: 'visual'; originNodeId: string; command: 'c' | 's'; span: number }

/** Only one recording owns the Insert destination, even when the command reused its origin. */
export type VimInsertRecording = VimInsertSession | { nodeId: string; structural: VimStructuralInsert }

/** The repeat-change payload a structural Insert session captures from its typed text. */
export function structuralRepeatChange(session: VimStructuralInsert, text: string): VimStructuralChange {
  if (session.kind === 'open') return { kind: 'structural-open', position: session.position, text }
  if (session.kind === 'child-open') return { kind: 'structural-child-open', text }
  return { kind: 'structural-visual', command: session.command, span: session.span, text }
}

export interface VimReplaceSession {
  nodeId: string
  baseline: string
  position: number
  typed: string
  /** A pointer-selected word is replaced by the first character, before overwrite continues. */
  selectionEnd?: number
  /** The count of a counted `R`: Escape repeats the typed text that many times. */
  count?: number
  /** The first attempt to finish this draft while writing was blocked. */
  deferredFinish?: 'escape' | 'interruption'
}

/** The session a counted `R` commits at Escape: its typed text repeated `count` times. */
export function countedReplaceSession(session: VimReplaceSession): VimReplaceSession {
  const count = session.count ?? 1
  if (count <= 1 || session.typed === '') return session
  if (!canRepeatVimText(session.typed, count)) return session
  return { ...session, typed: session.typed.repeat(count) }
}

function replaceLength(session: Pick<VimReplaceSession, 'baseline' | 'position' | 'typed' | 'selectionEnd'>): number {
  if (session.typed === '') return 0
  const { baseline, position } = session
  const keys = characterBoundaries(session.typed).length - 1
  // The first key replaces a pointer-selected word whole; every key overwrites one whole character,
  // so an emoji is replaced entirely and never split.
  // As in Vim, Replace never overwrites a line break: typing past the line's end inserts before it.
  const newline = baseline.indexOf('\n', position)
  const lineEnd = newline === -1 ? baseline.length : newline
  const first =
    session.selectionEnd !== undefined && session.selectionEnd > position
      ? session.selectionEnd
      : Math.min(lineEnd, moveCharacterOffset(baseline, position, 1))
  return Math.min(moveCharacterOffset(baseline, first, 1, keys - 1), Math.max(lineEnd, first)) - position
}

/**
 * The single owner of the renderer-local Vim register and the one pending Insert or Replace
 * session. The `begin*`/`take*` transitions are the only writers of the pending sessions. A
 * structural register value is a forest: `visualCommandRegister`, `cutRegister` and `forestRegister` produce it,
 * and counted `yy` assigns the sibling forest it selected. The text commands assign the yanked or
 * deleted text directly.
 * Every other export here is a pure function. This module must stay free of React, DOM, Electron,
 * filesystem, and store dependencies so its behavior is unit-testable without a browser.
 */
export interface VimEditSessionState {
  register: VimRegister
  insert?: VimInsertRecording | undefined
  replace?: VimReplaceSession | undefined
  replaceGesture: VimReplaceGesture
}

export type VimReplaceGesture =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'pressed' | 'settling'
      readonly identity: object
      readonly moved: boolean
      /** On a double-click the browser selects the word after mousedown, before the first move. */
      readonly word?: 'unread' | { start: number; end: number }
    }

export function createVimEditSessionState(): VimEditSessionState {
  return { register: { kind: 'empty' }, replaceGesture: { kind: 'idle' } }
}

export function beginReplaceClick(state: VimEditSessionState, detail = 1): void {
  state.replaceGesture = {
    kind: 'pressed',
    identity: {},
    moved: false,
    ...(detail === 2 ? { word: 'unread' as const } : {}),
  }
}

/** Capture the native word once, before the browser extends it into a word-by-word drag. */
export function rememberReplaceWord(state: VimEditSessionState, selection: { start: number; end: number }): void {
  const gesture = state.replaceGesture
  if (gesture.kind === 'pressed' && gesture.word === 'unread') state.replaceGesture = { ...gesture, word: selection }
}

export function replaceClickMoved(state: VimEditSessionState): boolean {
  return state.replaceGesture.kind !== 'idle' && state.replaceGesture.moved
}

/** Release waits for the native mouseup/click before consuming this particular press. */
export function settleReplaceClick(state: VimEditSessionState): object | undefined {
  if (state.replaceGesture.kind !== 'pressed') return undefined
  state.replaceGesture = { ...state.replaceGesture, kind: 'settling' }
  return state.replaceGesture.identity
}

/** A press can carry Replace across input blur only while the window still has focus. */
export function continueReplaceClickAfterBlur(state: VimEditSessionState, windowFocused: boolean): boolean {
  if (state.replaceGesture.kind === 'idle' || !windowFocused) return false
  state.replaceGesture = { ...state.replaceGesture, moved: true }
  return true
}

/** End the press intent, reporting whether one was pending. */
export function takeReplaceClick(state: VimEditSessionState, identity?: object): boolean {
  if (state.replaceGesture.kind === 'idle' || (identity !== undefined && identity !== state.replaceGesture.identity))
    return false
  state.replaceGesture = { kind: 'idle' }
  return true
}

export function beginInsertSession(state: VimEditSessionState, session: VimInsertRecording): void {
  state.insert = session
}

/** Consume the pending Insert session, clearing it before the caller can observe it. */
export function takeInsertSession(state: VimEditSessionState): VimInsertRecording | undefined {
  const session = state.insert
  state.insert = undefined
  return session
}

/** A windowed row can unmount without blur. Refocusing the same row still belongs to the same edit. */
export function reconcileInsertFocus(state: VimEditSessionState, nodeId: string): void {
  if (state.insert && state.insert.nodeId !== nodeId) takeInsertSession(state)
}

export function beginReplaceSession(state: VimEditSessionState, session: Omit<VimReplaceSession, 'typed'>): void {
  state.replace = { ...session, typed: '' }
}

/** Consume the pending Replace session, clearing it before the caller can observe it. */
export function takeReplaceSession(state: VimEditSessionState): VimReplaceSession | undefined {
  const session = state.replace
  state.replace = undefined
  return session
}

/**
 * Apply one Replace-mode key to its pending session and return the DOM working text and caret.
 * Backspace and single-character keys are consumed; any other key leaves `typed` unchanged and
 * returns undefined so the caller can fall through to ordinary handling.
 */
export function applyReplaceKey(
  session: VimReplaceSession | undefined,
  key: string,
): { workingText: string; cursor: number } | undefined {
  if (session === undefined) return undefined
  if (key === 'Backspace') session.typed = session.typed.slice(0, -1)
  else if (key.length === 1) session.typed += key
  else return undefined
  // Mutation triage: a larger bound only matters once it exceeds the remaining baseline, where
  // `slice` past the end is already empty, so the working text is unchanged.
  const replaced = replaceLength(session)
  return {
    workingText:
      session.baseline.slice(0, session.position) + session.typed + session.baseline.slice(session.position + replaced),
    cursor: session.position + session.typed.length,
  }
}

/**
 * The repeat-change payload a completed Insert session captures, or undefined when a plain
 * `i`/`a`/`I`/`A` session is unchanged or the session's kind is not text-capturing. The payload is
 * node-agnostic so `.` can replay the same typed diff at the current caret in another node; whether
 * a session is recorded at all is decided at the finish site (PRODUCT §20.2.19).
 */
export function insertRepeatChange(session: VimInsertSession, finalText: string): VimTextChange | undefined {
  const { baseline, position, change } = session
  if (change.kind === 'insert' && finalText === baseline) return undefined
  if (change.kind !== 'insert' && change.kind !== 'change' && change.kind !== 'substitute') return undefined
  const diff = diffTypedText(baseline, finalText, position)
  if (change.kind === 'insert' && !canRepeatVimText(diff.insertedText, change.count ?? 1))
    return { ...change, ...diff, count: 1 }
  return { ...change, ...diff }
}

/** The register payload a Visual or structural command reads as its put source. */
export function registerSource(register: VimRegister): NodeForest | undefined {
  return register.kind === 'nodes' ? register.value : undefined
}

/**
 * The register update for a whole-node Visual command that produced a result. `p` exchanges: the
 * removed selection becomes the register; `P` keeps the incoming register (`docs/PRODUCT.md` §20.2.23).
 */
export function visualCommandRegister(command: NodeVisualCommand, result: NodeForest): VimRegister | undefined {
  return 'ydxcsp'.includes(command) ? { kind: 'nodes', value: result } : undefined
}

/** Keep the immutable roots of a cut so a put can identify its exact archive entries. */
export function cutRegister(nodes: readonly TreeNode[]): VimRegister {
  return { kind: 'nodes', value: { nodes, sourceIds: nodes.map((node) => node.id) } }
}

/** A yank is always a copy. */
export function forestRegister(nodes: readonly TreeNode[]): VimRegister {
  return { kind: 'nodes', value: { nodes: nodes.map(cloneNode), sourceIds: nodes.map((node) => node.id) } }
}
