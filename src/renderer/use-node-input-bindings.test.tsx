// @vitest-environment jsdom

import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { useState, useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorStore } from '../application/editor-store'
import { MAX_DOCUMENT_DEPTH_ERROR, type TreeNode } from '../domain/document'
import { createEditorStoreDouble } from './test/editor-store-double'
import { createRealStoreHarness, type RealStoreOptions } from './test/real-store-harness'
import { useNodeInputBindings } from './use-node-input-bindings'
import type { VimMode } from './vim-editing'
import { getCaret, setCaret } from './editor-dom'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'
import * as revealModule from './viewport-reveal'

// jsdom lays out no text, so the character hit test is replaced: each character is one pixel wide,
// and a pointer's `clientX` names the character under it (2.25 and 2.75 are both halves of 2).
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: vi.fn((_element: HTMLElement, x: number) => Math.floor(x)),
}))

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
const image = (text = 'ab'): TreeNode => ({ ...node('node', text), attachment: { id: 'image', mimeType: 'image/png' } })

// @requirement PRODUCT.md §20.14.7
it('reveals the text line of the first match of an opened Search result', async () => {
  const createReveal = revealModule.createViewportReveal
  const beginLine = vi.fn()
  vi.spyOn(revealModule, 'createViewportReveal').mockImplementation(() => {
    const reveal = createReveal()
    const begin = reveal.beginLine
    reveal.beginLine = (...args) => {
      beginLine(...args)
      begin(...args)
    }
    return reveal
  })
  // The result opens in its parent, a place the notes do not show yet.
  const f = await fixture({
    document: { roots: [node('origin', 'Tree origin', [node('node', '2026-10-09 Head needle')])] },
  })
  const input = f.input('node')

  act(() => f.store.openSearchResult('node', 0, 16))

  expect(f.snapshot().focus).toMatchObject({ nodeId: 'node', cursor: 16, revealLine: true })
  expect(document.activeElement).toBe(input)
  expect(beginLine).toHaveBeenCalledWith(expect.any(Function), 16, expect.any(Function), {
    keepContext: true,
    rowIfFits: '.node-row',
  })
})

async function fixture(options: RealStoreOptions & { mode?: VimMode; vimEnabled?: boolean } = {}) {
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

describe('useNodeInputBindings', () => {
  it.each([false, true])(
    'keeps the editor caret readable while controls borrow focus (Vim: %s)',
    async (vimEnabled) => {
      const f = await fixture({
        document: { roots: [node('node', 'apple apple apple')] },
        vimEnabled,
        mode: vimEnabled ? 'normal' : 'insert',
      })
      const input = f.input()
      input.focus()
      setCaret(input, 6)
      act(() => f.bindings().onMouseUp({ currentTarget: input, button: 0 } as never))
      act(() => f.bindings().onSelect({ currentTarget: input } as never))
      const control = document.createElement('button')
      control.setAttribute('data-editor-focus-borrow', '')
      document.body.append(control)
      control.focus()

      expect(f.result.current.readEditorCaret()).toBe(6)
    },
  )

  // @requirement PRODUCT.md §20.2.9
  it('moves with Normal arrows, including counts and outer boundaries', async () => {
    const f = await fixture({
      document: { roots: [node('first', 'Alpha'), node('second', 'Bravo'), node('third', 'Charlie')] },
    })
    f.input().focus()

    f.press('ArrowDown')

    expect(f.snapshot().location.selectedNodeId).toBe('second')

    f.press('ArrowUp')

    expect(f.snapshot().location.selectedNodeId).toBe('first')

    f.press('ArrowUp')

    expect(f.snapshot().location.selectedNodeId).toBe('first')

    f.press('2')
    f.press('ArrowDown')

    expect(f.snapshot().location.selectedNodeId).toBe('third')

    f.press('ArrowDown')

    expect(f.snapshot().location.selectedNodeId).toBe('third')
    expect(f.result.current.vimMode).toBe('normal')
    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['Alpha', 'Bravo', 'Charlie'])
  })

  // @requirement PRODUCT.md §20.12
  it.each([
    [false, ':peng'],
    [true, ':peng'],
    [false, ':roc'],
    [true, ':roc'],
  ] as const)(
    'keeps modifier-only keys and popup arrows inside the editor (Vim: %s, %s)',
    async (vimEnabled, fragment) => {
      const f = await fixture({
        mode: 'insert',
        vimEnabled,
        document: { roots: [node('node', ''), node('peer', 'Other')] },
      })
      const input = f.input()
      input.focus()

      f.type(fragment)
      const count = f.result.current.completionPopup!.popup.suggestions.length
      for (const key of ['Meta', 'Control', 'Alt', 'Shift']) {
        f.press(key, {
          metaKey: key === 'Meta',
          ctrlKey: key === 'Control',
          altKey: key === 'Alt',
          shiftKey: key === 'Shift',
        })

        expect(f.result.current.completionPopup?.popup.selected).toBe(0)
      }

      f.press('ArrowDown')

      expect(f.result.current.completionPopup?.popup.selected).toBe(1)

      f.press('ArrowUp')

      expect(f.result.current.completionPopup?.popup.selected).toBe(0)

      f.press('ArrowUp')

      expect(f.result.current.completionPopup?.popup.selected).toBe(count - 1)

      f.press('ArrowDown')

      expect(f.result.current.completionPopup?.popup.selected).toBe(0)
      expect(f.snapshot().location.selectedNodeId).toBe('node')
      expect(getCaret(input)).toBe(fragment.length)
      expect(f.node().text).toBe(fragment)
      expect(f.result.current.vimMode).toBe('insert')

      f.press('Escape')

      expect(f.result.current.completionPopup).toBeUndefined()
      expect(f.result.current.vimMode).toBe('insert')
      expect(getCaret(input)).toBe(fragment.length)
      expect(input).toBe(document.activeElement)

      f.press('Escape')

      expect(f.result.current.vimMode).toBe(vimEnabled ? 'normal' : 'insert')
    },
  )

  // @requirement PRODUCT.md §20.12
  it.each(['ArrowDown', 'Escape'])(
    'consumes popup %s before caret reconciliation and still dismisses actual Command shortcuts',
    async (key) => {
      const f = await fixture({ mode: 'insert', document: { roots: [node('node', 'Plan '), node('peer', 'Other')] } })
      const input = f.input()
      input.focus()

      f.type('Plan :peng')
      // A pending native selection observation must not turn popup handling
      // into a node command in the same keydown.
      input.setSelectionRange(0, 0)
      const preventDefault = vi.fn()
      const stopPropagation = vi.fn()

      act(() => f.bindings().onKeyDown({ currentTarget: input, key, preventDefault, stopPropagation } as never))

      expect(preventDefault).toHaveBeenCalledOnce()
      expect(stopPropagation).toHaveBeenCalledOnce()
      expect(f.snapshot().location.selectedNodeId).toBe('node')
      expect(f.result.current.vimMode).toBe('insert')

      f.type('Plan :peng')

      expect(f.result.current.completionPopup).toBeDefined()

      f.press('a', { metaKey: true })

      expect(f.result.current.completionPopup).toBeUndefined()
      expect(f.node().text).toBe('Plan :peng')
    },
  )

  it.each([false, true])(
    'keeps the popup through a bare Control keydown and cycles it with Ctrl+N and Ctrl+P (Vim %s)',
    async (vimEnabled) => {
      const f = await fixture({
        mode: 'insert',
        vimEnabled,
        document: { roots: [node('node', ''), node('peer', 'Other')] },
      })
      f.input().focus()

      f.type(':peng')
      const count = f.result.current.completionPopup!.popup.suggestions.length

      f.press('Control', { ctrlKey: true })

      expect(f.result.current.completionPopup?.popup.selected).toBe(0)

      f.press('n', { ctrlKey: true })

      expect(f.result.current.completionPopup?.popup.selected).toBe(1)

      f.press('p', { ctrlKey: true })

      expect(f.result.current.completionPopup?.popup.selected).toBe(0)

      f.press('p', { ctrlKey: true })

      expect(f.result.current.completionPopup?.popup.selected).toBe(count - 1)
      expect(f.node().text).toBe(':peng')
    },
  )

  // @requirement PRODUCT.md §20.2.4
  // @requirement PRODUCT.md §20.12
  it.each([':peng', ':roc'])('keeps one Insert session across dismissal of %s', async (fragment) => {
    const f = await fixture({ document: { roots: [node('node', '')] } })
    f.input().focus()

    f.press('i')
    f.type(fragment)

    expect(f.result.current.completionPopup).toBeDefined()

    f.press('Escape')

    expect(f.result.current.vimMode).toBe('insert')
    expect(f.result.current.completionPopup).toBeUndefined()

    f.type(`${fragment}!`)

    expect(f.node().text).toBe(`${fragment}!`)

    f.press('Escape')

    expect(f.result.current.vimMode).toBe('normal')

    f.press('u')

    expect(f.node().text).toBe('')
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps a Replace text click pending through another pointer and settles it with its own release', async () => {
    const f = await fixture({ document: { roots: [node('node', 'first'), node('peer', 'second')] } })
    const source = f.input('node')
    const destination = f.input('peer')
    destination.classList.add('node-input')
    source.focus()
    f.press('R')

    act(() => {
      destination.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 12 }))
      f.bindings('peer').onMouseDown({ currentTarget: destination, button: 0, detail: 1 } as never)
      destination.focus()
      f.bindings('node').onBlur()
      setCaret(destination, 1)
      // A finger lifted from a touch screen while the mouse button is still down.
      document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, clientX: 12 }))
      vi.advanceTimersByTime(1)
    })

    expect(f.result.current.vimMode).toBe('replace')

    act(() => {
      destination.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 12 }))
      f.bindings('peer').onMouseUp({ currentTarget: destination, button: 0 } as never)
      vi.advanceTimersByTime(1)
    })
    f.press('Q', {}, 'peer')

    expect(f.result.current.vimMode).toBe('replace')
    expect(destination.value).toBe('sQcond')
  })

  // @requirement PRODUCT.md §20.2.6
  it('ends Replace when a text click on another node is released outside every editor', async () => {
    const f = await fixture({ document: { roots: [node('node', 'first'), node('peer', 'second')] } })
    const source = f.input('node')
    const destination = f.input('peer')
    destination.classList.add('node-input')
    source.focus()
    f.press('R')

    act(() => {
      destination.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 12 }))
      f.bindings('peer').onMouseDown({ currentTarget: destination, button: 0, detail: 1 } as never)
      destination.focus()
      f.bindings('node').onBlur()
      setCaret(destination, 1)
      // The release lands outside the editor, so the editor's own mouseup never settles the click.
      document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 12 }))
      vi.advanceTimersByTime(1)
    })

    expect(f.result.current.vimMode).toBe('normal')
    expect(destination.value).toBe('second')
  })

  it('does not replace a whole dragged range after a double-click drag', async () => {
    const f = await fixture({ document: { roots: [node('node', 'one word tail')] } })
    const input = f.input()
    input.focus()
    f.press('R')
    const pointer = (event: string) => new PointerEvent(event, { bubbles: true, pointerType: 'mouse', pointerId: 1 })
    const mouse = { currentTarget: input, button: 0, detail: 2 }

    act(() => {
      input.dispatchEvent(pointer('pointerdown'))
      f.bindings().onMouseDown(mouse as never)
      input.setSelectionRange(4, 8)
      input.dispatchEvent(pointer('pointermove'))
      input.setSelectionRange(0, 8, 'backward')
      input.dispatchEvent(pointer('pointermove'))
      input.dispatchEvent(pointer('pointerup'))
      f.bindings().onMouseUp(mouse as never)
    })
    f.press('X')
    f.press('Escape')

    expect(f.node().text).toBe('Xne word tail')
  })

  it.each(['drag', 'context menu'] as const)('continues Replace after a same-node %s', async (gesture) => {
    const f = await fixture()
    const input = f.input()
    input.focus()
    setCaret(input, 0)
    f.press('R')
    f.press('X')
    const press = { currentTarget: input, button: gesture === 'drag' ? 0 : 2, detail: 1, preventDefault: vi.fn() }

    act(() => f.bindings().onMouseDown(press as never))
    if (gesture === 'drag') input.setSelectionRange(2, 5, 'backward')
    act(() => f.bindings().onMouseUp(press as never))

    expect(f.node().text).toBe('Xello')
    expect(f.result.current.vimMode).toBe('replace')

    f.press('Y')
    f.press('Escape')

    expect(f.node().text).toBe(gesture === 'drag' ? 'XeYlo' : 'XYllo')
  })

  it.each([false, true])(
    'replaces a double-clicked word once and continues overwrite (pending: %s)',
    async (pending) => {
      const f = await fixture({ document: { roots: [node('node', 'one word tail')] } })
      const input = f.input()
      input.focus()

      setCaret(input, 0)
      f.press('R')
      if (pending) f.press('X')

      act(() => f.bindings().onMouseDown({ currentTarget: input, button: 0, detail: 2 } as never))
      input.setSelectionRange(4, 8)

      act(() => f.bindings().onMouseUp({ currentTarget: input, button: 0, detail: 2 } as never))

      expect([input.selectionStart, input.selectionEnd]).toEqual([4, 8])
      expect(f.result.current.vimMode).toBe('replace')

      f.press('Y')

      expect(input.value).toBe(`${pending ? 'X' : 'o'}ne Y tail`)

      f.press('Z')

      expect(input.value).toBe(`${pending ? 'X' : 'o'}ne YZtail`)

      f.press('Escape')

      expect(f.node().text).toBe(input.value)

      f.press('z', { metaKey: true })

      expect(f.node().text).toBe(`${pending ? 'X' : 'o'}ne word tail`)

      if (pending) {
        f.press('z', { metaKey: true })

        expect(f.node().text).toBe('one word tail')
      }
    },
  )

  // @requirement PRODUCT.md §20.2.9
  it('returns from a dated note image to the same text caret', async () => {
    const text = '2026-10-11 Image'
    const f = await fixture({ document: { roots: [image(text), node('other', 'Other')] } })
    const input = f.input('node')
    input.classList.add('node-input')

    act(() => {
      f.store.selectNode('node', 3)
      input.focus()
    })
    f.sync()
    f.press('j')

    expect(f.result.current.imageCaretNodeId).toBe('node')
    expect(f.result.current.vimTextCommandState.getCaretState!('node', text.length, true).imageTextReturnCursor).toBe(3)
    expect(f.result.current.vimTextCommandState.getCaretState!('other', 2, false)).toEqual({
      cursor: 2,
      imageActive: false,
    })

    f.press('k')

    expect(f.result.current.imageCaretNodeId).toBeUndefined()
    expect(getCaret(input)).toBe(3)
  })

  // @requirement PRODUCT.md §20.12
  it.each([false, true])(
    'accepts a full emoji sequence and restores literal text with Undo (Vim %s)',
    async (vimEnabled) => {
      const f = await fixture({ mode: 'insert', vimEnabled, document: { roots: [node('node', '')] } })
      f.input().focus()

      f.type(':woman_techn')

      expect(f.result.current.completionPopup?.popup.suggestions).toContainEqual({
        emoji: '👩‍💻',
        shortcode: 'woman_technologist',
      })

      f.press('Enter')

      expect(f.node().text).toBe('👩‍💻')
      expect(getCaret(f.input())).toBe('👩‍💻'.length)
      expect(f.result.current.vimMode).toBe('insert')

      act(() => f.store.undo())
      f.sync()

      expect(f.node().text).toBe(':woman_techn')
      expect(f.result.current.completionPopup).toBeUndefined()

      f.type(':roc')
      f.type(':roc ')

      expect(f.node().text).toBe(':roc ')
      expect(f.result.current.completionPopup).toBeUndefined()
    },
  )

  // @requirement PRODUCT.md §20.12
  it('dismisses emoji on paste, composition, focus loss, selection and external changes', async () => {
    const f = await fixture({ mode: 'insert', document: { roots: [node('node', '')] } })
    const input = f.input()
    input.focus()

    f.type(':roc')
    act(() => f.bindings().onCompositionStart({ currentTarget: input } as never))

    expect(f.result.current.completionPopup).toBeUndefined()

    f.type(':rocke')

    expect(f.result.current.completionPopup).toBeUndefined()

    act(() => f.bindings().onCompositionEnd({ currentTarget: input } as never))

    expect(f.result.current.completionPopup).toBeDefined()

    input.setSelectionRange(0, 3)

    act(() => f.bindings().onSelect({ currentTarget: input } as never))

    expect(f.result.current.completionPopup).toBeUndefined()

    f.type(':roc')
    act(() => f.bindings().onBlur())

    expect(f.result.current.completionPopup).toBeUndefined()

    f.type(':roc')
    input.value = ':rocke'
    input.setSelectionRange(6, 6)

    act(() =>
      f.bindings().onTextChange({ currentTarget: input, nativeEvent: { inputType: 'insertFromPaste' } } as never),
    )

    expect(f.result.current.completionPopup).toBeUndefined()

    f.type(':roc')
    act(() => f.store.editText('node', 'external'))

    expect(f.result.current.completionPopup).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.12
  it('suspends emoji completion throughout native composition and recognizes the committed expression', async () => {
    const f = await fixture({ mode: 'insert', document: { roots: [node('node', '')] } })
    const input = f.input()
    input.focus()

    f.type(':peng')

    expect(f.result.current.completionPopup?.popup.suggestions[0]?.shortcode).toBe('penguin')

    act(() => f.bindings().onCompositionStart({ currentTarget: input } as never))

    expect(f.result.current.completionPopup).toBeUndefined()

    f.type(':penguin')
    f.press('Enter')

    expect(f.result.current.completionPopup).toBeUndefined()
    expect(f.node().text).toBe(':penguin')

    act(() => f.bindings().onCompositionEnd({ currentTarget: input } as never))

    expect(f.result.current.completionPopup?.popup.text).toBe(':penguin')

    act(() => f.bindings().onBlur())

    expect(f.result.current.completionPopup).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.12
  it('accepts the selected suggestion with Enter, closes the popup and keeps the caret in the editor', async () => {
    const f = await fixture({ mode: 'insert', document: { roots: [node('node', '')] } })
    const input = f.input()
    input.focus()

    f.type(':peng')

    expect(f.result.current.completionPopup).toBeDefined()

    f.press('Enter')

    expect(f.result.current.completionPopup).toBeUndefined()
    expect(f.node().text).not.toBe(':peng')
    expect(f.node().text).toBe('🐧')
    expect(f.node().children).toHaveLength(0)
    expect(f.snapshot().document.roots).toHaveLength(1)
  })

  // @requirement PRODUCT.md §20.12
  // @requirement PRODUCT.md §20.2.24
  it.each([false, true].flatMap((vimEnabled) => [':peng', ':roc'].map((fragment) => ({ vimEnabled, fragment }))))(
    'accepts $fragment with Tab and keeps closed-popup Tab and Shift+Tab structural (Vim $vimEnabled)',
    async ({ vimEnabled, fragment }) => {
      const f = await fixture({
        mode: 'insert',
        vimEnabled,
        document: { roots: [node('a', 'Parent'), node('b', '')] },
        location: { currentParentId: null, selectedNodeId: 'b' },
      })
      f.input().focus()

      f.type(fragment)

      expect(f.result.current.completionPopup).toBeDefined()

      f.press('ArrowDown')
      const popup = f.result.current.completionPopup!.popup
      const replacement = popup.suggestions[popup.selected]!.emoji

      f.press('Tab')

      expect(f.result.current.completionPopup).toBeUndefined()
      expect(f.snapshot().document.roots.map((root) => root.id)).toEqual(['a', 'b'])
      expect(f.node('b').text).toBe(replacement)
      expect(f.input()).toBe(document.activeElement)
      expect(f.result.current.vimMode).toBe('insert')

      f.press('Tab')

      expect(f.node('a').children.map((child) => child.id)).toEqual(['b'])
      expect(f.node('b').text).toBe(replacement)
      expect(f.result.current.vimMode).toBe('insert')

      f.type(fragment)

      expect(f.result.current.completionPopup).toBeDefined()

      f.press('Tab', { shiftKey: true })

      expect(f.result.current.completionPopup).toBeUndefined()
      expect(f.snapshot().document.roots.map((root) => root.id)).toEqual(['a', 'b'])
      expect(f.node('b').text).toBe(fragment)
      expect(f.result.current.vimMode).toBe('insert')
    },
  )

  // @requirement PRODUCT.md §20.12
  it.each(['ctrlKey', 'altKey', 'metaKey'] as const)('does not accept completion with %s+Tab', async (modifier) => {
    const f = await fixture({ mode: 'insert', document: { roots: [node('node', '')] } })
    f.input().focus()

    f.type(':roc')
    f.press('Tab', { [modifier]: true })

    expect(f.node().text).toBe(':roc')
    expect(f.result.current.completionPopup).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.12
  it.each([false, true])('keeps Cmd+Enter separate from acceptance (Vim %s)', async (vimEnabled) => {
    const f = await fixture({ mode: 'insert', vimEnabled, document: { roots: [node('node', '')] } })
    f.input().focus()

    f.type(':roc')
    f.press('Enter', { metaKey: true })

    expect(f.result.current.completionPopup).toBeUndefined()
    expect(f.node().text).toBe(':roc')
    expect(f.node().struckThrough).toBe(true)
    expect(f.result.current.vimMode).toBe('insert')
  })

  // @requirement PRODUCT.md §20.12
  it.each([false, true])('creates a sibling with Escape then Enter (Vim %s)', async (vimEnabled) => {
    const f = await fixture({ mode: 'insert', vimEnabled, document: { roots: [node('node', '')] } })
    f.input().focus()

    f.type(':rocke')
    f.press('Escape')
    f.press('Enter')

    expect(f.node('node').text).toBe(':rocke')
    expect(f.snapshot().document.roots).toHaveLength(2)
    expect(f.node().text).toBe('')
    expect(f.result.current.vimMode).toBe('insert')
  })

  // @requirement PRODUCT.md §20.12
  it('keeps completion closed for native paste, composing key flags, mode changes and external history', async () => {
    const f = await fixture({ mode: 'insert', document: { roots: [node('node', '')] } })
    const input = f.input()
    input.focus()
    input.value = ':penguin'
    input.setSelectionRange(8, 8)

    act(() =>
      f.bindings().onTextChange({ currentTarget: input, nativeEvent: { inputType: 'insertFromPaste' } } as never),
    )

    expect(f.result.current.completionPopup).toBeUndefined()

    f.type(':peng')

    expect(f.result.current.completionPopup).toBeDefined()

    act(() =>
      f.bindings().onKeyDown({
        currentTarget: input,
        key: 'Enter',
        nativeEvent: { isComposing: true },
        preventDefault: () => undefined,
      } as never),
    )

    expect(f.result.current.completionPopup).toBeUndefined()
    expect(f.node().text).toBe(':peng')

    f.type(':pengu')

    expect(f.result.current.completionPopup).toBeDefined()

    act(() => f.result.current.setVimMode('normal'))

    expect(f.result.current.completionPopup).toBeUndefined()

    act(() => f.result.current.setVimMode('insert'))

    expect(f.result.current.completionPopup).toBeUndefined()

    f.type(':pengui')

    expect(f.result.current.completionPopup).toBeDefined()

    act(() => f.store.undo())

    expect(f.result.current.completionPopup).toBeUndefined()
  })

  it('shifts a standard editor node through the store and restores its text selection', async () => {
    const f = await fixture({
      vimEnabled: false,
      document: { roots: [node('a', 'Alpha'), node('b', 'Bravo')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    const input = f.input()
    input.setSelectionRange(1, 3)

    f.press('Tab')

    expect(f.node('a').children.map((child) => child.id)).toEqual(['b'])
    expect(f.snapshot().focus.cursor).toBe(1)

    act(() => vi.runOnlyPendingTimers())

    expect(input.selectionStart).toBe(1)
    expect(input.selectionEnd).toBe(3)
  })

  it('turns a typed URL into a link only once the typed word is a valid URL', async () => {
    const f = await fixture({ document: { roots: [node('node', '')] } })

    f.type('see http:/')

    expect(f.node().links ?? []).toEqual([])

    f.type('see http://w')

    expect(f.node().links).toEqual([{ start: 4, end: 12, url: 'http://w' }])

    f.type('see http://www.x.com')

    expect(f.node().links).toEqual([{ start: 4, end: 20, url: 'http://www.x.com' }])

    f.type('see http://www.x.com y')

    expect(f.node().links).toEqual([{ start: 4, end: 20, url: 'http://www.x.com' }])
  })

  it('waits for the end of a native composition before linking a typed URL', async () => {
    const f = await fixture({ document: { roots: [node('node', '')] } })
    const element = f.input()
    element.value = 'http://w'
    element.setSelectionRange(8, 8)

    act(() => f.bindings().onTextChange({ currentTarget: element, nativeEvent: { isComposing: true } } as never))

    expect(f.node().text).toBe('http://w')
    expect(f.node().links ?? []).toEqual([])

    f.type('http://wx')

    expect(f.node().links).toEqual([{ start: 0, end: 9, url: 'http://wx' }])
  })

  it('leaves ordinary typed text without links', async () => {
    const f = await fixture({ document: { roots: [node('node', '')] } })

    f.type('plain text')
    f.type('ftp://example.com and mailto:a@b.c')

    expect(f.node().links ?? []).toEqual([])
  })

  it('projects a native insertion position after a change command edits the text', async () => {
    const f = await fixture({ document: { roots: [image('one two')] } })
    const input = f.input()

    act(() => f.store.selectNode('node', 0))
    f.press('c')
    f.press('w')

    expect(f.node().text).toBe(' two')
    expect(f.result.current.vimMode).toBe('insert')
    expect(getCaret(input)).toBe(0)
    expect(f.result.current.imageCaretNodeId).toBeUndefined()

    f.type('X two')
    f.press('Escape')
    // The change and the text typed in its Insert are one undo step, as in Vim.
    f.press('u')

    expect(f.node().text).toBe('one two')
  })

  // Found by the production-hook sequence property: replacing characters with themselves leaves the
  // text unchanged, so no render follows to project the advanced Normal caret.
  it.each([false, true])(
    'advances the caret after replacing characters with themselves, attached: %s',
    async (attached) => {
      const f = await fixture({ document: { roots: [attached ? image('qqqqq') : node('node', 'qqqqq')] } })
      f.input().setSelectionRange(0, 0)

      f.press('2')
      f.press('r')
      f.press('q')

      expect(f.node().text).toBe('qqqqq')
      expect(getCaret(f.input())).toBe(1)

      f.press('x')

      expect(f.node().text).toBe('qqqq')
      expect(getCaret(f.input())).toBe(1)
    },
  )

  it('abandons a queued focus pass after a newer same-node pointer selection', async () => {
    const tasks: (() => void)[] = []
    vi.stubGlobal('queueMicrotask', (task: () => void) => tasks.push(task))
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()

    act(() => f.store.selectNode('node', 1))

    expect(tasks.length).toBeGreaterThan(0)

    input.setSelectionRange(2, 5)

    act(() => f.bindings().onMouseUp({ currentTarget: input } as never))
    act(() => tasks.splice(0).forEach((task) => task()))

    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(5)
  })

  it('keeps a newer motion after a queued focus pass on the same token', async () => {
    const tasks: (() => void)[] = []
    vi.stubGlobal('queueMicrotask', (task: () => void) => tasks.push(task))
    const f = await fixture({ document: { roots: [image('abcdef')] } })
    const input = f.input()

    act(() => f.store.selectNode('node', 1))
    f.press('j')
    f.press('k')
    f.press('l')
    act(() => tasks.splice(0).forEach((task) => task()))

    expect(getCaret(input)).toBe(2)

    f.press('x')

    expect(f.node().text).toBe('abdef')
  })

  it('keeps the native append position when Insert supersedes queued Normal focus', async () => {
    const tasks: (() => void)[] = []
    vi.stubGlobal('queueMicrotask', (task: () => void) => tasks.push(task))
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()

    act(() => f.store.selectNode('node', 1))
    f.press('a')

    expect(getCaret(input)).toBe(2)

    act(() => tasks.splice(0).forEach((task) => task()))

    expect(f.result.current.vimMode).toBe('insert')
    expect(getCaret(input)).toBe(2)
  })

  it.each([false, true].flatMap((attached) => ['escape', 'undo', 'redo'].map((finish) => ({ attached, finish }))))(
    'keeps the next command aligned when Replace types the existing character: %j',
    async ({ attached, finish }) => {
      const f = await fixture({ document: { roots: [attached ? image('abcd') : node('node', 'abcd')] } })
      f.input().setSelectionRange(2, 2)

      f.press('R')
      f.press('c')
      if (finish === 'escape') f.press('Escape')
      else f.press('z', { metaKey: true, shiftKey: finish === 'redo' })

      expect(f.node().text).toBe('abcd')
      expect(f.result.current.vimMode).toBe('normal')
      expect(getCaret(f.input())).toBe(2)

      f.press('x')

      expect(f.node().text).toBe('abd')
    },
  )

  it.each(
    [false, true].flatMap((attached) =>
      [0, 2, 4].flatMap((cursor) =>
        [false, true].flatMap((typed) =>
          ['escape', 'undo', 'redo'].map((finish) => ({ attached, cursor, typed, finish })),
        ),
      ),
    ),
  )('uses the resolved Replace destination for the next edit: %j', async ({ attached, cursor, typed, finish }) => {
    const f = await fixture({ document: { roots: [attached ? image('abcd') : node('node', 'abcd')] } })
    f.input().setSelectionRange(cursor, cursor)

    f.press('R')
    if (typed) f.press('X')
    if (finish === 'escape') f.press('Escape')
    else f.press('z', { metaKey: true, shiftKey: finish === 'redo' })
    const committed = typed ? 'abcd'.slice(0, cursor) + 'X' + 'abcd'.slice(cursor + 1) : 'abcd'
    const expectedText = finish === 'undo' ? 'abcd' : committed
    // A fresh Replace commit clears redo. Undo restores the edit's start; Escape and the
    // unavailable redo retreat a changed session, while an empty session keeps its position.
    const expectedCursor = Math.min(cursor, attached ? expectedText.length : expectedText.length - 1)

    expect(f.node().text).toBe(expectedText)
    expect(f.result.current.vimMode).toBe('normal')
    expect(getCaret(f.input())).toBe(expectedCursor)

    f.press('x')

    expect(f.node().text).toBe(expectedText.slice(0, expectedCursor) + expectedText.slice(expectedCursor + 1))
  })

  it.each([false, true].flatMap((typed) => ['escape', 'undo', 'redo'].map((finish) => ({ typed, finish }))))(
    'uses the image-only Replace destination for the next command: %j',
    async ({ typed, finish }) => {
      const f = await fixture({ document: { roots: [image('')] } })

      f.press('R')
      if (typed) f.press('X')
      if (finish === 'escape') f.press('Escape')
      else f.press('z', { metaKey: true, shiftKey: finish === 'redo' })
      const text = typed && finish !== 'undo' ? 'X' : ''

      expect(f.node().text).toBe(text)
      expect(f.result.current.vimMode).toBe('normal')
      expect(getCaret(f.input())).toBe(0)

      if (text === '') {
        f.press('Enter')

        expect(f.preview).toHaveBeenCalledWith('image')
      } else {
        f.press('x')

        expect(f.node().text).toBe('')
        expect(f.node().attachment?.id).toBe('image')
      }
    },
  )

  it.each(['', 'xy', 'Longer text'])(
    'projects the upward image destination from "%s" before Enter and exit',
    async (text) => {
      const upper = { ...image('Texted'), id: 'upper' }
      const lower = { ...image(text), id: 'lower', attachment: { id: 'lower-image', mimeType: 'image/png' as const } }
      const f = await fixture({
        document: { roots: [upper, lower] },
        location: { currentParentId: null, selectedNodeId: 'lower' },
      })
      f.input('upper')
      f.input('lower').focus()
      if (text !== '') f.press('j')

      f.press('k')

      expect(f.result.current.imageCaretNodeId).toBe('upper')
      expect(getCaret(f.input('upper'))).toBe(upper.text.length)

      f.press('Enter')

      expect(f.preview).toHaveBeenCalledWith('image')

      f.press('k')

      expect(f.result.current.imageCaretNodeId).toBeUndefined()
      expect(getCaret(f.input('upper'))).toBe(Math.min(text.length, upper.text.length - 1))

      f.press('j')

      expect(getCaret(f.input('upper'))).toBe(upper.text.length)

      f.press('Enter')

      expect(f.preview).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    ['H', false, 'a', 0],
    ['M', false, 'b', 0],
    ['L', false, 'c', 0],
    ['d', true, 'c', 0],
    ['u', true, 'a', 0],
  ] as const)('moves the viewport caret with %s, Ctrl: %s', async (key, ctrlKey, expected, column) => {
    const f = await fixture({
      document: { roots: [node('a', 'Alpha'), node('b', 'Beta'), node('c', 'Gamma'), node('off', 'Offscreen')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    for (const [id, top] of [
      ['a', 10],
      ['b', 50],
      ['c', 90],
      ['off', -100],
    ] as const) {
      const input = f.input(id)
      vi.spyOn(input.parentElement!, 'getBoundingClientRect').mockReturnValue({ top, bottom: top + 30 } as DOMRect)
    }
    f.input('b').setSelectionRange(2, 2)

    f.press(key, { ctrlKey })

    expect(f.snapshot().location.selectedNodeId).toBe(expected)
    expect(f.snapshot().focus).toMatchObject({ nodeId: expected, cursor: column })
    expect(f.result.current.vimMode).toBe('normal')
  })

  it.each([
    ['H', 1, 'a'],
    ['H', 2, 'b'],
    ['H', 99, 'd'],
    ['L', 1, 'd'],
    ['L', 2, 'c'],
    ['L', 99, 'a'],
    ['M', 3, 'b'],
  ] as const)('%s with count %d selects %s among four fully visible rows', async (key, count, expected) => {
    const f = await fixture({
      document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C'), node('d', 'D')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    for (const [id, top] of [
      ['a', 10],
      ['b', 50],
      ['c', 90],
      ['d', 130],
    ] as const) {
      vi.spyOn(f.input(id).parentElement!, 'getBoundingClientRect').mockReturnValue({
        top,
        bottom: top + 30,
      } as DOMRect)
    }
    for (const digit of String(count)) f.press(digit)

    f.press(key)

    expect(f.snapshot().location.selectedNodeId).toBe(expected)
  })

  it('lands H on text before a destination image', async () => {
    const withImage = { ...image('  text'), id: 'a' }
    const f = await fixture({
      document: { roots: [withImage, node('b', 'B')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    for (const [id, top] of [
      ['a', 10],
      ['b', 50],
    ] as const) {
      vi.spyOn(f.input(id).parentElement!, 'getBoundingClientRect').mockReturnValue({
        top,
        bottom: top + 30,
      } as DOMRect)
    }

    f.press('H')

    expect(f.snapshot().location.selectedNodeId).toBe('a')
    expect(f.result.current.imageCaretNodeId).toBeUndefined()
    expect(getCaret(f.input('a'))).toBe(2)
  })

  it('lands H, M, and L on the first non-blank character of the destination', async () => {
    const f = await fixture({
      document: { roots: [node('a', '  indented'), node('b', '   '), node('c', 'plain')] },
      location: { currentParentId: null, selectedNodeId: 'c' },
    })
    for (const [id, top] of [
      ['a', 10],
      ['b', 50],
      ['c', 90],
    ] as const) {
      vi.spyOn(f.input(id).parentElement!, 'getBoundingClientRect').mockReturnValue({
        top,
        bottom: top + 30,
      } as DOMRect)
    }

    f.press('H')

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'a', cursor: 2 })

    f.press('M')

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'b', cursor: 0 })
  })

  it.each(['d', 'u'])('uses the visible edge when Ctrl+%s starts outside the viewport', async (key) => {
    const f = await fixture({
      document: { roots: [node('a', 'A'), node('b', 'B'), node('off', 'Off')] },
      location: { currentParentId: null, selectedNodeId: 'off' },
    })
    for (const [id, top] of [
      ['a', 10],
      ['b', 50],
      ['off', 2000],
    ] as const) {
      vi.spyOn(f.input(id).parentElement!, 'getBoundingClientRect').mockReturnValue({
        top,
        bottom: top + 30,
      } as DOMRect)
    }

    f.press(key, { ctrlKey: true })

    expect(f.snapshot().location.selectedNodeId).toBe(key === 'd' ? 'b' : 'a')
  })

  it.each([
    ['H', 'b'],
    ['M', 'c'],
    ['L', 'd'],
  ] as const)('%s skips rows that are only partly visible, so it never has to scroll', async (key, expected) => {
    const f = await fixture({
      document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C'), node('d', 'D'), node('e', 'E')] },
      location: { currentParentId: null, selectedNodeId: 'c' },
    })
    const bottom = globalThis.innerHeight
    for (const [id, top] of [
      ['a', -10],
      ['b', 30],
      ['c', 70],
      ['d', 110],
      ['e', bottom - 10],
    ] as const) {
      vi.spyOn(f.input(id).parentElement!, 'getBoundingClientRect').mockReturnValue({
        top,
        bottom: top + 30,
      } as DOMRect)
    }

    f.press(key)

    expect(f.snapshot().location.selectedNodeId).toBe(expected)
  })

  it('selects the only partly visible row when no row is fully visible', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'A'), node('b', 'B')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    vi.spyOn(f.input('a').parentElement!, 'getBoundingClientRect').mockReturnValue({ top: -10, bottom: 20 } as DOMRect)
    vi.spyOn(f.input('b').parentElement!, 'getBoundingClientRect').mockReturnValue({
      top: 2000,
      bottom: 2030,
    } as DOMRect)

    f.press('L')

    expect(f.snapshot().location.selectedNodeId).toBe('a')
  })

  it('leaves selection unchanged when no rows intersect the viewport', async () => {
    const f = await fixture()
    vi.spyOn(f.input().parentElement!, 'getBoundingClientRect').mockReturnValue({ top: 2000, bottom: 2030 } as DOMRect)
    const before = f.snapshot().focus

    f.press('H')

    expect(f.snapshot().focus).toBe(before)
  })

  it('moves whole-node Visual endpoints to the first and last sibling and keeps their range', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a'), node('b', 'b'), node('c', 'c')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })

    f.press('V')
    f.press('g')
    f.press('g')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'a' })

    f.press('G')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'c' })

    f.press('U')

    expect(f.result.current.selection).toBeUndefined()
    expect(f.snapshot().focus.nodeId).toBe('b')
  })

  it('shifts a whole-node Visual range with > and < while keeping mode, endpoints, direction, and register', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a'), node('b', 'b', [node('b1', 'b1')]), node('c', 'c'), node('d', 'd')] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('c', 0))
    f.press('V')
    f.press('k')

    expect(f.result.current.selection).toEqual({ anchorId: 'c', focusId: 'b' })

    f.press('>')

    expect(f.snapshot().document.roots.map((item) => [item.id, item.children.map((child) => child.id)])).toEqual([
      ['a', ['b', 'c']],
      ['d', []],
    ])
    expect(f.result.current.vimMode).toBe('visual-node')
    expect(f.result.current.selection).toEqual({ anchorId: 'c', focusId: 'b' })
    expect(f.snapshot().location.selectedNodeId).toBe('b')

    f.press('<')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(f.result.current.selection).toEqual({ anchorId: 'c', focusId: 'b' })

    act(() => f.store.undo())
    act(() => f.store.undo())

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])

    // The register still holds the earlier `yy` of `a`: neither shift replaced it.
    f.press('Escape')
    act(() => f.store.selectNode('d', 0))
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['a', 'b', 'c', 'd', 'a'])
  })

  it('applies a count to whole-node Visual > and changes nothing when the full count is impossible', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a', [node('a1', 'a1')]), node('b', 'b')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })

    f.press('V')
    const before = f.snapshot().document

    f.press('3')
    f.press('>')

    expect(f.snapshot().document).toBe(before)

    f.press('2')
    f.press('>')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a'])
    expect(f.node('a1').children.map((child) => child.id)).toEqual(['b'])
    expect(f.result.current.vimMode).toBe('visual-node')
  })

  it('deletes the node and the sibling subtrees reached by dj, d2j, and dk as one undo each', async () => {
    const f = await fixture({
      document: {
        roots: [node('a', 'a'), node('b', 'b', [node('b1', 'b1')]), node('c', 'c'), node('d', 'd'), node('e', 'e')],
      },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })

    f.press('d')
    f.press('j')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['c', 'd', 'e'])
    expect(f.snapshot().location.selectedNodeId).toBe('c')

    act(() => f.store.undo())

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(f.node('b').children.map((child) => child.id)).toEqual(['b1'])

    act(() => f.store.selectNode('b', 0))
    f.press('d')
    f.press('2')
    f.press('j')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'e'])

    act(() => f.store.undo())
    act(() => f.store.selectNode('c', 0))
    f.press('d')
    f.press('k')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'd', 'e'])

    // The removed forest is the register, in ascending order, with the folded descendants.
    act(() => f.store.selectNode('e', 0))
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['a', 'd', 'e', 'b', 'c'])
    expect(f.snapshot().document.roots[3]!.children.map((child) => child.text)).toEqual(['b1'])
  })

  it('clamps vertical operators at the first and last sibling and ignores the current-parent heading', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a', [node('a1', 'a1'), node('a2', 'a2')]), node('b', 'b')] },
      location: { currentParentId: 'a', selectedNodeId: 'a2' },
    })

    f.press('d')
    f.press('9')
    f.press('k')

    expect(f.node('a').children).toEqual([])

    act(() => f.store.undo())
    act(() => f.store.selectNode('a', 0))
    const before = f.snapshot().document

    f.press('d')
    f.press('j')
    f.press('y')
    f.press('j')
    f.press('c')
    f.press('j')

    expect(f.snapshot().document).toBe(before)
    expect(f.result.current.vimMode).toBe('normal')

    // At the last sibling, `dj` covers only that node.
    act(() => f.store.selectNode('a2', 0))
    f.press('d')
    f.press('j')

    expect(f.node('a').children.map((child) => child.id)).toEqual(['a1'])
  })

  it('yanks with yj without changing the document and replaces the range with one empty node on cj', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a'), node('b', 'b'), node('c', 'c')] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })
    const before = f.snapshot().document

    f.press('y')
    f.press('j')

    expect(f.snapshot().document).toBe(before)

    act(() => f.store.selectNode('c', 0))
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['a', 'b', 'c', 'a', 'b'])

    act(() => f.store.undo())
    act(() => f.store.selectNode('b', 0))
    f.press('c')
    f.press('k')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['', 'c'])
    expect(f.result.current.vimMode).toBe('insert')
    expect(f.snapshot().location.selectedNodeId).toBe(f.snapshot().document.roots[0]!.id)
  })

  it('extends whole-node Visual by a count with j and k and keeps the direction', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a'), node('b', 'b'), node('c', 'c'), node('d', 'd'), node('e', 'e')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })

    f.press('V')
    f.press('2')
    f.press('j')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'd' })

    f.press('9')
    f.press('k')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'a' })

    f.press('3')
    f.press('j')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'd' })

    f.press('9')
    f.press('j')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'e' })
    expect(f.result.current.vimMode).toBe('visual-node')
  })

  it('moves the current subtree for character Visual > and keeps the character selection', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a'), node('b', 'one two')] } })

    act(() => f.store.selectNode('b', 0))
    const input = f.input('b')
    input.setSelectionRange(0, 0)

    f.press('v')
    f.press('l')
    f.press('l')

    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(3)

    f.press('>')

    expect(f.node('a').children.map((child) => child.id)).toEqual(['b'])
    expect(f.result.current.vimMode).toBe('visual')
    expect(f.snapshot().location.selectedNodeId).toBe('b')
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3])

    f.press('<')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b'])
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3])
  })

  it('leaves character Visual untouched when the current node cannot move', async () => {
    const f = await fixture({ document: { roots: [node('a', 'one two')] } })
    const input = f.input('a')
    input.setSelectionRange(0, 0)

    f.press('v')
    f.press('l')
    const before = f.snapshot()

    f.press('>')
    f.press('<')

    expect(f.snapshot()).toBe(before)
    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2])
  })

  it.each(['o', 'O'] as const)('repeats sibling opening with %s and captured text', async (key) => {
    const f = await fixture({ document: { roots: [node('a', 'A')] } })

    f.press(key)
    f.type('New')
    f.press('Escape')
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(
      key === 'o' ? ['A', 'New', 'New'] : ['New', 'New', 'A'],
    )

    act(() => f.store.undo())

    expect(f.snapshot().document.roots).toHaveLength(2)
  })

  it('repeats subtree and forest puts with fresh identities and repeats structural deletion', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    f.press('p')
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'B', 'C'])
    expect(new Set(f.snapshot().document.roots.map((item) => item.id)).size).toBe(5)

    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('j')
    f.press('y')
    f.press('p')
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'B', 'C', 'B', 'B', 'C', 'C'])

    f.press('d')
    f.press('d')
    f.press('.')

    expect(f.snapshot().document.roots).toHaveLength(7)
  })

  it('does not repeat a whole-node mutation when its sibling span is unavailable', async () => {
    const f = await fixture({ document: { roots: [node('a', 'alpha'), node('b', 'beta'), node('c', 'gamma')] } })

    f.press('V')
    f.press('j')
    f.press('U')

    expect(f.node('a').text).toBe('ALPHA')
    expect(f.node('b').text).toBe('BETA')

    act(() => f.store.selectNode('c', 0))
    const before = f.snapshot().document

    f.press('.')

    expect(f.snapshot().document).toBe(before)
  })

  it('replays a reverse Visual shift with its original span and stops at the first impossible level', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C'), node('d', 'D')] } })

    act(() => f.store.selectNode('c', 0))
    f.press('V')
    f.press('k')
    f.press('>')

    expect(f.node('a').children.map((item) => item.id)).toEqual(['b', 'c'])

    f.press('Escape')
    f.press('u')
    act(() => f.store.selectNode('b', 0))
    const shift = vi.spyOn(f.store, 'shiftNodeVisual')

    f.press('3')
    f.press('.')

    expect(f.node('a').children.map((item) => item.id)).toEqual(['b', 'c'])
    expect(shift).toHaveBeenCalledTimes(2)
    expect(f.result.current.vimMode).toBe('normal')

    f.press('u')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('replays a clamped gJ join span and stops before a partial join', async () => {
    const f = await fixture({
      document: { roots: [node('a', ' A '), node('b', ' B '), node('c', ' C '), node('d', ' D ')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })

    f.press('9')
    f.press('g')
    f.press('J')
    f.press('u')
    act(() => f.store.selectNode('a', 0))
    f.press('3')
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual([' A  B  C ', ' D '])

    f.press('u')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('ignores gp and gP in whole-node Visual mode and consumes their counts', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B', [node('c', 'Child')])] } })
    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    const before = f.snapshot()

    for (const key of ['p', 'P']) {
      f.press('3')
      f.press('g')
      if (key === 'P') f.press('Shift', { shiftKey: true })
      f.press(key, { shiftKey: key === 'P' })

      expect(f.snapshot().document).toBe(before.document)
      expect(f.snapshot().location).toEqual(before.location)
      expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'b' })
    }

    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A'])
  })

  it.each(['p', 'P', 'gp', 'gP'])('replays the original counted subtree %s in one history entry', async (key) => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('2')
    for (const part of key) f.press(part)

    expect(f.snapshot().document.roots).toHaveLength(4)

    // Change the register without replacing the saved put.
    act(() => f.store.selectNode('b', 0))
    f.press('y')
    f.press('y')
    f.press('.')

    expect(f.snapshot().document.roots).toHaveLength(6)
    expect(f.snapshot().document.roots.filter((item) => item.text === 'A')).toHaveLength(5)
    expect(new Set(f.snapshot().document.roots.map((item) => item.id)).size).toBe(6)

    f.press('u')

    expect(f.snapshot().document.roots).toHaveLength(4)
  })

  it('replays counted dd with the original clamped span and exchanges the complete removed forest', async () => {
    const f = await fixture({ document: { roots: ['a', 'b', 'c', 'd', 'e'].map((id) => node(id, id)) } })

    f.press('2')
    f.press('d')
    f.press('d')
    f.press('3')
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['e'])

    f.press('u')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['c', 'd', 'e'])

    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['c', 'c', 'd', 'd', 'e'])
  })

  // @requirement PRODUCT.md §20.2.22
  it('copies each dot repeat of dd as the dd it repeats', async () => {
    const picture = { id: 'image', mimeType: 'image/png' } as const
    const f = await fixture({
      document: {
        roots: [
          node('a', 'A'),
          node('b', 'B'),
          { ...node('c', ''), attachment: picture },
          node('d', 'D'),
          node('e', 'E'),
        ],
      },
    })

    f.press('d')
    f.press('d')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'A' })

    f.press('.')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'B' })

    // The caret on a textless image row is on its image, so that repetition copies the image.
    f.press('.')

    expect(f.clipboard.content).toEqual({ kind: 'image', attachmentId: 'image' })

    // Each repetition of a counted dot is one deletion; the clipboard holds the last one.
    f.press('2')
    f.press('.')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'E' })
    expect(f.snapshot().document.roots.map((item) => item.text)).not.toContain('D')
  })

  it('keeps a case descriptor through yank, motion, unchanged case, and a rejected join', async () => {
    const f = await fixture({ document: { roots: [node('a', 'one two'), node('b', 'THREE four')] } })

    f.press('0')
    f.press('g')
    f.press('U')
    f.press('w')
    act(() => f.store.selectNode('b', 0))
    f.press('0')
    f.press('g')
    f.press('U')
    f.press('w')
    f.press('Y')
    f.press('g')
    f.press('J')
    f.press('w')
    f.press('.')

    expect(f.node('b').text).toBe('THREE FOUR')
  })

  it.each(['p', 'P'])(
    'replays character Visual %s with captured incoming text after a register exchange',
    async (key) => {
      const f = await fixture({ document: { roots: [node('a', 'red'), node('b', 'blue'), node('c', 'grey')] } })

      f.press('0')
      f.press('Y')
      act(() => f.store.selectNode('b', 0))
      f.press('0')
      f.press('v')
      f.press('$')
      f.press('2')
      f.press(key)

      expect(f.node('b').text).toBe('redred')

      act(() => f.store.selectNode('c', 0))
      f.press('0')
      f.press('Y')
      f.press('.')

      expect(f.node('c').text).toBe('redred')
      expect(f.result.current.vimMode).toBe('normal')

      f.press('u')

      expect(f.node('c').text).toBe('grey')
    },
  )

  it('replays a character Visual shift with its original level count and keeps the caret on an image', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A', [node('x', 'X')]), image('ab')] } })

    act(() => f.store.selectNode('node', 1))
    f.press('v')
    f.press('2')
    f.press('>')

    expect(f.node('x').children[0]?.id).toBe('node')

    f.press('Escape')
    f.press('u')
    act(() => f.store.selectNode('node', 0))
    f.press('$')
    f.press('l')
    f.press('.')

    expect(f.node('x').children[0]?.id).toBe('node')
    expect(f.result.current.imageCaretNodeId).toBe('node')
    expect(getCaret(f.input())).toBe(2)
  })

  it('replays a reverse Visual join span after undo and rejects multiple attachments atomically', async () => {
    const attachment = { id: 'image', mimeType: 'image/png' as const }
    const f = await fixture({
      document: {
        roots: [
          node('a', 'a'),
          node('b', 'b'),
          node('c', 'c'),
          { ...node('d', 'd'), attachment },
          { ...node('e', 'e'), attachment },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'c' },
    })

    f.press('V')
    f.press('k')
    f.press('g')
    f.press('J')
    f.press('u')
    act(() => f.store.selectNode('d', 0))
    const before = f.snapshot()
    const join = vi.spyOn(f.store, 'joinNodes')

    f.press('3')
    f.press('.')

    expect(join).toHaveBeenCalledTimes(1)
    expect(f.snapshot().document).toBe(before.document)
    expect(f.snapshot().focus).toBe(before.focus)
    expect(f.snapshot().operationError).toBe('Cannot join nodes that both have attachments')

    act(() => f.store.selectNode('a', 0))
    f.press('.')

    expect(f.node('a').text).toBe('ab')
  })

  it('keeps captured incoming node content for Visual p replay after the register exchange', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'A', [node('a1', 'child')]), node('b', 'B'), node('c', 'C')] },
    })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('2')
    f.press('p')
    act(() => f.store.selectNode('c', 0))
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'A', 'A'])
    expect(f.snapshot().document.roots.every((item) => item.children[0]?.text === 'child')).toBe(true)

    f.press('u')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'C'])
  })

  it('stops a repeated put on ancestry rejection without changing focus, register, or history', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A', [node('child', 'child')]), node('b', 'B')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('p')
    f.press('u')
    act(() => {
      f.store.selectNode('a', 0)
      f.store.enter()
    })
    const before = f.snapshot()
    const paste = vi.spyOn(f.store, 'pasteNodeForest')

    f.press('3')
    f.press('.')

    expect(paste).toHaveBeenCalledTimes(1)
    expect(f.snapshot().document).toBe(before.document)
    expect(f.snapshot().focus).toBe(before.focus)
    expect(f.snapshot().operationError).toBe('Cannot paste a node into one of its descendants.')

    // Returning to the root makes the same descriptor valid; the failed attempt did not replace it.
    act(() => f.store.leave())
    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'B', 'A'])
  })

  it('stops shift replay at the depth limit with no partial iteration or new focus', async () => {
    let branch = node('deep-parent', 'deep', [node('x', 'X'), node('y', 'Y')])
    for (let level = 18; level > 0; level -= 1) branch = node(`level${level}`, 'level', [branch])
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), branch] } })

    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('>')
    f.press('Escape')
    f.press('u')
    act(() => {
      f.store.selectNode('deep-parent', 0)
      f.store.enter()
      f.store.selectNode('y', 0)
    })
    const before = f.snapshot()
    const shift = vi.spyOn(f.store, 'shiftNodeVisual')

    f.press('3')
    f.press('.')

    expect(shift).toHaveBeenCalledTimes(1)
    expect(f.snapshot().document).toBe(before.document)
    expect(f.snapshot().focus).toBe(before.focus)
    expect(f.snapshot().operationError).toBe(MAX_DOCUMENT_DEPTH_ERROR)
  })

  it('replays an outward shift from the displayed location and ignores the parent heading', async () => {
    const f = await fixture({
      document: { roots: [node('parent', 'Parent', [node('a', 'A'), node('b', 'B')]), node('tail', 'Tail')] },
      location: { currentParentId: 'parent', selectedNodeId: 'a' },
    })

    f.press('V')
    f.press('j')
    f.press('<')
    f.press('Escape')
    f.press('u')
    act(() => f.store.selectNode('parent', 0))
    const before = f.snapshot()

    f.press('.')

    expect(f.snapshot()).toBe(before)

    act(() => f.store.selectNode('a', 0))
    f.press('.')

    expect(f.snapshot().location.currentParentId).toBeNull()
    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['parent', 'a', 'b', 'tail'])
    expect(f.snapshot().location.selectedNodeId).toBe('a')

    f.press('u')

    expect(f.node('parent').children.map((item) => item.id)).toEqual(['a', 'b'])
  })

  it('replays the count and post-put destination of a captured multi-node forest', async () => {
    const f = await fixture({ document: { roots: ['a', 'b', 'c'].map((id) => node(id, id)) } })

    f.press('2')
    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('c', 0))
    f.press('2')
    f.press('g')
    f.press('P')

    expect(f.snapshot().location.selectedNodeId).toBe('c')

    f.press('y')
    f.press('y')
    f.press('2')
    f.press('.')

    expect(f.snapshot().location.selectedNodeId).toBe('c')
    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual([
      'a',
      'b',
      ...Array.from({ length: 6 }, () => ['a', 'b']).flat(),
      'c',
    ])

    f.press('u')

    expect(f.snapshot().document.roots).toHaveLength(11)

    f.press('u')

    expect(f.snapshot().document.roots).toHaveLength(7)
  })

  it('stops repeated child opening at the depth limit and keeps its captured text', async () => {
    let root = node('heading', 'heading')
    for (let level = 18; level > 0; level -= 1) root = node(`parent${level}`, 'parent', [root])
    const f = await fixture({
      document: { roots: [root] },
      location: { currentParentId: 'heading', selectedNodeId: 'heading' },
    })

    f.press('o')
    f.type('captured')
    f.press('Escape')
    const before = f.snapshot()
    const open = vi.spyOn(f.store, 'createChildWithText')

    f.press('3')
    f.press('.')

    expect(open).toHaveBeenCalledTimes(1)
    expect(f.snapshot().document).toBe(before.document)
    expect(f.snapshot().focus).toBe(before.focus)
    expect(f.snapshot().operationError).toBe(MAX_DOCUMENT_DEPTH_ERROR)

    f.press('u')
    act(() => f.store.selectNode('heading', 0))
    f.press('.')

    expect(f.node().text).toBe('captured')
  })

  it('extends the range instead of joining after an arrow cancels whole-node Visual g', async () => {
    const roots = Array.from({ length: 13 }, (_, index) => node(String(index), `Node ${index}`))
    const f = await fixture({ document: { roots } })

    f.press('V')
    f.press('j')
    f.press('g')
    f.press('ArrowRight')
    f.press('Shift', { shiftKey: true })
    f.press('J', { shiftKey: true })

    expect(f.snapshot().document.roots).toEqual(roots)
    expect(f.result.current.selection).toEqual({ anchorId: '0', focusId: '11' })
    expect(f.result.current.vimMode).toBe('visual-node')
  })

  it('joins a whole-node Visual range with gJ and returns to Normal mode', async () => {
    const f = await fixture({ document: { roots: [node('a', 'alpha '), node('b', ' beta'), node('c', 'gamma')] } })

    f.press('V')
    f.press('j')
    f.press('g')
    f.press('Shift', { shiftKey: true })
    f.press('J', { shiftKey: true })

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['alpha  beta', 'gamma'])
    expect(f.result.current.vimMode).toBe('normal')
    expect(f.snapshot().location.selectedNodeId).toBe('a')
    expect(f.snapshot().focus).toMatchObject({ nodeId: 'a', cursor: 6 })

    f.press('u')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['alpha ', ' beta', 'gamma'])

    // After the undo, the same range joins without touching its whitespace for gJ.
    f.press('V')
    f.press('j')
    f.press('g')
    f.press('J')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['alpha  beta', 'gamma'])
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('keeps whole-node Visual active when a one-node range cannot join or two attachments conflict', async () => {
    const image = { id: 'image', mimeType: 'image/png' as const }
    const f = await fixture({
      document: {
        roots: [
          { ...node('a', 'A'), attachment: image },
          { ...node('b', 'B'), attachment: image },
        ],
      },
    })
    const before = f.snapshot().document

    f.press('V')
    f.press('g')
    f.press('J')

    expect(f.result.current.vimMode).toBe('visual-node')

    f.press('j')
    f.press('g')
    f.press('J')

    expect(f.result.current.vimMode).toBe('visual-node')
    expect(f.snapshot().document).toBe(before)
    expect(f.snapshot().operationError).toBe('Cannot join nodes that both have attachments')
  })

  it('keeps whole-node Visual active when an empty register cannot replace the range', async () => {
    const f = await fixture()
    const before = f.snapshot().document

    f.press('V')
    f.press('p')

    expect(f.result.current.vimMode).toBe('visual-node')
    expect(f.snapshot().document).toBe(before)
  })

  it('uses boundary motions and folds through the real store', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A', [node('child', 'Child')]), node('b', 'B')] } })

    f.press('G')

    expect(f.snapshot().location.selectedNodeId).toBe('b')

    f.press('g')
    f.press('g')

    expect(f.snapshot().location.selectedNodeId).toBe('a')

    f.press('z')
    f.press('o')

    expect(f.store.getVisibleRows().map((row) => row.node.id)).toEqual(['a', 'child', 'b'])

    f.press('z')
    f.press('c')

    expect(f.store.getVisibleRows().map((row) => row.node.id)).toEqual(['a', 'b'])
  })

  it('uses visible rows for counted Vim boundaries and the heading for gg without editing the document', async () => {
    const grandchild = node('grand', '  Grand')
    const parent = node('parent', ' Parent', [node('a', 'Alpha', [grandchild]), node('b', ' Beta')])
    const f = await fixture({
      document: { roots: [parent] },
      location: { currentParentId: 'parent', selectedNodeId: 'parent' },
    })
    const before = f.snapshot().document
    act(() => f.store.toggleExpansion('a'))

    f.press('G')

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'b', cursor: 1 })

    f.press('2')
    f.press('g')
    f.press('g')

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'grand', cursor: 2 })

    f.press('9')
    f.press('G')

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'b', cursor: 1 })

    f.press('g')
    f.press('g')

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'parent', cursor: 1 })
    expect(f.snapshot().document).toBe(before)
  })

  it('uses current text and caret for contenteditable input and focus', async () => {
    const f = await fixture({ document: { roots: [node('a', 'Alpha'), node('b', 'Beta')] }, mode: 'insert' })
    const input = document.createElement('div')
    input.contentEditable = 'true'
    input.tabIndex = 0
    input.textContent = 'Beta'
    document.body.append(input)

    f.bindings('b').inputRef(input)
    setCaret(input, 2)
    act(() => f.bindings('b').onFocus({ currentTarget: input } as never))

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'b', cursor: 2 })
    expect(document.activeElement).toBe(input)
    expect(getCaret(input)).toBe(2)

    input.textContent = 'Beta!'

    setCaret(input, 5)
    act(() => f.bindings('b').onContentInput({ currentTarget: input } as never))

    expect(f.node('b').text).toBe('Beta!')
    expect(getCaret(input)).toBe(5)

    act(() => f.result.current.setVimMode('normal'))

    expect(getCaret(input)).toBe(4)
  })

  it('groups edits before native Cut separately from the following edit', async () => {
    const f = await fixture({ mode: 'insert' })

    f.type('helloX')
    f.input().setSelectionRange(5, 6)
    act(() => f.bindings().onCut({ currentTarget: f.input() } as never))
    f.type('hello')
    act(() => f.store.undo())

    expect(f.node().text).toBe('helloX')
  })

  // @requirement PRODUCT.md §10
  it('keeps typing in one undo step across a native Cut that has nothing selected', async () => {
    const f = await fixture({ mode: 'insert' })
    const initial = f.node().text

    f.type('hello')
    act(() => f.bindings().onCut({ currentTarget: f.input() } as never))
    f.type('helloX')
    f.type('helloXY')
    act(() => f.store.undo())

    expect(f.node().text).toBe(initial)
  })

  it.each(['normal', 'insert'] as const)(
    'updates pointer image state only when mouse-up is in %s mode',
    async (mode) => {
      const f = await fixture({ document: { roots: [image()] }, mode })
      f.input().setSelectionRange(2, 2)

      act(() => f.bindings().onMouseUp({ currentTarget: f.input() } as never))

      expect(f.result.current.imageCaretNodeId).toBe(mode === 'normal' ? 'node' : undefined)
    },
  )

  it.each(['menu', 'paste'])('reports asynchronous %s failures through the store', async (path) => {
    const error = new Error('test failure')
    const f = await fixture({
      services: {
        readClipboard: async () => {
          throw error
        },
      },
    })

    await act(async () => {
      if (path === 'menu') {
        window.treeApi = {
          showEditorContextMenu: async () => {
            throw error
          },
        } as unknown as Window['treeApi']
        f.bindings().onContextMenu({
          currentTarget: f.input(),
          clientX: 1,
          clientY: 2,
          preventDefault: () => undefined,
        } as never)
      } else f.bindings().onPaste({ currentTarget: f.input(), preventDefault: () => undefined } as never)
    })

    expect(f.snapshot().operationError).toBe('test failure')
    expect(f.node().text).toBe('hello')
  })

  // @requirement PRODUCT.md §16.2
  it.each([
    ['node', 'Escape', '3', 'XXX'],
    ['node', 'blur', '3', 'X'],
    ['peer', 'Escape', '3', 'XXX'],
    ['peer', 'blur', '3', 'X'],
    ['peer', 'Escape', '999999999999', 'X'],
  ])('recovers a Replace on %s first ended by %s with count %s', async (target, firstFinish, count, repeatedText) => {
    let shouldFail = true
    const save = vi.fn(async () => {
      if (shouldFail) throw new Error('save failure')
    })
    const f = await fixture({
      document: { roots: [node('node', 'hello'), node('peer', 'another node')] },
      services: { save },
    })
    const element = f.input()
    save.mockClear()
    element.setSelectionRange(0, 0)
    f.press('x')
    expect(f.node().text).toBe('ello')
    for (let attempt = 1; attempt <= 2; attempt++) {
      await act(async () => vi.runOnlyPendingTimersAsync())
      expect(save).toHaveBeenCalledTimes(attempt)
    }
    for (const digit of count) f.press(digit)
    f.press('R')
    f.press('X')
    expect(element.value).toBe('Xllo')
    await act(async () => vi.runOnlyPendingTimersAsync())
    expect(f.snapshot().persistenceLocked).toBe(true)

    f.press('Q')
    expect(element.value).toBe('Xllo')
    if (firstFinish === 'blur') act(() => f.bindings().onBlur())
    f.press('Escape')

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.bindings().readReplaceDraft?.()).toBe('Xllo')
    expect(f.node().text).toBe('ello')

    f.press('R')
    expect(f.result.current.vimMode).toBe('normal')
    act(() => f.bindings().onBlur())

    expect(f.bindings().readReplaceDraft?.()).toBe('Xllo')
    await expect(act(async () => f.store.flushPersistence())).rejects.toThrow('save failure')
    expect(f.bindings().readReplaceDraft?.()).toBe('Xllo')

    const destination = f.input(target)
    act(() => f.store.selectNode(target, 0))
    expect(f.result.current.readEditorCaret()).toBe(0)

    const unlockedTexts: string[] = []
    const unsubscribe = f.store.subscribe(() => {
      if (!f.snapshot().persistenceLocked) unlockedTexts.push(f.node('node').text)
    })
    shouldFail = false
    await act(async () => f.store.flushPersistence())
    unsubscribe()

    const recoveredText = repeatedText + 'ello'.slice(repeatedText.length)
    expect(unlockedTexts[0]).toBe(recoveredText)
    expect(f.snapshot().persistenceLocked).toBeUndefined()
    expect(f.result.current.vimMode).toBe('normal')
    expect(f.node('node').text).toBe(recoveredText)
    expect(f.bindings('node').readReplaceDraft?.()).toBeUndefined()
    expect(f.snapshot().location.selectedNodeId).toBe(target)
    expect(f.result.current.readEditorCaret()).toBe(0)
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ document: f.snapshot().document }))

    destination.setSelectionRange(1, 1)
    f.press('.')

    const beforeRepeat = target === 'node' ? recoveredText : 'another node'
    expect(f.node(target).text).toBe(beforeRepeat[0] + repeatedText + beforeRepeat.slice(1 + repeatedText.length))
  })

  it('ignores context menus while persistence is locked', async () => {
    const f = await fixture({
      services: {
        save: async () => {
          throw new Error('save failure')
        },
      },
    })
    const showEditorContextMenu = vi.fn(async () => null)
    window.treeApi = { showEditorContextMenu } as unknown as Window['treeApi']

    f.type('changed')
    for (let attempt = 0; attempt < 3; attempt += 1)
      await act(async () => {
        try {
          await f.store.flushPersistence()
        } catch {
          /* Expected injected save failure. */
        }
      })

    expect(f.snapshot().persistenceLocked).toBe(true)

    const preventDefault = vi.fn()

    act(() => f.bindings().onContextMenu({ currentTarget: f.input(), preventDefault } as never))

    expect(preventDefault).not.toHaveBeenCalled()
    expect(showEditorContextMenu).not.toHaveBeenCalled()
    expect(f.bindings().disabled).toBe(true)
  })

  it('tracks whole-node Visual endpoints and routes a sibling-range yank to a later put', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B')] } })

    f.press('V')

    expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'a' })

    f.press('j')

    expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'b' })
    expect(f.snapshot().location.selectedNodeId).toBe('b')

    f.press('y')

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'A\nB' })

    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'B', 'A', 'B'])
    expect(new Set(f.snapshot().document.roots.map((item) => item.id)).size).toBe(4)

    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('k')
    f.press('o')

    expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'b' })

    f.press('c')

    expect(f.result.current.vimMode).toBe('insert')

    f.type('Changed')
    f.press('Escape')
    const changedId = f.node().id

    act(() => f.store.selectNode(f.snapshot().document.roots[1]!.id, 0))
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['Changed', 'Changed'])
    expect(f.snapshot().document.roots[0]!.id).toBe(changedId)

    act(() => f.store.enter())
    f.press('V')

    expect(f.result.current.vimMode).toBe('normal')
  })

  it('copies reverse whole-node Visual ranges with empty entries and indented descendants', async () => {
    const a = node('a', 'A', [node('child', 'Excluded')])
    const b = node('b', '')
    const c = { ...node('c', ''), attachment: { id: 'image', mimeType: 'image/png' as const } }
    const d = node('d', 'D')
    const f = await fixture({
      document: { roots: [a, b, c, d] },
      location: { currentParentId: null, selectedNodeId: 'd' },
    })

    f.press('V')
    f.press('3')
    f.press('k')
    f.press('y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'A\n    Excluded\n\n\nD' })
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('uses text priority for one Visual node and otherwise copies its image or preserves the clipboard', async () => {
    const f = await fixture({ document: { roots: [image('Text')] } })

    f.press('j')
    f.press('V')
    f.press('y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'Text' })

    const imageOnly = await fixture({ document: { roots: [image('')] } })

    imageOnly.press('V')
    imageOnly.press('y')

    expect(imageOnly.clipboard.content).toEqual({ kind: 'image', attachmentId: 'image' })

    const empty = await fixture({ document: { roots: [node('empty', '')] } })

    empty.press('V')
    empty.press('y')

    expect(empty.clipboard.content).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.22
  it('exports vertical-operator and operator yanks, but not text deletes, to the system clipboard', async () => {
    const f = await fixture({ document: { roots: [node('a', 'ABC DEF'), node('b', 'B', [node('b1', 'B1')])] } })

    f.press('y')
    f.press('j')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'ABC DEF\nB\n    B1' })

    f.press('0')
    f.press('y')
    f.press('w')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'ABC ' })

    f.press('v')
    f.press('l')
    f.press('d')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'ABC ' })
    expect(f.node().text).toBe('C DEF')
  })

  it('resyncs the image caret after a whole-node Visual command keeps the same node selected', async () => {
    const f = await fixture({ document: { roots: [image('AB')] } })
    f.input().setSelectionRange(1, 1)

    f.press('l')

    expect(f.result.current.imageCaretNodeId).toBe('node')

    f.press('V')
    f.press('u')

    expect(f.node().text).toBe('ab')
    expect(f.snapshot().focus).toMatchObject({ nodeId: 'node', cursor: 0 })
    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.imageCaretNodeId).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.23
  it.each(['text-start', 'text-middle', 'text-final', 'empty', 'image', 'image-only'] as const)(
    'preserves %s caret and return state across repeated clamped Visual Node motions',
    async (kind) => {
      const attached = kind === 'image' || kind === 'image-only'
      const text = kind === 'empty' || kind === 'image-only' ? '' : 'abcd'
      const f = await fixture({ document: { roots: [attached ? image(text) : node('node', text)] } })
      const cursor = kind === 'text-start' || text === '' ? 0 : kind === 'text-final' ? 3 : 1
      f.input().focus()
      f.input().setSelectionRange(cursor, cursor)
      if (kind === 'image') f.press('j')
      if (kind === 'image-only') f.press('h')
      f.press('V')
      const before = f.snapshot()
      const selection = f.result.current.selection
      const caret = [f.input().selectionStart, f.input().selectionEnd]
      const authority = f.result.current.vimTextCommandState.getCaretState!('node', cursor, attached)
      for (const keys of [['j'], ['k'], ['9', '9', 'j'], ['9', '9', 'k'], ['g', 'g'], ['G']]) {
        for (const key of keys) f.press(key)

        expect(f.snapshot()).toBe(before)
        expect(f.result.current.selection).toBe(selection)
        expect(f.result.current.vimMode).toBe('visual-node')
        expect([f.input().selectionStart, f.input().selectionEnd]).toEqual(caret)
        expect(f.result.current.imageCaretNodeId).toBe(attached ? 'node' : undefined)
        expect(f.result.current.vimTextCommandState.getCaretState!('node', cursor, attached)).toEqual(authority)
      }
      f.press('Escape')
      if (kind === 'image') {
        f.press('k')

        expect(f.input().selectionStart).toBe(1)
        expect(f.result.current.imageCaretNodeId).toBeUndefined()
      }
    },
  )

  it('keeps a non-final image return position across commands without a new focus intent', async () => {
    const f = await fixture({ document: { roots: [image('abcd')] } })
    f.input().setSelectionRange(1, 1)

    f.press('j')

    expect(f.result.current.imageCaretNodeId).toBe('node')

    const focus = f.snapshot().focus

    f.press('u')
    f.press('r', { ctrlKey: true })
    f.press('o', { ctrlKey: true })
    f.press('V')
    f.press('Escape')

    expect(f.snapshot().focus).toEqual(focus)
    expect(f.result.current.imageCaretNodeId).toBe('node')

    f.press('k')

    expect(f.input().selectionStart).toBe(1)
    expect(f.result.current.imageCaretNodeId).toBeUndefined()

    f.press('j')
    act(() => f.store.selectNode('node', 0))
    f.press('u')

    expect(f.result.current.imageCaretNodeId).toBeUndefined()
  })

  it('keeps an explicit image destination when a child-to-parent motion creates a focus intent', async () => {
    const parent = { ...image('Parent'), id: 'parent', children: [node('child', 'child')] }
    const f = await fixture({
      document: { roots: [parent] },
      location: { currentParentId: 'parent', selectedNodeId: 'child' },
    })

    f.press('k')

    expect(f.snapshot().location).toEqual({ currentParentId: 'parent', selectedNodeId: 'parent' })
    expect(f.snapshot().focus).toMatchObject({ nodeId: 'parent', cursor: 'child'.length })
    expect(f.result.current.imageCaretNodeId).toBe('parent')
  })

  it('captures opened child text for structural dot repeat after Escape', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'A')] },
      location: { currentParentId: 'a', selectedNodeId: 'a' },
    })
    f.input('a')

    f.press('o')
    const childId = f.node().id

    expect(f.result.current.vimMode).toBe('insert')

    act(() => f.bindings('a').onBlur())
    f.type('Opened')
    f.press('Escape')
    f.press('.')

    expect(f.node('a').children.map((item) => item.text)).toEqual(['Opened'])
    expect(f.node(childId).children.map((item) => item.text)).toEqual(['Opened'])
    expect(f.node().id).not.toBe(childId)
  })

  // @requirement PRODUCT.md §20.2.19
  it.each(['a', 'b'])('discards structural recording when a pointer click lands on %s', async (targetId) => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'bee')] } })
    f.input('a')

    f.press('o')
    const openedId = f.node().id

    f.type('Opened', openedId)
    act(() => f.bindings(targetId).onMouseDown({ currentTarget: f.input(targetId), button: 0 } as never))
    act(() => f.bindings(openedId).onBlur())
    f.press('Escape', {}, targetId)
    act(() => f.store.selectNode('a', 0))
    f.press('.')
    const texts = f.snapshot().document.roots.map((item) => item.text)

    expect(texts.filter((text) => text === 'Opened').length).toBe(1)
    expect(texts.filter((text) => text === 'bee').length).toBe(1)
  })

  // @requirement PRODUCT.md §20.2.19
  it('discards structural recording after a same-node pointer interruption without blur', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A')] } })

    f.press('o')
    const openedId = f.node().id

    f.type('Opened', openedId)
    act(() => f.bindings(openedId).onMouseDown({ currentTarget: f.input(openedId), button: 0 } as never))
    f.press('Escape')
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'Opened'])
  })

  // @requirement PRODUCT.md §20.2.19
  it.each(['o', 'O', 'c', 's'])(
    'preserves the previous repeat after a pointer interrupts structural %s',
    async (command) => {
      const f = await fixture({ document: { roots: [node('a', 'ABC'), node('b', 'bee')] } })
      f.input('a').setSelectionRange(0, 0)

      f.press('x')
      if (command === 'c' || command === 's') f.press('V')

      f.press(command)
      const createdId = f.node().id

      f.type('Opened')
      act(() => f.bindings(createdId).onMouseDown({ currentTarget: f.input(createdId), button: 0 } as never))
      f.press('Escape')
      f.input(createdId).setSelectionRange(0, 0)
      const roots = f.snapshot().document.roots.length

      f.press('.')

      expect(f.node(createdId).text).toBe('pened')
      expect(f.snapshot().document.roots).toHaveLength(roots)
      expect(f.node('b').text).toBe('bee')
    },
  )

  // @requirement PRODUCT.md §20.2.19
  it.each(['a', 'x', 'v'])('keeps the previous repeat after Cmd+%s interrupts structural Insert', async (key) => {
    const f = await fixture({ document: { roots: [node('a', 'ABC')] } })
    f.input('a').setSelectionRange(0, 0)

    f.press('x')

    expect(f.node('a').text).toBe('BC')

    f.press('o')
    f.type('Opened')
    f.input().setSelectionRange(0, 2)

    f.press(key, { metaKey: true })

    expect(f.result.current.vimMode).toBe('insert')

    f.press('Escape')
    act(() => f.store.selectNode('a', 0))
    f.press('.')

    expect(f.node('a').text).toBe('C')
    expect(f.snapshot().document.roots).toHaveLength(2)
  })

  it.each(['blur', 'pointer'])('does not record a plain Insert session finished by %s', async (finish) => {
    const f = await fixture({ document: { roots: [node('a', 'a')] } })

    f.press('i')
    f.type('aX')
    if (finish === 'blur') act(() => f.bindings().onBlur())
    else act(() => f.bindings().onMouseDown({ currentTarget: f.input(), button: 0 } as never))

    expect(f.result.current.vimMode).toBe('insert')

    f.press('Escape')
    f.press('.')

    // The interrupted session is discarded, so `.` does not insert a second X.
    expect(f.node('a').text).toBe('aX')
  })

  it('replays a completed Insert session at another node caret', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a'), node('b', 'b')] } })
    f.input().setSelectionRange(0, 0)

    f.press('i')
    f.type('Xa')
    f.press('Escape')

    expect(f.node('a').text).toBe('Xa')

    f.input('b').setSelectionRange(0, 0)

    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('a').text).toBe('Xa')
    expect(f.node('b').text).toBe('Xb')
  })

  // @requirement PRODUCT.md §20.2.10
  it('repeats the typed text of a counted Insert at Escape in one undo step', async () => {
    const f = await fixture({ document: { roots: [node('a', 'ab')] } })
    f.input().setSelectionRange(1, 1)

    f.press('3')
    f.press('i')
    f.type('axyb')
    f.input().setSelectionRange(3, 3)
    f.press('Escape')

    expect(f.node('a').text).toBe('axyxyxyb')
    expect(getCaret(f.input())).toBe(6)
    expect(f.result.current.vimMode).toBe('normal')

    act(() => f.store.undo())

    expect(f.node('a').text).toBe('ab')
  })

  // @requirement PRODUCT.md §20.2.11
  it.each([
    ['cc', ['c', 'c'], 0, 'new'],
    ['cw', ['c', 'w'], 0, 'new two'],
    ['s', ['s'], 0, 'Xne two'],
    ['C', ['C'], 4, 'one new'],
    ['Visual c', ['v', 'l', 'c'], 0, 'Xe two'],
  ] as const)('undoes %s and the text typed after it in one step', async (_name, keys, caret, typed) => {
    const f = await fixture({ document: { roots: [node('a', 'one two')] } })
    f.input().setSelectionRange(caret, caret)

    for (const key of keys) f.press(key)

    expect(f.result.current.vimMode).toBe('insert')

    f.type(typed)
    f.press('Escape')

    expect(f.node('a').text).toBe(typed)

    act(() => f.store.undo())

    expect(f.node('a').text).toBe('one two')

    act(() => f.store.redo())

    expect(f.node('a').text).toBe(typed)
  })

  // @requirement PRODUCT.md §20.2.11
  it('keeps a change command without typed text as one undo step of its own', async () => {
    const f = await fixture({ document: { roots: [node('a', 'one two')] } })
    f.input().setSelectionRange(0, 0)
    f.press('x')

    f.press('c')
    f.press('w')
    f.press('Escape')

    expect(f.node('a').text).toBe(' two')

    act(() => f.store.undo())

    expect(f.node('a').text).toBe('ne two')

    act(() => f.store.undo())

    expect(f.node('a').text).toBe('one two')
  })

  // @requirement PRODUCT.md §20.2.19
  it('replays a counted Insert with its count, and with the count given to dot', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a'), node('b', 'b')] } })
    f.input().setSelectionRange(0, 0)

    f.press('2')
    f.press('A')
    f.type('a-')
    f.press('Escape')

    expect(f.node('a').text).toBe('a--')

    f.input('b').setSelectionRange(0, 0)
    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('b').text).toBe('b--')

    f.press('3')
    f.press('.')

    expect(f.node('b').text).toBe('b-----')
  })

  // @requirement PRODUCT.md §20.2.4
  it('repeats the typed text of a counted Replace at Escape', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcdefg')] } })
    f.input().setSelectionRange(0, 0)

    f.press('2')
    f.press('R')
    f.press('x')
    f.press('y')
    f.press('Escape')

    expect(f.node('a').text).toBe('xyxyefg')
    expect(getCaret(f.input())).toBe(3)
  })

  // @requirement PRODUCT.md §20.2.10
  it.each([
    { entry: 'i', first: 'xabc', replayed: 'xdef' },
    { entry: 'R', first: 'xbc', replayed: 'xef' },
  ])('keeps one copy and records it when $entry exceeds the repeat limit', async ({ entry, first, replayed }) => {
    const f = await fixture({ document: { roots: [node('a', 'abc'), node('b', 'def')] } })
    f.input().setSelectionRange(0, 0)

    for (const digit of '999999999999') f.press(digit)
    f.press(entry)
    if (entry === 'R') f.press('x')
    else {
      f.type('xabc')
      f.input().setSelectionRange(1, 1)
    }
    f.press('Escape')

    expect(f.node('a').text).toBe(first)
    expect(f.result.current.vimMode).toBe('normal')
    expect(getCaret(f.input())).toBe(0)

    f.press('u')
    expect(f.node('a').text).toBe('abc')
    act(() => f.store.selectNode('b', 0))
    f.input('b').setSelectionRange(0, 0)
    f.press('.')

    expect(f.node('b').text).toBe(replayed)
  })

  it('replays a completed change in another node', async () => {
    const f = await fixture({ document: { roots: [node('a', 'one two'), node('b', 'three four')] } })
    f.input().setSelectionRange(0, 0)

    f.press('c')
    f.press('w')
    f.type('X two')
    f.press('Escape')

    expect(f.node('a').text).toBe('X two')

    f.input('b').setSelectionRange(0, 0)

    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('b').text).toBe('X four')
  })

  it('replays a completed substitute in another node', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abc'), node('b', 'xyz')] } })
    f.input().setSelectionRange(0, 0)

    f.press('s')
    f.type('Qbc')
    f.press('Escape')

    expect(f.node('a').text).toBe('Qbc')

    f.input('b').setSelectionRange(0, 0)

    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('b').text).toBe('Qyz')
  })

  it('replays a completed deletion-only Insert session in another node', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcd'), node('b', 'xyz')] } })
    f.input().setSelectionRange(1, 1)

    f.press('i')
    f.type('acd')
    f.press('Escape')

    expect(f.node('a').text).toBe('acd')

    f.input('b').setSelectionRange(0, 0)

    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('b').text).toBe('yz')
  })

  it('keeps the previous repeatable change when a blur interrupts an Insert session', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcd')] } })
    f.input().setSelectionRange(0, 0)

    f.press('x')

    expect(f.node('a').text).toBe('bcd')

    f.press('i')
    f.type('Zbcd')
    act(() => f.bindings().onBlur())
    f.press('Escape')
    f.press('.')

    // The prior `x` repeats; the interrupted insert is not recorded.
    expect(f.node('a').text).toBe('Zbc')
  })

  it('does not capture an Escape delivered to a node other than the session origin', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a'), node('b', 'b')] } })
    f.input('a').setSelectionRange(0, 0)

    f.press('i', {}, 'a')
    f.type('Xa', 'a')
    // The session's own input never blurs here, so the origin-node check is the only guard.
    f.input('b').setSelectionRange(0, 0)

    f.press('Escape', {}, 'b')
    f.press('.', {}, 'b')

    expect(f.node('a').text).toBe('Xa')
    expect(f.node('b').text).toBe('b')
  })

  it('does not record a plain Insert session ended by a shutdown flush', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a')] } })

    f.press('i')
    f.type('aX')
    await act(async () => {
      await f.store.flushPersistence()
    })
    f.press('Escape')
    f.press('.')

    expect(f.node('a').text).toBe('aX')
  })

  it('edits content using existing links and defaults to no links for plain text', async () => {
    const text = 'https://example.test'
    const links = [{ start: 0, end: text.length, url: text }]
    const f = await fixture({ document: { roots: [{ ...node('node', text), links }] }, mode: 'insert' })
    const input = document.createElement('div')
    input.textContent = text

    act(() => f.bindings().onContentChange({ currentTarget: input } as never))

    expect(f.node()).toMatchObject({ text, links })

    input.textContent = 'x'

    act(() => f.bindings().onContentChange({ currentTarget: input } as never))

    expect(f.node().text).toBe('x')
    expect(f.node().links ?? []).toEqual([])
  })

  it('reuses a pending link draft while its text still matches the edited node', async () => {
    const original = 'see https://example.test',
      edited = 'see https//example.test'
    const links = [{ start: 4, end: original.length, url: original.slice(4) }]
    const f = await fixture({ document: { roots: [{ ...node('node', original), links }] }, mode: 'insert' })
    const input = document.createElement('div')
    input.textContent = edited

    act(() => f.bindings().onContentInput({ currentTarget: input } as never))

    expect(f.node().text).toBe(edited)
    expect(f.node().links ?? []).toEqual([])

    input.textContent = original

    act(() => f.bindings().onContentInput({ currentTarget: input } as never))

    expect(f.node()).toMatchObject({ text: original, links })
  })

  it('uses Cmd+click to request opening the edited link', async () => {
    const f = await fixture(),
      url = 'https://example.test'
    const input = document.createElement('div')
    input.innerHTML = `<a href="${url}">${url}</a>`
    const open = vi.spyOn(window, 'open').mockImplementation(() => null),
      preventDefault = vi.fn()
    const event = (metaKey: boolean) => ({ target: input.firstChild, currentTarget: input, metaKey, preventDefault })

    f.bindings().onClick(event(false) as never)

    expect(open).not.toHaveBeenCalled()

    f.bindings().onClick(event(true) as never)

    expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer')
    expect(preventDefault).toHaveBeenCalledTimes(2)

    f.bindings().onClick({ ...event(true), target: document.createElement('a') } as never)
    f.bindings().onClick({ ...event(true), target: input } as never)

    expect(open).toHaveBeenCalledTimes(1)
  })

  it.each(['textarea', 'contenteditable'])(
    'ends the text session only for non-collapsed %s selections',
    async (kind) => {
      const f = await fixture({ mode: 'insert' })
      const input = kind === 'textarea' ? f.input() : document.createElement('div')
      if (kind === 'contenteditable') {
        input.textContent = 'hello'
        document.body.append(input)
      }
      const select = (start: number, end: number) => {
        if (input instanceof HTMLTextAreaElement) input.setSelectionRange(start, end)
        else {
          const range = document.createRange()
          range.setStart(input.firstChild!, start)
          range.setEnd(input.firstChild!, end)
          getSelection()!.removeAllRanges()
          getSelection()!.addRange(range)
        }
        act(() => f.bindings().onSelect({ currentTarget: input } as never))
      }

      f.type('helloX')
      select(1, 1)
      f.type('helloXY')
      act(() => f.store.undo())

      expect(f.node().text).toBe('hello')

      f.type('helloX')
      select(0, 2)
      f.type('helloXY')
      act(() => f.store.undo())

      expect(f.node().text).toBe('helloX')
    },
  )

  it('opens the native editor menu with the current selection and copies that text', async () => {
    const f = await fixture(),
      showEditorContextMenu = vi.fn(async () => 'copy' as const)
    window.treeApi = { showEditorContextMenu } as unknown as Window['treeApi']
    f.input().setSelectionRange(1, 4)
    const preventDefault = vi.fn()

    await act(async () => {
      f.bindings().onContextMenu({ currentTarget: f.input(), clientX: 10, clientY: 20, preventDefault } as never)
    })

    expect(preventDefault).toHaveBeenCalledOnce()
    expect(showEditorContextMenu).toHaveBeenCalledWith({
      x: 10,
      y: 20,
      canCut: true,
      canCopy: true,
      canPaste: true,
      canSelectAll: true,
    })
    expect(f.clipboard.written).toEqual({ text: 'ell', html: 'ell' })
  })

  it.each(['native', 'menu'])('commits pending Replace before %s Paste', async (path) => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    f.clipboard.current = { kind: 'text', text: '!' }
    f.input().setSelectionRange(2, 2)

    f.press('R')
    f.press('X')
    await act(async () => {
      if (path === 'native')
        f.bindings().onPaste({ currentTarget: f.input(), preventDefault: () => undefined } as never)
      else {
        window.treeApi = { showEditorContextMenu: async () => 'paste' } as unknown as Window['treeApi']
        f.bindings().onContextMenu({
          currentTarget: f.input(),
          clientX: 1,
          clientY: 2,
          preventDefault: () => undefined,
        } as never)
      }
    })

    expect(f.node().text).toBe('abX!d')
    expect(f.result.current.vimMode).toBe('normal')

    act(() => f.store.undo())

    expect(f.node().text).toBe('abXd')

    act(() => f.store.undo())

    expect(f.node().text).toBe('abcd')
  })

  it('keeps selection through right-click commit so context-menu Cut removes it', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    window.treeApi = { showEditorContextMenu: async () => 'cut' } as unknown as Window['treeApi']
    f.input().setSelectionRange(2, 2)

    f.press('R')
    f.press('X')
    f.press('a', { metaKey: true })

    expect([f.input().selectionStart, f.input().selectionEnd]).toEqual([0, 4])

    act(() =>
      f.bindings().onMouseDown({ currentTarget: f.input(), button: 2, preventDefault: () => undefined } as never),
    )

    expect([f.input().selectionStart, f.input().selectionEnd]).toEqual([0, 4])

    await act(async () => {
      f.bindings().onContextMenu({
        currentTarget: f.input(),
        clientX: 1,
        clientY: 2,
        preventDefault: () => undefined,
      } as never)
    })

    expect(f.node().text).toBe('')
    expect(f.clipboard.written?.text).toBe('abXd')
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('commits a pending Replace session exactly once when the store re-enters the finish path', async () => {
    const f = await fixture({ document: { roots: [node('node', 'ab')] } })
    f.input().setSelectionRange(2, 2)

    f.press('R')
    f.press('X')
    // A real store notification can synchronously blur while the first commit is on the stack.
    const unregister = f.store.subscribe(() => f.bindings().onBlur())

    f.press('Escape')
    unregister()

    expect(f.node().text).toBe('abX')
    expect(f.result.current.vimMode).toBe('normal')

    act(() => f.store.undo())

    expect(f.node().text).toBe('ab')

    act(() => f.store.undo())

    expect(f.node().text).toBe('ab')
  })

  it('reads the register written directly by the keyboard handler through the shared owner', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    f.press('V')
    f.press('j')
    f.press('d')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['C'])

    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['C', 'A', 'B'])
  })

  it('uses the keyboard subtree register to replace a whole-node Visual range', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('j')
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A'])
    expect(f.node().id).not.toBe('a')
    expect(f.result.current.vimMode).toBe('normal')

    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A'])
  })

  it('exchanges the register on whole-node Visual p, keeps it on P, and applies the count to both', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('2')
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'C'])
    expect(f.result.current.vimMode).toBe('normal')

    // The replaced `B` is now the register, so a Normal put inserts it after the first copy.
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'B', 'A', 'C'])

    // Both the put and the exchange were single undoable commands.
    act(() => f.store.undo())

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'C'])

    act(() => f.store.undo())

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'B', 'C'])
  })

  it('keeps the incoming register on whole-node Visual P so it can replace repeatedly', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('P')
    act(() => f.store.selectNode('c', 0))
    f.press('V')
    f.press('P')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A'])
  })

  it('repeats a counted whole-node Visual put with the same count', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('2')
    f.press('P')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'C'])

    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'A', 'C'])
  })

  it('captures structural and Replace sessions from a contenteditable input', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A')] } })

    f.press('o')
    const openedId = f.node().id
    const input = document.createElement('div')
    input.contentEditable = 'true'
    input.tabIndex = 0
    input.textContent = 'Opened'
    document.body.append(input)

    f.bindings(openedId).inputRef(input)
    act(() => f.bindings(openedId).onContentInput({ currentTarget: input } as never))
    setCaret(input, 6)
    const press = (key: string) =>
      act(() =>
        f.bindings().onKeyDown({
          currentTarget: input,
          key,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault: () => undefined,
        } as never),
      )

    press('Escape')
    press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'Opened', 'Opened'])

    const repeatedId = f.node().id

    f.bindings(repeatedId).inputRef(input)
    setCaret(input, 0)
    press('R')
    act(() => f.bindings().onCompositionStart({ currentTarget: input } as never))
    input.textContent = 'あOpened'

    act(() => f.bindings().onContentInput({ currentTarget: input } as never))
    setCaret(input, 1)
    act(() => f.bindings().onCompositionEnd({ currentTarget: input } as never))
    press('X')
    press('Escape')

    expect(f.node().text).toBe('あXpened')
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('requests the native menu for a contenteditable selection and copies its linked text', async () => {
    const url = 'https://example.test'
    const f = await fixture({
      document: { roots: [{ ...node('node', url), links: [{ start: 0, end: url.length, url }] }] },
    })
    const input = document.createElement('div')
    input.contentEditable = 'true'
    input.textContent = url
    document.body.append(input)
    const range = document.createRange()

    range.selectNodeContents(input)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    const showEditorContextMenu = vi.fn(async () => 'copy' as const)
    window.treeApi = { showEditorContextMenu } as unknown as Window['treeApi']

    await act(async () =>
      f
        .bindings()
        .onContextMenu({ currentTarget: input, clientX: 1, clientY: 2, preventDefault: () => undefined } as never),
    )

    expect(showEditorContextMenu).toHaveBeenCalledWith({
      x: 1,
      y: 2,
      canCut: true,
      canCopy: true,
      canPaste: true,
      canSelectAll: true,
    })
    expect(f.clipboard.written).toEqual({ text: url, html: `<a href="${url}">${url}</a>` })

    act(() => f.store.createSibling('after'))
    await act(async () => f.store.paste(f.node().id, 0))

    expect(f.node()).toMatchObject({ text: url, links: [{ start: 0, end: url.length, url }] })
  })

  it.each([0, 2])('preserves the expected native pointer behavior for button %s', async (button) => {
    const f = await fixture(),
      preventDefault = vi.fn()

    act(() => f.bindings().onMouseDown({ currentTarget: f.input(), button, preventDefault } as never))

    expect(preventDefault).toHaveBeenCalledTimes(button === 2 ? 1 : 0)
  })

  it('ignores focus intents for nodes that are not registered', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B')] } })
    const input = f.input('a')
    input.focus()

    act(() => f.store.selectNode('b', 0))
    await act(async () => {})

    expect(document.activeElement).toBe(input)
    expect(f.snapshot().location.selectedNodeId).toBe('b')
  })

  it.each(['insert', 'normal'] as const)('focuses registered inputs with the %s caret', async (mode) => {
    const f = await fixture({ mode }),
      input = f.input()

    act(() => f.store.selectNode('node', 3))
    await act(async () => {})

    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual(mode === 'normal' ? [3, 4] : [3, 3])
  })

  it('collapses the Normal caret on an attached node at its terminal image position', async () => {
    const f = await fixture({ document: { roots: [image('hello')] } }),
      input = f.input()

    act(() => f.store.selectNode('node', 5))

    expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5])
    expect(f.result.current.imageCaretNodeId).toBe('node')

    act(() => f.bindings().onFocus({ currentTarget: input } as never))

    expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5])
  })

  it('clears an unfinished Vim operator on blur and composition start', async () => {
    const f = await fixture(),
      before = f.snapshot().document

    f.press('d')
    act(() => f.bindings().onBlur())
    f.press('d')

    expect(f.snapshot().document).toEqual(before)

    act(() => f.bindings().onCompositionStart({ currentTarget: f.input() } as never))
    f.press('d')

    expect(f.snapshot().document).toEqual(before)

    act(() => f.bindings().onCompositionEnd({ currentTarget: f.input() } as never))
    f.press('d')

    expect(f.snapshot().document).toEqual(before)
  })

  it('overwrites and appends in Replace mode, then commits one repeatable range edit', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    f.input().setSelectionRange(2, 2)

    f.press('R')
    f.press('X')
    f.press('Y')
    f.press('Z')

    expect(f.input().value).toBe('abXYZ')
    expect(f.node().text).toBe('abcd')

    f.press('Backspace')

    expect(f.input().value).toBe('abXY')

    f.press('Escape')

    expect(f.node().text).toBe('abXY')
    expect(f.result.current.vimMode).toBe('normal')

    act(() => f.store.undo())

    expect(f.node().text).toBe('abcd')

    act(() => f.store.redo())
    f.input().setSelectionRange(0, 0)

    f.press('.')

    expect(f.node().text).toBe('XYXY')
  })

  it('resumes Replace mode after native text composition', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    f.input().setSelectionRange(2, 2)

    f.press('R')
    act(() => f.bindings().onCompositionStart({ currentTarget: f.input() } as never))
    f.type('abあcd')
    f.input().setSelectionRange(3, 3)

    act(() => f.bindings().onCompositionEnd({ currentTarget: f.input() } as never))
    f.press('X')
    f.press('Escape')

    expect(f.node().text).toBe('abあXd')
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('keeps the native insertion end when composition consumes a typed Replace buffer', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abc')] } })
    const input = f.input()
    input.setSelectionRange(3, 3)

    f.press('R')
    f.press('X')

    expect(getCaret(input)).toBe(4)

    act(() => f.bindings().onCompositionStart({ currentTarget: input } as never))

    expect(f.node().text).toBe('abcX')
    expect(f.result.current.vimMode).toBe('replace')
    expect(input.selectionStart).toBe(4)
    expect(input.selectionEnd).toBe(4)
  })

  it('registers a pending-edit finisher with the store and unregisters it on unmount', () => {
    const unregister = vi.fn()
    let finish: (() => boolean) | undefined
    const registerPendingEditFinisher = vi.fn((callback: () => boolean) => {
      finish = callback
      return unregister
    })
    const store = createEditorStoreDouble({ registerPendingEditFinisher })
    const { unmount } = renderHook(() =>
      useNodeInputBindings({ store, vimEnabled: true, onPreviewAttachment: () => undefined }),
    )

    expect(registerPendingEditFinisher).toHaveBeenCalledOnce()
    expect(finish).toBeTypeOf('function')

    unmount()

    expect(unregister).toHaveBeenCalledOnce()
  })

  it.each([false, true])('flushes a Replace session once, with typed content: %s', async (typed) => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    f.input().setSelectionRange(2, 2)

    f.press('R')
    if (typed) f.press('X')

    await act(async () => f.store.flushPersistence())

    expect(f.node().text).toBe(typed ? 'abXd' : 'abcd')
    expect(f.result.current.vimMode).toBe('normal')
    if (typed) {
      expect(f.input().value).toBe('abXd')
      expect(f.input().selectionStart).toBe(3)
    }
    if (typed) expect(f.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'abXd' }] } })

    const before = f.snapshot().document

    await act(async () => f.store.flushPersistence())

    expect(f.snapshot().document).toBe(before)

    if (typed) {
      act(() => f.store.undo())

      expect(f.node().text).toBe('abcd')
    }
  })

  it.each(['blur', 'pointer'])(
    'activates image caret when Replace commits at its terminal position through %s',
    async (path) => {
      const f = await fixture({ document: { roots: [image()] } })
      f.input().setSelectionRange(2, 2)

      f.press('R')
      f.press('X')
      act(() => {
        if (path === 'blur') f.bindings().onBlur()
        else f.bindings().onMouseDown({ currentTarget: f.input(), button: 0 } as never)
      })

      expect(f.node().text).toBe('abX')
      expect(f.result.current.imageCaretNodeId).toBe('node')
    },
  )

  // @requirement PRODUCT.md §20.2.27
  it('keeps the character Visual selection when S is unsupported', async () => {
    const f = await fixture({ document: { roots: [node('a', 'foo bar')] } })
    f.input().setSelectionRange(0, 0)
    for (const key of ['v', 'l', 'l', 'S', '}']) f.press(key)

    expect(f.node().text).toBe('foo bar')
    expect(f.result.current.vimMode).toBe('visual')
    expect([f.input().selectionStart, f.input().selectionEnd]).toEqual([0, 3])

    f.press('s')

    expect(f.node().text).toBe(' bar')
    expect(f.result.current.vimMode).toBe('insert')
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    { path: 'pointer', mode: 'normal', selection: [4, 5] },
    { path: 'blur', mode: 'visual', selection: [0, 2] },
    { path: 'enter', mode: 'normal', selection: [1, 2] },
  ] as const)(
    'ends character Visual mode with its range, or keeps both, through $path',
    async ({ path, mode, selection }) => {
      const f = await fixture({ document: { roots: [node('a', 'Alpha')] } })
      f.input().setSelectionRange(0, 0)

      f.press('v')
      if (path === 'pointer') {
        f.input().setSelectionRange(3, 3)
        act(() => f.bindings().onMouseDown({ currentTarget: f.input(), button: 0 } as never))
      } else if (path === 'blur') {
        // A blur with no destination, such as a removed and remounted input, keeps the mode and range.
        act(() => f.bindings().onBlur())
        f.input().setSelectionRange(0, 0)
      } else {
        f.press('.', { metaKey: true })

        expect(f.snapshot().location.currentParentId).toBe('a')

        f.input('a').setSelectionRange(0, 0)
      }

      // Visual mode never remains without its range, so the next `l` is a motion of the mode it shows.
      expect(f.result.current.vimMode).toBe(mode)

      f.press('l', {}, 'a')

      expect(f.result.current.vimMode).toBe(mode)
      expect([f.input('a').selectionStart, f.input('a').selectionEnd]).toEqual(selection)
    },
  )

  it('clears the whole-node Visual g prefix when a whole-node command exits', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B')] } })

    f.press('V')
    f.press('g')
    f.press('y')

    expect(f.result.current.selection).toBeUndefined()

    f.press('d')
    f.press('d')

    expect(f.snapshot().location.currentParentId).toBeNull()
    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['b'])
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    { name: 'an undo with no history', key: 'z', modifiers: { metaKey: true } },
    { name: 'a redo with no history', key: 'z', modifiers: { metaKey: true, shiftKey: true } },
    { name: 'a leave at the top level', key: ',', modifiers: { metaKey: true } },
  ])('draws the Normal block at the active end when $name ends character Visual mode', async ({ key, modifiers }) => {
    const f = await fixture({ document: { roots: [node('a', 'Alpha')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 0)
    f.press('v')
    f.press('l')
    f.press('l')

    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3])

    f.press(key, modifiers)

    // The command changed nothing, so nothing else places a caret; the old range must not stay lit.
    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])
  })

  // @requirement PRODUCT.md §20.2.6
  it('ends character Visual mode when focus reaches another node with the range left behind', async () => {
    const f = await fixture({ document: { roots: [node('a', 'Alpha'), node('b', 'Beta')] } })
    f.input('b')
    const first = f.input('a')
    first.focus()
    first.setSelectionRange(0, 0)
    f.press('v', {}, 'a')
    f.press('l', {}, 'a')

    expect(f.result.current.vimMode).toBe('visual')

    // A path that moves focus without a Visual-aware command: the projection ends the mode.
    await act(async () => {
      f.input('b').focus()
      f.store.selectNode('b', 1)
    })

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.vimTextCommandState.commandState.visualAnchor).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.25
  it('restores a character Visual selection with gv in another node through the blur of the node left', async () => {
    const f = await fixture({ document: { roots: [node('a', 'Alpha'), node('b', 'Beta')] } })
    const second = f.input('b')
    act(() => f.store.selectNode('b', 0))
    second.focus()
    second.setSelectionRange(1, 1)
    f.press('v', {}, 'b')
    f.press('l', {}, 'b')
    f.press('Escape', {}, 'b')
    const first = f.input('a')
    await act(async () => {
      first.focus()
      f.store.selectNode('a', 0)
    })

    expect(f.result.current.vimMode).toBe('normal')

    f.press('g', {}, 'a')
    await act(async () => {
      f.bindings('a').onKeyDown({
        currentTarget: first,
        key: 'v',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
      } as never)
    })

    expect(f.snapshot().location.selectedNodeId).toBe('b')
    expect(f.result.current.vimMode).toBe('visual')
    expect([second.selectionStart, second.selectionEnd]).toEqual([1, 3])

    f.press('d', {}, 'b')

    expect(f.node('b').text).toBe('Ba')
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps character Visual mode and its range for a secondary press and ends it for a primary one', async () => {
    const f = await fixture({ document: { roots: [node('a', 'Alpha')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 0)
    f.press('v')
    f.press('l')

    act(() => f.bindings().onMouseDown({ currentTarget: input, button: 2, preventDefault: () => undefined } as never))

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2])

    // A Command press, such as one that opens a link, replaces the selection.
    act(() =>
      f
        .bindings()
        .onMouseDown({ currentTarget: input, button: 0, metaKey: true, preventDefault: () => undefined } as never),
    )

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.vimTextCommandState.commandState.visualAnchor).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.6
  it.each(['another node', 'the same node'])(
    'ends whole-node Visual mode when a press on the text of %s is released',
    async (target) => {
      const f = await fixture({ document: { roots: [node('a', 'Alpha'), node('b', 'Beta'), node('c', 'Gamma')] } })
      const first = f.input('a')
      const second = f.input('b')
      first.focus()
      f.press('V', {}, 'a')
      f.press('j', {}, 'a')

      expect(f.result.current.vimMode).toBe('visual-node')

      const pressed = target === 'another node' ? f.input('c') : second
      fireEvent.pointerDown(pressed, { button: 0, pointerType: 'mouse', pointerId: 1 })
      await act(async () => {
        pressed.focus()
        f.store.selectNode(target === 'another node' ? 'c' : 'b', 1)
      })
      pressed.setSelectionRange(1, 1)
      fireEvent.pointerUp(pressed, { button: 0, pointerType: 'mouse', pointerId: 1 })

      expect(f.result.current.vimMode).toBe('normal')
      expect(f.result.current.selection).toBeUndefined()

      // `d` no longer deletes the earlier whole-node range.
      f.press('d', {}, target === 'another node' ? 'c' : 'b')
      f.press('Escape', {}, target === 'another node' ? 'c' : 'b')

      expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    },
  )

  it('keeps whole-node Visual active when a range move blurs the previous input', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B')] } })
    f.input('a')
    f.input('b')

    f.press('V')
    f.press('j')
    act(() => f.bindings('a').onBlur())

    expect(f.result.current.vimMode).toBe('visual-node')
    expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'b' })
    expect(f.snapshot().location.selectedNodeId).toBe('b')
  })

  it('keeps a multi-character selection when a resize notification arrives in Normal mode', async () => {
    let callback: ResizeObserverCallback | undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          callback = cb
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    const f = await fixture(),
      input = f.input()
    input.focus()
    const notify = () =>
      act(() => callback?.([{ target: input } as unknown as ResizeObserverEntry], {} as ResizeObserver))
    input.setSelectionRange(0, input.value.length)

    notify()

    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5])

    input.setSelectionRange(1, 1)

    notify()

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2])

    act(() => f.result.current.setVimMode('insert'))
    input.setSelectionRange(2, 2)

    notify()

    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])

    f.bindings().inputRef(null)
  })

  it('defers the Normal block caret redraw from a resize notification until the pointer is released', async () => {
    let callback: ResizeObserverCallback | undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          callback = cb
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    const f = await fixture(),
      input = f.input()
    input.focus()
    // The block caret is a one-character native selection; a press collapses it so the native press
    // places a caret instead of dragging that character.
    input.setSelectionRange(2, 3)

    act(() => {
      input.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    })

    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])

    // The press then extends a native selection as the pointer drags; redrawing the block caret
    // mid-press would replace it.
    input.setSelectionRange(3, 3)

    act(() => callback?.([{ target: input } as unknown as ResizeObserverEntry], {} as ResizeObserver))

    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])

    act(() => {
      input.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }))
    })

    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4])

    f.bindings().inputRef(null)
  })

  it('keeps the selection on presses that do not start a plain Normal-mode text press', async () => {
    const f = await fixture(),
      input = f.input()
    input.focus()
    const press = (init: PointerEventInit, start: number, end: number): number[] => {
      input.setSelectionRange(start, end)
      fireEvent.pointerDown(input, { pointerType: 'mouse', pointerId: 1, ...init })
      const selection = [input.selectionStart, input.selectionEnd]
      fireEvent.pointerCancel(input, { pointerType: 'mouse', pointerId: 1 })
      return selection
    }

    // A right-click keeps the block for the context menu, Shift extends from it, and a modified press
    // keeps a deliberate selection for its own action; an ordinary press starts a new selection.
    expect(press({ button: 2 }, 1, 2)).toEqual([1, 2])
    expect(press({ button: 0, shiftKey: true }, 1, 2)).toEqual([1, 2])
    expect(press({ button: 0, metaKey: true }, 0, 5)).toEqual([0, 5])
    expect(press({ button: 0 }, 1, 5)).toEqual([1, 1])

    // A press elsewhere, such as on a row control that keeps focus in the editor, leaves the block.
    input.setSelectionRange(1, 2)

    act(() => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    })

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2])

    act(() => {
      globalThis.dispatchEvent(new Event('blur'))
    })
    act(() => f.result.current.setVimMode('insert'))

    expect(press({ button: 0 }, 2, 3)).toEqual([2, 3])

    // A release without a press, or with focus outside the editors, draws nothing.
    act(() => f.result.current.setVimMode('normal'))
    input.setSelectionRange(2, 2)

    act(() => {
      globalThis.dispatchEvent(new MouseEvent('pointerup'))
    })

    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])

    act(() => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    })
    input.blur()
    act(() => {
      globalThis.dispatchEvent(new MouseEvent('pointerup'))
    })

    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])
  })

  it('marks deliberate multi-character selection and clears the mark at the block caret', async () => {
    const f = await fixture(),
      input = f.input()
    input.focus()
    for (const [start, end, expected] of [
      [0, 5, true],
      [2, 2, false],
      [1, 2, false],
    ] as const) {
      act(() => {
        input.setSelectionRange(start, end)
        document.dispatchEvent(new Event('selectionchange'))
      })

      expect(input.classList.contains('node-input-text-selected')).toBe(expected)
    }
  })

  // @requirement PRODUCT.md §20.2.6
  // The native drag ends at the boundary nearest each pointer, which can leave out a pressed or a
  // released character; the release selects both by the characters under the pointer.
  it.each([
    ['forward', 1.25, 3.25, [1, 3], 'l', [1, 5], 4],
    ['backward', 3.25, 1.75, [2, 3], 'h', [0, 4], 0],
  ] as const)(
    'enters character Visual mode when a Normal press releases a %s selection',
    async (direction, pressX, releaseX, native, key, extended, exitCaret) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()

      fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', clientX: pressX })
      input.setSelectionRange(native[0], native[1], direction)
      fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', clientX: releaseX })

      expect(f.result.current.vimMode).toBe('visual')
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])

      f.press(key)

      expect([input.selectionStart, input.selectionEnd]).toEqual(extended)

      f.press('Escape')

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual([exitCaret, exitCaret + 1])

      f.press('g')
      f.press('v')

      expect(f.result.current.vimMode).toBe('visual')
      expect([input.selectionStart, input.selectionEnd]).toEqual(extended)
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it('follows the selection of a held ordinary press with the mode before the release', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    // The held pointer moves; the native drag then extends from the press to the boundary nearest it.
    const drag = (x: number, end: number): void => {
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: x })
      input.setSelectionRange(1, end, 'forward')
    }

    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.25 })
    input.setSelectionRange(1, 1)
    drag(3.75, 4)

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])

    // Dragging back to the pressed character leaves only a caret; the held press still owns it, so no
    // block is drawn.
    drag(1.25, 1)

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1])

    drag(2.25, 2)

    expect(f.result.current.vimMode).toBe('visual')

    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2.25 })

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])

    f.press('l')

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])

    // Without a held press a selection change sets no mode.
    f.press('Escape')
    act(() => {
      input.setSelectionRange(0, 4)
      document.dispatchEvent(new Event('selectionchange'))
    })

    expect(f.result.current.vimMode).toBe('normal')
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps Normal mode while a held press moves within its character and draws the block on it', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()

    // A click on the right half of `c` leaves the native caret after it.
    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2.75 })
    input.setSelectionRange(3, 3)
    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2.75 })

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])

    // A few pixels of movement within `c` keep Normal mode. Until the native drag has extended a
    // selection, the follow leaves it alone.
    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2.75 })
    input.setSelectionRange(3, 3)
    fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 2.5 })

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])

    // The native drag then extends from its base after `c` back over it; the follow moves the base
    // before `c`, with `c` selected.
    input.setSelectionRange(2, 3, 'backward')
    fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 2.25 })

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])
    expect(input.selectionDirection).toBe('forward')

    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2.25 })

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])

    f.press('x')

    expect(f.node().text).toBe('abdef')
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['left', 1.25, 1, [1, 3], [1, 3]],
    ['right', 1.75, 2, [2, 3], [1, 5]],
  ] as const)(
    'writes the base of a held drag from the %s half of a character once and again when it turns',
    async (_half, pressX, base, extended, secondFollow) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()
      // The follow runs on the move, before the native drag extends from its base toward the pointer.
      const move = (x: number): number[] => {
        fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: x })
        return [input.selectionStart, input.selectionEnd]
      }

      fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: pressX })
      input.setSelectionRange(base, base)

      // The first move comes before the native drag has extended a selection, so nothing is written
      // yet: Chromium would drag a selection written under the press as text.
      expect(move(3.25)).toEqual([base, base])
      expect(f.result.current.vimMode).toBe('visual')

      input.setSelectionRange(extended[0], extended[1], 'forward')

      // A forward drag from `b` is based before it: the native press chose that boundary only for a
      // press on its left half, so only a press on its right half is rewritten, with the range to `e`.
      expect(move(4.25)).toEqual(secondFollow)

      input.setSelectionRange(1, 4, 'forward')

      // A backward drag is based after the pressed character, so `b` stays selected.
      expect(move(0.75)).toEqual([0, 2])
      expect(input.selectionDirection).toBe('backward')

      input.setSelectionRange(1, 2, 'backward')

      expect(move(0.5)).toEqual([1, 2])

      // Back on `b`, the drag is based before it again, with `b` selected.
      expect(move(1.25)).toEqual([1, 2])
      expect(input.selectionDirection).toBe('forward')
      expect(f.result.current.vimMode).toBe('normal')

      fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.25 })

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2])
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['forward', 1.25, 1, 3.25, [1, 3, 'forward']],
    ['backward', 3.75, 4, 1.75, [2, 4, 'backward']],
  ] as const)(
    'writes the exact %s range for a key pressed while the drag is held and then stops following the press',
    async (_direction, pressX, base, pointerX, native) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()

      fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: pressX })
      input.setSelectionRange(base, base)
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: pointerX })
      // The native drag ends at the boundary nearest the pointer, short of the character under it.
      input.setSelectionRange(native[0], native[1], native[2])

      expect(f.result.current.vimMode).toBe('visual')

      fireEvent.keyDown(input, { key: 'd' })

      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
      expect(input.selectionDirection).toBe(native[2])

      f.press('d')

      expect(f.node().text).toBe('aef')
      expect(f.result.current.vimMode).toBe('normal')

      // The key gave up the press: a later move or the release, measured against the old text, must
      // not return to Visual mode with a range past the edited text.
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 0.5 })
      fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 0.5 })

      expect(f.result.current.vimMode).toBe('normal')
      expect(f.result.current.vimTextCommandState.commandState.visualAnchor).toBeUndefined()
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it('writes the base of a held rich drag pressed on the right half of a character once the drag extends', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const editor = document.createElement('div')
    editor.tabIndex = 0
    editor.textContent = 'abcdef'
    document.body.append(editor)
    f.bindings().inputRef(editor)
    editor.focus()
    const text = editor.firstChild!

    fireEvent.pointerDown(editor, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.75 })
    getSelection()!.collapse(text, 2)
    fireEvent.pointerMove(editor, { pointerType: 'mouse', pointerId: 1, clientX: 3.25 })

    // The native drag has not extended yet, so its caret after `b` stays as the press left it.
    expect([getSelection()!.anchorOffset, getSelection()!.focusOffset]).toEqual([2, 2])

    getSelection()!.setBaseAndExtent(text, 2, text, 3)
    fireEvent.pointerMove(editor, { pointerType: 'mouse', pointerId: 1, clientX: 4.25 })

    expect(f.result.current.vimMode).toBe('visual')
    expect([getSelection()!.anchorOffset, getSelection()!.focusOffset]).toEqual([1, 5])
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['a modifier key keeps following the press', 'Shift', 'visual', 'bcd'],
    ['a key before any drag gives up the press', 'x', 'normal', ''],
  ] as const)('%s', async (_case, key, mode, selected) => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()

    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.25 })
    input.setSelectionRange(1, 1)
    fireEvent.keyDown(input, { key })

    // A key during a still press acts on the pressed character, as after a click on it.
    if (mode === 'normal') expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2])

    fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 3.25 })
    input.setSelectionRange(1, 3, 'forward')
    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 3.25 })

    expect(f.result.current.vimMode).toBe(mode)
    if (mode === 'visual') expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(selected)
  })

  // @requirement PRODUCT.md §20.2.6
  it('directs the follow of an undirected text area selection by where the held pointer was last seen', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()

    // A double click keeps the native word selection, whose ends the follow reads.
    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2 })
    fireEvent.mouseDown(input, { button: 0, detail: 2, clientX: 2 })
    // Another pointer's move is not the held press; the held pointer then moves above the text area.
    fireEvent.pointerMove(input, { pointerType: 'touch', pointerId: 2, clientY: -40 })
    act(() => {
      input.setSelectionRange(2, 4)
      document.dispatchEvent(new Event('selectionchange'))
    })
    // A key that is not a command leaves a selection inside the editor as the drag made it.
    fireEvent.keyDown(input, { key: 'Shift' })
    f.press('l')

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5])

    fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientY: -40 })
    act(() => {
      input.setSelectionRange(2, 4)
      document.dispatchEvent(new Event('selectionchange'))
    })
    f.press('h')

    // The pointer left above the text, so the active end is the start of the selection.
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['double', 2, [4, 7]],
    ['triple', 3, [0, 7]],
  ] as const)(
    'keeps the native selection of a %s click as character Visual mode',
    async (_click, detail, selection) => {
      const f = await fixture({ document: { roots: [node('node', 'abc def')] } })
      const input = f.input()
      input.focus()

      // The pointer stays on `e`, which by the character rule alone would be a Normal-mode click.
      fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 5 })
      fireEvent.mouseDown(input, { button: 0, detail, clientX: 5 })
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 5.5 })
      act(() => {
        input.setSelectionRange(selection[0], selection[1])
        document.dispatchEvent(new Event('selectionchange'))
      })

      expect(f.result.current.vimMode).toBe('visual')

      fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 5.5 })

      expect(f.result.current.vimMode).toBe('visual')
      expect([input.selectionStart, input.selectionEnd]).toEqual(selection)

      f.press('h')

      expect([input.selectionStart, input.selectionEnd]).toEqual([selection[0], 6])
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each(['window blur', 'node drag', 'context menu', 'new press'] as const)(
    'ends the Visual mode a held press followed when a %s ends the press',
    async (ending) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()
      // A settled selection that `gv` remembers before the press.
      input.setSelectionRange(0, 0)
      f.press('v')
      f.press('l')
      f.press('Escape')

      fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1 })
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 3 })
      input.setSelectionRange(1, 4, 'forward')

      expect(f.result.current.vimMode).toBe('visual')

      if (ending === 'window blur')
        act(() => {
          globalThis.dispatchEvent(new Event('blur'))
        })
      else if (ending === 'node drag') act(() => f.result.current.dragFreeze.begin('node', 1))
      else if (ending === 'context menu') fireEvent.contextMenu(input)
      else fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse', pointerId: 1 })

      expect(f.result.current.vimMode).toBe('normal')

      // The press never settled, so `gv` still restores the selection made before it.
      if (ending === 'node drag') act(() => f.result.current.dragFreeze.end(1))
      else if (ending === 'new press') fireEvent.pointerUp(document.body, { button: 0, pointerId: 1 })
      f.press('g')
      f.press('v')
      f.sync()

      expect(f.result.current.vimMode).toBe('visual')
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2])
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each(['pointer cancel', 'node drag'] as const)(
    'leaves Normal mode when a %s ends a held press that began in Visual mode',
    async (ending) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()
      input.setSelectionRange(0, 0)
      f.press('v')
      f.press('l')

      // A press on the right half of `d` starts the native drag after it. The pointer then moves
      // within `d`, and once the native drag extends back over `d`, the follow moves the drag's base
      // before `d`, which stays selected.
      fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 3.75 })
      input.setSelectionRange(4, 4)
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 3.5 })
      input.setSelectionRange(3, 4, 'backward')
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 3.25 })

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4])

      if (ending === 'pointer cancel') fireEvent.pointerCancel(input, { pointerType: 'mouse', pointerId: 1 })
      else {
        act(() => f.result.current.dragFreeze.begin('node', 1))
        act(() => f.result.current.dragFreeze.end(1))
        f.sync()
      }

      // The press replaced the old range, so no Visual mode without a selection is left behind
      // (PRODUCT.md §20.2.6, §20.2.8).
      expect(f.result.current.vimMode).toBe('normal')
      expect(input.selectionStart).toBe(3)

      // `gv` still restores the selection made before the press.
      f.press('Escape')
      f.press('g')
      f.press('v')
      f.sync()

      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2])
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each(['pointer cancel', 'window blur', 'context menu'] as const)(
    'leaves Visual mode at the press itself when a %s ends a still press that began in Visual mode',
    async (ending) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()
      input.setSelectionRange(0, 0)
      f.press('v')
      f.press('l')

      // No move, no mousedown and no release follow the press, so only the press itself can end the
      // selection it replaces.
      fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 3.75 })
      input.setSelectionRange(4, 4)
      act(() => {
        if (ending === 'pointer cancel') fireEvent.pointerCancel(input, { pointerType: 'mouse', pointerId: 1 })
        else if (ending === 'window blur') globalThis.dispatchEvent(new Event('blur'))
        else document.dispatchEvent(new Event('contextmenu'))
      })

      expect(f.result.current.vimMode).toBe('normal')
      expect(f.result.current.vimTextCommandState.commandState.visualAnchor).toBeUndefined()
    },
  )

  // @requirement PRODUCT.md §20.2.8
  it('ends character Visual mode when a node drag starts from outside the text', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(1, 1)
    f.press('v')
    f.press('l')

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])

    act(() => f.result.current.dragFreeze.begin('node', 7))
    f.sync()

    // The mode change renders while the drag is active; the frozen field keeps its cleared selection.
    expect(f.result.current.vimMode).toBe('normal')
    expect(input.selectionStart).toBe(input.selectionEnd)

    act(() => f.result.current.dragFreeze.end(7))
    f.sync()

    // The drag cleared the selection at its anchor, and the next key is a Normal motion from there.
    expect(input.selectionStart).toBe(1)

    f.press('l')

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])
  })

  // @requirement PRODUCT.md §20.2.8
  it('clears the character Visual range of the focused editor when another row starts a node drag', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcdef'), node('b', 'second')] } })
    const first = f.input('a')
    act(() => f.store.selectNode('a', 0))
    first.focus()
    first.setSelectionRange(1, 1)
    f.press('v', {}, 'a')
    f.press('l', {}, 'a')

    expect([first.selectionStart, first.selectionEnd]).toEqual([1, 3])

    act(() => f.result.current.dragFreeze.begin('b', 7))
    f.sync()

    // Normal mode shows its block at the active Visual end, not the old range.
    expect(f.result.current.vimMode).toBe('normal')
    expect(document.activeElement).toBe(first)
    expect([first.selectionStart, first.selectionEnd]).toEqual([2, 3])
  })

  // @requirement PRODUCT.md §20.2.6
  it.each(['insert', 'replace'] as const)('keeps %s mode for a mouse selection', async (mode) => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] }, mode })
    const input = f.input()
    input.focus()

    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1 })
    act(() => {
      input.setSelectionRange(1, 4)
      document.dispatchEvent(new Event('selectionchange'))
    })

    expect(f.result.current.vimMode).toBe(mode)

    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1 })

    expect(f.result.current.vimMode).toBe(mode)
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
  })

  // @requirement PRODUCT.md §20.2.6
  it.each(['double-click', 'shift-click'])('keeps Normal after Escape interrupts a held %s', async (gesture) => {
    const f = await fixture({ document: { roots: [node('node', 'alpha beta')] } })
    const input = f.input()
    input.focus()
    const pointer = { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 7, shiftKey: gesture === 'shift-click' }
    fireEvent.pointerDown(input, pointer)
    fireEvent.mouseDown(input, { ...pointer, detail: gesture === 'double-click' ? 2 : 1 })
    input.setSelectionRange(6, 10)
    fireEvent(document, new Event('selectionchange'))
    expect(f.result.current.vimMode).toBe('visual')

    fireEvent.keyDown(input, { key: 'Escape' })
    f.press('Escape')
    expect(f.result.current.vimMode).toBe('normal')
    fireEvent.pointerUp(input, pointer)

    expect(f.result.current.vimMode).toBe('normal')
    f.press('x')
    expect(f.node().text).toHaveLength('alpha beta'.length - 1)
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['drag', 3.25, [1, 3], 'visual', [3, 4], 'abcef'],
    ['still press', 1.75, [1, 1], 'normal', [1, 2], 'acdef'],
  ] as const)(
    'keeps the Normal block where Escape left it while a cancelled %s is still held',
    async (_gesture, pointerX, native, followed, block, edited) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()

      fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.25 })
      input.setSelectionRange(1, 1)
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: pointerX })
      input.setSelectionRange(native[0], native[1], 'forward')

      expect(f.result.current.vimMode).toBe(followed)

      fireEvent.keyDown(input, { key: 'Escape' })
      f.press('Escape')

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual(block)

      // The button is still down, so the browser goes on extending its drag from the press, after
      // it dispatches each move of the pointer.
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 4.5 })
      input.setSelectionRange(1, 5, 'forward')
      fireEvent(document, new Event('selectionchange'))

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual(block)

      // A selection that grows without a move, as the browser's autoscroll can make it, gives way to
      // the block too, at its selection change and at the release.
      input.setSelectionRange(1, 6, 'forward')
      fireEvent(document, new Event('selectionchange'))

      expect([input.selectionStart, input.selectionEnd]).toEqual(block)

      input.setSelectionRange(1, 6, 'forward')
      fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 5.25 })

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual(block)

      f.press('x')

      expect(f.node().text).toBe(edited)
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['drag in the focused node', 1, 'b'],
    ['double-click in the focused node', 2, 'b'],
    ['drag in the other node of the range', 1, 'a'],
  ] as const)(
    'leaves the Normal block under the pointer when Escape cancels a %s held in whole-node Visual mode',
    async (_gesture, clicks, pressedId) => {
      const f = await fixture({ document: { roots: [node('a', 'abcdef'), node('b', 'uvwxyz')] } })
      const first = f.input('a')
      f.input('b')
      const input = f.input(pressedId)
      first.focus()
      f.press('V', {}, 'a')
      f.press('j', {}, 'a')

      expect(f.result.current.vimMode).toBe('visual-node')
      expect(f.snapshot().location.selectedNodeId).toBe('b')

      const pointer = { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.25 }
      fireEvent.pointerDown(input, pointer)
      fireEvent.mouseDown(input, { ...pointer, detail: clicks })
      if (pressedId === 'a')
        // The native press focuses the other editor, which selects its node with the caret it last held.
        await act(async () => {
          input.focus()
          f.store.selectNode('a', 5)
        })
      input.setSelectionRange(1, 1)
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 3.25 })
      input.setSelectionRange(1, 3, 'forward')

      expect(f.result.current.vimMode).toBe('visual-node')

      fireEvent.keyDown(input, { key: 'Escape' })
      f.press('Escape', {}, pressedId)

      // The text the press selected goes with the mode: the block is on the character under the pointer.
      expect(f.result.current.vimMode).toBe('normal')
      expect(f.result.current.selection).toBeUndefined()
      expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4])

      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 4.5 })
      input.setSelectionRange(1, 5, 'forward')
      fireEvent(document, new Event('selectionchange'))

      expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4])

      input.setSelectionRange(1, 6, 'forward')
      fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 5.25 })

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4])

      f.press('x', {}, pressedId)

      expect(f.node(pressedId).text).toBe(pressedId === 'a' ? 'abcef' : 'uvwyz')
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['y', 'normal', [1, 2], 'abcdef'],
    ['o', 'visual', [1, 4], 'abcdef'],
    ['c', 'insert', [1, 1], 'aef'],
  ] as const)(
    'keeps the selection %s left while the drag that key gave up is still held',
    async (key, mode, kept, text) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()
      const move = { pointerType: 'mouse', pointerId: 1 }
      // The browser extends a range, and moves a caret, to the pointer after it dispatches the move.
      const drift = (clientX: number): void => {
        fireEvent.pointerMove(input, { ...move, clientX })
        if (mode === 'insert') input.setSelectionRange(text.length, text.length)
        else input.setSelectionRange(kept[0], text.length, 'forward')
      }

      fireEvent.pointerDown(input, { ...move, button: 0, clientX: 1.25 })
      input.setSelectionRange(1, 1)
      fireEvent.pointerMove(input, { ...move, clientX: 3.25 })
      input.setSelectionRange(1, 3, 'forward')

      expect(f.result.current.vimMode).toBe('visual')

      fireEvent.keyDown(input, { key })
      f.press(key)

      expect(f.result.current.vimMode).toBe(mode)
      expect(f.node().text).toBe(text)
      expect([input.selectionStart, input.selectionEnd]).toEqual(kept)

      drift(2.25)
      fireEvent(document, new Event('selectionchange'))

      expect(f.result.current.vimMode).toBe(mode)
      expect([input.selectionStart, input.selectionEnd]).toEqual(kept)

      // A key that arrives before the selection change acts on the kept selection too.
      drift(2.5)
      fireEvent.keyDown(input, { key: 'Shift' })

      expect([input.selectionStart, input.selectionEnd]).toEqual(kept)

      drift(2.75)
      fireEvent.pointerUp(input, { ...move, button: 0, clientX: 2.75 })

      expect(f.result.current.vimMode).toBe(mode)
      expect([input.selectionStart, input.selectionEnd]).toEqual(kept)
      if (mode === 'visual') {
        // The Visual commands still use the range the key left.
        f.press('d')

        expect(f.node().text).toBe('aef')
      }
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it('keeps the caret of an edit that no key made while the press a key gave up is still held', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    const pointer = { pointerType: 'mouse', pointerId: 1 }
    fireEvent.pointerDown(input, { ...pointer, button: 0, clientX: 1.25 })
    input.setSelectionRange(1, 1)
    fireEvent.pointerMove(input, { ...pointer, clientX: 3.25 })
    input.setSelectionRange(1, 3, 'forward')
    fireEvent.keyDown(input, { key: 'c' })
    f.press('c')

    expect(f.result.current.vimMode).toBe('insert')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1])

    // The pointer moves without moving the caret under it. Text then arrives without a key, as from a
    // paste whose clipboard read was pending or from the emoji picker, with its caret after it.
    fireEvent.pointerMove(input, { ...pointer, clientX: 1.5 })
    input.value = 'aXYef'
    input.setSelectionRange(3, 3)
    act(() => f.bindings().onTextChange({ currentTarget: input } as never))
    fireEvent(document, new Event('selectionchange'))

    expect(f.node().text).toBe('aXYef')
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])

    // The pointer moves on, and the browser moves the caret to it after each move.
    fireEvent.pointerMove(input, { ...pointer, clientX: 4.5 })
    input.setSelectionRange(4, 4)
    fireEvent(document, new Event('selectionchange'))

    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])

    fireEvent.pointerMove(input, { ...pointer, clientX: 4.75 })
    input.setSelectionRange(5, 5)
    fireEvent.pointerUp(input, { ...pointer, button: 0, clientX: 4.75 })

    expect(f.result.current.vimMode).toBe('insert')
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])
  })

  // @requirement PRODUCT.md §20.2.25
  it.each(['y', 'Escape'])(
    'restores with gv the selection a held drag had made when %s ended the press',
    async (key) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()
      const pointer = { pointerType: 'mouse', pointerId: 1 }
      fireEvent.pointerDown(input, { ...pointer, button: 0, clientX: 1.25 })
      input.setSelectionRange(1, 1)
      fireEvent.pointerMove(input, { ...pointer, clientX: 3.25 })
      input.setSelectionRange(1, 3, 'forward')

      fireEvent.keyDown(input, { key })
      f.press(key)
      fireEvent.pointerUp(input, { ...pointer, button: 0, clientX: 3.25 })

      expect(f.result.current.vimMode).toBe('normal')

      f.press('g')
      f.press('v')

      expect(f.result.current.vimMode).toBe('visual')
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each(['double-click', 'shift-click'])(
    'gives up a held %s for a key, whose result the later movement keeps',
    async (gesture) => {
      const f = await fixture({ document: { roots: [node('node', 'alpha beta')] } })
      const input = f.input()
      input.focus()
      const pointer = { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 7, shiftKey: gesture === 'shift-click' }
      fireEvent.pointerDown(input, pointer)
      fireEvent.mouseDown(input, { ...pointer, detail: gesture === 'double-click' ? 2 : 1 })
      input.setSelectionRange(6, 10)
      fireEvent(document, new Event('selectionchange'))

      expect(f.result.current.vimMode).toBe('visual')

      fireEvent.keyDown(input, { key: 'y' })
      f.press('y')

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual([6, 7])

      // The native press goes on extending by word, which the mode no longer follows.
      fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 2 })
      input.setSelectionRange(0, 7, 'backward')
      fireEvent(document, new Event('selectionchange'))

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual([6, 7])

      fireEvent.pointerUp(input, pointer)

      expect(f.result.current.vimMode).toBe('normal')
      expect([input.selectionStart, input.selectionEnd]).toEqual([6, 7])
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it('leaves a caret under the pointer when a key gives up a press held in whole-node Visual mode', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcdef'), node('b', 'uvwxyz')] } })
    const input = f.input('a')
    f.input('b')
    input.focus()
    f.press('V', {}, 'a')
    const pointer = { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.25 }
    fireEvent.pointerDown(input, pointer)
    fireEvent.mouseDown(input, { ...pointer, detail: 1 })
    input.setSelectionRange(1, 1)
    fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 3.25 })
    input.setSelectionRange(1, 3, 'forward')

    // A count keeps whole-node Visual mode, which shows a caret and no text selection.
    fireEvent.keyDown(input, { key: '2' })
    f.press('2', {}, 'a')

    expect(f.result.current.vimMode).toBe('visual-node')
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])

    fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 5.25 })
    input.setSelectionRange(5, 5)
    fireEvent(document, new Event('selectionchange'))

    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])

    // The key gave up the press, so its release is not the click that ends the mode.
    fireEvent.pointerUp(input, { ...pointer, clientX: 5.25 })

    expect(f.result.current.vimMode).toBe('visual-node')
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])

    f.press('Escape', {}, 'a')

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4])
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps the Normal block in the node a key moved to while the press it gave up is still held', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcdef'), node('b', 'uvwxyz')] } })
    const first = f.input('a')
    const second = f.input('b')
    first.focus()
    fireEvent.pointerDown(first, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2.25 })
    first.setSelectionRange(2, 2)

    fireEvent.keyDown(first, { key: 'j' })
    f.press('j', {}, 'a')

    expect(document.activeElement).toBe(second)
    expect([second.selectionStart, second.selectionEnd]).toEqual([2, 3])

    // The pointer is still over the first node; the browser extends the selection of the focused one.
    fireEvent.pointerMove(first, { pointerType: 'mouse', pointerId: 1, clientX: 4.25 })
    second.setSelectionRange(0, 3, 'backward')
    fireEvent(document, new Event('selectionchange'))

    expect([second.selectionStart, second.selectionEnd]).toEqual([2, 3])

    fireEvent.pointerUp(first, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 4.25 })

    expect(f.result.current.vimMode).toBe('normal')
    expect([second.selectionStart, second.selectionEnd]).toEqual([2, 3])
  })

  it('cancels a held Shift-click before its native selection arrives', async () => {
    const f = await fixture({ document: { roots: [node('node', 'alpha beta')] } })
    const input = f.input()
    input.focus()
    const pointer = { pointerType: 'mouse', pointerId: 1, button: 0, shiftKey: true }
    fireEvent.pointerDown(input, pointer)
    fireEvent.mouseDown(input, { ...pointer, detail: 1 })
    fireEvent.keyDown(input, { key: 'Escape' })
    f.press('Escape')

    input.setSelectionRange(1, 5)
    fireEvent(document, new Event('selectionchange'))
    fireEvent.pointerUp(input, pointer)

    expect(f.result.current.vimMode).toBe('normal')
    expect(input.selectionEnd - input.selectionStart).toBe(1)
  })

  it('keeps a mouse press through another pointer and lets a new press replace a lost one', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 1)

    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1 })
    input.setSelectionRange(1, 3)
    // A finger touches and lifts while the mouse still drags.
    fireEvent.pointerDown(input, { button: 0, pointerType: 'touch', pointerId: 7, clientX: 5 })
    fireEvent.pointerUp(input, { button: 0, pointerType: 'touch', pointerId: 7, clientX: 5 })

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])

    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 3 })

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])

    f.press('Escape')
    // A touch press whose release never arrived does not hold back the next mouse press.
    fireEvent.pointerDown(input, { button: 0, pointerType: 'touch', pointerId: 8, clientX: 0 })
    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2 })
    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 4 })

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5])

    // Nor does it hold back the next primary touch, after which motions draw the block again.
    f.press('Escape')
    fireEvent.pointerDown(input, { button: 0, pointerType: 'touch', pointerId: 9, isPrimary: true })
    fireEvent.pointerDown(input, { button: 0, pointerType: 'touch', pointerId: 10, isPrimary: true })
    fireEvent.pointerUp(input, { button: 0, pointerType: 'touch', pointerId: 10, isPrimary: true })
    f.press('l')

    expect(input.selectionEnd - input.selectionStart).toBe(1)
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps a rich pointer selection that left the editor within it for Visual commands', async () => {
    const f = await fixture({ document: { roots: [node('node', 'alpha beta')] } })
    const editor = document.createElement('div')
    editor.tabIndex = 0
    editor.textContent = 'alpha beta'
    const next = document.createElement('div')
    next.textContent = 'next'
    document.body.append(editor, next)
    f.bindings().inputRef(editor)
    editor.focus()

    // The pointer is released over the next node, below the last character of this editor.
    fireEvent.pointerDown(editor, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 6 })
    getSelection()!.setBaseAndExtent(editor.firstChild!, 6, next.firstChild!, 2)
    fireEvent.pointerUp(next, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 9 })

    expect(f.result.current.vimMode).toBe('visual')
    expect(getSelection()!.toString()).toBe('beta')

    act(() =>
      f.bindings().onKeyDown({
        currentTarget: editor,
        key: 'd',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
      } as never),
    )

    expect(f.node().text).toBe('alpha ')
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps a held rich selection that left the editor within it for a Visual command typed before the release', async () => {
    const f = await fixture({ document: { roots: [node('node', 'alpha beta')] } })
    const editor = document.createElement('div')
    editor.tabIndex = 0
    editor.textContent = 'alpha beta'
    const next = document.createElement('div')
    next.textContent = 'next'
    document.body.append(editor, next)
    f.bindings().inputRef(editor)
    editor.focus()

    fireEvent.pointerDown(editor, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 6 })
    getSelection()!.collapse(editor.firstChild!, 6)
    // The held pointer moves over the next node, below the last character of this editor.
    fireEvent.pointerMove(next, { pointerType: 'mouse', pointerId: 1, clientX: 9 })
    getSelection()!.setBaseAndExtent(editor.firstChild!, 6, next.firstChild!, 2)

    // The follow leaves the native drag alone, so the selection still reaches into the next node.
    expect(f.result.current.vimMode).toBe('visual')
    expect(getSelection()!.toString()).toContain('next'.slice(0, 2))

    fireEvent.keyDown(editor, { key: 'd' })

    expect(getSelection()!.toString()).toBe('beta')

    act(() =>
      f.bindings().onKeyDown({
        currentTarget: editor,
        key: 'd',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
      } as never),
    )

    expect(f.node().text).toBe('alpha ')
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps a held double-click selection that left a rich editor within it for a key typed before the release', async () => {
    const f = await fixture({ document: { roots: [node('node', 'alpha beta')] } })
    const editor = document.createElement('div')
    editor.tabIndex = 0
    editor.textContent = 'alpha beta'
    const next = document.createElement('div')
    next.textContent = 'next'
    document.body.append(editor, next)
    f.bindings().inputRef(editor)
    editor.focus()

    // The second press of a double click keeps the native word selection and its native follow.
    fireEvent.pointerDown(editor, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 7 })
    fireEvent.mouseDown(editor, { button: 0, detail: 2 })
    act(() => {
      getSelection()!.setBaseAndExtent(editor.firstChild!, 6, next.firstChild!, 2)
      document.dispatchEvent(new Event('selectionchange'))
    })

    expect(f.result.current.vimMode).toBe('visual')
    expect(getSelection()!.toString()).toContain('ne')

    fireEvent.keyDown(editor, { key: 'y' })

    // The range is clamped to the pressed editor before the key reads it.
    expect(getSelection()!.toString()).toBe('beta')
  })

  // @requirement PRODUCT.md §20.2.6
  it('settles a double-click press in a rich editor from the native selection, kept within the editor', async () => {
    const f = await fixture({ document: { roots: [node('node', 'alpha beta')] } })
    const editor = document.createElement('div')
    editor.tabIndex = 0
    editor.textContent = 'alpha beta'
    const next = document.createElement('div')
    next.textContent = 'next'
    document.body.append(editor, next)
    f.bindings().inputRef(editor)
    editor.focus()
    const text = editor.firstChild!
    const follow = (anchor: Node, anchorOffset: number, focus: Node, focusOffset: number): void =>
      act(() => {
        getSelection()!.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
        document.dispatchEvent(new Event('selectionchange'))
      })

    fireEvent.pointerDown(editor, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 7 })
    fireEvent.mouseDown(editor, { button: 0, detail: 2 })
    // A modifier key leaves the press and its native selection alone.
    getSelection()!.collapse(text, 7)
    fireEvent.keyDown(editor, { key: 'Shift' })

    expect(getSelection()!.isCollapsed).toBe(true)

    follow(text, 6, text, 10)

    expect(f.result.current.vimMode).toBe('visual')
    expect(getSelection()!.toString()).toBe('beta')

    // The drag then leaves the editor; the release keeps the range within it.
    follow(text, 6, next.firstChild!, 2)
    fireEvent.pointerUp(editor, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 9 })

    expect(f.result.current.vimMode).toBe('visual')
    expect(getSelection()!.toString()).toBe('beta')
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps the word of a rich editor while a held double-click press that a key gave up moves on', async () => {
    const f = await fixture({ document: { roots: [node('node', 'alpha beta')] } })
    const editor = document.createElement('div')
    editor.tabIndex = 0
    editor.textContent = 'alpha beta'
    document.body.append(editor)
    f.bindings().inputRef(editor)
    editor.focus()
    const text = editor.firstChild!

    fireEvent.pointerDown(editor, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 7 })
    fireEvent.mouseDown(editor, { button: 0, detail: 2 })
    act(() => {
      getSelection()!.setBaseAndExtent(text, 6, text, 10)
      document.dispatchEvent(new Event('selectionchange'))
    })

    expect(f.result.current.vimMode).toBe('visual')

    // A key gives up the press even when it is no Visual command.
    fireEvent.keyDown(editor, { key: 'z' })

    // The native press goes on selecting by word as the pointer moves, which is undone.
    fireEvent.pointerMove(editor, { pointerType: 'mouse', pointerId: 1, clientX: 2 })
    act(() => {
      getSelection()!.setBaseAndExtent(text, 10, text, 0)
      document.dispatchEvent(new Event('selectionchange'))
    })

    expect(f.result.current.vimMode).toBe('visual')
    expect(getSelection()!.toString()).toBe('beta')
  })

  // @requirement PRODUCT.md §20.2.6
  it('stops keeping the selection a key left once a context menu takes the held press', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    const pointer = { pointerType: 'mouse', pointerId: 1 }
    fireEvent.pointerDown(input, { ...pointer, button: 0, clientX: 1.25 })
    input.setSelectionRange(1, 1)
    fireEvent.pointerMove(input, { ...pointer, clientX: 3.25 })
    input.setSelectionRange(1, 3, 'forward')
    fireEvent.keyDown(input, { key: 'o' })
    f.press('o')

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])

    // The menu can swallow the release, so later moves are not those of a held drag.
    fireEvent.contextMenu(input)
    fireEvent.pointerMove(input, { ...pointer, clientX: 4.5 })
    input.setSelectionRange(2, 5, 'forward')
    fireEvent(document, new Event('selectionchange'))

    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5])
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps Normal mode when a Shift press leaves only a caret', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()

    fireEvent.pointerDown(input, { button: 0, shiftKey: true, pointerType: 'mouse', pointerId: 1, clientX: 2.5 })
    act(() => {
      input.setSelectionRange(2, 2)
      document.dispatchEvent(new Event('selectionchange'))
    })

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])
  })

  // @requirement PRODUCT.md §20.2.6
  it('leaves character Visual mode when a held Shift press collapses the native selection', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 0)
    f.press('v')
    f.press('l')

    // A Shift press extends natively; one that leaves only a caret leaves Visual mode with its range.
    fireEvent.pointerDown(input, { button: 0, shiftKey: true, pointerType: 'mouse', pointerId: 1, clientX: 0.5 })
    act(() => {
      input.setSelectionRange(0, 0)
      document.dispatchEvent(new Event('selectionchange'))
    })

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.vimTextCommandState.commandState.visualAnchor).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.6
  it('draws the block caret again after a context-menu press that never releases', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 1)

    fireEvent.pointerDown(input, { button: 0, ctrlKey: true, pointerType: 'mouse' })
    fireEvent.contextMenu(input)
    f.press('l')

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2])
  })

  // @requirement PRODUCT.md §20.2.6
  it('leaves an active image caret when a pointer selection enters Visual mode', async () => {
    const f = await fixture({ document: { roots: [image('abcd')] } })
    const input = f.input()
    input.focus()
    f.press('$')
    f.press('l')

    expect(f.result.current.imageCaretNodeId).toBe('node')

    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', clientX: 1 })
    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', clientX: 2 })

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])
    expect(f.result.current.imageCaretNodeId).toBeUndefined()

    f.press('Escape')
    f.sync()

    expect(f.result.current.imageCaretNodeId).toBeUndefined()
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])
  })

  // @requirement PRODUCT.md §20.2.6
  it('starts a new selection on an ordinary Visual press and returns to Normal when it releases a caret', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 0)
    f.press('v')
    f.press('l')

    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2])

    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', clientX: 4 })

    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 0])

    // The held press moves only within one character, so it has already left Visual mode, as a click
    // in Vim does.
    input.setSelectionRange(4, 4)
    fireEvent.pointerMove(input, { pointerType: 'mouse', clientX: 4.5 })

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([4, 4])

    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', clientX: 4.5 })

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([4, 5])

    f.press('x')

    expect(f.node().text).toBe('abcdf')
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps the mode and selection for modified, touch, pen, cancelled and outside presses', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    // Each result is the mode while the press is held, then the mode and selection after it ends.
    const gesture = (init: PointerEventInit, release: 'up' | 'cancel' = 'up', target: Element = input) => {
      fireEvent.pointerDown(target, { button: 0, pointerType: 'mouse', clientX: 1, ...init })
      fireEvent.pointerMove(target, { clientX: 3 })
      act(() => {
        input.setSelectionRange(1, 4)
        document.dispatchEvent(new Event('selectionchange'))
      })
      const held = f.result.current.vimMode
      if (release === 'up') fireEvent.pointerUp(target, { button: 0, clientX: 3 })
      else fireEvent.pointerCancel(target, { clientX: 3 })
      return [held, f.result.current.vimMode, input.selectionStart, input.selectionEnd]
    }

    expect(gesture({ metaKey: true })).toEqual(['normal', 'normal', 1, 4])
    expect(gesture({ ctrlKey: true })).toEqual(['normal', 'normal', 1, 4])
    expect(gesture({ altKey: true })).toEqual(['normal', 'normal', 1, 4])
    expect(gesture({ pointerType: 'touch' })).toEqual(['normal', 'normal', 1, 4])
    expect(gesture({ pointerType: 'pen' })).toEqual(['normal', 'normal', 1, 4])
    expect(gesture({}, 'cancel')).toEqual(['visual', 'normal', 1, 4])
    expect(gesture({}, 'up', document.body)).toEqual(['normal', 'normal', 1, 4])

    input.setSelectionRange(0, 0)
    f.press('v')
    f.press('l')

    // A Command press keeps the native selection for its own action, such as opening a link, but it
    // is a primary press, so it ends character Visual mode (PRODUCT §20.2.6).
    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', metaKey: true })
    act(() =>
      f
        .bindings()
        .onMouseDown({ currentTarget: input, button: 0, metaKey: true, preventDefault: () => undefined } as never),
    )

    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2])

    fireEvent.pointerUp(input, { button: 0 })

    expect(f.result.current.vimMode).toBe('normal')
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['click', 3, 'normal', [3, 4]],
    ['drag', 6, 'visual', [3, 7]],
  ] as const)(
    'leaves the selection of a %s that focuses another editor to the native press',
    async (_gesture, releaseX, mode, selection) => {
      const f = await fixture({ document: { roots: [node('a', 'first'), node('b', 'second line')] } })
      const first = f.input('a')
      const second = f.input('b')
      act(() => f.store.selectNode('a', 0))
      first.focus()
      second.setSelectionRange(3, 3)

      fireEvent.pointerDown(second, { button: 0, pointerType: 'mouse', clientX: 3 })
      await act(async () => {
        second.focus()
        f.store.selectNode('b', 0)
      })

      // The focus pass must not draw the Normal block at the stale focus cursor: that block would
      // become the anchor of the native drag.
      expect([second.selectionStart, second.selectionEnd]).toEqual([3, 3])

      fireEvent.pointerUp(second, { button: 0, pointerType: 'mouse', clientX: releaseX })

      expect(f.result.current.vimMode).toBe(mode)
      expect([second.selectionStart, second.selectionEnd]).toEqual(selection)
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it('keeps a touch press through the press and release of a primary pen', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    const touch = { button: 0, pointerType: 'touch', pointerId: 9, isPrimary: true }
    const pen = { button: 0, pointerType: 'pen', pointerId: 11, isPrimary: true }

    fireEvent.pointerDown(input, touch)
    input.setSelectionRange(2, 2)
    // Only a new primary pointer of the held type proves that the touch was lifted.
    fireEvent.pointerDown(input, pen)
    fireEvent.pointerUp(input, pen)

    // The touch press still owns the selection, so its caret is not yet a block.
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])

    fireEvent.pointerUp(input, touch)

    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps character Visual mode and its range for a press outside every editor', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 0)
    f.press('v')
    f.press('l')
    const pointer = { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 4 }

    // Such as a press on a row control that keeps focus in the editor: it replaces no selection.
    fireEvent.pointerDown(document.body, pointer)

    expect(f.result.current.vimMode).toBe('visual')

    fireEvent.pointerUp(document.body, pointer)

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2])
  })

  // @requirement PRODUCT.md §20.2.6
  it('leaves the Normal block on the pressed character when a click ends whole-node Visual mode', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    f.press('V')
    // A count typed before the click does not apply after it.
    f.press('2')
    const pointer = { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 2.75 }

    // A single click on the right half of `c`, where the native press leaves its caret after it.
    fireEvent.pointerDown(input, pointer)
    fireEvent.mouseDown(input, { ...pointer, detail: 1 })
    input.setSelectionRange(3, 3)
    fireEvent.pointerUp(input, pointer)

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])

    f.press('x')

    expect(f.node().text).toBe('abdef')
  })

  // @requirement PRODUCT.md §20.2.6
  it.each(['pointer cancel', 'window blur'] as const)(
    'keeps whole-node Visual mode when a %s ends a press on its text without a release',
    async (ending) => {
      const f = await fixture({ document: { roots: [node('a', 'abcdef'), node('b', 'uvwxyz')] } })
      f.input('a').focus()
      const second = f.input('b')
      f.press('V', {}, 'a')
      f.press('j', {}, 'a')

      expect(document.activeElement).toBe(second)

      fireEvent.pointerDown(second, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.25 })
      act(() => {
        if (ending === 'pointer cancel') fireEvent.pointerCancel(second, { pointerType: 'mouse', pointerId: 1 })
        else globalThis.dispatchEvent(new Event('blur'))
      })

      expect(f.result.current.vimMode).toBe('visual-node')
      expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'b' })
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each(['Control', 'Alt', 'Meta'])('keeps following a held press through the %s key alone', async (key) => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()

    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 1.25 })
    input.setSelectionRange(1, 1)
    fireEvent.keyDown(input, { key })
    fireEvent.pointerMove(input, { pointerType: 'mouse', pointerId: 1, clientX: 3.25 })
    input.setSelectionRange(1, 3, 'forward')
    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1, clientX: 3.25 })

    expect(f.result.current.vimMode).toBe('visual')
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('bcd')
  })

  // @requirement PRODUCT.md §20.2.6
  it('leaves the selection of a held Insert-mode press to the browser after a key', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] }, mode: 'insert' })
    const input = f.input()
    input.focus()
    const pointer = { pointerType: 'mouse', pointerId: 1 }

    fireEvent.pointerDown(input, { ...pointer, button: 0, clientX: 1.25 })
    input.setSelectionRange(1, 1)
    fireEvent.keyDown(input, { key: 'ArrowRight' })
    fireEvent.pointerMove(input, { ...pointer, clientX: 4.25 })
    input.setSelectionRange(1, 4, 'forward')
    fireEvent(document, new Event('selectionchange'))

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])

    fireEvent.pointerUp(input, { ...pointer, button: 0, clientX: 4.25 })

    expect(f.result.current.vimMode).toBe('insert')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps the selection a key left through several moves before the next selection change', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    const pointer = { pointerType: 'mouse', pointerId: 1 }
    fireEvent.pointerDown(input, { ...pointer, button: 0, clientX: 1.25 })
    input.setSelectionRange(1, 1)
    fireEvent.pointerMove(input, { ...pointer, clientX: 3.25 })
    input.setSelectionRange(1, 3, 'forward')
    fireEvent.keyDown(input, { key: 'o' })
    f.press('o')

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])

    // The browser extends its drag after each move, and two moves can arrive before it reports the
    // selection change.
    fireEvent.pointerMove(input, { ...pointer, clientX: 4.25 })
    input.setSelectionRange(1, 5, 'forward')
    fireEvent.pointerMove(input, { ...pointer, clientX: 5.25 })
    input.setSelectionRange(1, 6, 'forward')
    fireEvent(document, new Event('selectionchange'))

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
  })

  // @requirement PRODUCT.md §20.2.6
  it('leaves a field outside the editors alone while the press a key gave up is still held', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    const field = document.createElement('textarea')
    field.value = 'query'
    document.body.append(field)
    const pointer = { pointerType: 'mouse', pointerId: 1 }
    fireEvent.pointerDown(input, { ...pointer, button: 0, clientX: 1.25 })
    input.setSelectionRange(1, 1)

    // A key gives up the press and moves focus to a field that is not a node editor, as Search does.
    fireEvent.keyDown(input, { key: 'f', metaKey: true })
    field.focus()
    field.setSelectionRange(2, 2)
    fireEvent.pointerMove(input, { ...pointer, clientX: 3.25 })
    field.setSelectionRange(4, 4)
    fireEvent(document, new Event('selectionchange'))

    expect([field.selectionStart, field.selectionEnd]).toEqual([4, 4])

    fireEvent.pointerUp(input, { ...pointer, button: 0, clientX: 3.25 })

    expect([field.selectionStart, field.selectionEnd]).toEqual([4, 4])

    // A press in that field leaves its selection to the field too.
    field.setSelectionRange(1, 2)
    fireEvent.pointerDown(field, { ...pointer, button: 0 })

    expect([field.selectionStart, field.selectionEnd]).toEqual([1, 2])
  })

  // @requirement PRODUCT.md §20.2.6
  it('keeps a one-character Visual range under a Command press for its own action', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(2, 2)
    f.press('v')

    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])

    fireEvent.pointerDown(input, { button: 0, pointerType: 'mouse', pointerId: 1, metaKey: true, clientX: 4 })

    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 3])
  })

  // @requirement PRODUCT.md §20.2.6
  it.each(['context menu', 'new press'] as const)(
    'stops keeping the selection a key left, without restoring it, when a %s takes the held press',
    async (ending) => {
      const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
      const input = f.input()
      input.focus()
      const pointer = { pointerType: 'mouse', pointerId: 1 }
      fireEvent.pointerDown(input, { ...pointer, button: 0, clientX: 1.25 })
      input.setSelectionRange(1, 1)
      fireEvent.pointerMove(input, { ...pointer, clientX: 3.25 })
      input.setSelectionRange(1, 3, 'forward')
      fireEvent.keyDown(input, { key: 'o' })
      f.press('o')
      // The move finds the selection the key left, and the browser then extends its drag.
      fireEvent.pointerMove(input, { ...pointer, clientX: 4.5 })
      input.setSelectionRange(2, 5, 'forward')

      // A Shift press, whose release was lost, keeps the native selection it extends.
      if (ending === 'context menu') fireEvent.contextMenu(input)
      else fireEvent.pointerDown(input, { ...pointer, button: 0, shiftKey: true, clientX: 4.5 })
      fireEvent(document, new Event('selectionchange'))
      fireEvent.pointerUp(input, { ...pointer, button: 0, shiftKey: ending === 'new press', clientX: 4.5 })

      expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5])
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it('forgets a held press when its listeners are installed again', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    const pointer = { pointerType: 'mouse', pointerId: 1 }
    fireEvent.pointerDown(input, { ...pointer, button: 0, clientX: 1.25 })
    input.setSelectionRange(1, 1)
    fireEvent.pointerMove(input, { ...pointer, clientX: 3.25 })
    input.setSelectionRange(1, 3, 'forward')

    expect(f.result.current.vimMode).toBe('visual')

    // The new listeners never saw the press, so its later selection and release are not followed.
    act(() => f.changeShortcuts({ ...APPLE_SHORTCUTS }))
    input.setSelectionRange(1, 5, 'forward')
    fireEvent(document, new Event('selectionchange'))
    fireEvent.pointerUp(input, { ...pointer, button: 0, clientX: 3.25 })

    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 5])
  })

  // @requirement PRODUCT.md §20.2.6
  it('draws no block on the pressed editor for a paste that completes while the press is held', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 1)
    f.clipboard.current = { kind: 'text', text: 'XY' }
    const pointer = { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 4.25 }

    act(() => f.bindings().onPaste({ currentTarget: input, preventDefault: () => undefined } as never))
    // The press arrives while the clipboard read is pending, and the paste then completes.
    fireEvent.pointerDown(input, pointer)
    input.setSelectionRange(4, 4)
    await act(async () => undefined)

    expect(f.node().text).not.toBe('abcdef')
    expect([input.selectionStart, input.selectionEnd]).toEqual([4, 4])

    fireEvent.pointerUp(input, pointer)

    expect(input.selectionEnd - input.selectionStart).toBe(1)
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['an image node', image('ab'), 'node', [2, 2]],
    ['a text node', node('node', 'ab'), undefined, [1, 2]],
  ] as const)('settles a click past the text of %s on its last cell', async (_case, pressed, imageCaret, native) => {
    const f = await fixture({ document: { roots: [pressed] } })
    const input = f.input()
    input.focus()
    const pointer = { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 2.5 }

    fireEvent.pointerDown(input, pointer)
    input.setSelectionRange(2, 2)
    fireEvent.pointerUp(input, pointer)
    f.sync()

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.imageCaretNodeId).toBe(imageCaret)
    expect([input.selectionStart, input.selectionEnd]).toEqual(native)
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['its release', 'pointerUp', [2, 4]],
    ['a cancel', 'pointerCancel', [0, 2]],
  ] as const)('remembers the range of a double-click drag for gv only at %s', async (_end, end, restored) => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] } })
    const input = f.input()
    input.focus()
    input.setSelectionRange(0, 1)
    f.press('v')
    f.press('l')
    f.press('Escape')
    const pointer = { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 2 }

    // The held drag follows the native word selection in Visual mode before it ends.
    fireEvent.pointerDown(input, pointer)
    fireEvent.mouseDown(input, { button: 0, detail: 2, clientX: 2 })
    act(() => {
      input.setSelectionRange(2, 4)
      document.dispatchEvent(new Event('selectionchange'))
    })

    expect(f.result.current.vimMode).toBe('visual')

    fireEvent[end](input, pointer)
    f.press('Escape')
    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('visual')
    expect([input.selectionStart, input.selectionEnd]).toEqual(restored)
  })
})

describe('Vim editing switch', () => {
  it('switches without a focused editor using the store caret', async () => {
    const f = await fixture({ document: { roots: [image('abc')] } })

    act(() => f.store.selectNode('node', 3))
    act(() => f.result.current.setVimEditing(true))

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.imageCaretNodeId).toBe('node')

    act(() => f.result.current.setVimEditing(false))

    expect(f.result.current.vimMode).toBe('insert')
    expect(f.result.current.imageCaretNodeId).toBeUndefined()
    expect(document.activeElement).toBe(document.body)
  })

  it('moves a focused image caret to the end of the text when Vim editing is disabled', async () => {
    const f = await fixture({ document: { roots: [image('ab')] } })
    const input = f.input()

    act(() => f.store.selectNode('node', 0))
    act(() => input.focus())
    f.press('$')
    f.press('l')

    expect(f.result.current.imageCaretNodeId).toBe('node')

    act(() => f.result.current.setVimEditing(false))
    f.sync()

    expect(f.result.current.vimMode).toBe('insert')
    expect(f.result.current.imageCaretNodeId).toBeUndefined()
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])
    expect(document.activeElement).toBe(input)
  })

  it('discards structural recording when Vim editing is disabled', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abc')] } })
    const input = f.input()

    act(() => f.store.selectNode('node', 0))
    act(() => input.focus())
    f.press('o')

    expect(f.result.current.vimMode).toBe('insert')

    const opened = f.snapshot().location.selectedNodeId

    f.type('new', opened)
    act(() => f.input(opened).focus())

    act(() => f.result.current.setVimEditing(false))
    act(() => f.result.current.setVimEditing(true))
    act(() => f.store.selectNode(opened, 0))
    f.press('.', {}, opened)

    expect(f.snapshot().document.roots.map((root) => root.text)).toEqual(['abc', 'new'])
  })

  it('keeps a multi-character selection when Vim editing is enabled', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcdef')] }, mode: 'insert' })
    const input = f.input()

    act(() => f.store.selectNode('node', 0))
    act(() => input.focus())
    input.setSelectionRange(1, 4)

    act(() => f.result.current.setVimEditing(true))

    expect(f.result.current.vimMode).toBe('normal')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
  })

  it('changes only the mode while the document is still loading', () => {
    const store = new EditorStore(
      {
        load: async () => null,
        save: async () => undefined,
        readClipboard: async () => ({ kind: 'text', text: '' }),
        writeAttachment: async () => undefined,
        cleanupAttachments: async () => undefined,
      },
      () => 'node',
    )
    const hook = renderHook(() => {
      const [vimMode, setVimMode] = useState<VimMode>('normal')
      return {
        ...useNodeInputBindings({ store, onPreviewAttachment: vi.fn(), vimEnabled: true, vimMode, setVimMode }),
        vimMode,
      }
    })

    act(() => hook.result.current.setVimEditing(false))

    expect(hook.result.current.vimMode).toBe('insert')

    act(() => hook.result.current.setVimEditing(true))

    expect(hook.result.current.vimMode).toBe('normal')
  })
})

describe('drag caret freeze', () => {
  it('does not replay a released caret after a newer focus intent', async () => {
    const f = await fixture({ document: { roots: [node('node', 'hello'), node('peer', 'Other')] } })
    const source = f.input('node')
    const peer = f.input('peer')
    source.focus()
    source.setSelectionRange(2, 2)

    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => {
      f.result.current.dragFreeze.end(7)
      f.store.selectNode('peer', 1)
    })
    await act(async () => undefined)

    expect(document.activeElement).toBe(peer)
    expect([peer.selectionStart, peer.selectionEnd]).toEqual([1, 2])
  })

  it('keeps a new drag frozen when the previous release has not rendered', async () => {
    const f = await fixture()
    const input = f.input()
    input.focus()
    input.setSelectionRange(2, 2)

    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => f.result.current.dragFreeze.end(7))
    input.setSelectionRange(3, 3)

    act(() => f.result.current.dragFreeze.begin('node', 8))
    f.rerender()
    await act(async () => undefined)

    expect(document.activeElement).not.toBe(input)

    act(() => f.result.current.dragFreeze.end(8))

    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(3)
  })

  it('retains the image caret and saved text return position through a move focus intent', async () => {
    const f = await fixture({ document: { roots: [image('hello'), node('peer', 'Other')] } })
    const input = f.input()

    act(() => f.store.selectNode('node', 4))
    f.press('l')

    expect(f.result.current.imageCaretNodeId).toBe('node')

    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => {
      f.store.moveNodeToParent('node', 'peer', 0)
      f.result.current.dragFreeze.end(7)
    })
    await act(async () => undefined)

    expect(document.activeElement).toBe(input)
    expect(f.result.current.imageCaretNodeId).toBe('node')
    expect(input.selectionStart).toBe(5)

    f.press('h')

    expect(f.result.current.imageCaretNodeId).toBeUndefined()
    expect(input.selectionStart).toBe(4)
  })

  it('collapses a transient selection and restores focus and the captured caret on release', async () => {
    const f = await fixture(),
      input = f.input()
    input.focus()
    input.setSelectionRange(1, 3)

    act(() => f.result.current.dragFreeze.begin('node', 7))

    expect(document.activeElement).not.toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1])

    act(() => f.result.current.dragFreeze.end(7))

    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1])
  })

  it.each([
    ['an ordinary text click keeps Replace mode through the blur', false, 'replace'],
    ['a held press that becomes a node drag ends Replace mode at the blur', true, 'normal'],
  ] as const)('%s', async (_name, dragged, expected) => {
    const f = await fixture({ mode: 'replace' })
    f.input().focus()

    act(() => f.bindings().onMouseDown({ currentTarget: f.input(), button: 0 } as never))
    if (dragged) act(() => f.result.current.dragFreeze.begin('node', 7))

    act(() => f.bindings().onBlur())

    expect(f.result.current.vimMode).toBe(expected)
  })

  it.each(['pointerup', 'pointercancel'])(
    'ends a Replace click intent on a %s that no input receives, so the next blur returns to Normal',
    async (type) => {
      const f = await fixture({ mode: 'replace' })
      f.input().focus()

      act(() => f.bindings().onMouseDown({ currentTarget: f.input(), button: 0 } as never))
      globalThis.dispatchEvent(new Event(type))
      act(() => vi.advanceTimersByTime(1))
      act(() => f.bindings().onBlur())

      expect(f.result.current.vimMode).toBe('normal')
    },
  )

  it('ignores other pointers and restores exactly once for its own pointer', async () => {
    const f = await fixture(),
      input = f.input()
    input.focus()
    input.setSelectionRange(2, 2)

    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => f.result.current.dragFreeze.end(8))

    expect(document.activeElement).not.toBe(input)

    act(() => f.result.current.dragFreeze.end(7))

    expect(document.activeElement).toBe(input)

    input.setSelectionRange(3, 3)

    act(() => f.result.current.dragFreeze.end(7))

    expect(input.selectionStart).toBe(3)
  })

  it.each(['unspecified', 'cancel', 'up'])('restores the caret on %s release', async (path) => {
    const f = await fixture(),
      input = f.input()
    input.focus()
    input.setSelectionRange(2, 2)

    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => {
      if (path === 'unspecified') f.result.current.dragFreeze.end()
      else if (path === 'cancel') fireEvent.pointerCancel(window, { pointerId: 7 })
      else fireEvent.pointerUp(window, { pointerId: 7 })
    })

    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(2)
  })

  it('leaves a frozen caret unrestored on unmount', async () => {
    const f = await fixture(),
      input = f.input()
    input.focus()

    act(() => f.result.current.dragFreeze.begin('node', 7))
    f.unmount()
    fireEvent.pointerUp(window, { pointerId: 7 })

    expect(document.activeElement).not.toBe(input)
  })

  it('finishes another focused editor through blur and keeps its focus when a drag starts from a different row', async () => {
    const f = await fixture({ document: { roots: [node('node', 'alpha'), node('peer', 'beta')] } })
    f.input('node')
    const focused = f.input('peer')
    focused.focus()
    focused.setSelectionRange(1, 1)
    let blurs = 0
    focused.addEventListener('blur', () => blurs++)

    act(() => f.result.current.dragFreeze.begin('node', 7))

    expect(blurs).toBe(1)
    expect(document.activeElement).toBe(focused)
    expect([focused.selectionStart, focused.selectionEnd]).toEqual([1, 1])

    act(() => f.result.current.dragFreeze.end(7))

    expect(document.activeElement).toBe(focused)
  })

  it('does not touch the caret when the source is not active or is missing', async () => {
    const f = await fixture(),
      input = f.input()
    input.setSelectionRange(1, 3)

    act(() => f.result.current.dragFreeze.begin('missing', 7))
    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => f.result.current.dragFreeze.end(7))

    expect(document.activeElement).not.toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])
  })

  it('replaces an old freeze for a new pointer and tolerates an unregistered source', async () => {
    const f = await fixture(),
      input = f.input()
    input.focus()

    act(() => f.result.current.dragFreeze.begin('node', 7))
    input.focus()
    input.setSelectionRange(3, 3)

    act(() => f.result.current.dragFreeze.begin('node', 8))
    fireEvent.pointerUp(window, { pointerId: 7 })

    expect(document.activeElement).not.toBe(input)

    act(() => f.bindings().inputRef(null))
    act(() => f.result.current.dragFreeze.end(8))

    expect(document.activeElement).not.toBe(input)
  })

  it.each(['normal', 'replace'] as const)('preserves the %s mode contract through freeze and blur', async (mode) => {
    const f = await fixture({ mode }),
      input = f.input()
    input.focus()

    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => f.bindings().onBlur())
    act(() => f.result.current.dragFreeze.end(7))

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.imageCaretNodeId).toBeUndefined()
    expect(document.activeElement).toBe(input)
  })

  it('restores a collapsed caret in a contenteditable input', async () => {
    const f = await fixture(),
      input = document.createElement('div')
    input.contentEditable = 'true'
    input.tabIndex = 0
    input.textContent = 'hello'
    document.body.append(input)

    f.bindings().inputRef(input)
    input.focus()
    const selection = getSelection()!,
      range = document.createRange()

    range.setStart(input.firstChild!, 1)
    range.setEnd(input.firstChild!, 3)
    selection.removeAllRanges()
    selection.addRange(range)
    act(() => f.result.current.dragFreeze.begin('node', 7))

    expect(document.activeElement).not.toBe(input)

    act(() => f.result.current.dragFreeze.end(7))

    expect(document.activeElement).toBe(input)
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorOffset).toBe(1)
  })

  it('restores the caret across an attached image without rewriting the image indicator', async () => {
    const f = await fixture({ document: { roots: [image('hello')] } }),
      input = f.input()

    act(() => f.store.selectNode('node', 5))

    expect(f.result.current.imageCaretNodeId).toBe('node')

    act(() => f.result.current.dragFreeze.begin('node', 7))
    act(() => f.result.current.dragFreeze.end(7))

    expect(f.result.current.imageCaretNodeId).toBe('node')
    expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5])
  })
})

describe('gv', () => {
  const siblings = (): TreeNode[] => [node('a', 'A'), node('b', 'B'), node('c', 'C'), node('d', 'D')]

  it('restores a whole-node range in both directions after Escape', async () => {
    const f = await fixture({ document: { roots: siblings() } })

    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('j')
    f.press('Escape')
    act(() => f.store.selectNode('d', 0))
    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('visual-node')
    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'c' })
    expect(f.snapshot().location.selectedNodeId).toBe('c')

    f.press('o')
    f.press('Escape')
    act(() => f.store.selectNode('d', 0))
    f.press('g')
    f.press('v')

    expect(f.result.current.selection).toEqual({ anchorId: 'c', focusId: 'b' })
    expect(f.snapshot().location.selectedNodeId).toBe('b')
  })

  it('does nothing without a remembered selection and from a Visual mode', async () => {
    const f = await fixture({ document: { roots: siblings() } })

    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.selection).toBeUndefined()

    f.press('V')
    f.press('g')
    f.press('v')

    expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'a' })
  })

  it('selects the incoming nodes after a whole-node Visual put', async () => {
    const f = await fixture({ document: { roots: siblings() } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('j')
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'D'])

    const incoming = f.snapshot().document.roots[1]!.id

    expect(incoming).not.toBe('b')

    act(() => f.store.selectNode('d', 0))
    f.press('g')
    f.press('v')

    expect(f.result.current.selection).toEqual({ anchorId: incoming, focusId: incoming })
    expect(f.snapshot().location.selectedNodeId).toBe(incoming)
  })

  it('selects the whole incoming forest for a counted put', async () => {
    const f = await fixture({ document: { roots: siblings() } })

    f.press('V')
    f.press('j')
    f.press('y')
    act(() => f.store.selectNode('d', 0))
    f.press('V')
    f.press('2')
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'B', 'C', 'A', 'B', 'A', 'B'])

    const ids = f
      .snapshot()
      .document.roots.slice(3)
      .map((item) => item.id)

    act(() => f.store.selectNode('a', 0))
    f.press('g')
    f.press('v')

    expect(f.result.current.selection).toEqual({ anchorId: ids[0], focusId: ids[3] })
  })

  it('keeps the moved range after a shift', async () => {
    const f = await fixture({ document: { roots: siblings() } })

    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('j')
    f.press('>')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'd'])

    f.press('Escape')
    act(() => f.store.selectNode('d', 0))
    f.press('g')
    f.press('v')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'c' })
    expect(f.snapshot().location.selectedNodeId).toBe('c')
  })

  it('is invalid after the range lost, replaced, or gained a node', async () => {
    const f = await fixture({ document: { roots: siblings() } })

    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('j')
    f.press('Escape')
    // A node inserted before the range leaves it contiguous; one inserted between its ends does not.
    act(() => f.store.selectNode('a', 0))
    f.press('o')
    f.type('M')
    f.press('Escape')
    f.press('g')
    f.press('v')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'c' })

    f.press('Escape')
    act(() => f.store.selectNode('b', 0))
    f.press('o')
    f.type('N')
    f.press('Escape')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'M', 'B', 'N', 'C', 'D'])

    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.selection).toBeUndefined()

    // A new Visual selection replaces the invalid memory; deleting its nodes invalidates it again.
    act(() => f.store.selectNode('c', 0))
    f.press('V')
    f.press('Escape')
    act(() => f.store.selectNode('c', 0))
    f.press('d')
    f.press('d')
    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('normal')

    f.press('u')
    f.press('g')
    f.press('v')

    expect(f.result.current.selection).toEqual({ anchorId: 'c', focusId: 'c' })
  })

  it('does nothing while a collapsed fold hides the range and restores it once expanded', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'A', [node('a1', 'A1'), node('a2', 'A2')]), node('b', 'B')] },
    })

    f.press('z')
    f.press('o')
    act(() => f.store.selectNode('a1', 0))
    f.press('V')
    f.press('j')
    f.press('Escape')
    act(() => f.store.selectNode('a', 0))
    f.press('z')
    f.press('c')
    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('normal')

    f.press('z')
    f.press('o')
    f.press('g')
    f.press('v')

    expect(f.result.current.selection).toEqual({ anchorId: 'a1', focusId: 'a2' })
  })

  it('does nothing after the displayed location changed', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A', [node('a1', 'A1')]), node('b', 'B')] } })

    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('Escape')
    act(() => f.store.selectNode('a', 0))
    act(() => f.store.enter())
    f.press('g', {}, 'a1')
    f.press('v', {}, 'a1')

    expect(f.result.current.vimMode).toBe('normal')
  })

  it('restores a character selection with its direction and live endpoints in another node', async () => {
    const f = await fixture({ document: { roots: [node('a', 'foo bar'), node('b', 'xyz')] } })
    f.input('a').setSelectionRange(0, 0)

    f.press('v')
    f.press('l')
    f.press('l')
    f.press('o')
    f.press('Escape')
    act(() => f.store.selectNode('b', 0))
    f.input('b').setSelectionRange(0, 0)

    f.press('g', {}, 'b')
    f.press('v', {}, 'b')

    expect(f.result.current.vimMode).toBe('visual')
    expect(f.snapshot().location.selectedNodeId).toBe('a')
    expect([f.input('a').selectionStart, f.input('a').selectionEnd]).toEqual([0, 3])

    // The anchor is the right end after `o`, so moving the focus right shortens the selection.
    f.press('l', {}, 'a')

    expect([f.input('a').selectionStart, f.input('a').selectionEnd]).toEqual([1, 3])
  })

  it('does nothing after the remembered character was deleted and left the node empty', async () => {
    const f = await fixture({ document: { roots: [node('a', 'x')] } })
    f.input('a').setSelectionRange(0, 0)

    f.press('v')
    f.press('d')

    expect(f.node('a').text).toBe('')

    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('normal')
  })

  it('selects the incoming text after a character Visual put and ignores a stale offset', async () => {
    const f = await fixture({ document: { roots: [node('a', 'red blue')] } })
    f.input('a').setSelectionRange(0, 0)

    f.press('v')
    f.press('l')
    f.press('l')
    f.press('y')
    f.input('a').setSelectionRange(4, 4)

    f.press('v')
    f.press('3')
    f.press('l')
    f.press('p')

    expect(f.node('a').text).toBe('red red')

    f.press('Escape')
    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('visual')
    expect([f.input('a').selectionStart, f.input('a').selectionEnd]).toEqual([4, 7])

    f.press('Escape')
    f.press('x')
    f.press('x')
    f.press('x')
    f.press('x')

    expect(f.node('a').text).toBe('red')

    f.press('g')
    f.press('v')

    expect(f.result.current.vimMode).toBe('normal')
  })
})
