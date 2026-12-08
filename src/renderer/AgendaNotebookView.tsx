import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import type { AgendaNotebook, AgendaNotebookSection } from '../application/agenda-notebook'
import type { EditorStore } from '../application/editor-store'
import {
  type DateVisualSelection,
  handleAgendaHeadingKey,
  leaveDateVisual,
  paintDateCaret,
  resetDateColumn,
} from './agenda-heading-keys'
import { agendaDateLabel } from './agenda-labels'
import type { ShortcutProfile } from './shortcut-profile'
import type { VimTextCommandState } from './vim-session-finish'
import { clearPending } from './vim-command-state'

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
                          if (vim?.mode === 'visual') leaveDateVisual(dateVisual, vim, visual.input, visual.focus)
                          else dateVisual.current = undefined
                        }
                        paintDateCaret(event.currentTarget)
                        if (!selected) store.selectNotebookDay(section.day)
                      }}
                      onPointerDown={(event) => {
                        resetDateColumn(dateArrivalColumn, vim)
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
                      onKeyDown={(event) =>
                        handleAgendaHeadingKey(event, {
                          store,
                          shortcuts,
                          vim,
                          normal: vimNormal,
                          day: section.day,
                          parentId: section.parentId,
                          selected,
                          dateVisual,
                          dateArrivalColumn,
                          toggleDay,
                          startVimInsert,
                          endVimEditing,
                          navigateHeading,
                          restoreVisual,
                          openFind,
                          navigateFind,
                        })
                      }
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
