import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { getSelectionRange, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

// The title strip, location toolbar and status bar stay in place while only the content between them scrolls. These
// cases moved from the Electron E2E suite: the bars are laid out by the production stylesheet in a page of the window
// height, which needs no Electron window.
const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function button(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`button[aria-label="${label}"]`)
  if (element === null) throw new Error(`The ${label} button is not rendered`)
  return element
}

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

  // The pin's layout and its focus behavior moved from e2e/electron/always-on-top.spec.ts, which keeps the native
  // window flag, the Window menu item and their restoration after a restart.
  // @requirement PRODUCT.md §2.2
  it('ends with the pin, whose tooltip opens above it inside the window while the pointer is over it', async () => {
    const { container } = await renderApp({
      vimEnabled: mode === 'vim',
      document: { roots: [{ id: 'root', text: 'abc', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const toggle = await vi.waitFor(() => button(container, 'Pin window on top'))
    const tooltip = toggle.parentElement!.querySelector<HTMLElement>('.status-tooltip')!
    // An earlier case may have left the real pointer over the pin.
    await userEvent.unhover(toggle)

    await expect.poll(() => getComputedStyle(tooltip).visibility).toBe('hidden')

    await userEvent.hover(toggle)

    await expect.poll(() => getComputedStyle(tooltip).visibility).toBe('visible')
    expect(tooltip.textContent).toBe('Pin window on top')
    const tip = tooltip.getBoundingClientRect()
    const pin = toggle.getBoundingClientRect()
    const status = container.querySelector('.status-bar')!.getBoundingClientRect()

    expect(tip.left).toBeGreaterThanOrEqual(0)
    expect(tip.right).toBeLessThanOrEqual(innerWidth)
    expect(tip.bottom).toBeLessThanOrEqual(pin.top)
    expect(pin.top).toBeGreaterThanOrEqual(status.top)
    expect(pin.bottom).toBeLessThanOrEqual(status.bottom)
    expect(status.right - pin.right).toBeLessThanOrEqual(13)
    const indicator = container.querySelector<HTMLElement>('[aria-label="Vim mode"]')
    // The mode indicator sits immediately before the pin; standard editing shows none.
    if (mode === 'vim') expect(indicator!.getBoundingClientRect().right + 12).toBe(pin.left)
    else expect(indicator).toBeNull()

    await userEvent.unhover(toggle)

    await expect.poll(() => getComputedStyle(tooltip).visibility).toBe('hidden')
  })

  // @requirement PRODUCT.md §2.2
  it('keeps the editor focused, with its caret and mode, when the pin is clicked', async () => {
    const { container } = await renderApp({
      vimEnabled: mode === 'vim',
      document: { roots: [{ id: 'root', text: 'abc', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const editor = await editorAt(container, 1)
    editor.focus()
    // Vim Normal draws its caret as a one-character selection.
    const caret = mode === 'vim' ? { start: 1, end: 2 } : { start: 1, end: 1 }
    if (mode === 'vim') {
      await expect.poll(vimMode).toBe('NORMAL')
      await userEvent.keyboard('0l')
    } else setCaret(editor, 1)
    await expect.poll(() => getSelectionRange(editor)).toEqual(caret)

    await userEvent.click(button(container, 'Pin window on top'))

    await vi.waitFor(() => button(container, 'Unpin window from top'))
    expect(document.activeElement).toBe(editor)
    expect(getSelectionRange(editor)).toEqual(caret)
    if (mode === 'vim') expect(vimMode()).toBe('NORMAL')

    await userEvent.click(button(container, 'Unpin window from top'))

    await vi.waitFor(() => button(container, 'Pin window on top'))
    expect(document.activeElement).toBe(editor)
    expect(getSelectionRange(editor)).toEqual(caret)
    if (mode === 'vim') expect(vimMode()).toBe('NORMAL')
  })
})
