import type { TreeNode } from '../domain/document'

export function LocationBar({
  path,
  currentParentId,
  onNavigate,
  dropParentId,
  rootLabel = 'Top level',
  section,
}: {
  path: readonly TreeNode[]
  currentParentId: string | null
  onNavigate: (parentId: string | null) => void
  dropParentId?: string | null | undefined
  rootLabel?: string
  section?: { title: string; onSelect(): void } | undefined
}): React.JSX.Element {
  return (
    <header className="location-bar" aria-label="Current location">
      <button
        aria-label={rootLabel}
        title={rootLabel}
        data-breadcrumb-id=""
        className={`location-root location-icon${dropParentId === null ? ' location-drop-target' : ''}`}
        onClick={() => onNavigate(null)}
        type="button"
      >
        <OutlineRootIcon />
      </button>
      {section && (
        <span className="location-segment">
          <span className="location-separator">›</span>
          {currentParentId === null ? (
            <span className="location-current">{section.title}</span>
          ) : (
            <button className="location-link" type="button" onClick={section.onSelect}>
              {section.title}
            </button>
          )}
        </span>
      )}
      {path.map((node) => (
        <span
          data-breadcrumb-id={node.id}
          className={`location-segment${dropParentId === node.id ? ' location-drop-target' : ''}`}
          key={node.id}
          style={{ flexShrink: node.text.length + 1 }}
        >
          <span className="location-separator">›</span>
          {node.id === currentParentId ? (
            <span className={`location-current${node.struckThrough ? ' node-text-struck' : ''}`} title={node.text}>
              {node.text}
            </span>
          ) : (
            <button
              className={`location-link${node.struckThrough ? ' node-text-struck' : ''}`}
              onClick={() => onNavigate(node.id)}
              title={node.text}
              type="button"
            >
              {node.text}
            </button>
          )}
        </span>
      ))}
    </header>
  )
}

export function OutlineRootIcon(): React.JSX.Element {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <g className="browser-root-icon">
        <path d="M12 6v5m0 0-5 5m5-5 5 5" />
        <circle cx="12" cy="5" r="2" />
        <circle cx="7" cy="18" r="2" />
        <circle cx="17" cy="18" r="2" />
      </g>
      <path
        className="desktop-root-icon"
        display="none"
        d="M2 11.5 11 3.7q1-.9 2 0l9 7.8M5 9.2V19q0 1.5 1.5 1.5H10v-6h4v6h3.5Q19 20.5 19 19V9.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
