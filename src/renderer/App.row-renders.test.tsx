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

const textRow = (id: string) => ({ id, text: `Row ${id}`, children: [] })
const picture = (id: string, text: string) => ({
  id,
  text,
  children: [],
  attachment: { id: `${id}-image`, mimeType: 'image/png' as const },
})

async function fixture(roots = ['a', 'b', 'c', 'd', 'e'].map(textRow), focused = 'Node 1') {
  const f = await createAppHarness({ vimEnabled: true, document: { roots } })
  await f.focus(screen.getByRole('textbox', { name: focused }), 0)
  renderedRows.ids = []
  return f
}

// The second row has only an image and the fourth has text followed by an image.
const imageRows = [textRow('a'), picture('b', ''), textRow('c'), picture('d', 'Row d'), textRow('e')]

const renderedAgain = (): string[] => [...new Set(renderedRows.ids)].sort()
const imageCaretRows = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('.node-row:has(.node-input-image-caret)')].map(
    (row) => row.dataset.nodeId ?? '',
  )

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

// @requirement PRODUCT.md §22.2
it('renders only the rows a Vim row move onto and off an image row leaves and reaches', async () => {
  const f = await fixture(imageRows)

  await f.press(document.activeElement as HTMLElement, 'j')

  expect(f.snapshot().location.selectedNodeId).toBe('b')
  expect(imageCaretRows()).toEqual(['b'])
  expect(renderedAgain()).toEqual(['a', 'b'])

  renderedRows.ids = []

  await f.press(document.activeElement as HTMLElement, 'j')

  expect(f.snapshot().location.selectedNodeId).toBe('c')
  expect(imageCaretRows()).toEqual([])
  expect(renderedAgain()).toEqual(['b', 'c'])

  renderedRows.ids = []

  await f.press(document.activeElement as HTMLElement, 'k')

  expect(f.snapshot().location.selectedNodeId).toBe('b')
  expect(imageCaretRows()).toEqual(['b'])
  expect(renderedAgain()).toEqual(['b', 'c'])
})

// @requirement PRODUCT.md §22.2
it('renders only an image-only row when its Vim mode changes', async () => {
  const f = await fixture(imageRows, 'Node 2')
  const mode = (): string | null => screen.getByLabelText('Vim mode').textContent

  expect(imageCaretRows()).toEqual(['b'])

  await f.press(document.activeElement as HTMLElement, 'i')

  expect(mode()).toBe('INSERT')
  expect(imageCaretRows()).toEqual([])
  expect(renderedAgain()).toEqual(['b'])

  renderedRows.ids = []

  await f.press(document.activeElement as HTMLElement, 'Escape')

  expect(mode()).toBe('NORMAL')
  expect(imageCaretRows()).toEqual(['b'])
  expect(renderedAgain()).toEqual(['b'])
})

// @requirement PRODUCT.md §22.2
it('renders only the row whose caret moves between its text and its image', async () => {
  const f = await fixture(imageRows, 'Node 4')

  await f.press(document.activeElement as HTMLElement, '$')
  renderedRows.ids = []

  await f.press(document.activeElement as HTMLElement, 'l')

  expect(f.snapshot().location.selectedNodeId).toBe('d')
  expect(imageCaretRows()).toEqual(['d'])
  expect(renderedAgain()).toEqual(['d'])

  renderedRows.ids = []

  await f.press(document.activeElement as HTMLElement, 'h')

  expect(f.snapshot().location.selectedNodeId).toBe('d')
  expect(imageCaretRows()).toEqual([])
  expect(renderedAgain()).toEqual(['d'])
})
