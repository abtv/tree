import { activeAgendaOccurrence } from '../application/agenda-state'
import type { KeyboardEvent } from 'react'
import type { EditorStore, NodeVisualCommand } from '../application/editor-store'
import {
  vimNormalClipboardContent,
  vimSelectionClipboardContent,
  vimYankClipboardContent,
} from '../application/vim-clipboard-content'
import { cloneNode, linkAtPosition, locateNode, requireNode, type TreeNode } from '../domain/document'
import {
  getCaret,
  getSelectionRange,
  setCaret,
  setSelectionRange,
  visualTextGeometry,
  visualLineCursor,
  unmountedNodeGeometry,
} from './editor-dom'
import {
  calculateSurround,
  caseEdits,
  calculateTextChange,
  insertPosition,
  isTextMotion,
  isTextObjectKey,
  normalEditCursor,
  parseCount,
  repeatedFindMotion,
  textMotion,
} from './vim-text-commands'
import type {
  VimFoldCommand,
  VimKeyboardState,
  VimPendingCommand,
  VimStructuralChange,
  VimSurroundChange,
  VimTextChange,
} from './vim-keyboard-types'
import { applySurroundEdits, surroundDelimiterKey, surroundLineRange } from './vim-surround'
import {
  appendVimCount,
  beginVimCharacter,
  clearCommandAssembly,
  clearPending,
  clearVisualRange,
  recordRepeatChange,
  rememberTextVisual,
  setVisualRange,
  visualTextRange,
  takeVimCharacter,
} from './vim-command-state'
import { editCaretTransition } from './vim-caret-transition'
import { navigateVertically } from './vim-vertical-navigation'
import { horizontalNavigation } from './vim-horizontal-navigation'
import { normalLineCursor } from './vim-editing'
import { agendaAllows } from './agenda-key-policy'
import { createAgendaKeyDownHandler } from './agenda-row-keyboard'
import type { ShortcutProfile } from './shortcut-profile'
import { characterBoundaries, characterStart, moveCharacterOffset } from '../domain/text-characters'

/** The seven Normal-mode fold keys after the `z` prefix (`docs/PRODUCT.md` §20.2.15). */
export const FOLD_COMMANDS: Readonly<Record<string, VimFoldCommand>> = {
  c: 'close',
  o: 'open',
  a: 'toggle',
  C: 'close-recursive',
  O: 'open-recursive',
  M: 'close-all',
  R: 'open-all',
}

/** Whole-node Visual keys that name another command, as in Vim's linewise Visual mode. */
const NODE_VISUAL_ALIASES: Readonly<Record<string, NodeVisualCommand>> = {
  D: 'd',
  X: 'd',
  Y: 'y',
  C: 'c',
  S: 'c',
  R: 'c',
}

/** The case operators after the `g` prefix: `gu`, `gU`, and `g~` (`docs/PRODUCT.md` §20.2.11). */
const CASE_OPERATOR_MODES = { u: 'lower', U: 'upper', '~': 'toggle' } as const

/**
 * Keydowns that never form a command key by themselves: modifier and lock keys, dead or compose
 * keys, and the `Process`/`Unidentified` keydowns a native input method can emit while it consumes
 * the key. A physical keyboard fires the modifier's keydown before the key it modifies, so `zO`,
 * `rA`, `d$`, `ys{`, and `3G` arrive as a bare `Shift` keydown followed by the shifted key;
 * toggling Caps Lock mid-command and pressing a dead key before its composed character have the
 * same shape. Chromium reports an IME-consumed keydown as `Process` (keyCode 229) or
 * `Unidentified`, and it can arrive before `compositionstart` sets the composing state. Treating
 * any of them as the command key consumed the pending prefix, operator, or awaited-character
 * state, so the next key ran as an unrelated command. The Ctrl, Meta, and Alt keydowns never reach
 * here because their own events carry the matching modifier flag and the caller excludes it.
 */
export function isNeutralKeydown(key: string): boolean {
  return (
    key === 'Shift' ||
    key === 'CapsLock' ||
    key === 'NumLock' ||
    key === 'ScrollLock' ||
    key === 'Fn' ||
    key === 'FnLock' ||
    key === 'AltGraph' ||
    key === 'Dead' ||
    key === 'Compose' ||
    key === 'Process' ||
    key === 'Unidentified'
  )
}

function syncImageCaretAtCursor(
  vim: VimKeyboardState,
  node: TreeNode,
  input: HTMLElement,
  cursor: number,
  textLength = node.text.length,
  timing: 'immediate' | 'after-edit' = 'immediate',
): void {
  const prior = vim.getCaretState(node.id, cursor, input.classList.contains('node-input-image-caret'))
  vim.applyCaretState(
    node.id,
    editCaretTransition(prior, cursor, textLength, node.attachment !== undefined),
    false,
    timing,
  )
}

/** Ctrl counters accept a bare count, but never complete an operator or awaited character. */
export function handleVimNumberKey(
  event: KeyboardEvent<HTMLElement>,
  store: EditorStore,
  node: TreeNode,
  vim: VimKeyboardState,
): void {
  event.preventDefault()
  const state = vim.commandState
  const pending = state.pending
  clearPending(state)
  state.verticalGoal = undefined
  if (
    pending?.operator !== undefined ||
    pending?.prefix !== undefined ||
    pending?.awaiting !== undefined ||
    pending?.surround !== undefined
  )
    return
  applyTextChange(store, node, event.currentTarget, getCaret(event.currentTarget), vim, {
    kind: 'number',
    amount: parseCount(pending?.count ?? '') * (event.key.toLowerCase() === 'a' ? 1 : -1),
  })
}

export function handleVimKey(
  event: KeyboardEvent<HTMLElement>,
  store: EditorStore,
  node: TreeNode,
  vim: VimKeyboardState,
  shortcuts?: ShortcutProfile,
): boolean {
  const commandState = vim.commandState
  // A modifier, lock, dead-key, or IME keydown stays pending-command-neutral; it is not the command
  // key.
  if (isNeutralKeydown(event.key)) {
    event.preventDefault()
    return true
  }
  const countDigit = /^[1-9]$/u.test(event.key) || (event.key === '0' && (commandState.pending?.count ?? '') !== '')
  if (!countDigit && event.key !== 'n' && event.key !== 'N') store.search.interruptNavigation()
  const normalArrow = vim.mode === 'normal' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')
  if (!['j', 'k', 'J', 'K'].includes(event.key) && !normalArrow && !countDigit) commandState.verticalGoal = undefined
  if (vim.mode === 'visual-node') {
    const handled = (): true => {
      event.preventDefault()
      return true
    }
    if (event.key === 'Escape' || event.key === 'V') {
      vim.nodeVisual.exit()
      // Whole-node Visual mode can hold only the pending `g` prefix; a prefix that survived the
      // exit would be read as a Normal-mode continuation (`d` would run `gd`).
      clearCommandAssembly(commandState)
      vim.setMode('normal')
      vim.syncImageCaretToFocus()
    } else if (/^[1-9]$/u.test(event.key) || (event.key === '0' && (commandState.pending?.count ?? '') !== '')) {
      commandState.pending = { count: (commandState.pending?.count ?? '') + event.key, motionCount: '' }
      return handled()
    } else if (event.key === '>' || event.key === '<') {
      // `g>` is not a command: the pending prefix cancels it instead of being ignored.
      const shiftCount = commandState.pending?.prefix === undefined ? parseCount(commandState.pending?.count ?? '') : 0
      clearPending(commandState)
      if (shiftCount > 0) vim.nodeVisual.shift(event.key === '>' ? 'in' : 'out', shiftCount)
      return handled()
    } else if (event.key === 'J' && commandState.pending?.prefix === 'g') {
      clearPending(commandState)
      vim.nodeVisual.join(false)
    } else if ((event.key === 'J' || event.key === 'K') && commandState.pending?.prefix !== undefined) {
      clearPending(commandState)
    } else if (['j', 'k', 'J', 'K'].includes(event.key)) {
      // `gj` and `gk` are `j` and `k` with the count typed before the `g`.
      const prefixed = commandState.pending?.prefix !== undefined
      const typedCount = commandState.pending?.count ?? ''
      clearPending(commandState)
      vim.nodeVisual.move(
        event.key.toLowerCase() === 'j' ? 'down' : 'up',
        parseCount(typedCount) * (event.key === 'J' || event.key === 'K' ? 10 : 1),
      )
      if (prefixed) return handled()
    } else if (event.key === 'G') vim.nodeVisual.move('last')
    else if (event.key === 'g' && commandState.pending?.prefix !== 'g') {
      commandState.pending = { count: commandState.pending?.count ?? '', motionCount: '', prefix: 'g' }
    } else if (event.key === 'g' && commandState.pending?.prefix === 'g') {
      clearPending(commandState)
      vim.nodeVisual.move('first')
    } else if (event.key === 'o') vim.nodeVisual.swap()
    else if ('ydxcspPuU~DXYCSR'.includes(event.key) && event.key.length === 1) {
      // As in Vim's linewise Visual mode, `D` and `X` delete, `Y` yanks, and `C`, `S` and `R` change.
      const command = (NODE_VISUAL_ALIASES[event.key] ?? event.key) as NodeVisualCommand
      if ((command === 'p' || command === 'P') && commandState.pending?.prefix === undefined)
        vim.nodeVisual.command(command, parseCount(commandState.pending?.count ?? ''))
      else vim.nodeVisual.command(command)
    }
    // Counts belong to shifts, puts and vertical motions here; any other key discards them.
    // A `g` prefix keeps the count for `gj` and `gk`.
    if (commandState.pending !== undefined && commandState.pending.count !== '' && commandState.pending.prefix !== 'g')
      commandState.pending = { ...commandState.pending, count: '' }
    return handled()
  }
  const input = event.currentTarget
  const cursor = getCaret(input)
  const visual = vim.mode === 'visual'
  // Visual commands act on the live Visual range, which is what the mode shows; the native selection
  // can still be settling after a pointer drag or a re-render (PRODUCT §20.2.20).
  const selection = (visual ? visualTextRange(commandState, node.text) : undefined) ?? getSelectionRange(input)
  const motionCursor = visual ? (commandState.visualFocus ?? cursor) : cursor
  const move = (target: number, allowAttachment = false): void => {
    const maximum =
      allowAttachment && !visual && node.attachment !== undefined
        ? node.text.length
        : characterStart(node.text, node.text.length)
    // A motion never leaves the caret on the line break of a nonempty line.
    const clamped = normalLineCursor(
      node.text,
      moveCharacterOffset(node.text, Math.max(0, Math.min(target, maximum)), 1, 0),
    )
    if (visual) {
      const anchor = commandState.visualAnchor ?? cursor
      setVisualRange(commandState, node.id, anchor, clamped, node.text.length > 0)
      setSelectionRange(input, Math.min(anchor, clamped), moveCharacterOffset(node.text, Math.max(anchor, clamped), 1))
    } else {
      syncImageCaretAtCursor(vim, node, input, clamped)
    }
  }
  const handled = (): true => {
    event.preventDefault()
    return true
  }
  const operatorChangeKind = (operator: 'd' | 'y' | 'c'): 'delete' | 'yank' | 'change' =>
    operator === 'd' ? 'delete' : operator === 'c' ? 'change' : 'yank'
  /** Finish a `d`, `y`, `c`, `ys`, `gu`, `gU`, or `g~` operator once its motion is known. */
  const applyOperatorMotion = (
    operator: NonNullable<VimPendingCommand['operator']>,
    motion: string,
    motionTotal: number,
  ): void => {
    if (operator === 'u' || operator === 'U' || operator === '~') {
      applyTextChange(store, node, input, cursor, vim, {
        kind: 'case',
        mode: CASE_OPERATOR_MODES[operator],
        motion,
        count: motionTotal,
      })
      return
    }
    if (operator !== 's') {
      applyTextChange(store, node, input, cursor, vim, {
        kind: operatorChangeKind(operator),
        motion,
        count: motionTotal,
      })
      return
    }
    const range = textMotion(node.text, cursor, motion, motionTotal, false, true)
    if (range === undefined) return
    commandState.pending = {
      count: '',
      motionCount: '',
      surround: { stage: 'delimiter', start: range.start, end: range.end },
    }
  }

  if (event.key === 'Escape') {
    if (!visual && store.search.session.getSnapshot().visible) store.hideSearch()
    const exitCursor = visual ? motionCursor : selection.start
    clearCommandAssembly(commandState)
    vim.setMode('normal')
    syncImageCaretAtCursor(vim, node, input, exitCursor)
    return handled()
  }
  const pending = commandState.pending ?? { count: '', motionCount: '' }
  const count = parseCount(pending.count)
  const motionCount = parseCount(pending.motionCount)
  const totalCount = count * motionCount

  const surround = pending.surround
  if (surround !== undefined) {
    clearPending(commandState)
    if (event.key.length !== 1) return handled()
    if (surround.stage === 'target') {
      if (surroundDelimiterKey(event.key) === undefined) return handled()
      if (surround.operation === 'delete')
        applySurround(store, node, input, node.text, cursor, vim, {
          kind: 'surround-delete',
          target: event.key,
          count: surround.count,
        })
      else
        commandState.pending = {
          count: '',
          motionCount: '',
          surround: { stage: 'replacement', target: event.key, count: surround.count },
        }
      return handled()
    }
    if (surround.stage === 'replacement') {
      applySurround(store, node, input, node.text, cursor, vim, {
        kind: 'surround-change',
        target: surround.target,
        delimiter: event.key,
        count: surround.count,
      })
      return handled()
    }
    const applied = applySurround(store, node, input, node.text, surround.start, vim, {
      kind: 'surround-add',
      motion: 'x',
      // `x` counts whole characters, so the range is measured in characters, not code units.
      count: characterCount(node.text, surround.start, surround.end),
      delimiter: event.key,
    })
    // A failed Visual surround keeps the selection so the delimiter can be retyped, matching how
    // a failed Visual put remains in Visual mode.
    if (surround.fromVisual === true && applied !== undefined) {
      clearVisualRange(commandState)
      vim.setMode('normal')
    }
    return handled()
  }

  const character = takeVimCharacter(commandState, event.key)
  if (character !== undefined) {
    if (character.kind === 'replace' && !visual) applyTextChange(store, node, input, cursor, vim, character)
    else if (character.kind === 'find') {
      if (character.operator !== undefined && !visual)
        applyOperatorMotion(character.operator, character.motion, character.totalCount)
      else {
        const range = textMotion(node.text, motionCursor, character.motion, character.count)
        if (range !== undefined) move(range.target)
      }
    }
    return handled()
  }

  const snapshot = store.getSnapshot()
  if (snapshot.status === 'ready' && snapshot.agenda !== undefined) {
    // Awaited characters and surround delimiters above are text, even when they look like commands.
    const plainPut = !visual && ['p', 'P'].includes(event.key) && !pending.operator && !pending.prefix
    // Consume dd before Tree's node-deletion dispatch.
    if (!visual && pending.operator === 'd' && event.key === 'd' && pending.prefix === undefined) {
      clearPending(commandState)
      return handled()
    }
    // Only a text register can put inside an existing Agenda node.
    const textPut = plainPut && vim.register.current.kind === 'text'
    if (!visual && pending.operator === undefined && pending.prefix === 'g' && event.key === 'd') {
      createAgendaKeyDownHandler({ store, vim, shortcuts })(event)
      return true
    }
    const structural =
      event.key === '>' ||
      event.key === '<' ||
      (!visual && pending.prefix !== 'z' && ['o', 'O'].includes(event.key)) ||
      (pending.prefix === 'g' && ['J', 'p', 'P', 'd'].includes(event.key)) ||
      (['d', 'y', 'c'].includes(pending.operator ?? '') && ['j', 'k'].includes(event.key)) ||
      (!visual && ['p', 'P'].includes(event.key) && !textPut) ||
      (!visual && event.key === '.' && commandState.lastChange?.kind.startsWith('structural-'))
    if (structural && !agendaAllows('match', 'structure')) {
      clearPending(commandState)
      return handled()
    }
    if (
      !visual &&
      pending.operator === undefined &&
      ((['h', 'l', 'j', 'k', 'J', 'K', 'G', 'H', 'M', 'L'].includes(event.key) && pending.prefix === undefined) ||
        (event.key === 'g' && pending.prefix === 'g') ||
        pending.prefix === 'z')
    ) {
      createAgendaKeyDownHandler({ store, vim, shortcuts })(event)
      return true
    }
  }

  /** `p`/`P`, or `gp`/`gP` when `past`: put the register and leave the caret after the inserted content. */
  const putRegister = (key: 'p' | 'P', past: boolean): void => {
    const register = vim.register.current
    const position = key === 'p' ? 'after' : 'before'
    if (register.kind === 'node') {
      const sourceIds = register.sourceIds ?? []
      const pasted =
        count === 1 && !past
          ? store.pasteSubtree(node.id, position, register.value, register.sourceIds)
          : store.pasteNodeForest(node.id, position, { nodes: [register.value], sourceIds }, count, past)
      if (pasted)
        recordRepeatChange(commandState, {
          kind: 'structural-put',
          position,
          source: cloneNode(register.value),
          sourceIds,
          ...(past ? { past } : {}),
          ...(count > 1 ? { repeat: count } : {}),
        })
    } else if (register.kind === 'nodes') {
      if (store.pasteNodeForest(node.id, position, register.value, count, past))
        recordRepeatChange(commandState, {
          kind: 'structural-forest-put',
          position,
          source: register.value,
          ...(past ? { past } : {}),
          ...(count > 1 ? { repeat: count } : {}),
        })
    } else if (register.kind === 'text' && register.value !== '') {
      applyTextChange(store, node, input, cursor, vim, {
        kind: 'paste',
        after: key === 'p',
        text: register.value,
        ...(count > 1 ? { count } : {}),
        ...(past ? { past } : {}),
      })
    }
  }

  /** Normal `gJ`: join this node with the following siblings; a count joins that many. */
  const joinNodes = (spaced: boolean): void => {
    const state = store.getSnapshot()
    if (state.status !== 'ready') return
    const located = locateNode(state.document, node.id)
    if (located === undefined) return
    const span = Math.min(Math.max(2, count), located.siblings.length - located.index)
    if (store.joinNodes({ count }, spaced)) {
      recordRepeatChange(commandState, { kind: 'structural-join', span, spaced })
      vim.syncImageCaretToFocus()
    }
  }

  if (pending.prefix === 'g') {
    clearPending(commandState)
    if (!visual && pending.operator === undefined && (event.key === 'p' || event.key === 'P')) {
      putRegister(event.key, true)
    } else if (!visual && pending.operator === undefined && event.key === 'J') {
      joinNodes(false)
    } else if (!visual && pending.operator === undefined && event.key === 'v') {
      vim.restoreVisual()
    } else if (event.key === 'e') {
      if (pending.operator !== undefined && !visual) {
        applyOperatorMotion(pending.operator, 'ge', totalCount)
      } else {
        const range = textMotion(node.text, motionCursor, 'ge', count)
        if (range !== undefined) move(range.target)
      }
    } else if (
      !visual &&
      pending.operator === undefined &&
      (event.key === 'u' || event.key === 'U' || event.key === '~')
    ) {
      // `gu`, `gU`, and `g~` wait for a motion; a count typed before the `g` stays with the operator.
      commandState.pending = { count: pending.count, motionCount: '', operator: event.key }
    } else if (!visual && pending.operator === undefined && event.key === 'g') {
      // As in Vim, `{count}gg` goes to the counted row like `{count}G`.
      if (pending.count === '') vim.moveBoundary('parent', cursor)
      else vim.moveBoundary('last', cursor, count)
    } else if (!visual && pending.operator === undefined && (event.key === 'j' || event.key === 'k')) {
      // `j` and `k` already move by displayed line, so `gj` and `gk` are the same motions.
      commandState.pending = { count: pending.count, motionCount: '' }
      return handleVimKey(event, store, node, vim, shortcuts)
    } else if (!visual && pending.operator === undefined && pending.count === '' && event.key === 'd') {
      store.enter()
      vim.syncImageCaretToFocus()
    }
    return handled()
  }

  if (pending.prefix === 'z') {
    clearPending(commandState)
    const fold = FOLD_COMMANDS[event.key]
    if (fold !== undefined) vim.fold(fold, node.id)
    return handled()
  }

  if (pending.prefix === 'i' || pending.prefix === 'a') {
    clearPending(commandState)
    if (isTextObjectKey(event.key)) {
      const motion = pending.prefix + event.key
      if (pending.operator !== undefined && !visual) {
        applyOperatorMotion(pending.operator, motion, totalCount)
      } else if (visual) {
        const range = textMotion(node.text, motionCursor, motion, count)
        if (range !== undefined) {
          setVisualRange(commandState, node.id, range.start, Math.max(range.start, range.end - 1), true)
          setSelectionRange(input, range.start, range.end)
        }
      }
    }
    return handled()
  }

  if (appendVimCount(commandState, event.key, 'editor')) return handled()

  if (pending.operator !== undefined) {
    if (pending.operator !== 's' && event.key === pending.operator && pending.motionCount === '') {
      clearPending(commandState)
      if (pending.operator === 'u' || pending.operator === 'U' || pending.operator === '~') {
        // `guu`, `gUU`, and `g~~` act on the caret's line and, with a count, the following lines.
        applyOperatorMotion(pending.operator, 'all', parseCount(pending.count))
      } else if (pending.operator === 'd') {
        const imageCaret = vim.getCaretState(
          node.id,
          cursor,
          input.classList.contains('node-input-image-caret'),
        ).imageActive
        // One undoable command for the whole range; the register changes only after it succeeded.
        const removed = store.deleteSiblingRange(parseCount(pending.count))
        if (removed !== undefined) {
          vim.register.current =
            removed.length === 1
              ? { kind: 'node', value: cloneNode(removed[0]!), sourceIds: [removed[0]!.id] }
              : { kind: 'nodes', value: { nodes: removed.map(cloneNode), sourceIds: removed.map((entry) => entry.id) } }
          recordRepeatChange(commandState, { kind: 'structural-delete', span: removed.length })
          void store
            .copyVimContent(vimNormalClipboardContent(removed, imageCaret))
            .catch((error: unknown) => store.reportError(error))
        }
      } else if (pending.operator === 'y') {
        const count = parseCount(pending.count)
        let forest: readonly TreeNode[] | undefined
        if (count === 1) {
          vim.register.current = { kind: 'node', value: cloneNode(node), sourceIds: [node.id] }
          forest = [node]
        } else {
          const source = selectedSiblingForest(store, node.id, count)
          if (source !== undefined) {
            vim.register.current = { kind: 'nodes', value: source }
            forest = source.nodes
          }
        }
        if (forest !== undefined)
          void store
            .copyVimContent(
              vimYankClipboardContent(
                forest,
                vim.getCaretState(node.id, cursor, input.classList.contains('node-input-image-caret')).imageActive,
              ),
            )
            .catch((error: unknown) => store.reportError(error))
      } else
        applyTextChange(store, node, input, cursor, vim, {
          kind: 'change',
          motion: 'all',
          count: parseCount(pending.count),
        })
      return handled()
    }
    // `s` after a case operator is not a surround; it falls through and cancels the command.
    if (event.key === 's' && (pending.operator === 'd' || pending.operator === 'y' || pending.operator === 'c')) {
      if (pending.operator === 'y') {
        commandState.pending = { ...pending, operator: 's' }
      } else
        commandState.pending = {
          count: '',
          motionCount: '',
          surround: { stage: 'target', operation: pending.operator === 'd' ? 'delete' : 'change', count },
        }
      return handled()
    }
    if (event.key === 's' && pending.operator === 's') {
      if (pending.count !== '' || pending.motionCount !== '') {
        clearPending(commandState)
        return handled()
      }
      const range = surroundLineRange(node.text, cursor)
      commandState.pending = {
        count: '',
        motionCount: '',
        surround: { stage: 'delimiter', start: range.start, end: range.end },
      }
      return handled()
    }
    if (beginVimCharacter(commandState, event.key, 'operator')) return handled()
    if (event.key === 'g') {
      commandState.pending = {
        count: pending.count,
        motionCount: pending.motionCount,
        operator: pending.operator,
        prefix: 'g',
      }
      return handled()
    }
    if (event.key === 'i' || event.key === 'a') {
      commandState.pending = {
        count: pending.count,
        motionCount: pending.motionCount,
        operator: pending.operator,
        prefix: event.key,
      }
      return handled()
    }
    if (event.key === ';' || event.key === ',') {
      const motion = repeatedFindMotion(commandState.lastFind, event.key === ',')
      clearPending(commandState)
      if (motion !== undefined) applyOperatorMotion(pending.operator, motion, totalCount)
      return handled()
    }
    clearPending(commandState)
    if (
      (event.key === 'j' || event.key === 'k') &&
      (pending.operator === 'd' || pending.operator === 'y' || pending.operator === 'c')
    ) {
      vim.verticalOperator(node.id, pending.operator, event.key === 'j' ? 'down' : 'up', totalCount)
      return handled()
    }
    if (isTextMotion(event.key)) {
      if (node.attachment !== undefined && cursor === node.text.length) return handled()
      applyOperatorMotion(pending.operator, event.key, totalCount)
    }
    return handled()
  }

  if (beginVimCharacter(commandState, event.key, visual ? 'visual' : 'normal')) return handled()
  if (event.key === ';' || event.key === ',') {
    clearPending(commandState)
    const motion = repeatedFindMotion(commandState.lastFind, event.key === ',')
    if (motion !== undefined) {
      const range = textMotion(node.text, motionCursor, motion, count)
      if (range !== undefined) move(range.target)
    }
    return handled()
  }
  if (!visual && (event.key === 'd' || event.key === 'y' || event.key === 'c')) {
    commandState.pending = { count: pending.count, motionCount: pending.motionCount, operator: event.key }
    return handled()
  }
  if (visual && (event.key === 'i' || event.key === 'a')) {
    commandState.pending = { count: pending.count, motionCount: pending.motionCount, prefix: event.key }
    return handled()
  }
  clearPending(commandState)

  if (!visual && event.key === '/' && store.getSnapshot().status === 'ready') {
    const occurrence = snapshot.status === 'ready' ? activeAgendaOccurrence(snapshot.agenda) : undefined
    store.search.begin({
      nodeId: node.id,
      offset: cursor,
      ...(occurrence === undefined ? {} : { day: occurrence.day }),
    })
    return handled()
  }
  if (!visual && (event.key === 'n' || event.key === 'N')) {
    const occurrence = snapshot.status === 'ready' ? activeAgendaOccurrence(snapshot.agenda) : undefined
    store.search.navigate(
      {
        nodeId: node.id,
        offset: cursor,
        ...(occurrence === undefined ? {} : { day: occurrence.day }),
      },
      event.key === 'n' ? 1 : -1,
      count,
    )
    return handled()
  }

  if (!visual && (event.key === 'h' || event.key === 'l')) {
    const caret = vim.getCaretState(node.id, cursor, input.classList.contains('node-input-image-caret'))
    const direction = event.key === 'h' ? 'left' : 'right'
    let rows: readonly TreeNode[] | undefined
    let index = 0
    const next = horizontalNavigation({
      node,
      caret,
      direction,
      count,
      adjacent: () => {
        if (snapshot.status !== 'ready') return undefined
        if (rows === undefined) {
          rows = store.getVisibleRows().map((row) => row.node)
          if (snapshot.location.currentParentId !== null)
            rows = [requireNode(snapshot.document, snapshot.location.currentParentId).node, ...rows]
          index = rows.findIndex((row) => row.id === node.id)
        }
        if (index < 0) return undefined
        index += direction === 'left' ? -1 : 1
        return rows[index]
      },
    })
    const crossed = next.node.id !== node.id
    if (crossed) store.selectNode(next.node.id, next.caret.cursor)
    vim.applyCaretState(next.node.id, next.caret, crossed)
  } else if (isTextMotion(event.key)) {
    const range = textMotion(node.text, motionCursor, event.key, count)
    if (range !== undefined) move(range.target)
  } else if (!visual && (event.key === 'i' || event.key === 'a' || event.key === 'I' || event.key === 'A')) {
    // A count repeats the typed text when Escape completes the session (`3ia<Esc>` inserts `aaa`).
    const entry = event.key
    vim.beginInsert(node.id, node.text, insertPosition(node.text, cursor, entry), {
      kind: 'insert',
      entry,
      ...(count > 1 ? { count } : {}),
    })
    vim.setMode('insert')
    setCaret(input, insertPosition(node.text, cursor, entry))
  } else if (!visual && event.key === 'R') {
    vim.beginReplace(node.id, input, node.text, cursor, count)
    vim.setMode('replace')
    setCaret(input, cursor)
  } else if (!visual && (event.key === 'o' || event.key === 'O')) {
    if (pending.count !== '') {
      clearPending(commandState)
      return handled()
    }
    const state = store.getSnapshot()
    const headingSelected =
      state.status === 'ready' &&
      state.location.currentParentId === node.id &&
      state.location.selectedNodeId === node.id
    if (event.key === 'o') {
      const created = headingSelected ? store.createChild() : store.createSibling('after')
      if (created) {
        if (headingSelected) vim.beginStructuralChildOpen()
        else vim.beginStructuralOpen('after')
        vim.setMode('insert')
      }
    } else {
      if (headingSelected) return handled()
      if (store.createSibling('before')) {
        vim.beginStructuralOpen('before')
        vim.setMode('insert')
      }
    }
  } else if (!visual && event.key === 'v') {
    setVisualRange(commandState, node.id, cursor, cursor, node.text.length > 0)
    vim.setMode('visual')
    setSelectionRange(input, cursor, moveCharacterOffset(node.text, cursor, 1))
  } else if (!visual && event.key === 'V') {
    // A sibling range would reach real siblings that a keyword view does not list (§20.16.4).
    if (snapshot.status === 'ready' && snapshot.keywordView !== undefined) return handled()
    if (vim.nodeVisual.enter(node.id)) {
      setSelectionRange(input, cursor, cursor)
      vim.setMode('visual-node')
    }
  } else if (visual && snapshot.status === 'ready' && ['j', 'k', 'J', 'K'].includes(event.key)) {
    // Tree and an Agenda direct match share display-line Visual motion confined to the node's text.
    const direction = event.key.toLowerCase() === 'j' ? 'down' : 'up'
    if (input.getBoundingClientRect().width === 0) return handled()
    const measured = visualTextGeometry(input)
    const goal = commandState.verticalGoal
    const viewportWidth = input.ownerDocument.documentElement.clientWidth
    const focusToken = snapshot.status === 'ready' ? snapshot.focus.token : undefined
    const left =
      goal?.nodeId === node.id &&
      goal.cursor === motionCursor &&
      goal.viewportWidth === viewportWidth &&
      goal.text === node.text &&
      goal.focusToken === focusToken
        ? goal.left
        : measured.position(motionCursor).left
    let target = motionCursor
    try {
      const steps = count * (event.key === 'J' || event.key === 'K' ? 10 : 1)
      for (let step = 0; step < steps; step += 1) {
        const next = visualLineCursor(node.text, measured.position, target, direction, left)
        if (next === undefined) break
        target = next
      }
    } finally {
      measured.dispose()
    }
    move(target)
    commandState.verticalGoal = { nodeId: node.id, cursor: target, left, viewportWidth, focusToken, text: node.text }
    vim.revealVerticalCaret({ nodeId: node.id, cursor: target })
  } else if (!visual && (['j', 'k', 'J', 'K'].includes(event.key) || normalArrow)) {
    const direction = event.key.toLowerCase() === 'j' || event.key === 'ArrowDown' ? 'down' : 'up'
    const geometries = new Map<string, ReturnType<typeof visualTextGeometry>>()
    const geometry = (target: TreeNode): ReturnType<typeof visualTextGeometry> | undefined => {
      const existing = geometries.get(target.id)
      if (existing !== undefined) return existing
      const element =
        target.id === node.id
          ? input
          : target.id === (snapshot.status === 'ready' ? snapshot.location.currentParentId : null)
            ? input.ownerDocument.querySelector<HTMLElement>('.current-parent-input')
            : input.ownerDocument.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(target.id)}"] .node-input`)
      if (element !== null && element.getBoundingClientRect().width === 0) return undefined
      const result =
        element === null
          ? unmountedNodeGeometry(target, store.getVisibleRows().find((row) => row.node.id === target.id)?.depth ?? 0)
          : visualTextGeometry(element)
      if (result === undefined) return undefined
      geometries.set(target.id, result)
      return result
    }
    const startingGeometry = geometry(node)
    const goal = commandState.verticalGoal
    const viewportWidth = input.ownerDocument.documentElement.clientWidth
    const initialCaret = vim.getCaretState(node.id, cursor, input.classList.contains('node-input-image-caret'))
    let previousCaret = initialCaret
    let preferredLeft =
      goal !== undefined &&
      goal.nodeId === node.id &&
      goal.cursor === cursor &&
      goal.viewportWidth === viewportWidth &&
      goal.text === node.text &&
      goal.focusToken === (snapshot.status === 'ready' ? snapshot.focus.token : undefined)
        ? goal.left
        : (startingGeometry?.position(cursor).left ?? 0)
    try {
      navigateVertically({
        store,
        node,
        caret: initialCaret,
        direction,
        count: count * (event.key === 'J' || event.key === 'K' ? 10 : 1),
        applyCaretState: (nodeId, caret, fromFocus) => {
          const state = store.getSnapshot()
          if (
            startingGeometry !== undefined &&
            state.status === 'ready' &&
            fromFocus &&
            previousCaret.imageActive &&
            !caret.imageActive
          )
            preferredLeft =
              geometry(requireNode(state.document, nodeId).node)?.position(caret.cursor).left ?? preferredLeft
          previousCaret = caret
          if (fromFocus === undefined) vim.applyCaretState(nodeId, caret)
          else vim.applyCaretState(nodeId, caret, fromFocus)
          if (state.status === 'ready' && startingGeometry !== undefined) {
            commandState.verticalGoal = {
              nodeId,
              cursor: caret.cursor,
              left: preferredLeft,
              viewportWidth,
              focusToken: state.focus.token,
              text: requireNode(state.document, nodeId).node.text,
            }
          }
        },
        textLineCursor: (target, cursor, entering, resetColumn) => {
          if (startingGeometry === undefined) return undefined
          if (resetColumn) preferredLeft = 0
          const measured = geometry(target)
          return measured === undefined
            ? undefined
            : visualLineCursor(target.text, measured.position, cursor, direction, preferredLeft, entering)
        },
      })
    } finally {
      for (const measured of geometries.values()) measured.dispose()
    }
    vim.revealVerticalCaret()
  } else if (visual && event.key === 'v') {
    leaveVisual(vim, node, input, motionCursor, node.text.length)
  } else if (visual && event.key === 'o') {
    const anchor = commandState.visualAnchor ?? cursor
    const focus = commandState.visualFocus ?? cursor
    setVisualRange(commandState, node.id, focus, anchor, node.text.length > 0)
    setSelectionRange(input, Math.min(anchor, focus), moveCharacterOffset(node.text, Math.max(anchor, focus), 1))
  } else if (visual && (event.key === 'd' || event.key === 'y' || event.key === 'x')) {
    if (selection.start !== selection.end) {
      vim.register.current = { kind: 'text', value: node.text.slice(selection.start, selection.end) }
    }
    if (event.key === 'y')
      void store
        .copyVimContent(vimSelectionClipboardContent(node.text, selection.start, selection.end))
        .catch((error: unknown) => store.reportError(error))
    if (event.key !== 'y' && selection.start !== selection.end) {
      store.replaceTextRange(node.id, selection.start, selection.end, '')
      vim.imageTextCursor.current = undefined
      recordRepeatChange(commandState, {
        kind: 'delete',
        motion: 'x',
        count: characterCount(node.text, selection.start, selection.end),
      })
    }
    leaveVisual(
      vim,
      node,
      input,
      selection.start,
      node.text.length - (event.key === 'y' ? 0 : selection.end - selection.start),
    )
  } else if (visual && (event.key === 'c' || event.key === 's')) {
    if (selection.start !== selection.end) {
      vim.register.current = { kind: 'text', value: node.text.slice(selection.start, selection.end) }
      const nextText = node.text.slice(0, selection.start) + node.text.slice(selection.end)
      // The Insert that follows shares this change's undo step, as in Vim.
      store.replaceTextRange(node.id, selection.start, selection.end, '', true)
      vim.beginInsert(node.id, nextText, selection.start, {
        kind: 'change',
        motion: 'x',
        count: characterCount(node.text, selection.start, selection.end),
      })
      vim.scheduleCaret(input, selection.start)
    }
    clearVisualRange(commandState)
    vim.setMode('insert')
  } else if (visual && event.key === 'S') {
    if (selection.start !== selection.end)
      commandState.pending = {
        count: '',
        motionCount: '',
        surround: { stage: 'delimiter', start: selection.start, end: selection.end, fromVisual: true },
      }
  } else if (visual && (event.key === 'u' || event.key === 'U' || event.key === '~')) {
    applyVisualCase(
      store,
      node,
      input,
      vim,
      selection,
      event.key === '~' ? 'toggle' : event.key === 'u' ? 'lower' : 'upper',
    )
  } else if (visual && (event.key === 'p' || event.key === 'P')) {
    const register = vim.register.current
    if (register.kind === 'text' && register.value !== '' && selection.start !== selection.end) {
      // A count repeats the incoming value once, before the replacement (`docs/PRODUCT.md` §20.2.20).
      const incoming = register.value.repeat(count)
      const removed = node.text.slice(selection.start, selection.end)
      // A rejected edit (persistence lock) leaves the register, the mode, and the selection alone.
      if (store.replaceTextRange(node.id, selection.start, selection.end, incoming)) {
        // `p` exchanges: the removed selection becomes the register. `P` keeps the incoming one.
        if (event.key === 'p') vim.register.current = { kind: 'text', value: removed }
        // `gv` after a Visual put selects the incoming text (T7).
        // The last incoming character may be an emoji, so its start, not the last code unit, ends the range.
        const lastIncoming = selection.start + characterStart(incoming, incoming.length - 1)
        rememberTextVisual(commandState, node.id, selection.start, lastIncoming, true)
        vim.imageTextCursor.current = undefined
        recordRepeatChange(commandState, {
          kind: 'overwrite',
          text: incoming,
          replaced: characterBoundaries(removed).length - 1,
        })
        leaveVisual(
          vim,
          node,
          input,
          lastIncoming,
          node.text.length - (selection.end - selection.start) + incoming.length,
        )
      }
    }
  } else if (visual && (event.key === '>' || event.key === '<')) {
    // Moves the whole current subtree; the character selection stays selected afterwards.
    vim.shiftCurrentNode(node.id, event.key === '>' ? 'in' : 'out', count, selection, cursor)
  } else if (!visual && event.key === 'x') {
    // `x` is `dl`: it deletes characters up to the end of the caret's line, never its line break.
    applyTextChange(store, node, input, cursor, vim, { kind: 'delete', motion: 'l', count })
  } else if (!visual && event.key === 'X') {
    applyTextChange(store, node, input, cursor, vim, { kind: 'delete', motion: 'X', count })
  } else if (!visual && event.key === 's') {
    applyTextChange(store, node, input, cursor, vim, { kind: 'substitute', count })
  } else if (!visual && (event.key === 'D' || event.key === 'C')) {
    // `D` and `C` are `d$` and `c$`, so a count reaches the end of a following line.
    applyTextChange(store, node, input, cursor, vim, {
      kind: event.key === 'D' ? 'delete' : 'change',
      motion: '$',
      count,
    })
  } else if (!visual && event.key === 'Y') {
    // `Y` is `y$`: it has the same no-op on an image caret and never replaces the repeatable change.
    if (node.attachment === undefined || cursor !== node.text.length)
      applyTextChange(store, node, input, cursor, vim, { kind: 'yank', motion: '$', count })
  } else if (!visual && event.key === 'S') {
    // `S` is `cc`: it clears the caret's line and, with a count, the following lines.
    applyTextChange(store, node, input, cursor, vim, { kind: 'change', motion: 'all', count })
  } else if (!visual && event.key === '~') {
    applyTextChange(store, node, input, cursor, vim, { kind: 'case', mode: 'toggle', count })
  } else if (!visual && (event.key === 'p' || event.key === 'P')) {
    putRegister(event.key, false)
  } else if (!visual && event.key === '.') {
    const last = commandState.lastChange
    if (last !== undefined) {
      if (last.kind === 'number') {
        const amount = pending.count === '' ? last.amount : Math.sign(last.amount) * count
        const change: VimTextChange = { kind: 'number', amount }
        if (applyTextChange(store, node, input, cursor, vim, change, true) !== undefined)
          recordRepeatChange(commandState, change)
        return handled()
      }
      if (last.kind.startsWith('structural-')) {
        for (let index = 0; index < count; index += 1) {
          if (!vim.repeatStructural(last as VimStructuralChange, cursor)) break
        }
        return handled()
      }
      if (last.kind.startsWith('surround-')) {
        let text = node.text
        let position = cursor
        for (let index = 0; index < count; index += 1) {
          const result = applySurround(store, node, input, text, position, vim, last as VimSurroundChange)
          if (result === undefined) break
          text = result.text
          position = result.cursor
        }
        return handled()
      }
      // As in Vim, a count before `.` replaces the count of a counted text change instead of
      // repeating the change (`3x` then `2.` deletes two characters), and later dots keep it.
      const recounted = pending.count === '' ? undefined : withRepeatCount(last as VimTextChange, count)
      if (recounted !== undefined) {
        if (applyTextChange(store, node, input, cursor, vim, recounted, true) !== undefined)
          recordRepeatChange(commandState, recounted)
        return handled()
      }
      // A completed Insert-session change (insert/change/substitute) replays at the current caret in
      // whatever node is current, including another one (PRODUCT §20.2.19). Whether the session was
      // recorded at all is decided when it finishes, so no origin-node guard belongs here.
      let text = node.text
      let position = cursor
      for (let index = 0; index < count; index += 1) {
        const result = applyTextChange(store, { ...node, text }, input, position, vim, last as VimTextChange, true)
        if (result === undefined) break
        text = result.text
        position = result.cursor
      }
    }
  } else if (!visual && event.key === 'g') {
    commandState.pending = { count: pending.count, motionCount: '', prefix: 'g' }
  } else if (!visual && event.key === 'z') {
    // A count before a fold command is discarded: Vim's fold keys take no count, and keeping the
    // digits pending would let the following key be read as a command continuation.
    commandState.pending = { count: pending.count, motionCount: '', prefix: 'z' }
  } else if (!visual && event.key === 'G') {
    if (pending.count === '') vim.moveBoundary('last', cursor)
    else vim.moveBoundary('last', cursor, count)
  } else if (!visual && event.key === 'u') {
    if (pending.count !== '') {
      clearPending(commandState)
      return handled()
    }
    store.undo()
    vim.syncImageCaretToFocus()
  } else if (!visual && (event.key === 'H' || event.key === 'M' || event.key === 'L')) {
    // `3H` and `3L` count rows from the top and bottom of the viewport; `M` takes no count, as in Vim.
    vim.moveViewport(node.id, event.key === 'H' ? 'top' : event.key === 'M' ? 'middle' : 'bottom', cursor, count)
  } else if (!visual && event.key === 'Enter') {
    if (pending.count !== '') {
      clearPending(commandState)
      return handled()
    }
    if (node.attachment !== undefined && cursor === node.text.length) {
      vim.setImageCaret(node.id, true)
      vim.openAttachment(node.attachment.id)
    } else {
      const link = linkAtPosition(node.links, cursor)
      const keyword = link === undefined ? store.keywordOccurrence(node.id, cursor) : undefined
      if (link !== undefined) window.open(link.url, '_blank', 'noopener,noreferrer')
      else if (keyword !== undefined && store.openKeyword(keyword, cursor)) vim.syncImageCaretToFocus()
    }
  } else return false
  return handled()
}

/**
 * Apply a surround command as one edit so it is a single undoable change and links inside the
 * surrounded range keep their offsets. Returns false when the command matched nothing.
 */
function applySurround(
  store: EditorStore,
  node: TreeNode,
  input: HTMLElement,
  text: string,
  cursor: number,
  vim: VimKeyboardState,
  change: VimSurroundChange,
): { text: string; cursor: number } | undefined {
  const result = calculateSurround(text, cursor, change)
  if (result === undefined) return undefined
  store.replaceTextRanges(node.id, result.edits)
  // An unchanged text produces no store update and no render to consume deferred work.
  syncImageCaretAtCursor(
    vim,
    node,
    input,
    result.cursor,
    result.nextText.length,
    result.nextText === text ? 'immediate' : 'after-edit',
  )
  recordRepeatChange(vim.commandState, change)
  return { text: result.nextText, cursor: result.cursor }
}

/**
 * The change `.` replays when a count precedes it: the same command with that count, so `3.` after
 * `cc` changes three lines. A character Visual put has no count of its own and returns undefined, so
 * it repeats the given number of times instead.
 */
function withRepeatCount(change: VimTextChange, count: number): VimTextChange | undefined {
  if (change.kind === 'number') return undefined
  if (change.kind === 'overwrite') return change.count === undefined ? undefined : { ...change, count }
  return { ...change, count }
}

/** The whole characters in `[start, end)`, the count the character motion `x` replays. */
function characterCount(text: string, start: number, end: number): number {
  return characterBoundaries(text.slice(start, end)).length - 1
}

function selectedSiblingForest(
  store: EditorStore,
  nodeId: string,
  count: number,
): { nodes: TreeNode[]; sourceIds: string[] } | undefined {
  const state = store.getSnapshot()
  if (state.status !== 'ready') return undefined
  // Counted `dd`/`yy` operate on the node's own actual siblings, whatever depth it is displayed at.
  const located = locateNode(state.document, nodeId)
  if (located === undefined) return undefined
  const selected = located.siblings.slice(located.index, located.index + count)
  if (selected.length === 0) return undefined
  return { nodes: selected.map(cloneNode), sourceIds: selected.map((candidate) => candidate.id) }
}

function applyTextChange(
  store: EditorStore,
  node: TreeNode,
  input: HTMLElement,
  cursor: number,
  vim: VimKeyboardState,
  change: VimTextChange,
  replay = false,
): { text: string; cursor: number } | undefined {
  const result = calculateTextChange(node.text, cursor, change, replay, node.links ?? [])
  if (result === undefined) return undefined
  if (result.registerText !== undefined) vim.register.current = { kind: 'text', value: result.registerText }
  if (result.kind === 'yank') {
    // Vim leaves the caret on the first yanked character, so `yiw` and `yb` move it back.
    if (result.start !== cursor) syncImageCaretAtCursor(vim, node, input, result.start)
    return undefined
  }
  if (replay && result.nextText === node.text) return undefined
  if (result.nextText !== node.text) {
    // A case change rewrites around hyperlinks as one edit list; every other change is one range.
    if (result.edits === undefined) {
      // A change that enters Insert shares its undo step with the text typed there, as in Vim.
      const applied =
        !replay && (change.kind === 'change' || change.kind === 'substitute')
          ? store.replaceTextRange(node.id, result.start, result.end, result.inserted, true)
          : store.replaceTextRange(node.id, result.start, result.end, result.inserted)
      if (change.kind === 'number' && applied === false) return undefined
    } else store.replaceTextRanges(node.id, result.edits)
    vim.imageTextCursor.current = undefined
  }
  if (!replay && (change.kind === 'change' || change.kind === 'substitute')) {
    vim.beginInsert(node.id, result.nextText, result.start, change)
    vim.setMode('insert')
    vim.scheduleCaret(input, result.start)
  } else {
    const prior = vim.getCaretState(node.id, cursor, input.classList.contains('node-input-image-caret'))
    // Clamp to the last character before keeping the caret off a line break, so text that now ends
    // with a line break leaves the caret on that line's last character.
    const lastCharacter = characterStart(result.nextText, result.nextText.length)
    const nextCursor =
      node.attachment !== undefined && result.nextCursor >= result.nextText.length
        ? result.nextCursor
        : normalLineCursor(result.nextText, Math.min(result.nextCursor, lastCharacter))
    const next = editCaretTransition(prior, nextCursor, result.nextText.length, node.attachment !== undefined)
    // An unchanged text produces no store update and no render to consume deferred work.
    vim.applyCaretState(node.id, next, false, result.nextText === node.text ? 'immediate' : 'after-edit')
    if (!replay && result.nextText !== node.text) recordRepeatChange(vim.commandState, change)
  }
  return {
    text: result.nextText,
    cursor: normalEditCursor(result.nextCursor, result.nextText.length, node.attachment !== undefined),
  }
}

function leaveVisual(
  vim: VimKeyboardState,
  node: TreeNode,
  input: HTMLElement,
  cursor: number,
  textLength: number,
): void {
  clearVisualRange(vim.commandState)
  vim.setMode('normal')
  const nextCursor = normalEditCursor(cursor, textLength, node.attachment !== undefined)
  syncImageCaretAtCursor(vim, node, input, nextCursor, textLength, 'after-edit')
}

function applyVisualCase(
  store: EditorStore,
  node: TreeNode,
  input: HTMLElement,
  vim: VimKeyboardState,
  selection: { start: number; end: number },
  mode: 'toggle' | 'lower' | 'upper',
): void {
  if (selection.start === selection.end) return
  const edits = caseEdits(node.text, node.links ?? [], selection.start, selection.end, mode)
  const recasedLength = applySurroundEdits(node.text, edits).length
  store.replaceTextRanges(node.id, edits)
  vim.imageTextCursor.current = undefined
  // A case change that alters nothing keeps the saved change for `.`, like the operator forms.
  if (edits.length > 0)
    // The unclamped character motion `x` repeats over the same characters, line breaks included.
    recordRepeatChange(vim.commandState, {
      kind: 'case',
      mode,
      motion: 'x',
      count: characterCount(node.text, selection.start, selection.end),
    })
  // Vim leaves the cursor at the start of the operated range for a Visual-mode operator,
  // independent of the selection direction and of any length change from the case transform.
  leaveVisual(vim, node, input, selection.start, recasedLength)
}
