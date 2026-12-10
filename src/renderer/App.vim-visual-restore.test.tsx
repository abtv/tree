// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createAppHarness, settleApp } from './test/app-harness'

// @requirement PRODUCT.md §20.2.25
it('restores a displayed node from the keyword heading', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'Alex', children: [] }], keywords: ['Alex'] },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input)
  for (const key of ['0', 'v', 'l', 'Escape']) await f.press(input, key)
  act(() => {
    f.store.openKeyword('alex')
    f.store.selectKeywordHeading()
  })
  await settleApp()
  const heading = document.activeElement as HTMLElement
  expect(heading).not.toHaveClass('node-input')

  await f.press(heading, 'g')
  await f.press(heading, 'v')

  const restored = screen.getByRole('textbox', { name: 'Node 1' })
  expect(restored).toHaveFocus()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL')
  expect(f.selection(restored)).toEqual({ start: 0, end: 2 })
})
