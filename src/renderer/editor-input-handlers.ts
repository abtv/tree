import type { KeyboardEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import type { TreeNode } from '../domain/document'
import type { EditorContextMenuCommand } from '../shared/ipc'
import { quitTree, toggleSelectedFold } from './application-commands'
import { editCaretTransition } from './vim-caret-transition'
import { clearCommandAssembly, clearPending, discardUnfinishedCommand, setVisualRange } from './vim-command-state'
import {
  getCaret,
  getSelectionRange,
  nodeText,
  readEditableContent,
  selectAll,
  setEditableText,
  setSelectionRange,
} from './editor-dom'
import { characterStart } from '../domain/text-characters'
import { handleVimKey, handleVimNumberKey } from './vim-keyboard-handler'
import { aliasVimKeyEvent, isNeutralKeydown } from './vim-key-aliases'
import { normalLineCursor } from './vim-editing'
import type { VimKeyboardState } from './vim-keyboard-types'
import { APPLE_SHORTCUTS, isMappedPrimaryKey, type ShortcutProfile } from './shortcut-profile'
import { prepareVimCommand, type VimTextCommandState } from './vim-session-finish'

export type {
  VimFindCommand,
  VimKeyboardState,
  VimPendingCommand,
  VimRegister,
  VimRepeatChange,
  VimStructuralChange,
  VimTextChange,
  VimViewportMotion,
} from './vim-keyboard-types'

function selectEditorText(
  input: HTMLElement,
  nodeId: string,
  vim?: VimTextCommandState,
  setSelectAllNodeId?: (nodeId: string) => void,
): void {
  if (vim?.mode === 'insert') vim.finishInsert?.(input)
  prepareVimCommand(vim, 'select-all', input)
  const text = nodeText(input)
  if (vim?.mode === 'normal' && text.length > 0) {
    // In Vim, selecting everything is a Visual selection: character Visual mode over the whole text,
    // so Visual commands act on it and Escape returns to Normal mode (PRODUCT §20.2.6).
    setVisualRange(vim.commandState, nodeId, 0, characterStart(text, text.length - 1), true)
    vim.setMode('visual')
    setSelectionRange(input, 0, text.length)
    return
  }
  selectAll(input)
  globalThis.queueMicrotask(() => {
    setSelectAllNodeId?.(nodeId)
    input.classList.add('select-all')
  })
}

export function executeEditorContextMenuCommand(
  command: EditorContextMenuCommand,
  store: EditorStore,
  node: TreeNode,
  input: HTMLElement,
  vim?: VimTextCommandState,
  setSelectAllNodeId?: (nodeId: string) => void,
): void {
  const selection = getSelectionRange(input)
  if (command === 'selectAll') {
    selectEditorText(input, node.id, vim, setSelectAllNodeId)
    return
  }
  if (command === 'copy' && selection.start !== selection.end) {
    void store.copy(node.id, selection.start, selection.end).catch((error: unknown) => store.reportError(error))
  } else if (command === 'cut' && selection.start !== selection.end) {
    prepareVimCommand(vim, 'text-edit', input)
    void store.cut(node.id, selection.start, selection.end).catch((error: unknown) => store.reportError(error))
  } else if (command === 'paste') {
    prepareVimCommand(vim, 'text-edit', input)
    const paste =
      !vim && selection.end > selection.start
        ? store.paste(node.id, selection.start, undefined, selection.end)
        : store.paste(node.id, getCaret(input))
    void paste.catch((error: unknown) => store.reportError(error))
  }
}

export interface EditorKeyboardHandlerDependencies {
  store: EditorStore
  standardActions?: boolean
  nativePaste?: boolean
  node: TreeNode
  isComposing: (input: HTMLElement) => boolean
  setSelectAllNodeId: (nodeId: string | undefined) => void
  onPreviewAttachment: (attachmentId: string) => void
  /** Shift the focused subtree while preserving the editor's current text selection. */
  shiftFocusedNode: (direction: 'in' | 'out', selection: { start: number; end: number }, cursor: number) => void
  /** Absent while Vim editing is disabled: every key then takes the standard editing path. */
  vim?: VimKeyboardState | undefined
  /** The platform's primary-modifier profile; Apple conventions when absent. */
  shortcuts?: ShortcutProfile
}

export function createEditorKeyDownHandler({
  store,
  standardActions = false,
  nativePaste = false,
  node,
  isComposing,
  setSelectAllNodeId,
  onPreviewAttachment,
  shiftFocusedNode,
  vim,
  shortcuts = APPLE_SHORTCUTS,
}: EditorKeyboardHandlerDependencies): (event: KeyboardEvent<HTMLElement>) => void {
  return (event): void => {
    // PRODUCT §20.2.27 suspends Vim handling during native text composition. The `composing` state is
    // set by `onCompositionStart`, but the keydown that begins composition can arrive before that
    // handler runs, so the browser's own flag on the native event is honored as well: a composing
    // key must not run a command, move the caret, or edit text. The optional read keeps the partial
    // key-event doubles used by other focused tests working. Chromium can instead report that first
    // keydown as `Process` or `Unidentified` (keyCode 229) with `isComposing` false, which the
    // neutral-key set in `vim-keyboard-handler.ts` covers; "ignores a keydown the native composition
    // flag marks as composing" and "clears a pending fold prefix through composition started by a
    // Process keydown" in `editor-input-handlers.test.ts` pin both shapes.
    if (isComposing(event.currentTarget) || event.nativeEvent?.isComposing) return
    const primary = shortcuts.isPrimary(event)
    const editing = vim === undefined || vim.mode === 'insert' || vim.mode === 'replace'
    if (
      (editing || primary || event.ctrlKey) &&
      !['Control', 'Meta', 'Alt'].includes(event.key) &&
      !isNeutralKeydown(event.key)
    )
      store.search.interruptNavigation()
    // Meta is only ever the primary modifier (Cmd); where it is not, the combination has no command.
    if (event.metaKey && !primary) return
    if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      const direction = event.shiftKey ? 'out' : 'in'
      const tabCursor = getCaret(event.currentTarget)
      if (direction === 'out') {
        const visualRange = vim?.mode === 'visual-node' ? vim.nodeVisual.selection() : undefined
        const anchorId = visualRange?.anchorId ?? node.id
        const focusId = visualRange?.focusId ?? node.id
        if (!store.canShiftNodeVisualOutWithinCurrentParent(anchorId, focusId)) {
          if (vim?.mode === 'normal' || vim?.mode === 'visual' || vim?.mode === 'visual-node')
            clearPending(vim.commandState)
          return
        }
      }
      if (vim?.mode === 'visual-node') {
        clearPending(vim.commandState)
        vim.nodeVisual.shift(direction, 1, true)
      } else {
        if (vim?.mode === 'replace') {
          vim.finishReplace(event.currentTarget, 'preserve-selection')
        }
        if (vim?.mode === 'normal' || vim?.mode === 'visual') clearPending(vim.commandState)
        const selection = getSelectionRange(event.currentTarget)
        if (vim !== undefined) {
          vim.shiftCurrentNode(node.id, direction, 1, selection, tabCursor, true)
          if (vim.mode === 'replace') {
            const inputText =
              event.currentTarget instanceof HTMLTextAreaElement
                ? event.currentTarget.value
                : readEditableContent(event.currentTarget).text
            vim.beginReplace(node.id, event.currentTarget, inputText, getCaret(event.currentTarget))
          }
        } else shiftFocusedNode(direction, selection, tabCursor)
      }
      return
    }
    if (
      vim?.mode === 'normal' &&
      event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      ['a', 'x'].includes(event.key.toLowerCase())
    ) {
      setSelectAllNodeId(undefined)
      event.currentTarget.classList.remove('select-all')
      handleVimNumberKey(event, store, node, vim)
      return
    }
    const selectingAll = primary && event.key.toLowerCase() === 'a'
    const copying = primary && event.key.toLowerCase() === 'c'
    const pasting = primary && event.key.toLowerCase() === 'v'
    // Browser paste supplies clipboard data without a second permission request. The paste handler
    // still owns the edit and resolves Vim sessions; Electron keeps its keydown-owned command.
    if (pasting && nativePaste) return
    if (!selectingAll && !copying && !pasting) {
      setSelectAllNodeId(undefined)
      event.currentTarget.classList.remove('select-all')
    }
    const cursor = getCaret(event.currentTarget)
    if (vim !== undefined && vim.mode === 'replace' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      if (event.key === 'Escape') {
        const committed = vim.finishReplace(event.currentTarget, 'escape')
        vim.setMode('normal')
        if (!committed) {
          const prior = vim.getCaretState(node.id, cursor, node.attachment !== undefined && cursor === node.text.length)
          vim.applyCaretState(
            node.id,
            editCaretTransition(prior, cursor, node.text.length, node.attachment !== undefined),
          )
        }
        store.endTextSession()
      } else if (!store.isPersistenceLocked()) vim.handleReplaceKey(event.currentTarget, event.key)
      return
    }
    if (
      vim !== undefined &&
      !event.metaKey &&
      !event.altKey &&
      vim.mode === 'normal' &&
      event.ctrlKey &&
      (event.key === 'd' || event.key === 'u')
    ) {
      event.preventDefault()
      if (discardUnfinishedCommand(vim.commandState)) return
      vim.moveViewport(node.id, event.key === 'd' ? 'half-down' : 'half-up', cursor)
      return
    }
    if (
      vim !== undefined &&
      !event.metaKey &&
      !event.altKey &&
      vim.mode === 'normal' &&
      event.ctrlKey &&
      event.key.toLowerCase() === 'o'
    ) {
      event.preventDefault()
      if (discardUnfinishedCommand(vim.commandState)) return
      store.leave(cursor)
      vim.syncImageCaretToFocus()
      return
    }
    if (
      vim !== undefined &&
      !event.metaKey &&
      !event.altKey &&
      vim.mode === 'normal' &&
      event.ctrlKey &&
      event.key.toLowerCase() === 'r'
    ) {
      event.preventDefault()
      if (discardUnfinishedCommand(vim.commandState)) return
      store.redo(cursor)
      vim.syncImageCaretToFocus()
      return
    }
    /**
     * Any other Ctrl-modified key in a non-Insert Vim mode reaches here unhandled. It must not fall
     * through to native Chromium editing: the node stays contentEditable (or a non-readOnly textarea)
     * across every Vim mode, so an unblocked Ctrl combo can still trigger the browser's own undo/redo,
     * select-all, or macOS's Emacs-style caret and deletion bindings, bypassing the app's own command
     * and document model. Discards a pending command for the same reason the explicit Ctrl+d/u/o/r
     * commands above do: a Ctrl-modified key can never be the awaited character. Excludes the bare
     * `Control` keydown itself — pressing the modifier alone fires that event with `ctrlKey` already
     * true, before the combined key arrives, and it must not discard a command a following Ctrl+d/u/o/r
     * press still needs to see pending. Where Ctrl is the primary modifier, its mapped application
     * commands continue to the command chain below (PRODUCT §1.5).
     */
    if (
      vim !== undefined &&
      !event.metaKey &&
      !event.altKey &&
      event.ctrlKey &&
      event.key !== 'Control' &&
      vim.mode !== 'insert' &&
      !(primary && isMappedPrimaryKey(event.key))
    ) {
      event.preventDefault()
      discardUnfinishedCommand(vim.commandState)
      return
    }
    if (vim !== undefined && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (vim.mode === 'insert' && event.key === 'Escape') {
        event.preventDefault()
        const input = event.currentTarget
        const copies = vim.finishInsert(input, 'escape')
        clearCommandAssembly(vim.commandState)
        vim.setMode('normal')
        let end = cursor
        let text = input instanceof HTMLTextAreaElement ? input.value : readEditableContent(input).text
        if (copies !== undefined && store.insertInTextSession(copies.nodeId, copies.position, copies.text)) {
          // The copies join the typing's undo step; the editor shows them before the caret is drawn.
          text = text.slice(0, copies.position) + copies.text + text.slice(copies.position)
          setEditableText(input, text)
          end = copies.position + copies.text.length
        }
        // As in Vim, Escape steps back one character but never onto the previous line.
        const retreat = end > 0 && text[end - 1] !== '\n' ? end - 1 : end
        const prior = vim.getCaretState(node.id, cursor, input.classList.contains('node-input-image-caret'))
        // Clamp to the last character before keeping the caret off a line break (`ab` + Enter + Escape).
        const caret =
          node.attachment !== undefined && retreat >= text.length
            ? retreat
            : normalLineCursor(text, Math.min(retreat, characterStart(text, text.length)))
        const next = editCaretTransition(prior, caret, text.length, node.attachment !== undefined)
        vim.applyCaretState(node.id, next)
        store.endTextSession()
        return
      }
      if (vim.mode !== 'insert') {
        const vimEvent = aliasVimKeyEvent(event, vim.mode, vim.commandState)
        if (vimEvent !== undefined && handleVimKey(vimEvent, store, node, vim, shortcuts)) return
        event.preventDefault()
        return
      }
    }
    if (selectingAll) {
      event.preventDefault()
      selectEditorText(event.currentTarget, node.id, vim, setSelectAllNodeId)
    } else if (copying) {
      const input = event.currentTarget
      const selection = getSelectionRange(input)
      if (selection.start !== selection.end) {
        event.preventDefault()
        void store.copy(node.id, selection.start, selection.end).catch((error: unknown) => store.reportError(error))
      } else if (
        vim?.mode === 'normal' &&
        node.attachment !== undefined &&
        !event.shiftKey &&
        !event.altKey &&
        !shortcuts.hasNonPrimaryCtrl(event) &&
        vim.getCaretState(node.id, cursor, input.classList.contains('node-input-image-caret')).imageActive
      ) {
        event.preventDefault()
        void store
          .copyVimContent({ kind: 'image', attachmentId: node.attachment.id })
          .catch((error: unknown) => store.reportError(error))
      }
    } else if (primary && event.key.toLowerCase() === 'v') {
      event.preventDefault()
      // A paste edits this node's text, so any session or command assembly describing the old text
      // must resolve before the store changes.
      prepareVimCommand(vim, 'text-edit', event.currentTarget)
      const selection = standardActions ? getSelectionRange(event.currentTarget) : undefined
      const paste =
        selection && selection.end > selection.start
          ? store.paste(node.id, selection.start, undefined, selection.end)
          : store.paste(node.id, getCaret(event.currentTarget))
      void paste.catch((error: unknown) => store.reportError(error))
    } else if (primary && event.key.toLowerCase() === 'x') {
      const selection = getSelectionRange(event.currentTarget)
      if (selection.start !== selection.end) {
        event.preventDefault()
        // A cut edits this node's text; resolve the session first and preserve the visible selection
        // so the cut removes exactly what the user selected.
        prepareVimCommand(vim, 'text-edit', event.currentTarget)
        void store.cut(node.id, selection.start, selection.end).catch((error: unknown) => store.reportError(error))
      }
    } else if (primary && !event.shiftKey && event.altKey && event.code === 'KeyP') {
      // Stops the pending Claude request in this node's list (`docs/PRODUCT.md` §28.3). Option changes `key`
      // (Option+P types π), so the physical key decides.
      event.preventDefault()
      store.cancelAgentRequest(node.id)
    } else if (primary && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'p') {
      // Asks Claude about this node (`docs/PRODUCT.md` §28.1); pending text edits commit first and the
      // editing mode stays. A held shortcut sends one request, not one per key repeat.
      // While the setting is off, nothing changes, including the editing session and a pending command.
      event.preventDefault()
      if (event.repeat || !store.canAskAgent()) return
      prepareVimCommand(vim, 'text-read', event.currentTarget)
      void store.evaluateWithAgent(node.id)
    } else if (primary && event.key === '.') {
      event.preventDefault()
      prepareVimCommand(vim, 'navigation', event.currentTarget)
      store.enter(cursor)
      vim?.syncImageCaretToFocus()
    } else if (primary && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'e') {
      // Toggles the selected node's own fold like `za`; this editor's node is the selected node.
      event.preventDefault()
      toggleSelectedFold(store, vim)
    } else if (primary && event.key === 'Enter') {
      // Every Cmd-modified Enter is claimed so it can never fall through to node creation; only the
      // plain Cmd+Enter toggles the strikethrough (PRODUCT §2.5) of the whole-node Visual range, or
      // else of this node. A pending Replace edit commits first without rewriting the DOM, so the
      // toggle's render cannot rewind the visible replacement; Insert stays active and the caret
      // stays where it is.
      event.preventDefault()
      if (event.shiftKey || event.altKey) return
      const range = vim?.mode === 'visual-node' ? vim.nodeVisual.selection() : undefined
      prepareVimCommand(vim, 'selection-command', event.currentTarget)
      const anchorId = range?.anchorId ?? node.id
      const focusId = range?.focusId ?? node.id
      const changed = store.toggleStrikethrough(anchorId, focusId)
      if (changed && vim?.mode === 'insert') vim.finishInsert(event.currentTarget)
    } else if (primary && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      if (node.attachment !== undefined) {
        onPreviewAttachment(node.attachment.id)
      }
    } else if (primary && event.key === ',') {
      event.preventDefault()
      prepareVimCommand(vim, 'navigation', event.currentTarget)
      store.leave(cursor)
      vim?.syncImageCaretToFocus()
    } else if (primary && event.key === 'Backspace') {
      if (standardActions) {
        if (event.altKey) event.preventDefault()
        return
      }
      // Cmd+Backspace and Shift+Cmd+Backspace delete the node (`docs/PRODUCT.md` §8.1). Every other Cmd-modified
      // Backspace is claimed too, so it cannot fall through to the plain Backspace of an empty node.
      event.preventDefault()
      if (event.altKey) return
      prepareVimCommand(vim, 'navigation', event.currentTarget)
      store.deleteSelected()
    } else if (primary && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      prepareVimCommand(vim, 'history', event.currentTarget)
      if (event.shiftKey) store.redo(cursor)
      else store.undo(cursor)
      vim?.syncImageCaretToFocus()
    } else if (primary && event.key.toLowerCase() === 'q') {
      event.preventDefault()
      void quitTree(store)
    } else if (primary && event.key === '0') event.preventDefault()
    else if (event.key === 'Backspace' && node.text === '') {
      event.preventDefault()
      if (standardActions && (node.children.length || node.attachment)) return
      // Removing the editor can skip blur. A refused removal leaves its recording intact.
      if (store.deleteEmptySelected() && vim?.mode === 'insert') vim.finishInsert(event.currentTarget)
    } else if (
      event.key === 'Backspace' &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      cursor === 0 &&
      getSelectionRange(event.currentTarget).end === 0
    ) {
      event.preventDefault()
      if (store.backspaceAtStart(cursor)) vim?.finishInsert(event.currentTarget)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (store.createSiblingOrFirstChild(cursor) && vim?.mode === 'insert') vim.finishInsert(event.currentTarget)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      store.moveSelection('up', cursor)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      store.moveSelection('down', cursor)
    } else if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'Home' ||
      event.key === 'End' ||
      event.key === 'PageUp' ||
      event.key === 'PageDown'
    ) {
      const selection = getSelectionRange(event.currentTarget)
      const moved =
        selection.start === selection.end &&
        ((event.key === 'ArrowLeft' && store.moveHorizontal('left', cursor)) ||
          (event.key === 'ArrowRight' && store.moveHorizontal('right', cursor)))
      if (moved) event.preventDefault()
      else store.endTextSession()
    } else if (
      shortcuts.platform === 'apple' &&
      event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      APPLE_CTRL_CARET_KEYS.has(event.key.toLowerCase())
    ) {
      // macOS moves the caret natively for these keys, so they end the session as an arrow key does.
      store.endTextSession()
    }
  }
}

/** The macOS text-system Ctrl bindings that move the caret: line edges, characters, lines and page. */
const APPLE_CTRL_CARET_KEYS: ReadonlySet<string> = new Set(['a', 'b', 'e', 'f', 'n', 'p', 'v'])
