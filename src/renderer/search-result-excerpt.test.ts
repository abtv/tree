import { expect, it } from 'vitest'
import { resultExcerpt } from './search-result-excerpt'

it('keeps whole graphemes across both excerpt boundaries', () => {
  const emoji = '👩🏽‍💻'
  const text = 'x'.repeat(50) + emoji + 'x'.repeat(57 - emoji.length) + 'hit' + 'x'.repeat(99) + emoji + 'x'.repeat(50)
  const start = text.indexOf('hit')

  const { from, to } = resultExcerpt(text, { start, end: start + 3 })

  expect(text.slice(from, to)).toBe(text.slice(text.indexOf(emoji), text.lastIndexOf(emoji) + emoji.length))
})
