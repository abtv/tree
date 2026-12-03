import type { PersistedAgendaFolds } from '../domain/document'
import type { DayNumber } from '../domain/calendar-date'

/** Remember user choices separately from search reveals and focused-day presentation. */
export class AgendaFoldMemory {
  private saved: PersistedAgendaFolds | undefined

  public get persisted(): PersistedAgendaFolds | undefined {
    return this.saved
  }

  public restore(value: PersistedAgendaFolds | undefined): void {
    this.saved = value
  }

  public rememberNotebookDay(day: DayNumber, collapsed: boolean): boolean {
    const days = new Set(this.saved?.days)
    if (days.has(day) === collapsed) return false
    if (collapsed) days.add(day)
    else days.delete(day)
    this.restore(days.size === 0 ? undefined : { days: [...days], overdueWeeks: [] })
    return true
  }
}
