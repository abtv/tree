import { clearCommandAssembly, createVimCommandState } from './vim-command-state'
import { normalCaretTransition } from './vim-caret-transition'
import type { VimTextCommandState } from './vim-session-finish'

export type OutlineMode = 'standard' | 'normal' | 'visual-node' | 'empty'

/**
 * The selected place in a read-only row, such as an Archive row (`docs/PRODUCT.md` §27.6): one display line of
 * its text, or its attached image. `offset` is the UTF-16 offset of a character drawn on that line. Nothing
 * draws a caret there and nothing selects text.
 */
export interface OutlinePosition {
  key: string
  offset: number
  /** The attached image is selected; `returnOffset` names the line to go back to. */
  image?: { returnOffset: number | undefined }
  nodeAnchorId?: string
}

interface OutlineInput {
  commands: ReturnType<typeof createVimCommandState>
  selection?:
    | { token: number; kind: 'image'; returnOffset: number | undefined }
    | { token: number; kind: 'nodes'; anchorId: string; image: OutlinePosition['image'] }
}

export function createOutlineInput(): OutlineInput {
  return { commands: createVimCommandState() }
}

/** The offset of a character of `text` that names the display line of `offset`, as the Vim Normal caret would. */
export function lineOffset(text: string, offset: number): number {
  return normalCaretTransition({ cursor: Math.max(0, Math.min(offset, text.length)), imageActive: false }, text).cursor
}

/** The store owns the selected line. Only a selection in the same focus generation can add to it. */
export function outlineRow(
  input: OutlineInput,
  focus: { token: number; cursor: number; nodeId: string },
  text: string,
  vimEnabled: boolean,
  empty: boolean,
  hasImage = false,
): { mode: OutlineMode; position: OutlinePosition } {
  const selection = input.selection?.token === focus.token ? input.selection : undefined
  const offset = lineOffset(text, focus.cursor)
  if (vimEnabled && !empty && selection?.kind === 'nodes') {
    const position: OutlinePosition = { key: focus.nodeId, offset, nodeAnchorId: selection.anchorId }
    if (hasImage && (selection.image || !text)) position.image = selection.image ?? { returnOffset: undefined }
    return { mode: 'visual-node', position }
  }
  const mode = empty ? 'empty' : vimEnabled ? 'normal' : 'standard'
  if (mode === 'normal' && hasImage && (text.length === 0 || selection?.kind === 'image')) {
    const image = { returnOffset: selection?.kind === 'image' ? selection.returnOffset : undefined }
    return { mode, position: { key: focus.nodeId, offset: text.length, image } }
  }
  return { mode, position: { key: focus.nodeId, offset } }
}

/** Borrowing focus keeps the selected image or branches. Leaving the row ends them and the command assembly. */
export function interruptOutline(input: OutlineInput, reason: 'borrow' | 'navigate'): OutlineInput {
  clearCommandAssembly(input.commands)
  return reason === 'borrow' || !input.selection ? input : { commands: input.commands }
}

export function selectOutlinePosition(
  input: OutlineInput,
  token: number,
  position: OutlinePosition,
  mode: OutlineMode,
): OutlineInput {
  if (mode === 'visual-node' && position.nodeAnchorId !== undefined)
    return { ...input, selection: { token, kind: 'nodes', anchorId: position.nodeAnchorId, image: position.image } }
  if (mode === 'normal' && position.image)
    return { ...input, selection: { token, kind: 'image', returnOffset: position.image.returnOffset } }
  return input.selection ? { commands: input.commands } : input
}

/** A single key can change mode and then place a new position before React renders again. */
export function outlineKey(
  input: OutlineInput,
  mode: OutlineMode,
  place: (position: OutlinePosition, mode: OutlineMode) => void,
  endSelection: () => void,
  register?: VimTextCommandState['register'],
) {
  let destination = mode
  const vim: VimTextCommandState = {
    get mode() {
      return destination === 'visual-node' ? destination : 'normal'
    },
    ...(register && { register }),
    commandState: input.commands,
    setMode(next) {
      if (mode === 'empty' || mode === 'standard') return
      destination = next === 'visual-node' ? next : 'normal'
      if (destination === 'normal') endSelection()
    },
  }
  return { vim, standard: mode === 'standard', place: (position: OutlinePosition) => place(position, destination) }
}
