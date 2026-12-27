import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { getSelectionRange, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
// The desktop stylesheet lays out the bars as the app draws them.
import './test/desktop-layout'

// The location toolbar and status bar stay in place while only the content between them scrolls. These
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

  // The toolbar sits at the top of the window (§20.5), and the content area directly below it.
  const box = bar.getBoundingClientRect()

  expect(box.top).toBe(0)
  expect(viewport.getBoundingClientRect().top).toBe(box.top + box.height)
  // The scrollbar occupies the right edge of the content area only, never the toolbar row.
  expect(bar.clientWidth).toBe(document.documentElement.clientWidth)
})

// @requirement PRODUCT.md §20.2.7
it('overlays a wrapped error without moving scrolled notes in a small standard window', async () => {
  await page.viewport(480, 320)
  const { container, store } = await renderApp({
    vimEnabled: false,
    document: {
      roots: Array.from({ length: 90 }, (_, index) => ({ id: `r${index}`, text: `Root ${index}`, children: [] })),
    },
    location: { currentParentId: null, selectedNodeId: 'r0' },
  })
  await editorAt(container, 1)
  const viewport = scrollContent(container)
  await expect.poll(() => viewport.scrollTop).toBe(1500)
  const bar = container.querySelector('.status-bar')!
  expect(bar.getBoundingClientRect().height).toBe(0)
  const before = viewport.getBoundingClientRect()

  store.reportError(new Error('Could not finish the operation. '.repeat(4)))

  await expect.poll(() => bar.getBoundingClientRect().height).toBeGreaterThan(27)
  expect(bar.getBoundingClientRect().bottom).toBe(innerHeight)
  expect(viewport.getBoundingClientRect()).toEqual(before)
  expect(viewport.scrollTop).toBe(1500)

  await userEvent.click(button(container, 'Tree shortcuts'))
  const help = page.getByRole('dialog', { name: 'Tree shortcuts' })
  await expect.element(help).toBeVisible()
  expect(help.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top)
})

// @requirement PRODUCT.md §20.2.7
it('keeps the branch menu above a message that wraps while the menu is open', async () => {
  await page.viewport(480, 320)
  const { container, store } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'n', text: 'Work', children: [] }] },
  })
  const editor = await editorAt(container, 1)
  const bar = container.querySelector('.status-bar')!
  await page.getByRole('button', { name: 'Actions for Work' }).click()
  const menu = page.getByRole('menu', { name: 'Branch actions' })
  await expect.element(menu).toBeVisible()

  store.reportError(new Error('Could not finish the operation. '.repeat(4)))

  await expect.poll(() => bar.getBoundingClientRect().height).toBeGreaterThan(27)
  await expect
    .poll(() => menu.element().getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(bar.getBoundingClientRect().top)
  await userEvent.keyboard('{Escape}')
  expect(document.activeElement).toBe(editor)
})

// @requirement PRODUCT.md §2.1
it('shows one branch action when alternating the pointer and the keyboard', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'work', text: 'Work', children: [] }] },
  })
  const editor = await editorAt(container, 1)
  const open = page.getByRole('button', { name: 'Actions for Work' })
  await open.click()
  const menu = page.getByRole('menu').element()
  const highlighted = () =>
    [...menu.querySelectorAll('button')]
      .filter((item) => getComputedStyle(item).backgroundColor !== 'rgba(0, 0, 0, 0)')
      .map((item) => item.textContent)

  await userEvent.hover(page.getByRole('menuitem', { name: 'Copy branch' }))
  expect(highlighted()).toEqual(['Copy branch'])
  await userEvent.keyboard('{ArrowUp}')

  expect(highlighted()).toEqual(['Delete branch'])
  await userEvent.hover(page.getByRole('menuitem', { name: 'Star' }))
  expect(highlighted()).toEqual(['Star'])
  await userEvent.keyboard('{Enter}')

  expect(document.activeElement).toBe(editor)
  await open.click()
  await expect.element(page.getByRole('menuitem', { name: 'Remove star' })).toBeVisible()
  await userEvent.hover(page.getByRole('menuitem', { name: 'Remove star' }))
  await userEvent.keyboard('{Enter}')
  await expect.element(page.getByRole('menu')).not.toBeInTheDocument()
  expect(document.activeElement).toBe(editor)

  await open.click()
  await expect.element(page.getByRole('menuitem', { name: 'Star', exact: true })).toBeVisible()
  await userEvent.keyboard('{Escape}')
})

// @requirement PRODUCT.md §2.2
it('scrolls Tree shortcuts by keyboard and returns to the selected text', async () => {
  await page.viewport(320, 320)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'work', text: 'Work', children: [] }] },
  })
  const editor = await editorAt(container, 1)
  await userEvent.keyboard('{Meta>}a{/Meta}')
  const before = getSelectionRange(editor)
  expect(before).toEqual({ start: 0, end: 4 })

  await userEvent.click(button(container, 'Tree shortcuts'))
  const help = page.getByRole('dialog', { name: 'Tree shortcuts' }).element()
  const done = page.getByRole('button', { name: /Done/ })
  expect(help.scrollHeight).toBeGreaterThan(help.clientHeight)
  await userEvent.keyboard('{ArrowDown}')

  await expect.poll(() => help.scrollTop).toBeGreaterThan(0)
  await userEvent.keyboard('{End}')
  expect(help.scrollTop).toBe(help.scrollHeight - help.clientHeight)
  await userEvent.keyboard('{Home}')
  expect(help.scrollTop).toBe(0)
  // A pending native arrow scroll can move the list again after Home.
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  expect(help.scrollTop).toBe(0)
  await userEvent.keyboard('{PageDown}')
  expect(help.scrollTop).toBe(help.scrollHeight - help.clientHeight)
  await userEvent.keyboard('{PageUp}')
  expect(help.scrollTop).toBe(0)
  await userEvent.keyboard('{ArrowDown}{ArrowUp}')
  expect(help.scrollTop).toBe(0)
  await userEvent.keyboard(' ')
  expect(help.scrollTop).toBe(help.scrollHeight - help.clientHeight)
  await userEvent.keyboard('{Shift>} {/Shift}')
  expect(help.scrollTop).toBe(0)
  await userEvent.keyboard('{Tab}')
  await expect.element(done).toHaveFocus()
  await userEvent.keyboard('{Enter}')

  expect(help.isConnected).toBe(false)
  expect(document.activeElement).toBe(editor)
  expect(getSelectionRange(editor)).toEqual(before)

  await userEvent.click(button(container, 'Tree shortcuts'))
  await userEvent.keyboard('{Tab}')
  await expect.element(done).toHaveFocus()
  await userEvent.keyboard(' ')

  await expect.element(done).not.toBeInTheDocument()
  expect(document.activeElement).toBe(editor)
})

// @requirement PRODUCT.md §2.1
// The label appears after a delay, so it must not arrive over a panel that its button has opened since.
it.each([
  ['Command panel (⇧⌘P)', '.action-palette'],
  ['Tree shortcuts', '.outline-help'],
])('shows no late label for %s over the panel it opened', async (name, panel) => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'note', text: 'A note', children: [] }] },
  })
  const tool = await vi.waitFor(() => button(container, name))
  const label = tool.querySelector('.status-tooltip')!

  await userEvent.hover(tool)

  await expect.poll(() => getComputedStyle(label).visibility).toBe('visible')

  await userEvent.click(tool)
  await expect.poll(() => document.querySelector(panel)).not.toBeNull()

  // A label on its way is a running transition.
  expect(tool.matches(':hover')).toBe(true)
  expect(label.getAnimations()).toHaveLength(0)
  expect(getComputedStyle(label).visibility).toBe('hidden')
})

it('centers Move to independently of the row menu and scrolls only its destinations', async () => {
  await page.viewport(320, 320)
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: Array.from({ length: 20 }, (_, i) => ({ id: String(i), text: 'Item ' + i, children: [] })),
    },
  })
  const editor = await editorAt(container, 1)

  await page.getByRole('button', { name: 'Actions for Item 0' }).click()
  await page.getByRole('menuitem', { name: 'Move to…' }).click()

  const dialog = page.getByRole('dialog', { name: 'Move to' }).element()
  const box = dialog.getBoundingClientRect()
  expect(box.left + box.width / 2).toBeCloseTo(innerWidth / 2, 0)
  expect(box.top + box.height / 2).toBeCloseTo(innerHeight / 2, 0)
  const input = page.getByPlaceholder('Find a destination').element()
  const cancel = page.getByRole('button', { name: /Cancel/ }).element()
  const last = page.getByRole('button', { name: 'Item 19', exact: true }).element()
  last.scrollIntoView({ block: 'nearest' })

  expect(input.getBoundingClientRect().top).toBeGreaterThan(box.top)
  expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(cancel.getBoundingClientRect().top)
  expect(cancel.getBoundingClientRect().bottom).toBeLessThan(box.bottom)
  await userEvent.click(cancel)
  expect(document.activeElement).toBe(editor)
})

// @requirement PRODUCT.md §20.2.7
// @requirement PRODUCT.md §20.12
it('keeps the selected emoji visible when a message shortens the popup', async () => {
  await page.viewport(480, 320)
  const { container, store } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'a', text: 'Title', children: [] },
        { id: 'b', text: '', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'b' },
  })
  await editorAt(container, 2)
  await userEvent.keyboard(
    ':{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}',
  )
  const popup = container.querySelector<HTMLElement>('.emoji-popup')!
  const selected = () => popup.querySelector('[aria-selected="true"]')!
  await expect.poll(() => popup.scrollTop).toBeGreaterThan(0)
  const option = selected().textContent
  const height = popup.clientHeight

  store.reportError(new Error('Could not finish the operation. '.repeat(4)))

  await expect.poll(() => popup.clientHeight).toBeLessThan(height)
  await expect
    .poll(() => selected().getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(popup.getBoundingClientRect().bottom)
  expect(selected().textContent).toBe(option)
})

describe.each(['vim', 'standard'] as const)('the status bar in %s editing', (mode) => {
  // @requirement PRODUCT.md §20.2.7
  it('reserves space below the scrolling content only for Vim', async () => {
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

    expect(viewport.getBoundingClientRect().bottom).toBe(innerHeight - status.height)

    const indicator = container.querySelector<HTMLElement>('[aria-label="Vim mode"]')
    if (mode === 'vim') {
      expect(status.bottom).toBe(innerHeight)
      expect(status.height).toBe(27)
      const bounds = indicator!.getBoundingClientRect()

      expect(bounds.top).toBeGreaterThanOrEqual(status.top)
      expect(bounds.bottom).toBeLessThanOrEqual(status.bottom)
      // The indicator is not editable text, so the pointer over it must not become the text-editing I-beam.
      expect(getComputedStyle(indicator!).cursor).toBe('default')
    } else {
      expect(status.height).toBe(0)
      expect(indicator).toBeNull()
    }
  })

  // The pin's layout and its focus behavior moved from e2e/electron/always-on-top.spec.ts, which keeps the native
  // window flag, the Window menu item and their restoration after a restart.
  // @requirement PRODUCT.md §2.2
  it('keeps the pin in the toolbar with its tooltip below it', async () => {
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
    const toolbar = container.querySelector('.location-bar')!.getBoundingClientRect()

    expect(tip.left).toBeGreaterThanOrEqual(0)
    expect(tip.right).toBeLessThanOrEqual(innerWidth)
    expect(tip.top).toBeGreaterThanOrEqual(pin.bottom)
    expect(pin.top + pin.height / 2).toBe(toolbar.top + toolbar.height / 2)
    expect(toolbar.right - pin.right).toBe(12)
    expect(getComputedStyle(toggle.closest('.window-pin')!, '::before').height).toBe('15px')
    if (mode === 'vim') {
      const indicator = container.querySelector<HTMLElement>('[aria-label="Vim mode"]')!
      expect(innerWidth - indicator.getBoundingClientRect().right).toBe(16)
    }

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
