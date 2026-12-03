// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { dayNumberOf } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import { createAppHarness, settleApp } from './test/app-harness'

const day = dayNumberOf({ year: 2026, month: 10, day: 9 })
const later = dayNumberOf({ year: 2026, month: 10, day: 11 })
const childText = 'apple 2026-10-09 2026-10-11 https://example.com/apple'
const child = {
  id: 'child',
  text: childText,
  children: [],
  links: [{ start: 28, end: 53, url: 'https://example.com/apple' }],
}
const document = {
  roots: [{ id: 'tree-origin', text: 'Tree origin', children: [] }],
  agendaDays: [
    { id: agendaDayId(day), text: '2026-10-09', children: [{ id: 'parent', text: 'Project', children: [child] }] },
    {
      id: agendaDayId(later),
      text: '2026-10-11',
      children: [
        { ...child, id: 'later-child' },
        { id: 'other', text: 'apple 2026-10-11', children: [] },
      ],
    },
  ],
}

async function openSearchFixture(vimEnabled = true) {
  const f = await createAppHarness({ vimEnabled, document })
  Object.defineProperty(f.container.querySelector('.scroll-viewport'), 'scrollTo', { value: vi.fn() })
  act(() => f.store.openAgenda())
  await settleApp()
  const row = (id: string) => f.container.querySelector<HTMLElement>(`.node-row[data-node-id="${id}"]`)
  const heading = (id: number) => f.container.querySelector<HTMLElement>(`.agenda-notebook-heading[data-day="${id}"]`)
  const editor = (key: string) => row(key)?.querySelector<HTMLElement>('.node-input') ?? null
  const count = () => f.container.querySelector('.search-count')?.textContent
  const prompt = () => screen.getByRole('textbox', { name: 'Search' })
  return { ...f, row, heading, editor, count, prompt }
}

// @requirement PRODUCT.md §20.2.26
it('searches folded notes and moves the caret within and across days', async () => {
  const f = await openSearchFixture()
  const header = f.heading(day)!

  fireEvent.click(header)
  await settleApp()
  await f.press(header, 'e', { metaKey: true })
  await f.press(header, '/')
  fireEvent.change(f.prompt(), { target: { value: 'apple' } })
  await settleApp()

  expect(f.count()).toBe('5')
  expect(f.row('child')).toBeNull()

  await f.press(f.prompt(), 'Enter')

  const first = f.editor('child')!
  expect(first).toHaveFocus()
  expect(f.count()).toBe('1 / 5')

  await f.press(first, 'n')

  expect(f.count()).toBe('2 / 5')
  expect(first).toHaveFocus()
  expect(f.selection(first).start).toBe(childText.lastIndexOf('apple'))

  await f.press(first, '2')
  await f.press(first, 'n')

  expect(f.editor('later-child')).toHaveFocus()
  expect(f.count()).toBe('4 / 5')

  await f.press(f.editor('later-child')!, 'Escape')

  expect(f.row('child')).toBeNull()
  expect(f.snapshot().agendaNotebook?.collapsedDays.has(day)).toBe(true)

  await f.press(f.editor('later-child')!, 'p', { metaKey: true })

  expect(f.snapshot().agendaNotebook).toBeUndefined()
  expect(f.container.querySelector('[data-node-id="child"]')).toBeNull()
  expect(f.saves).toHaveLength(0)
})

// @requirement PRODUCT.md §20.2.26
it('searches from a day origin and keeps a newer day selection over a pending jump', async () => {
  const f = await openSearchFixture()
  const laterHeader = f.heading(later)!

  fireEvent.click(laterHeader)
  await settleApp()
  await f.press(laterHeader, '/')
  fireEvent.change(f.prompt(), { target: { value: 'apple' } })
  await settleApp()
  await f.press(f.prompt(), 'Enter')

  expect(f.count()).toBe('3 / 5')

  const laterChild = f.editor('later-child')!
  await f.press(laterChild, 'Escape')

  expect(laterChild).toHaveFocus()

  // The jump that `n` posts is still pending when the pointer selects another day.
  fireEvent.keyDown(laterChild, { key: 'n' })
  const header = f.heading(day)!
  fireEvent.click(header)
  await settleApp()

  expect(f.snapshot().agendaNotebook).toMatchObject({ day, headingSelected: true })
  expect(f.heading(day)).toHaveFocus()
})

// @requirement PRODUCT.md §20.2.26
it('repeats a confirmed Find count from a date heading', async () => {
  const f = await openSearchFixture()
  const header = f.heading(day)!
  await f.focus(header)
  await f.press(header, '/')
  fireEvent.change(f.prompt(), { target: { value: 'apple' } })
  await settleApp()
  await f.press(f.prompt(), 'Enter')

  await f.focus(header)
  await f.press(header, '2')
  await f.press(header, 'n')

  expect(f.count()).toBe('2 / 5')
  expect(f.editor('child')).toHaveFocus()
  expect(f.selection(f.editor('child')!).start).toBe(childText.lastIndexOf('apple'))
})

// @requirement PRODUCT.md §23.5
it('closes an unselected day opened by Find when changing weeks', async () => {
  const f = await openSearchFixture()
  const header = f.heading(day)!
  await f.focus(header)
  await f.press(header, 'e', { metaKey: true })
  await f.press(header, '/')
  fireEvent.change(f.prompt(), { target: { value: 'apple' } })
  await settleApp()
  await f.press(f.prompt(), 'Enter')
  await f.press(f.editor('child')!, '2')
  await f.press(f.editor('child')!, 'n')

  expect(f.editor('later-child')).toHaveFocus()
  expect(f.row('parent')).not.toBeNull()

  await f.press(f.editor('later-child')!, 'j')
  await f.press(f.editor('other')!, 'j')
  await f.press(f.heading(later + 1)!, 'k')

  expect(f.editor('other')).toHaveFocus()
  expect(f.row('parent')).toBeNull()
})

// @requirement PRODUCT.md §20.2.26
it('keeps standard Find on its prompt through Agenda repeats and discards a reopened draft on a day click', async () => {
  const f = await openSearchFixture(false)
  const panel = () => f.container.querySelector('.local-search-panel')
  const laterHeader = f.heading(later)!
  fireEvent.click(laterHeader)
  await settleApp()

  // Opened while a day header is selected, Find starts before that day's contents.
  await f.press(laterHeader, 'f', { metaKey: true })
  fireEvent.change(f.prompt(), { target: { value: 'apple' } })
  await settleApp()

  expect(f.prompt()).toHaveAttribute('placeholder', 'Find')
  expect(f.count()).toBe('5')

  await f.press(f.prompt(), 'Enter')

  expect(f.count()).toBe('3 / 5')
  expect(f.prompt()).toHaveFocus()

  await f.press(f.prompt(), 'g', { metaKey: true })

  expect(f.count()).toBe('4 / 5')
  expect(f.prompt()).toHaveFocus()

  await f.press(f.prompt(), 'g', { metaKey: true, shiftKey: true })

  expect(f.count()).toBe('3 / 5')
  expect(f.prompt()).toHaveFocus()

  const next = screen.getByRole('button', { name: 'Next match' })
  act(() => next.focus())
  await f.press(next, 'g', { metaKey: true })

  expect(f.count()).toBe('4 / 5')
  expect(f.snapshot().agendaNotebook).toBeDefined()

  // Escape hides Find; Cmd+F reopens it with the confirmed query, and a day click discards that draft.
  await f.press(next, 'Escape')

  expect(panel()).toBeNull()

  await f.press(globalThis.document.activeElement as HTMLElement, 'f', { metaKey: true })

  expect(f.prompt()).toHaveValue('apple')
  expect(f.container.querySelectorAll('.search-match')).not.toHaveLength(0)

  fireEvent.click(f.heading(day)!)
  await settleApp()

  expect(panel()).toBeNull()
  expect(f.container.querySelectorAll('.search-match')).toHaveLength(0)
  expect(f.snapshot().agendaNotebook).toMatchObject({ day, headingSelected: true })
})
