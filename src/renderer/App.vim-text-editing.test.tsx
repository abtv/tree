// @vitest-environment jsdom

import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createAppHarness } from './test/app-harness'

// Real App and store coverage for Vim text-editing rules that the Electron spec no longer repeats; the retained
// Electron cases in e2e/electron/vim-text-editing.spec.ts keep native shortcuts, pointer, blur and clipboard paths.
const editor = (index: number): HTMLElement => screen.getByRole('textbox', { name: `Node ${index}` })
const focused = (): HTMLElement => document.activeElement as HTMLElement
const mode = (): string | null => screen.getByLabelText('Vim mode').textContent

// @requirement PRODUCT.md §20.2.9
it('keeps the caret on the change that u and Ctrl+r apply', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'root', text: 'abcde', children: [] }] },
  })
  await f.focus(editor(1), 2)

  await f.press(editor(1), 'x')

  expect(f.node('root').text).toBe('abde')
  expect(f.selection(editor(1)).start).toBe(2)

  await f.press(editor(1), 'u')

  expect(f.node('root').text).toBe('abcde')
  expect(f.selection(editor(1))).toEqual({ start: 2, end: 3 })

  await f.press(editor(1), 'r', { ctrlKey: true })

  expect(f.node('root').text).toBe('abde')
  expect(f.selection(editor(1))).toEqual({ start: 2, end: 3 })

  // The caret jumps back to the change even when it moved away first, as Vim's undo does.
  await f.press(editor(1), '0')

  expect(f.selection(editor(1)).start).toBe(0)

  await f.press(editor(1), 'u')

  expect(f.node('root').text).toBe('abcde')
  expect(f.selection(editor(1))).toEqual({ start: 2, end: 3 })
})

// @requirement PRODUCT.md §20.2.9
it('returns to the level of the change when u applies it elsewhere', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'root',
          text: 'Parent',
          children: [
            { id: 'alpha', text: 'alpha', children: [{ id: 'inner', text: 'abcde', children: [] }] },
            { id: 'beta', text: 'beta', children: [] },
          ],
        },
      ],
    },
    location: { currentParentId: 'alpha', selectedNodeId: 'inner' },
  })
  const heading = (): HTMLElement => screen.getByRole('textbox', { name: 'Current parent' })

  expect(heading()).toHaveValue('alpha')

  await f.focus(editor(1), 2)
  await f.press(editor(1), 'x')

  expect(editor(1)).toHaveValue('abde')

  // Leave the level the edit was made on, so undo has to come back to it.
  await f.press(editor(1), 'o', { ctrlKey: true })

  expect(heading()).toHaveValue('Parent')
  expect(editor(1)).toHaveValue('alpha')

  await f.press(focused(), 'u')

  expect(heading()).toHaveValue('alpha')
  expect(editor(1)).toHaveValue('abcde')
  expect(editor(1)).toHaveFocus()
  expect(f.selection(editor(1))).toEqual({ start: 2, end: 3 })
})

// @requirement PRODUCT.md §20.2.19
it('does not record an Insert session interrupted by Enter as repeatable', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: '', children: [] }] },
  })
  await f.focus(editor(1), 0)

  await f.press(editor(1), 'i')

  expect(mode()).toBe('INSERT')

  await f.input(editor(1), 'one')
  await f.press(editor(1), 'Enter')

  expect(editor(2)).toHaveFocus()

  await f.input(editor(2), 'two')
  await f.press(editor(2), 'Escape')

  expect(mode()).toBe('NORMAL')

  await f.press(editor(2), '.')

  expect(f.snapshot().document.roots.map(({ text }) => text)).toEqual(['one', 'two'])
  expect(editor(1)).toHaveValue('one')
  expect(editor(2)).toHaveValue('two')
})
