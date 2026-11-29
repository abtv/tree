import type { FormEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import { reconcileLinkTextEdit, type LinkRange, type TreeNode } from '../domain/document'
import type { NodeInputBindings } from './NodeInput'
import type { PendingCaret } from './node-input-types'
import { getCaret, readEditableContent } from './editor-dom'
import { currentLinkDraft } from './link-caret'
import { clearPending, type VimCommandState } from './vim-command-state'
import type { VimEditSessionState } from './vim-edit-session'
import { startVimReplace } from './vim-session-finish'
import type { VimMode } from './vim-editing'
import type { EditorComposition } from './editor-composition'

interface TextEditHandlerDeps {
  store: EditorStore
  composition: EditorComposition
  pendingLinkDraft: { current: { nodeId: string; range: LinkRange } | undefined }
  schedulePendingCaret: (request: Omit<PendingCaret, 'normal' | 'revision' | 'focusToken'>) => void
  requestProjectionCommit: () => void
  getMode: () => VimMode
  session: VimEditSessionState
  commandState: VimCommandState
  finishVimReplace: (input?: HTMLElement, retreat?: boolean, preserveSelection?: boolean) => boolean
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
    getMode,
    session,
    commandState,
    finishVimReplace,
  } = deps
  return {
    onTextChange: (event) => {
      // Replacing the textarea would cancel a native composition and orphan its compositionend,
      // so link recognition waits for the first edit after the composition.
      const native = event.nativeEvent as Partial<InputEvent> | undefined
      const composingNow = composition.owns(event.currentTarget) || native?.isComposing === true
      const text = event.currentTarget.value
      const cursor = event.currentTarget.selectionStart
      // A textarea holds a node without links, so a link can only appear here when typing completes a URL.
      const edit = reconcileLinkTextEdit(node.text, node.links ?? [], text)
      if (composingNow || edit.links.length === 0) {
        store.editText(node.id, text)
        return
      }
      // The node now has a link, so its textarea is replaced by the rich editor; restore focus and
      // the caret on the new element once it is mounted.
      schedulePendingCaret({
        nodeId: node.id,
        cursor,
        refocus: true,
      })
      store.editContent(node.id, text, edit.links, edit.createsNewLink)
    },
    onContentInput: (event: FormEvent<HTMLElement>) => {
      const content = readEditableContent(event.currentTarget)
      const agendaInput = event.currentTarget.closest('.agenda-row') !== null
      const native = event.nativeEvent as Partial<InputEvent> | undefined
      const composingNow = composition.owns(event.currentTarget) || native?.isComposing === true
      const text = content.text
      const cursor = getCaret(event.currentTarget)
      if (!agendaInput || !composingNow)
        schedulePendingCaret({
          nodeId: node.id,
          input: event.currentTarget,
          cursor,
          ...(agendaInput ? { refocus: true } : {}),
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
      const agendaInput = input.closest('.agenda-row') !== null
      const text = input instanceof HTMLTextAreaElement ? input.value : readEditableContent(input).text
      const cursor = getCaret(input)
      if (agendaInput) {
        schedulePendingCaret({
          nodeId: node.id,
          input,
          cursor,
          refocus: true,
        })
        // The committed text can equal the last pre-edit. Project this caret now even without a
        // store render, so a later unrelated render cannot replay it over a newer native selection.
        requestProjectionCommit()
      }
      composition.end(input)
      if (getMode() === 'replace') {
        startVimReplace(store, session, {
          nodeId: node.id,
          baseline: text,
          position: cursor,
        })
      }
    },
    onCompositionStart: (event) => {
      const input = event.currentTarget
      const text = input instanceof HTMLTextAreaElement ? input.value : readEditableContent(input).text
      store.search.interruptNavigation()
      clearPending(commandState)
      finishVimReplace(undefined, false, true)
      composition.start(input, text)
    },
  }
}
