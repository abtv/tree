import type { KeyboardEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import type { DayNumber } from '../domain/calendar-date'
import type { ShortcutProfile } from './shortcut-profile'
import { isNeutralKeydown } from './vim-key-aliases'
import type { VimPendingCommand } from './vim-keyboard-types'
import { prepareVimCommand, type VimTextCommandState } from './vim-session-finish'
import { appendVimCount, beginVimCharacter, clearPending, takeVimCharacter } from './vim-command-state'
import { parseCount, repeatedFindMotion, textMotion } from './vim-text-commands'

/** A character Visual selection inside one Agenda date heading. */
export interface DateVisualSelection {
  input: HTMLInputElement
  anchor: number
  focus: number
}

/** A value that the Agenda view keeps across renders in a React ref. */
interface Slot<T> {
  current: T
}

function selectDateCharacters(range: DateVisualSelection): void {
  const { input, anchor, focus } = range
  input.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus) + 1, focus < anchor ? 'backward' : 'forward')
  paintDateCaret(input)
}

/** Projects the date heading's caret or selection onto its label, which draws it. */
export function paintDateCaret(input: HTMLInputElement): void {
  const label = input.parentElement
  if (label === null) return
  const start = input.selectionStart ?? 0
  const normalStart = Math.max(0, Math.min(start, input.value.length - 1))
  label.dataset.caret = start === input.selectionEnd ? 'collapsed' : 'selection'
  label.dataset.caretCharacter = input.value[normalStart] ?? ''
  label.style.setProperty('--date-caret-column', String(start))
  label.style.setProperty('--date-block-column', String(normalStart))
}

function moveDateCaret(
  input: HTMLInputElement,
  direction: -1 | 1,
  extend: boolean,
  count: number,
  edge: boolean,
  block: boolean,
): void {
  const start = input.selectionStart ?? 0
  const end = input.selectionEnd ?? start
  const forward = input.selectionDirection !== 'backward'
  const anchor = forward ? start : end
  const limit = input.value.length - Number(block && !extend)
  const active = Math.min(forward ? end : start, limit)
  let next = Math.max(0, Math.min(limit, active + direction * count))
  if (edge) next = direction < 0 ? 0 : limit
  else if (!extend && start !== end) next = Math.min(direction < 0 ? start : end, limit)
  const from = extend ? anchor : next
  input.setSelectionRange(Math.min(from, next), Math.max(from, next), next < from ? 'backward' : 'forward')
  paintDateCaret(input)
}

/** Forgets the column that vertical motion arrived with, in the heading and in the shared Vim goal. */
export function resetDateColumn(arrivalColumn: Slot<number | undefined>, vim: VimTextCommandState | undefined): void {
  arrivalColumn.current = undefined
  if (vim?.commandState.verticalGoal?.agendaKey !== undefined) vim.commandState.verticalGoal = undefined
}

/** Ends character Visual mode in a date heading and leaves a collapsed caret at `caret`. */
export function leaveDateVisual(
  dateVisual: Slot<DateVisualSelection | undefined>,
  vim: VimTextCommandState | undefined,
  input: HTMLInputElement,
  caret: number,
): void {
  dateVisual.current = undefined
  vim?.setMode('normal')
  input.setSelectionRange(caret, caret)
  paintDateCaret(input)
}

/**
 * The heading's reading of the unfinished Vim command. The command itself lives only in the shared Vim state,
 * as in Tree, so Leader does not start while it is pending and application commands drop it
 * (`docs/PRODUCT.md` §20.2.6, §20.2.32). `character` waits for the argument of `f`, `F`, `t`, `T` or `r`;
 * `blocked-character` waits for the argument of a find after an operator, which cannot act on the read-only
 * date; `yank` is a bare `y`, whose `yy` copies the date.
 */
type HeadingPending = 'g' | 'z' | 'yank' | 'blocked-operator' | 'character' | 'blocked-character'

function headingPending(pending: VimPendingCommand | undefined): HeadingPending | undefined {
  if (pending === undefined) return undefined
  if (pending.awaiting !== undefined) return pending.operator === undefined ? 'character' : 'blocked-character'
  if (pending.prefix === 'g' || pending.prefix === 'z') return pending.prefix
  if (pending.operator === undefined) return undefined
  return pending.operator === 'y' && pending.count === '' ? 'yank' : 'blocked-operator'
}

function awaitsCharacter(pending: HeadingPending | undefined): boolean {
  return pending === 'character' || pending === 'blocked-character'
}

type HeadingStore = Pick<
  EditorStore,
  | 'copyVimContent'
  | 'reportError'
  | 'selectNotebookDay'
  | 'leave'
  | 'undo'
  | 'redo'
  | 'createNotebookChild'
  | 'moveSelection'
>

function copyDateText(store: HeadingStore, text: string, register?: VimTextCommandState['register']): void {
  if (text.length === 0) return
  if (register !== undefined) register.current = { kind: 'text', value: text }
  void store.copyVimContent({ kind: 'text', text }).catch((error: unknown) => store.reportError(error))
}

/** What one date heading's key handler reads and calls. The Agenda view keeps the refs and passes them in. */
export interface AgendaHeadingKeys {
  store: HeadingStore
  shortcuts: ShortcutProfile
  vim: VimTextCommandState | undefined
  /** Whether Vim Normal mode was active when the view rendered. */
  normal: boolean
  day: DayNumber
  /** The parent of the day's notes. */
  parentId: string
  /** Whether the store selects this heading. */
  selected: boolean
  dateVisual: Slot<DateVisualSelection | undefined>
  /** The column that a vertical motion arrived at the heading with, which Standard-editing arrows keep. */
  dateArrivalColumn: Slot<number | undefined>
  toggleDay: () => void
  startVimInsert: (parentId: string) => void
  endVimEditing: (() => void) | undefined
  navigateHeading: (heading: HTMLInputElement, direction: 'up' | 'down', count: number) => void
  restoreVisual: () => void
  openFind: () => void
  navigateFind: (direction: -1 | 1, count?: number) => void
}

/**
 * Handles a key on an Agenda date heading, a read-only text control (`docs/PRODUCT.md` §23.3). It moves the
 * caret and character Visual selection within the date, copies date text, continues the shared unfinished Vim
 * command, and maps application commands to the store. A key it handles is prevented and stopped; any other
 * key keeps its default behavior.
 */
export function handleAgendaHeadingKey(event: KeyboardEvent<HTMLInputElement>, keys: AgendaHeadingKeys): void {
  const { store, shortcuts, vim, normal: vimNormal, day, selected, dateVisual, dateArrivalColumn } = keys
  // The standalone Control event precedes the Vim Ctrl command key.
  if (event.nativeEvent.isComposing || event.key === 'Control' || isNeutralKeydown(event.key)) return
  const primary = shortcuts.isPrimary(event)
  const plain = !primary && !event.altKey && !shortcuts.hasNonPrimaryCtrl(event)
  const vimCtrl = vimNormal && event.ctrlKey && !event.altKey && !event.metaKey
  const command = vim?.commandState
  const pendingCommand = command?.pending
  const prefix = headingPending(pendingCommand)
  const count = pendingCommand?.count ?? ''
  const bareCommand = prefix === undefined && count === ''
  const { key } = event
  const input = event.currentTarget
  const start = input.selectionStart ?? 0
  const end = input.selectionEnd ?? start
  const visual = vim?.mode === 'visual' && dateVisual.current?.input === input ? dateVisual.current : undefined
  const vimText = vimNormal || visual !== undefined
  const upArrow = key === 'ArrowUp'
  const downArrow = key === 'ArrowDown'
  // A digit after a count or a vertical key can continue a vertical motion; the `0` motion cannot.
  const countDigit = /^[1-9]$/u.test(key) || (key === '0' && count !== '')
  if (!upArrow && !downArrow && !(vimNormal && plain && (countDigit || /^[jJkKg]$/u.test(key))))
    resetDateColumn(dateArrivalColumn, vim)
  const placeCaret = (target: number | undefined): void => {
    if (target === undefined) return
    const next = Math.min(target, input.value.length - 1)
    if (visual === undefined) {
      input.setSelectionRange(next, next)
      paintDateCaret(input)
    } else {
      visual.focus = next
      selectDateCharacters(visual)
    }
  }
  const motionTarget = (motion: string, motionCount: number): number | undefined =>
    textMotion(input.value, visual?.focus ?? start, motion, motionCount)?.target
  // Undo, Redo and a move to another view end character Visual mode and drop the
  // unfinished command, as they do in a note (`docs/PRODUCT.md` §20.2.6).
  const prepare = (reason: 'history' | 'navigation'): void => {
    if (visual !== undefined) leaveDateVisual(dateVisual, vim, input, visual.focus)
    prepareVimCommand(vim, reason)
  }
  const handled = (): void => {
    event.preventDefault()
    event.stopPropagation()
  }

  // The shared command state continues the unfinished command, as in a note: it takes
  // the awaited character, a count digit or the start of a character command.
  if (command !== undefined && plain) {
    if (awaitsCharacter(prefix)) {
      // The awaited key is data, never a command. A find moves within the date; the date
      // cannot be replaced, a find after an operator changes nothing on the read-only
      // date, and a key that is not a character cancels the command.
      const taken = takeVimCharacter(command, key)
      if (prefix === 'character' && taken?.kind === 'find') placeCaret(motionTarget(taken.motion, taken.count))
      handled()
      return
    }
    const context = pendingCommand?.operator !== undefined ? 'operator' : visual === undefined ? 'normal' : 'visual'
    if (
      vimText &&
      ((prefix === undefined && appendVimCount(command, key, 'agenda-row')) || beginVimCharacter(command, key, context))
    ) {
      handled()
      return
    }
  }

  // Every other key ends the unfinished command before it acts.
  if (command !== undefined) clearPending(command)
  if (primary && key.toLowerCase() === 'c') {
    copyDateText(store, input.value.slice(start, end))
  } else if (vim !== undefined && plain && vimText && prefix === undefined && (key === ';' || key === ',')) {
    const motion = repeatedFindMotion(vim.commandState.lastFind, key === ',')
    if (motion !== undefined) placeCaret(motionTarget(motion, parseCount(count)))
  } else if (visual !== undefined && plain && (key === 'Escape' || key === 'v')) {
    leaveDateVisual(dateVisual, vim, input, visual.focus)
  } else if (visual !== undefined && plain && key === 'y') {
    copyDateText(store, input.value.slice(start, end), vim?.register)
    leaveDateVisual(dateVisual, vim, input, start)
  } else if (plain && key === 'Escape' && keys.endVimEditing !== undefined) keys.endVimEditing()
  else if (plain && vimNormal && (prefix === 'blocked-operator' || prefix === 'yank')) {
    // A read-only heading consumes the rest of a pending operator without acting on a note.
    if (prefix === 'yank' && key === 'y') copyDateText(store, input.value, vim?.register)
  } else if (plain && vimNormal && bareCommand && key === 'v') {
    const last = input.value.length - 1
    const left = Math.min(start, last)
    const right = Math.max(left, end - 1)
    const backward = input.selectionDirection === 'backward'
    const range = { input, anchor: backward ? right : left, focus: backward ? left : right }
    dateVisual.current = range
    vim?.setMode('visual')
    selectDateCharacters(range)
  } else if (plain && vimNormal && bareCommand && key === 'y') {
    if (start === end) {
      if (command !== undefined) command.pending = { count: '', motionCount: '', operator: 'y' }
    } else {
      copyDateText(store, input.value.slice(start, end), vim?.register)
      leaveDateVisual(dateVisual, vim, input, start)
    }
  } else if (primary && key.toLowerCase() === 'a') {
    if (visual === undefined) {
      input.select()
      paintDateCaret(input)
    } else {
      visual.anchor = 0
      visual.focus = input.value.length - 1
      selectDateCharacters(visual)
    }
  } else if (plain && prefix === undefined && vimText && (key === 'b' || key === 'w' || key === 'e')) {
    placeCaret(motionTarget(key, parseCount(count)))
  } else if (
    key === 'ArrowLeft' ||
    key === 'ArrowRight' ||
    key === 'Home' ||
    key === 'End' ||
    (vimText && plain && prefix === undefined && (key === 'h' || key === 'l' || key === '0' || key === '$'))
  ) {
    const direction = key === 'ArrowLeft' || key === 'Home' || key === 'h' || key === '0' ? -1 : 1
    const edge =
      key === 'Home' || key === 'End' || key === '0' || key === '$' || (primary && shortcuts.primaryArrowToLineEdge)
    if (visual === undefined) {
      moveDateCaret(input, direction, event.shiftKey && key !== '$', parseCount(count), edge, vimNormal)
    } else {
      const last = input.value.length - 1
      if (edge) visual.focus = direction < 0 ? 0 : last
      else visual.focus = Math.max(0, Math.min(last, visual.focus + direction * parseCount(count)))
      selectDateCharacters(visual)
    }
  } else if (primary && event.key === '.') {
    prepare('navigation')
    store.selectNotebookDay(day, 'day')
  } else if (primary && key === ',') {
    prepare('navigation')
    store.leave()
  } else if (vimCtrl && key === 'o') {
    if (bareCommand) {
      prepare('navigation')
      store.leave()
    }
  } else if (
    (primary && event.key.toLowerCase() === 'e') ||
    (plain && vimNormal && prefix === 'z' && key === 'a' && count === '')
  ) {
    keys.toggleDay()
  } else if (plain && vimNormal && event.key === '/') keys.openFind()
  else if (plain && vimNormal && prefix === undefined && (key === 'n' || key === 'N')) {
    keys.navigateFind(key === 'n' ? 1 : -1, parseCount(count))
  } else if (primary && event.key.toLowerCase() === 'z') {
    prepare('history')
    if (event.shiftKey) store.redo()
    else store.undo()
  } else if (vimNormal && plain && key === 'u') {
    if (bareCommand) {
      prepare('history')
      store.undo()
    }
  } else if (vimCtrl && key === 'r') {
    if (bareCommand) {
      prepare('history')
      store.redo()
    }
  } else if (plain && (key === 'Enter' || (vimNormal && bareCommand && /^[oO]$/u.test(key)))) {
    if (!selected) store.selectNotebookDay(day)
    if (store.createNotebookChild() && vimNormal) keys.startVimInsert(keys.parentId)
  } else if (
    plain &&
    vimNormal &&
    ((prefix === undefined && (/^[jJkK]$/u.test(key) || upArrow || downArrow)) ||
      (prefix === 'g' && (key === 'j' || key === 'k')))
  ) {
    if (!selected) store.selectNotebookDay(day)
    keys.navigateHeading(
      event.currentTarget,
      key === 'j' || key === 'J' || downArrow ? 'down' : 'up',
      parseCount(count) * (key === 'J' || key === 'K' ? 10 : 1),
    )
  } else if (plain && !vimNormal && visual === undefined && (upArrow || downArrow)) {
    if (!selected) store.selectNotebookDay(day)
    store.moveSelection(upArrow ? 'up' : 'down', dateArrivalColumn.current ?? start)
  } else if (plain && vimNormal && prefix === 'g' && key === 'd') {
    if (count === '') {
      prepare('navigation')
      store.selectNotebookDay(day, 'day')
    }
  } else if (
    command !== undefined &&
    plain &&
    vimNormal &&
    prefix === undefined &&
    (key === 'd' || key === 'c' || key === 'y')
  ) {
    // A bare `y` is handled above, so this operator cannot act on the read-only date.
    command.pending = { count, motionCount: '', operator: key }
  } else if (command !== undefined && plain && vimNormal && (key === 'g' || key === 'z')) {
    command.pending = { count, motionCount: '', prefix: key }
  } else if (plain && vimNormal && prefix === 'g' && event.key === 'v') keys.restoreVisual()
  else return
  handled()
}
