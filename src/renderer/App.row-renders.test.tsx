// @vitest-environment jsdom

import { screen } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { createAppHarness } from './test/app-harness'

const renderedRows = vi.hoisted(() => ({ ids: [] as string[] }))

// The real editor stays in place. The wrapper records which rows React renders again: a row renders its
// editor on every render of its own, and never otherwise.
vi.mock('./NodeInput', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./NodeInput')>()
  return {
    ...actual,
    NodeInput: (props: Parameters<typeof actual.NodeInput>[0]) => {
      renderedRows.ids.push(props.node.id)
      return createElement(actual.NodeInput, props)
    },
  }
})

beforeEach(() => {
  renderedRows.ids = []
})

async function fixture() {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, text: `Row ${id}`, children: [] })),
    },
  })
  await f.focus(screen.getByRole('textbox', { name: 'Node 1' }), 0)
  renderedRows.ids = []
  return f
}

const renderedAgain = (): string[] => [...new Set(renderedRows.ids)].sort()

// @requirement PRODUCT.md §22.2
it('renders only the rows a Vim row move leaves and reaches', async () => {
  const f = await fixture()

  await f.press(document.activeElement as HTMLElement, 'j')

  expect(f.snapshot().location.selectedNodeId).toBe('b')
  expect(renderedAgain()).toEqual(['a', 'b'])

  renderedRows.ids = []

  await f.press(document.activeElement as HTMLElement, 'k')

  expect(f.snapshot().location.selectedNodeId).toBe('a')
  expect(renderedAgain()).toEqual(['a', 'b'])
})

// @requirement PRODUCT.md §22.2
it('renders no row again when only the Vim mode changes', async () => {
  const f = await fixture()
  const mode = (): string | null => screen.getByLabelText('Vim mode').textContent

  await f.press(document.activeElement as HTMLElement, 'i')

  expect(mode()).toBe('INSERT')
  expect(renderedAgain()).toEqual([])

  await f.press(document.activeElement as HTMLElement, 'Escape')

  expect(mode()).toBe('NORMAL')
  expect(renderedAgain()).toEqual([])
})
