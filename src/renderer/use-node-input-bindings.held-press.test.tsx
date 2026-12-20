// @vitest-environment jsdom

import { act, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { fixture, image, installNodeInputBindingsLifecycle, node } from './test/node-input-bindings-fixture'

// jsdom lays out no text, so the character hit test is replaced: each character is one pixel wide,
// and a pointer's `clientX` names the character under it (2.25 and 2.75 are both halves of 2).
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: vi.fn((_element: HTMLElement, x: number) => Math.floor(x)),
}))

installNodeInputBindingsLifecycle()

describe('useNodeInputBindings', () => {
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
