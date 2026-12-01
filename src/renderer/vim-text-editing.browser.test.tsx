import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText, setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// Replace continued through a trusted double-click on a word. Chrome makes the native word selection between the two
// presses, so a second press that finishes Replace and resets the DOM selection, or a release that ignores the
// selected word, fails the selection and text assertions below. The focused hook test "replaces a double-clicked word
// once and continues overwrite (pending: %s)" sets that selection itself and cannot detect either fault.
// e2e/electron/vim-text-editing.spec.ts keeps the rich same-node case with its screenshot baseline and the plain
// other-node case.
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
