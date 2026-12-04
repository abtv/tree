import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import type { AgendaNotebook, AgendaNotebookSection } from '../application/agenda-notebook'
import type { EditorStore } from '../application/editor-store'
import { agendaDateLabel } from './agenda-labels'
import type { ShortcutProfile } from './shortcut-profile'
import { isNeutralKeydown } from './vim-key-aliases'
import type { VimPendingCommand } from './vim-keyboard-types'
import { prepareVimCommand, type VimTextCommandState } from './vim-session-finish'
import { beginVimCharacter, clearPending, takeVimCharacter } from './vim-command-state'
import { parseCount, repeatedFindMotion, textMotion } from './vim-text-commands'

interface DateVisualSelection {
  input: HTMLInputElement
  anchor: number
  focus: number
}

function selectDateCharacters(range: DateVisualSelection): void {
  const { input, anchor, focus } = range
  input.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus) + 1, focus < anchor ? 'backward' : 'forward')
  paintDateCaret(input)
}

function paintDateCaret(input: HTMLInputElement): void {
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

function clearDateVerticalGoal(vim: VimTextCommandState | undefined): void {
  if (vim?.commandState.verticalGoal?.agendaKey !== undefined) vim.commandState.verticalGoal = undefined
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

function copyDateText(store: EditorStore, text: string, register?: VimTextCommandState['register']): void {
  if (text.length === 0) return
  if (register !== undefined) register.current = { kind: 'text', value: text }
  void store.copyVimContent({ kind: 'text', text }).catch((error: unknown) => store.reportError(error))
}

export function AgendaNotebookView({
  notebook,
  sections,
  store,
  shortcuts,
  focusToken,
  focusCursor,
  vim,
  startVimInsert,
  endVimEditing,
  onHideDayNotes,
  navigateHeading,
  restoreVisual,
  openFind,
  navigateFind,
  renderDay,
}: {
  notebook: AgendaNotebook
  sections: readonly AgendaNotebookSection[]
  store: EditorStore
  shortcuts: ShortcutProfile
  focusToken: number
  focusCursor: number
  vim: VimTextCommandState | undefined
  startVimInsert: (parentId: string) => void
  endVimEditing: (() => void) | undefined
  onHideDayNotes: () => void
  navigateHeading: (heading: HTMLInputElement, direction: 'up' | 'down', count: number) => void
  restoreVisual: () => void
  openFind: () => void
  navigateFind: (direction: -1 | 1, count?: number) => void
  renderDay: (section: AgendaNotebookSection, lineNumberDigits: number) => ReactNode
}): React.JSX.Element {
  const heading = useRef<HTMLInputElement>(null)
  const dateVisual = useRef<DateVisualSelection | undefined>(undefined)
  const dateArrivalColumn = useRef<number | undefined>(undefined)
  const vimNormal = vim?.mode === 'normal'

  const resetDateColumn = (): void => {
    dateArrivalColumn.current = undefined
    clearDateVerticalGoal(vim)
  }

  const leaveDateVisual = (input: HTMLInputElement, caret: number): void => {
    dateVisual.current = undefined
    vim?.setMode('normal')
    input.setSelectionRange(caret, caret)
    paintDateCaret(input)
  }

  useLayoutEffect(() => {
    const element = heading.current
    if (!notebook.headingSelected || element === null) return
    if (element.ownerDocument.activeElement !== element) {
      element.ownerDocument.getSelection()?.removeAllRanges()
      element.focus()
      const caret = Math.min(focusCursor, element.value.length - Number(vimNormal))
      element.setSelectionRange(caret, caret)
      dateArrivalColumn.current = focusCursor
    }
    paintDateCaret(element)
  }, [notebook.day, notebook.headingSelected, notebook.mode, focusToken, focusCursor, vimNormal])

  const lineNumberDigits = sections.reduce((digits, section) => Math.max(digits, String(section.rows.length).length), 2)

  return (
    <div
      className="agenda-notebook"
      aria-label={notebook.mode === 'week' ? 'Agenda week' : 'Agenda day'}
      style={{ '--agenda-line-number-digits': lineNumberDigits } as CSSProperties}
    >
      {sections.map((section) => {
        const selected = notebook.day === section.day && notebook.headingSelected
        const today = notebook.today === section.day
        const dateLabel = agendaDateLabel(section.day, notebook.today, true)
        const toggleDay = (): void => {
          if (!section.collapsed && notebook.day === section.day && !notebook.headingSelected) onHideDayNotes()
          store.toggleNotebookDay(section.day)
        }
        return (
          <section className="agenda-notebook-day" key={section.day}>
            <div className="agenda-notebook-heading-frame">
              <span aria-hidden="true" className="line-number-sizer">
                {'9'.repeat(lineNumberDigits)}
              </span>
              <div className="outline-content">
                <div className="agenda-notebook-heading-row">
                  {section.populated ? (
                    <button
                      type="button"
                      className="node-disclosure-triangle agenda-notebook-fold"
                      aria-label={`${section.collapsed ? 'Expand' : 'Collapse'} ${dateLabel}`}
                      aria-expanded={!section.collapsed}
                      onMouseDown={(event) => {
                        if (event.button === 0) event.preventDefault()
                      }}
                      onClick={toggleDay}
                    />
                  ) : null}
                  <div className="agenda-notebook-date-label">
                    <input
                      type="text"
                      readOnly
                      value={dateLabel}
                      style={{ width: `calc(${dateLabel.length}ch + 12px)` }}
                      className="agenda-notebook-heading"
                      aria-label={dateLabel}
                      aria-current={today ? 'date' : undefined}
                      data-day={section.day}
                      data-selected={selected}
                      ref={selected ? heading : undefined}
                      onFocus={(event) => {
                        const visual = dateVisual.current
                        if (visual !== undefined && visual.input !== event.currentTarget) {
                          if (vim?.mode === 'visual') leaveDateVisual(visual.input, visual.focus)
                          else dateVisual.current = undefined
                        }
                        paintDateCaret(event.currentTarget)
                        if (!selected) store.selectNotebookDay(section.day)
                      }}
                      onPointerDown={(event) => {
                        resetDateColumn()
                        if (event.button !== 0 || dateVisual.current?.input !== event.currentTarget) return
                        dateVisual.current = undefined
                        if (vim?.mode === 'visual') vim.setMode('normal')
                      }}
                      onClick={(event) => {
                        store.hideSearchAtPointer()
                        if (!selected) store.selectNotebookDay(section.day)
                        const input = event.currentTarget
                        const last = input.value.length - 1
                        if (vimNormal && input.selectionStart === last + 1 && input.selectionEnd === last + 1)
                          input.setSelectionRange(last, last)
                        paintDateCaret(input)
                      }}
                      onSelect={(event) => paintDateCaret(event.currentTarget)}
                      onBlur={(event) => {
                        if (vim !== undefined) clearPending(vim.commandState)
                        const target = event.relatedTarget
                        if (
                          (target === null && !event.currentTarget.ownerDocument.hasFocus()) ||
                          (target instanceof Element &&
                            target.closest(
                              '.command-input-line, [data-editor-focus-borrow], [data-editor-selection-return]',
                            ))
                        )
                          return
                        if (dateVisual.current?.input === event.currentTarget) {
                          dateVisual.current = undefined
                          if (vim?.mode === 'visual') vim.setMode('normal')
                        }
                      }}
                      onKeyDown={(event) => {
                        // The standalone Control event precedes the Vim Ctrl command key.
                        if (event.nativeEvent.isComposing || event.key === 'Control' || isNeutralKeydown(event.key))
                          return
                        const primary = shortcuts.isPrimary(event)
                        const plain = !primary && !event.altKey && !shortcuts.hasNonPrimaryCtrl(event)
                        const vimCtrl = vimNormal && event.ctrlKey && !event.altKey && !event.metaKey
                        const command = vim?.commandState
                        const pendingCommand = command?.pending
                        const prefix = headingPending(pendingCommand)
                        const count = pendingCommand?.count ?? ''
                        const characterCommand = awaitsCharacter(prefix)
                        // Every key ends the command it continues; an awaited character is taken below.
                        if (command !== undefined && (!characterCommand || !plain)) clearPending(command)
                        const bareCommand = prefix === undefined && count === ''
                        const { key } = event
                        const input = event.currentTarget
                        const start = input.selectionStart ?? 0
                        const end = input.selectionEnd ?? start
                        const visual =
                          vim?.mode === 'visual' && dateVisual.current?.input === input ? dateVisual.current : undefined
                        const upArrow = key === 'ArrowUp'
                        const downArrow = key === 'ArrowDown'
                        const countDigit = /^[1-9]$/u.test(key) || (key === '0' && count !== '')
                        if (!upArrow && !downArrow && !(vimNormal && plain && (countDigit || /^[jJkKg]$/u.test(key))))
                          resetDateColumn()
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
                          if (visual !== undefined) leaveDateVisual(input, visual.focus)
                          prepareVimCommand(vim, reason)
                        }
                        if (primary && key.toLowerCase() === 'c') {
                          copyDateText(store, input.value.slice(start, end))
                        } else if (plain && characterCommand) {
                          // The awaited key is data, never a command. A find moves within the date; the date
                          // cannot be replaced, a find after an operator changes nothing on the read-only
                          // date, and a key that is not a character cancels the command.
                          const taken = command === undefined ? undefined : takeVimCharacter(command, key)
                          if (prefix === 'character' && taken?.kind === 'find')
                            placeCaret(motionTarget(taken.motion, taken.count))
                        } else if (
                          command !== undefined &&
                          plain &&
                          (prefix === undefined || prefix === 'blocked-operator' || prefix === 'yank') &&
                          ((vimNormal && visual === undefined && prefix === undefined && key === 'r') ||
                            ((vimNormal || visual !== undefined) && /^[fFtT]$/u.test(key)))
                        ) {
                          const operator = pendingCommand?.operator
                          command.pending =
                            operator === undefined ? { count, motionCount: '' } : { count, motionCount: '', operator }
                          const mode = visual === undefined ? 'normal' : 'visual'
                          beginVimCharacter(command, key, operator === undefined ? mode : 'operator')
                        } else if (
                          vim !== undefined &&
                          plain &&
                          (vimNormal || visual !== undefined) &&
                          prefix === undefined &&
                          (key === ';' || key === ',')
                        ) {
                          const motion = repeatedFindMotion(vim.commandState.lastFind, key === ',')
                          if (motion !== undefined) placeCaret(motionTarget(motion, parseCount(count)))
                        } else if (visual !== undefined && plain && (key === 'Escape' || key === 'v')) {
                          leaveDateVisual(input, visual.focus)
                        } else if (visual !== undefined && plain && key === 'y') {
                          copyDateText(store, input.value.slice(start, end), vim?.register)
                          leaveDateVisual(input, start)
                        } else if (plain && key === 'Escape' && endVimEditing !== undefined) endVimEditing()
                        else if (plain && vimNormal && (prefix === 'blocked-operator' || prefix === 'yank')) {
                          // A read-only heading consumes the rest of a pending operator without acting on a note.
                          if (prefix === 'yank' && key === 'y') copyDateText(store, input.value, vim?.register)
                        } else if (
                          command !== undefined &&
                          plain &&
                          (vimNormal || visual !== undefined) &&
                          prefix === undefined &&
                          countDigit
                        ) {
                          command.pending = { count: count + key, motionCount: '' }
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
                            leaveDateVisual(input, start)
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
                        } else if (
                          plain &&
                          prefix === undefined &&
                          (vimNormal || visual !== undefined) &&
                          (key === 'b' || key === 'w' || key === 'e')
                        ) {
                          placeCaret(motionTarget(key, parseCount(count)))
                        } else if (
                          key === 'ArrowLeft' ||
                          key === 'ArrowRight' ||
                          key === 'Home' ||
                          key === 'End' ||
                          ((vimNormal || visual !== undefined) &&
                            plain &&
                            prefix === undefined &&
                            (key === 'h' || key === 'l' || key === '0' || key === '$'))
                        ) {
                          const direction = key === 'ArrowLeft' || key === 'Home' || key === 'h' || key === '0' ? -1 : 1
                          const edge =
                            key === 'Home' ||
                            key === 'End' ||
                            key === '0' ||
                            key === '$' ||
                            (primary && shortcuts.primaryArrowToLineEdge)
                          if (visual === undefined) {
                            moveDateCaret(
                              input,
                              direction,
                              event.shiftKey && key !== '$',
                              parseCount(count),
                              edge,
                              vimNormal,
                            )
                          } else {
                            const last = input.value.length - 1
                            if (edge) visual.focus = direction < 0 ? 0 : last
                            else
                              visual.focus = Math.max(0, Math.min(last, visual.focus + direction * parseCount(count)))
                            selectDateCharacters(visual)
                          }
                        } else if (primary && event.key === '.') {
                          prepare('navigation')
                          store.selectNotebookDay(section.day, 'day')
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
                          toggleDay()
                        } else if (plain && vimNormal && event.key === '/') openFind()
                        else if (plain && vimNormal && prefix === undefined && (key === 'n' || key === 'N')) {
                          navigateFind(key === 'n' ? 1 : -1, parseCount(count))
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
                          if (!selected) store.selectNotebookDay(section.day)
                          if (store.createNotebookChild() && vimNormal) startVimInsert(section.parentId)
                        } else if (
                          plain &&
                          vimNormal &&
                          ((prefix === undefined && (/^[jJkK]$/u.test(key) || upArrow || downArrow)) ||
                            (prefix === 'g' && (key === 'j' || key === 'k')))
                        ) {
                          if (!selected) store.selectNotebookDay(section.day)
                          navigateHeading(
                            event.currentTarget,
                            key === 'j' || key === 'J' || downArrow ? 'down' : 'up',
                            parseCount(count) * (key === 'J' || key === 'K' ? 10 : 1),
                          )
                        } else if (plain && !vimNormal && visual === undefined && (upArrow || downArrow)) {
                          if (!selected) store.selectNotebookDay(section.day)
                          store.moveSelection(upArrow ? 'up' : 'down', dateArrivalColumn.current ?? start)
                        } else if (plain && vimNormal && prefix === 'g' && key === 'd') {
                          if (count === '') {
                            prepare('navigation')
                            store.selectNotebookDay(section.day, 'day')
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
                        } else if (plain && vimNormal && prefix === 'g' && event.key === 'v') restoreVisual()
                        else return
                        event.preventDefault()
                        event.stopPropagation()
                      }}
                    />
                    {today ? (
                      <span className="agenda-today-badge" aria-hidden="true">
                        Today
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
            {renderDay(section, lineNumberDigits)}
          </section>
        )
      })}
    </div>
  )
}
