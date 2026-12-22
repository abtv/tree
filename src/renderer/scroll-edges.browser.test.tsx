import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { applyNoteSize } from './note-size'
import { renderApp } from './test/browser-harness'
// The desktop stylesheet lays out the bars as the app draws them.
import './test/desktop-layout'

// The scroll-edge fades are scroll-driven CSS animations on the app's pseudo-elements (PRODUCT.md §20.6). These cases
// moved from the Electron E2E suite: they need the production stylesheet and a scrolling viewport of the page height,
// not an Electron window. e2e/electron/scroll-edges.spec.ts keeps the light and dark baselines of the cut rows.
async function renderRoots(count: number) {
  const rendered = await renderApp({
    vimEnabled: false,
    document: {
      roots: Array.from({ length: count }, (_, index) => ({ id: `r${index}`, text: `Root ${index}`, children: [] })),
    },
    location: { currentParentId: null, selectedNodeId: 'r0' },
  })
  await vi.waitFor(() => {
    if (rendered.container.querySelector('[aria-label="Node 1"]') === null) throw new Error('No rows yet')
  })
  return rendered
}

function viewport(): HTMLElement {
  return document.querySelector<HTMLElement>('.scroll-viewport')!
}

function fadeOpacities(): { top: number; bottom: number } {
  const app = document.querySelector('.tree-app')!
  return {
    top: Number(getComputedStyle(app, '::before').opacity),
    bottom: Number(getComputedStyle(app, '::after').opacity),
  }
}

function scrollContentTo(position: 'start' | 'end' | number): void {
  const element = viewport()
  element.scrollTo(0, position === 'start' ? 0 : position === 'end' ? element.scrollHeight : position)
}

beforeEach(async () => {
  await page.viewport(1000, 700)
})

afterEach(() => {
  for (const name of ['--note-size', '--note-row-height', '--workspace-row-gap']) {
    document.documentElement.style.removeProperty(name)
  }
})

// @requirement PRODUCT.md §20.6
it('fades content toward an edge only while more content lies beyond it', async () => {
  await renderRoots(200)

  scrollContentTo('start')

  await expect.poll(fadeOpacities).toEqual({ top: 0, bottom: 1 })

  // Full strength within the first few pixels scrolled away from the start.
  scrollContentTo(20)

  await expect.poll(fadeOpacities).toEqual({ top: 1, bottom: 1 })

  scrollContentTo(1500)

  await expect.poll(fadeOpacities).toEqual({ top: 1, bottom: 1 })

  scrollContentTo('end')

  await expect.poll(fadeOpacities).toEqual({ top: 1, bottom: 0 })
})

// @requirement PRODUCT.md §20.6
it('shows no fade when the content fits the window', async () => {
  const { container } = await renderRoots(3)

  expect(container.querySelectorAll('.node-row')).toHaveLength(3)
  expect(viewport().scrollHeight).toBe(viewport().clientHeight)
  await expect.poll(fadeOpacities).toEqual({ top: 0, bottom: 0 })
})

// Rows of the smallest text sizes are no taller than the ordinary fade.
// @requirement PRODUCT.md §20.6
it.each([10, 11, 12, 13, 15, 24])('keeps both fades shorter than one row at text size %i', async (size) => {
  applyNoteSize(size)
  const { container } = await renderRoots(200)
  const app = document.querySelector('.tree-app')!
  const rowHeight = container.querySelector('.node-row')!.getBoundingClientRect().height

  for (const pseudo of ['::before', '::after']) {
    const height = parseFloat(getComputedStyle(app, pseudo).height)

    expect(height).toBeGreaterThan(0)
    expect(height).toBeLessThan(rowHeight)
  }
})

// @requirement PRODUCT.md §20.6
it('places shorter-than-row fades at the bar edges, clear of the scrollbar and the pointer', async () => {
  const { container } = await renderRoots(200)

  // Cut the text of a mounted row, independent of the space above the list.
  const input = container.querySelectorAll<HTMLElement>('.node-input')[5]!
  scrollContentTo(input.getBoundingClientRect().top - viewport().getBoundingClientRect().top + 6)

  await expect.poll(fadeOpacities).toEqual({ top: 1, bottom: 1 })

  const app = document.querySelector('.tree-app')!
  const appBox = app.getBoundingClientRect()
  const viewportBox = viewport().getBoundingClientRect()
  const box = (pseudo: '::before' | '::after') => {
    const style = getComputedStyle(app, pseudo)
    const height = parseFloat(style.height)
    const top = style.top === 'auto' ? appBox.height - parseFloat(style.bottom) - height : parseFloat(style.top)
    return { top, bottom: top + height, height, right: appBox.width - parseFloat(style.right) }
  }
  const top = box('::before')
  const bottom = box('::after')
  const rowHeight = container.querySelector('.node-row')!.getBoundingClientRect().height
  // A classic scrollbar reserves its width; an overlay scrollbar reserves none and is narrower.
  const scrollbarLeft = Math.min(viewport().clientWidth, viewportBox.width - 15)

  expect(top.top).toBe(viewportBox.top - appBox.top)
  expect(bottom.bottom).toBe(viewportBox.bottom - appBox.top)
  expect(top.height).toBeLessThan(rowHeight)
  expect(bottom.height).toBeLessThan(rowHeight)
  expect(top.right).toBeLessThanOrEqual(scrollbarLeft)
  expect(bottom.right).toBeLessThanOrEqual(scrollbarLeft)
  expect([getComputedStyle(app, '::before').pointerEvents, getComputedStyle(app, '::after').pointerEvents]).toEqual([
    'none',
    'none',
  ])

  // A trusted click inside the top fade reaches the row cut by the toolbar.
  const y = viewportBox.top + 4
  const target = [...container.querySelectorAll<HTMLElement>('.node-input')].find((element) => {
    const bounds = element.getBoundingClientRect()
    return bounds.top < y && bounds.bottom > y
  })!

  expect(target.getAttribute('aria-label')).not.toBe('Node 1')
  expect(document.elementFromPoint(target.getBoundingClientRect().left + 4, y)).toBe(target)

  await userEvent.click(target, { position: { x: 4, y: y - target.getBoundingClientRect().top } })

  await expect.poll(() => document.activeElement).toBe(target)
})
