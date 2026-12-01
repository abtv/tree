// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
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

// @requirement PRODUCT.md §20.2.28
it('shares a pending pin toggle between the command panel and the window control', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  let finishFirstWrite!: () => void
  const firstWrite = new Promise<void>((resolve) => {
    finishFirstWrite = resolve
  })
  const write = vi.spyOn(window.treeApi, 'setAlwaysOnTop').mockReturnValueOnce(firstWrite)
  const editor = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(editor, 0)

  await f.press(editor, ':')
  const command = screen.getByRole('combobox', { name: 'Command' })
  fireEvent.change(command, { target: { value: 'toggle-always-on-top' } })
  await f.press(command, 'Enter')
  expect(write).toHaveBeenCalledExactlyOnceWith(true)
  fireEvent.click(screen.getByRole('button', { name: /pin window/i }))
  await act(async () => finishFirstWrite())

  expect(write.mock.calls).toEqual([[true], [false]])
  expect(screen.getByRole('button', { name: 'Pin window on top' })).toHaveAttribute('aria-pressed', 'false')
})

// @requirement PRODUCT.md §20.2.28
it('keeps the newest pin choice after an earlier write fails', async () => {
  await createAppHarness({ vimEnabled: true })
  let failFirstWrite!: (error: Error) => void
  const firstWrite = new Promise<void>((_resolve, reject) => {
    failFirstWrite = reject
  })
  const write = vi.spyOn(window.treeApi, 'setAlwaysOnTop').mockReturnValueOnce(firstWrite)
  const pinButton = () => screen.getByRole('button', { name: /pin window/i })

  fireEvent.click(pinButton())
  fireEvent.click(pinButton())
  fireEvent.click(pinButton())
  await act(async () => failFirstWrite(new Error('Pin write failed')))

  expect(write.mock.calls).toEqual([[true], [false], [true]])
  expect(pinButton()).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText(/Pin write failed/)).toBeInTheDocument()
})
