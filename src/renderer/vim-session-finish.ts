import type { EditorStore } from '../application/editor-store'
import { requireNode } from '../domain/document'
import { getCaret, hasMultiCharacterSelection, readEditableContent } from './editor-dom'
import { editCaretTransition, type VimCaretState } from './vim-caret-transition'
import { clearCommandAssembly, clearPending, recordRepeatChange, type VimCommandState } from './vim-command-state'
import {
  beginInsertSession,
  insertRepeatChange,
  structuralRepeatChange,
  takeInsertSession,
  type VimEditSessionState,
  type VimStructuralInsert,
} from './vim-edit-session'
import type { VimMode } from './vim-editing'
import type { NodeVisualSelection } from './node-input-types'
import type { VimInsertCopies, VimKeyboardState } from './vim-keyboard-types'

type Authority = { nodeId?: string; caret: VimCaretState }
type ApplyCaretState = (
  nodeId: string,
  caret: VimCaretState,
  fromFocus?: boolean,
  timing?: 'immediate' | 'after-edit' | 'preserve-selection',
) => void

/** Live session handles shared by keyboard, pointer, search and view commands. */
export interface VimTextCommandState {
  mode: VimKeyboardState['mode']
  commandState: VimKeyboardState['commandState']
  finishInsert?: VimKeyboardState['finishInsert']
  getCaretState?: VimKeyboardState['getCaretState']
  applyCaretState?: VimKeyboardState['applyCaretState']
  revealVerticalCaret?: VimKeyboardState['revealVerticalCaret']
  restoreVisual?: VimKeyboardState['restoreVisual']
  register?: VimKeyboardState['register']
  nodeVisual?: Pick<VimKeyboardState['nodeVisual'], 'exit'>
  setMode: VimKeyboardState['setMode']
}

type VimCommandInterruption =
  | 'text-edit'
  | 'navigation'
  | 'view-change'
  | 'search-open'
  | 'history'
  | 'select-all'
  | 'selection-command'
  | 'command'

function leaveCommandAssembly(vim: VimTextCommandState): void {
  clearCommandAssembly(vim.commandState)
  if (vim.mode !== 'visual-node') return
  vim.nodeVisual?.exit()
  vim.setMode('normal')
}

/**
 * A command that replaces the selection or reaches another place ends character Visual mode, as
 * any such command does in Vim; the mode writer clears the range with the mode (PRODUCT §20.2.6).
 * The Normal block is drawn first, at the active end as Escape draws it, or at the selection start
 * where a text edit will act, so a command that turns out to do nothing (an undo with no history,
 * a leave at the top level, a rejected paste) does not leave the old range highlighted in Normal
 * mode. A command that does act then places its own caret.
 */
function leaveCharacterVisual(
  vim: VimTextCommandState,
  input: HTMLElement | undefined,
  at: 'active-end' | 'start',
): void {
  if (vim.mode !== 'visual') return
  // The mode writer clears the range, so its ends are read first; the block follows the mode, as
  // Escape orders them.
  const { visualNodeId: nodeId, visualAnchor: anchor, visualFocus: focus } = vim.commandState
  vim.setMode('normal')
  if (input !== undefined && nodeId !== undefined && anchor !== undefined && focus !== undefined)
    vim.applyCaretState?.(nodeId, { cursor: at === 'start' ? Math.min(anchor, focus) : focus, imageActive: false })
}

/**
 * Resolve the session before an application command. Callers name the interruption rather than
 * clearing owners and changing modes themselves. These policies deliberately differ: Search borrows
 * the current mode (PRODUCT §20.14.7) and text edits act at the selection start. Text edits,
 * navigation, view changes, history and select-all end character Visual mode; Search, a
 * strikethrough toggle and a fold command keep it with its range. Whole-node Visual mode keeps its
 * range through text edits, Search and a fold command; the others end it. None captures an Insert
 * change for dot-repeat (PRODUCT §20.2.5/6/19).
 */
export function prepareVimCommand(
  vim: VimTextCommandState | undefined,
  reason: VimCommandInterruption,
  input?: HTMLElement,
): void {
  if (vim === undefined) return
  const mode = vim.mode

  switch (reason) {
    case 'text-edit':
      if (mode === 'insert') {
        if (input !== undefined) vim.finishInsert?.(input)
        return
      }
      if (mode === 'visual-node') return
      clearCommandAssembly(vim.commandState)
      leaveCharacterVisual(vim, input, 'start')
      return
    case 'navigation':
    case 'view-change':
      if (input !== undefined) vim.finishInsert?.(input)
      leaveCommandAssembly(vim)
      leaveCharacterVisual(vim, input, 'active-end')
      return
    case 'search-open':
      if (mode === 'visual') clearPending(vim.commandState)
      else clearCommandAssembly(vim.commandState)
      return
    case 'history':
      if (mode === 'insert' && input !== undefined) vim.finishInsert?.(input)
      leaveCommandAssembly(vim)
      leaveCharacterVisual(vim, input, 'active-end')
      return
    case 'select-all':
      leaveCommandAssembly(vim)
      // The whole text is selected right after, so no block is drawn in between.
      leaveCharacterVisual(vim, undefined, 'active-end')
      return
    case 'selection-command':
      leaveCommandAssembly(vim)
      return
    case 'command':
      clearCommandAssembly(vim.commandState)
  }
}

interface PointerSession {
  session: VimEditSessionState
  commandState: VimCommandState
  getMode(): VimMode
  changeVimMode(mode: VimMode): void
  finishVimInsert(input: HTMLElement): void
}

/** DOM adapters supply focus facts; this module owns their effect on the editing session. */
export function finishVimBlur(
  deps: PointerSession,
  nodeId: string,
  input: HTMLElement | undefined,
  focus: { verticalArrival: boolean; returnsToSelection?: boolean },
): void {
  const { commandState, session } = deps
  const goal = commandState.verticalGoal
  if (focus.returnsToSelection && deps.getMode() === 'visual') {
    clearPending(commandState)
    commandState.verticalGoal = undefined
  } else clearCommandAssembly(commandState)
  if (focus.verticalArrival) commandState.verticalGoal = goal

  // Only the transfer to a different destination is part of opening the new row.
  const insert = session.insert
  const transferring =
    insert && 'structural' in insert && insert.structural.originNodeId === nodeId && insert.nodeId !== nodeId
  if (input !== undefined && !transferring) deps.finishVimInsert(input)
}

/** Resolve a text press before native selection changes. */
export function prepareVimPointerPress(
  deps: Omit<PointerSession, 'session'>,
  input: HTMLElement,
  press: { button: number; contextMenu: boolean },
): void {
  deps.finishVimInsert(input)
  clearCommandAssembly(deps.commandState)
  // A primary press replaces the selection, so it ends character Visual mode; an ordinary press
  // then follows its own selection (PRODUCT §20.2.6). A secondary press keeps the selection for the
  // context menu, as Vim's popup menu keeps a selection it was opened on.
  if (deps.getMode() === 'visual' && press.button === 0 && !press.contextMenu) deps.changeVimMode('normal')
}

/** The store has already selected the destination, which may reuse the initiating node. */
export function startStructuralInsert(
  store: EditorStore,
  session: VimEditSessionState,
  structural: VimStructuralInsert,
): void {
  const state = store.getSnapshot()
  if (state.status === 'ready') beginInsertSession(session, { nodeId: state.location.selectedNodeId, structural })
}

/**
 * Consume the recording once. Escape uses the same validated text change for dot and the
 * remaining copies of a counted Insert. A removed input can miss its blur entirely.
 */
export function finishInsertSession(
  deps: {
    session: VimEditSessionState
    commandState: VimCommandState
    getInput: (id: string) => HTMLElement | undefined
  },
  input: HTMLElement,
  completion?: 'escape',
): VimInsertCopies | undefined {
  const { commandState, getInput } = deps
  const session = takeInsertSession(deps.session)
  if (completion !== 'escape' || session === undefined || getInput(session.nodeId) !== input) return

  const finalText = input instanceof HTMLTextAreaElement ? input.value : readEditableContent(input).text
  if ('structural' in session) {
    recordRepeatChange(commandState, structuralRepeatChange(session.structural, finalText))
    return
  }
  const change = insertRepeatChange(session, finalText)
  if (change === undefined) return
  recordRepeatChange(commandState, change)

  // insertRepeatChange has already bounded the count against the typed text.
  if (change.kind !== 'insert' || !change.insertedText || change.count === undefined || change.count <= 1) return
  return { nodeId: session.nodeId, position: getCaret(input), text: change.insertedText.repeat(change.count - 1) }
}

export function switchVimEditing(
  deps: {
    store: EditorStore
    getInput: (id: string) => HTMLElement | undefined
    readAuthority: () => Authority
    changeVimMode: (mode: VimMode) => void
    applyCaretState: ApplyCaretState
    finishVimInsert: (input: HTMLElement) => void
    commandState: VimCommandState
    setNodeVisualSelection: (selection: NodeVisualSelection | undefined) => void
  },
  enabled: boolean,
): void {
  const {
    store,
    getInput,
    readAuthority,
    changeVimMode,
    applyCaretState,
    finishVimInsert,
    commandState,
    setNodeVisualSelection,
  } = deps
  const state = store.getSnapshot()
  if (state.status !== 'ready') {
    changeVimMode(enabled ? 'normal' : 'insert')
    return
  }
  // Typing before the switch is its own undo step: standard typing does not join a following Vim
  // Insert session, and an Insert session ends with Vim editing (PRODUCT §10).
  store.endTextSession()
  const node = requireNode(state.document, state.location.selectedNodeId).node
  const candidate = getInput(node.id)
  const input = candidate !== undefined && candidate.ownerDocument.activeElement === candidate ? candidate : undefined
  const hasAttachment = node.attachment !== undefined
  if (enabled) {
    changeVimMode('normal')
    const cursor = input === undefined ? (state.focus?.cursor ?? 0) : getCaret(input)
    // A deliberate multi-character selection survives the switch, as it survives other changes
    // into Normal mode; otherwise the block caret is drawn at the caret.
    applyCaretState(
      node.id,
      editCaretTransition({ cursor, imageActive: false }, cursor, node.text.length, hasAttachment),
      false,
      input === undefined || hasMultiCharacterSelection(input) ? 'preserve-selection' : 'immediate',
    )
    return
  }
  // Disabling resolves every Vim session the way a focus change would, except that the editor
  // keeps focus: Insert bookkeeping finishes, and Visual ranges and an unfinished command clear.
  if (input !== undefined) finishVimInsert(input)
  clearCommandAssembly(commandState)
  setNodeVisualSelection(undefined)
  const caret = readAuthority().nodeId === node.id ? readAuthority().caret : undefined
  const cursor =
    caret?.imageActive === true ? node.text.length : input === undefined ? (state.focus?.cursor ?? 0) : getCaret(input)
  applyCaretState(node.id, { cursor, imageActive: false }, false, 'preserve-selection')
  changeVimMode('insert')
}
