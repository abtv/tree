// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createAppHarness, settleApp } from './test/app-harness'

// Real App and store rule coverage for Vim Visual-mode level changes. Dispatched clicks never move focus here, so
// src/renderer/vim-navigation.browser.test.tsx keeps the trusted press order (blur, click, level change, refocus).
const editor = (index: number): HTMLElement => screen.getByRole('textbox', { name: `Node ${index}` })
const heading = (): HTMLElement | null => screen.queryByRole('textbox', { name: 'Current parent' })
const focused = (): HTMLElement => document.activeElement as HTMLElement
const mode = (): string | null => screen.getByLabelText('Vim mode').textContent
const selectedRows = (): Array<string | undefined> =>
  [...document.querySelectorAll<HTMLElement>('.node-row-visual-selected')].map((row) => row.dataset.nodeId)

// @requirement PRODUCT.md §20.2.6
it.each(['breadcrumb', 'enter control'] as const)(
  'ends character Visual mode when a %s click changes the level, so the next motion moves the Normal block',
  async (control) => {
    const f = await createAppHarness({
      vimEnabled: true,
      document: { roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }] },
      location:
        control === 'breadcrumb'
          ? { currentParentId: 'root', selectedNodeId: 'child' }
          : { currentParentId: null, selectedNodeId: 'root' },
    })
    await f.focus(editor(1), 0)

    await f.press(editor(1), 'v')
    await f.press(editor(1), 'l')

    expect(mode()).toBe('VISUAL')
    expect(f.selection(editor(1))).toEqual({ start: 0, end: 2 })

    const button = screen.getByRole('button', { name: control === 'breadcrumb' ? 'Top level' : 'Enter node 1' })
    act(() => {
      fireEvent.mouseDown(button)
      fireEvent.click(button)
    })
    await settleApp()

    expect(mode()).toBe('NORMAL')
    expect(f.snapshot().location).toEqual(
      control === 'breadcrumb'
        ? { currentParentId: null, selectedNodeId: 'root' }
        : { currentParentId: 'root', selectedNodeId: 'child' },
    )
    expect(editor(1)).toHaveValue(control === 'breadcrumb' ? 'Root' : 'Child')
    expect(editor(1)).toHaveFocus()

    await f.press(focused(), 'l')

    expect(mode()).toBe('NORMAL')
    expect(f.selection(editor(1))).toEqual({ start: 1, end: 2 })
  },
)

// @requirement PRODUCT.md §20.2.23
it('keeps whole-node Visual mode and its range when < moves the displayed location up', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'bravo',
          text: 'Bravo',
          children: [
            { id: 'one', text: 'One', children: [] },
            { id: 'two', text: 'Two', children: [] },
          ],
        },
      ],
    },
    location: { currentParentId: 'bravo', selectedNodeId: 'one' },
  })
  await f.focus(editor(1), 0)

  await f.press(editor(1), 'V')
  await f.press(focused(), 'j')

  expect(heading()).toHaveValue('Bravo')
  expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(2)

  await f.press(focused(), '<')

  expect(heading()).toBeNull()
  expect(f.snapshot().location.currentParentId).toBeNull()
  expect(f.snapshot().document.roots.map(({ text }) => text)).toEqual(['Bravo', 'One', 'Two'])
  expect(mode()).toBe('VISUAL NODE')
  expect(selectedRows()).toEqual(['one', 'two'])
})

// Archive keeps the same range in src/renderer/App.archive-view.test.tsx.
// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §20.2.6
it('keeps whole-node Visual mode and its range after Cmd+E, so the next command acts on the whole range', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'one', text: 'One', children: [] },
        { id: 'two', text: 'Two', children: [{ id: 'child', text: 'Child', children: [] }] },
        { id: 'three', text: 'Three', children: [] },
        { id: 'four', text: 'Four', children: [] },
      ],
    },
  })
  await f.focus(editor(1), 0)
  await f.press(focused(), 'V')
  await f.press(focused(), 'j')

  await f.press(focused(), 'e', { metaKey: true })

  expect(mode()).toBe('VISUAL NODE')
  expect(selectedRows()).toEqual(['one', 'two', 'child'])
  expect(editor(2)).toHaveFocus()

  await f.press(focused(), 'g')
  await f.press(focused(), 'e', { metaKey: true })

  expect(mode()).toBe('VISUAL NODE')
  expect(selectedRows()).toEqual(['one', 'two'])

  // The fold discarded the unfinished `g`, so `J` extends the range instead of joining it as `gJ`.
  await f.press(focused(), 'J')

  expect(selectedRows()).toEqual(['one', 'two', 'three', 'four'])

  await f.press(focused(), 'k')

  expect(selectedRows()).toEqual(['one', 'two', 'three'])

  await f.press(focused(), 'd')

  expect(mode()).toBe('NORMAL')
  expect(f.snapshot().document.roots.map(({ id }) => id)).toEqual(['four'])
})

// A same-parent drop or a click on an image-only row selects another node and keeps the range (§20.2.8).
// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §20.2.6
it('ends whole-node Visual mode when Cmd+E on an ancestor hides the range', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }],
    },
  })
  await f.focus(editor(1), 0)
  await f.press(focused(), 'e', { metaKey: true })
  await f.focus(editor(2), 0)
  await f.press(focused(), 'V')
  act(() => f.store.selectNode('parent', 0))
  await settleApp()

  expect(mode()).toBe('VISUAL NODE')
  expect(selectedRows()).toEqual(['child'])

  await f.press(editor(1), 'e', { metaKey: true })

  expect(screen.queryByRole('textbox', { name: 'Node 2' })).toBeNull()
  expect(mode()).toBe('NORMAL')

  // The hidden child stays: in Normal mode a single d only waits for its motion.
  await f.press(editor(1), 'd')

  expect(f.snapshot().document.roots[0]!.children.map(({ id }) => id)).toEqual(['child'])
})
