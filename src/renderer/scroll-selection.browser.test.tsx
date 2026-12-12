import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'

const painted = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

async function mountTallRows(tall: number[]) {
  await page.viewport(640, 450)
  const roots = Array.from({ length: 100 }, (_, index) => ({
    id: `n${index}`,
    text: tall.includes(index) ? Array(30).fill('Tall line').join('\n') : `Row ${index}`,
    children: [],
  }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  const first = await editorAt(container, 1)
  expect(document.activeElement).toBe(first)
  const viewport = container.querySelector<HTMLElement>('.scroll-viewport')!
  function geometry() {
    const view = viewport.getBoundingClientRect()
    const row = document.activeElement!.closest<HTMLElement>('.node-row')!
    const rect = row.getBoundingClientRect()
    return {
      id: row.dataset['nodeId'],
      top: rect.top - view.top,
      gap: view.bottom - rect.bottom,
      height: rect.height,
      area: view.height,
      scrollTop: viewport.scrollTop,
      max: viewport.scrollHeight - viewport.clientHeight,
    }
  }
  await userEvent.keyboard('51{Shift>}G{/Shift}')
  await expect.poll(() => geometry().id).toBe('n50')
  await expect.poll(() => viewport.scrollTop).toBeGreaterThan(0)
  return { viewport, geometry }
}

// @requirement PRODUCT.md §20.8
it('gg reaches the document start with an oversized first row', async () => {
  const { geometry } = await mountTallRows([0, 50])

  await userEvent.keyboard('gg')
  await painted()

  const state = geometry()
  expect(state.id).toBe('n0')
  expect(state.height).toBeGreaterThan(state.area)
  expect(state.scrollTop).toBe(0)
  expect(state.top).toBeGreaterThanOrEqual(25)
})

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §20.8
it('H, M and L keep scrolling unchanged when only a clipped row is visible', async () => {
  const { viewport, geometry } = await mountTallRows([50])
  // A real wheel event cancels the application's pending reveal.
  await userEvent.wheel(viewport, { delta: { y: 75 } })
  await expect.poll(() => geometry().top).toBe(-50)
  await painted()
  const before = geometry()
  expect(before.id).toBe('n50')

  for (const key of ['H', 'M', 'L']) {
    await userEvent.keyboard(key)
    await painted()

    expect(geometry(), key).toEqual(before)
  }
})
