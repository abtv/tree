import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { installNoteSize } from './note-size'
import type { ShortcutProfile } from './shortcut-profile'
import { HasStatusNotice } from './status-notice'

// Each notice owns its own timeout. Keep updates hidden until the last notice leaves this footer.
const NoticeCount = createContext<React.Dispatch<React.SetStateAction<number>> | null>(null)

export function StatusNotice({ children, className }: { children: ReactNode; className?: string }) {
  const setCount = useContext(NoticeCount)
  useLayoutEffect(() => {
    if (!setCount) return
    setCount((count) => count + 1)
    return () => setCount((count) => count - 1)
  }, [setCount])

  return (
    <span className={className} role="status">
      {children}
    </span>
  )
}

export function NoteSizeStatus({ shortcuts }: { shortcuts: ShortcutProfile }) {
  const [size, setSize] = useState<number>()

  useEffect(() => installNoteSize(shortcuts, setSize), [shortcuts])

  return size === undefined ? null : <StatusNotice className="note-size-status">Font size {size} px</StatusNotice>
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
  const [notices, setNotices] = useState(0)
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
      <NoticeCount.Provider value={setNotices}>
        <HasStatusNotice.Provider value={notices > 0}>{children}</HasStatusNotice.Provider>
      </NoticeCount.Provider>
    </footer>
  )
}
