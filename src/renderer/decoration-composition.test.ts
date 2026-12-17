// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { readEditableContent, richTextHtml } from './editor-dom'

it('composes a selection across a link without duplicating text or splitting its identity', () => {
  const node = {
    id: 'a',
    text: 'before link after',
    children: [],
    links: [{ start: 7, end: 11, url: 'https://example.test' }],
  }
  const element = document.createElement('div')
  element.innerHTML = richTextHtml(node, [{ start: 5, end: 14, className: 'row-selection' }])

  expect(readEditableContent(element)).toEqual({ text: node.text, links: node.links })
  expect(element.querySelectorAll('a')).toHaveLength(1)
  expect([...element.querySelectorAll('.row-selection')].map((span) => span.textContent).join('')).toBe('e link af')
  expect(element.querySelector('a .row-selection')?.textContent).toBe('link')
})
