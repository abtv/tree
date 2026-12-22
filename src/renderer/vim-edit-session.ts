import type { NodeForest, NodeVisualCommand } from '../application/editor-store'
import { cloneNode, type TreeNode } from '../domain/document'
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

/**
 * The single owner of the renderer-local Vim register and the one pending Insert session. The
 * `begin*`/`take*` transitions are the only writers of the pending session. A
 * structural register value is a forest: `visualCommandRegister`, `cutRegister` and `forestRegister` produce it,
 * and counted `yy` assigns the sibling forest it selected. The text commands assign the yanked or
 * deleted text directly.
 * Every other export here is a pure function. This module must stay free of React, DOM, Electron,
 * filesystem, and store dependencies so its behavior is unit-testable without a browser.
 */
export interface VimEditSessionState {
  register: VimRegister
  insert?: VimInsertRecording | undefined
}

export function createVimEditSessionState(): VimEditSessionState {
  return { register: { kind: 'empty' } }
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
