import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { installNoteSize } from './note-size'
import type { ShortcutProfile } from './shortcut-profile'

export function NoteSizeStatus({ shortcuts }: { shortcuts: ShortcutProfile }) {
  const [size, setSize] = useState<number>()

  useEffect(() => installNoteSize(shortcuts, setSize), [shortcuts])

  return size === undefined ? null : (
    <span className="note-size-status" role="status">
      Font size {size} px
    </span>
  )
}

/** Expose the actual footer height to popups while messages wrap on narrow windows. */
export function StatusBar({
  children,
  overlay = false,
}: {
  children: ReactNode
  overlay?: boolean
}): React.JSX.Element {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const footer = ref.current
    if (!footer || typeof ResizeObserver === 'undefined') return
    const root = footer.closest<HTMLElement>('.tree-app')
    const observer = new ResizeObserver(() =>
      root?.style.setProperty('--status-bar-height', `${footer.getBoundingClientRect().height}px`),
    )
    observer.observe(footer)
    return () => {
      observer.disconnect()
      root?.style.removeProperty('--status-bar-height')
    }
  }, [])
  return (
    <footer className={overlay ? 'status-bar status-bar-overlay' : 'status-bar'} ref={ref}>
      {children}
    </footer>
  )
}
