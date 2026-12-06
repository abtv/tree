import type { DayNumber } from '../domain/calendar-date'
import { agendaDateLabel } from './agenda-labels'

export function AgendaLocationBar({
  agenda,
  path = [],
}: {
  agenda: { today: DayNumber; presentation: { kind: 'timeline' } | { kind: 'focused-day'; day: DayNumber } }
  path?: readonly { id: string; text: string }[]
}): React.JSX.Element {
  return (
    <header className="location-bar agenda-location-bar" aria-label="Current location">
      <span className="location-icon" role="img" aria-label="Agenda" title="Agenda">
        <AgendaIcon />
      </span>
      {agenda.presentation.kind === 'focused-day' && (
        <>
          <span className="location-separator">›</span>
          <span className="location-current">{agendaDateLabel(agenda.presentation.day, agenda.today, true)}</span>
        </>
      )}
      {path.map((node) => (
        <span className="location-segment" key={node.id}>
          <span className="location-separator" aria-hidden="true">
            ›
          </span>
          <span className="location-current" title={node.text}>
            {node.text}
          </span>
        </span>
      ))}
    </header>
  )
}

export function AgendaIcon(): React.JSX.Element {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3v4m8-4v4M4 10h16m-12 4h2m4 0h2m-8 3h2" />
    </svg>
  )
}
