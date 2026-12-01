// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createAppHarness, settleApp } from './test/app-harness'

// @requirement PRODUCT.md §20.2.25
it.each(['Agenda', 'keyword'])('restores a displayed node from the %s heading', async (view) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'Alex 2026-10-08', children: [] }], keywords: ['Alex'] },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input)
  for (const key of ['0', 'v', 'l', 'Escape']) await f.press(input, key)
  act(() => {
    if (view === 'Agenda') f.store.openAgenda()
    else {
      f.store.openKeyword('alex')
      f.store.selectKeywordHeading()
    }
  })
  await settleApp()
  const heading = document.activeElement as HTMLElement
  expect(heading).not.toHaveClass('node-input')

  if (view === 'Agenda') {
    for (const key of ['d', 'g', 'v']) await f.press(heading, key)
    expect(heading).toHaveFocus()
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  }
  await f.press(heading, 'g')
  await f.press(heading, 'v')

  const restored = screen.getByRole('textbox', { name: view === 'Agenda' ? 'Agenda node a' : 'Node 1' })
  expect(restored).toHaveFocus()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL')
  expect(f.selection(restored)).toEqual({ start: 0, end: 2 })
})
