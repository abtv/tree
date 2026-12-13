import { caretMarks, clampCaret, type RowCaret } from './row-caret'
import { clearCommandAssembly, createVimCommandState } from './vim-command-state'
import type { VimTextCommandState } from './vim-session-finish'

export type OutlineMode = 'standard' | 'normal' | 'visual' | 'visual-node' | 'empty'

export interface OutlineCaret extends RowCaret {
  image?: { returnCursor: number | undefined }
  nodeAnchorId?: string
}

interface OutlineInput {
  commands: ReturnType<typeof createVimCommandState>
  selection?:
    | { token: number; anchor: number; kind: 'standard' | 'visual' }
    | { token: number; kind: 'image'; returnCursor: number | undefined }
    | { token: number; kind: 'nodes'; anchorId: string; image: OutlineCaret['image'] }
}

export function createOutlineInput(): OutlineInput {
  return { commands: createVimCommandState() }
}

/** The store owns the active end. Only a selection in the same focus generation can extend it. */
export function outlineRow(
  input: OutlineInput,
  focus: { token: number; cursor: number; nodeId: string },
  text: string,
  vimEnabled: boolean,
  empty: boolean,
  hasImage = false,
): { mode: OutlineMode; caret: OutlineCaret } {
  const selection = input.selection?.token === focus.token ? input.selection : undefined
  if (vimEnabled && !empty && selection?.kind === 'nodes') {
    const caret: OutlineCaret = {
      key: focus.nodeId,
      anchor: focus.cursor,
      focus: focus.cursor,
      nodeAnchorId: selection.anchorId,
    }
    if (hasImage && (selection.image || !text)) caret.image = selection.image ?? { returnCursor: undefined }
    return { mode: 'visual-node', caret }
  }
  const mode = empty ? 'empty' : !vimEnabled ? 'standard' : selection?.kind === 'visual' ? 'visual' : 'normal'
  if (mode === 'normal' && hasImage && (text.length === 0 || selection?.kind === 'image')) {
    const image = { returnCursor: selection?.kind === 'image' ? selection.returnCursor : undefined }
    return { mode, caret: { key: focus.nodeId, anchor: text.length, focus: text.length, image } }
  }
  const anchor = selection?.kind === mode ? selection.anchor : focus.cursor
  const caret = clampCaret(
    { key: focus.nodeId, anchor, focus: focus.cursor },
    text,
    mode === 'standard' ? 'insert' : mode === 'visual' ? 'visual' : 'normal',
  )
  return { mode, caret }
}

export function outlineMarks(mode: OutlineMode, caret: OutlineCaret, text: string) {
  if (caret.image || mode === 'empty' || mode === 'visual-node') return []
  if (mode === 'standard' && caret.anchor === caret.focus) return []
  return caretMarks(caret, text, mode === 'standard' ? 'insert' : mode)
}

/** Borrowing focus preserves selection. Leaving the row ends both selection and command assembly. */
export function interruptOutline(input: OutlineInput, reason: 'borrow' | 'navigate'): OutlineInput {
  clearCommandAssembly(input.commands)
  return reason === 'borrow' || !input.selection ? input : { commands: input.commands }
}

export function selectOutlineText(
  input: OutlineInput,
  token: number,
  caret: OutlineCaret,
  mode: OutlineMode,
): OutlineInput {
  if (mode === 'visual-node' && caret.nodeAnchorId !== undefined)
    return { ...input, selection: { token, kind: 'nodes', anchorId: caret.nodeAnchorId, image: caret.image } }
  if (mode === 'normal' && caret.image)
    return { ...input, selection: { token, kind: 'image', returnCursor: caret.image.returnCursor } }
  if (mode === 'visual' || (mode === 'standard' && caret.anchor !== caret.focus))
    return { ...input, selection: { token, anchor: caret.anchor, kind: mode } }
  return input.selection ? { commands: input.commands } : input
}

/** A single key can change mode and then place a new range before React renders again. */
export function outlineKey(
  input: OutlineInput,
  mode: OutlineMode,
  place: (caret: OutlineCaret, mode: OutlineMode) => void,
  endSelection: () => void,
  register?: VimTextCommandState['register'],
) {
  let destination = mode
  const vim: VimTextCommandState = {
    get mode() {
      return destination === 'visual' || destination === 'visual-node' ? destination : 'normal'
    },
    ...(register && { register }),
    commandState: input.commands,
    setMode(next) {
      if (mode === 'empty' || mode === 'standard') return
      destination = next === 'visual' || next === 'visual-node' ? next : 'normal'
      if (destination === 'normal') endSelection()
    },
  }
  return { vim, standard: mode === 'standard', place: (caret: OutlineCaret) => place(caret, destination) }
}
