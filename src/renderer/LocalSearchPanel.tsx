import type { EditorStore } from '../application/editor-store'
import type { SearchSessionSnapshot } from '../application/search-session'
import { SearchCount } from './SearchCount'
import { SearchPrompt } from './SearchPrompt'
import type { ShortcutProfile } from './shortcut-profile'

export function LocalSearchPanel({
  store,
  search,
  ordinal,
  restoreEditor,
  shortcuts,
  navigate,
  open,
}: {
  store: EditorStore
  search: SearchSessionSnapshot
  ordinal: number | undefined
  restoreEditor: () => void
  shortcuts: ShortcutProfile
  navigate: (direction: -1 | 1) => void
  open: (selectQuery: boolean) => void
}): React.JSX.Element {
  return (
    <section className="local-search-panel" aria-label="Find in current view" data-editor-focus-borrow>
      <SearchPrompt
        store={store}
        snapshot={search}
        restoreEditor={restoreEditor}
        shortcuts={shortcuts}
        navigate={navigate}
        beginEditing={() => open(false)}
      />
      <SearchCount pending={search.pending} count={search.count} ordinal={ordinal} />
      <div className="search-controls" data-editor-focus-borrow>
        <button
          type="button"
          aria-label="Previous match"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => navigate(-1)}
        >
          ↑
          <span aria-hidden="true" className="search-tooltip">
            Previous match
          </span>
        </button>
        <button
          type="button"
          aria-label="Next match"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => navigate(1)}
        >
          ↓
          <span aria-hidden="true" className="search-tooltip">
            Next match
          </span>
        </button>
        <button
          type="button"
          aria-label="Close search"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            store.hideSearch()
            restoreEditor()
          }}
        >
          ×
          <span aria-hidden="true" className="search-tooltip">
            Close search
          </span>
        </button>
      </div>
    </section>
  )
}
