import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

const switchPane = () => userEvent.keyboard('{Control>}{Tab}{/Control}')

async function note(text: string) {
  const { container, snapshot } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'note', text, children: [] },
        { id: 'mark', text: 'Marked', marked: true, children: [] },
      ],
    },
  })
  const editor = await editorAt(container, 1)
  const list = container.querySelector<HTMLElement>('.marks-pane-list')!
  const mode = () => container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
  const toggle = async () => {
    await userEvent.keyboard(':')
    await userEvent.fill(container.querySelector<HTMLInputElement>('[role="combobox"]')!, 'toggle-keyword')
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => document.activeElement).toBe(list)
  }
  return { editor, mode, toggle, snapshot }
}

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.16.1
it.each(['Alpha Beta', 'Alpha Beta 2026-12-17'])('uses the Normal block after Visual in %s', async (text) => {
  const f = await note(text)
  await userEvent.keyboard('0vw')
  await switchPane()

  await f.toggle()

  expect(f.mode()).toBe('NORMAL')
  expect(f.snapshot().document.keywords).toEqual(['Alpha Beta'])

  await f.toggle()
  await switchPane()

  expect(f.snapshot().document.keywords).toEqual(expect.arrayContaining(['Alpha Beta', 'Alpha']))
  expect(document.activeElement).toBe(f.editor)
  expect(getSelectionRange(f.editor)).toEqual({ start: 0, end: 1 })
})

// @requirement PRODUCT.md §20.2.28
it('returns from the pane to a Normal block when opening the command panel ended Insert', async () => {
  const f = await note('Alpha Beta')
  await userEvent.keyboard('0wi')
  await switchPane()

  await f.toggle()
  await switchPane()

  expect(f.snapshot().document.keywords).toEqual(['Beta'])
  expect(f.mode()).toBe('NORMAL')
  expect(getSelectionRange(f.editor)).toEqual({ start: 6, end: 7 })
})

// @requirement PRODUCT.md §27.4
it('continues Replace at the next character after marking from the pane', async () => {
  const f = await note('Alpha Beta')
  await userEvent.keyboard('0wRX')
  await switchPane()

  await f.toggle()

  expect(f.snapshot().document.keywords).toEqual(['Xeta'])
  expect(f.mode()).toBe('REPLACE')

  await switchPane()
  await userEvent.keyboard('Y{Escape}')

  expect(f.snapshot().document.roots[0]!.text).toBe('Alpha XYta')
})

// @requirement PRODUCT.md §27.4
it('keeps the Replace caret when committing a date changes the editor in the pane', async () => {
  const f = await note('Alpha Beta')
  await userEvent.keyboard('0R2026-12-17 Gamma')
  await switchPane()

  await f.toggle()

  expect(f.snapshot().document.keywords).toEqual(['Gamma'])
  expect(f.mode()).toBe('REPLACE')

  await switchPane()
  await userEvent.keyboard('Y{Escape}')

  expect(f.snapshot().document.roots[0]!.text).toBe('2026-12-17 GammaY')
})
