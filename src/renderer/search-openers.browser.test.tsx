import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { caretOffset, editorAt, renderApp } from './test/browser-harness'
import { syntheticImage } from './test/synthetic-image'

// Vim state around the two keys that open Search, through the real App, store and Chrome key dispatch.
// GlobalSearchPopup.test.tsx owns which key opens Search; App.test.tsx owns selection restore and Replace.

const searchbox = () => page.getByRole('searchbox', { name: 'Search query' })
const searchOpen = () => document.querySelector('[aria-label="Search query"]') !== null
const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent
const row = (index: number) => page.getByRole('textbox', { name: `Node ${index}`, exact: true })
const OPENERS = [
  ['/', '/'],
  ['Cmd+F', '{Meta>}f{/Meta}'],
] as const

async function cancelSearch(): Promise<void> {
  await expect.element(searchbox()).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await expect.poll(searchOpen).toBe(false)
}

// @requirement PRODUCT.md §20.14.7
it.each(OPENERS)('keeps the Normal image caret through a Search cancelled after %s', async (_name, keys) => {
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [{ id: 'one', text: 'red apple', children: [], attachment: { id: 'image', mimeType: 'image/png' } }],
    },
    location: { currentParentId: null, selectedNodeId: 'one' },
  })
  await expect.poll(() => container.querySelector<HTMLImageElement>('[data-node-id="one"] img')?.naturalWidth).toBe(200)
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  const onImage = () => editor.classList.contains('node-input-image-caret')
  await userEvent.keyboard('lj')
  await expect.poll(onImage).toBe(true)

  await userEvent.keyboard(keys)
  await cancelSearch()

  await expect.element(editor).toHaveFocus()
  expect(onImage()).toBe(true)

  // `k` returns from the image to the text column the caret left.
  await userEvent.keyboard('k')

  await expect.poll(onImage).toBe(false)
  expect(caretOffset(editor)).toBe(1)
})

// @requirement PRODUCT.md §20.14.7
it('moves from the image caret to the first match when Search opens a result in the same node', async () => {
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  // With its size stored, the loaded image changes nothing in the document. Otherwise the delayed size
  // refreshes the open Search, and Enter does nothing until the new results arrive.
  const attachment = { id: 'image', mimeType: 'image/png' as const, width: 200, height: 150 }
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text: 'red apple', children: [], attachment }] },
    location: { currentParentId: null, selectedNodeId: 'one' },
  })
  await expect.poll(() => container.querySelector<HTMLImageElement>('[data-node-id="one"] img')?.naturalWidth).toBe(200)
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  const onImage = () => editor.classList.contains('node-input-image-caret')
  await userEvent.keyboard('lj')
  await expect.poll(onImage).toBe(true)

  await userEvent.keyboard('/')
  await searchbox().fill('apple')
  await expect.element(page.getByRole('option', { name: /red apple/ })).toBeVisible()
  await userEvent.keyboard('{Enter}')

  await expect.poll(searchOpen).toBe(false)
  await expect.element(editor).toHaveFocus()
  expect(onImage()).toBe(false)
  expect(caretOffset(editor)).toBe('red '.length)
  expect(vimMode()).toBe('NORMAL')
})

// @requirement PRODUCT.md §20.14
it.each(OPENERS)('drops a count and a pending operator when %s opens Search', async (_name, keys) => {
  const texts = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']
  const { snapshot } = await renderApp({
    vimEnabled: true,
    document: { roots: texts.map((text) => ({ id: text.toLowerCase(), text, children: [] })) },
  })
  const rows = () => snapshot().document.roots.map((root) => root.text)
  await expect.element(row(1)).toHaveFocus()

  await userEvent.keyboard('3')
  await userEvent.keyboard(keys)
  await cancelSearch()

  // A surviving count would move three rows.
  await userEvent.keyboard('j')

  await expect.element(row(2)).toHaveFocus()

  await userEvent.keyboard('d')
  await userEvent.keyboard(keys)
  await cancelSearch()

  // A surviving operator would delete two rows.
  await userEvent.keyboard('j')

  await expect.element(row(3)).toHaveFocus()
  expect(rows()).toEqual(texts)
  expect(vimMode()).toBe('NORMAL')
})

// @requirement PRODUCT.md §20.14.7
it('finds text typed in Replace mode and continues Replace after Search is cancelled', async () => {
  const { node } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'one', text: 'alpha apple', children: [] },
        { id: 'two', text: 'other example', children: [] },
      ],
    },
  })
  await expect.element(row(1)).toHaveFocus()
  await userEvent.keyboard('0RZZ')
  expect(vimMode()).toBe('REPLACE')

  await userEvent.keyboard('{Meta>}f{/Meta}')
  await searchbox().fill('ZZpha')

  await expect.element(page.getByRole('option', { name: /ZZpha apple/ })).toBeVisible()

  await cancelSearch()

  await expect.element(row(1)).toHaveFocus()
  expect(vimMode()).toBe('REPLACE')

  await userEvent.keyboard('Q{Escape}')

  await expect.poll(() => node('one').text).toBe('ZZQha apple')

  // The commit before Search is one undo step and the typing after the cancel is the next.
  await userEvent.keyboard('u')

  await expect.poll(() => node('one').text).toBe('ZZpha apple')

  await userEvent.keyboard('u')

  await expect.poll(() => node('one').text).toBe('alpha apple')
})

// @requirement PRODUCT.md §20.14
it('gives the former search keys no effect in Normal mode and types / and ? in Insert', async () => {
  const { node } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'one', text: 'Alpha', children: [] },
        { id: 'two', text: 'Bravo', children: [] },
      ],
    },
  })
  const editor = row(1)
  await expect.element(editor).toHaveFocus()
  await userEvent.keyboard('ll')
  expect(caretOffset(editor.element() as HTMLElement)).toBe(2)

  await userEvent.keyboard('nN?')
  await userEvent.keyboard('{Meta>}g{/Meta}')
  await userEvent.keyboard('{Meta>}{Shift>}g{/Shift}{/Meta}')
  await userEvent.keyboard('{Meta>};{/Meta}')
  await userEvent.keyboard('{Meta>}{Shift>}f{/Shift}{/Meta}')
  await userEvent.keyboard('{Meta>}{Alt>}f{/Alt}{/Meta}')

  expect(searchOpen()).toBe(false)
  await expect.element(editor).toHaveFocus()
  expect(caretOffset(editor.element() as HTMLElement)).toBe(2)
  expect(vimMode()).toBe('NORMAL')
  expect(node('one').text).toBe('Alpha')

  await userEvent.keyboard('i/?')

  await expect.poll(() => node('one').text).toBe('Al/?pha')
  expect(searchOpen()).toBe(false)
  expect(vimMode()).toBe('INSERT')
})
