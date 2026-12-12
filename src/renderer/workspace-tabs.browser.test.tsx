import { expect, it, onTestFinished } from 'vitest'
import { userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §27.2
it('chooses tabs with Vim gt and gT', async () => {
  const { container, store } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })
  await editorAt(container, 1)
  for (let i = 0; i < 3; i++) store.openWorkspaceTab(0)
  const active = () =>
    [...container.querySelectorAll('[role="tab"]')].findIndex((tab) => tab.getAttribute('aria-selected') === 'true')
  await expect.poll(active).toBe(3)
  const editor = () => container.querySelector<HTMLTextAreaElement>('.node-input')!
  editor().focus()
  const shifted: string[] = []
  const observe = (event: KeyboardEvent) => {
    if (event.isTrusted && event.shiftKey && (event.key === 'Shift' || event.code === 'KeyT')) shifted.push(event.key)
  }
  window.addEventListener('keydown', observe, true)
  onTestFinished(() => window.removeEventListener('keydown', observe, true))

  await userEvent.keyboard('gt')

  await expect.poll(active).toBe(0)

  await userEvent.keyboard('g{Shift>}T{/Shift}')

  await expect.poll(active).toBe(3)
  expect(shifted).toEqual(['Shift', 'T'])

  await userEvent.keyboard('2gt')

  await expect.poll(active).toBe(1)

  await userEvent.keyboard('3g{Shift>}T{/Shift}')

  await expect.poll(active).toBe(2)
  expect(shifted).toEqual(['Shift', 'T', 'Shift', 'T'])

  await userEvent.keyboard('9gt')

  expect(active()).toBe(2)
  expect(container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()).toBe('NORMAL')

  // An out-of-range command still consumes the prefix.
  const before = editor().value
  await userEvent.keyboard('x')

  await expect.poll(() => editor().value.length).toBe(before.length - 1)
})
