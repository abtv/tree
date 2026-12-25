// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { readEditableContent, richTextHtml } from './editor-dom'

it('composes a selection across a link without duplicating text or splitting its identity', () => {
  const url = 'https://example.test'
  const node = { id: 'a', text: `before ${url} after`, children: [] }
  const element = document.createElement('div')
  element.innerHTML = richTextHtml(node, [{ start: 5, end: 30, className: 'row-selection' }])

  expect(readEditableContent(element)).toEqual({ text: node.text, links: [{ start: 7, end: 27, url }] })
  expect(element.querySelectorAll('a')).toHaveLength(1)
  expect([...element.querySelectorAll('.row-selection')].map((span) => span.textContent).join('')).toBe(`e ${url} af`)
  expect(element.querySelector('a .row-selection')?.textContent).toBe(url)
})
