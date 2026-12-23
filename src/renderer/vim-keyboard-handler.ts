import { copyDeletedNodes } from './vim-structural-repeat'
import { cutRegister, forestRegister } from './vim-edit-session'
import type { KeyboardEvent } from 'react'
import type { EditorStore, NodeVisualCommand } from '../application/editor-store'
import { vimSelectionClipboardContent, vimYankClipboardContent } from '../application/vim-clipboard-content'
import { caseEdits, linkAtPosition, type TreeNode } from '../domain/document'
import {
  getCaret,
  getSelectionRange,
  setCaret,
  setSelectionRange,
  visualTextGeometry,
  visualLineCursor,
} from './editor-dom'
import {
  applyTextEdits,
  calculateTextChange,
  insertPosition,
  isTextMotion,
  isTextObjectKey,
  normalEditCursor,
  repeatedFindMotion,
  textMotion,
} from './vim-text-commands'
import type {
  VimFoldCommand,
  VimKeyboardState,
  VimPendingCommand,
  VimStructuralChange,
  VimTextChange,
} from './vim-keyboard-types'
import {
  beginVimCharacter,
  clearCommandAssembly,
  clearPending,
  discardUnfinishedCommand,
  recordRepeatChange,
  setVisualRange,
  takeNodeVisualKey,
  visualTextRange,
  takeVimCharacter,
} from './vim-command-state'
import { editCaretTransition } from './vim-caret-transition'
import { navigateNormalRows } from './vim-vertical-navigation'
import { navigateHorizontalRows } from './vim-horizontal-navigation'
import { normalLineCursor } from './vim-editing'
import { isIgnoredDigit, isNeutralKeydown } from './vim-key-aliases'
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

/** `Ctrl+A` and `Ctrl+X` never complete an operator or awaited character. */
export function handleVimNumberKey(
  event: KeyboardEvent<HTMLElement>,
  store: EditorStore,
  node: TreeNode,
  vim: VimKeyboardState,
): void {
  event.preventDefault()
  const state = vim.commandState
  state.verticalGoal = undefined
  if (discardUnfinishedCommand(state)) return
  applyTextChange(store, node, event.currentTarget, getCaret(event.currentTarget), vim, {
    kind: 'number',
    amount: event.key.toLowerCase() === 'a' ? 1 : -1,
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
  const assembly = commandState.pending
  const normalArrow = vim.mode === 'normal' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')
  // Keep the desired column while assembling gj/gk. Only an actual j/k continues a pending g.
  const startsG = event.key === 'g' && assembly === undefined
  const keepsVerticalGoal =
    assembly?.prefix === 'g'
      ? assembly.operator === undefined && (event.key === 'j' || event.key === 'k')
      : startsG || ['j', 'k', 'J', 'K'].includes(event.key) || normalArrow
  if (!keepsVerticalGoal && !isIgnoredDigit(event.key)) commandState.verticalGoal = undefined
  if (vim.mode === 'visual-node') {
    event.preventDefault()
    const input = takeNodeVisualKey(commandState, event.key)
    if (input === undefined) return true

    const { prefixed } = input
    if (event.key === 'Escape' || event.key === 'V') {
      vim.setMode('normal')
      vim.syncImageCaretToFocus()
    } else if (event.key === '>' || event.key === '<') {
      if (!prefixed) vim.nodeVisual.shift(event.key === '>' ? 'in' : 'out')
    } else if (event.key === 'j' || event.key === 'k') {
      vim.nodeVisual.move(event.key === 'j' ? 'down' : 'up')
    } else if (event.key === 'J' || event.key === 'K') {
      if (!prefixed) vim.nodeVisual.move(event.key === 'J' ? 'down' : 'up', 10)
      else if (event.key === 'J') vim.nodeVisual.join()
    } else if (event.key === 'G') vim.nodeVisual.move('last')
    else if (event.key === 'g') vim.nodeVisual.move('first')
    else if (event.key === 'o') vim.nodeVisual.swap()
    else if ('ydxcspPuU~DXYCSR'.includes(event.key) && event.key.length === 1) {
      // As in Vim's linewise Visual mode, `D` and `X` delete, `Y` yanks, and `C`, `S` and `R` change.
      const command = (NODE_VISUAL_ALIASES[event.key] ?? event.key) as NodeVisualCommand
      if (!prefixed || (command !== 'p' && command !== 'P')) vim.nodeVisual.command(command)
    }
    return true
  }
  const input = event.currentTarget
  const cursor = getCaret(input)
  const visual = vim.mode === 'visual'
  // Visual commands act on the live Visual range, which is what the mode shows; the native selection
  // can still be settling after a pointer drag or a re-render (PRODUCT §20.2.20).
  const selection = (visual ? visualTextRange(commandState, node.text) : undefined) ?? getSelectionRange(input)
  const motionCursor = visual ? (commandState.visualFocus ?? cursor) : cursor
  // The image follows the text, so a Visual motion that cannot go further keeps its active end there.
  const visualOnImage = visual && node.attachment !== undefined && motionCursor === node.text.length
  const move = (target: number): void => {
    const maximum = characterStart(node.text, node.text.length)
    // A motion never leaves the caret on the line break of a nonempty line.
    const clamped = normalLineCursor(
      node.text,
      moveCharacterOffset(node.text, Math.max(0, Math.min(target, maximum)), 1, 0),
    )
    if (visual) {
      const anchor = commandState.visualAnchor ?? cursor
      setVisualRange(commandState, node.id, anchor, clamped)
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
  /** Finish a `d`, `y`, `c`, `gu`, `gU`, or `g~` operator once its motion is known. */
  const applyOperatorMotion = (operator: NonNullable<VimPendingCommand['operator']>, motion: string): void => {
    if (operator === 'u' || operator === 'U' || operator === '~') {
      applyTextChange(store, node, input, cursor, vim, { kind: 'case', mode: CASE_OPERATOR_MODES[operator], motion })
      return
    }
    applyTextChange(store, node, input, cursor, vim, { kind: operatorChangeKind(operator), motion })
  }
  const moveBy = (motion: string): void => {
    if (visualOnImage && ['l', 'w', 'W', 'e', 'E', '$'].includes(motion)) return
    const range = textMotion(node.text, motionCursor, motion)
    // `T` next to its character does not move.
    if (range === undefined || (visualOnImage && motion.startsWith('T') && range.target === motionCursor)) return
    move(range.target)
  }

  if (event.key === 'Escape') {
    const exitCursor = visual ? motionCursor : selection.start
    clearCommandAssembly(commandState)
    vim.setMode('normal')
    syncImageCaretAtCursor(vim, node, input, exitCursor)
    return handled()
  }
  const pending = commandState.pending

  const character = takeVimCharacter(commandState, event.key)
  if (character !== undefined) {
    if (character.kind === 'replace' && !visual) applyTextChange(store, node, input, cursor, vim, character)
    else if (character.kind === 'find') {
      if (character.operator !== undefined && !visual) applyOperatorMotion(character.operator, character.motion)
      else moveBy(character.motion)
    }
    return handled()
  }

  const snapshot = store.getSnapshot()

  /** `p`/`P`, or `gp`/`gP` when `past`: put the register and leave the caret after the inserted content. */
  const putRegister = (key: 'p' | 'P', past: boolean): void => {
    const register = vim.register.current
    const position = key === 'p' ? 'after' : 'before'
    if (register.kind === 'nodes') {
      if (store.pasteNodeForest(node.id, position, register.value, past))
        recordRepeatChange(commandState, {
          kind: 'structural-forest-put',
          position,
          source: register.value,
          ...(past ? { past } : {}),
        })
    } else if (register.kind === 'text' && register.value !== '') {
      applyTextChange(store, node, input, cursor, vim, {
        kind: 'paste',
        after: key === 'p',
        text: register.value,
        ...(past ? { past } : {}),
      })
    }
  }

  /** Normal `gJ`: join this node with the next sibling. */
  const joinNodes = (): void => {
    const span = store.joinNodes()
    if (span > 0) {
      recordRepeatChange(commandState, { kind: 'structural-join', span })
      vim.syncImageCaretToFocus()
    }
  }

  if (pending?.prefix === 'g') {
    clearPending(commandState)
    if (!visual && pending.operator === undefined && (event.key === 'p' || event.key === 'P')) {
      putRegister(event.key, true)
    } else if (!visual && pending.operator === undefined && event.key === 'J') {
      joinNodes()
    } else if (event.key === 'e') {
      if (pending.operator !== undefined && !visual) applyOperatorMotion(pending.operator, 'ge')
      else moveBy('ge')
    } else if (
      !visual &&
      pending.operator === undefined &&
      (event.key === 'u' || event.key === 'U' || event.key === '~')
    ) {
      // `gu`, `gU`, and `g~` wait for a motion.
      commandState.pending = { operator: event.key }
    } else if (!visual && pending.operator === undefined && event.key === 'g') {
      vim.moveBoundary('parent')
    } else if (
      pending.operator === undefined &&
      (event.key === 'j' || event.key === 'k' || (visual && ['u', 'U', '~'].includes(event.key)))
    ) {
      // Reuse the display-line motions and the direct Visual case commands.
      return handleVimKey(event, store, node, vim, shortcuts)
    } else if (!visual && pending.operator === undefined && event.key === 'd') {
      store.enter(cursor)
      vim.syncImageCaretToFocus()
    }
    return handled()
  }

  if (pending?.prefix === 'z') {
    clearPending(commandState)
    const fold = FOLD_COMMANDS[event.key]
    if (fold !== undefined) vim.fold(fold, node.id)
    return handled()
  }

  if (pending?.prefix === 'i' || pending?.prefix === 'a') {
    clearPending(commandState)
    if (isTextObjectKey(event.key)) {
      const motion = pending.prefix + event.key
      if (pending.operator !== undefined && !visual) {
        applyOperatorMotion(pending.operator, motion)
      } else if (visual) {
        const range = textMotion(node.text, motionCursor, motion)
        if (range !== undefined && range.end > range.start) {
          setVisualRange(commandState, node.id, range.start, characterStart(node.text, range.end - 1))
          setSelectionRange(input, range.start, range.end)
        }
      }
    }
    return handled()
  }

  if (pending?.operator !== undefined) {
    if (event.key === pending.operator) {
      clearPending(commandState)
      if (pending.operator === 'd') {
        const imageCaret = vim.getCaretState(
          node.id,
          cursor,
          input.classList.contains('node-input-image-caret'),
        ).imageActive
        // The register changes only after the deletion succeeded.
        const removed = store.deleteSiblingRange(1)
        if (removed !== undefined) {
          vim.register.current = cutRegister(removed)
          recordRepeatChange(commandState, { kind: 'structural-delete', span: removed.length })
          copyDeletedNodes(store, removed, imageCaret)
        }
      } else if (pending.operator === 'y') {
        const imageCaret = vim.getCaretState(
          node.id,
          cursor,
          input.classList.contains('node-input-image-caret'),
        ).imageActive
        yankBranch(store, node, vim.register, imageCaret)
      } else {
        // `cc`, `guu`, `gUU`, and `g~~` act on the caret's line.
        applyOperatorMotion(pending.operator, 'all')
      }
      return handled()
    }
    if (beginVimCharacter(commandState, event.key, 'operator')) return handled()
    if (event.key === 'g' || event.key === 'i' || event.key === 'a') {
      commandState.pending = { operator: pending.operator, prefix: event.key }
      return handled()
    }
    if (event.key === ';' || event.key === ',') {
      const motion = repeatedFindMotion(commandState.lastFind, event.key === ',')
      clearPending(commandState)
      if (motion !== undefined) applyOperatorMotion(pending.operator, motion)
      return handled()
    }
    clearPending(commandState)
    if (
      (event.key === 'j' || event.key === 'k') &&
      (pending.operator === 'd' || pending.operator === 'y' || pending.operator === 'c')
    ) {
      vim.verticalOperator(node.id, pending.operator, event.key === 'j' ? 'down' : 'up')
      return handled()
    }
    if (isTextMotion(event.key)) {
      if (node.attachment !== undefined && cursor === node.text.length) return handled()
      applyOperatorMotion(pending.operator, event.key)
    }
    return handled()
  }

  if (beginVimCharacter(commandState, event.key, visual ? 'visual' : 'normal')) return handled()
  if (event.key === ';' || event.key === ',') {
    clearPending(commandState)
    const motion = repeatedFindMotion(commandState.lastFind, event.key === ',')
    if (motion !== undefined) moveBy(motion)
    return handled()
  }
  if (!visual && (event.key === 'd' || event.key === 'y' || event.key === 'c')) {
    commandState.pending = { operator: event.key }
    return handled()
  }
  if (visual && (event.key === 'i' || event.key === 'a')) {
    commandState.pending = { prefix: event.key }
    return handled()
  }

  if (!visual && (event.key === 'h' || event.key === 'l')) {
    const caret = vim.getCaretState(node.id, cursor, input.classList.contains('node-input-image-caret'))
    const direction = event.key === 'h' ? 'left' : 'right'
    const next = navigateHorizontalRows({ store, node, caret, direction })
    const crossed = next.node.id !== node.id
    if (crossed) store.selectNode(next.node.id, next.caret.cursor)
    vim.applyCaretState(next.node.id, next.caret, crossed)
  } else if (isTextMotion(event.key)) moveBy(event.key)
  else if (!visual && (event.key === 'i' || event.key === 'a' || event.key === 'I' || event.key === 'A')) {
    const entry = event.key
    vim.beginInsert(node.id, node.text, insertPosition(node.text, cursor, entry), { kind: 'insert', entry })
    vim.setMode('insert')
    setCaret(input, insertPosition(node.text, cursor, entry))
  } else if (!visual && (event.key === 'o' || event.key === 'O')) {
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
    setVisualRange(commandState, node.id, cursor, cursor)
    vim.setMode('visual')
    setSelectionRange(input, cursor, moveCharacterOffset(node.text, cursor, 1))
  } else if (!visual && event.key === 'V') {
    if (vim.nodeVisual.enter(node.id)) {
      setSelectionRange(input, cursor, cursor)
      vim.setMode('visual-node')
    }
  } else if (visual && snapshot.status === 'ready' && ['j', 'k', 'J', 'K'].includes(event.key)) {
    // Display-line Visual motion stays confined to the node's text.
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
      const steps = event.key === 'J' || event.key === 'K' ? 10 : 1
      for (let step = 0; step < steps; step += 1) {
        const next = visualLineCursor(node.text, measured.position, target, direction, left)
        if (next === undefined) break
        target = next
      }
    } finally {
      measured.dispose()
    }
    if (!visualOnImage || target !== motionCursor) move(target)
    // `move` keeps the active end off a line break, and the desired column belongs to that end.
    target = commandState.visualFocus ?? target
    commandState.verticalGoal = { nodeId: node.id, cursor: target, left, viewportWidth, focusToken, text: node.text }
    vim.revealVerticalCaret({ nodeId: node.id, cursor: target })
  } else if (!visual && (['j', 'k', 'J', 'K'].includes(event.key) || normalArrow)) {
    const direction = event.key.toLowerCase() === 'j' || event.key === 'ArrowDown' ? 'down' : 'up'
    navigateNormalRows({
      store,
      input,
      node,
      cursor,
      direction,
      count: event.key === 'J' || event.key === 'K' ? 10 : 1,
      vim,
    })
  } else if (visual && event.key === 'v') {
    leaveVisual(vim, node, input, motionCursor, node.text.length)
  } else if (visual && event.key === 'o') {
    const anchor = commandState.visualAnchor ?? cursor
    const focus = commandState.visualFocus ?? cursor
    setVisualRange(commandState, node.id, focus, anchor)
    setSelectionRange(input, Math.min(anchor, focus), moveCharacterOffset(node.text, Math.max(anchor, focus), 1))
  } else if (visual && (event.key === 'd' || event.key === 'y' || event.key === 'x')) {
    const hasSelection = selection.start !== selection.end
    if (event.key !== 'y') {
      const applied = hasSelection
        ? store.replaceTextRange(node.id, selection.start, selection.end, '')
        : !store.isPersistenceLocked()
      if (!applied) return handled()
    }
    if (hasSelection) {
      vim.register.current = { kind: 'text', value: node.text.slice(selection.start, selection.end) }
    }
    if (event.key === 'y')
      void store
        .copyVimContent(vimSelectionClipboardContent(node.text, selection.start, selection.end))
        .catch((error: unknown) => store.reportError(error))
    if (event.key !== 'y' && hasSelection) {
      vim.imageTextCursor.current = undefined
      recordRepeatChange(commandState, {
        kind: 'delete',
        motion: 'x',
        characters: characterCount(node.text, selection.start, selection.end),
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
      // The Insert that follows shares this change's undo step, as in Vim.
      if (!store.replaceTextRange(node.id, selection.start, selection.end, '', true)) return handled()
      vim.register.current = { kind: 'text', value: node.text.slice(selection.start, selection.end) }
      const nextText = node.text.slice(0, selection.start) + node.text.slice(selection.end)
      vim.beginInsert(node.id, nextText, selection.start, {
        kind: 'change',
        motion: 'x',
        characters: characterCount(node.text, selection.start, selection.end),
      })
      enterChangedText(vim, input, selection.start)
    } else {
      // An empty text or an image has no character to replace. `s` there records the typed text for `.`.
      applyTextChange(store, node, input, selection.start, vim, { kind: 'substitute' })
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
      const incoming = register.value
      const removed = node.text.slice(selection.start, selection.end)
      // A rejected edit (persistence lock) leaves the register, the mode, and the selection alone.
      if (store.replaceTextRange(node.id, selection.start, selection.end, incoming)) {
        // `p` exchanges: the removed selection becomes the register. `P` keeps the incoming one.
        if (event.key === 'p') vim.register.current = { kind: 'text', value: removed }
        // The last incoming character may be an emoji, so the caret goes to its start, not its last code unit.
        const lastIncoming = selection.start + characterStart(incoming, incoming.length - 1)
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
    vim.shiftCurrentNode(node.id, event.key === '>' ? 'in' : 'out', selection, cursor)
  } else if (!visual && event.key === 'x') {
    // `x` is `dl`: it deletes characters up to the end of the caret's line, never its line break.
    applyTextChange(store, node, input, cursor, vim, { kind: 'delete', motion: 'l' })
  } else if (!visual && event.key === 'X') {
    applyTextChange(store, node, input, cursor, vim, { kind: 'delete', motion: 'X' })
  } else if (!visual && event.key === 's') {
    applyTextChange(store, node, input, cursor, vim, { kind: 'substitute' })
  } else if (!visual && (event.key === 'D' || event.key === 'C')) {
    // `D` and `C` are `d$` and `c$`.
    applyTextChange(store, node, input, cursor, vim, { kind: event.key === 'D' ? 'delete' : 'change', motion: '$' })
  } else if (!visual && event.key === 'Y') {
    // `Y` is `y$`: it has the same no-op on an image caret and never replaces the repeatable change.
    if (node.attachment === undefined || cursor !== node.text.length)
      applyTextChange(store, node, input, cursor, vim, { kind: 'yank', motion: '$' })
  } else if (!visual && event.key === 'S') {
    // `S` is `cc`: it clears the caret's line.
    applyTextChange(store, node, input, cursor, vim, { kind: 'change', motion: 'all' })
  } else if (!visual && event.key === '~') {
    applyTextChange(store, node, input, cursor, vim, { kind: 'case', mode: 'toggle' })
  } else if (!visual && (event.key === 'p' || event.key === 'P')) {
    putRegister(event.key, false)
  } else if (!visual && event.key === '.') {
    const last = commandState.lastChange
    if (last?.kind.startsWith('structural-') === true) {
      const imageCaret = vim.getCaretState(
        node.id,
        cursor,
        input.classList.contains('node-input-image-caret'),
      ).imageActive
      vim.repeatStructural(last as VimStructuralChange, cursor, imageCaret)
    } else if (last !== undefined) {
      // A completed Insert-session change (insert/change/substitute) replays at the current caret in
      // whatever node is current, including another one (PRODUCT §20.2.19). Whether the session was
      // recorded at all is decided when it finishes, so no origin-node guard belongs here.
      applyTextChange(store, node, input, cursor, vim, last as VimTextChange, true)
    }
  } else if (event.key === 'g' || (!visual && event.key === 'z')) {
    commandState.pending = { prefix: event.key }
  } else if (!visual && event.key === 'G') {
    vim.moveBoundary('last')
  } else if (!visual && event.key === 'u') {
    store.undo()
    vim.syncImageCaretToFocus()
  } else if (!visual && (event.key === 'H' || event.key === 'M' || event.key === 'L')) {
    vim.moveViewport(node.id, event.key === 'H' ? 'top' : event.key === 'M' ? 'middle' : 'bottom', cursor)
  } else if (!visual && event.key === 'Enter') {
    if (node.attachment !== undefined && cursor === node.text.length) {
      vim.setImageCaret(node.id, true)
      vim.openAttachment(node.attachment.id)
    } else {
      const link = linkAtPosition(node.links, cursor)
      if (link !== undefined) window.open(link.url, '_blank', 'noopener,noreferrer')
    }
  } else return false
  return handled()
}

/** The whole characters in `[start, end)`, which the character motion `x` replays. */
function characterCount(text: string, start: number, end: number): number {
  return characterBoundaries(text.slice(start, end)).length - 1
}

/** `yy` in notes and Archive, which publishes an archived node through the notes store. */
export function yankBranch(
  store: EditorStore,
  node: TreeNode,
  register: VimKeyboardState['register'],
  imageCaret: boolean,
): void {
  register.current = forestRegister([node])
  void store
    .copyVimContent(vimYankClipboardContent([node], imageCaret))
    .catch((error: unknown) => store.reportError(error))
}

function applyTextChange(
  store: EditorStore,
  node: TreeNode,
  input: HTMLElement,
  cursor: number,
  vim: VimKeyboardState,
  change: VimTextChange,
  replay = false,
): void {
  const result = calculateTextChange(node.text, cursor, change, replay, node.links ?? [])
  if (result === undefined) return
  if (result.kind === 'yank') {
    if (result.registerText !== undefined) {
      vim.register.current = { kind: 'text', value: result.registerText }
      // An operator yank copies its text, as character Visual `y` does (`docs/PRODUCT.md` §20.2.22).
      void store
        .copyVimContent({ kind: 'text', text: result.registerText })
        .catch((error: unknown) => store.reportError(error))
    }
    // Vim leaves the caret on the first yanked character, so `yiw` and `yb` move it back.
    if (result.start !== cursor) syncImageCaretAtCursor(vim, node, input, result.start)
    return
  }
  // A change that enters Insert shares its undo step with the text typed there, as in Vim.
  const startsTyping = !replay && (change.kind === 'change' || change.kind === 'substitute')
  const changesText = result.nextText !== node.text
  if (changesText) {
    // Disjoint edits share one undo step and retain links between their ranges.
    if (result.edits !== undefined) {
      const kind = change.kind === 'case' ? 'together' : 'replay'
      if (!store.replaceTextRanges(node.id, result.edits, kind)) return
    } else {
      const applied = startsTyping
        ? store.replaceTextRange(node.id, result.start, result.end, result.inserted, true)
        : store.replaceTextRange(node.id, result.start, result.end, result.inserted)
      if (!applied) return
    }
    vim.imageTextCursor.current = undefined
  } else if (store.isPersistenceLocked()) {
    return
  }
  if (result.registerText !== undefined) vim.register.current = { kind: 'text', value: result.registerText }
  if (replay && !changesText) return
  if (startsTyping) {
    vim.beginInsert(node.id, result.nextText, result.start, change)
    enterChangedText(vim, input, result.start)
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
    vim.applyCaretState(node.id, next, false, changesText ? 'after-edit' : 'immediate')
    if (!replay && changesText) recordRepeatChange(vim.commandState, change)
  }
}

/**
 * Enter Insert after a change command. The replaced selection collapses at once: the browser can still
 * report it after this key, and a selection reported in Insert would end the undo step that the typed text
 * joins (`docs/PRODUCT.md` §20.2.11). The scheduled caret follows the render of the new text.
 */
function enterChangedText(vim: VimKeyboardState, input: HTMLElement, position: number): void {
  vim.setMode('insert')
  setCaret(input, position)
  vim.scheduleCaret(input, position)
}

function leaveVisual(
  vim: VimKeyboardState,
  node: TreeNode,
  input: HTMLElement,
  cursor: number,
  textLength: number,
): void {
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
  if (!store.replaceTextRanges(node.id, edits)) return
  const recasedLength = applyTextEdits(node.text, edits).length
  vim.imageTextCursor.current = undefined
  // A case change that alters nothing keeps the saved change for `.`, like the operator forms.
  if (edits.length > 0)
    // The unclamped character motion `x` repeats over the same characters, line breaks included.
    recordRepeatChange(vim.commandState, {
      kind: 'case',
      mode,
      motion: 'x',
      characters: characterCount(node.text, selection.start, selection.end),
    })
  // Vim leaves the cursor at the start of the operated range for a Visual-mode operator,
  // independent of the selection direction and of any length change from the case transform.
  leaveVisual(vim, node, input, selection.start, recasedLength)
}
