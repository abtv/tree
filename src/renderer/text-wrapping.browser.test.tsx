import { beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { Location } from '../domain/document'
import { setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// Long node text wraps inside the editor column with the production stylesheet and bundled typeface. These cases
// moved from the Electron E2E suite: the column width follows the page viewport, which needs no Electron window.
function metrics(field: HTMLTextAreaElement) {
  return {
    value: field.value,
    height: field.getBoundingClientRect().height,
    clientWidth: field.clientWidth,
    scrollWidth: field.scrollWidth,
  }
}

async function renderText(text: string, location?: Location) {
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'root', text, children: [] }] },
    location: location ?? { currentParentId: null, selectedNodeId: 'root' },
  })
  const field = (selector: string) =>
    vi.waitFor(() => {
      const element = container.querySelector<HTMLTextAreaElement>(selector)
      if (element === null) throw new Error(`${selector} is not rendered`)
      return element
    })
  return { container, field }
}

beforeEach(async () => {
  await page.viewport(1000, 700)
})

// @requirement PRODUCT.md §2.1
it('caps text at 120 character cells in a wide window and wraps earlier in a narrow one', async () => {
  await page.viewport(1600, 800)
  const { field } = await renderText('x'.repeat(120))
  const editor = await field('[aria-label="Node 1"]')

  const wide = metrics(editor)

  expect(wide.height).toBe(20)
  const style = getComputedStyle(editor)
  const context = document.createElement('canvas').getContext('2d')!
  context.font = `${style.fontSize} ${style.fontFamily}`
  const limit = context.measureText('x'.repeat(120)).width
  const text =
    editor.getBoundingClientRect().width - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)

  expect(innerWidth).toBeGreaterThan(limit + 100)
  expect(text).toBeCloseTo(limit, 0)

  editor.focus()
  setCaret(editor, 120)
  await userEvent.keyboard('x')

  await expect.poll(() => editor.value).toBe('x'.repeat(121))
  await expect.poll(() => metrics(editor).height).toBe(40)

  await page.viewport(640, 800)

  await expect.poll(() => metrics(editor).clientWidth).toBeLessThan(wide.clientWidth)
  await expect.poll(() => metrics(editor).height).toBeGreaterThan(40)
  expect(editor.value).toBe('x'.repeat(121))
})

it('wraps a long node so the whole text is shown without horizontal overflow', async () => {
  const text = 'The quick brown fox jumps over the lazy dog. '.repeat(6).trim()
  const { field } = await renderText(text)

  const box = metrics(await field('[aria-label="Node 1"]'))

  expect(box.value).toBe(text)
  expect(box.height).toBeGreaterThan(30)
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1)
})

it('breaks a long unbroken string instead of overflowing', async () => {
  const { field } = await renderText('x'.repeat(400))

  const box = metrics(await field('[aria-label="Node 1"]'))

  expect(box.height).toBeGreaterThan(30)
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1)
})

it('wraps the current parent heading', async () => {
  const { field } = await renderText('Heading '.repeat(20).trim(), { currentParentId: 'root', selectedNodeId: 'root' })

  const box = metrics(await field('[aria-label="Current parent"] .node-input'))

  expect(box.value).toBe('Heading '.repeat(20).trim())
  expect(box.height).toBeGreaterThan(40)
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1)
})

it('wrapped text still creates a sibling on Enter', async () => {
  const text = 'line '.repeat(40).trim()
  const { container, field } = await renderText(text)
  const editor = await field('[aria-label="Node 1"]')

  expect(metrics(editor).height).toBeGreaterThan(30)

  editor.focus()
  setCaret(editor, text.length)
  await userEvent.keyboard('{Enter}')

  await expect.poll(() => container.querySelectorAll('[aria-label^="Node "]').length).toBe(2)
  expect((container.querySelector('[aria-label="Node 1"]') as HTMLTextAreaElement).value).toBe(text)
})
