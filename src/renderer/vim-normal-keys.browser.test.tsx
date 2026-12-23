import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// Trusted keys reach a real textarea here, so a Vim Normal key that loses its preventDefault lets Chrome also
// move the caret or edit text: native End would leave the caret after the last character, native Space would
// type a space, and native Delete would remove a second character.
// @requirement PRODUCT.md §20.2.33
it('moves with the arrow keys, Space, Home and End and deletes with Delete in Normal mode', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'first', text: 'abc', children: [] },
        { id: 'second', text: 'foo bar', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'second' },
  })
  const editor = (index: number) => {
    const element = container.querySelector<HTMLTextAreaElement>(`textarea[aria-label="Node ${index}"]`)
    if (element === null) throw new Error(`Node ${index} has no plain editor`)
    return element
  }
  await vi.waitFor(() => editor(2))
  editor(2).focus()
  setCaret(editor(2), 4)
  await expect.poll(() => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()).toBe('NORMAL')

  await userEvent.keyboard('{ArrowLeft}')

  await expect.poll(() => editor(2).selectionStart).toBe(3)

  await userEvent.keyboard(' ')

  await expect.poll(() => editor(2).selectionStart).toBe(4)
  expect(editor(2).value).toBe('foo bar')

  await userEvent.keyboard('{End}')

  await expect.poll(() => editor(2).selectionStart).toBe(6)

  await userEvent.keyboard('{Home}{Delete}')

  await expect.poll(() => editor(2).value).toBe('oo bar')

  await userEvent.keyboard('{ArrowLeft}')

  await expect.poll(() => document.activeElement).toBe(editor(1))
  expect(editor(1).selectionStart).toBe(2)
})

// @requirement PRODUCT.md §20.2.27
it.each([
  { keys: 'l', mode: 'NORMAL' },
  { keys: 'lvl', mode: 'VISUAL' },
  { keys: 'lV', mode: 'VISUAL NODE' },
])('ignores Option and Cmd with editing and navigation keys in $mode mode', async ({ keys, mode }) => {
  const { container, snapshot } = await renderApp({
    vimEnabled: true,
    document: {
      roots: ['first', 'foo bar', '', 'last'].map((text, index) => ({ id: 'n' + index, text, children: [] })),
    },
    location: { currentParentId: null, selectedNodeId: 'n1' },
  })
  await vi.waitFor(() => expect(container.querySelector('textarea[aria-label="Node 2"]')).toBe(document.activeElement))
  const documentBefore = snapshot().document
  const state = () => {
    const input = document.activeElement as HTMLTextAreaElement
    return [
      document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim(),
      input.getAttribute('aria-label'),
      input.selectionStart,
      input.selectionEnd,
    ]
  }
  await userEvent.keyboard('0' + keys)
  await expect.poll(() => state()[0]).toBe(mode)
  const before = state()

  for (const modifier of ['Alt', 'Meta'])
    for (const key of [
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
      'Delete',
      ...(modifier === 'Alt' ? ['Backspace', 'Enter'] : []),
    ]) {
      await userEvent.keyboard(`{${modifier}>}{${key}}{/${modifier}}`)
      await new Promise((resolve) => requestAnimationFrame(resolve))

      expect(state(), modifier + '+' + key).toEqual(before)
      expect(snapshot().document, modifier + '+' + key).toBe(documentBefore)
    }
})

// macOS binds Ctrl+D to a forward delete in text fields, and Playwright sends that editing command with the key there,
// so a Ctrl+d that kept its native default would also delete the character under the Normal block.
it('moves by half a page with Ctrl+d and Ctrl+u without editing the text', async () => {
  const texts = ['alpha', 'bravo', 'charlie', 'delta', 'echo']
  const { container, node } = await renderApp({
    vimEnabled: true,
    document: { roots: texts.map((text) => ({ id: text, text, children: [] })) },
    location: { currentParentId: null, selectedNodeId: 'alpha' },
  })
  const editor = (index: number) => {
    const element = container.querySelector<HTMLTextAreaElement>(`textarea[aria-label="Node ${index}"]`)
    if (element === null) throw new Error(`Node ${index} has no plain editor`)
    return element
  }
  await vi.waitFor(() => editor(1))
  editor(1).focus()
  setCaret(editor(1), 0)
  await expect.poll(() => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()).toBe('NORMAL')

  await userEvent.keyboard('{Control>}d{/Control}')

  await expect.poll(() => document.activeElement === editor(1)).toBe(false)
  expect(document.activeElement).toBeInstanceOf(HTMLTextAreaElement)

  await userEvent.keyboard('{Control>}u{/Control}')

  await expect.poll(() => document.activeElement).toBe(editor(1))
  expect(texts.map((text) => node(text).text)).toEqual(texts)
  expect(texts.map((_, index) => editor(index + 1).value)).toEqual(texts)
})
