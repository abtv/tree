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
  expect(
    [...document.querySelectorAll<HTMLElement>('.node-row-visual-selected')].map((row) => row.dataset.nodeId),
  ).toEqual(['one', 'two'])
})
