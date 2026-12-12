import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'

// Electron owns Cmd+Enter dispatch, restart and the appearance baselines.
// @requirement PRODUCT.md §2.5
async function renderTasks() {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: ['Alpha', 'Bravo', 'Charlie'].map((text) => ({ id: text, text, children: [] })) },
  })
  const first = (await editorAt(container, 1)) as HTMLTextAreaElement
  first.focus()
  const mode = () => container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
  const struck = () =>
    [...container.querySelectorAll('.node-input')].map((row) => row.classList.contains('node-input-struck'))
  await expect.poll(mode).toBe('NORMAL')
  return { first, container, mode, struck }
}

const toggle = '{Meta>}{Enter}{/Meta}'

it('toggles in Normal mode and keeps Normal mode', async () => {
  const { mode, struck } = await renderTasks()

  await userEvent.keyboard(toggle)

  await expect.poll(struck).toEqual([true, false, false])
  expect(mode()).toBe('NORMAL')
})

it('keeps a Normal-mode select-all highlighted across a toggle', async () => {
  const { first, struck } = await renderTasks()
  await userEvent.keyboard('{Meta>}a{/Meta}')
  await expect.poll(() => first.classList.contains('node-input-text-selected')).toBe(true)

  await userEvent.keyboard(toggle)

  await expect.poll(struck).toEqual([true, false, false])
  expect(first.classList.contains('node-input-text-selected')).toBe(true)
  expect([first.selectionStart, first.selectionEnd]).toEqual([0, 5])
})

it('commits a pending Replace edit before toggling and returns to Normal mode', async () => {
  const { first, mode, struck } = await renderTasks()
  await userEvent.keyboard('RZe')
  await expect.poll(mode).toBe('REPLACE')

  await userEvent.keyboard(toggle)

  await expect.poll(struck).toEqual([true, false, false])
  expect(first.value).toBe('Zepha')
  expect(mode()).toBe('NORMAL')

  await userEvent.keyboard('u')

  await expect.poll(struck).toEqual([false, false, false])
  expect(first.value).toBe('Zepha')

  await userEvent.keyboard('u')

  await expect.poll(() => first.value).toBe('Alpha')
})

it('toggles the whole-node Visual range and the current node in character Visual mode', async () => {
  const { first, container, mode, struck } = await renderTasks()
  const second = await editorAt(container, 2)
  second.focus()
  await userEvent.keyboard(toggle)
  await expect.poll(struck).toEqual([false, true, false])
  first.focus()
  await userEvent.keyboard('Vjj')
  await expect.poll(mode).toBe('VISUAL NODE')

  await userEvent.keyboard(toggle)

  await expect.poll(struck).toEqual([true, true, true])
  expect(mode()).toBe('NORMAL')

  await userEvent.keyboard('Vkk' + toggle)

  await expect.poll(struck).toEqual([false, false, false])

  await userEvent.keyboard('vl')
  await expect.poll(mode).toBe('VISUAL')
  await userEvent.keyboard(toggle)

  await expect.poll(struck).toEqual([true, false, false])
  expect(mode()).toBe('VISUAL')
})
