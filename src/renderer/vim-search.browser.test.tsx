import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { TreeNode } from '../domain/document'
import { editorAt, renderApp } from './test/browser-harness'
import { syntheticImage } from './test/synthetic-image'

// @requirement PRODUCT.md §20.2.9
// Real search and rendering with an in-memory store. Electron keeps the menu,
// pending-input and persistence cases and the light/dark highlight baselines.
async function mount(roots: TreeNode[]) {
  const { container, snapshot } = await renderApp({ vimEnabled: true, document: { roots } })
  const first = await editorAt(container, 1)
  await expect.poll(() => document.activeElement).toBe(first)
  return { first, snapshot }
}
const prompt = () => page.getByRole('textbox', { name: 'Search', exact: true })
const count = () => document.querySelector('.search-count')?.textContent?.trim()
const active = () => document.activeElement?.closest<HTMLElement>('.node-row')?.dataset['nodeId']

it('searches folded text without moving during entry and recalls confirmed queries', async () => {
  const { snapshot } = await mount([
    { id: 'one', text: 'apple apple', children: [{ id: 'child', text: 'hidden apple', children: [] }] },
    { id: 'two', text: 'last apple', children: [] },
  ])
  await userEvent.keyboard('/')

  await expect.element(prompt()).toHaveFocus()

  await userEvent.keyboard('apple')

  await expect.poll(count).toBe('4')
  await expect.element(prompt()).toHaveFocus()
  expect(document.querySelectorAll('.search-match')).toHaveLength(3)
  expect(snapshot().location.selectedNodeId).toBe('one')

  await userEvent.keyboard('{Enter}')

  await expect.poll(count).toBe('2 / 4')

  await userEvent.keyboard('{Escape}n')

  await expect.poll(count).toBe('3 / 4')
  expect(active()).toBe('child')

  await userEvent.keyboard('{Escape}')

  expect(document.querySelectorAll('.search-match')).toHaveLength(0)

  await userEvent.keyboard('/')

  const input = prompt().element() as HTMLInputElement
  expect(input.value).toBe('apple')
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5])

  await userEvent.keyboard('n:N/')

  expect(input.value).toBe('n:N/')
  expect(document.querySelector('.command-panel')).toBeNull()

  await userEvent.keyboard('{Escape}/')

  await expect.element(prompt()).toHaveValue('apple')

  await userEvent.keyboard('{Escape}')

  expect(active()).toBe('child')
})

it('navigates beyond capped counts and mounts highlights after scrolling', async () => {
  await mount(Array.from({ length: 150 }, (_, index) => ({ id: 'n' + index, text: 'apple ' + index, children: [] })))
  await userEvent.keyboard('/apple')
  await expect.poll(count).toBe('100+')

  const viewport = document.querySelector<HTMLElement>('.scroll-viewport')!
  viewport.scrollTop = viewport.scrollHeight

  await expect.element(prompt()).toHaveFocus()
  await expect.poll(() => document.querySelector('[data-node-id="n149"] .search-match')?.textContent).toBe('apple')

  await userEvent.keyboard('{Enter}')

  await expect.poll(active).toBe('n1')
  expect(document.querySelector('[data-node-id="n1"] .search-match-current')).toHaveTextContent('apple')

  await userEvent.keyboard('{Escape}')

  expect(active()).toBe('n1')

  await userEvent.keyboard('120n')

  await expect.poll(active).toBe('n121')

  await userEvent.keyboard('{Shift>}N{/Shift}')

  await expect.poll(active).toBe('n120')
})

it('moves the active search highlight without replacing unchanged linked fragments', async () => {
  const prefix = 'link https note; link '
  const url = 'https://example.test'
  const text = prefix + url
  const { first: editor } = await mount([
    { id: 'one', text, links: [{ start: prefix.length, end: text.length, url }], children: [] },
  ])
  await userEvent.keyboard('/')
  await prompt().fill('link https')
  await expect.poll(count).toBe('2')
  await userEvent.keyboard('{Enter}')
  const current = () => editor.querySelectorAll('.search-match-current')
  const linked = editor.querySelector('a .search-match-current')!
  expect(linked.textContent).toBe('https')

  await userEvent.keyboard('n')

  expect(current()).toHaveLength(1)
  expect(current()[0]?.textContent).toBe('link https')
  expect(linked.isConnected).toBe(true)
  expect(linked).not.toHaveClass('search-match-current')
  expect(document.activeElement).toBe(editor)
  expect(editor.textContent).toBe(text)

  await userEvent.keyboard('{Shift>}N{/Shift}')

  expect(current()).toHaveLength(2)
  expect(editor.querySelector('a .search-match-current')).toBe(linked)
  expect(linked.textContent).toBe('https')
})

it('preserves the image caret on canceled and absent searches and replaces it on a same-node match', async () => {
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  await mount([{ id: 'one', text: 'apple text', children: [], attachment: { id: 'image', mimeType: 'image/png' } }])
  await expect.poll(() => document.querySelector<HTMLImageElement>('.attachment-button img')?.naturalWidth).toBe(200)
  // Highlighting can replace a textarea with a rich editor and back.
  const editor = () => document.querySelector('[data-node-id="one"] .node-input')!
  await userEvent.keyboard('lj')
  expect(editor()).toHaveClass('node-input-image-caret')

  await userEvent.keyboard('/{Escape}')

  expect(editor()).toHaveClass('node-input-image-caret')

  await userEvent.keyboard('/')
  await prompt().fill('absent')
  await userEvent.keyboard('{Enter}')

  await expect.poll(count).toBe('0')
  expect(editor()).toHaveClass('node-input-image-caret')

  await userEvent.keyboard('/')
  await prompt().fill('apple')
  await userEvent.keyboard('{Enter}')

  await expect.poll(count).toContain('1 / 1')
  expect(editor()).not.toHaveClass('node-input-image-caret')
  expect(document.activeElement).toBe(editor())

  await userEvent.keyboard('{Escape}')

  expect(document.activeElement).toBe(editor())
})
