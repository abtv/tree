import { useEffect, useLayoutEffect, useRef } from 'react'
import type { EditorStore } from '../application/editor-store'
import { alignRowAt, clampRowTop, onViewportScroll, viewportContent } from './scroll-viewport'

const USER_INPUT_EVENTS = ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const

/** The rendered row of the selected node, or the current-parent heading when that is selected. */
function selectedRowElement(store: EditorStore, nodeId?: string): HTMLElement | undefined {
  const state = store.getSnapshot()
  if (state.status !== 'ready') return undefined
  const selectedNodeId = nodeId ?? state.location.selectedNodeId
  // Archive can show its own heading and rows beside the hidden notes viewport.
  const notes = viewportContent()
  if (selectedNodeId === state.location.currentParentId)
    return notes.querySelector<HTMLElement>('.current-parent') ?? undefined
  for (const row of notes.querySelectorAll<HTMLElement>('.node-list [data-node-id]'))
    if (row.dataset.nodeId === selectedNodeId) return row
  return undefined
}

/** The launch place the restored row position belongs to: the selection in the notes view. */
function launchPlaceKey(store: EditorStore): string | undefined {
  const state = store.getSnapshot()
  if (state.status !== 'ready') return undefined
  const { currentParentId, selectedNodeId } = state.location
  return JSON.stringify([store.isArchiveOpen(), currentParentId, selectedNodeId])
}

/**
 * Restores where the selected row sat in the window at launch and keeps that measurement current for
 * saves (`docs/PRODUCT.md` §16.1).
 *
 * A raw page offset does not survive a relaunch: the windowed list starts with estimated heights for
 * rows it has not measured, and images load after the first render, so the same pixel offset shows
 * different content. The selected row is always rendered, so the restore scrolls it back to its saved
 * distance from the top of the window and keeps re-aligning it while the page grows, until the user
 * scrolls, types, or points, or until another place is shown. A native menu command can show another
 * place, such as Archive, without a renderer input event (§27.6). Until then
 * the saved value is what a save records.
 *
 * Call this after the input bindings, so the alignment runs after their initial focus has scrolled
 * the selected row into view.
 */
export function useScrollRestoration(store: EditorStore, ready: boolean, lineNumbers = false): void {
  const restored = useRef(false)
  const pendingTop = useRef<number | undefined>(undefined)
  const userActive = useRef(false)

  // The compact number column can rewrap rows and clamp scrollTop. As at launch, wait
  // for fresh input before treating scroll events as user changes (§2.1.1).
  useLayoutEffect(() => {
    userActive.current = false
  }, [ready, lineNumbers])

  useLayoutEffect(() => {
    if (!ready || restored.current) return
    restored.current = true
    const target = store.getRestoredSelectedRowTop()
    if (target === undefined) return
    pendingTop.current = target
    const row = selectedRowElement(store)
    if (row !== undefined) alignRowAt(row, target)
  }, [ready, store])

  useEffect(() => {
    if (!ready) return undefined
    const onUserInput = (): void => {
      userActive.current = true
      pendingTop.current = undefined
    }
    const launchPlace = launchPlaceKey(store)
    const onPlaceChange = (): void => {
      if (pendingTop.current !== undefined && launchPlaceKey(store) !== launchPlace) pendingTop.current = undefined
    }
    const realign = (): void => {
      const target = pendingTop.current
      const row = target === undefined ? undefined : selectedRowElement(store)
      if (target !== undefined && row !== undefined) alignRowAt(row, target)
    }
    const onScroll = (): void => {
      if (userActive.current) store.noteViewportChange()
    }
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(realign)
    observer?.observe(viewportContent())
    for (const type of USER_INPUT_EVENTS)
      globalThis.addEventListener(type, onUserInput, { capture: true, passive: true })
    const unsubscribeScroll = onViewportScroll(onScroll)
    const unsubscribeStore = store.subscribe(onPlaceChange)
    const unsubscribeView = store.subscribeWorkspaceView(onPlaceChange)
    const unregister = store.registerSelectedRowTopReader((nodeId) => {
      const row = selectedRowElement(store, nodeId)
      if (nodeId !== undefined) return row && clampRowTop(row, row.getBoundingClientRect().top)
      if (row === undefined) return pendingTop.current
      return clampRowTop(row, pendingTop.current ?? row.getBoundingClientRect().top)
    })
    return () => {
      observer?.disconnect()
      for (const type of USER_INPUT_EVENTS) globalThis.removeEventListener(type, onUserInput, { capture: true })
      unsubscribeScroll()
      unsubscribeStore()
      unsubscribeView()
      unregister()
    }
  }, [ready, store])
}
