// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createAppHarness } from './test/app-harness'

// The command panel borrows editor focus without ending the Vim mode it interrupts. use-command-panel.test.tsx owns
// opening and selection restoration per mode with a fixed mode; this real App and store check that the mode itself
// survives the borrowed focus. e2e/electron/command-panel.spec.ts keeps Replace with its buffer and Visual with a
// further motion.
const vimMode = () => screen.getByLabelText('Vim mode').textContent

// @requirement PRODUCT.md §20.2.28
it.each([
  ['INSERT', 'i'],
  ['VISUAL NODE', 'V'],
])('resumes %s and its selection after the shortcut panel is cancelled', async (mode, key) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text: 'alpha beta', children: [] }] },
  })
  const editor = () => screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(editor(), 2)
  await f.press(editor(), key)

  expect(vimMode()).toBe(mode)

  const before = f.selection(editor())
  await f.press(editor(), 'P', { metaKey: true, shiftKey: true })
  const command = screen.getByRole('combobox', { name: 'Command' })

  expect(command).toHaveFocus()

  await f.press(command, 'Escape')

  expect(screen.queryByRole('combobox', { name: 'Command' })).toBeNull()
  expect(vimMode()).toBe(mode)
  expect(editor()).toHaveFocus()
  expect(f.selection(editor())).toEqual(before)
})
