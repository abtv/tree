import { expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { renderApp } from './test/browser-harness'

// Location path overflow with the production stylesheet and bundled typeface. This case moved from the Electron E2E
// suite: the toolbar truncates segments in a page of the window width, which needs no Electron window.
// @requirement PRODUCT.md §2.2
it('preserves short segments while truncating long ones', async () => {
  await page.viewport(1000, 700)
  const shortRoot = 'Test'
  const longAncestor = `Ancestor ${'a'.repeat(160)}`
  const longCurrent = `Current ${'b'.repeat(160)}`
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'root',
          text: shortRoot,
          children: [
            {
              id: 'ancestor',
              text: longAncestor,
              children: [{ id: 'current', text: longCurrent, children: [] }],
            },
          ],
        },
      ],
    },
    location: { currentParentId: 'current', selectedNodeId: 'current' },
  })
  const bar = await vi.waitFor(() => {
    const element = container.querySelector<HTMLElement>('[aria-label="Current location"]')
    if (element?.querySelector('.location-current') == null) throw new Error('The location path is not rendered')
    return element
  })
  const overflow = (element: Element) => element.scrollWidth - element.clientWidth
  const shortSegment = bar.querySelectorAll('.location-link')[0]!
  const longSegment = bar.querySelectorAll('.location-link')[1]!
  const currentSegment = bar.querySelector<HTMLElement>('.location-current')!

  expect(shortSegment.textContent).toBe(shortRoot)
  expect(shortSegment.getAttribute('title')).toBe(shortRoot)
  expect(longSegment.getAttribute('title')).toBe(longAncestor)
  expect(currentSegment.getAttribute('title')).toBe(longCurrent)
  expect(currentSegment).toBeVisible()
  expect(currentSegment.getBoundingClientRect().width).toBeGreaterThan(0)
  expect(overflow(shortSegment)).toBeLessThanOrEqual(2)
  expect(overflow(longSegment)).toBeGreaterThan(1)
  expect(overflow(currentSegment)).toBeGreaterThan(1)
  expect(overflow(bar)).toBeLessThanOrEqual(1)
  expect(overflow(document.documentElement)).toBeLessThanOrEqual(1)

  const heading = container.querySelector<HTMLTextAreaElement>('[aria-label="Current parent"] .node-input')!

  expect(heading.value).toBe(longCurrent)
  expect(heading.getBoundingClientRect().height).toBeGreaterThan(40)
})
