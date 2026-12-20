// @vitest-environment jsdom

import { act, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { fixture, image, installNodeInputBindingsLifecycle, node } from './test/node-input-bindings-fixture'

// jsdom lays out no text, so the character hit test is replaced: each character is one pixel wide,
// and a pointer's `clientX` names the character under it (2.25 and 2.75 are both halves of 2).
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: vi.fn((_element: HTMLElement, x: number) => Math.floor(x)),
}))

installNodeInputBindingsLifecycle()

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
