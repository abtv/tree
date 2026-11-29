import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EditorStore } from '../application/editor-store'
import { requireNode, type TreeNode } from '../domain/document'
import { dayNumberOf } from '../domain/calendar-date'
import { suggestKeywords } from '../domain/keywords'
import { CompletionController } from './completion-controller'
import { expressionPosition, getCaret, getSelectionRange, readEditableContent } from './editor-dom'
import type { NodeInputBindings } from './NodeInput'
import type { CompletionPopupPresentation } from './CompletionPopup'
import type { VimMode } from './vim-editing'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'
import { normalizeTypedInput } from './typed-marker-input'
import { keepsEditorFocusOnPress } from './blank-press-focus'
import type { EditorComposition } from './editor-composition'

export function useCompletion(
  store: EditorStore,
  mode: VimMode,
  locked: boolean,
  scheduleCaret: (nodeId: string, cursor: number) => void,
  vimEnabled: boolean,
  composition: EditorComposition,
  shortcuts: ShortcutProfile = APPLE_SHORTCUTS,
): {
  presentation: CompletionPopupPresentation | undefined
  accept: (index: number) => void
  decorate: (node: TreeNode, bindings: NodeInputBindings) => NodeInputBindings
  reconcile: () => void
} {
  const owner = useRef(new CompletionController())
  const input = useRef<HTMLElement | undefined>(undefined)
  const context = useRef<{ parentId: string | null; agendaKey: string | undefined } | undefined>(undefined)
  const [presentation, setPresentation] = useState<CompletionPopupPresentation>()
  const project = useCallback((): void => {
    const popup = owner.current.popup
    const element = input.current
    const next =
      popup === undefined || element === undefined || !element.isConnected
        ? undefined
        : { popup, ...expressionPosition(element, popup.start) }
    setPresentation((previous) =>
      previous?.popup === next?.popup &&
      previous?.left === next?.left &&
      previous?.top === next?.top &&
      previous?.rowTop === next?.rowTop
        ? previous
        : next,
    )
  }, [])
  const close = useCallback((): void => {
    owner.current.close()
    project()
  }, [project])
  const move = useCallback((direction: -1 | 1): void => {
    owner.current.move(direction)
    const popup = owner.current.popup
    // Changing the highlighted option leaves the editor text, caret and anchor geometry unchanged.
    if (popup !== undefined) setPresentation((previous) => (previous === undefined ? previous : { ...previous, popup }))
  }, [])
  const observe = useCallback((): void => {
    const element = input.current
    const popup = owner.current.popup
    if (popup === undefined || element === undefined) return
    const selection = getSelectionRange(element)
    const text = element instanceof HTMLTextAreaElement ? element.value : readEditableContent(element).text
    owner.current.observe(
      popup.nodeId,
      text,
      selection.start,
      selection.end,
      element.isConnected &&
        element.ownerDocument.activeElement === element &&
        mode === 'insert' &&
        !locked &&
        !composition.owns(element),
    )
    project()
  }, [mode, locked, project, composition])
  useLayoutEffect(() => {
    if (mode !== 'insert' || locked) close()
  }, [mode, locked, close])
  useLayoutEffect(close, [vimEnabled, close])
  useEffect(() => {
    const stop = store.subscribe(() => {
      const popup = owner.current.popup
      if (popup === undefined) return
      const state = store.getSnapshot()
      if (
        state.status !== 'ready' ||
        state.focus.nodeId !== popup.nodeId ||
        state.location.currentParentId !== context.current?.parentId ||
        state.agenda?.selectedKey !== context.current?.agendaKey ||
        requireNode(state.document, popup.nodeId).node.text !== popup.text
      )
        close()
    })
    // A blank press keeps editor focus instead of blurring it, so it dismisses the popup here.
    const closeOnBlankPress = (event: PointerEvent): void => {
      if (owner.current.popup === undefined) return
      if (event.target instanceof Element && event.target.closest('.date-popup') !== null) return
      if (keepsEditorFocusOnPress(event, document.activeElement)) close()
    }
    const observeEditorScroll = (event: Event): void => {
      if (!(event.target instanceof Element) || !event.target.closest('.date-popup')) observe()
    }
    document.addEventListener('selectionchange', observe)
    document.addEventListener('pointerdown', closeOnBlankPress, true)
    globalThis.addEventListener('blur', close)
    globalThis.addEventListener('resize', observe)
    document.addEventListener('scroll', observeEditorScroll, true)
    return () => {
      stop()
      document.removeEventListener('selectionchange', observe)
      document.removeEventListener('pointerdown', closeOnBlankPress, true)
      globalThis.removeEventListener('blur', close)
      globalThis.removeEventListener('resize', observe)
      document.removeEventListener('scroll', observeEditorScroll, true)
    }
  }, [store, observe, close])
  const accept = useCallback(
    (index: number): void => {
      observe()
      const popup = owner.current.popup
      if (popup === undefined) return
      const suggestion = popup.suggestions[index]
      if (suggestion === undefined) return
      close()
      const start = suggestion.start ?? popup.start
      scheduleCaret(popup.nodeId, start + suggestion.replacement.length)
      store.replaceTextRange(popup.nodeId, start, popup.end, suggestion.replacement)
      if (suggestion.id.startsWith('emoji:')) store.emojiHistory.remember(suggestion.id.slice('emoji:'.length))
    },
    [observe, close, scheduleCaret, store],
  )
  const edit = useCallback(
    (node: TreeNode, element: HTMLElement, native: Event | undefined): void => {
      input.current = element
      const event = native as InputEvent
      if (
        mode !== 'insert' ||
        locked ||
        composition.owns(element) ||
        event?.isComposing ||
        event?.inputType === 'insertFromPaste'
      ) {
        close()
        return
      }
      const content =
        element instanceof HTMLTextAreaElement ? { text: element.value, links: [] } : readEditableContent(element)
      const selection = getSelectionRange(element)
      if (selection.start !== selection.end) {
        close()
        return
      }
      const state = store.getSnapshot()
      const now = new Date()
      const today =
        (state.status === 'ready' ? state.agenda?.today : undefined) ??
        dayNumberOf({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() })
      const { text, cursor: caret } = normalizeTypedInput(
        content.text,
        getCaret(element),
        event?.inputType === 'insertText' || native?.type === 'compositionend' ? event.data : undefined,
        content.links,
      )
      owner.current.edit(
        node.id,
        text,
        caret,
        today,
        content.links,
        store.suggestTags(node.id, text, caret, content.links),
        store.emojiHistory.suggestions,
        suggestKeywords(store.keywordMatcher().keywords, text, caret, content.links),
      )
      context.current =
        state.status === 'ready'
          ? { parentId: state.location.currentParentId, agendaKey: state.agenda?.selectedKey }
          : undefined
      project()
    },
    [mode, locked, close, project, store, composition],
  )
  const decorate = useCallback(
    (node: TreeNode, bindings: NodeInputBindings): NodeInputBindings => ({
      ...bindings,
      inputRef: (element) => {
        bindings.inputRef(element)
        // Decoration can replace the textarea with a rich editor during this same edit.
        // Keep the popup attached to that node's live element before caret reconciliation.
        if (element !== null && owner.current.popup?.nodeId === node.id) input.current = element
      },
      onTextChange: (event) => {
        edit(node, event.currentTarget, event.nativeEvent)
        bindings.onTextChange(event)
      },
      onContentInput: (event) => {
        edit(node, event.currentTarget, event.nativeEvent)
        bindings.onContentInput(event)
      },
      onContentChange: (event) => {
        edit(node, event.currentTarget, event.nativeEvent)
        bindings.onContentChange(event)
      },
      onCompositionStart: (event) => {
        close()
        bindings.onCompositionStart(event)
      },
      onCompositionEnd: (event) => {
        const initialText = composition.initialText(event.currentTarget)
        bindings.onCompositionEnd(event)
        const text =
          event.currentTarget instanceof HTMLTextAreaElement
            ? event.currentTarget.value
            : readEditableContent(event.currentTarget).text
        if (text !== initialText) edit(node, event.currentTarget, event.nativeEvent)
      },
      onBlur: (event) => {
        if (event?.relatedTarget instanceof Element) composition.end(event.currentTarget)
        close()
        bindings.onBlur(event)
      },
      onPaste: (event) => {
        close()
        bindings.onPaste(event)
      },
      onContextMenu: (event) => {
        close()
        bindings.onContextMenu(event)
      },
      onSelect: (event) => {
        observe()
        bindings.onSelect(event)
      },
      onKeyDown: (event) => {
        if (
          composition.owns(event.currentTarget) ||
          event.nativeEvent?.isComposing ||
          event.key === 'Process' ||
          event.key === 'Unidentified'
        ) {
          close()
          bindings.onKeyDown(event)
          return
        }
        // Consume popup navigation and dismissal before caret reconciliation can
        // let the same key navigate a node or leave Insert mode.
        if (
          owner.current.popup?.nodeId === node.id &&
          mode === 'insert' &&
          !locked &&
          !event.metaKey &&
          !event.altKey &&
          !event.shiftKey &&
          !event.ctrlKey &&
          (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Escape')
        ) {
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') {
            close()
            return
          }
          move(event.key === 'ArrowDown' ? 1 : -1)
          return
        }
        observe()
        const popup = owner.current.popup
        if (popup !== undefined && !event.metaKey && !event.altKey && !event.shiftKey) {
          if (!event.ctrlKey && (event.key === 'Enter' || event.key === 'Tab')) {
            event.preventDefault()
            event.stopPropagation()
            accept(popup.selected)
            return
          }
          if (event.ctrlKey && ['n', 'p'].includes(event.key.toLowerCase())) {
            event.preventDefault()
            move(event.key.toLowerCase() === 'n' ? 1 : -1)
            return
          }
        }
        if (
          event.key === 'Escape' ||
          (shortcuts.isPrimary(event) && event.key !== shortcuts.bareModifierKey) ||
          event.key === 'Enter' ||
          event.key === 'Tab'
        )
          close()
        bindings.onKeyDown(event)
      },
    }),
    [edit, close, observe, accept, move, mode, locked, shortcuts, composition],
  )
  return { presentation, accept, decorate, reconcile: observe }
}
