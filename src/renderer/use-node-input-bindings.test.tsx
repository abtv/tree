// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { EditorStore } from '../application/editor-store'
import { fixture, image, installNodeInputBindingsLifecycle, node } from './test/node-input-bindings-fixture'
import { useNodeInputBindings } from './use-node-input-bindings'
import type { VimMode } from './vim-editing'
import { getCaret, setCaret } from './editor-dom'
import * as revealModule from './viewport-reveal'

// jsdom lays out no text, so the character hit test is replaced: each character is one pixel wide,
// and a pointer's `clientX` names the character under it (2.25 and 2.75 are both halves of 2).
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: vi.fn((_element: HTMLElement, x: number) => Math.floor(x)),
}))

installNodeInputBindingsLifecycle()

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
