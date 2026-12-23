import { reconcileInsertFocus, type VimEditSessionState } from './vim-edit-session'
import {
  contextMenuCaret,
  getCaret,
  getSelectionRange,
  hasMultiCharacterSelection,
  isCollapsedSelection,
  setNormalCaret,
  setSelectionRange,
  textCellAtPoint,
} from './editor-dom'
import { executeEditorContextMenuCommand } from './editor-input-handlers'
import { finishVimBlur, prepareVimPaste, prepareVimPointerPress, type VimTextCommandState } from './vim-session-finish'
import type { NodeInputBindings } from './NodeInput'
import type { VimCommandState } from './vim-command-state'
import { pointerCaretTransition, type VimCaretState } from './vim-caret-transition'
import type { ClipboardEvent, FocusEvent, MouseEvent, SyntheticEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import type { TreeNode } from '../domain/document'
import type { VimMode } from './vim-editing'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'

interface PointerHandlerDeps {
  standardActions?: boolean
  store: EditorStore
  persistenceLocked: boolean
  commandState: VimCommandState
  session: VimEditSessionState
  vimTextCommandState: VimTextCommandState
  getMode: () => VimMode
  getInput: (nodeId: string) => HTMLElement | undefined
  readAuthority: () => { nodeId?: string; caret: VimCaretState }
  /** Whether a held press owns the editor's selection until its release. */
  ownsSelection: (input: HTMLElement) => boolean
  applyCaretState: (
    nodeId: string,
    caret: VimCaretState,
    fromFocus?: boolean,
    timing?: 'immediate' | 'after-edit' | 'preserve-selection',
  ) => void
  changeVimMode: (mode: VimMode) => void
  finishVimInsert: (input: HTMLElement) => void
  setSelectAllNodeId: (nodeId: string | undefined) => void
  shortcuts?: ShortcutProfile | undefined
}

export function createPointerHandlers(
  deps: PointerHandlerDeps,
  node: TreeNode,
): Pick<
  NodeInputBindings,
  'onBlur' | 'onContextMenu' | 'onClick' | 'onCut' | 'onFocus' | 'onMouseDown' | 'onMouseUp' | 'onPaste' | 'onSelect'
> {
  const {
    store,
    persistenceLocked,
    commandState,
    session,
    vimTextCommandState,
    getMode,
    getInput,
    readAuthority,
    applyCaretState,
    changeVimMode,
    setSelectAllNodeId,
    shortcuts = APPLE_SHORTCUTS,
  } = deps
  const opensMenu = (event: MouseEvent<HTMLElement>): boolean =>
    event.button === 2 || shortcuts.isContextMenuClick(event)

  // The press of a menu click is suppressed, so the menu's node takes the focus and the caret here
  // (docs/PRODUCT.md §13.2).
  function placeMenuCaret(input: HTMLElement, x: number, y: number): void {
    const state = store.getSnapshot()
    const current = state.status === 'ready' && state.location.selectedNodeId === node.id
    const mode = getMode()
    const outside = contextMenuCaret(input, x, y, current ? getSelectionRange(input) : undefined)
    if (mode === 'insert') {
      if (outside !== undefined) {
        store.endTextSession()
        setSelectAllNodeId(undefined)
        setSelectionRange(input, outside, outside)
      }
      input.focus({ preventScroll: true })
      return
    }
    // A menu opened inside a selection keeps it with its Visual mode (docs/PRODUCT.md §20.2.6). A
    // whole-node range covers its node's whole text; the one-character Normal block is no selection.
    const selected =
      mode === 'visual-node' || (outside === undefined && (mode === 'visual' || hasMultiCharacterSelection(input)))
    if (current && selected) {
      input.focus({ preventScroll: true })
      return
    }

    const cursor = textCellAtPoint(input, x, y)
    if (mode !== 'normal') changeVimMode('normal')
    // A rich editor can report a temporary selection at zero while focus ends a composition
    // elsewhere. Give the focus request the clicked character before onFocus reads that selection.
    if (!current) store.selectNode(node.id, cursor)
    input.focus({ preventScroll: true })
    applyCaretState(
      node.id,
      pointerCaretTransition(readAuthority().caret, cursor, node.text.length, node.attachment !== undefined),
    )
  }

  return {
    onBlur: (event?: FocusEvent<HTMLElement>) => {
      // Temporary command surfaces borrow focus without ending the editor's mode/session.
      if (
        event?.relatedTarget instanceof Element &&
        event.relatedTarget.closest('.command-input-line, [data-editor-focus-borrow]')
      )
        return
      const input = getInput(node.id)
      setSelectAllNodeId(undefined)
      // A blur moves focus to a non-input control (a breadcrumb or enter-control click) or to
      // another node, so the command assembly that belongs to this node must clear with it.
      const goal = commandState.verticalGoal
      const snapshot = store.getSnapshot()
      const verticalArrival =
        event?.relatedTarget instanceof Element &&
        event.relatedTarget.matches('.node-input') &&
        goal !== undefined &&
        snapshot.status === 'ready' &&
        goal.nodeId !== node.id &&
        snapshot.location.selectedNodeId === goal.nodeId &&
        snapshot.focus.token === goal.focusToken
      finishVimBlur(deps, node.id, input, {
        verticalArrival,
        // Temporary window/modal interruptions keep Visual endpoints, but still finish edit sessions.
        returnsToSelection:
          (event?.relatedTarget === null && !document.hasFocus()) ||
          (event?.relatedTarget instanceof Element &&
            event.relatedTarget.closest('[data-editor-selection-return]') !== null),
      })
      // A command that moved the focus to a new node may already have opened that node's typing session.
      store.endTextSession(node.id)
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (persistenceLocked) return
      event.preventDefault()
      const input = event.currentTarget
      if (opensMenu(event)) placeMenuCaret(input, event.clientX, event.clientY)
      const selection = getSelectionRange(input)

      const request = {
        x: event.clientX,
        y: event.clientY,
        canCut: selection.start !== selection.end,
        canCopy: selection.start !== selection.end,
        canPaste: true,
        canSelectAll:
          input.textContent?.length !== 0 || (input instanceof HTMLTextAreaElement && input.value.length !== 0),
      }
      void window.treeApi
        .showEditorContextMenu(request)
        .then((command) =>
          executeEditorContextMenuCommand(
            command,
            store,
            node,
            input,
            deps.standardActions ? undefined : vimTextCommandState,
            setSelectAllNodeId,
          ),
        )
        .catch((error: unknown) => store.reportError(error))
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      const target = event.target
      const link = target instanceof Element ? target.closest('a[href]') : null
      if (link === null || !event.currentTarget.contains(link)) return
      event.preventDefault()
      if (shortcuts.isPrimary(event)) window.open(link.getAttribute('href')!, '_blank', 'noopener,noreferrer')
    },
    onCut: (event: ClipboardEvent<HTMLElement>) => {
      // A cut with nothing selected edits nothing, so it must not leave the boundary pending for later typing.
      const selection = getSelectionRange(event.currentTarget)
      if (selection.start !== selection.end) store.markNextTextEditStandalone()
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const snapshot = store.getSnapshot()
      // Placing a caret in a contenteditable focuses it before React re-renders this handler, so the
      // store's live selection, not the rendered prop, decides whether focus selects another node.
      if (snapshot.status !== 'ready') return
      reconcileInsertFocus(session, node.id)
      const input = event.currentTarget
      if (snapshot.location.selectedNodeId !== node.id) store.selectNode(node.id, getCaret(input))
      // A rich editor that gets the focus back can receive a native caret instead of its Normal block.
      // A held press owns the selection until its release, and a deliberate selection stays.
      else if (getMode() === 'normal' && !deps.ownsSelection(input) && !hasMultiCharacterSelection(input)) {
        const authority = readAuthority()
        setNormalCaret(input, authority.nodeId === node.id ? authority.caret.cursor : getCaret(input))
      }
    },
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      if (opensMenu(event)) event.preventDefault()
      else
        applyCaretState(
          node.id,
          pointerCaretTransition(
            readAuthority().caret,
            getCaret(event.currentTarget),
            node.text.length,
            node.attachment !== undefined,
          ),
          false,
          'preserve-selection',
        )
      setSelectAllNodeId(undefined)
      getInput(node.id)?.classList.remove('select-all')
      store.endTextSession()
      prepareVimPointerPress(deps, event.currentTarget, {
        button: event.button,
        contextMenu: shortcuts.isContextMenuClick(event),
      })
    },
    onMouseUp: (event: MouseEvent<HTMLElement>) => {
      if (getMode() !== 'normal' || opensMenu(event)) return
      applyCaretState(
        node.id,
        pointerCaretTransition(
          readAuthority().caret,
          getCaret(event.currentTarget),
          node.text.length,
          node.attachment !== undefined,
        ),
        false,
        'preserve-selection',
      )
    },
    onPaste: (event: ClipboardEvent<HTMLElement>) => {
      setSelectAllNodeId(undefined)
      event.preventDefault()
      const cursor = prepareVimPaste(vimTextCommandState, event.currentTarget)
      const selection = deps.standardActions ? getSelectionRange(event.currentTarget) : undefined
      const paste =
        selection && selection.end > selection.start
          ? store.paste(node.id, selection.start, undefined, selection.end)
          : store.paste(node.id, cursor)
      void paste.catch((error: unknown) => store.reportError(error))
    },
    onSelect: (event: SyntheticEvent<HTMLElement>) => {
      if (getMode() === 'normal') return
      // The event can arrive after `o` has moved the focus on, so it ends only a session of this node.
      const target = event.currentTarget
      if (target instanceof HTMLTextAreaElement) {
        if (target.selectionStart !== target.selectionEnd) store.endTextSession(node.id)
      } else if (!isCollapsedSelection()) store.endTextSession(node.id)
    },
  }
}
