import { createVimEditSessionState, registerSource, takeInsertSession } from './vim-edit-session'
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { EditorStore, FocusIntent, NodeVisualCommand } from '../application/editor-store'
import { requireNode, type TreeNode } from '../domain/document'
import type { NodeVisualSelection, PendingCaret, PendingVisualSelection } from './node-input-types'
import {
  captureFocusRestoration,
  collapseSelectionToAnchor,
  contextMenuCaret,
  hasMultiCharacterSelection,
  nodeText,
  getCaret,
  getPointerSelectionEndpoints,
  getSelectionEndpoints,
  getSelectionRange,
  hasAttachmentCharacter,
  isCollapsedSelection,
  markSelectedText,
  selectedLinkRange,
  setCaret,
  setNormalCaret,
  isSelectionWithin,
  setSelectionRange,
  textAreaOffsetAtPoint,
  textCellAtPoint,
  updateSelectedLinks,
} from './editor-dom'
import { createEditorKeyDownHandler } from './editor-input-handlers'
import type { VimTextCommandState } from './vim-session-finish'
import { freezeCaret, releaseCaret, type CaretFreeze, type NodeDragCaretFreeze } from './drag-caret-freeze'
import { normalCaretTarget } from './link-caret'
import {
  characterCaretTransition,
  normalCaretTransition,
  pointerCaretTransition,
  visualExitCaret,
} from './vim-caret-transition'
import { selectedSubtreeRowRange } from '../application/visible-rows'
import { revealInViewport } from './scroll-viewport'
import { createViewportReveal, type RevealedCaret } from './viewport-reveal'
import { moveViewportSelection } from './vim-viewport-motion'
import type { VimFoldCommand, VimRegister, VimStructuralChange, VimViewportMotion } from './vim-keyboard-types'
import {
  clearCommandAssembly,
  clearVisualRange,
  createVimCommandState,
  setVisualRange,
  type VimCommandState,
} from './vim-command-state'
import type { NodeInputBindings } from './NodeInput'
import type { VimMode } from './vim-editing'
import { focusCaretTransition, type VimCaretState } from './vim-caret-transition'
import { repeatStructural as replayStructural } from './vim-structural-repeat'
import * as nodeVisualCommands from './vim-node-visual-commands'
import * as sessionFinish from './vim-session-finish'
import { currentPendingCaretInput, normalCaretIsDrawn } from './caret-projection-rules'
import { CaretProjectionState, caretStateFor } from './caret-projection-state'
import { createVimKeyboardState } from './vim-keyboard-state'
import { createPointerHandlers } from './node-input-pointer-handlers'
import { createTextEditHandlers } from './node-input-text-handlers'
import { useCompletion } from './use-completion'
import { EditorComposition } from './editor-composition'
import { blockNativeEdits } from './native-edit-guard'
import type { CompletionPopupPresentation } from './CompletionPopup'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'
import {
  HeldPressOwner,
  type HeldPressEffect,
  type HeldPressFacts,
  type PressedNode,
  type ReleaseEvent,
} from './held-press'

/** How Vim editing was switched while a popup covered the editor whose selection it captured. */
interface CoveredEditor {
  /** What had the keyboard when the popup opened. The popup's return repeats the switches on a node editor. */
  editor: Element | null
  /** In order. A switch out of a mode that shows a block or a range collapses the selection. */
  switches: { enabled: boolean; collapse: boolean }[]
}

interface UseNodeInputBindingsOptions {
  standardActions?: boolean
  store: EditorStore
  focus?: FocusIntent | undefined
  onPreviewAttachment: (attachmentId: string) => void
  persistenceLocked?: boolean
  /**
   * Whether Vim editing is enabled. While it is disabled the renderer Vim mode stays `insert` and
   * keys bypass Vim interpretation entirely, so the editor behaves as a standard text editor.
   */
  vimEnabled: boolean
  vimMode?: VimMode
  setVimMode: (mode: VimMode) => void
  setImageCaretNodeId: (nodeId: string | undefined) => void
  nodeVisualSelection?: NodeVisualSelection | undefined
  setNodeVisualSelection: (selection: NodeVisualSelection | undefined) => void
  /**
   * Applies a Normal-mode fold key to the inline-expansion state. `EditorStore` owns that state, so
   * the keyboard handler dispatches the command here instead of touching it directly.
   */
  onFoldCommand: (command: VimFoldCommand, nodeId: string) => void
  /** The platform's primary-modifier profile; Apple conventions when absent. */
  shortcuts?: ShortcutProfile
}

export interface NodeInputBindingsResult {
  shiftFocusedNode(id: string, direction: 'in' | 'out', selection: { start: number; end: number }, cursor: number): void
  setSelectAllNodeId(id: string): void
  getSelectedEditor: () => HTMLElement | undefined
  /** The live caret of the selected node's editor. */
  readEditorCaret: () => number
  completionPopup: CompletionPopupPresentation | undefined
  acceptCompletion: (index: number) => void
  isEditorComposing: (target: EventTarget | null) => boolean
  vimTextCommandState: VimTextCommandState
  bindings: (node: TreeNode) => NodeInputBindings
  dragFreeze: NodeDragCaretFreeze
  /**
   * Resolves renderer-local Vim state for switching Vim editing on or off, then sets the mode the
   * switch lands in. The caller owns the enabled flag itself and must update it in the same batch.
   */
  setVimEditing: (enabled: boolean) => void
  /** Captures the focus and selection for a popup's return, which follows a switch of Vim editing meanwhile. */
  captureEditorReturn: (scope?: 'editor' | 'native') => () => void
}

export function useNodeInputBindings({
  standardActions = false,
  store,
  focus,
  onPreviewAttachment,
  persistenceLocked = false,
  vimEnabled,
  vimMode = 'insert',
  setVimMode,
  setImageCaretNodeId,
  nodeVisualSelection,
  setNodeVisualSelection,
  onFoldCommand,
  shortcuts = APPLE_SHORTCUTS,
}: UseNodeInputBindingsOptions): NodeInputBindingsResult {
  const inputs = useRef(new Map<string, HTMLElement>())
  const viewportReveal = useMemo(() => createViewportReveal(), [])
  const preserveViewport = useRef(false)
  const coveredEditor = useRef<CoveredEditor | undefined>(undefined)
  const initialFocusApplied = useRef(false)
  const normalCaretResizeObserver = useRef<ResizeObserver | undefined>(undefined)
  const caretProjection = useRef(new CaretProjectionState<HTMLElement>(focus, vimMode))
  const [composition] = useState(() => new EditorComposition())
  const [, requestProjectionCommit] = useReducer((revision: number) => revision + 1, 0)
  const [selectAllNodeId, setSelectAllNodeId] = useState<string>()
  // The pure owner instance is created once per mount and kept in a ref because its register and
  // pending session are intentionally mutable local editing state that must not trigger renders.
  // The handle reads and writes the owner's register at access time so the keyboard handler's
  // direct `register.current` writes stay in sync without re-creating the bindings callback.
  const vimSession = useRef(createVimEditSessionState())
  const registerHandle = useMemo(
    () => ({
      get current(): VimRegister {
        return vimSession.current.register
      },
      set current(value: VimRegister) {
        vimSession.current.register = value
      },
    }),
    [vimSession],
  )
  // The pending command, dot-repeat, find and Visual endpoints live in one
  // pure owner. The keyboard state exposes it through an access-time getter, so the handlers read
  // and write that owner and clear through its transitions; the getter reads the ref only when a
  // handler accesses it, not during render.
  const vimCommandState = useRef(createVimCommandState())

  useEffect(
    () =>
      store.registerAttachmentSources(() => {
        const repeat = vimCommandState.current.lastChange
        const source =
          repeat?.kind === 'structural-forest-put' || repeat?.kind === 'structural-visual' ? repeat.source : undefined
        return [registerSource(vimSession.current.register), source]
      }),
    [store],
  )
  const frozenCaret = useRef<CaretFreeze | undefined>(undefined)
  const frozenPointerListener = useRef<((event: PointerEvent) => void) | undefined>(undefined)
  // The primary pointer press held on the page. While it is held on a node editor, the native press
  // owns that editor's selection, so a Normal block caret drawn there by a focus or caret pass would
  // become the drag's anchor; the release draws it instead (docs/PRODUCT.md §20.2.6).
  const heldPress = useRef(new HeldPressOwner<HTMLElement>())
  const heldPressFacts = useMemo<HeldPressFacts<HTMLElement>>(
    () => ({
      mode: () => caretProjection.current.mode,
      editorContaining: (target) =>
        target instanceof Node
          ? [...inputs.current.values()].find((candidate) => candidate.contains(target))
          : undefined,
      hasFocus: (editor) => editor === document.activeElement,
      focusedEditor: () => {
        const active = document.activeElement
        return active instanceof HTMLElement && [...inputs.current.values()].includes(active) ? active : undefined
      },
      // Read before the native press moves the caret: a text area reports no drag direction.
      textAreaOffsetAt: (editor, point) =>
        editor instanceof HTMLTextAreaElement ? textAreaOffsetAtPoint(editor, point.x, point.y) : undefined,
      // Measured before the native press moves the caret to the boundary nearest the pointer.
      cellAt: (editor, point) => textCellAtPoint(editor, point.x, point.y),
      hasMultiCharacterSelection,
      isSelectionWithin,
      selectionEndpoints: getSelectionEndpoints,
      text: nodeText,
      node: (editor) => {
        const nodeId = [...inputs.current.entries()].find(([, candidate]) => candidate === editor)?.[0]
        const state = store.getSnapshot()
        if (nodeId === undefined || state.status !== 'ready') return undefined
        const target = requireNode(state.document, nodeId).node
        return { id: nodeId, text: target.text, image: target.attachment !== undefined }
      },
      pointerEndpoints: (editor, press) =>
        getPointerSelectionEndpoints(editor, {
          ...press.point,
          extending: press.extending,
          pressOffset: press.pressOffset,
        }),
      nativeAnchor: (editor, pressOffset) =>
        editor instanceof HTMLTextAreaElement
          ? (pressOffset ?? editor.selectionStart)
          : getSelectionEndpoints(editor).anchor,
      dragExtended: (editor) =>
        editor instanceof HTMLTextAreaElement ? editor.selectionStart !== editor.selectionEnd : !isCollapsedSelection(),
    }),
    [store],
  )

  function schedulePendingCaret(request: Omit<PendingCaret, 'normal' | 'revision' | 'focusToken'>): void {
    const projection = caretProjection.current
    projection.requestCaret(request, projection.focusToken)
  }

  function schedulePendingVisualSelection(pending: PendingVisualSelection): void {
    caretProjection.current.requestVisual(pending)
  }

  const scheduleCompletionCaret = useCallback((nodeId: string, cursor: number): void => {
    schedulePendingCaret({ nodeId, cursor, refocus: true })
  }, [])
  const completion = useCompletion(
    store,
    vimEnabled ? vimMode : 'insert',
    persistenceLocked,
    scheduleCompletionCaret,
    vimEnabled,
    composition,
    shortcuts,
  )
  const decorateCompletionBindings = completion.decorate

  // The one writer of the renderer Vim mode. Each Visual mode and its range end together, so every
  // transition out of `'visual'` or `'visual-node'` clears that range here (docs/PRODUCT.md §20.2.20).
  const changeVimMode = useCallback(
    (mode: VimMode): void => {
      if (mode !== 'visual') clearVisualRange(vimCommandState.current)
      if (mode !== 'visual-node') setNodeVisualSelection(undefined)
      caretProjection.current.changeMode(mode)
      setVimMode(mode)
    },
    [setVimMode, setNodeVisualSelection],
  )

  const clearFrozenPointerListener = useCallback((): void => {
    const listener = frozenPointerListener.current
    if (listener === undefined) return
    globalThis.removeEventListener('pointerup', listener)
    globalThis.removeEventListener('pointercancel', listener)
    frozenPointerListener.current = undefined
  }, [])

  const releaseFrozenCaret = useCallback(
    (pointerId?: number): void => {
      const freeze = releaseCaret(frozenCaret.current, pointerId)
      if (freeze === undefined) return
      frozenCaret.current = undefined
      clearFrozenPointerListener()
      const input = inputs.current.get(freeze.nodeId)
      if (input === undefined) return
      const state = store.getSnapshot()
      caretProjection.current.requestCaret(
        { nodeId: freeze.nodeId, cursor: freeze.caret.cursor, refocus: true, restoredCaret: freeze.caret },
        state.status === 'ready' ? state.focus?.token : undefined,
      )
      input.focus({ preventScroll: true })
      setCaret(input, freeze.caret.cursor)
      // Only a commit applies the request. Without one of its own the restoration would wait for the
      // next edit, then move the caret back behind the text typed since the release.
      requestProjectionCommit()
    },
    [clearFrozenPointerListener, store],
  )

  const applyCaretState = useCallback(
    (
      nodeId: string,
      caret: VimCaretState,
      fromFocus = false,
      timing: 'immediate' | 'after-edit' | 'preserve-selection' = 'immediate',
    ): void => {
      const state = store.getSnapshot()
      if (state.status === 'ready') {
        const normalize = caretProjection.current.mode === 'normal' ? normalCaretTransition : characterCaretTransition
        caret = normalize(caret, requireNode(state.document, nodeId).node.text)
      }
      const input = inputs.current.get(nodeId)
      caretProjection.current.placeCaret(nodeId, caret, {
        focusToken: state.status === 'ready' ? state.focus?.token : undefined,
        fromFocus: fromFocus && state.status === 'ready',
        defer: timing !== 'preserve-selection' && (timing === 'after-edit' || input === undefined),
        reveal: timing === 'after-edit',
      })
      setImageCaretNodeId(caret.imageActive ? nodeId : undefined)
      if (timing === 'preserve-selection') return
      if (timing !== 'after-edit' && input?.isConnected && !heldPress.current.ownsSelection(input))
        setNormalCaret(input, caret.cursor)
    },
    [store, setImageCaretNodeId],
  )

  // Outside Insert mode a composition still edits the text (docs/PRODUCT.md §20.2.27). It replaces the
  // selected text and leaves a native caret, so character Visual mode ends and Normal mode draws its
  // block. Whole-node Visual mode has no text selection to lose.
  const onCompositionFinished = useCallback(
    (nodeId: string, input: HTMLElement, changed: boolean): void => {
      const { mode, authority } = caretProjection.current
      if (mode === 'insert' || mode === 'visual-node') return
      if (mode === 'visual') changeVimMode('normal')
      // A press on another editor owns the caret before it finishes the composition here.
      if ((authority.nodeId ?? nodeId) !== nodeId) return
      const text = nodeText(input)
      const onImage = hasAttachmentCharacter(input) && (text === '' || (!changed && authority.caret.imageActive))
      applyCaretState(
        nodeId,
        onImage ? { ...authority.caret, imageActive: true } : { cursor: getCaret(input), imageActive: false },
      )
    },
    [applyCaretState, changeVimMode],
  )

  // The caret authority suspends the captured caret while a node drag freezes the text surface and
  // restores it when the frozen pointer is released, even if the release lands outside the list
  // (for example after Escape already ended the visual freeze).
  const beginFrozenCaret = useCallback(
    (nodeId: string, pointerId: number): void => {
      // The drag clears the text selection (PRODUCT §11), and character Visual mode cannot outlive
      // its selection, so it ends for Normal mode however the drag began (PRODUCT §20.2.8).
      // The range is read first, because leaving the mode clears it.
      const endsVisual = caretProjection.current.mode === 'visual'
      const { visualAnchor, visualFocus } = vimCommandState.current
      for (const effect of heldPress.current.dragBegan(heldPressFacts))
        if (effect.kind === 'leave-visual') changeVimMode('normal')
      if (caretProjection.current.mode === 'visual') changeVimMode('normal')
      const existing = frozenCaret.current
      if (existing !== undefined && existing.pointerId === pointerId) return
      if (existing !== undefined) {
        clearFrozenPointerListener()
        frozenCaret.current = undefined
      }
      const input = inputs.current.get(nodeId)
      if (input === undefined || document.activeElement !== input) {
        // A press on a row's blank area keeps another editor's focus (PRODUCT §20) until the hold
        // becomes a drag. The drag then finishes that editor's Insert session through its blur and
        // gives focus back, so a cancelled drag leaves the editor usable.
        const active = document.activeElement
        const activeId = [...inputs.current.entries()].find(([, candidate]) => candidate === active)?.[0]
        if (active instanceof HTMLElement && activeId !== undefined) {
          active.blur()
          active.focus({ preventScroll: true })
          // The drag clears the editor's Visual range as well: Normal mode draws its block at the
          // active Visual end, as Escape would.
          if (endsVisual && visualAnchor !== undefined && visualFocus !== undefined)
            applyCaretState(
              activeId,
              visualExitCaret(
                { anchor: visualAnchor, focus: visualFocus },
                'active-end',
                nodeText(active).length,
                hasAttachmentCharacter(active),
              ),
            )
        }
        return
      }
      caretProjection.current.invalidateCaret()
      const press = heldPress.current.state
      const text = press.kind === 'held' && press.text?.input === input ? press.text : undefined
      // Chromium moves the caret for a press inside a selection only at the release, so until then the
      // selection does not tell where the click lands.
      const selected = getSelectionRange(input)
      const pressedOffset =
        caretProjection.current.mode === 'insert' &&
        text !== undefined &&
        !text.extending &&
        selected.start !== selected.end
          ? contextMenuCaret(input, text.point.x, text.point.y, undefined)
          : undefined
      collapseSelectionToAnchor(input)
      // A press that names a character captures the caret its click would leave (PRODUCT §20.2.6); the
      // native caret is only the boundary nearest the pointer.
      const pressed = text?.pressCell === undefined ? undefined : heldPressFacts.node(input)
      const { caret } = caretProjection.current.authority
      const cursor = pressedOffset ?? getCaret(input)
      frozenCaret.current = freezeCaret(
        nodeId,
        pointerId,
        text?.pressCell === undefined || pressed === undefined
          ? // A Visual range can have left the image without a new published caret.
            { ...caret, cursor, imageActive: caret.imageActive && cursor === nodeText(input).length }
          : pointerCaretTransition(caret, text.pressCell, pressed.text.length, pressed.image),
      )
      const listener = (event: PointerEvent): void => {
        if (event.pointerId === pointerId) releaseFrozenCaret(pointerId)
      }
      frozenPointerListener.current = listener
      globalThis.addEventListener('pointerup', listener)
      globalThis.addEventListener('pointercancel', listener)
      input.blur()
    },
    [applyCaretState, changeVimMode, clearFrozenPointerListener, releaseFrozenCaret, heldPressFacts],
  )

  useEffect(
    () => () => {
      frozenCaret.current = undefined
      clearFrozenPointerListener()
    },
    [clearFrozenPointerListener],
  )

  const revealCaret = useCallback(
    (position?: { nodeId: string; cursor: number; image?: boolean }): void => {
      const projection = caretProjection.current
      const mode = projection.mode
      const nodeId = position?.nodeId ?? projection.authority.nodeId
      const caret =
        position === undefined
          ? projection.authority.caret
          : { cursor: position.cursor, imageActive: position.image === true }
      const state = store.getSnapshot()
      viewportReveal.cancel()
      if (nodeId === undefined || state.status !== 'ready') return
      const revision = projection.currentRevision
      const token = state.focus.token
      const isCurrent = (): boolean => {
        const current = store.getSnapshot()
        return (
          current.status === 'ready' &&
          current.focus.token === token &&
          projection.currentRevision === revision &&
          projection.mode === mode &&
          (mode !== 'visual' || position === undefined || vimCommandState.current.visualFocus === position.cursor)
        )
      }
      const input = (): HTMLElement | undefined => inputs.current.get(nodeId)
      // An image is shown with its whole node while that fits, and with its last text line when it cannot.
      if (caret.imageActive)
        viewportReveal.beginLine(input, caret.cursor, isCurrent, {
          rowIfFits: '.node-row, .current-parent',
          keepContext: true,
          attachment: true,
        })
      // Typing moves the Insert caret on, so its line is revealed once and not held through later layout.
      else viewportReveal.beginLine(input, caret.cursor, isCurrent, mode === 'insert' ? { once: true } : undefined)
    },
    [store, viewportReveal],
  )

  const syncImageCaretToFocus = useCallback((): void => {
    const state = store.getSnapshot()
    if (state.status !== 'ready') return
    const projection = caretProjection.current
    if (state.focus?.token === projection.syncedFocusToken) return
    const pending = projection.pendingCaret
    if (
      pending?.restoredCaret !== undefined &&
      currentPendingCaretInput(pending, state, projection.currentRevision, inputs.current.get(pending.nodeId)) !==
        undefined
    )
      return
    projection.consumeFocus(state.focus?.token)
    const target = requireNode(state.document, state.location.selectedNodeId).node
    const next = focusCaretTransition(
      projection.authority.caret,
      state.focus?.cursor ?? 0,
      target.text.length,
      target.attachment !== undefined,
      true,
    )
    applyCaretState(target.id, next)
  }, [store, applyCaretState])

  // Only the rows whose focus or highlight changes need new props. The handlers on every
  // other row must still act on the range that App most recently committed.
  const committedNodeSelection = useRef(nodeVisualSelection)
  useLayoutEffect(() => {
    committedNodeSelection.current = nodeVisualSelection
  }, [nodeVisualSelection])

  const moveNodeVisual = useCallback(
    (direction: 'up' | 'down' | 'first' | 'last', steps = 1): void => {
      nodeVisualCommands.moveNodeVisual(
        {
          store,
          nodeVisualSelection: committedNodeSelection.current,
          setNodeVisualSelection,
          syncImageCaretToFocus,
        },
        direction,
        steps,
      )
    },
    [store, setNodeVisualSelection, syncImageCaretToFocus],
  )

  const commandNodeVisual = useCallback(
    (command: NodeVisualCommand): void => {
      nodeVisualCommands.commandNodeVisual(
        {
          store,
          session: vimSession.current,
          commandState: vimCommandState.current,
          nodeVisualSelection: committedNodeSelection.current,
          changeVimMode,
          syncImageCaretToFocus,
        },
        command,
      )
    },
    [store, changeVimMode, syncImageCaretToFocus, vimSession, vimCommandState],
  )

  const verticalOperator = useCallback(
    (nodeId: string, operator: 'd' | 'y' | 'c', direction: 'down' | 'up'): void => {
      nodeVisualCommands.verticalOperator(
        {
          store,
          session: vimSession.current,
          commandState: vimCommandState.current,
          changeVimMode,
        },
        nodeId,
        operator,
        direction,
      )
    },
    [store, changeVimMode, vimSession, vimCommandState],
  )

  const shiftNodeVisual = useCallback(
    (direction: 'in' | 'out', confineOutdentToCurrentParent = false): void => {
      nodeVisualCommands.shiftNodeVisual(
        { store, commandState: vimCommandState.current, nodeVisualSelection: committedNodeSelection.current },
        direction,
        confineOutdentToCurrentParent,
      )
    },
    [store],
  )

  const shiftCurrentNode = useCallback(
    (
      nodeId: string,
      direction: 'in' | 'out',
      selection: { start: number; end: number },
      cursor?: number,
      confineOutdentToCurrentParent = false,
    ): void => {
      nodeVisualCommands.shiftCurrentNode(
        {
          store,
          session: vimSession.current,
          commandState: vimCommandState.current,
          schedulePendingVisualSelection,
        },
        nodeId,
        direction,
        selection,
        cursor,
        confineOutdentToCurrentParent,
      )
    },
    [store, vimSession],
  )

  const repeatStructural = useCallback(
    (change: VimStructuralChange, cursor: number, imageCaret: boolean): void => {
      replayStructural({ store, session: vimSession.current }, change, cursor, imageCaret)
    },
    [store, vimSession],
  )

  // A save before quitting ends either kind of Insert without recording it (docs/PRODUCT.md §20.2.19).
  useEffect(
    () =>
      store.registerInsertSessionEnd(() => {
        takeInsertSession(vimSession.current)
      }),
    [store],
  )

  const finishVimInsert = useCallback(
    (input: HTMLElement, completion?: 'escape'): void => {
      sessionFinish.finishInsertSession(
        {
          session: vimSession.current,
          commandState: vimCommandState.current,
          getInput: (id) => inputs.current.get(id),
        },
        input,
        completion,
      )
    },
    [vimSession, vimCommandState],
  )

  // The context-menu and native-paste paths resolve the same renderer-local session state as the
  // keyboard handler, but they run from bindings that do not hold the full `VimKeyboardState`.
  // Getters keep the mode and the command-state owner current across the async menu round trip.
  const vimTextCommandState = useMemo<VimTextCommandState>(
    () => ({
      get mode() {
        return caretProjection.current.mode
      },
      get commandState(): VimCommandState {
        return vimCommandState.current
      },
      finishInsert: finishVimInsert,
      register: registerHandle,
      getCaretState: (nodeId, cursor, imageActive) =>
        caretStateFor(caretProjection.current.authority, nodeId, cursor, imageActive),
      applyCaretState,
      revealCaret,
      setMode: changeVimMode,
    }),
    [finishVimInsert, changeVimMode, vimCommandState, registerHandle, applyCaretState, revealCaret],
  )

  const moveVimViewport = useCallback(
    (nodeId: string, motion: VimViewportMotion, cursor: number): void => {
      moveViewportSelection(
        {
          store,
          syncImageCaretToFocus,
          beforeSelect: (preserve) => {
            preserveViewport.current = preserve
          },
        },
        nodeId,
        motion,
        cursor,
      )
    },
    [store, syncImageCaretToFocus],
  )

  // Keyboard motion keeps context beyond the selected row; a pointer press on a visible row must not
  // move the content under the pointer (docs/PRODUCT.md §20.8).
  const pointerDriven = useRef(false)
  useEffect(() => viewportReveal.mount(), [viewportReveal])
  useEffect(() => {
    const onPointer = (): void => {
      pointerDriven.current = true
    }
    const onKey = (): void => {
      pointerDriven.current = false
    }
    document.addEventListener('pointerdown', onPointer, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [])

  // Rich fields and textareas stay natively editable in every Vim mode, so the browser's own editing
  // commands are rejected where the application owns every edit (docs/PRODUCT.md §20.2.27).
  useEffect(
    () => blockNativeEdits(document, () => (vimEnabled ? caretProjection.current.mode : 'insert'), composition.owns),
    [composition, vimEnabled],
  )

  // A Vim Insert session is one undo step however long the user pauses (docs/PRODUCT.md §10). Standard
  // editing also runs in the `insert` mode internally, so the hold needs Vim editing to be enabled.
  const holdsTextSession = vimEnabled && vimMode === 'insert'
  useLayoutEffect(() => {
    store.setTextSessionHeld(holdsTextSession)
  }, [store, holdsTextSession])

  useLayoutEffect(() => {
    // A ref can detach and reattach on the same render. Only retire a composition
    // whose element is gone after React has finished committing the input tree.
    composition.releaseDetached()
    const projection = caretProjection.current
    const changes = projection.beginCommit(focus, vimMode)
    // Whole-node Visual mode acts on its range, so it never outlives the focus on the range's active
    // end or a range of displayed siblings: a delayed level change can make its node the heading. A
    // path that did either without leaving the mode ends it here, before the focus pass draws the
    // caret (docs/PRODUCT.md §20.2.6).
    if (projection.mode === 'visual-node') {
      const current = store.getSnapshot()
      if (
        current.status === 'ready' &&
        (current.location.selectedNodeId !== nodeVisualSelection?.focusId ||
          selectedSubtreeRowRange(store.getVisibleRows(), nodeVisualSelection) === undefined)
      ) {
        clearCommandAssembly(vimCommandState.current)
        changeVimMode('normal')
      }
    }
    // One commit pipeline owns precedence: authority, mode, focus, Visual restoration,
    // pending placement, decoration, then completion. Unrelated commits skip focus/mode work.
    if (focus !== undefined && focus.token !== projection.syncedFocusToken) syncImageCaretToFocus()
    const focusedInput = focus === undefined ? undefined : inputs.current.get(focus.nodeId)
    // A node drag freezes its editor with the selection cleared (docs/PRODUCT.md §11); its release
    // restores the caret, so a mode change during the drag leaves the frozen editor alone.
    const frozen = focus !== undefined && frozenCaret.current?.nodeId === focus.nodeId
    // A text area keeps a selection of its own. A rich editor shares the document's, and writing that one
    // moves the keyboard into the editor, or takes the selection from a popup's field when the editor cannot
    // have the keyboard. Search and the command panel return to the editor they cover and repeat the switch
    // on the restored selection, and the notes that Archive covers get their caret with the focus when the
    // user returns to them. So the mode change leaves those rich editors alone. The image preview only
    // returns the focus, so its editor is written and the preview takes the keyboard back
    // (docs/PRODUCT.md §20.2.3).
    const awaitsReturn =
      focusedInput !== undefined &&
      !(focusedInput instanceof HTMLTextAreaElement) &&
      focusedInput.ownerDocument.activeElement !== focusedInput &&
      (coveredEditor.current?.editor === focusedInput || store.isArchiveOpen())
    if (changes.modeChanged && focusedInput !== undefined && !frozen && !awaitsReturn) {
      if (vimMode === 'normal') {
        // Cmd+A's deliberate selection survives the transition to Normal, and a held press keeps its own.
        if (!hasMultiCharacterSelection(focusedInput) && !heldPress.current.ownsSelection(focusedInput))
          setNormalCaret(focusedInput, getCaret(focusedInput))
      } else if (vimMode === 'insert') setCaret(focusedInput, getCaret(focusedInput))
    }

    if (changes.focusChanged && focus !== undefined) {
      const work = projection.captureFocusWork()
      // Capture the policy once per focus token; later input must not reinterpret its deferred pass.
      const keepContext = !pointerDriven.current
      const preserve = preserveViewport.current
      preserveViewport.current = false
      pointerDriven.current = false
      const restoring = !initialFocusApplied.current && store.getRestoredSelectedRowTop() !== undefined
      initialFocusApplied.current = true
      const origin = store.getSnapshot()
      const isCurrent = (): boolean => {
        const state = store.getSnapshot()
        return state.status === 'ready' && state.focus?.token === focus.token
      }
      const isCurrentLine = (): boolean => {
        const state = store.getSnapshot()
        return (
          state.status === 'ready' &&
          origin.status === 'ready' &&
          state.document === origin.document &&
          state.focus.token === focus.token &&
          projection.isCurrentFocusWork(work)
        )
      }
      if (!viewportReveal.hasLine()) viewportReveal.cancel()
      let caretPlaced = false
      // The caret this focus draws. Typing moves the editing caret on, so its own selection is read once placed.
      const revealedCaret = (): RevealedCaret | undefined => {
        const input = inputs.current.get(focus.nodeId)
        const mode = projection.mode
        if (input === undefined || mode === 'visual-node') return undefined
        const authority = projection.authority
        if (mode === 'normal' && authority.nodeId === focus.nodeId)
          return { input, cursor: authority.caret.cursor, attachment: authority.caret.imageActive }
        // A restored Visual range is always written forward, so its active end is not the native focus.
        const range = vimCommandState.current
        if (mode === 'visual' && range.visualNodeId === focus.nodeId && range.visualFocus !== undefined) {
          const attachment = hasAttachmentCharacter(input) && range.visualFocus === nodeText(input).length
          return { input, cursor: range.visualFocus, attachment }
        }
        if (mode === 'normal' || !caretPlaced) return { input, cursor: focus.cursor, attachment: false }
        // A plain editor keeps its selection without the keyboard focus. A rich one reports none to follow
        // there, so its start keeps the priority.
        if (input !== document.activeElement && !(input instanceof HTMLTextAreaElement)) return undefined
        return { input, cursor: getSelectionEndpoints(input).focus, attachment: false }
      }
      const applyFocus = (firstPass = false): void => {
        const input = inputs.current.get(focus.nodeId)
        if (input === undefined) return
        // Suppress native scrolling; the reveal policy decides how far to scroll.
        input.focus({ preventScroll: true })
        const row = input.closest('.node-row') ?? input
        if (preserve) {
          if (firstPass) viewportReveal.holdDuringKeyScroll(row, isCurrent)
        } else {
          if (firstPass && focus.revealLine === 'history') {
            const attachment = hasAttachmentCharacter(input) && focus.cursor === nodeText(input).length
            viewportReveal.beginLine(() => inputs.current.get(focus.nodeId), focus.cursor, isCurrentLine, {
              rowIfFits: '.node-row, .current-parent',
              keepContext,
              attachment,
            })
          } else if (firstPass && focus.revealLine === true) {
            const destination = () => inputs.current.get(focus.nodeId)
            // A Search result on its match reveals the caret line, and still leaves a visible row in place.
            viewportReveal.beginLine(destination, focus.cursor, isCurrentLine, {
              rowIfFits: '.node-row',
              keepContext: keepContext && focus.revealOnlyIfNeeded !== true,
            })
          } else if (firstPass && focus.returnRowTop !== undefined)
            viewportReveal.beginAt(row, focus.returnRowTop, isCurrent)
          else if (viewportReveal.hasLine()) viewportReveal.correct()
          else if (restoring) {
            // Session restoration owns startup alignment and its asynchronous geometry until input.
            if (firstPass) revealInViewport(row, keepContext)
          } else if (firstPass) {
            // A press reveals the line it clicked. Every other focus keeps its caret in view.
            const caret = keepContext ? revealedCaret : undefined
            viewportReveal.begin(row, keepContext && focus.revealOnlyIfNeeded !== true, isCurrent, caret)
          } else viewportReveal.correct()
        }
        if (projection.mode === 'normal') {
          // Vertical navigation can resolve an image while focus carries the originating text column.
          const authority = projection.authority
          const cursor = authority.nodeId === focus.nodeId ? authority.caret.cursor : focus.cursor
          const target = normalCaretTarget(nodeText(input), cursor, hasAttachmentCharacter(input))
          // A press that moved focus here owns the selection; its release draws the block.
          if (!normalCaretIsDrawn(input, target) && !heldPress.current.ownsSelection(input))
            setNormalCaret(input, cursor)
        } else setCaret(input, focus.cursor)
        caretPlaced = true
      }
      applyFocus(true)
      queueMicrotask(() => {
        if (projection.isCurrentFocusWork(work)) applyFocus()
      })
    }

    const visual = projection.takeVisual()
    if (visual !== undefined) {
      const input = inputs.current.get(visual.nodeId)
      if (input !== undefined) setSelectionRange(input, visual.start, visual.end)
    } else if (changes.focusChanged && focus !== undefined && projection.mode === 'visual') {
      // The focus pass collapsed the selection. Only a command that asked to restore its range keeps
      // the mode; anything else that moved the focus, such as a paste that finished late, ends it.
      changeVimMode('normal')
      const { nodeId, caret } = projection.authority
      if (nodeId === focus.nodeId) applyCaretState(nodeId, caret)
    }

    const pending = projection.takeCaret()
    if (pending !== undefined) {
      const state = store.getSnapshot()
      const registeredInput = inputs.current.get(pending.nodeId)
      const input = currentPendingCaretInput(pending, state, projection.currentRevision, registeredInput)
      if (input !== undefined) {
        if (pending.refocus === true && input.ownerDocument.activeElement !== input)
          input.focus({ preventScroll: pending.retainedSelection !== undefined })
        if (pending.restoredCaret !== undefined) {
          const restored =
            vimMode === 'normal' ? normalCaretTransition(pending.restoredCaret, nodeText(input)) : pending.restoredCaret
          projection.restoreDrag(pending.nodeId, restored, state.status === 'ready' ? state.focus?.token : undefined)
          setImageCaretNodeId(restored.imageActive ? pending.nodeId : undefined)
          // A new press can end a drag whose release was lost; it then owns the selection until its release.
          if (vimMode !== 'normal') setCaret(input, pending.cursor)
          else if (!heldPress.current.ownsSelection(input)) setNormalCaret(input, restored.cursor)
        } else if (pending.retainedSelection !== undefined) {
          const { anchor, focus: selectionFocus } = pending.retainedSelection
          setSelectionRange(input, anchor, selectionFocus)
        } else if (pending.normal) {
          if (!heldPress.current.ownsSelection(input)) setNormalCaret(input, pending.cursor)
          // The edit can leave the caret on a line outside the content area (PRODUCT §20.8).
          if (pending.reveal) revealCaret()
        } else if (vimMode !== 'normal') {
          setCaret(input, pending.cursor)
          if (pending.reveal) revealCaret({ nodeId: pending.nodeId, cursor: pending.cursor })
        }
      }
    }

    // Character Visual mode never outlives its range or the node editor that owns it. A path that
    // reached another node, or lost the range, without leaving the mode ends it here, at the one
    // projection point, rather than showing Visual mode with nothing selected (docs/PRODUCT.md §20.2.6).
    const active = document.activeElement
    if (projection.mode === 'visual' && active instanceof HTMLElement) {
      const activeNodeId = [...inputs.current.entries()].find(([, candidate]) => candidate === active)?.[0]
      const range = vimCommandState.current
      if (activeNodeId !== undefined && (range.visualAnchor === undefined || range.visualNodeId !== activeNodeId))
        changeVimMode('normal')
    }

    // React can replace a class without emitting selectionchange.
    if (active instanceof HTMLElement && active.classList.contains('node-input')) markSelectedText(active)
    completion.reconcile()
  })

  useEffect(() => {
    const update = (): void => {
      const active = document.activeElement
      let links: { range: Range | undefined; hasHighlights: boolean } | undefined
      for (const input of inputs.current.values()) {
        if (input === active) markSelectedText(input)
        if (input instanceof HTMLTextAreaElement) continue
        // Only rich fields share the document selection. It can span several editors.
        links ??= {
          range: selectedLinkRange(),
          hasHighlights: document.getElementsByClassName('link-selected').length > 0,
        }
        if (links.range?.intersectsNode(input) || (links.hasHighlights && input.querySelector('a.link-selected')))
          updateSelectedLinks(input)
      }
    }
    // Chromium can paint the selection of a held press before it reports the change. The press or move
    // has already extended it when the next frame starts, so the marks fit that frame too.
    let frame: number | undefined
    const updateBeforePaint = (event: PointerEvent): void => {
      if (event.buttons !== 1) return
      frame ??= requestAnimationFrame(() => {
        frame = undefined
        update()
      })
    }
    document.addEventListener('selectionchange', update)
    // Blur does not always report a selection change, so refresh the link selection.
    document.addEventListener('focusout', update)
    document.addEventListener('pointerdown', updateBeforePaint, true)
    document.addEventListener('pointermove', updateBeforePaint, true)
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('focusout', update)
      document.removeEventListener('pointerdown', updateBeforePaint, true)
      document.removeEventListener('pointermove', updateBeforePaint, true)
    }
  }, [])

  useEffect(() => {
    const redraw = (input: HTMLElement): void => {
      if (input.ownerDocument.activeElement !== input || caretProjection.current.mode !== 'normal') return
      // A resize notification can arrive after a mode change; re-drawing the Normal block caret
      // must not discard a deliberate multi-character selection such as Cmd+A's select-all.
      if (hasMultiCharacterSelection(input)) return
      setNormalCaret(input, getCaret(input))
    }
    // While the primary button is held, the native press owns the selection: it places a collapsed
    // caret and extends it as the pointer drags. The block caret is itself a one-character native
    // selection, so a press on it would start a native text drag instead; collapse it before the
    // press is handled. Re-observing an input after a render reports it again, and redrawing the
    // block mid-press would replace the selection being extended, so the block is drawn again only
    // when the press ends.
    const owner = heldPress.current
    // In Normal mode the caret authority owns the block, so a selection the browser's drag grew
    // without a move, as its autoscroll can, gives way to the block on the authority's character.
    const redrawKeyboardBlock = (): void => {
      const authority = caretProjection.current.authority
      const input = authority.nodeId === undefined ? undefined : inputs.current.get(authority.nodeId)
      if (
        input === undefined ||
        input !== document.activeElement ||
        caretProjection.current.mode !== 'normal' ||
        !hasMultiCharacterSelection(input)
      )
        return
      setNormalCaret(input, authority.caret.cursor)
    }
    const pointerIdOf = (event: Event): number | undefined =>
      'pointerId' in event ? (event as PointerEvent).pointerId : undefined
    const onPress = (event: PointerEvent): void => {
      run(
        owner.press(
          {
            button: event.button,
            pointer: { id: event.pointerId, type: event.pointerType },
            isPrimary: event.isPrimary,
            metaKey: event.metaKey,
            ctrlKey: event.ctrlKey,
            altKey: event.altKey,
            shiftKey: event.shiftKey,
            point: { x: event.clientX, y: event.clientY },
            target: event.target,
          },
          heldPressFacts,
        ),
      )
    }
    // A double or triple click selects a word or a line natively, as Vim's do, so it leaves the
    // cell rule for the native selection.
    const onMouseDown = (event: MouseEvent): void => owner.multiClick(event.detail)
    // A Control-click opens a native menu that can swallow the release, so the press stops owning
    // the selection here; otherwise later keyboard motions would draw no block caret.
    const onContextMenu = (): void => run(owner.contextMenu(heldPressFacts))
    const onMove = (event: PointerEvent): void =>
      run(owner.move(event.pointerId, { x: event.clientX, y: event.clientY }, heldPressFacts))
    // The native press extends the selection after its move event, so the selection change, not the
    // move, is when a held native press has a new selection to follow. A cell press follows it too:
    // the first extension is when its anchor can be written safely.
    const onSelectionChange = (): void => run(owner.selectionChange(heldPressFacts))
    // A character the pointer chose becomes the caret, an explicit new caret intent.
    const placePointerCaret = (node: PressedNode, cursor: number, keepSelection: boolean): void => {
      const caret = pointerCaretTransition(
        caretProjection.current.authority.caret,
        cursor,
        node.text.length,
        node.image,
      )
      if (keepSelection) applyCaretState(node.id, caret, false, 'preserve-selection')
      else applyCaretState(node.id, caret)
    }
    // In Normal, character Visual and whole-node Visual mode a key typed while an ordinary press is
    // held on the focused editor gives up the press, whatever it was selecting, by cell or natively.
    // The key's command acts on what the press selected and keeps its own result: neither a later
    // move nor the release settles the press again, and the browser's drag, which goes on while the
    // button stays down, no longer changes the selection (PRODUCT §20.2.6).
    // A key typed while an ordinary press is held on the focused editor settles the press as its
    // release would, where the pointer was last seen. A still press is a click on the pressed
    // character, so the key acts there. A selection becomes the character Visual range, written
    // exactly first: the moving end of a cell press's drag can lag that range and a native press's
    // selection can have left a rich field, and a native command such as Cmd+C reads the native
    // selection.
    const onKeyDown = (event: KeyboardEvent): void => run(owner.keyDown(event.key, heldPressFacts))
    const onRelease = (event: Event): void =>
      run(
        owner.release(
          {
            type: event.type as ReleaseEvent['type'],
            pointerId: pointerIdOf(event),
            point: event instanceof MouseEvent ? { x: event.clientX, y: event.clientY } : undefined,
          },
          heldPressFacts,
        ),
      )
    // The page side of the owner's effects, in order. The two redraws and the whole-node Visual click
    // caret read the page after the writes before them, so they keep their guards here.
    function run(effects: readonly HeldPressEffect<HTMLElement>[]): void {
      for (const effect of effects) {
        switch (effect.kind) {
          case 'leave-visual':
            changeVimMode('normal')
            break
          case 'collapse':
            setCaret(effect.input, getCaret(effect.input))
            break
          case 'select':
            setSelectionRange(effect.input, effect.anchor, effect.focus)
            break
          case 'place-caret':
            placePointerCaret(effect.node, effect.cursor, effect.keepSelection)
            break
          case 'visual-range':
            setVisualRange(vimCommandState.current, effect.node.id, effect.anchor, effect.focus)
            break
          case 'change-mode':
            changeVimMode(effect.mode)
            break
          case 'end-node-visual':
            // A press that became a node drag blurred its editor first, so a reorder keeps the mode
            // (PRODUCT §20.2.6, §20.2.8).
            clearCommandAssembly(vimCommandState.current)
            changeVimMode('normal')
            break
          case 'click-caret': {
            // The caret replaces what the press selected, on the character under the pointer. Escape
            // draws the Normal block there, which the mode change that follows keeps; any other key
            // keeps the mode, which shows a caret.
            const { input, point } = effect.press
            const node = heldPressFacts.node(input)
            if (node !== undefined) placePointerCaret(node, textCellAtPoint(input, point.x, point.y), false)
            if (effect.collapse) setCaret(input, getCaret(input))
            break
          }
          case 'restore':
            setSelectionRange(effect.input, effect.anchor, effect.focus)
            break
          case 'redraw-authority-block':
            redrawKeyboardBlock()
            break
          case 'redraw-focused-block': {
            const input = document.activeElement
            if (input instanceof HTMLElement && [...inputs.current.values()].includes(input)) redraw(input)
            break
          }
        }
      }
    }
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('contextmenu', onContextMenu, true)
    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('keydown', onKeyDown, true)
    globalThis.addEventListener('pointermove', onMove, true)
    globalThis.addEventListener('pointerup', onRelease, true)
    globalThis.addEventListener('pointercancel', onRelease, true)
    // A release outside an inactive window never arrives, so losing focus also ends the press.
    globalThis.addEventListener('blur', onRelease)
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver((entries) => {
            if (owner.isHeld) return
            for (const entry of entries) redraw(entry.target as HTMLElement)
          })
    normalCaretResizeObserver.current = observer
    for (const input of inputs.current.values()) observer?.observe(input)
    return () => {
      observer?.disconnect()
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('contextmenu', onContextMenu, true)
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('keydown', onKeyDown, true)
      // The reset drops a held press without ending a Visual mode it followed. The application never
      // reruns this effect after mount: its dependencies are a constant shortcut profile, one store
      // and state setters. A dependency that can change while a button is held must keep the owner
      // across the rerun instead, since the new listeners lose no event.
      owner.reset()
      globalThis.removeEventListener('pointermove', onMove, true)
      globalThis.removeEventListener('pointerup', onRelease, true)
      globalThis.removeEventListener('pointercancel', onRelease, true)
      globalThis.removeEventListener('blur', onRelease)
      normalCaretResizeObserver.current = undefined
    }
  }, [applyCaretState, changeVimMode, heldPressFacts, shortcuts, store])

  const shiftFocusedNode = useCallback<NodeInputBindingsResult['shiftFocusedNode']>(
    (id, direction, selection, cursor) => {
      if (store.shiftNodeVisual(direction, id, id, cursor, true))
        schedulePendingVisualSelection({ nodeId: id, start: selection.start, end: selection.end })
    },
    [store],
  )

  const bindings = useCallback(
    (node: TreeNode): NodeInputBindings =>
      decorateCompletionBindings(node, {
        selectedAll: selectAllNodeId === node.id,
        disabled: persistenceLocked,
        inputRef: (input: HTMLElement | null) => {
          if (input === null) {
            const previous = inputs.current.get(node.id)
            if (previous instanceof HTMLTextAreaElement && previous.ownerDocument.activeElement === previous)
              caretProjection.current.retainInputSelection(node.id, previous, getSelectionEndpoints(previous))
            if (previous !== undefined) normalCaretResizeObserver.current?.unobserve(previous)
            inputs.current.delete(node.id)
          } else {
            inputs.current.set(node.id, input)
            normalCaretResizeObserver.current?.observe(input)
          }
        },
        // A deferred decoration can replace only this local field. Commit through the shared
        // caret pipeline as well so the replacement keeps focus and the native selection.
        onCompositionProjectionChange: requestProjectionCommit,
        ...createTextEditHandlers(
          {
            store,
            composition,
            schedulePendingCaret,
            requestProjectionCommit,
            commandState: vimCommandState.current,
            onCompositionFinished,
          },
          node,
        ),
        ...createPointerHandlers(
          {
            standardActions,
            store,
            persistenceLocked,
            commandState: vimCommandState.current,
            session: vimSession.current,
            vimTextCommandState,
            getMode: () => caretProjection.current.mode,
            getInput: (id) => inputs.current.get(id),
            readAuthority: () => caretProjection.current.authority,
            ownsSelection: (input) => heldPress.current.ownsSelection(input),
            applyCaretState,
            changeVimMode,
            finishVimInsert,
            setSelectAllNodeId,
            shortcuts,
          },
          node,
        ),
        onKeyDown: createEditorKeyDownHandler({
          standardActions,
          store,
          shortcuts,
          node,
          isComposing: composition.owns,
          setSelectAllNodeId,
          onPreviewAttachment,
          shiftFocusedNode: (direction, selection, cursor) => shiftFocusedNode(node.id, direction, selection, cursor),
          vim: !vimEnabled
            ? undefined
            : createVimKeyboardState(
                {
                  store,
                  getMode: () => caretProjection.current.mode,
                  registerHandle,
                  commandState: vimCommandState.current,
                  session: vimSession.current,
                  readAuthority: () => caretProjection.current.authority,
                  finishVimInsert,
                  applyCaretState,
                  moveVimViewport,
                  revealCaret,
                  syncImageCaretToFocus,
                  changeVimMode,
                  onPreviewAttachment,
                  schedulePendingCaret,
                  getNodeVisualSelection: () => committedNodeSelection.current,
                  setNodeVisualSelection,
                  moveNodeVisual,
                  commandNodeVisual,
                  shiftNodeVisual,
                  shiftCurrentNode,
                  verticalOperator,
                  repeatStructural,
                  onFoldCommand,
                },
                node,
              ),
        }),
      }),
    [
      decorateCompletionBindings,
      composition,
      onCompositionFinished,
      applyCaretState,
      commandNodeVisual,
      shiftNodeVisual,
      shiftCurrentNode,
      verticalOperator,
      finishVimInsert,
      moveVimViewport,
      revealCaret,
      moveNodeVisual,
      onPreviewAttachment,
      persistenceLocked,
      selectAllNodeId,
      shiftFocusedNode,
      standardActions,
      repeatStructural,
      onFoldCommand,
      registerHandle,
      setNodeVisualSelection,
      changeVimMode,
      syncImageCaretToFocus,
      store,
      vimEnabled,
      vimSession,
      vimCommandState,
      vimTextCommandState,
      shortcuts,
    ],
  )

  const setVimEditing = useCallback(
    (enabled: boolean): void => {
      const covered = coveredEditor.current
      if (covered !== undefined) {
        covered.switches.push({ enabled, collapse: caretProjection.current.mode !== 'insert' })
      }
      sessionFinish.switchVimEditing(
        {
          store,
          getInput: (id) => inputs.current.get(id),
          readAuthority: () => caretProjection.current.authority,
          changeVimMode,
          applyCaretState,
          finishVimInsert,
          commandState: vimCommandState.current,
        },
        enabled,
      )
    },
    [store, changeVimMode, applyCaretState, finishVimInsert],
  )

  // The menu can switch Vim editing while a popup covers the editor. The captured selection then belongs
  // to the old mode, so the return repeats the switches on it (docs/PRODUCT.md §20.2.3).
  const captureEditorReturn = useCallback(
    (scope: 'editor' | 'native' = 'editor'): (() => void) => {
      const editor = document.activeElement
      const restore = captureFocusRestoration(editor, scope)
      const covered: CoveredEditor = { editor, switches: [] }
      coveredEditor.current = covered
      return () => {
        if (coveredEditor.current === covered) coveredEditor.current = undefined
        restore()
        if (covered.switches.length === 0 || !(editor instanceof HTMLElement)) return
        if (document.activeElement !== editor || !editor.matches('.node-input')) return
        // Taking the switches out leaves a second call of this return with only the focus to restore.
        for (const { enabled, collapse } of covered.switches.splice(0)) {
          if (collapse) setCaret(editor, getCaret(editor))
          setVimEditing(enabled)
        }
      }
    },
    [setVimEditing],
  )

  const dragFreeze = useMemo<NodeDragCaretFreeze>(
    () => ({ begin: beginFrozenCaret, end: releaseFrozenCaret }),
    [beginFrozenCaret, releaseFrozenCaret],
  )

  // Row callbacks depend on this reader, so it reads the selection when called. Depending on the selected
  // node instead would give every mounted row new props on each row move.
  const getSelectedEditor = useCallback(() => {
    const state = store.getSnapshot()
    return state.status === 'ready' ? inputs.current.get(state.location.selectedNodeId) : undefined
  }, [store])
  const readEditorCaret = useCallback(() => {
    const input = getSelectedEditor()
    return caretProjection.current.mode === 'insert' && input !== undefined
      ? getCaret(input)
      : caretProjection.current.authority.caret.cursor
  }, [getSelectedEditor])

  return {
    shiftFocusedNode,
    setSelectAllNodeId,
    getSelectedEditor,
    readEditorCaret,
    bindings,
    dragFreeze,
    setVimEditing,
    captureEditorReturn,
    isEditorComposing: composition.owns,
    vimTextCommandState,
    completionPopup: completion.presentation,
    acceptCompletion: completion.accept,
  }
}
