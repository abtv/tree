import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

// @requirement PRODUCT.md §13.1
// clipboard.spec.ts keeps system reads, HTML conversion, cut/paste and pointer selection.
// Exercise the same DOM paste event here with the real store and an in-memory text clipboard.
const url = 'https://example.com'

async function startEditing() {
  const { container, clipboard } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text: '', children: [] }] },
  })
  const editor = () => container.querySelector<HTMLElement>('.node-input')!
  const links = () => [...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))
  const paste = async (text: string) => {
    const before = nodeText(editor())
    clipboard.current = { kind: 'text', text }
    editor().dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }))
    await expect.poll(() => nodeText(editor())).not.toBe(before)
  }
  const first = await editorAt(container, 1)
  first.focus()
  await userEvent.keyboard('i')
  return { container, editor, links, paste }
}

// @requirement PRODUCT.md §13.2
it.each([
  [0, 0.8, ''],
  [1, 0.2, 'W'],
  [1, 0.8, 'W'],
  [2, 0.2, ''],
] as const)('keeps only presses inside the selected character at %i + %f', async (index, fraction, expected) => {
  const text = `WWW ${url}`
  const links = [{ start: 4, end: text.length, url }]
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'one', text, links, children: [] }] },
  })
  const editor = await editorAt(container, 1)
  const label = editor.firstChild!
  editor.focus()
  window.getSelection()!.setBaseAndExtent(label, 1, label, 2)
  window.treeApi.showEditorContextMenu = async () => null
  const range = document.createRange()
  range.setStart(label, index)
  range.setEnd(label, index + 1)
  const box = range.getBoundingClientRect()

  editor.dispatchEvent(
    new MouseEvent('contextmenu', {
      button: 2,
      bubbles: true,
      cancelable: true,
      clientX: box.left + box.width * fraction,
      clientY: box.top + box.height / 2,
    }),
  )

  expect(window.getSelection()?.toString()).toBe(expected)
})

it('pastes an HTTP URL as a clickable hyperlink', async () => {
  const { editor, paste } = await startEditing()

  await paste(url)

  const link = editor().querySelector('a')!
  expect(link.textContent).toBe(url)
  expect(link.getAttribute('href')).toBe(url)
  expect(link.target).toBe('_blank')
  expect(getComputedStyle(editor()).cursor).toBe('text')
  expect(getComputedStyle(link).cursor).toBe('default')

  await userEvent.keyboard('{Meta>}')

  expect(getComputedStyle(link).cursor).toBe('pointer')

  await userEvent.keyboard('{/Meta}')

  expect(getComputedStyle(link).cursor).toBe('default')

  editor().blur()

  await expect.poll(() => getComputedStyle(editor()).cursor).toBe('default')
})

// @requirement PRODUCT.md §13
it('makes one hyperlink of URLs pasted back to back, because they form one word', async () => {
  const { editor, links, paste } = await startEditing()

  await paste('https://one.example')
  await paste('https://two.example')

  expect(nodeText(editor())).toBe('https://one.examplehttps://two.example')
  expect(links()).toEqual(['https://one.examplehttps://two.example'])

  await paste(' ')
  await paste('https://three.example')

  expect(links()).toEqual(['https://one.examplehttps://two.example', 'https://three.example'])
})

// @requirement PRODUCT.md §13
it('draws a URL pasted inside another word as plain text until whitespace separates it', async () => {
  const { editor, links, paste } = await startEditing()
  await userEvent.keyboard('AB')
  setCaret(editor(), 1)

  await paste(url)

  expect(nodeText(editor())).toBe(`A${url}B`)
  expect(links()).toEqual([])

  setCaret(editor(), 1)
  await userEvent.keyboard(' ')

  await expect.poll(links).toEqual([`${url}B`])
  expect(nodeText(editor())).toBe(`A ${url}B`)
  expect(document.activeElement).toBe(editor())

  await userEvent.keyboard('x')

  expect(nodeText(editor())).toBe(`A x${url}B`)
  expect(links()).toEqual([])
})

it('creates links for valid URLs in multiline paste', async () => {
  const { container, links, paste } = await startEditing()

  await paste('https://one.example\nhttps://two.example')

  expect(links()).toEqual(['https://one.example', 'https://two.example'])
  expect(container.querySelectorAll('.node-input')).toHaveLength(2)
})

it('keeps the editor writable after a hyperlink is pasted', async () => {
  const { editor, paste } = await startEditing()
  await paste(url)

  await userEvent.keyboard('{End}x')

  expect(nodeText(editor())).toBe(url + 'x')
})

it('removes one linked character with Backspace at its end', async () => {
  const { editor, links, paste } = await startEditing()
  await paste(url)

  await userEvent.keyboard('{Backspace}')

  expect(nodeText(editor())).toBe('https://example.co')
  expect(links()).toEqual(['https://example.co'])
})

it('keeps the caret within a hyperlink while editing before following text', async () => {
  const { editor, links, paste } = await startEditing()
  await userEvent.keyboard('A ')
  setCaret(editor(), 2)
  await paste(url)
  await paste(' B')
  setCaret(editor(), 2 + url.length)

  await userEvent.keyboard('{Backspace}x')

  expect(nodeText(editor())).toBe('A https://example.cox B')
  expect(links()).toEqual(['https://example.cox'])
})
