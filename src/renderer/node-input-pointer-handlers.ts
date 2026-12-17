import { reconcileInsertFocus, replaceClickMoved, takeReplaceClick, type VimEditSessionState } from './vim-edit-session'
import {
  contextMenuCaret,
  getCaret,
  getSelectionRange,
  isCollapsedSelection,
  readEditableContent,
  setNormalCaret,
  setSelectionRange,
} from './editor-dom'
import { executeEditorContextMenuCommand } from './editor-input-handlers'
import {
  finishVimBlur,
  prepareVimCommand,
  prepareVimPointerPress,
  startVimReplace,
  type FinishReplace,
  type VimTextCommandState,
} from './vim-session-finish'
import type { NodeInputBindings } from './NodeInput'
import type { VimCommandState } from './vim-command-state'
import { pointerCaretTransition, type VimCaretState } from './vim-caret-transition'
import type { ClipboardEvent, FocusEvent, MouseEvent, SyntheticEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import type { TreeNode } from '../domain/document'
import type { VimMode } from './vim-editing'
import type { EditorServices } from '../application/editor-store-types'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'

interface PointerHandlerDeps {
  standardActions?: boolean
  store: EditorStore
  capturePasteClipboard?: ((data: DataTransfer) => EditorServices['readClipboard']) | undefined
  persistenceLocked: boolean
  commandState: VimCommandState
  session: VimEditSessionState
  vimTextCommandState: VimTextCommandState
  getMode: () => VimMode
  getInput: (nodeId: string) => HTMLElement | undefined
  readAuthority: () => { nodeId?: string; caret: VimCaretState }
  applyCaretState: (
    nodeId: string,
    caret: VimCaretState,
    fromFocus?: boolean,
    timing?: 'immediate' | 'after-edit' | 'preserve-selection',
  ) => void
  changeVimMode: (mode: VimMode) => void
  finishVimInsert: (input: HTMLElement) => void
  finishVimReplace: FinishReplace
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
    capturePasteClipboard,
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
      const windowFocused = document.hasFocus()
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
        windowFocused,
        // Temporary window/modal interruptions keep Visual endpoints, but still finish edit sessions.
        returnsToSelection:
          (event?.relatedTarget === null && !windowFocused) ||
          (event?.relatedTarget instanceof Element &&
            event.relatedTarget.closest('[data-editor-selection-return]') !== null),
      })
      store.endTextSession()
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (persistenceLocked) return
      event.preventDefault()
      const input = event.currentTarget
      if (window.treeApi.showEditorContextMenu === undefined) return
      let selection = getSelectionRange(input)
      // Row dragging suppresses the browser's default secondary press. In standard editing,
      // move the caret only when the menu opens outside the current selection (§13.2).
      if (deps.standardActions && (event.button === 2 || shortcuts.isContextMenuClick(event))) {
        const state = store.getSnapshot()
        const current = state.status === 'ready' && state.location.selectedNodeId === node.id
        const offset = contextMenuCaret(input, event.clientX, event.clientY, current ? selection : undefined)
        if (offset !== undefined) {
          store.endTextSession()
          setSelectAllNodeId(undefined)
          setSelectionRange(input, offset, offset)
        }
        input.focus({ preventScroll: true })
        selection = getSelectionRange(input)
      }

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
      if (snapshot.location.selectedNodeId !== node.id) store.selectNode(node.id, getCaret(event.currentTarget))
      else if (
        getMode() === 'normal' &&
        node.attachment !== undefined &&
        getCaret(event.currentTarget) === node.text.length
      )
        setNormalCaret(event.currentTarget, node.text.length)
    },
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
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
      if (event.button === 2) event.preventDefault()
      setSelectAllNodeId(undefined)
      getInput(node.id)?.classList.remove('select-all')
      store.endTextSession()
      prepareVimPointerPress(deps, node.id, event.currentTarget, {
        button: event.button,
        detail: event.detail,
        contextMenu: shortcuts.isContextMenuClick(event),
      })
    },
    onMouseUp: (event: MouseEvent<HTMLElement>) => {
      if (getMode() === 'replace') {
        // The release completes an ordinary text click: the replacement continues at the clicked
        // caret or double-clicked word as a new session. A dragged selection keeps its existing
        // interruption rule; a word selection stays visible until the first replacement key.
        const moved = replaceClickMoved(session)
        const gesture = session.replaceGesture
        if (!takeReplaceClick(session)) return
        const input = event.currentTarget
        const selection = getSelectionRange(input)
        const word = gesture.kind === 'idle' ? undefined : gesture.word
        const selectedWord =
          selection.start !== selection.end &&
          (word === 'unread' || (word?.start === selection.start && word.end === selection.end))
        // A drag that began elsewhere and was released over this input must not start its session.
        if (input.ownerDocument.activeElement !== input || (selection.start !== selection.end && !selectedWord)) {
          if (moved) changeVimMode('normal')
          return
        }
        const cursor = selectedWord ? selection.start : getCaret(input)
        applyCaretState(
          node.id,
          pointerCaretTransition(readAuthority().caret, cursor, node.text.length, node.attachment !== undefined),
          false,
          'preserve-selection',
        )
        const baseline = input instanceof HTMLTextAreaElement ? input.value : readEditableContent(input).text
        startVimReplace(store, session, {
          nodeId: node.id,
          baseline,
          position: cursor,
          ...(selectedWord ? { selectionEnd: selection.end } : {}),
        })
        return
      }
      if (getMode() !== 'normal') return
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
      prepareVimCommand(vimTextCommandState, 'text-edit', event.currentTarget)
      const source = capturePasteClipboard?.(event.clipboardData)
      const selection = deps.standardActions ? getSelectionRange(event.currentTarget) : undefined
      const paste =
        selection && selection.end > selection.start
          ? store.paste(node.id, selection.start, source, selection.end)
          : store.paste(node.id, getCaret(event.currentTarget), source)
      void paste.catch((error: unknown) => store.reportError(error))
    },
    onSelect: (event: SyntheticEvent<HTMLElement>) => {
      if (getMode() === 'normal') return
      const target = event.currentTarget
      if (target instanceof HTMLTextAreaElement) {
        if (target.selectionStart !== target.selectionEnd) store.endTextSession()
      } else if (!isCollapsedSelection()) store.endTextSession()
    },
  }
}
