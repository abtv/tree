import { describe, expect, it, vi } from 'vitest'
import { cdp, userEvent } from 'vitest/browser'
import { nodeText, setCaret } from './editor-dom'
import { caretOffset, literalKeys, renderApp } from './test/browser-harness'

interface Case {
  name: string
  seedText: string
  caret: number
  typed: string
  links: number
}

// Realistic lines typed key by key through trusted browser input. A typed character that is lost, doubled or
// moved, or a caret that does not follow the typing, fails the exact text and caret assertions below. The
// Electron spec e2e/electron/typed-input.spec.ts keeps the native run with the committed typography baseline.
const CASES: readonly Case[] = [
  {
    name: 'a URL with a path, query, and fragment between words',
    seedText: '',
    caret: 0,
    typed: 'see https://example.com/a/b?x=1&y=2#top now',
    links: 1,
  },
  {
    name: 'operator-like punctuation',
    seedText: '',
    caret: 0,
    typed: 'a -> b => c != d == e <= f >= g :: h // i',
    links: 0,
  },
  {
    name: 'brackets, quotes, and symbols',
    seedText: '',
    caret: 0,
    typed: '(a) [b] {c} "d" \'e\' `f` #{g} ~!@$%^&*',
    links: 0,
  },
  { name: 'repeated slashes and dots', seedText: '', caret: 0, typed: 'path/to//file///x ... :: -- ++', links: 0 },
  {
    name: 'a URL typed in front of an existing word and then a space',
    seedText: 'start end',
    caret: 6,
    typed: 'http://x.com/p ',
    links: 1,
  },
  {
    name: 'two URLs and trailing text',
    seedText: '',
    caret: 0,
    typed: 'http://localhost:8080 https://example.com/x done',
    links: 2,
  },
]

const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

/** The editor element changes from a textarea to the rich editor when typing creates a link. */
function firstEditor(container: HTMLElement): HTMLElement {
  const element = container.querySelector<HTMLElement>('[aria-label="Node 1"]')
  if (element === null) throw new Error('Node 1 is not rendered')
  return element
}

describe.each(['vim', 'standard'] as const)('typed input in %s editing', (mode) => {
  // @requirement PRODUCT.md §13
  it.each(CASES)('types $name exactly as typed', async (entry) => {
    const { container } = await renderApp({
      document: { roots: [{ id: 'root', text: entry.seedText, children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
      vimEnabled: mode === 'vim',
    })
    const editor = () => firstEditor(container)
    await vi.waitFor(editor)

    editor().focus()
    if (mode === 'vim') {
      await userEvent.keyboard('i')
      await expect.poll(vimMode).toBe('INSERT')
    }
    setCaret(editor(), entry.caret)
    await userEvent.keyboard(literalKeys(entry.typed))

    const expected = `${entry.seedText.slice(0, entry.caret)}${entry.typed}${entry.seedText.slice(entry.caret)}`

    await expect.poll(() => nodeText(editor())).toBe(expected)
    expect(editor().querySelectorAll('a').length).toBe(entry.links)
    expect(document.activeElement).toBe(editor())
    expect(caretOffset(editor())).toBe(entry.caret + entry.typed.length)
  })

  // An input method shows its letters in the text before the final character replaces them. The text
  // area that receives them must stay until then, so the hyperlink is drawn when the composition ends.
  // @requirement PRODUCT.md §13
  it('draws an address completed by a native composition as a hyperlink when the composition ends', async () => {
    const seedText = 'see https://'
    const { container, snapshot } = await renderApp({
      document: { roots: [{ id: 'root', text: seedText, children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
      vimEnabled: mode === 'vim',
    })
    const editor = () => firstEditor(container)
    await vi.waitFor(editor)
    const plain = editor()
    expect(plain).toBeInstanceOf(HTMLTextAreaElement)
    plain.focus()
    if (mode === 'vim') {
      await userEvent.keyboard('i')
      await expect.poll(vimMode).toBe('INSERT')
    }
    setCaret(plain, seedText.length)
    const session = cdp()

    await session.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })

    await expect.poll(() => snapshot().document.roots[0]!.text).toBe('see https://ni')
    expect(editor()).toBe(plain)

    await session.send('Input.insertText', { text: '你' })

    await expect.poll(() => editor().querySelector('a')?.textContent).toBe('https://你')
    expect(nodeText(editor())).toBe('see https://你')
    expect(document.activeElement).toBe(editor())
    expect(caretOffset(editor())).toBe(13)

    await userEvent.keyboard('x ')

    await expect.poll(() => nodeText(editor())).toBe('see https://你x ')
    expect(editor().querySelector('a')?.getAttribute('href')).toBe('https://你x')
    expect(document.activeElement).toBe(editor())
    expect(caretOffset(editor())).toBe(15)
  })
})
