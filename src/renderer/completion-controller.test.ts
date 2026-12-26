import { expect, it, vi } from 'vitest'
import { CompletionController, moveSuggestionIndex } from './completion-controller'

it('keeps an empty suggestion list at index zero in either direction', () => {
  expect(moveSuggestionIndex(0, -1, 0)).toBe(0)
  expect(moveSuggestionIndex(0, 1, 0)).toBe(0)
})

// @requirement PRODUCT.md §20.12
it('reads hyperlink ranges only when a matching shortcode might open the popup', () => {
  const assist = new CompletionController()
  const links = vi.fn(() => [{ start: 0, end: 4 }])

  assist.edit('n', 'text', 4, links)
  assist.edit('n', 'https://a.test', 14, links)

  expect(links).not.toHaveBeenCalled()

  assist.edit('n', ':roc', 4, links)

  expect(links).toHaveBeenCalledOnce()
  expect(assist.popup).toBeUndefined()
})

// @requirement PRODUCT.md §20.12
it('handles dismissal, selection and hyperlink exclusion for emoji', () => {
  const assist = new CompletionController()

  assist.edit('n', ':roc', 4, () => [])

  expect(assist.popup?.suggestions).toContainEqual({
    emoji: '🚀',
    shortcode: 'rocket',
  })

  assist.move(-1)

  expect(assist.popup?.selected).toBe(assist.popup!.suggestions.length - 1)

  assist.observe('n', ':roc', 0, 4, true)

  expect(assist.popup).toBeUndefined()

  assist.edit('n', ':roc', 4, () => [{ start: 0, end: 4 }])

  expect(assist.popup).toBeUndefined()

  assist.edit('n', ':roc ', 5, () => [])

  expect(assist.popup).toBeUndefined()
})

// @requirement PRODUCT.md §20.12
it('keeps the popup only for an eligible collapsed caret in its unchanged expression and node', () => {
  const assist = new CompletionController()
  for (const caret of [2, 5, 10]) {
    assist.edit('n', 'x :penguin y', 10, () => [])
    assist.observe('n', 'x :penguin y', caret, caret, true)

    expect(assist.popup).toBeDefined()
  }
  for (const [nodeId, text, start, end, eligible] of [
    ['n', 'x :penguin y', 1, 1, true],
    ['n', 'x :penguin y', 11, 11, true],
    ['n', 'x :penguin y', 5, 6, true],
    ['other', 'x :penguin y', 5, 5, true],
    [undefined, 'x :penguin y', 5, 5, true],
    ['n', 'x :penguin!', 5, 5, true],
    ['n', 'x :penguin y', 5, 5, false],
  ] as const) {
    assist.edit('n', 'x :penguin y', 10, () => [])
    assist.observe(nodeId, text, start, end, eligible)

    expect(assist.popup).toBeUndefined()
  }
})

// @requirement PRODUCT.md §20.12
it('excludes hyperlink spans but not adjacent text', () => {
  const assist = new CompletionController()

  assist.edit('n', ':penguin', 8, () => [{ start: 0, end: 8 }])

  expect(assist.popup).toBeUndefined()

  for (const range of [
    { start: 0, end: 2 },
    { start: 10, end: 12 },
  ]) {
    assist.edit('n', 'x :penguin y', 10, () => [range])

    expect(assist.popup).toBeDefined()
  }
})

// @requirement PRODUCT.md §20.12
it('closes an open popup when typing ends the shortcode or moves it into a hyperlink', () => {
  const assist = new CompletionController()

  assist.edit('n', ':roc', 4, () => [])
  assist.edit('n', ':roc ', 5, () => [])

  expect(assist.popup).toBeUndefined()

  assist.edit('n', ':roc', 4, () => [])
  assist.edit('n', ':rock', 5, () => [{ start: 0, end: 5 }])

  expect(assist.popup).toBeUndefined()
})

// @requirement PRODUCT.md §20.12
it('resets emoji selection when the same shortcode fragment is refined', () => {
  const assist = new CompletionController()

  assist.edit('n', ':ro', 3, () => [])
  assist.move(1)
  expect(assist.popup?.selected).toBe(1)

  assist.edit('n', ':roc', 4, () => [])

  expect(assist.popup?.selected).toBe(0)
  expect(assist.popup?.text).toBe(':roc')
})
