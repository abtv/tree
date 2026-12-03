import { dayNumberOf, weekdayOf, type DayNumber } from '../domain/calendar-date'

const firstDay = dayNumberOf({ year: 0, month: 1, day: 1 })
const lastDay = dayNumberOf({ year: 9999, month: 12, day: 31 })

export function agendaWeekStart(day: DayNumber): DayNumber {
  return day - weekdayOf(day)
}

export function agendaWeekDays(start: DayNumber): readonly DayNumber[] {
  return Array.from({ length: 7 }, (_, index) => start + index).filter((day) => day >= firstDay && day <= lastDay)
}

export function adjacentAgendaDay(day: DayNumber, step: -1 | 1): DayNumber | undefined {
  const next = day + step
  return next < firstDay || next > lastDay ? undefined : next
}

export function offsetAgendaDay(day: DayNumber, offset: number): DayNumber {
  return Math.max(firstDay, Math.min(lastDay, day + offset))
}
