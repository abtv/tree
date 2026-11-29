import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'

/**
 * The read-only heading of an open keyword view (`docs/PRODUCT.md` §20.16.4). It is not an editor: when
 * it holds the selection it takes focus and draws a caret over its first character, as an Agenda row
 * without an editor does.
 */
export function KeywordHeading({
  label,
  selected,
  focusToken,
  onSelect,
  onKeyDown,
}: {
  label: string
  selected: boolean
  focusToken: number
  onSelect(): void
  onKeyDown(event: KeyboardEvent<HTMLDivElement>): void
}): React.JSX.Element {
  const element = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!selected) return
    element.current?.focus({ preventScroll: false })
    // A row editor's Normal block is a one-character selection that focusing a non-editable heading
    // keeps; clear it so only the heading draws a caret.
    globalThis.getSelection()?.removeAllRanges()
  }, [selected, focusToken])

  return (
    <section aria-label="Current keyword" className="current-parent keyword-parent" data-color-depth={0}>
      <div
        ref={element}
        className="keyword-heading-text"
        role="heading"
        aria-level={1}
        tabIndex={-1}
        data-selected={selected || undefined}
        onMouseDown={(event) => {
          event.preventDefault()
          element.current?.focus()
          onSelect()
        }}
        onKeyDown={onKeyDown}
      >
        {selected ? (
          <>
            {/* The caret covers the first code point, never half of a surrogate pair. */}
            <span className="agenda-caret">{[...label][0]}</span>
            {label.slice([...label][0]!.length)}
          </>
        ) : (
          label
        )}
      </div>
    </section>
  )
}
