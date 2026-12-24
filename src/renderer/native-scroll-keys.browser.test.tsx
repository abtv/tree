import { expect, it } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'

// Chromium on macOS answers these keys with an animated scroll that leaves the caret where it is. Each
// key carries the command macOS binds to it, so the cases mean the same on every platform.
const SCROLL_COMMANDS = {
  Home: { keyCode: 36, command: 'scrollToBeginningOfDocument' },
  End: { keyCode: 35, command: 'scrollToEndOfDocument' },
  PageUp: { keyCode: 33, command: 'scrollPageUp' },
  PageDown: { keyCode: 34, command: 'scrollPageDown' },
} as const
type ScrollKey = keyof typeof SCROLL_COMMANDS
const KEYS = Object.keys(SCROLL_COMMANDS) as ScrollKey[]

// Chromium animates the scroll for about 150 ms, so the arrow comes near its start, middle and end.
const CASES = KEYS.flatMap((key) => [
  { key, arrow: 'ArrowDown', delay: 0, vimEnabled: false },
  { key, arrow: 'ArrowUp', delay: 0, vimEnabled: true },
  { key, arrow: 'ArrowUp', delay: 60, vimEnabled: false },
  { key, arrow: 'ArrowDown', delay: 60, vimEnabled: true },
  { key, arrow: 'ArrowDown', delay: 120, vimEnabled: false },
])

/** Longer than the rest of the animation, which used to carry the node away. */
const SETTLED = 400

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

async function press(key: ScrollKey) {
  const { keyCode, command } = SCROLL_COMMANDS[key]
  const event = { key, code: key, windowsVirtualKeyCode: keyCode }
  await cdp().send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event, commands: [command] })
  await cdp().send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
}

async function mount(vimEnabled: boolean) {
  await page.viewport(900, 600)
  const roots = Array.from({ length: 200 }, (_, index) => ({ id: `n${index}`, text: `Row ${index}`, children: [] }))
  const { container } = await renderApp({
    vimEnabled,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: 'n100' },
  })
  await editorAt(container, 1)
  await expect.poll(focusedId).toBe('n100')
  if (vimEnabled) await userEvent.keyboard('i')
  return container.querySelector<HTMLElement>('.scroll-viewport')!
}

function focusedId() {
  return document.activeElement?.closest<HTMLElement>('.node-row')?.dataset['nodeId']
}

function expectFocusShown(viewport: HTMLElement) {
  const row = document.activeElement!.getBoundingClientRect()
  const area = viewport.getBoundingClientRect()
  expect(row.top).toBeGreaterThanOrEqual(area.top)
  expect(row.bottom).toBeLessThanOrEqual(area.bottom)
}

// @requirement PRODUCT.md §20.8
it.each(CASES)(
  'shows the node that $arrow selects $delay ms into the native $key scroll (Vim $vimEnabled)',
  async ({ key, arrow, delay, vimEnabled }) => {
    const viewport = await mount(vimEnabled)

    await press(key)
    if (delay > 0) await wait(delay)
    await userEvent.keyboard(`{${arrow}}`)
    await wait(SETTLED)

    expect(focusedId()).toBe(arrow === 'ArrowDown' ? 'n101' : 'n99')
    expectFocusShown(viewport)
  },
)

// @requirement PRODUCT.md §20.8
it.each(KEYS)('shows the node that repeated arrows select during the native %s scroll', async (key) => {
  const viewport = await mount(false)

  await press(key)
  await wait(60)
  await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
  await wait(SETTLED)

  expect(focusedId()).toBe('n103')
  expectFocusShown(viewport)
})

// @requirement PRODUCT.md §20.8
it.each([
  { key: 'End', motion: 'H' },
  { key: 'End', motion: 'M' },
  { key: 'Home', motion: 'L' },
] as const)('keeps the node that $motion selects during the native $key scroll', async ({ key, motion }) => {
  const viewport = await mount(true)

  await press(key)
  await wait(30)
  await userEvent.keyboard(`{Escape}${motion}`)
  const selected = focusedId()
  await wait(SETTLED)

  expect(selected).not.toBe('n100')
  expect(focusedId()).toBe(selected)
  expectFocusShown(viewport)
})

// @requirement PRODUCT.md §20.8
it.each([
  { key: 'End', vimEnabled: false },
  { key: 'PageDown', vimEnabled: true },
  { key: 'Home', vimEnabled: true },
  { key: 'PageUp', vimEnabled: false },
] as const)(
  'keeps the selected node shown after a press on it during the native $key scroll (Vim $vimEnabled)',
  async ({ key, vimEnabled }) => {
    const viewport = await mount(vimEnabled)
    const input = document.activeElement as HTMLElement

    await press(key)
    // The reveal listens only to pointer events, and the mouse handlers bring no new focus to the focused node.
    for (const type of ['pointerdown', 'pointerup'])
      input.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', pointerId: 1, button: 0 }))
    await wait(SETTLED)

    expect(focusedId()).toBe('n100')
    expectFocusShown(viewport)
  },
)

// @requirement PRODUCT.md §20.8
it.each([false, true])('lets the native scroll of an uninterrupted End finish (Vim %s)', async (vimEnabled) => {
  const viewport = await mount(vimEnabled)

  await press('End')

  await expect.poll(() => viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeLessThanOrEqual(1)
  expect(focusedId()).toBe('n100')
})
