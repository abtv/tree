// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { dayNumberOf } from '../domain/calendar-date'
import { createAppHarness, settleApp } from './test/app-harness'

const day = dayNumberOf({ year: 2026, month: 10, day: 9 })
const later = dayNumberOf({ year: 2026, month: 10, day: 11 })
const childText = 'apple 2026-10-09 2026-10-11 https://example.com/apple'
const document = {
  roots: [
    {
      id: 'parent',
      text: 'apple apple context',
      children: [
        {
          id: 'child',
          text: childText,
          children: [],
          links: [{ start: 28, end: 53, url: 'https://example.com/apple' }],
        },
      ],
    },
    { id: 'other', text: 'apple 2026-10-11', children: [] },
  ],
}

async function openSearchFixture() {
  const f = await createAppHarness({ vimEnabled: true, document })
  Object.defineProperty(f.container.querySelector('.scroll-viewport'), 'scrollTo', { value: vi.fn() })
  act(() => f.store.openAgenda())
  await settleApp()
  const row = (key: string) => f.container.querySelector<HTMLElement>(`[data-agenda-key="${key}"]`)
  const editor = (key: string) => row(key)?.querySelector<HTMLElement>('.node-input') ?? null
  const count = () => f.container.querySelector('.search-count')?.textContent
  const prompt = () => screen.getByRole('textbox', { name: 'Search' })
  return { ...f, row, editor, count, prompt }
}

// @requirement PRODUCT.md §20.2.26
it('searches folded direct matches, skips passive paths and moves the caret within and across days', async () => {
  const f = await openSearchFixture()
  const header = f.row(`day:${day}`)!

  fireEvent.click(header)
  await settleApp()
  await f.press(header, 'e', { metaKey: true })
  await f.press(header, '/')
  fireEvent.change(f.prompt(), { target: { value: 'apple' } })
  await settleApp()

  expect(f.count()).toBe('5')
  expect(f.row(`node:${day}:child`)).toBeNull()
  expect(f.container.querySelectorAll('.agenda-path')).not.toHaveLength(0)
  expect(f.container.querySelectorAll('.agenda-path .search-match')).toHaveLength(0)

  await f.press(f.prompt(), 'Enter')

  const first = f.editor(`node:${day}:child`)!
  expect(first).toHaveFocus()
  expect(f.count()).toBe('1 / 5')

  await f.press(first, 'n')

  expect(f.count()).toBe('2 / 5')
  expect(first).toHaveFocus()
  expect(f.selection(first).start).toBe(childText.lastIndexOf('apple'))

  await f.press(first, '2')
  await f.press(first, 'n')

  expect(f.editor(`node:${later}:child`)).toHaveFocus()
  expect(f.count()).toBe('4 / 5')

  await f.press(f.editor(`node:${later}:child`)!, 'Escape')

  expect(f.row(`node:${day}:child`)).toBeNull()
  expect(f.snapshot().agenda?.collapsed.has(`day:${day}`)).toBe(true)

  await f.press(f.editor(`node:${later}:child`)!, 'p', { metaKey: true })

  expect(f.snapshot().agenda).toBeUndefined()
  expect(f.container.querySelector('[data-node-id="child"]')).toBeNull()
  expect(f.saves).toHaveLength(0)
})

// @requirement PRODUCT.md §20.2.26
it('searches from a day origin and keeps a newer day selection over a pending jump', async () => {
  const f = await openSearchFixture()
  const laterHeader = f.row(`day:${later}`)!

  fireEvent.click(laterHeader)
  await settleApp()
  await f.press(laterHeader, '/')
  fireEvent.change(f.prompt(), { target: { value: 'apple' } })
  await settleApp()
  await f.press(f.prompt(), 'Enter')

  expect(f.count()).toBe('3 / 5')

  const laterChild = f.editor(`node:${later}:child`)!
  await f.press(laterChild, 'Escape')

  expect(laterChild).toHaveFocus()

  // The jump that `n` posts is still pending when the pointer selects another day.
  fireEvent.keyDown(laterChild, { key: 'n' })
  const header = f.row(`day:${day}`)!
  fireEvent.click(header)
  await settleApp()

  expect(f.snapshot().agenda?.selectedKey).toBe(`day:${day}`)
  expect(f.row(`day:${day}`)).toHaveFocus()
})
