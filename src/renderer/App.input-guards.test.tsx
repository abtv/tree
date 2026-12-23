// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { AppearancePreference } from '../shared/appearance'
import { createAppHarness } from './test/app-harness'

// @requirement PRODUCT.md §20.2.27
it('does not let the command panel claim a colon from a composing editor', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  fireEvent.compositionStart(input)

  await f.press(input, ':', { shiftKey: true, isComposing: false })

  expect(screen.queryByRole('combobox', { name: 'Command' })).toBeNull()

  fireEvent.compositionEnd(input)
  await f.press(input, ':', { shiftKey: true })

  expect(screen.getByRole('combobox', { name: 'Command' })).toBe(document.activeElement)
})

// @requirement PRODUCT.md §20.14
it('keeps the composing editor focused when Search receives its shortcut or the Vim / key', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  fireEvent.compositionStart(input)

  await f.press(input, 'f', { metaKey: true, isComposing: false })
  await f.press(input, '/', { isComposing: false })

  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(input).toBe(document.activeElement)

  fireEvent.compositionEnd(input)
  await f.press(input, 'f', { metaKey: true })

  expect(screen.getByRole('searchbox')).toBe(document.activeElement)
})

// @requirement PRODUCT.md §20.2.27
it.each([
  { key: 'v', text: 'one', mode: 'NORMAL', image: false },
  { key: 'V', text: 'one', mode: 'VISUAL NODE', image: false },
  { key: 'i', text: 'one', mode: 'INSERT', image: false },
  { key: '$', text: 'one', mode: 'NORMAL', image: true },
  { key: '0', text: '', mode: 'NORMAL', image: true },
])('leaves $mode mode after "$key" and a composition that changes nothing on "$text"', async (example) => {
  const attachment = example.image ? { attachment: { id: 'image', mimeType: 'image/png' as const } } : {}
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'first', text: example.text, children: [], ...attachment }] },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input)
  await f.press(input, example.key, { shiftKey: example.key === 'V' })
  const onImage = input.classList.contains('node-input-image-caret')

  fireEvent.compositionStart(input)
  fireEvent.compositionEnd(input)

  expect(screen.getByLabelText('Vim mode')).toHaveTextContent(example.mode)
  expect(input.classList.contains('node-input-image-caret')).toBe(onImage)
})

// @requirement PRODUCT.md §20.2.27
// @requirement PRODUCT.md §20.14
it('does not carry an abandoned composition between focused editors', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'first', text: 'one', children: [] },
        { id: 'second', text: 'two', children: [] },
      ],
    },
  })
  const first = screen.getByRole('textbox', { name: 'Node 1' })
  const second = screen.getByRole('textbox', { name: 'Node 2' })
  await f.focus(first)
  fireEvent.compositionStart(first)

  await f.focus(second)
  await f.focus(first)
  await f.press(first, '/')

  expect(screen.getByRole('searchbox')).toBe(document.activeElement)
})

// @requirement PRODUCT.md §9
it('keeps a newer appearance notification if the startup read is delayed', async () => {
  let finishRead!: (value: AppearancePreference) => void
  let changeAppearance!: (value: AppearancePreference) => void
  const read = new Promise<AppearancePreference>((resolve) => {
    finishRead = resolve
  })
  Object.assign(window.treeApi, {
    getAppearance: () => read,
    onAppearanceChanged: (listen: typeof changeAppearance) => {
      changeAppearance = listen
      return () => undefined
    },
  })
  const f = await createAppHarness({ vimEnabled: true })
  const input = screen.getByRole('textbox', { name: 'Node 1' })

  await act(async () => changeAppearance('gray'))
  await act(async () => finishRead('system'))
  await f.press(input, ':', { shiftKey: true })
  fireEvent.change(screen.getByRole('combobox', { name: 'Command' }), { target: { value: 'set-appearance' } })

  const gray = screen.getByRole('option', { name: /use the gray appearance/i }).querySelector('.command-state')
  const automatic = screen
    .getByRole('option', { name: /follow the system appearance/i })
    .querySelector('.command-state')
  expect(gray).toHaveTextContent('✓')
  expect(automatic).toBeEmptyDOMElement()
})

// @requirement PRODUCT.md §9
it('shows a completed appearance write after the startup read when notifications are not available', async () => {
  let finishRead!: (value: AppearancePreference) => void
  let finishWrite!: () => void
  const read = new Promise<AppearancePreference>((resolve) => {
    finishRead = resolve
  })
  const write = new Promise<void>((resolve) => {
    finishWrite = resolve
  })
  const setAppearance = vi.fn(() => write)
  Object.assign(window.treeApi, { getAppearance: () => read, setAppearance })
  const f = await createAppHarness({ vimEnabled: true })
  const editor = screen.getByRole('textbox', { name: 'Node 1' })

  await f.press(editor, ':', { shiftKey: true })
  const command = screen.getByRole('combobox', { name: 'Command' })
  fireEvent.change(command, { target: { value: 'set-appearance-white' } })
  await f.press(command, 'Enter')
  expect(setAppearance).toHaveBeenCalledWith('white')
  await act(async () => finishRead('system'))
  await act(async () => finishWrite())

  await f.press(editor, ':', { shiftKey: true })
  fireEvent.change(screen.getByRole('combobox', { name: 'Command' }), { target: { value: 'set-appearance' } })
  const white = screen.getByRole('option', { name: /use the white appearance/i }).querySelector('.command-state')
  expect(white).toHaveTextContent('✓')
})
