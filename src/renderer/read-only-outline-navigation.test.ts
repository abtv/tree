// @vitest-environment jsdom
import type { KeyboardEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOutlineStore } from '../application/read-only-outline'
import * as editorDom from './editor-dom'
import { createOutlineInput, outlineKey, outlineRow, selectOutlineText } from './outline-input'
import { navigateReadOnlyOutline } from './read-only-outline-navigation'
import { APPLE_SHORTCUTS } from './shortcut-profile'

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
      openFind: vi.fn(),
      onBlockedEdit: vi.fn(),
      copy: vi.fn(),
      branches: undefined,
    })
  }

  return { store, press, place }
}

afterEach(() => vi.restoreAllMocks())

function shortMiddleLine() {
  const { press, place } = outline(1, 'abcdef\nx\nabcdef')
  vi.spyOn(editorDom, 'visualTextGeometry').mockReturnValue({
    position: (offset) => {
      const start = offset < 7 ? 0 : offset < 9 ? 7 : 9
      return { top: start * 10, left: (offset - start) * 10 }
    },
    dispose: vi.fn(),
  })

  return { press, place }
}

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §20.2.33
it('clamps Normal gj to the final character before a line break and restores its column', () => {
  const { press, place } = shortMiddleLine()

  for (const key of '4lgj') press(key)

  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 7, focus: 7 }, 'normal')
  for (const key of '1gj') press(key)
  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 13, focus: 13 }, 'normal')
})

// @requirement PRODUCT.md §20.2.20
it.each(['jj', '2j', 'jgj', '2gj', 'gj1j'])('keeps the Visual column across a short line with %s', (keys) => {
  const { press, place } = shortMiddleLine()

  for (const key of '4lv' + keys) press(key)

  expect(place).toHaveBeenLastCalledWith({ key: '0', anchor: 4, focus: 13 }, 'visual')
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §22.1
describe('Deleted Nodes navigation work per command', () => {
  it('handles counts and local text motions without reading the visible list', () => {
    const { store, press, place } = outline(1_000, 'abc')
    const rows = vi.spyOn(store, 'getVisibleRows')

    press('2')
    press('l')

    expect(place).toHaveBeenCalledWith({ key: '0', anchor: 2, focus: 2 }, 'normal')
    expect(rows).not.toHaveBeenCalled()
  })

  it('crosses many rows with one initial lookup and constant work per subsequent row', () => {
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

    for (const key of '900l') press(key)

    expect(place).toHaveBeenCalledWith({ key: '900', anchor: 0, focus: 0 }, 'normal')
    expect(visible).toHaveBeenCalledOnce()
    expect(visits).toBeLessThanOrEqual(901)
    expect(reads).toBeLessThanOrEqual(rows.length + 900)
  })

  it('keeps at most one mounted row measurement during a counted vertical motion', () => {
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

    for (const key of '50j') press(key)

    expect(place).toHaveBeenLastCalledWith({ key: '50', anchor: 0, focus: 0 }, 'normal')
    expect(peak).toBe(1)
    expect(active).toBe(0)
  })
})
