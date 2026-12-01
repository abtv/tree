// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createAppHarness } from './test/app-harness'

// Real App and store coverage for the text-session boundaries that e2e/electron/undo-sessions.spec.ts no longer
// repeats. The hook holds the store's typing session only in Vim Insert, and the harness fakes the pause timer. The
// Electron spec keeps the native Vim Editing menu toggles, the macOS Ctrl+B caret move and the system-clipboard paste.
const editor = (index: number): HTMLElement => screen.getByRole('textbox', { name: `Node ${index}` })
const focused = (): HTMLElement => document.activeElement as HTMLElement

async function startTyping(vimEnabled: boolean) {
  const f = await createAppHarness({ vimEnabled, document: { roots: [{ id: 'root', text: '', children: [] }] } })
  await f.focus(editor(1), 0)
  if (vimEnabled) {
    await f.press(editor(1), 'i')

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')
  }
  return f
}

async function typeAcrossPause(vimEnabled: boolean) {
  const f = await startTyping(vimEnabled)

  await f.input(editor(1), 'first')
  await act(async () => vi.advanceTimersByTimeAsync(5_200))
  await f.input(editor(1), 'first second')

  expect(editor(1)).toHaveValue('first second')

  await f.press(editor(1), 'z', { metaKey: true })

  return f
}

// @requirement PRODUCT.md §10
it('starts a new undo entry after five seconds without a text change', async () => {
  const f = await typeAcrossPause(false)

  expect(editor(1)).toHaveValue('first')

  await f.press(editor(1), 'z', { metaKey: true })

  expect(editor(1)).toHaveValue('')
})

// @requirement PRODUCT.md §20.2.10
it('keeps one undo entry for a Vim Insert session across a pause of five seconds', async () => {
  await typeAcrossPause(true)

  expect(editor(1)).toHaveValue('')
})

// @requirement PRODUCT.md §10
it.each([false, true])('ends the edit session when focus switches to another node (Vim %s)', async (vimEnabled) => {
  const f = await startTyping(vimEnabled)

  await f.input(editor(1), 'ab')
  await f.press(editor(1), 'Enter')

  expect(editor(2)).toHaveFocus()

  await f.input(editor(2), 'cd')
  await f.press(editor(2), 'ArrowUp')

  expect(editor(1)).toHaveFocus()

  await f.input(editor(1), 'abX')
  await f.press(editor(1), 'z', { metaKey: true })

  expect(editor(1)).toHaveValue('ab')
  expect(editor(2)).toHaveValue('cd')

  await f.press(focused(), 'z', { metaKey: true })

  expect(editor(2)).toHaveValue('')
})
