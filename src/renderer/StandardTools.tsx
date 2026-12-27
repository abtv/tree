import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react'
import type { EditorStore } from '../application/editor-store'
import type { NodeResult } from '../application/node-result'
import { locateNode } from '../domain/document'
import type { OutlineCommand } from '../shared/ipc'
import { captureFocusRestoration } from './editor-dom'
import { blockingSurfaceOpen } from './blocking-surface'
import { NOTE_SIZE_COMMAND } from './note-size'
import { isZoomShortcut, type ShortcutProfile } from './shortcut-profile'
import { StatusNotice } from './StatusBar'
import { availableOutlineCommands, BranchActions, runStandardAction, type StandardActions } from './standard-actions'
import './standard-tools.css'

type Props = StandardActions & {
  children: ReactNode
  shortcuts: ShortcutProfile
  enabled: boolean
  blocked: boolean
  panelOpen: boolean
  /** The view the main window shows; changing it closes the open tool panels. */
  view: 'notes' | 'archive'
  runRef: RefObject<((command: OutlineCommand) => void) | null>
}

type Panel = { kind: 'menu' | 'move' | 'help'; id: string; anchor?: HTMLElement; cursor?: number }
const BranchMessage = createContext<string | undefined>(undefined)

export function BranchStatus() {
  const message = useContext(BranchMessage)
  return message ? <StatusNotice>{message}</StatusNotice> : null
}

const paths = {
  undo: 'M8 5 3 10l5 5M4 10h10a5 5 0 0 1 0 10H9',
  redo: 'm16 5 5 5-5 5m4-5H10a5 5 0 0 0 0 10h5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  commands: 'M3 5h18v14H3zM7 10l2 2-2 2m5 0h4',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01',
  below: 'M4 5h16M4 10h10m2 3v8m-4-4h8',
  child: 'M5 4v11h9m-4-4 4 4-4 4M11 5h9',
  indent: 'M3 5h18M3 19h18M12 10h9M12 14h9M4 9l3 3-3 3',
  outdent: 'M3 5h18M3 19h18M12 10h9M12 14h9M7 9l-3 3 3 3',
  move: 'M3 18v-3a6 6 0 0 1 6-6h11m-5-5 5 5-5 5',
  star: 'm12 2 3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1Z',
  strike: 'M17 6c-4-4-12-2-10 3M3 12h18m-6 0c6 4 0 12-9 6',
  copyBranch: 'M8 8h12v13H8ZM4 16V3h11',
  cutBranch: 'M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM8 8l12 12M8 16 20 4',
  pasteBranch: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM9 12h6m-6 4h4',
  duplicate: 'M8 8h13v13H8ZM3 15V3h12m-1 9v5m-2.5-2.5h5',
  delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
}

function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function StandardTools(props: Props) {
  const [notice, setNotice] = useState<{ text: string; version: number }>()
  const snapshot = props.store.getSnapshot()
  const current = props.enabled && snapshot.status === 'ready' && snapshot.structuralVersion === notice?.version
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 5_000)
    return () => clearTimeout(timer)
  }, [notice])

  function feedback(text: string) {
    const result = props.store.getSnapshot()
    if (result.status === 'ready') setNotice({ text, version: result.structuralVersion })
  }

  // Keep the editor mounted so switching modes preserves its focus and selection.
  const openRef = useRef<((id: string, anchor: HTMLElement) => void) | null>(null)
  const open = useCallback((id: string, anchor: HTMLElement) => openRef.current?.(id, anchor), [])
  return (
    <BranchActions.Provider value={props.enabled ? open : undefined}>
      <BranchMessage.Provider value={current ? notice?.text : undefined}>{props.children}</BranchMessage.Provider>
      {props.enabled && <Tools key={props.view} {...props} openRef={openRef} feedback={feedback} />}
    </BranchActions.Provider>
  )
}

function Tools(
  props: Props & {
    openRef: RefObject<((id: string, anchor: HTMLElement) => void) | null>
    feedback(text: string): void
  },
) {
  const { store, archive, blocked, commands, search, feedback, panelOpen, shortcuts } = props
  const [panel, setPanel] = useState<Panel>()
  const overlay = useRef<HTMLDivElement>(null)
  const view = archive ?? store
  const current = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const activeId = current.status === 'ready' ? current.location.selectedNodeId : ''
  const close = useCallback(() => setPanel(undefined), [])
  const target = panel && current.status === 'ready' ? locateNode(current.document, panel.id) : undefined
  const missing = !target && panel?.kind !== 'help'
  const enabled = availableOutlineCommands(props)
  const items = panel?.kind === 'menu' ? availableOutlineCommands(props, panel.id) : []
  const previous = useRef<string>(undefined)
  useEffect(() => {
    const available = blocked || panelOpen || panel ? [] : enabled
    const key = available.join(',')
    if (previous.current === key) return
    previous.current = key
    void window.treeApi.setOutlineMenuState(available).catch((error: unknown) => store.reportError(error))
  }, [blocked, panelOpen, panel, enabled, store])

  useImperativeHandle(props.openRef, () => (id, anchor) => {
    if (!blocked && !panelOpen && !blockingSurfaceOpen())
      setPanel((previous) => (previous?.anchor === anchor ? undefined : { kind: 'menu', id, anchor }))
  })
  useLayoutEffect(() => {
    if (!panel) return
    const menu = overlay.current
    if (blocked || panelOpen || !menu || missing || (panel.anchor && !panel.anchor.isConnected)) {
      close()
      return
    }
    // A larger row height can move the trigger outside the mounted part of a long list.
    let box: DOMRect | undefined
    const position = () => {
      if (panel.anchor?.isConnected) box = panel.anchor.getBoundingClientRect()
      if (!box) return
      menu.style.left =
        Math.max(
          8,
          Math.min(
            box.left < innerWidth / 2 ? box.right + 6 : box.left - menu.offsetWidth - 6,
            innerWidth - menu.offsetWidth - 8,
          ),
        ) + 'px'
      // Include the borders and a 10px gap. CSS tracks messages appearing or wrapping while open.
      menu.style.top = `clamp(8px, ${box.top - 5}px, 100vh - var(--status-bar-height) - ${menu.scrollHeight + 12}px)`
    }
    position()
    const reveal = () => {
      position()
      const selected = menu.querySelector<HTMLElement>('[data-highlight], button:focus, input:focus')
      selected?.scrollIntoView({ block: 'nearest' })
    }
    // The size notice can reduce the available space after the shortcut has run.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reveal)
    const status = menu.closest('.tree-app')?.querySelector('.status-bar')
    if (status) observer?.observe(status)
    const restore = panel.kind === 'help' ? captureFocusRestoration(document.activeElement, 'native') : undefined
    if (restore) menu.focus({ preventScroll: true })
    const dismiss = () => {
      if (!blockingSurfaceOpen(menu)) close()
    }
    // A window resize still dismisses the menu, even when another dialog is above it.
    const resize = panel.kind === 'menu' ? close : dismiss
    const outside = (event: Event) => {
      if (event.target instanceof Element && !menu.contains(event.target) && !panel.anchor?.contains(event.target))
        dismiss()
    }
    // Reflow can send pointerleave without a move. Only actual motion changes the hovered action.
    const highlightUnderPointer = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element) || target.closest('dialog[open]')) return
      const next = menu.contains(target) ? target.closest('button:enabled') : null
      const selected = menu.querySelector('[data-highlight]')
      if (selected === next) return
      const kind = selected?.getAttribute('data-highlight') ?? 'pointer'
      if (next || kind === 'pointer') selected?.removeAttribute('data-highlight')
      next?.setAttribute('data-highlight', kind)
    }
    // Manual scrolling can hide an action without moving the pointer. Check again on Enter
    // because the scroll event can arrive after the next key.
    const visibleAction = () => {
      const item = menu.querySelector<HTMLButtonElement>('button:enabled[data-highlight]')
      if (!item) return
      const row = item.getBoundingClientRect()
      const bounds = menu.getBoundingClientRect()
      if (row.top >= bounds.top && row.bottom <= bounds.bottom) return item
      item.removeAttribute('data-highlight')
    }
    const scroll = (event: Event) => {
      if (event.target === menu) visibleAction()
      else position()
    }
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || isZoomShortcut(shortcuts, e) || blockingSurfaceOpen(menu)) return
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        e.preventDefault()
        close()
      } else if (panel.kind === 'menu' && ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
        e.stopImmediatePropagation()
        e.preventDefault()
        if (e.key === 'Enter') visibleAction()?.click()
        else {
          const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'))
          const selected = items.find((item) => item.hasAttribute('data-highlight'))
          // The first arrow starts at the edge even when the pointer is over a row.
          const index = selected && selected.dataset.highlight !== 'pointer' ? items.indexOf(selected) : -1
          selected?.removeAttribute('data-highlight')
          const next =
            items[e.key === 'ArrowDown' ? (index + 1) % items.length : index <= 0 ? items.length - 1 : index - 1]
          next?.setAttribute('data-highlight', '')
          next?.scrollIntoView({ block: 'nearest' })
        }
      } else if (panel.kind === 'move' && e.key === 'Tab') {
        const controls = Array.from(menu.querySelectorAll<HTMLElement>('input,button:enabled'))
        const index = controls.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        e.stopImmediatePropagation()
        controls[(index + (e.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus()
      } else if (panel.kind === 'help') {
        e.stopImmediatePropagation()
        // Keep native Space activation on Done. Native smooth scrolling can outlast a later Home or End.
        if (e.key === ' ' && e.target instanceof HTMLButtonElement) return
        e.preventDefault()
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const row = menu.querySelector('div')
          if (row) menu.scrollTop += e.key === 'ArrowDown' ? row.offsetHeight : -row.offsetHeight
        }
        if (e.key === 'Home' || e.key === 'End') menu.scrollTop = e.key === 'Home' ? 0 : menu.scrollHeight
        if (e.key === 'PageDown' || e.key === 'PageUp' || e.key === ' ') {
          const down = e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)
          menu.scrollTop += down ? menu.clientHeight : -menu.clientHeight
        }
        if (e.key === 'Tab') menu.querySelector('button')?.focus()
        if (e.key === 'Enter') close()
      } else if (panel.kind === 'menu' && !['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) close()
    }
    if (panel.kind === 'menu') document.addEventListener('pointermove', highlightUnderPointer, true)
    // A covering dialog can restore focus without scrolling a resized control into view.
    menu.addEventListener('focusin', reveal)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    // Wheel and pointer input outside dismiss the panel. A scroll caused by reflow only moves the anchor.
    document.addEventListener('wheel', outside, true)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener(NOTE_SIZE_COMMAND, reveal)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointermove', highlightUnderPointer, true)
      menu.removeEventListener('focusin', reveal)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key, true)
      observer?.disconnect()
      document.removeEventListener('wheel', outside, true)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener(NOTE_SIZE_COMMAND, reveal)
      window.removeEventListener('resize', resize)
      // React can remove the sheet before cleanup, returning focus to the document.
      if (document.activeElement === document.body || menu.contains(document.activeElement)) restore?.()
    }
  }, [panel, blocked, panelOpen, missing, close, shortcuts])

  function run(command: OutlineCommand, id = activeId) {
    close()
    if (blocked || blockingSurfaceOpen()) return
    runStandardAction(props, command, id, feedback, (kind, cursor) => setPanel({ kind, id, cursor }))
  }

  useImperativeHandle(props.runRef, () => (command) => run(command))
  const nativeAction = useEffectEvent((command: OutlineCommand) => {
    if (!panelOpen && !panel) run(command)
  })
  useEffect(() => window.treeApi.onOutlineCommand((command) => nativeAction(command)), [])
  const item = (action: keyof typeof paths & OutlineCommand, label: string, keys = '') => (
    <button
      type="button"
      role="menuitem"
      data-action={action}
      disabled={!items.includes(action)}
      onClick={() => run(action, panel?.id)}
    >
      <Icon name={action} />
      {label}
      {keys && <kbd>{keys}</kbd>}
    </button>
  )

  const tool = (icon: ReactNode, label: string, click: () => void, disabled = false) => (
    <button type="button" aria-label={label} disabled={blocked || panelOpen || disabled} onClick={click}>
      {icon}
      <span aria-hidden="true" className="status-tooltip">
        {label}
      </span>
    </button>
  )

  return (
    <>
      <div
        className={`outline-tools${blocked || panelOpen || panel ? ' outline-tools-covered' : ''}`}
        role="toolbar"
        aria-label="Note tools"
        onPointerDown={(e) => {
          // Chromium sends no mousedown for a disabled button but still moves focus away from the editor.
          if (e.target instanceof Element && e.target.closest('button:disabled')) e.preventDefault()
        }}
        onMouseDown={(e) => e.preventDefault()}
      >
        <span />
        {tool(<Icon name="undo" />, 'Undo (⌘Z)', () => run('undo'), !enabled.includes('undo'))}
        {tool(<Icon name="redo" />, 'Redo (⇧⌘Z)', () => run('redo'), !enabled.includes('redo'))}
        <span />
        {tool(<Icon name="search" />, 'Search (⌘F)', search)}
        {tool(<Icon name="commands" />, 'Command panel (⇧⌘P)', commands)}
        {tool(<Icon name="help" />, 'Tree shortcuts', () => run('help'))}
      </div>
      {panel && (
        <div
          key={panel.kind}
          ref={overlay}
          tabIndex={panel.kind === 'help' ? -1 : undefined}
          data-editor-focus-borrow
          role={panel.kind === 'menu' ? 'menu' : 'dialog'}
          aria-modal={panel.kind !== 'menu' || undefined}
          aria-label={panel.kind === 'menu' ? 'Branch actions' : panel.kind === 'move' ? 'Move to' : 'Tree shortcuts'}
          className={'outline-popover outline-' + panel.kind}
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLInputElement)) e.preventDefault()
          }}
        >
          {panel.kind === 'menu' && target && (
            <>
              <strong>{target.node.text || 'Untitled'}</strong>
              {!archive && (
                <>
                  {item('below', 'Add item below')}
                  {item('child', 'Add child')}
                  <hr />
                  {item('indent', 'Indent', 'Tab')}
                  {item('outdent', 'Outdent', '⇧Tab')}
                  {item('move', 'Move to…')}
                  <hr />
                  {item('star', target.node.starred ? 'Remove star' : 'Star')}
                  {item('strike', target.node.struckThrough ? 'Remove strikethrough' : 'Strikethrough', '⌘↩')}
                  <hr />
                </>
              )}
              {item('cutBranch', 'Cut branch')}
              {item('copyBranch', 'Copy branch')}
              {archive ? (
                <p>Cut removes this branch from Archive. Choose Paste branch in your notes before closing Tree.</p>
              ) : (
                <>
                  {item('pasteBranch', 'Paste branch')}
                  {item('duplicate', 'Duplicate branch')}
                  <hr />
                  {item('delete', 'Delete branch')}
                </>
              )}
            </>
          )}
          {panel.kind === 'move' && <MovePicker store={store} id={panel.id} cursor={panel.cursor ?? 0} close={close} />}
          {panel.kind === 'help' && (
            <>
              <strong>Tree shortcuts</strong>
              {[
                ['Create or split an item', 'Enter'],
                ['Indent', 'Tab'],
                ['Outdent', '⇧Tab'],
                ['Open branch', '⌘.'],
                ['Go up one level', '⌘,'],
                ['Expand or collapse', '⌘E'],
                ['Strikethrough', '⌘↩'],
                ['Search', '⌘F'],
                ['Command panel', '⇧⌘P'],
                ['Undo', '⌘Z'],
                ['Redo', '⇧⌘Z'],
              ].map(([action, key]) => (
                <div key={action}>
                  {action}
                  <kbd>{key}</kbd>
                </div>
              ))}
              <hr />
              <button onClick={close}>
                Done<kbd>Esc</kbd>
              </button>
            </>
          )}
        </div>
      )}
    </>
  )
}

function MovePicker({ store, id, cursor, close }: { store: EditorStore; id: string; cursor: number; close(): void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ query: string; rows: readonly NodeResult[] }>()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  useLayoutEffect(() => {
    const restore = captureFocusRestoration(document.activeElement, 'native')
    input.current?.focus()
    return () => {
      if (!moved.current) restore()
    }
  }, [])
  useEffect(() => (query ? store.searchAll(query, (rows) => setResults({ query, rows })) : undefined), [query, store])
  // A new list starts at its top. Its buttons stay mounted, so one of them can keep the focus.
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [results])
  const state = store.getSnapshot()
  if (state.status !== 'ready') return null
  const notes = state.document
  // The listed rows stay until the next result replaces them, so the dialog keeps its size between keys.
  const pending = query !== '' && results?.query !== query
  const matches = (query === '' ? undefined : results?.rows) ?? notes.roots
  const options: { id: string; text: string }[] = []
  for (const row of matches) {
    const target = locateNode(notes, row.id)
    if (!target || row.id === id || target.ancestors.some((node) => node.id === id)) continue
    options.push(row)
    if (options.length === 100) break
  }
  const move = (parent: string | null) => {
    moved.current = store.moveNodeToParent(id, parent, Number.MAX_SAFE_INTEGER, cursor)
    if (moved.current) close()
  }
  return (
    <>
      <strong>Move to…</strong>
      <input
        aria-label="Find a destination"
        placeholder="Find a destination"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && query && !pending && options[0]) {
            event.preventDefault()
            move(options[0].id)
          }
        }}
        ref={input}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          if (e.target.value === '') setResults(undefined)
        }}
      />
      <div ref={list} className="outline-destinations" aria-busy={pending}>
        <button onClick={() => move(null)}>Top level</button>
        {options.map((row) => (
          <button key={row.id} onClick={() => !pending && move(row.id)}>
            <span>{row.text || 'Untitled'}</span>
          </button>
        ))}
      </div>
      <hr />
      <button onClick={close}>
        Cancel<kbd>Esc</kbd>
      </button>
    </>
  )
}
