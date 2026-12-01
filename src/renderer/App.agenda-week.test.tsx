// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createAppHarness, settleApp } from './test/app-harness'

// @requirement PRODUCT.md §23.1
// @requirement PRODUCT.md §23.3
// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §20.2.26
it.each([false, true])(
  'switches weeks from headings and editors, limits search and reopens Today (Vim %s)',
  async (vimEnabled) => {
    const f = await createAppHarness({
      vimEnabled,
      document: {
        roots: [
          { id: 'current', text: '2026-10-08 needle current', children: [] },
          { id: 'next', text: '2026-10-15 needle next', children: [] },
        ],
      },
    })
    Object.defineProperty(f.container.querySelector('.scroll-viewport'), 'scrollTo', { value: vi.fn() })
    const tree = screen.getByRole('textbox', { name: 'Node 1' })
    await f.focus(tree, 0)
    const labels = () =>
      [...f.container.querySelectorAll('.agenda-row-day .agenda-label')].map((label) => label.textContent)
    const selected = () => f.container.querySelector<HTMLElement>('.agenda-row[aria-selected="true"]')!
    const today = () => f.container.querySelector<HTMLElement>('.agenda-today')
    const nodeRow = (id: string) => f.container.querySelector(`.agenda-row[data-node-id="${id}"]`)
    const nextWeek = { metaKey: true, shiftKey: true }

    await f.press(tree, 'p', { metaKey: true })

    expect(labels()).toEqual([
      'Mon Oct 5',
      'Tue Oct 6',
      'Wed Oct 7',
      'Thu Oct 8',
      'Fri Oct 9',
      'Sat Oct 10',
      'Sun Oct 11',
    ])
    expect(today()).toHaveFocus()
    expect(nodeRow('next')).toBeNull()

    await f.press(today()!, 'f', { metaKey: true })
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'needle' } })
    await settleApp()

    expect(f.container.querySelector('.search-count')).toHaveTextContent('1')

    await f.press(screen.getByRole('textbox', { name: 'Search' }), 'Escape')
    fireEvent.click(today()!)
    await settleApp()
    // A physical Shift+] reports `}`, as browser-style week shortcuts expect.
    await f.press(today()!, '}', nextWeek)

    expect(selected()).toHaveTextContent('Thu Oct 15')
    expect(selected()).toHaveFocus()
    expect(nodeRow('current')).toBeNull()

    await f.press(selected(), 'ArrowDown')
    const editor = screen.getByRole('textbox', { name: 'Agenda node next' })

    expect(editor).toHaveFocus()

    if (vimEnabled) await f.press(editor, 'A')
    await f.input(editor, '2026-10-15 needle next edited')
    await f.press(editor, '}', nextWeek)

    expect(selected()).toHaveTextContent('Thu Oct 22')
    expect(selected()).toHaveFocus()
    expect(f.container.querySelectorAll('.agenda-row-day')).toHaveLength(7)
    expect(f.container.querySelectorAll('.agenda-row[data-node-id]')).toHaveLength(0)

    await f.press(selected(), '{', nextWeek)

    expect(nodeRow('next')).toHaveTextContent('edited')
    expect(f.node('next').text).toBe('2026-10-15 needle next edited')

    await f.press(selected(), '[', { metaKey: true })

    expect(today()).toHaveFocus()

    await f.press(today()!, ']', { metaKey: true })
    await f.press(selected(), 'p', { metaKey: true })

    expect(f.snapshot().agenda).toBeUndefined()

    await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })

    expect(today()).toHaveFocus()
    expect(nodeRow('current')).not.toBeNull()

    await f.press(today()!, '.', { metaKey: true })

    expect(f.container.querySelectorAll('.agenda-focused-heading')).toHaveLength(1)

    await f.press(selected(), '}', nextWeek)

    expect(selected()).toHaveTextContent('Thu Oct 15')
    expect(f.container.querySelectorAll('.agenda-focused-heading')).toHaveLength(1)

    await f.press(selected(), ',', { metaKey: true })

    expect(f.container.querySelectorAll('.agenda-row-day')).toHaveLength(7)
    expect(today()).toHaveFocus()
  },
)
