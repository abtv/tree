// @vitest-environment jsdom

import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { fixture, installNodeInputBindingsLifecycle, node } from './test/node-input-bindings-fixture'

// jsdom lays out no text, so the character hit test is replaced: each character is one pixel wide,
// and a pointer's `clientX` names the character under it (2.25 and 2.75 are both halves of 2).
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: vi.fn((_element: HTMLElement, x: number) => Math.floor(x)),
}))

installNodeInputBindingsLifecycle()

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
