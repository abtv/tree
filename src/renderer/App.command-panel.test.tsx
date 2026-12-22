// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createAppHarness } from './test/app-harness'

const vimMode = () => screen.getByLabelText('Vim mode').textContent

// @requirement PRODUCT.md §20.2.28
it.each([
  ['f', 0, 2, 'ab:cd:ef'],
  ['F', 7, 5, 'ab:cd:ef'],
  ['t', 0, 1, 'ab:cd:ef'],
  ['T', 7, 6, 'ab:cd:ef'],
  ['r', 3, 3, 'ab::d:ef'],
  ['f', 7, 7, 'ab:cd:ef'],
  ['2f', 0, 5, 'ab:cd:ef'],
  ['d2f', 0, 0, 'ef'],
] as const)('passes a colon to %s at offset %i without opening the panel', async (keys, start, target, text) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text: 'ab:cd:ef', children: [] }] },
  })
  const editor = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(editor, 0)
  for (let i = 0; i < start; i++) await f.press(editor, 'l')

  for (const key of keys) await f.press(editor, key)
  await f.press(editor, 'Shift', { shiftKey: true })
  await f.press(editor, ':', { shiftKey: true })

  expect(screen.queryByRole('combobox', { name: 'Command' })).toBeNull()
  expect(editor).toHaveFocus()
  expect(editor).toHaveValue(text)
  expect(f.selection(editor)).toMatchObject({ start: target, end: target + 1 })
  expect(vimMode()).toBe('NORMAL')
})

// @requirement PRODUCT.md §20.2.28
it.each([
  ['INSERT', 'i', 'NORMAL'],
  ['VISUAL NODE', 'V', 'VISUAL NODE'],
])('opens from %s and keeps the resulting mode after cancellation', async (mode, key, result) => {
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
  expect(vimMode()).toBe(result)

  await f.press(command, 'Escape')

  expect(screen.queryByRole('combobox', { name: 'Command' })).toBeNull()
  expect(vimMode()).toBe(result)
  expect(editor()).toHaveFocus()
  if (mode === 'INSERT') expect(f.selection(editor())).toMatchObject({ start: 2, end: 3 })
  else expect(f.selection(editor())).toEqual(before)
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

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §20.2.28
it('offers no way to unpin a compact window and brings the pin back after it', async () => {
  let setCompact: (compact: boolean) => void = () => undefined
  window.treeApi.getCompactWindow = async () => true
  window.treeApi.onCompactWindowChanged = (listener) => {
    setCompact = listener
    return () => undefined
  }
  const f = await createAppHarness({ vimEnabled: true })
  const write = vi.spyOn(window.treeApi, 'setAlwaysOnTop')
  const editor = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(editor, 0)

  expect(screen.queryByRole('button', { name: /pin window/i })).toBeNull()

  await f.press(editor, ':')
  const command = screen.getByRole('combobox', { name: 'Command' })
  fireEvent.change(command, { target: { value: 'toggle-always-on-top' } })

  expect(screen.getByRole('option', { name: /Always on Top/ })).toHaveAttribute('aria-disabled', 'true')

  await f.press(command, 'Enter')
  expect(write).not.toHaveBeenCalled()

  act(() => setCompact(false))

  expect(screen.getByRole('button', { name: 'Pin window on top' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: /Always on Top/ })).not.toHaveAttribute('aria-disabled')
  await f.press(command, 'Enter')
  expect(write).toHaveBeenCalledExactlyOnceWith(true)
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
