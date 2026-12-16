// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MarksPane } from './MarksPane'

afterEach(cleanup)

const many = Array.from({ length: 500 }, (_, i) => ({ id: `n${i}`, title: `Marked node ${i}`, struck: i === 1 }))

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §22.1
it('draws only a window of a long list and keeps each item position for assistive technology', () => {
  render(<MarksPane items={many} currentId={undefined} onOpen={vi.fn()} onResize={vi.fn()} />)

  const options = screen.getAllByRole('option')

  expect(options.length).toBeLessThan(100)
  expect(options[0]).toHaveAttribute('aria-posinset', '1')
  expect(options[0]).toHaveAttribute('aria-setsize', '500')
  expect(options[0]).toHaveAttribute('title', 'Marked node 0')
})

// @requirement PRODUCT.md §27.4
it('opens an item on a primary click only and never takes focus on press', () => {
  const onOpen = vi.fn()
  render(<MarksPane items={many.slice(0, 2)} currentId="n1" onOpen={onOpen} onResize={vi.fn()} />)
  const second = screen.getByRole('option', { name: 'Marked node 1' })

  const pressed = fireEvent.mouseDown(second)
  // A middle press keeps its native behavior, such as autoscroll.
  const middle = fireEvent.mouseDown(second, { button: 1 })
  fireEvent.click(second, { button: 1 })
  fireEvent.click(second)

  expect(pressed).toBe(false)
  expect(middle).toBe(true)
  expect(onOpen).toHaveBeenCalledExactlyOnceWith('n1')
  expect(second).toHaveAttribute('aria-selected', 'true')
  // A struck-through node is drawn as in Search (§2.5).
  expect(second.querySelector('.marks-pane-title')).toHaveClass('node-text-struck')
  expect(screen.getByRole('option', { name: 'Marked node 0' }).querySelector('.node-text-struck')).toBeNull()
})
