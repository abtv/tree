import type { FormEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import { hasHttpLink, type TreeNode } from '../domain/document'
import type { NodeInputBindings } from './NodeInput'
import type { PendingCaret } from './node-input-types'
import { getCaret, nodeText, readEditableContent } from './editor-dom'
import { clearPending, type VimCommandState } from './vim-command-state'
import type { EditorComposition } from './editor-composition'

interface TextEditHandlerDeps {
  store: EditorStore
  composition: EditorComposition
  schedulePendingCaret: (request: Omit<PendingCaret, 'normal' | 'revision' | 'focusToken'>) => void
  requestProjectionCommit: () => void
  commandState: VimCommandState
  /** `changed` is false for a composition that left the text as it was, such as a cancelled one. */
  onCompositionFinished: (nodeId: string, input: HTMLElement, changed: boolean) => void
}

export function createTextEditHandlers(
  deps: TextEditHandlerDeps,
  node: TreeNode,
): Pick<
  NodeInputBindings,
  'onTextChange' | 'onContentInput' | 'onContentChange' | 'onCompositionEnd' | 'onCompositionStart'
> {
  const { store, composition, schedulePendingCaret, requestProjectionCommit, commandState, onCompositionFinished } =
    deps
  return {
    onTextChange: (event) => {
      // Replacing the textarea would cancel a native composition and orphan its compositionend,
      // so the rich editor waits until the composition ends (`docs/PRODUCT.md` §13).
      const native = event.nativeEvent as Partial<InputEvent> | undefined
      const composingNow = composition.owns(event.currentTarget) || native?.isComposing === true
      const text = event.currentTarget.value
      const cursor = event.currentTarget.selectionStart
      // A textarea holds a node without links. Once its text has one, the rich editor replaces it;
      // restore focus and the caret on the new element once it is mounted.
      if (!composingNow && hasHttpLink(text)) schedulePendingCaret({ nodeId: node.id, cursor, refocus: true })
      store.editText(node.id, text)
    },
    onContentInput: (event: FormEvent<HTMLElement>) => {
      const native = event.nativeEvent as Partial<InputEvent> | undefined
      const composingNow = composition.owns(event.currentTarget) || native?.isComposing === true
      const text = readEditableContent(event.currentTarget).text
      // Native composition owns its selection, and a no-op edit triggers no render to consume a pending caret.
      if (!composingNow && text !== node.text)
        schedulePendingCaret({
          nodeId: node.id,
          input: event.currentTarget,
          cursor: getCaret(event.currentTarget),
        })
      store.editText(node.id, text)
    },
    onContentChange: (event: FormEvent<HTMLElement>) => {
      store.editText(node.id, event.currentTarget.textContent ?? '')
    },
    onCompositionEnd: (event) => {
      const input = event.currentTarget
      if (!(input instanceof HTMLTextAreaElement)) {
        schedulePendingCaret({
          nodeId: node.id,
          input,
          cursor: getCaret(input),
        })
        // The committed text can equal the last pre-edit. Project this caret now even without a
        // store render, so a later unrelated render cannot replay it over a newer native selection.
        requestProjectionCommit()
      }
      const changed = composition.initialText(input) !== nodeText(input)
      composition.end(input)
      onCompositionFinished(node.id, input, changed)
    },
    onCompositionStart: (event) => {
      const input = event.currentTarget
      const text = input instanceof HTMLTextAreaElement ? input.value : readEditableContent(input).text
      clearPending(commandState)
      composition.start(input, text)
    },
  }
}
