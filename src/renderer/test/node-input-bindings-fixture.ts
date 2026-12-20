import { act, cleanup, renderHook } from '@testing-library/react'
import { useState, useSyncExternalStore } from 'react'
import { afterEach, beforeEach, vi } from 'vitest'
import type { TreeNode } from '../../domain/document'
import { APPLE_SHORTCUTS, type ShortcutProfile } from '../shortcut-profile'
import { useNodeInputBindings } from '../use-node-input-bindings'
import type { VimMode } from '../vim-editing'
import { createRealStoreHarness, type RealStoreOptions } from './real-store-harness'

// The shared fixture of the `use-node-input-bindings.*.test.tsx` suites. Each suite mocks the
// character hit test of `editor-dom` itself, because a module mock belongs to its test file.

/** Installs the timers and the cleanup every suite of the hook runs under. */
export function installNodeInputBindingsLifecycle(): void {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))

  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
}

export const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
export const image = (text = 'ab'): TreeNode => ({
  ...node('node', text),
  attachment: { id: 'image', mimeType: 'image/png' },
})

export async function fixture(options: RealStoreOptions & { mode?: VimMode; vimEnabled?: boolean } = {}) {
  const harness = await createRealStoreHarness(options)
  const { store } = harness
  const preview = vi.fn()
  let shortcuts = APPLE_SHORTCUTS
  const hook = renderHook(() => {
    const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
    const [vimMode, setVimMode] = useState<VimMode>(options.mode ?? 'normal')
    const [selection, setNodeVisualSelection] = useState<{ anchorId: string; focusId: string }>()
    const [imageCaretNodeId, setImageCaretNodeId] = useState<string>()
    const binding = useNodeInputBindings({
      store,
      focus: state.status === 'ready' ? state.focus : undefined,
      persistenceLocked: state.status === 'ready' && state.persistenceLocked === true,
      vimEnabled: options.vimEnabled ?? true,
      vimMode,
      setVimMode,
      nodeVisualSelection: selection,
      setNodeVisualSelection,
      setImageCaretNodeId,
      onPreviewAttachment: preview,
      onFoldCommand: (command, id) => store.applyFold(command, id),
      shortcuts,
    })
    return { ...binding, vimMode, selection, imageCaretNodeId, setVimMode }
  })
  // A changed shortcut profile reruns the hook's document listener effect.
  const changeShortcuts = (profile: ShortcutProfile) => {
    shortcuts = profile
    hook.rerender()
  }
  const inputs = new Map<string, HTMLTextAreaElement>()
  const input = (id = harness.snapshot().location.selectedNodeId) => {
    let element = inputs.get(id)
    if (element === undefined) {
      const current = harness.node(id)
      const row = document.createElement('div')
      row.className = 'node-row'
      row.dataset.nodeId = id
      if (current.attachment !== undefined) row.dataset.hasAttachment = 'true'
      element = document.createElement('textarea')
      element.value = current.text
      row.append(element)
      document.body.append(row)
      hook.result.current.bindings(current).inputRef(element)
      inputs.set(id, element)
    }
    return element
  }
  const bindings = (id = harness.snapshot().location.selectedNodeId) => hook.result.current.bindings(harness.node(id))
  const sync = () => {
    const find = (nodes: readonly TreeNode[], id: string): TreeNode | undefined => {
      for (const item of nodes) {
        if (item.id === id) return item
        const child = find(item.children, id)
        if (child !== undefined) return child
      }
      return undefined
    }
    for (const [id, element] of inputs) {
      // Replace holds its draft in the DOM until the session finishes.
      if (hook.result.current.vimMode !== 'replace') {
        const current = find(harness.snapshot().document.roots, id)
        if (current !== undefined && element.value !== current.text) {
          const cursor = element.selectionStart
          element.value = current.text
          element.setSelectionRange(cursor, cursor)
        }
      }
      element.classList.toggle('node-input-image-caret', hook.result.current.imageCaretNodeId === id)
    }
  }
  const press = (
    key: string,
    modifiers: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean } = {},
    id = harness.snapshot().location.selectedNodeId,
  ) => {
    const element = input(id)
    act(() =>
      bindings(id).onKeyDown({
        currentTarget: element,
        key,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
        ...modifiers,
      } as never),
    )
    sync()
  }
  const type = (text: string, id = harness.snapshot().location.selectedNodeId) => {
    const element = input(id)
    element.value = text
    element.setSelectionRange(text.length, text.length)
    act(() => bindings(id).onTextChange({ currentTarget: element } as never))
  }
  return { ...harness, ...hook, input, bindings, press, type, sync, preview, changeShortcuts }
}
