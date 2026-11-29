/** The location of an open keyword view: `Keyword › <label>`, without the root icon. */
export function KeywordLocationBar({ label }: { label: string }): React.JSX.Element {
  return (
    <header className="location-bar keyword-location-bar" aria-label="Current location">
      <span className="location-segment">
        {/* The kind names the view; it is not a control, so it has no link styling (§20.16.4). */}
        <span className="keyword-location-kind">Keyword</span>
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
