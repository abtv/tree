// @vitest-environment jsdom
import type { KeyboardEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOutlineStore } from '../application/read-only-outline'
import { requireNode, type TreeNode } from '../domain/document'
import { deletedNodeCommands } from './deleted-node-commands'
import * as editorDom from './editor-dom'
import {
  createOutlineInput,
  interruptOutline,
  outlineKey,
  outlineRow,
  selectOutlineText,
  type OutlineCaret,
  type OutlineMode,
} from './outline-input'
import { navigateReadOnlyOutline } from './read-only-outline-navigation'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { createRealStoreHarness } from './test/real-store-harness'
import { createVimCommandState } from './vim-command-state'
import { createVimEditSessionState } from './vim-edit-session'

function outline(length: number, text: string) {
  const store = createOutlineStore()
  const nodes = Array.from({ length }, (_, index) => ({ id: String(index), text, children: [] }))
  store.showDeletedNodes(nodes, true)
  const viewport = document.createElement('div')
  let input = createOutlineInput()
  const current = () => {
    const state = store.getSnapshot()
    if (state.status !== 'ready') throw new Error('Missing outline')
    return state.focus
  }
  const place = vi.fn<Parameters<typeof outlineKey>[2]>((next, mode) => {
    const focus = current()
    if (focus.nodeId !== next.key || focus.cursor !== next.focus) store.selectNode(next.key, next.focus)
    input = selectOutlineText(input, current().token, next, mode)
  })
  const press = (key: string) => {
    const { mode, caret } = outlineRow(input, current(), text, true, false)
    navigateReadOnlyOutline({
      ...outlineKey(input, mode, place, vi.fn()),
      event: { key, nativeEvent: {}, preventDefault: vi.fn() } as unknown as KeyboardEvent<HTMLElement>,
      store,
      node: nodes[Number(caret.key)]!,
      caret,
      shortcuts: APPLE_SHORTCUTS,
      viewport,
      rowElement: () => viewport,
      onBlockedEdit: vi.fn(),
      copy: vi.fn(),
      branches: undefined,
    })
  }

  return { store, press, place, viewport }
}

afterEach(() => vi.restoreAllMocks())

function shortMiddleLine() {
  const { press, place, viewport } = outline(1, 'abcdef\nx\nabcdef')
  vi.spyOn(editorDom, 'visualTextGeometry').mockReturnValue({
    position: (offset) => {
      const start = offset < 7 ? 0 : offset < 9 ? 7 : 9
      return { top: start * 10, left: (offset - start) * 10 }
    },
    dispose: vi.fn(),
  })

  return { press, place, viewport }
}

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §20.2.33
it('clamps Normal j to the final character before a line break and restores its column', () => {
  const { press, place } = shortMiddleLine()

  for (const key of 'llllj') press(key)

  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 7, focus: 7 }, 'normal')
  // An ignored digit keeps the column too.
  for (const key of '5j') press(key)
  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 13, focus: 13 }, 'normal')
  for (const key of 'kk') press(key)
  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 4, focus: 4 }, 'normal')
})

// @requirement PRODUCT.md §20.2.27
it.each(['gj', 'gk'])('gives Normal %s no command and forgets the column', (keys) => {
  const { press, place } = shortMiddleLine()
  for (const key of 'llllj') press(key)
  place.mockClear()

  for (const key of keys) press(key)

  expect(place).not.toHaveBeenCalled()

  press('j')

  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 9, focus: 9 }, 'normal')
})

// @requirement PRODUCT.md §20.2.27
it.each(['gj', 'gk'])('gives character Visual %s no command', (keys) => {
  const { press, place } = shortMiddleLine()
  for (const key of 'llllvj') press(key)
  place.mockClear()

  for (const key of keys) press(key)

  expect(place).not.toHaveBeenCalled()

  press('h')

  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 4, focus: 7 }, 'visual')
})

// @requirement PRODUCT.md §20.2.20
it.each([
  ['j', 8],
  ['J', 13],
  ['jjk', 8],
])('moves the Visual end by exactly the lines of %s and stops at the last one', (keys, focus) => {
  const { press, place } = shortMiddleLine()

  for (const key of 'llllv' + keys) press(key)

  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 4, focus }, 'visual')
})

// @requirement PRODUCT.md §20.2.20
it.each(['jj', 'J', 'j5j'])('keeps the Visual column across a short line with %s', (keys) => {
  const { press, place } = shortMiddleLine()

  for (const key of 'llllv' + keys) press(key)

  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 4, focus: 13 }, 'visual')
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §22.1
describe('Archive navigation work per command', () => {
  it('handles digits and local text motions without reading the visible list', () => {
    const { store, press, place } = outline(1_000, 'abc')
    const rows = vi.spyOn(store, 'getVisibleRows')

    press('2')
    press('l')

    expect(place).toHaveBeenCalledWith({ key: '0', anchor: 1, focus: 1 }, 'normal')
    expect(rows).not.toHaveBeenCalled()
  })

  it('crosses to the next row with one lookup and constant work after it', () => {
    const { store, press, place } = outline(1_000, 'x')
    let reads = 0
    let visits = 0
    const rows = store.getVisibleRows().map((row) => {
      const node = {
        ...row.node,
        get id() {
          reads += 1
          return row.node.id
        },
      }
      return {
        ...row,
        get node() {
          visits += 1
          return node
        },
      }
    })
    const visible = vi.spyOn(store, 'getVisibleRows').mockReturnValue(rows)

    press('l')

    expect(place).toHaveBeenCalledWith({ key: '1', anchor: 0, focus: 0 }, 'normal')
    expect(visible).toHaveBeenCalledOnce()
    expect(visits).toBeLessThanOrEqual(2)
    expect(reads).toBeLessThanOrEqual(rows.length + 1)
  })

  it('keeps at most one mounted row measurement during a ten-line vertical motion', () => {
    const { press, place } = outline(100, 'abc')
    let active = 0
    let peak = 0
    vi.spyOn(editorDom, 'visualTextGeometry').mockImplementation(() => {
      peak = Math.max(peak, ++active)
      return {
        position: (offset) => ({ top: 0, left: offset * 10 }),
        dispose: () => {
          active -= 1
        },
      }
    })

    press('J')

    expect(place).toHaveBeenLastCalledWith({ key: '10', anchor: 0, focus: 0 }, 'normal')
    expect(peak).toBe(1)
    expect(active).toBe(0)
  })
})

const row = (id: string, text = id, children: TreeNode[] = []): TreeNode => ({ id, text, children })
const image = { id: 'photo', mimeType: 'image/png' } as const
const numbered = (length: number): TreeNode[] => Array.from({ length }, (_, index) => row(`r${index}`))

interface ArchiveOptions {
  trash?: TreeNode[]
  /** The deleted branch shown as the heading. */
  inside?: string
  standard?: boolean
  /** Archive passes no branch commands to its empty view or in standard editing. */
  withoutBranches?: boolean
  /** Rows have line geometry, which the test supplies. */
  measured?: boolean
}

/** The keyboard path of Archive over the real notes and outline stores, without React. */
async function archive(options: ArchiveOptions = {}) {
  const { trash = numbered(4), inside, standard = false, withoutBranches = false, measured = false } = options
  const notes = await createRealStoreHarness({
    document: { roots: [row('live')], trash },
    clock: { setTimeout: () => 0, clearTimeout: () => undefined },
  })
  const store = createOutlineStore()
  const project = () => store.showDeletedNodes(notes.snapshot().document.trash, true)
  notes.store.openArchive(0)
  project()
  if (inside !== undefined) {
    store.selectNode(inside, 0)
    store.enter()
  }

  const shared = { register: { current: createVimEditSessionState().register }, commandState: createVimCommandState() }
  const viewport = document.createElement('div')
  const blocked = vi.fn()
  const leaveTop = vi.fn()
  const copy = vi.fn()
  const kept = vi.fn()
  let input = createOutlineInput()

  const ready = () => {
    const state = store.getSnapshot()
    if (state.status !== 'ready') throw new Error('Missing outline')
    return state
  }
  const current = () => {
    const { document, focus } = ready()
    const { node } = requireNode(document, focus.nodeId)
    return { node, ...outlineRow(input, focus, node.text, !standard, false, node.attachment !== undefined) }
  }
  const place = (next: OutlineCaret, mode: OutlineMode) => {
    const { focus } = ready()
    if (focus.nodeId !== next.key || focus.cursor !== next.focus) store.selectNode(next.key, next.focus)
    input = selectOutlineText(input, ready().focus.token, next, mode)
  }
  /** Returns whether the key was kept from the browser. */
  const press = (key: string, event: Partial<KeyboardEvent<HTMLElement>> = {}): boolean => {
    const { node, mode, caret } = current()
    const preventDefault = vi.fn()
    const row = outlineKey(input, mode, place, () => (input = interruptOutline(input, 'navigate')), shared.register)
    navigateReadOnlyOutline({
      ...row,
      place: (next, preserveViewport = false) => {
        kept(preserveViewport)
        row.place(next)
      },
      event: {
        key,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        repeat: false,
        nativeEvent: {},
        ...event,
        preventDefault,
      } as unknown as KeyboardEvent<HTMLElement>,
      store,
      node,
      caret,
      shortcuts: APPLE_SHORTCUTS,
      viewport,
      rowElement: () => (measured ? viewport : null),
      onBlockedEdit: blocked,
      copy,
      branches: withoutBranches || standard ? undefined : deletedNodeCommands(notes.store, store, shared),
      onLeaveTop: leaveTop,
    })
    project()
    return preventDefault.mock.calls.length > 0
  }

  return {
    notes,
    store,
    shared,
    viewport,
    blocked,
    leaveTop,
    copy,
    kept,
    press,
    type: (keys: string) => {
      for (const key of keys) press(key)
    },
    pending: () => input.commands.pending,
    /** The row, its caret or range and the mode, as the outline draws them. */
    at: () => {
      const { mode, caret } = current()
      const range = caret.anchor === caret.focus ? caret.focus : [caret.anchor, caret.focus]
      return [caret.key, caret.image === undefined ? range : 'image', mode]
    },
    nodeRange: () => [current().caret.nodeAnchorId, current().caret.key],
    heading: () => ready().location.currentParentId,
    archived: () => (notes.snapshot().document.trash ?? []).map((root) => root.id),
    yanked: () => {
      const register = shared.register.current
      return register.kind === 'text'
        ? register.value
        : register.kind === 'nodes'
          ? register.value.sourceIds
          : undefined
    },
  }
}

// @requirement PRODUCT.md §27.6
describe('Archive row motions', () => {
  it('moves by rows with letters and arrows and by ten rows with J and K', async () => {
    const f = await archive({ trash: numbered(25) })

    f.press('ArrowDown')
    expect(f.at()).toEqual(['r1', 0, 'normal'])
    f.type('J')
    expect(f.at()).toEqual(['r11', 0, 'normal'])
    f.type('kk')
    expect(f.at()).toEqual(['r9', 0, 'normal'])
    f.press('ArrowUp')
    expect(f.at()).toEqual(['r8', 0, 'normal'])
    f.type('JJK')
    expect(f.at()).toEqual(['r14', 0, 'normal'])
  })

  it('goes to both edges and lands on the first visible character', async () => {
    const f = await archive({ trash: [row('a', ' alpha'), row('b'), row('c', '  gamma')] })

    f.type('G')
    expect(f.at()).toEqual(['c', 2, 'normal'])
    f.type('gg')
    expect(f.at()).toEqual(['a', 1, 'normal'])
  })

  // @requirement PRODUCT.md §20.2.10
  it.each([
    ['5j', ['r1', 0, 'normal']],
    ['3J', ['r10', 0, 'normal']],
    ['2G', ['r11', 0, 'normal']],
    ['jj2gg', ['r0', 0, 'normal']],
    ['3', ['r0', 0, 'normal']],
    ['l20', ['r0', 0, 'normal']],
    ['v5l', ['r0', [0, 1], 'visual']],
  ] as const)('gives the digits in %s no command', async (keys, at) => {
    const f = await archive({ trash: numbered(12) })

    f.type(keys)

    expect(f.at()).toEqual(at)
    expect(f.pending()).toBeUndefined()
    expect(f.blocked).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.10
  it.each(['d2d', 'y2y', 'd3j', 'g2g'])('cancels the unfinished command of %s at its digit', async (keys) => {
    const f = await archive({ trash: numbered(12) })
    f.type(keys.slice(0, 2))

    expect(f.pending()).toBeUndefined()

    f.press('ArrowDown')

    expect(f.at()).toEqual(['r1', 0, 'normal'])
    expect(f.yanked()).toBeUndefined()
    expect(f.archived()).toHaveLength(12)
  })

  it('goes to both edges inside a branch and returns to its heading', async () => {
    const f = await archive({ trash: [row('parent', 'parent', [row('one'), row('two')])], inside: 'parent' })

    f.type('G')
    expect(f.at()).toEqual(['two', 0, 'normal'])
    f.type('gg')
    expect(f.at()).toEqual(['parent', 0, 'normal'])
    f.type('j')
    expect(f.at()).toEqual(['one', 0, 'normal'])

    f.type('dddd$')
    expect(f.at()).toEqual(['parent', 5, 'normal'])
    f.type('G')
    expect(f.at()).toEqual(['parent', 0, 'normal'])
  })

  it('moves by characters and to the line edges', async () => {
    const f = await archive({ trash: [row('a', 'first words')] })

    f.press('ArrowRight')
    f.press('l')
    expect(f.at()).toEqual(['a', 2, 'normal'])
    f.press('ArrowLeft')
    expect(f.at()).toEqual(['a', 1, 'normal'])
    f.press('h')
    expect(f.at()).toEqual(['a', 0, 'normal'])
    f.press('End')
    expect(f.at()).toEqual(['a', 10, 'normal'])
    f.press('Home')
    expect(f.at()).toEqual(['a', 0, 'normal'])
  })

  // @requirement PRODUCT.md §20.2.27
  it('gives ge no command, alone and after an operator', async () => {
    const f = await archive({ trash: [row('a', 'first words')] })

    f.type('$ge')

    expect(f.at()).toEqual(['a', 10, 'normal'])
    expect(f.pending()).toBeUndefined()

    f.type('ygedge')

    expect(f.yanked()).toBeUndefined()
    expect(f.blocked).not.toHaveBeenCalled()
    expect(f.pending()).toBeUndefined()
    expect(f.at()).toEqual(['a', 10, 'normal'])
  })

  it('stops on the image of a row and returns to the character it left', async () => {
    const f = await archive({
      trash: [
        { ...row('a', 'abc'), attachment: image },
        { ...row('b', ''), attachment: image },
      ],
    })

    f.type('ll')
    expect(f.at()).toEqual(['a', 2, 'normal'])
    f.type('l')
    expect(f.at()).toEqual(['a', 'image', 'normal'])
    f.type('l')
    expect(f.at()).toEqual(['b', 'image', 'normal'])
    f.type('h')
    expect(f.at()).toEqual(['a', 'image', 'normal'])
    f.type('h')
    expect(f.at()).toEqual(['a', 2, 'normal'])

    // A vertical motion reaches the image from any character and h returns to that character.
    f.type('hj')
    expect(f.at()).toEqual(['a', 'image', 'normal'])
    f.type('h')
    expect(f.at()).toEqual(['a', 1, 'normal'])
  })

  it('starts the row below an image at its first character', async () => {
    vi.spyOn(editorDom, 'visualTextGeometry').mockReturnValue({
      position: (offset) => ({ top: 0, left: offset * 10 }),
      dispose: vi.fn(),
    })
    const f = await archive({ trash: [{ ...row('a', 'abc'), attachment: image }, row('b', 'abcdef')], measured: true })

    f.type('llj')
    expect(f.at()).toEqual(['a', 'image', 'normal'])
    f.type('j')
    expect(f.at()).toEqual(['b', 0, 'normal'])
  })

  it('opens a branch and goes back, but keeps a leaf and the heading in place', async () => {
    const f = await archive({ trash: [row('a', 'a', [row('leaf')]), row('b')] })

    f.type('gd')
    expect(f.heading()).toBe('a')
    f.store.selectNode('a', 0)
    f.press('Enter')
    expect(f.heading()).toBe('a')
    f.store.selectNode('leaf', 0)
    f.press('Enter')
    expect(f.heading()).toBe('a')

    f.press('o', { ctrlKey: true })
    expect(f.heading()).toBeNull()
    expect(f.leaveTop).not.toHaveBeenCalled()
    f.press('o', { ctrlKey: true })
    expect(f.leaveTop).toHaveBeenCalledOnce()

    f.store.selectNode('a', 0)
    f.press('.', { metaKey: true })
    expect(f.heading()).toBe('a')
    f.press(',', { metaKey: true })
    expect(f.heading()).toBeNull()
  })

  it('folds with z commands and Cmd+E, and ignores an unknown fold key', async () => {
    const f = await archive({ trash: [row('a', 'a', [row('child', 'child', [row('deep')])]), row('b')] })
    const rows = () => f.store.getVisibleRows().map((visible) => visible.node.id)

    f.type('zo')
    expect(rows()).toEqual(['a', 'child', 'b'])
    f.type('zq')
    expect(rows()).toEqual(['a', 'child', 'b'])
    expect(f.pending()).toBeUndefined()
    f.type('3zR')
    expect(rows()).toEqual(['a', 'child', 'deep', 'b'])
    f.press('e', { metaKey: true })
    expect(rows()).toEqual(['a', 'b'])
    expect(f.blocked).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.8
  it('chooses H, M, L and half pages from the mounted rows in display order', async () => {
    const f = await archive({ trash: numbered(6) })
    const box = (element: HTMLElement, top: number, bottom: number) =>
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ top, bottom } as DOMRect)
    box(f.viewport, 0, 100)
    // The list can mount rows out of order while its window moves.
    for (const index of [3, 0, 4, 2, 1]) {
      const element = document.createElement('div')
      element.className = 'node-row'
      element.dataset.nodeId = `r${index}`
      box(element, index * 20, index * 20 + 20)
      f.viewport.append(element)
    }

    f.type('L')
    expect(f.at()).toEqual(['r4', 0, 'normal'])
    f.type('M')
    expect(f.at()).toEqual(['r2', 0, 'normal'])
    f.type('H')
    expect(f.at()).toEqual(['r0', 0, 'normal'])
    expect(f.kept.mock.calls.flat()).toEqual([true, true, true])

    f.type('j')
    f.kept.mockClear()
    f.press('PageDown')
    expect(f.at()).toEqual(['r3', 0, 'normal'])
    f.press('PageUp')
    expect(f.at()).toEqual(['r1', 0, 'normal'])
    f.press('d', { ctrlKey: true })
    expect(f.at()).toEqual(['r3', 0, 'normal'])
    f.press('u', { ctrlKey: true })
    expect(f.at()).toEqual(['r1', 0, 'normal'])
    expect(f.kept.mock.calls.flat()).toEqual([false, false, false, false])

    f.viewport.replaceChildren()
    f.type('L')
    expect(f.at()).toEqual(['r1', 0, 'normal'])
  })

  it('drops a view command that follows a pending one or holds Shift', async () => {
    const f = await archive({ trash: [row('a', 'a', [row('child')])], inside: 'a' })

    for (const start of ['d', 'g']) {
      f.type(start)
      expect(f.press('o', { ctrlKey: true })).toBe(true)
      expect(f.pending()).toBeUndefined()
    }
    f.press('O', { ctrlKey: true, shiftKey: true })
    f.press('o', { ctrlKey: true, metaKey: true })
    f.type('v')
    f.press('o', { ctrlKey: true })

    expect(f.heading()).toBe('a')
    expect(f.at()).toEqual(['child', 0, 'visual'])
  })
})

// @requirement PRODUCT.md §27.6
describe('Archive vertical column', () => {
  it('forgets the column after a command that leaves the caret in place', () => {
    const { press, place } = shortMiddleLine()

    for (const key of 'llllj0j') press(key)

    expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 9, focus: 9 }, 'normal')
  })

  it('measures the column again when the window width changes', () => {
    const { press, place, viewport } = shortMiddleLine()

    for (const key of 'llllj') press(key)
    Object.defineProperty(viewport, 'clientWidth', { value: 300 })
    press('j')

    expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 9, focus: 9 }, 'normal')
  })

  it('reaches the end of a short line in standard editing', async () => {
    shortMiddleLine()
    const f = await archive({ trash: [row('a', 'abcdef\nx\nabcdef')], standard: true, measured: true })
    f.store.selectNode('a', 4)

    f.press('ArrowDown')
    expect(f.at()).toEqual(['a', 8, 'standard'])
    f.press('ArrowDown')
    expect(f.at()).toEqual(['a', 13, 'standard'])
  })
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.23
describe('Archive branch selection', () => {
  it('extends the range by one row, ten rows and edges, and swaps its ends', async () => {
    const f = await archive({ trash: numbered(25) })

    f.type('jjV')
    expect(f.at()).toEqual(['r2', 0, 'visual-node'])
    f.type('J')
    expect(f.nodeRange()).toEqual(['r2', 'r12'])
    f.type('Kjj')
    expect(f.nodeRange()).toEqual(['r2', 'r4'])
    f.type('o')
    expect(f.nodeRange()).toEqual(['r4', 'r2'])
    f.type('k')
    expect(f.nodeRange()).toEqual(['r4', 'r1'])
    f.type('gg')
    expect(f.nodeRange()).toEqual(['r4', 'r0'])

    f.kept.mockClear()
    f.type('k')
    expect(f.kept).not.toHaveBeenCalled()
    f.type('G')
    expect(f.nodeRange()).toEqual(['r4', 'r24'])
    f.type('V')
    expect(f.at()).toEqual(['r24', 0, 'normal'])

    // A digit belongs to no command, before V or inside the selection.
    f.type('gg3V5j')
    expect(f.nodeRange()).toEqual(['r0', 'r1'])
  })

  it.each(['V', 'y'])('keeps the image under the caret when %s ends the selection', async (key) => {
    const f = await archive({ trash: [{ ...row('a', 'abc'), attachment: image }, row('b')] })

    f.type('lllV' + key)

    expect(f.at()).toEqual(['a', 'image', 'normal'])
  })

  it.each(['y', 'Y'])('copies the range with %s and returns to Normal', async (key) => {
    const f = await archive()

    f.type('jVj' + key)

    expect(f.yanked()).toEqual(['r1', 'r2'])
    expect(f.archived()).toEqual(['r0', 'r1', 'r2', 'r3'])
    expect(f.at()).toEqual(['r2', 0, 'normal'])
  })

  it.each(['d', 'D', 'x', 'X'])('cuts the range with %s only on a fresh press', async (key) => {
    const f = await archive()
    f.type('jVj')

    f.press(key, { repeat: true })
    expect(f.archived()).toEqual(['r0', 'r1', 'r2', 'r3'])
    expect(f.nodeRange()).toEqual(['r1', 'r2'])

    f.type(key)
    expect(f.archived()).toEqual(['r0', 'r3'])
    expect(f.at()).toEqual(['r3', 0, 'normal'])
    expect(f.blocked).not.toHaveBeenCalled()
  })

  it('explains blocked edits, and keeps unknown and prefixed keys silent', async () => {
    const f = await archive()
    f.type('Vj')

    for (const key of [...'csCSRpPuU~><']) f.type(key)
    expect(f.blocked).toHaveBeenCalledTimes(12)

    f.type('qgJgpgogygx')
    f.press('ArrowLeft')
    f.press('Delete')

    expect(f.blocked).toHaveBeenCalledTimes(12)
    expect(f.nodeRange()).toEqual(['r0', 'r1'])
    expect(f.archived()).toHaveLength(4)
  })

  // @requirement PRODUCT.md §20.2.27
  it('gives gj and gk no command in a whole-node selection', async () => {
    const f = await archive()
    f.type('jVj')

    f.type('gjgk')

    expect(f.nodeRange()).toEqual(['r1', 'r2'])
    expect(f.pending()).toBeUndefined()

    f.type('j')

    expect(f.nodeRange()).toEqual(['r1', 'r3'])
  })

  it('never selects the heading', async () => {
    const f = await archive({ trash: [row('parent', 'parent', [row('child')])], inside: 'parent' })
    f.store.selectNode('parent', 2)

    f.type('V')

    expect(f.at()).toEqual(['parent', 2, 'normal'])
  })

  // @requirement PRODUCT.md §20.2.27
  it.each(['Vjoy', 'vly'])('gives gv no command after %s, and the next key starts a new command', async (selection) => {
    const f = await archive({ trash: [row('a', 'alpha'), row('b', 'bravo'), row('c', 'charlie')] })
    f.type(selection)

    f.type('Ggv')

    expect(f.at()).toEqual(['c', 0, 'normal'])

    f.type('l')

    expect(f.at()).toEqual(['c', 1, 'normal'])
  })
})

// @requirement PRODUCT.md §27.6
describe('Archive operators', () => {
  const words = () => archive({ trash: [row('a', 'one two-three two'), row('b'), row('c'), row('d')] })

  it.each([
    ['yw', 'one ', 0],
    ['$yb', 'tw', 14],
    ['Y', 'one two-three two', 0],
    ['wyiw', 'two', 4],
    ['wlyiw', 'two', 4],
    ['yft', 'one t', 0],
    ['ft0y;', 'one t', 0],
    ['ft$y,', 'tw', 14],
  ])('copies text with %s and leaves the caret at its start', async (keys, value, cursor) => {
    const f = await words()

    f.type(keys)

    expect(f.yanked()).toBe(value)
    expect(f.at()).toEqual(['a', cursor, 'normal'])
    await vi.waitFor(() => expect(f.notes.clipboard.content).toEqual({ kind: 'text', text: value }))
    expect(f.blocked).not.toHaveBeenCalled()
  })

  it('keeps the register after an empty, cancelled or unknown yank', async () => {
    const f = await words()

    f.type('y;yhyfzy;ft0yqygqyiqyd')
    f.type('yf')
    f.press('ArrowLeft')

    expect(f.yanked()).toBeUndefined()
    expect(f.pending()).toBeUndefined()
    expect(f.blocked).not.toHaveBeenCalled()
  })

  it('stops a yanked word at the end of its line', async () => {
    const f = await archive({ trash: [row('a', 'one\ntwo'), row('b')] })

    f.type('yw')
    expect(f.yanked()).toBe('one')
  })

  it('copies no text from the image, and copies or cuts that image with the branch', async () => {
    const pictures = ['a', 'b', 'c'].map((id) => ({ ...row(id, 'abc'), attachment: image }))
    const f = await archive({ trash: pictures })
    f.type('lll')
    expect(f.at()).toEqual(['a', 'image', 'normal'])

    f.type('y0')
    expect(f.yanked()).toBeUndefined()

    const copied = vi.spyOn(f.notes.store, 'copyVimContent')
    f.type('yyddlll.')
    expect(copied.mock.calls.map(([content]) => content)).toEqual([
      { kind: 'image', attachmentId: 'photo' },
      { kind: 'image', attachmentId: 'photo' },
      { kind: 'image', attachmentId: 'photo' },
    ])
    expect(f.archived()).toEqual(['c'])
    f.type('.')
    expect(copied).toHaveBeenLastCalledWith({ kind: 'text', text: 'abc' })
  })

  it('exports the row text when the caret is on it', async () => {
    const f = await archive({ trash: [{ ...row('a', 'abc'), attachment: image }, row('b')] })
    const copied = vi.spyOn(f.notes.store, 'copyVimContent')

    f.type('yydd')

    expect(copied.mock.calls.map(([content]) => content)).toEqual([
      { kind: 'text', text: 'abc' },
      { kind: 'text', text: 'abc' },
    ])
  })

  it.each([
    ['yj', ['a', 'b'], 4],
    ['jyk', ['a', 'b'], 4],
    ['yy', ['a'], 4],
    ['dj', ['a', 'b'], 2],
    ['jdk', ['a', 'b'], 2],
    ['dd', ['a'], 3],
  ])('applies %s to whole siblings', async (keys, ids, left) => {
    const f = await words()

    f.type(keys)

    expect(f.yanked()).toEqual(ids)
    expect(f.archived()).toHaveLength(left)
    expect(f.blocked).not.toHaveBeenCalled()
  })

  it('keeps the heading out of sibling operators', async () => {
    const f = await archive({ trash: [row('parent', 'parent', [row('child')])], inside: 'parent' })
    f.store.selectNode('parent', 0)

    f.type('djyjdd')

    expect(f.yanked()).toBeUndefined()
    expect(f.archived()).toEqual(['parent'])
  })

  it('does not finish a cut with an automatic key repeat', async () => {
    const f = await words()

    f.type('d')
    for (const key of ['d', 'j']) f.press(key, { repeat: true })
    expect(f.archived()).toHaveLength(4)
    f.type('d')
    expect(f.archived()).toEqual(['b', 'c', 'd'])

    f.press('.', { repeat: true })
    expect(f.archived()).toEqual(['b', 'c', 'd'])
    f.press('j', { repeat: true })
    expect(f.at()).toEqual(['c', 0, 'normal'])
  })

  it.each([
    ...['dw', 'c$', 'd;', 'c,', 'cj', 'ck', 'cc', 'diw', 'dfz', 'r!'],
    ...['i', 'a', 'I', 'A', 'o', 'O', 'x', 'X', 's', 'D', 'C', 'S', '~', 'p', 'P'],
  ])('explains the blocked edit %s once', async (keys) => {
    const f = await words()

    f.type(keys)

    expect(f.blocked).toHaveBeenCalledOnce()
    expect(f.pending()).toBeUndefined()
    expect(f.at()).toEqual(['a', 0, 'normal'])
    expect(f.archived()).toHaveLength(4)
  })

  // @requirement PRODUCT.md §20.2.27
  it.each(['gu', 'gU', 'g~'])('gives %s no command, in Normal and character Visual mode', async (keys) => {
    const f = await words()

    f.type(keys)

    expect(f.blocked).not.toHaveBeenCalled()
    expect(f.pending()).toBeUndefined()
    expect(f.at()).toEqual(['a', 0, 'normal'])

    f.type('vl' + keys)

    expect(f.blocked).not.toHaveBeenCalled()
    expect(f.pending()).toBeUndefined()
    expect(f.at()).toEqual(['a', [0, 1], 'visual'])

    // The key alone is still an edit, which Archive explains.
    f.type(keys[1]!)

    expect(f.blocked).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.2.27
  it('gives gJ no command on an Archive row and shows no read-only message', async () => {
    const f = await words()

    f.type('gJ')

    expect(f.blocked).not.toHaveBeenCalled()
    expect(f.pending()).toBeUndefined()
    expect(f.at()).toEqual(['a', 0, 'normal'])
    expect(f.archived()).toHaveLength(4)
  })

  it.each(['d', 'x', 'c', 's', 'u', 'U', '~', 'p', 'P', '>', '<'])(
    'explains the blocked Visual edit %s and keeps the range',
    async (keys) => {
      const f = await words()

      f.type('vl' + keys)

      expect(f.blocked).toHaveBeenCalledOnce()
      expect(f.pending()).toBeUndefined()
      expect(f.at()).toEqual(['a', [0, 1], 'visual'])
    },
  )

  it.each(['q', 'R', '2q', 'dq', 'cq', 'cd', 'dz', 'diz', 'dgx', 'gq', 'gp', 'gP', 'u', 'zz'])(
    'keeps the unknown command %s silent',
    async (keys) => {
      const f = await words()

      f.type(keys)

      expect(f.blocked).not.toHaveBeenCalled()
      expect(f.pending()).toBeUndefined()
      expect(f.at()).toEqual(['a', 0, 'normal'])
    },
  )

  it('blocks Delete but not a named key that cancels an awaited character', async () => {
    const f = await words()

    for (const start of ['r', 'df']) {
      f.type(start)
      f.press('ArrowLeft')
    }
    expect(f.blocked).not.toHaveBeenCalled()
    expect(f.pending()).toBeUndefined()

    f.press('Delete')
    expect(f.blocked).toHaveBeenCalledOnce()
  })

  it('ignores a repeat of nothing and explains a change that it cannot repeat', async () => {
    const f = await words()

    f.type('.')
    expect(f.blocked).not.toHaveBeenCalled()
    f.shared.commandState.lastChange = { kind: 'structural-shift', direction: 'in', span: 2 }
    f.type('.')
    expect(f.blocked).toHaveBeenCalledOnce()
    f.shared.commandState.lastChange = { kind: 'structural-delete', span: 1 }
    f.type('3.')

    expect(f.archived()).toEqual(['b', 'c', 'd'])
  })

  it('has no branch or text commands without branch access', async () => {
    const f = await archive({ withoutBranches: true })

    f.type('Vddyyyw.gvyfryiw')

    expect(f.at()).toEqual(['r0', 0, 'normal'])
    expect(f.archived()).toHaveLength(4)
    expect(f.yanked()).toBeUndefined()
    f.type('$vy')
    expect(f.copy).toHaveBeenCalledWith('0')
  })
})

// @requirement PRODUCT.md §27.6
describe('Archive shortcuts with modifiers', () => {
  const primary = { metaKey: true }

  it('leaves neutral, composing, Tab and Option keys to the browser and keeps a pending prefix', async () => {
    const f = await archive()
    f.type('jjg')

    expect(f.press('Shift')).toBe(false)
    expect(f.press('Tab')).toBe(false)
    expect(f.press('j', { nativeEvent: { isComposing: true } as unknown as KeyboardEvent['nativeEvent'] })).toBe(false)
    expect(f.press('j', { altKey: true })).toBe(false)
    expect(f.press('j', { altKey: true, metaKey: true })).toBe(false)
    expect(f.pending()).toEqual({ prefix: 'g' })

    expect(f.press('g')).toBe(true)
    expect(f.at()).toEqual(['r0', 0, 'normal'])
  })

  // @requirement PRODUCT.md §20.2.27
  it.each([
    ...[
      ...['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'],
      ...['Enter', 'Backspace', 'Delete'],
    ].flatMap((key) => [
      { key, altKey: true },
      { key, metaKey: true },
      { key, altKey: true, metaKey: true },
      { key, ctrlKey: true },
    ]),
    { key: 'b', ctrlKey: true },
    { key: 'Tab', ctrlKey: true },
    { key: 'Tab', ctrlKey: true, shiftKey: true },
  ])(
    'cancels an unfinished cut without moving on $key (Option $altKey, Cmd $metaKey, Ctrl $ctrlKey)',
    async (press) => {
      const { key, ...modifiers } = press
      const f = await archive()
      f.type('jd')

      expect(f.press(key, modifiers)).toBe(true)

      expect(f.pending()).toBeUndefined()
      expect(f.at()).toEqual(['r1', 0, 'normal'])

      f.type('d')
      expect(f.archived()).toEqual(['r0', 'r1', 'r2', 'r3'])
    },
  )

  // @requirement PRODUCT.md §20.2.27
  it.each([
    ['vl', ['r0', [0, 1], 'visual']],
    ['Vj', ['r1', 0, 'visual-node']],
  ] as const)('cancels an unfinished prefix after %s and keeps the selection', async (keys, at) => {
    const f = await archive()
    f.type(keys)

    for (const [key, modifiers] of [
      ['ArrowDown', { altKey: true }],
      ['End', { metaKey: true }],
      ['d', { ctrlKey: true }],
      ['Tab', { ctrlKey: true }],
    ] as const) {
      f.type('g')
      expect(f.press(key, modifiers), key).toBe(true)

      expect(f.pending(), key).toBeUndefined()
      expect(f.at(), key).toEqual(at)
    }
  })

  // @requirement PRODUCT.md §20.2.27
  it('keeps an unfinished command while only a modifier goes down', async () => {
    const f = await archive()
    f.type('d')

    f.press('Alt', { altKey: true })
    f.press('Meta', { metaKey: true })
    f.press('Control', { ctrlKey: true })

    expect(f.pending()).toEqual({ operator: 'd' })
  })

  it('ignores keys before the outline loads', () => {
    const preventDefault = vi.fn()
    const place = vi.fn()

    navigateReadOnlyOutline({
      ...outlineKey(createOutlineInput(), 'normal', place, vi.fn()),
      event: { key: 'l', nativeEvent: {}, preventDefault } as unknown as KeyboardEvent<HTMLElement>,
      store: createOutlineStore(),
      node: row('a', 'text'),
      caret: { key: 'a', anchor: 0, focus: 0 },
      shortcuts: APPLE_SHORTCUTS,
      viewport: document.createElement('div'),
      rowElement: () => null,
      onBlockedEdit: vi.fn(),
      copy: vi.fn(),
      branches: undefined,
    })

    expect(preventDefault).not.toHaveBeenCalled()
    expect(place).not.toHaveBeenCalled()
  })

  it('explains Ctrl+A and Ctrl+X only when no other command waits', async () => {
    const f = await archive()

    for (const start of ['d', 'g', 'f']) {
      f.type(start)
      expect(f.press('a', { ctrlKey: true })).toBe(true)
      expect(f.pending()).toBeUndefined()
    }
    expect(f.blocked).not.toHaveBeenCalled()

    f.type('2')
    expect(f.press('a', { ctrlKey: true })).toBe(true)
    f.press('x', { ctrlKey: true })
    expect(f.blocked).toHaveBeenCalledTimes(2)
    f.type('v')
    f.press('a', { ctrlKey: true })
    expect(f.blocked).toHaveBeenCalledTimes(2)
  })

  it.each(['v', 'x', 'Backspace', 'Enter'])('explains the blocked shortcut Cmd+%s', async (key) => {
    const f = await archive()
    f.type('2')

    expect(f.press(key, primary)).toBe(true)

    expect(f.blocked).toHaveBeenCalledOnce()
    expect(f.pending()).toBeUndefined()
  })

  it('keeps other editing shortcuts from the browser without explaining them', async () => {
    const f = await archive({ standard: true })

    expect(f.press('Enter', { ...primary, shiftKey: true })).toBe(true)
    expect(f.press('z', primary)).toBe(true)
    expect(f.press('p', primary)).toBe(true)
    expect(f.press('v', { ctrlKey: true })).toBe(true)
    expect(f.press('a', { ctrlKey: true })).toBe(false)
    expect(f.press('k', primary)).toBe(false)
    expect(f.press('.', { ...primary, shiftKey: true })).toBe(false)

    expect(f.blocked).not.toHaveBeenCalled()
  })

  it('selects and copies the row text in both editing modes', async () => {
    const vim = await archive({ trash: [row('a', 'alpha'), row('b')] })
    vim.type('Vj2')
    expect(vim.press('a', primary)).toBe(true)
    expect(vim.pending()).toBeUndefined()
    expect(vim.at()).toEqual(['b', 0, 'visual'])
    vim.type('vgg')
    vim.press('a', primary)
    expect(vim.at()).toEqual(['a', [0, 4], 'visual'])
    expect(vim.press('c', primary)).toBe(true)
    expect(vim.copy.mock.calls).toEqual([['alpha']])

    const standard = await archive({ trash: [row('a', 'alpha')], standard: true })
    standard.press('a', primary)
    expect(standard.at()).toEqual(['a', [0, 5], 'standard'])
    standard.press('c', primary)
    expect(standard.copy.mock.calls).toEqual([['alpha']])
  })

  it('leaves Cmd+C to a native selection, and Cmd+A replaces that selection', async () => {
    const f = await archive({ trash: [row('a', 'alpha')] })
    const text = document.createElement('p')
    text.textContent = 'native'
    document.body.append(text)
    document.getSelection()!.selectAllChildren(text)

    expect(f.press('c', primary)).toBe(false)
    expect(f.press('e', primary)).toBe(true)
    expect(f.copy).not.toHaveBeenCalled()

    f.press('a', primary)
    expect(document.getSelection()!.rangeCount).toBe(0)
    f.press('c', primary)
    expect(f.copy.mock.calls).toEqual([['alpha']])
    text.remove()
  })

  it('ends Visual on Cmd+. and Cmd+, but keeps it on Cmd+E', async () => {
    const f = await archive({ trash: [row('a', 'alpha')] })

    f.type('vl2')
    expect(f.press('e', primary)).toBe(true)
    expect(f.pending()).toBeUndefined()
    expect(f.at()).toEqual(['a', [0, 1], 'visual'])

    expect(f.press('.', primary)).toBe(true)
    expect(f.at()).toEqual(['a', 1, 'normal'])
    f.type('v')
    f.press(',', primary)
    expect(f.at()).toEqual(['a', 1, 'normal'])
    expect(f.leaveTop).toHaveBeenCalledOnce()
  })
})
