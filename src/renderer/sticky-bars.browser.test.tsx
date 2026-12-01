import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { renderApp } from './test/browser-harness'

// The title strip, location toolbar and status bar stay in place while only the content between them scrolls. These
// cases moved from the Electron E2E suite: the bars are laid out by the production stylesheet in a page of the window
// height, which needs no Electron window.
function scrollContent(container: HTMLElement): HTMLElement {
  const viewport = container.querySelector<HTMLElement>('.scroll-viewport')
  if (viewport === null) throw new Error('The content area is not rendered')
  viewport.scrollTo(0, 1500)
  return viewport
}

beforeEach(async () => {
  await page.viewport(1000, 700)
})

// @requirement PRODUCT.md §2.2
it('keeps the location toolbar at the top while only the content below it scrolls and owns the scrollbar', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'root',
          text: 'Root',
          children: Array.from({ length: 200 }, (_, index) => ({
            id: `c${index}`,
            text: `Child ${index}`,
            children: [],
          })),
        },
      ],
    },
    location: { currentParentId: 'root', selectedNodeId: 'c0' },
  })
  const bar = await vi.waitFor(() => {
    const element = container.querySelector<HTMLElement>('.location-bar')
    if (element === null) throw new Error('The location toolbar is not rendered')
    return element
  })

  const viewport = scrollContent(container)

  await expect.poll(() => viewport.scrollTop).toBeGreaterThan(500)
  // The document itself never scrolls, so no scrollbar spans the toolbar.
  expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(innerHeight)

  // The toolbar sits directly below the window title strip (§20.5), and the content area directly below it.
  const strip = container.querySelector('.title-bar')!.getBoundingClientRect()
  const box = bar.getBoundingClientRect()

  expect(strip.top).toBe(0)
  expect(box.top).toBe(strip.height)
  expect(viewport.getBoundingClientRect().top).toBe(box.top + box.height)
  // The scrollbar occupies the right edge of the content area only, never the toolbar row.
  expect(bar.clientWidth).toBe(document.documentElement.clientWidth)
})

describe.each(['vim', 'standard'] as const)('the status bar in %s editing', (mode) => {
  // @requirement PRODUCT.md §20.2.7
  it('stays below the scrolling content', async () => {
    const { container } = await renderApp({
      vimEnabled: mode === 'vim',
      document: {
        roots: Array.from({ length: 200 }, (_, index) => ({ id: `r${index}`, text: `Root ${index}`, children: [] })),
      },
      location: { currentParentId: null, selectedNodeId: 'r0' },
    })
    await vi.waitFor(() => {
      if (container.querySelector('.status-bar') === null) throw new Error('The status bar is not rendered')
    })

    const viewport = scrollContent(container)

    await expect.poll(() => viewport.scrollTop).toBeGreaterThan(500)
    const status = container.querySelector('.status-bar')!.getBoundingClientRect()

    expect(status.bottom).toBe(innerHeight)
    // The content area ends exactly where the status bar begins, so its scrollbar never reaches it.
    expect(viewport.getBoundingClientRect().bottom).toBe(status.top)

    const indicator = container.querySelector<HTMLElement>('[aria-label="Vim mode"]')
    if (mode === 'vim') {
      const bounds = indicator!.getBoundingClientRect()

      expect(bounds.top).toBeGreaterThanOrEqual(status.top)
      expect(bounds.bottom).toBeLessThanOrEqual(status.bottom)
      // The indicator is not editable text, so the pointer over it must not become the text-editing I-beam.
      expect(getComputedStyle(indicator!).cursor).toBe('default')
    } else {
      expect(indicator).toBeNull()
    }
  })
})
