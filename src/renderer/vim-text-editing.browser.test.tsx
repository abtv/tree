import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText, setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// Replace continued through a trusted double-click on a word. Chrome makes the native word selection between the two
// presses, so a second press that finishes Replace and resets the DOM selection, or a release that ignores the
// selected word, fails the selection and text assertions below. The focused hook test "replaces a double-clicked word
// once and continues overwrite (pending: %s)" sets that selection itself and cannot detect either fault.
// e2e/electron/vim-text-editing.spec.ts keeps the rich same-node case with its screenshot baseline and vim-interruptions.browser.test.tsx
// checks the plain other-node case.
const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

// A link after the words renders the rich editor without shifting the offsets of the double-clicked word.
const LINK_URL = 'https://example.com'
const LINK_SUFFIX = ` ${LINK_URL}`

// A point inside `word` of `one word tail` in the bundled font, as in the Electron cases.
const WORD_POINT = { x: 55, y: 8 }

function editorLabelled(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (element === null) throw new Error(`${label} is not rendered`)
  return element
}

// @requirement PRODUCT.md §20.2.10
// @requirement PRODUCT.md §20.2.19
it('keeps one typed edit when its count is too large and rejects oversized dot counts', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'first', text: 'abc', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  const editor = () => editorLabelled(container, 'Node 1')
  const text = () => nodeText(editor())
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('.node-row .node-input'), nodeText)
  // This count used to throw during string allocation even with one typed character.
  const oversized = '999999999999'
  await vi.waitFor(editor)
  editor().focus()
  setCaret(editor(), 0)

  await userEvent.keyboard(oversized + 'iX{Escape}')

  await expect.poll(text).toBe('Xabc')
  expect(vimMode()).toBe('NORMAL')

  await userEvent.keyboard(oversized + '.')
  expect(text()).toBe('Xabc')
  await userEvent.keyboard('.')
  await expect.poll(text).toBe('XXabc')
  await userEvent.keyboard('u')
  await expect.poll(text).toBe('Xabc')
  await userEvent.keyboard('u')
  await expect.poll(text).toBe('abc')

  setCaret(editor(), 0)
  await userEvent.keyboard(oversized + '{Shift>}R{/Shift}X{Escape}')

  await expect.poll(text).toBe('Xbc')
  expect(vimMode()).toBe('NORMAL')
  setCaret(editor(), 1)
  await userEvent.keyboard('.')
  await expect.poll(text).toBe('XXc')
  await userEvent.keyboard('u')
  await expect.poll(text).toBe('Xbc')

  await userEvent.keyboard('o{Escape}')
  await expect.poll(rows).toEqual(['Xbc', ''])

  await userEvent.keyboard('101.')

  expect(rows()).toEqual(['Xbc', ''])
  expect(document.activeElement).toBe(editorLabelled(container, 'Node 2'))
  await userEvent.keyboard('.')
  await expect.poll(rows).toEqual(['Xbc', '', ''])
})

// @requirement PRODUCT.md §20.2.16
// @requirement PRODUCT.md §20.2.19
it('repeats an insertion before a link rather than inside its identical first character', async () => {
  const url = 'https://a.test'
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'source', text: 'plain', children: [] },
        { id: 'target', text: url, links: [{ start: 0, end: url.length, url }], children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'source' },
  })
  const source = () => editorLabelled(container, 'Node 1')
  const target = () => editorLabelled(container, 'Node 2')
  const link = () => target().querySelector('a')
  await vi.waitFor(source)
  source().focus()
  setCaret(source(), 0)
  await userEvent.keyboard('ih{Escape}')
  await expect.poll(() => nodeText(source())).toBe('hplain')
  target().focus()
  setCaret(target(), 0)

  await userEvent.keyboard('.')

  await expect.poll(() => nodeText(target())).toBe(`h${url}`)
  expect(link()?.textContent).toBe(url)
  expect(link()?.getAttribute('href')).toBe(url)

  await userEvent.keyboard('u')

  await expect.poll(() => nodeText(target())).toBe(url)
  expect(link()?.getAttribute('href')).toBe(url)
})

// @requirement PRODUCT.md §20.2.19
it('preserves an intervening hyperlink and undoes a disjoint dot replay in one step', async () => {
  const url = 'https://a.test'
  const sourceText = `x(${'a'.repeat(url.length)})q`
  const targetText = `x(${url})q`
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'source', text: sourceText, children: [] },
        { id: 'target', text: targetText, links: [{ start: 2, end: 2 + url.length, url }], children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'source' },
  })
  const source = () => editorLabelled(container, 'Node 1')
  const target = () => editorLabelled(container, 'Node 2')
  await vi.waitFor(source)
  source().focus()
  setCaret(source(), 0)
  await userEvent.keyboard('s')
  await expect.poll(() => nodeText(source())).toBe(sourceText.slice(1))
  await userEvent.keyboard('{End}!{Escape}')
  await expect.poll(() => nodeText(source())).toBe(`${sourceText.slice(1)}!`)
  target().focus()
  setCaret(target(), 0)

  await userEvent.keyboard('.')

  await expect.poll(() => nodeText(target())).toBe(`${targetText.slice(1)}!`)
  expect(target().querySelector('a')?.getAttribute('href')).toBe(url)

  await userEvent.keyboard('u')

  await expect.poll(() => nodeText(target())).toBe(targetText)
  expect(target().querySelector('a')?.getAttribute('href')).toBe(url)
})

// @requirement PRODUCT.md §4.3
// @requirement PRODUCT.md §20.2.20
it('projects word and text-object ranges into a native rich-text selection', async () => {
  // The leading link renders the rich editor.
  const text = 'https://ab [éx 👩‍💻] one two'
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text, links: [{ start: 0, end: 10, url: 'https://ab' }], children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'a' },
  })
  const editor = () => editorLabelled(container, 'Node 1')
  await vi.waitFor(editor)
  expect(editor()).not.toBeInstanceOf(HTMLTextAreaElement)
  editor().focus()
  setCaret(editor(), text.indexOf('é'))

  await userEvent.keyboard('dw')
  await expect.poll(() => nodeText(editor())).toBe('https://ab [👩‍💻] one two')
  await userEvent.keyboard('u')
  await expect.poll(() => nodeText(editor())).toBe(text)

  setCaret(editor(), text.indexOf('['))
  await userEvent.keyboard('vi]')
  await expect.poll(() => document.getSelection()?.toString()).toBe('éx 👩‍💻')
  await userEvent.keyboard('{Escape}')

  setCaret(editor(), text.indexOf('two'))
  await userEvent.keyboard('vge')
  await expect.poll(() => document.getSelection()?.toString()).toBe('e t')
})

// @requirement PRODUCT.md §20.2.6
it.each([false, true])('continues Replace after double-click word selection (plain, pending %s)', async (pending) => {
  const { container, node } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'root', text: 'one word tail', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const editor = () => editorLabelled(container, 'Node 1')
  const first = pending ? 'X' : 'o'
  await vi.waitFor(editor)
  expect(editor()).toBeInstanceOf(HTMLTextAreaElement)
  editor().focus()
  setCaret(editor(), 0)
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard(pending ? 'RX' : 'R')

  await expect.poll(vimMode).toBe('REPLACE')
  await expect.poll(() => nodeText(editor())).toBe(`${first}ne word tail`)

  await userEvent.dblClick(editor(), { position: WORD_POINT })

  await expect.poll(() => getSelectionRange(editor())).toEqual({ start: 4, end: 8 })
  expect(vimMode()).toBe('REPLACE')

  await userEvent.keyboard('Y')

  await expect.poll(() => nodeText(editor())).toBe(`${first}ne Y tail`)

  await userEvent.keyboard('Z')

  await expect.poll(() => nodeText(editor())).toBe(`${first}ne YZtail`)

  await userEvent.keyboard('{Escape}')

  await expect.poll(vimMode).toBe('NORMAL')
  expect(node('root').text).toBe(`${first}ne YZtail`)

  await userEvent.keyboard('{Meta>}z{/Meta}')

  await expect.poll(() => nodeText(editor())).toBe(`${first}ne word tail`)

  if (pending) {
    await userEvent.keyboard('{Meta>}z{/Meta}')

    await expect.poll(() => nodeText(editor())).toBe('one word tail')
  }
})

// @requirement PRODUCT.md §20.2.6
it("continues Replace after double-clicking another node's word (rich)", async () => {
  const { container, node } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'root', text: 'start', children: [] },
        {
          id: 'peer',
          text: `one word tail${LINK_SUFFIX}`,
          links: [{ start: 14, end: 14 + LINK_URL.length, url: LINK_URL }],
          children: [],
        },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const source = () => editorLabelled(container, 'Node 1')
  const destination = () => editorLabelled(container, 'Node 2')
  await vi.waitFor(destination)
  expect(destination()).not.toBeInstanceOf(HTMLTextAreaElement)
  source().focus()
  setCaret(source(), 0)
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard('RX')

  await expect.poll(() => nodeText(source())).toBe('Xtart')

  await userEvent.dblClick(destination(), { position: WORD_POINT })

  await expect.poll(() => document.activeElement === destination()).toBe(true)
  await expect.poll(() => getSelectionRange(destination())).toEqual({ start: 4, end: 8 })
  expect(vimMode()).toBe('REPLACE')
  expect(node('root').text).toBe('Xtart')

  await userEvent.keyboard('YZ')

  await expect.poll(() => nodeText(destination())).toBe(`one YZtail${LINK_SUFFIX}`)

  await userEvent.keyboard('{Escape}')

  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard('{Meta>}z{/Meta}')

  await expect.poll(() => nodeText(destination())).toBe(`one word tail${LINK_SUFFIX}`)

  await userEvent.keyboard('{Meta>}z{/Meta}')

  await expect.poll(() => nodeText(source())).toBe('start')
})
