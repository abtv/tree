/** The location of an open keyword view: `Keyword › <label>`, without the root icon. */
export function KeywordLocationBar({ label }: { label: string }): React.JSX.Element {
  return (
    <header className="location-bar keyword-location-bar" aria-label="Current location">
      <span className="location-segment">
        <span className="location-link keyword-location-kind">Keyword</span>
      </span>
      <span className="location-segment" style={{ flexShrink: label.length + 1 }}>
        <span className="location-separator">›</span>
        <span className="location-current" title={label}>
          {label}
        </span>
      </span>
    </header>
  )
}
