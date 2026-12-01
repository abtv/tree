// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createAppHarness, settleApp } from './test/app-harness'

// Find's document-level Escape owner and the editor's completion popup are real; DOM capture order decides which
// acts first. e2e/electron/local-search.spec.ts keeps the native Find menu, real focus and quit paths.

// @requirement PRODUCT.md §20.9
// @requirement PRODUCT.md §20.12
it('lets Escape close emoji suggestions before it hides visible Find in standard editing', async () => {
  const f = await createAppHarness({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'start', text: 'start', children: [] },
        { id: 'one', text: 'apple one', children: [] },
        { id: 'two', text: 'apple two', children: [] },
      ],
    },
  })
  const editor = (row: number) => screen.getByRole('textbox', { name: `Node ${row}` })
  // Find highlights can draw a row as rich text, so read the text the editor shows.
  const text = (row: number) => {
    const element = editor(row)
    return element instanceof HTMLTextAreaElement ? element.value : element.textContent
  }
  const panel = () => document.querySelector('.local-search-panel')
  const count = () => document.querySelector('.search-count')?.textContent
  const suggestions = () => screen.queryByRole('listbox', { name: 'Emoji suggestions' })
  await f.focus(editor(1), 0)
  await f.press(editor(1), 'f', { metaKey: true })
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: 'apple' } })
  await settleApp()
  await f.press(prompt, 'Enter')

  expect(count()).toBe('1 / 2')

  await f.press(prompt, 'Escape')
  await f.press(document.activeElement as HTMLElement, 'g', { metaKey: true })

  expect(count()).toBe('2 / 2')
  expect(editor(3)).toHaveFocus()

  await f.input(editor(3), 'apple two :roc')

  expect(suggestions()).not.toBeNull()

  await f.press(editor(3), 'Escape')

  expect(suggestions()).toBeNull()
  expect(panel()).not.toBeNull()
  expect(editor(3)).toHaveFocus()
  expect(text(3)).toBe('apple two :roc')

  await f.press(editor(3), 'Escape')

  expect(panel()).toBeNull()
  expect(editor(3)).toHaveFocus()
  expect(text(3)).toBe('apple two :roc')
})
