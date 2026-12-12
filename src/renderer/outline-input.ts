import { caretMarks, clampCaret, type RowCaret } from './row-caret'
import { clearCommandAssembly, createVimCommandState } from './vim-command-state'
import type { VimTextCommandState } from './vim-session-finish'

export type OutlineMode = 'standard' | 'normal' | 'visual' | 'empty'

interface OutlineInput {
  commands: ReturnType<typeof createVimCommandState>
  selection?: { token: number; anchor: number; kind: 'standard' | 'visual' }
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
): { mode: OutlineMode; caret: RowCaret } {
  const selection = input.selection?.token === focus.token ? input.selection : undefined
  const mode = empty ? 'empty' : !vimEnabled ? 'standard' : selection?.kind === 'visual' ? 'visual' : 'normal'
  const anchor = selection?.kind === mode ? selection.anchor : focus.cursor
  const caret = clampCaret(
    { key: focus.nodeId, anchor, focus: focus.cursor },
    text,
    mode === 'standard' ? 'insert' : mode === 'visual' ? 'visual' : 'normal',
  )
  return { mode, caret }
}

export function outlineMarks(mode: OutlineMode, caret: RowCaret, text: string) {
  if (mode === 'empty' || (mode === 'standard' && caret.anchor === caret.focus)) return []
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
  caret: RowCaret,
  mode: OutlineMode,
): OutlineInput {
  if (mode === 'visual' || (mode === 'standard' && caret.anchor !== caret.focus))
    return { ...input, selection: { token, anchor: caret.anchor, kind: mode } }
  return input.selection ? { commands: input.commands } : input
}

/** A single key can change mode and then place a new range before React renders again. */
export function outlineKey(
  input: OutlineInput,
  mode: OutlineMode,
  place: (caret: RowCaret, mode: OutlineMode) => void,
  endSelection: () => void,
) {
  let destination = mode
  const vim: VimTextCommandState = {
    mode: mode === 'visual' ? 'visual' : 'normal',
    commandState: input.commands,
    setMode(next) {
      if (mode === 'empty' || mode === 'standard') return
      destination = next === 'visual' ? 'visual' : 'normal'
      if (destination === 'normal') endSelection()
    },
  }
  return { vim, standard: mode === 'standard', place: (caret: RowCaret) => place(caret, destination) }
}
