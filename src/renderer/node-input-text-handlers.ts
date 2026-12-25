import type { FormEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import { hasHttpLink, reconcileLinkTextEdit, type LinkRange, type TreeNode } from '../domain/document'
import type { NodeInputBindings } from './NodeInput'
import type { PendingCaret } from './node-input-types'
import { getCaret, nodeText, readEditableContent } from './editor-dom'
import { currentLinkDraft } from './link-caret'
import { clearPending, type VimCommandState } from './vim-command-state'
import type { EditorComposition } from './editor-composition'

interface TextEditHandlerDeps {
  store: EditorStore
  composition: EditorComposition
  pendingLinkDraft: { current: { nodeId: string; range: LinkRange } | undefined }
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
  const {
    store,
    composition,
    pendingLinkDraft,
    schedulePendingCaret,
    requestProjectionCommit,
    commandState,
    onCompositionFinished,
  } = deps
  return {
    onTextChange: (event) => {
      // Replacing the textarea would cancel a native composition and orphan its compositionend,
      // so the rich editor waits until the composition ends (`docs/PRODUCT.md` §13).
      const native = event.nativeEvent as Partial<InputEvent> | undefined
      const composingNow = composition.owns(event.currentTarget) || native?.isComposing === true
      const text = event.currentTarget.value
      const cursor = event.currentTarget.selectionStart
      if (composingNow) {
        store.editText(node.id, text)
        return
      }
      // A textarea holds a node without links. Once its text has one, the rich editor replaces it;
      // restore focus and the caret on the new element once it is mounted.
      if (hasHttpLink(text)) schedulePendingCaret({ nodeId: node.id, cursor, refocus: true })
      const edit = reconcileLinkTextEdit(node.text, node.links ?? [], text)
      store.editContent(node.id, text, edit.links, edit.createsNewLink)
    },
    onContentInput: (event: FormEvent<HTMLElement>) => {
      const content = readEditableContent(event.currentTarget)
      const native = event.nativeEvent as Partial<InputEvent> | undefined
      const composingNow = composition.owns(event.currentTarget) || native?.isComposing === true
      const text = content.text
      // Native composition owns its selection, and a no-op edit triggers no render to consume a pending caret.
      if (!composingNow && text !== node.text)
        schedulePendingCaret({
          nodeId: node.id,
          input: event.currentTarget,
          cursor: getCaret(event.currentTarget),
        })
      const draft =
        pendingLinkDraft.current?.nodeId === node.id
          ? currentLinkDraft(node.text, pendingLinkDraft.current.range)
          : undefined
      const edit = reconcileLinkTextEdit(node.text, node.links ?? [], text, draft)
      pendingLinkDraft.current = edit.draft === undefined ? undefined : { nodeId: node.id, range: edit.draft }
      store.editContent(node.id, text, edit.links, edit.createsNewLink)
    },
    onContentChange: (event: FormEvent<HTMLElement>) => {
      const text = event.currentTarget.textContent ?? ''
      const draft =
        pendingLinkDraft.current?.nodeId === node.id
          ? currentLinkDraft(node.text, pendingLinkDraft.current.range)
          : undefined
      const edit = reconcileLinkTextEdit(node.text, node.links ?? [], text, draft)
      pendingLinkDraft.current = edit.draft === undefined ? undefined : { nodeId: node.id, range: edit.draft }
      store.editContent(node.id, text, edit.links, edit.createsNewLink)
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
