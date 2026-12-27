// @vitest-environment jsdom

import { act, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { fixture, installNodeInputBindingsLifecycle, node } from './test/node-input-bindings-fixture'

// jsdom lays out no text, so the character hit test is replaced: each character is one pixel wide,
// and a pointer's `clientX` names the character under it (2.25 and 2.75 are both halves of 2).
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: vi.fn((_element: HTMLElement, x: number) => Math.floor(x)),
}))

installNodeInputBindingsLifecycle()

describe('useNodeInputBindings', () => {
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

  // Chromium can paint a selection that a held press extended before it sends the selection event.
  it('marks the selection of a held press in the next frame without a selection event', async () => {
    const f = await fixture()
    const input = f.input()
    act(() => f.result.current.setVimMode('insert'))
    input.focus()
    const marked = () => input.classList.contains('node-input-text-selected')

    fireEvent.pointerDown(input, { button: 0, buttons: 1, pointerType: 'mouse', pointerId: 1 })
    input.setSelectionRange(0, 5)

    await vi.waitFor(() => expect(marked()).toBe(true))

    fireEvent.pointerMove(input, { buttons: 1, pointerType: 'mouse', pointerId: 1 })
    input.setSelectionRange(0, 0)

    await vi.waitFor(() => expect(marked()).toBe(false))

    // A pointer that only passes over the text schedules nothing.
    const request = vi.spyOn(globalThis, 'requestAnimationFrame')
    fireEvent.pointerUp(input, { button: 0, pointerType: 'mouse', pointerId: 1 })
    request.mockClear()
    fireEvent.pointerMove(input, { buttons: 0, pointerType: 'mouse', pointerId: 1 })

    expect(request).not.toHaveBeenCalled()

    request.mockRestore()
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
      expect(f.result.current.vimTextCommandState.commandState.visualAnchor).toBeUndefined()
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

  // @requirement PRODUCT.md §20.2.8
  it('clears the selection that a held Shift press extended when its row starts a node drag', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcdef'), node('b', 'second')] } })
    const first = f.input('a')
    act(() => f.store.selectNode('a', 1))
    first.focus()
    first.setSelectionRange(1, 1)

    // Chromium extends the selection of the focused editor and leaves the focus there.
    fireEvent.pointerDown(f.input('b'), { button: 0, pointerType: 'mouse', pointerId: 1, shiftKey: true })
    first.setSelectionRange(1, 6)
    fireEvent(document, new Event('selectionchange'))

    expect(f.result.current.vimMode).toBe('visual')

    act(() => f.result.current.dragFreeze.begin('b', 1))
    f.sync()

    expect(f.result.current.vimMode).toBe('normal')
    expect(first.selectionEnd - first.selectionStart).toBe(1)

    const block = [first.selectionStart, first.selectionEnd]
    fireEvent(document, new Event('selectionchange'))
    fireEvent.pointerUp(f.input('b'), { button: 0, pointerType: 'mouse', pointerId: 1 })
    act(() => f.result.current.dragFreeze.end(1))
    f.sync()

    expect(f.result.current.vimMode).toBe('normal')
    expect([first.selectionStart, first.selectionEnd]).toEqual(block)
  })
})
