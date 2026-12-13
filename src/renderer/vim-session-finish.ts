import type { EditorStore } from '../application/editor-store'
import { requireNode } from '../domain/document'
import { characterBoundaries } from '../domain/text-characters'
import { getCaret, hasMultiCharacterSelection, nodeText, readEditableContent, setEditableText } from './editor-dom'
import { editCaretTransition, type VimCaretState } from './vim-caret-transition'
import { clearCommandAssembly, clearPending, recordRepeatChange, type VimCommandState } from './vim-command-state'
import {
  beginInsertSession,
  beginReplaceClick,
  beginReplaceSession,
  continueReplaceClickAfterBlur,
  countedReplaceSession,
  insertRepeatChange,
  resolveReplaceCommit,
  structuralRepeatChange,
  takeInsertSession,
  takeReplaceSession,
  takeReplaceClick,
  type VimEditSessionState,
  type VimReplaceSession,
  type VimStructuralInsert,
} from './vim-edit-session'
import type { VimMode } from './vim-editing'
import type { NodeVisualSelection } from './node-input-types'
import type { VimInsertCopies, VimKeyboardState, VimReplaceFinish } from './vim-keyboard-types'

type Authority = { nodeId?: string; caret: VimCaretState }
type ApplyCaretState = (
  nodeId: string,
  caret: VimCaretState,
  fromFocus?: boolean,
  timing?: 'immediate' | 'after-edit' | 'preserve-selection',
) => void
export type FinishReplace = VimKeyboardState['finishReplace']

/** Live session handles shared by keyboard, pointer, search and view commands. */
export interface VimTextCommandState {
  mode: VimKeyboardState['mode']
  commandState: VimKeyboardState['commandState']
  finishReplace?: VimKeyboardState['finishReplace']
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
  | 'focus-borrow'
  | 'search-jump'
  | 'history'
  | 'select-all'
  | 'selection-command'
  | 'text-read'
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
 * choosing commit flags, clearing owners and changing modes themselves. These policies deliberately
 * differ: search borrows the current mode, text edits preserve selection, and history retreats the
 * Replace caret. Text edits, navigation, view changes, history and select-all end character Visual
 * mode; search, a borrowed focus, a text read, a strikethrough toggle and a fold command keep it with
 * its range. A text read (asking Claude about the node, PRODUCT §28.1) commits Insert and Replace edits
 * so the store holds the text, and keeps every mode.
 * None captures an Insert change for dot-repeat (PRODUCT §20.2.5/6/19).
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
      if (mode === 'replace') {
        vim.finishReplace?.(input, 'preserve-selection')
        vim.setMode('normal')
      }
      clearCommandAssembly(vim.commandState)
      leaveCharacterVisual(vim, input, 'start')
      return
    case 'navigation':
      if (input !== undefined) vim.finishInsert?.(input)
      leaveCommandAssembly(vim)
      leaveCharacterVisual(vim, input, 'active-end')
      if (vim.mode === 'replace') {
        vim.finishReplace?.(input)
        vim.setMode('normal')
      }
      return
    case 'view-change':
      if (input !== undefined) {
        vim.finishInsert?.(input)
        if (mode === 'replace') vim.finishReplace?.(input)
      }
      clearCommandAssembly(vim.commandState)
      leaveCharacterVisual(vim, input, 'active-end')
      if (mode === 'replace' || mode === 'visual-node') {
        vim.nodeVisual?.exit()
        vim.setMode('normal')
      }
      return
    case 'search-open':
    case 'focus-borrow':
      if (reason === 'search-open' && mode === 'replace') vim.finishReplace?.(input, 'preserve-selection')
      if (mode === 'visual') clearPending(vim.commandState)
      else clearCommandAssembly(vim.commandState)
      return
    case 'search-jump':
      if (input !== undefined) {
        vim.finishInsert?.(input)
        vim.finishReplace?.(input, 'preserve-selection')
      }
      return
    case 'history':
      if (mode === 'replace') {
        vim.finishReplace?.(input, 'history')
        vim.setMode('normal')
      } else if (mode === 'insert' && input !== undefined) vim.finishInsert?.(input)
      leaveCommandAssembly(vim)
      leaveCharacterVisual(vim, input, 'active-end')
      return
    case 'select-all':
      if (mode === 'replace') {
        vim.finishReplace?.(input, 'preserve-selection')
        vim.setMode('normal')
      }
      leaveCommandAssembly(vim)
      // The whole text is selected right after, so no block is drawn in between.
      leaveCharacterVisual(vim, undefined, 'active-end')
      return
    case 'selection-command':
      if (mode === 'replace') {
        vim.finishReplace?.(input, 'preserve-selection')
        vim.setMode('normal')
      }
      leaveCommandAssembly(vim)
      return
    case 'text-read':
      if (input !== undefined) vim.finishInsert?.(input)
      if (mode === 'replace') vim.finishReplace?.(input, 'text-read')
      if (mode === 'visual' || mode === 'visual-node') clearPending(vim.commandState)
      else clearCommandAssembly(vim.commandState)
      return
    case 'command':
      leaveCommandAssembly(vim)
  }
}

interface PointerSession {
  session: VimEditSessionState
  commandState: VimCommandState
  getMode(): VimMode
  changeVimMode(mode: VimMode): void
  finishVimInsert(input: HTMLElement): void
  finishVimReplace: FinishReplace
}

/** DOM adapters supply focus facts; this module owns their effect on the editing session. */
export function finishVimBlur(
  deps: PointerSession,
  nodeId: string,
  input: HTMLElement | undefined,
  focus: { verticalArrival: boolean; windowFocused: boolean; returnsToSelection?: boolean },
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
  deps.finishVimReplace()
  if (deps.getMode() === 'replace' && !continueReplaceClickAfterBlur(session, focus.windowFocused))
    deps.changeVimMode('normal')
}

/** Resolve a text press before native selection changes, without committing another node into this input. */
export function prepareVimPointerPress(
  deps: PointerSession,
  nodeId: string,
  input: HTMLElement,
  press: { button: number; detail: number; contextMenu: boolean },
): void {
  deps.finishVimInsert(input)
  const replacement = deps.session.replace
  if (replacement === undefined || replacement.nodeId === nodeId)
    deps.finishVimReplace(input, press.button === 2 || press.detail >= 2 ? 'preserve-selection' : 'interruption')
  else if (press.button === 0 && !press.contextMenu) deps.finishVimReplace(undefined, 'preserve-selection')

  takeReplaceClick(deps.session)
  if (deps.getMode() === 'replace' && press.button === 0 && !press.contextMenu)
    beginReplaceClick(deps.session, press.detail)
  clearCommandAssembly(deps.commandState)
  // A primary press replaces the selection, so it ends character Visual mode; an ordinary press
  // then follows its own selection (PRODUCT §20.2.6). A secondary press keeps the selection for the
  // context menu, as Vim's popup menu keeps a selection it was opened on.
  if (deps.getMode() === 'visual' && press.button === 0 && !press.contextMenu) deps.changeVimMode('normal')
}

export function startVimReplace(
  store: EditorStore,
  session: VimEditSessionState,
  draft: Omit<VimReplaceSession, 'typed'>,
): void {
  if (store.isPersistenceLocked()) return
  beginReplaceSession(session, draft)
  store.interruptPendingClipboardEdits(draft.nodeId)
}

/** An interruption can commit the draft while leaving Replace active in the editor. */
export function resumeVimReplace(
  store: EditorStore,
  session: VimEditSessionState,
  nodeId: string,
  input: HTMLElement,
): void {
  if (session.replace !== undefined || session.replaceGesture.kind !== 'idle') return
  startVimReplace(store, session, { nodeId, baseline: nodeText(input), position: getCaret(input) })
}

export function finishReplaceSession(
  deps: {
    store: EditorStore
    session: VimEditSessionState
    commandState: VimCommandState
    readAuthority: () => Authority
    applyCaretState: ApplyCaretState
  },
  input?: HTMLElement,
  reason: VimReplaceFinish = 'interruption',
): boolean {
  const { store, session: sessionState, commandState, readAuthority, applyCaretState } = deps
  // Asking about the text does not consume the word waiting for its first replacement key.
  const draft = sessionState.replace
  if (reason === 'text-read' && draft?.selectionEnd !== undefined && draft.typed === '') return false

  const finish = reason === 'escape' ? 'escape' : 'interruption'
  if (store.isPersistenceLocked()) {
    if (sessionState.replace !== undefined) sessionState.replace.deferredFinish ??= finish
    return false
  }
  const typedSession = takeReplaceSession(sessionState)
  if (typedSession === undefined) return false
  const once = resolveReplaceCommit(typedSession)
  if (once === undefined) return false
  // Only Escape completes a counted `R` with its repetitions, as in Vim.
  const session =
    (typedSession.deferredFinish ?? finish) === 'escape' ? countedReplaceSession(typedSession) : typedSession
  const commit = resolveReplaceCommit(session)!
  const { finalText, replacedStart, replacedEnd, rawCursor } = commit
  if (!store.replaceTextRange(session.nodeId, replacedStart, replacedEnd, session.typed)) {
    typedSession.deferredFinish ??= finish
    sessionState.replace = typedSession
    return false
  }
  const count = session === typedSession ? 1 : (typedSession.count ?? 1)
  recordRepeatChange(commandState, {
    kind: 'overwrite',
    text: typedSession.typed,
    replaced: characterBoundaries(typedSession.baseline.slice(once.replacedStart, once.replacedEnd)).length - 1,
    // A Replace always records its count, so a count before `.` replaces it; a Visual put has none.
    count,
  })
  // A delayed write commits the draft without moving the caret after the session already ended.
  if (typedSession.deferredFinish !== undefined) return true
  const state = store.getSnapshot()
  // A locked draft can be saved later, after navigation has focused a different editor.
  const focusedNodeId = state.status === 'ready' ? state.focus?.nodeId : undefined
  if (input === undefined && focusedNodeId !== undefined && focusedNodeId !== session.nodeId) return true
  const hasAttachment =
    state.status === 'ready' && requireNode(state.document, session.nodeId).node.attachment !== undefined
  const prior =
    readAuthority().nodeId === session.nodeId ? readAuthority().caret : { cursor: rawCursor, imageActive: false }
  const retreatCursor = reason === 'escape' || reason === 'history'
  const committedCursor = retreatCursor ? Math.max(0, rawCursor - 1) : rawCursor
  const next = editCaretTransition(prior, committedCursor, finalText.length, hasAttachment)
  // A command-driven commit must not rewrite the DOM: the visible text already equals the
  // committed text, and the user's selection is what the command is about to act on.
  const preserveDomSelection = reason === 'preserve-selection' || reason === 'text-read'
  if (input !== undefined && !preserveDomSelection) {
    setEditableText(input, finalText)
  }
  applyCaretState(
    session.nodeId,
    next,
    false,
    preserveDomSelection ? 'preserve-selection' : input === undefined ? 'after-edit' : 'immediate',
  )
  return true
}

// The store invokes this before it captures a quit save and again after that save completes, so
// a pending Replace buffer is committed into the document and persisted by the quit flush rather
// than dying with the renderer. The commit path is the same one blur uses: no DOM rewrite (the
// visible text already equals the committed text), no Escape-style caret retreat, and a return to
// Normal mode so a failed quit leaves the editor in a consistent state. The session is consumed
// before the commit, so repeated invocations are no-ops; the returned flag tells the flush to run
// another pass when this call committed an edit.
export function finishPendingEditSessions(deps: {
  session: VimEditSessionState
  finishVimReplace: FinishReplace
  getMode: () => VimMode
  changeVimMode: (mode: VimMode) => void
}): boolean {
  const { session, finishVimReplace, getMode, changeVimMode } = deps
  // Shutdown ends either kind of Insert without recording it (PRODUCT §20.2.19).
  takeInsertSession(session)
  const committed = finishVimReplace()
  if (getMode() === 'replace') changeVimMode('normal')
  return committed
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
    finishVimReplace: FinishReplace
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
    finishVimReplace,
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
  // keeps focus: Insert bookkeeping finishes, a pending replacement commits as one edit without
  // rewriting the visible text, and Visual ranges and an unfinished command clear.
  if (input !== undefined) finishVimInsert(input)
  finishVimReplace(input, 'preserve-selection')
  clearCommandAssembly(commandState)
  setNodeVisualSelection(undefined)
  const caret = readAuthority().nodeId === node.id ? readAuthority().caret : undefined
  const cursor =
    caret?.imageActive === true ? node.text.length : input === undefined ? (state.focus?.cursor ?? 0) : getCaret(input)
  applyCaretState(node.id, { cursor, imageActive: false }, false, 'preserve-selection')
  changeVimMode('insert')
}
