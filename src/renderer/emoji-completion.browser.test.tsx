import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import catalog from '../domain/emoji-catalog.json'
import { nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'
import './test/block-native-history'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 8, 12))
  return () => {
    vi.useRealTimers()
  }
})

const base = '2026-10-08 Plan '
const undo = '{Meta>}z{/Meta}'
const redo = '{Meta>}{Shift>}z{/Shift}{/Meta}'
const selectAll = '{Meta>}a{/Meta}'
const popup = () => page.getByRole('listbox', { name: 'Emoji suggestions' })
const options = () => popup().getByRole('option').elements()
const selected = () => popup().element().querySelector('[aria-selected="true"]')
const option = (code: string) => popup().getByText(`:${code}:`, { exact: true })
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function matches(query: string) {
  const pattern = new RegExp([...query].join('.*'))
  return Object.keys(catalog).filter((code) => pattern.test(code))
}

function expectCatalogSize(size: number) {
  const rows = options()
  const count = rows[0]!.getAttribute('aria-setsize')
  if (count === null) expect(rows).toHaveLength(size)
  else {
    expect(count).toBe(String(size))
    expect(rows.length).toBeLessThanOrEqual(13)
  }
}

async function mount(vimEnabled: boolean, text: string, offset: number, sibling = false) {
  const roots = [{ id: 'n', text, children: [] }]
  if (sibling) roots.unshift({ id: 'parent', text: '2026-10-08 Parent', children: [] })
  const { container } = await renderApp({
    vimEnabled,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: 'n' },
  })
  const input = await editorAt(container, roots.length)
  await expect.element(input).toHaveFocus()
  if (vimEnabled) await userEvent.keyboard('{Escape}i')
  setCaret(input, offset)
  return input
}

// @requirement PRODUCT.md §20.2.7
it.each([false, true])('keeps suggestions above the status bar (Vim %s)', async (vimEnabled) => {
  await page.viewport(480, 320)
  await mount(vimEnabled, 'Plan ', 5, true)
  if (!vimEnabled) await userEvent.keyboard('{Meta>}={/Meta}')
  const bar = document.querySelector('.status-bar')!
  await expect.poll(() => bar.getBoundingClientRect().height).toBe(27)

  await userEvent.keyboard(':ma')

  await expect.element(popup()).toBeVisible()
  const box = popup().element().closest('.date-popup')!.getBoundingClientRect()
  expect(box.bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top)
})

describe.each([false, true])('Emoji completion (Vim %s)', (vimEnabled) => {
  // @requirement PRODUCT.md §20.12
  it('replaces a shortcode inside plain text, preserves the suffix and restores literal text on undo', async () => {
    const input = await mount(vimEnabled, 'Plan :rkt suffix', 9)
    expect(popup().query()).toBeNull()

    await userEvent.keyboard('{Backspace}t')

    await expect.element(popup()).toBeVisible()
    await expect.element(option('rocket')).toBeVisible()

    await option('rocket').click()

    expect(input).toHaveValue('Plan 🚀 suffix')

    await userEvent.keyboard('!')

    expect(input).toHaveValue('Plan 🚀! suffix')
    expect(input).toHaveFocus()

    await userEvent.keyboard(undo + undo)

    expect(input).toHaveValue('Plan :rkt suffix')
    expect(popup().query()).toBeNull()

    await userEvent.keyboard(selectAll + ':1')

    expect(options()[0]).toHaveTextContent(':100:')

    await userEvent.keyboard('00')

    expect(options()).toHaveLength(2)
    expect(option('clock1030').element()).toBeVisible()
    expect(selected()).toHaveTextContent(':100:')

    await userEvent.keyboard('{Enter}')

    expect(input).toHaveValue('💯')
    expect(input).toHaveFocus()

    await userEvent.keyboard(undo)

    expect(input).toHaveValue(':100')
    expect(popup().query()).toBeNull()

    for (const [code, emoji] of [
      ['+1', '👍'],
      ['-1', '👎'],
    ] as const) {
      await userEvent.keyboard(selectAll + ':' + code)

      expect(options()).toHaveLength(1)

      await userEvent.keyboard('{Enter}')

      expect(input).toHaveValue(emoji)
    }
  })

  // @requirement PRODUCT.md §20.12
  // @requirement PRODUCT.md §20.2.24
  it('accepts with Tab, then indents and outdents after dismissal', async () => {
    const input = await mount(vimEnabled, base, base.length, true)
    const row = input.closest('.node-row')!
    expect(input.isContentEditable).toBe(true)

    await userEvent.keyboard(':roc')

    expect(popup().element()).toBeVisible()

    await userEvent.keyboard('{ArrowDown}')

    expect(selected()).toHaveTextContent(':rocket:')

    await userEvent.keyboard('{Tab}')

    expect(popup().query()).toBeNull()
    expect(nodeText(input)).toBe(base + '🚀')
    expect(row).toHaveAttribute('data-depth', '0')
    expect(input).toHaveFocus()

    await userEvent.keyboard(undo)

    expect(nodeText(input)).toBe(base + ':roc')
    expect(popup().query()).toBeNull()

    setCaret(input, base.length + 4)
    await userEvent.keyboard('{Backspace}c')

    expect(popup().element()).toBeVisible()

    await userEvent.keyboard('{Escape}{Tab}')

    expect(row).toHaveAttribute('data-depth', '1')
    expect(input).toHaveFocus()

    await userEvent.keyboard('{Backspace}c')

    expect(popup().element()).toBeVisible()

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

    expect(popup().query()).toBeNull()
    expect(row).toHaveAttribute('data-depth', '0')
    expect(input).toHaveFocus()
    expect(nodeText(input)).toBe(base + ':roc')
    if (vimEnabled) expect(mode()).toBe('INSERT')
  })

  // @requirement PRODUCT.md §20.12
  it('wraps across the catalog and preserves rich text, undo and focus after choosing an emoji', async () => {
    const input = await mount(vimEnabled, base, base.length)
    expect(input.isContentEditable).toBe(true)
    const text = () => nodeText(input)

    await userEvent.keyboard(':')

    expectCatalogSize(Object.keys(catalog).length)

    await userEvent.keyboard('{ArrowUp}')

    expect(options().at(-1)).toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('{ArrowDown}')

    expect(options()[0]).toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('r')

    expectCatalogSize(matches('r').length)

    await userEvent.keyboard('oc')

    expectCatalogSize(matches('roc').length)
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')
    expect(options()[1]).toHaveTextContent('🚀')

    await userEvent.keyboard('{ArrowDown}')

    expect(options()[1]).toHaveAttribute('aria-selected', 'true')
    expect(input).toHaveFocus()

    await userEvent.keyboard('{Enter}')

    expect(text()).toBe(base + '🚀')
    expect(input).toHaveFocus()
    expect(popup().query()).toBeNull()

    await userEvent.keyboard('!')

    expect(text()).toBe(base + '🚀!')

    await userEvent.keyboard(undo)

    expect(text()).toBe(base + '🚀')

    await userEvent.keyboard(undo)

    expect(text()).toBe(base + ':roc')
    expect(popup().query()).toBeNull()

    await userEvent.keyboard(redo)

    expect(text()).toBe(base + '🚀')
    expect(popup().query()).toBeNull()

    await userEvent.keyboard(selectAll + base + ':wtech')
    await option('woman_technologist').click()

    expect(text()).toBe(base + '👩‍💻')
    expect(input).toHaveFocus()

    await userEvent.keyboard('!')

    expect(text()).toBe(base + '👩‍💻!')

    await userEvent.keyboard('{Backspace}{Backspace}')

    expect(text()).toBe(base)

    await userEvent.keyboard(':roc ')

    expect(text()).toBe(base + ':roc ')
    expect(popup().query()).toBeNull()

    await userEvent.keyboard(':rocke')

    expect(popup().element()).toBeVisible()

    await userEvent.keyboard('{Escape}')

    expect(popup().query()).toBeNull()
    expect(text()).toBe(base + ':roc :rocke')
    if (vimEnabled) {
      expect(mode()).toBe('INSERT')
      expect(input).toHaveFocus()

      await userEvent.keyboard('{Escape}')

      expect(mode()).toBe('NORMAL')

      await userEvent.keyboard('i')
    }

    await userEvent.keyboard(selectAll + base + ':rocke')

    expect(popup().element()).toBeVisible()

    setCaret(input, 0)

    await expect.poll(() => popup().query()).toBeNull()

    await userEvent.keyboard(selectAll + base + ':rocke')

    expect(popup().element()).toBeVisible()

    await userEvent.keyboard('{Enter}')

    expect(text()).toBe(base + '🚀')
    expect(popup().query()).toBeNull()
    expect(page.getByRole('listbox', { name: 'Date suggestions' }).query()).toBeNull()

    await userEvent.keyboard(selectAll + base + ':cat')

    expect(selected()).toHaveTextContent(':cat:')
    expect(options()[1]).toHaveTextContent(':cat2:')

    await userEvent.keyboard('{Enter}')

    expect(text()).toBe(base + '🐱')
  })
})

// @requirement PRODUCT.md §20.12
it('keeps every keyboard selection visible and accepts the last virtualized options', async ({
  signal,
  onTestFinished,
}) => {
  // The Electron test used a 240px content area and the 38px desktop strip.
  await page.viewport(360, 278)
  const input = await mount(false, 'Plan ', 5)
  const matching = matches('ma')

  await userEvent.keyboard(':ma')

  expectCatalogSize(matching.length)
  const list = popup().element()
  const samples: { position: string | null; code: string; top: number; bottom: number; spaceBelow: number }[] = []
  // Each trusted keyup follows its own keydown and DOM commit, even in a batched driver call.
  function sample(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' || !event.isTrusted) return
    const current = list.querySelector('[aria-selected="true"]')!
    const row = current.getBoundingClientRect()
    const box = current.closest('.date-popup')!.getBoundingClientRect()
    samples.push({
      position: current.getAttribute('aria-posinset'),
      code: current.querySelector('.date-popup-description')!.textContent!,
      top: row.top - box.top,
      bottom: box.bottom - row.bottom,
      spaceBelow: innerHeight - box.bottom,
    })
  }
  input.addEventListener('keyup', sample)
  let pending: Promise<void> | undefined
  onTestFinished(() => pending)

  const batchSize = 20
  try {
    for (let remaining = matching.length; remaining > 0; remaining -= batchSize) {
      signal.throwIfAborted()
      pending = userEvent.keyboard('{ArrowDown}'.repeat(Math.min(remaining, batchSize)))
      await pending
    }
  } finally {
    input.removeEventListener('keyup', sample)
  }
  signal.throwIfAborted()

  expect(samples).toHaveLength(matching.length)
  for (const [index, row] of samples.entries()) {
    expect(row.position, row.code).toBe(String(((index + 1) % matching.length) + 1))
    expect(Math.min(row.top, row.bottom, row.spaceBelow), row.code).toBeGreaterThanOrEqual(0)
  }
  expect(new Set(samples.map((row) => row.code))).toEqual(new Set(matching.map((code) => `:${code}:`)))

  await userEvent.keyboard('{Control>}p{/Control}{Enter}')

  expect(input).toHaveFocus()
  expect(input).not.toHaveValue('Plan :ma')

  await userEvent.keyboard(selectAll + ':')

  expectCatalogSize(Object.keys(catalog).length)

  await userEvent.keyboard('{ArrowUp}')

  expect(options().at(-1)).toHaveAttribute('aria-selected', 'true')

  await userEvent.keyboard('{Enter}')

  expect(input).toHaveValue(catalog.zzz)

  await userEvent.keyboard(selectAll + ':')
  const shell = popup().element().parentElement!
  shell.scrollTop = shell.scrollHeight
  const last = Object.keys(catalog).at(-2)! as keyof typeof catalog
  await option(last).click()

  expect(input).toHaveValue(catalog[last])
  expect(input).toHaveFocus()
})
