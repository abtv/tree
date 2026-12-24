// @vitest-environment jsdom

import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MAX_DOCUMENT_DEPTH_ERROR } from '../domain/document'
import { getCaret } from './editor-dom'
import { fixture, image, installNodeInputBindingsLifecycle, node } from './test/node-input-bindings-fixture'

// jsdom lays out no text, so the character hit test is replaced: each character is one pixel wide,
// and a pointer's `clientX` names the character under it (2.25 and 2.75 are both halves of 2).
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: vi.fn((_element: HTMLElement, x: number) => Math.floor(x)),
}))

installNodeInputBindingsLifecycle()

describe('useNodeInputBindings', () => {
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
    ['H', 'a'],
    ['L', 'd'],
    ['M', 'b'],
  ] as const)('%s selects %s among four fully visible rows, also after a digit', async (key, expected) => {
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

    f.press(key)

    expect(f.snapshot().location.selectedNodeId).toBe(expected)

    f.press('2')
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

  // @requirement PRODUCT.md §20.2.23
  it('moves the focus to the new active end with whole-node Visual o, so the next command acts there', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a'), node('b', 'b'), node('c', 'c')] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })
    f.press('V')
    f.press('j')

    f.press('o')

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'a' })
    expect(f.snapshot().location.selectedNodeId).toBe('a')

    f.press('Escape')
    f.press('d')
    f.press('d')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['b', 'c'])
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

  it('moves one level for each whole-node Visual > and changes nothing when no level is left', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a', [node('a1', 'a1')]), node('b', 'b')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })

    f.press('V')
    f.press('>')

    expect(f.node('a').children.map((child) => child.id)).toEqual(['a1', 'b'])

    f.press('>')
    const { document } = f.snapshot()

    expect(document.roots.map((item) => item.id)).toEqual(['a'])
    expect(f.node('a1').children.map((child) => child.id)).toEqual(['b'])

    f.press('>')

    expect(f.snapshot().document).toBe(document)
    expect(f.result.current.vimMode).toBe('visual-node')
  })

  it('deletes the node and the sibling subtrees reached by dj and dk as one undo each', async () => {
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
      location: { currentParentId: 'a', selectedNodeId: 'a1' },
    })

    // At the first sibling, `dk` covers only that node.
    f.press('d')
    f.press('k')

    expect(f.node('a').children.map((child) => child.id)).toEqual(['a2'])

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

  it('extends whole-node Visual with repeated j and k, clamps it and keeps the direction', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'a'), node('b', 'b'), node('c', 'c'), node('d', 'd'), node('e', 'e')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })

    for (const key of 'Vjj') f.press(key)

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'd' })

    for (const key of 'kkkk') f.press(key)

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'a' })

    for (const key of 'jjj') f.press(key)

    expect(f.result.current.selection).toEqual({ anchorId: 'b', focusId: 'd' })

    for (const key of 'jj') f.press(key)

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

    f.press('.')
    f.press('.')

    expect(f.node('a').children.map((item) => item.id)).toEqual(['b', 'c'])
    expect(shift).toHaveBeenCalledTimes(2)
    expect(f.result.current.vimMode).toBe('normal')

    f.press('u')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('replays a Visual gJ join span and stops before a partial join', async () => {
    const f = await fixture({
      document: { roots: [node('a', ' A '), node('b', ' B '), node('c', ' C '), node('d', ' D ')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })

    for (const key of 'VjjgJu') f.press(key)
    act(() => f.store.selectNode('a', 0))
    f.press('.')
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual([' A  B  C ', ' D '])

    f.press('u')

    expect(f.snapshot().document.roots.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('ignores gp and gP in whole-node Visual mode and consumes their prefix', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B', [node('c', 'Child')])] } })
    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    const before = f.snapshot()

    for (const key of ['p', 'P']) {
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

  // @requirement PRODUCT.md §20.2.27
  it('gives gu, gU and g~ no command in whole-node Visual mode', async () => {
    const f = await fixture({ document: { roots: [node('a', 'aB'), node('b', 'cD')] } })
    f.press('V')
    f.press('j')
    const before = f.snapshot()

    for (const key of ['u', 'U', '~']) {
      f.press('g')
      f.press(key)

      expect(f.snapshot().document).toBe(before.document)
      expect(f.result.current.vimMode).toBe('visual-node')
      expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'b' })
    }

    f.press('U')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['AB', 'CD'])
  })

  it.each(['p', 'P'])('replays the original subtree %s in one history entry', async (key) => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    for (const part of key) f.press(part)

    expect(f.snapshot().document.roots).toHaveLength(3)

    // Change the register without replacing the saved put.
    act(() => f.store.selectNode('b', 0))
    f.press('y')
    f.press('y')
    f.press('.')

    expect(f.snapshot().document.roots).toHaveLength(4)
    expect(f.snapshot().document.roots.filter((item) => item.text === 'A')).toHaveLength(3)
    expect(new Set(f.snapshot().document.roots.map((item) => item.id)).size).toBe(4)

    f.press('u')

    expect(f.snapshot().document.roots).toHaveLength(3)
  })

  it('replays dj with the original span and exchanges the complete removed forest', async () => {
    const f = await fixture({ document: { roots: ['a', 'b', 'c', 'd', 'e'].map((id) => node(id, id)) } })

    for (const key of 'dj..') f.press(key)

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

    // Each dot is one deletion; the clipboard holds the last one.
    f.press('.')
    f.press('.')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'E' })
    expect(f.snapshot().document.roots.map((item) => item.text)).not.toContain('D')
  })

  it('keeps a case descriptor through yank, motion, unchanged case, and a rejected join', async () => {
    const f = await fixture({ document: { roots: [node('a', 'one two'), node('b', 'THREE four')] } })
    const upperWord = (): void => {
      for (const key of ['0', 'v', 'e', 'U']) f.press(key)
    }

    upperWord()
    act(() => f.store.selectNode('b', 0))
    upperWord()
    f.press('Y')
    f.press('g')
    f.press('J')
    f.press('w')
    f.press('.')

    // The dot repeats the three characters of the first change.
    expect(f.node('a').text).toBe('ONE two')
    expect(f.node('b').text).toBe('THREE FOUr')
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
      f.press(key)

      expect(f.node('b').text).toBe('red')

      act(() => f.store.selectNode('c', 0))
      f.press('0')
      f.press('Y')
      f.press('.')

      expect(f.node('c').text).toBe('red')
      expect(f.result.current.vimMode).toBe('normal')

      f.press('u')

      expect(f.node('c').text).toBe('grey')
    },
  )

  it('replays a character Visual shift and keeps the caret on an image', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A', [node('x', 'X')]), image('ab')] } })

    act(() => f.store.selectNode('node', 1))
    f.press('v')
    f.press('>')

    expect(f.node('a').children.map((item) => item.id)).toEqual(['x', 'node'])

    f.press('Escape')
    f.press('u')
    act(() => f.store.selectNode('node', 0))
    f.press('$')
    f.press('l')
    f.press('.')

    expect(f.node('a').children.map((item) => item.id)).toEqual(['x', 'node'])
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
    f.press('p')
    act(() => f.store.selectNode('c', 0))
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A'])
    expect(f.snapshot().document.roots.every((item) => item.children[0]?.text === 'child')).toBe(true)

    f.press('u')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'C'])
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

  it('replays a captured multi-node forest put and selects its first node', async () => {
    const f = await fixture({ document: { roots: ['a', 'b', 'c'].map((id) => node(id, id)) } })

    f.press('y')
    f.press('j')
    act(() => f.store.selectNode('c', 0))
    f.press('P')

    expect(f.snapshot().location.selectedNodeId).toBe(f.snapshot().document.roots[2]!.id)

    f.press('y')
    f.press('y')
    f.press('.')
    f.press('.')

    expect(f.snapshot().location.selectedNodeId).toBe(f.snapshot().document.roots[2]!.id)
    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual([
      'a',
      'b',
      ...Array.from({ length: 3 }, () => ['a', 'b']).flat(),
      'c',
    ])

    f.press('u')

    expect(f.snapshot().document.roots).toHaveLength(7)

    f.press('u')

    expect(f.snapshot().document.roots).toHaveLength(5)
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

  it('goes to the last visible row with G and to the heading with gg without editing the document', async () => {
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

    f.press('g')
    f.press('g')

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'parent', cursor: 1 })
    expect(f.snapshot().document).toBe(before)
  })
})
