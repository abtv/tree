import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText, setCaret } from './editor-dom'
import { caretOffset, editorAt, renderApp } from './test/browser-harness'

// Cmd+A, Cmd+C, typing and Cmd+V through trusted keys in the real App and store. Chrome replaces the selected text
// with the typed space, so a copy that collapsed or moved the selection, or a paste that missed the typed caret,
// fails the exact text below. The harness clipboard stands in for the system clipboard, whose writes and reads
// e2e/electron/editing.spec.ts keeps in both editing modes.
const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function editorLabelled(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (element === null) throw new Error(`${label} is not rendered`)
  return element
}

describe.each(['vim', 'standard'] as const)('copying typed plain text in %s editing', (mode) => {
  async function typeAndCopy() {
    const rendered = await renderApp({
      vimEnabled: mode === 'vim',
      document: { roots: [{ id: 'root', text: '', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const editor = (index: number) => editorLabelled(rendered.container, `Node ${index}`)
    await vi.waitFor(() => editor(1))
    editor(1).focus()
    if (mode === 'vim') {
      await userEvent.keyboard('i')
      await expect.poll(vimMode).toBe('INSERT')
    }

    await userEvent.keyboard('Plain text')
    await userEvent.keyboard('{Meta>}a{/Meta}{Meta>}c{/Meta}')

    await expect.poll(() => rendered.clipboard.written?.text).toBe('Plain text')
    expect(nodeText(editor(1))).toBe('Plain text')
    expect(getSelectionRange(editor(1))).toEqual({ start: 0, end: 10 })
    return editor
  }

  it('pastes copied plain text after typing a space in the copied node', async () => {
    const editor = await typeAndCopy()

    await userEvent.keyboard(' ')

    await expect.poll(() => nodeText(editor(1))).toBe(' ')

    await userEvent.keyboard('{Meta>}v{/Meta}')

    await expect.poll(() => nodeText(editor(1))).toBe(' Plain text')
    expect(document.activeElement).toBe(editor(1))
  })

  it('pastes copied plain text with Cmd+V after typing in the target node', async () => {
    const editor = await typeAndCopy()

    await userEvent.keyboard('{End}{Enter} ')

    await expect.poll(() => nodeText(editor(2))).toBe(' ')
    expect(document.activeElement).toBe(editor(2))

    await userEvent.keyboard('{Meta>}v{/Meta}')

    await expect.poll(() => nodeText(editor(2))).toBe(' Plain text')
    expect(nodeText(editor(1))).toBe('Plain text')
  })
})

// Standard editing leaves Escape to the browser: trusted keys show that it moves no caret or selection and keeps the
// typing session. App.test.tsx "leaves the text and undo grouping unchanged on Escape when Vim editing is disabled"
// checks the same rule with synthetic events.
it('leaves the text, caret, selection, and undo grouping unchanged on Escape in standard editing', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'root', text: '', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const editor = () => editorLabelled(container, 'Node 1')
  await vi.waitFor(editor)
  editor().focus()

  await userEvent.keyboard('ab{ArrowLeft}{Escape}')

  await expect.poll(() => nodeText(editor())).toBe('ab')
  expect(document.activeElement).toBe(editor())
  expect(getSelectionRange(editor())).toEqual({ start: 1, end: 1 })

  await userEvent.keyboard('{Meta>}a{/Meta}{Escape}')

  expect(document.activeElement).toBe(editor())
  expect(getSelectionRange(editor())).toEqual({ start: 0, end: 2 })

  // Escape does not end the text session, so the edits before and after it undo together.
  await userEvent.keyboard('{End}c{Escape}d')

  await expect.poll(() => nodeText(editor())).toBe('abcd')

  await userEvent.keyboard('{Meta>}z{/Meta}')

  await expect.poll(() => nodeText(editor())).toBe('ab')
})

// @requirement PRODUCT.md §5.1
async function typeInInsert(text: string) {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text: '', children: [] }] },
  })
  const editor = (index: number) => editorLabelled(container, `Node ${index}`)
  ;(await editorAt(container, 1)).focus()
  await userEvent.keyboard('i' + text)
  const expectRows = async (...texts: string[]) => {
    await expect.poll(() => [...container.querySelectorAll<HTMLElement>('.node-input')].map(nodeText)).toEqual(texts)
    const last = editor(texts.length)
    expect(document.activeElement).toBe(last)
    expect(caretOffset(last)).toBe(0)
  }
  return { editor, expectRows }
}

it('Enter at the end creates an empty sibling, and pressing it again creates the next one', async () => {
  const { editor, expectRows } = await typeInInsert('Current')

  await userEvent.keyboard('{Enter}')

  await expectRows('Current', '')

  await userEvent.keyboard('{Enter}')

  await expectRows('Current', '', '')

  await userEvent.keyboard('Next')

  expect(nodeText(editor(3))).toBe('Next')
  expect(nodeText(editor(1))).toBe('Current')
})

it('repeated Enter after a split keeps the caret before the suffix', async () => {
  const suffix = 'press backspace in the beginning of the string'
  const { editor, expectRows } = await typeInInsert('one line' + suffix)
  setCaret(editor(1), 8)

  await userEvent.keyboard('{Enter}')

  await expectRows('one line', suffix)

  await userEvent.keyboard('{Enter}')

  await expectRows('one line', '', suffix)

  await userEvent.keyboard('{Enter}Here: ')

  expect(nodeText(editor(2))).toBe('')
  expect(nodeText(editor(3))).toBe('')
  expect(nodeText(editor(4))).toBe('Here: ' + suffix)
  expect(document.activeElement).toBe(editor(4))
})

it('Enter at the beginning of linked text retains its rich editor caret', async () => {
  const url = 'https://example.com'
  const { editor, expectRows } = await typeInInsert(url)
  setCaret(editor(1), 0)

  await userEvent.keyboard('{Enter}{Enter}')

  await expectRows('', '', url)
  expect(editor(3).querySelector('a')?.getAttribute('href')).toBe(url)
  expect(document.getSelection()?.isCollapsed).toBe(true)

  await userEvent.keyboard('Here: ')

  expect(nodeText(editor(3))).toBe('Here: ' + url)
})

// @requirement PRODUCT.md §8.3
it('joins a linked row into a plain row and places the caret in the replacement rich editor', async () => {
  const url = 'https://example.com'
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'plain', text: 'See ', children: [] },
        { id: 'linked', text: url, links: [{ start: 0, end: url.length, url }], children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'linked' },
  })
  const second = await editorAt(container, 2)
  second.focus()
  await userEvent.keyboard('i')
  setCaret(second, 0)

  await userEvent.keyboard('{Backspace}')

  await expect.poll(() => container.querySelectorAll('.node-input').length).toBe(1)
  const first = await editorAt(container, 1)
  expect(first.isContentEditable).toBe(true)
  expect(nodeText(first)).toBe('See ' + url)
  expect(first.querySelector('a')?.getAttribute('href')).toBe(url)
  expect(document.activeElement).toBe(first)
  expect(document.getSelection()?.isCollapsed).toBe(true)
  expect(caretOffset(first)).toBe(4)

  await userEvent.keyboard('more ')

  expect(nodeText(first)).toBe('See more ' + url)
  expect(first.querySelector('a')?.getAttribute('href')).toBe(url)
})
