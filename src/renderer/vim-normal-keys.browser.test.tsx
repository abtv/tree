import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// Trusted keys reach a real textarea here, so a Vim Normal key that loses its preventDefault lets Chrome also
// move the caret or delete text: native End would leave the caret after the last character, and native Delete
// would remove a second character.
it('moves with the arrow keys, Home and End and deletes with Delete in Normal mode', async () => {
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

  await userEvent.keyboard('{End}')

  await expect.poll(() => editor(2).selectionStart).toBe(6)

  await userEvent.keyboard('{Home}{Delete}')

  await expect.poll(() => editor(2).value).toBe('oo bar')

  await userEvent.keyboard('{ArrowLeft}')

  await expect.poll(() => document.activeElement).toBe(editor(1))
  expect(editor(1).selectionStart).toBe(2)
})
