import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText, setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// The date-like underline (PRODUCT §20.10) as Chrome draws it from the production stylesheet, after real Vim motions,
// typing, Home, a programmatic caret and a press on another editor. date-decorations.test.ts owns the caret rule
// itself; a renderer that stops applying it after a key or a selection change, or that draws the block caret as a
// range, fails the computed underlines below. e2e/electron/date-like-indicator.spec.ts keeps the Standard Tree and
// Agenda flows with their baselines.
const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function editorLabelled(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (element === null) throw new Error(`${label} is not rendered`)
  return element
}

/** The drawn underline of every date-like span in an editor: its computed line, style and caret flag. */
function underlines(input: HTMLElement): { line: string; style: string; caret: boolean }[] {
  return [...input.querySelectorAll('.date-like-text')].map((span) => {
    const style = getComputedStyle(span)
    return { line: style.textDecorationLine, style: style.textDecorationStyle, caret: span.hasAttribute('data-caret') }
  })
}

const drawn = [{ line: 'underline', style: 'wavy', caret: false }]
const hidden = [{ line: 'none', style: 'solid', caret: true }]

// @requirement PRODUCT.md §20.10
it('flags the current parent heading like a child row', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [{ id: 'p', text: 'Plan 2026-02-31', children: [{ id: 'c', text: 'Child 2026-1-5', children: [] }] }],
    },
    location: { currentParentId: 'p', selectedNodeId: 'c' },
  })
  const heading = () => editorLabelled(container, 'Current parent')
  const child = () => editorLabelled(container, 'Node 1')
  await vi.waitFor(child)
  child().focus()
  setCaret(child(), 0)

  await expect.poll(() => underlines(heading())).toEqual(drawn)
  await expect.poll(() => underlines(child())).toEqual(drawn)
})

// @requirement PRODUCT.md §20.10
it('treats the Vim Normal block caret as the caret before its character', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'n', text: 'Report 2026-02-31', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'n' },
  })
  const input = () => editorLabelled(container, 'Node 1')
  await vi.waitFor(input)
  input().focus()

  await userEvent.keyboard('{Escape}0')

  await expect.poll(vimMode).toBe('NORMAL')
  await expect.poll(() => getSelectionRange(input())).toEqual({ start: 0, end: 1 })
  await expect.poll(() => underlines(input())).toEqual(drawn)

  // A block on the space before the token is still away from it.
  await userEvent.keyboard('6l')

  await expect.poll(() => getSelectionRange(input())).toEqual({ start: 6, end: 7 })
  expect(underlines(input())).toEqual(drawn)

  // A block on the token's first character is the caret at the token.
  await userEvent.keyboard('l')

  await expect.poll(() => underlines(input())).toEqual(hidden)

  await userEvent.keyboard('0')

  await expect.poll(() => underlines(input())).toEqual(drawn)
})

// @requirement PRODUCT.md §20.10
it('flags impossible dates only away from the caret in Vim Insert and after a press on another editor', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'n', text: '2026-10-08 Report', children: [] },
        { id: 'other', text: '2026-10-09 Other', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'n' },
  })
  const input = () => editorLabelled(container, 'Node 1')
  const other = () => editorLabelled(container, 'Node 2')
  await vi.waitFor(other)
  input().focus()
  await userEvent.keyboard('i')
  await expect.poll(vimMode).toBe('INSERT')
  setCaret(input(), '2026-10-08 Report'.length)

  // An intermediate typing state is never flagged, and the row keeps focus and text while typing.
  await userEvent.keyboard(' 2026-10-1')

  await expect.poll(() => nodeText(input())).toBe('2026-10-08 Report 2026-10-1')
  expect(document.activeElement).toBe(input())
  expect(underlines(input())).toEqual(hidden)

  // Completing a valid date leaves nothing to flag.
  await userEvent.keyboard('5')

  await expect.poll(() => nodeText(input())).toBe('2026-10-08 Report 2026-10-15')
  expect(document.activeElement).toBe(input())
  expect(underlines(input())).toEqual([])

  // An impossible date stays unflagged at the caret and is drawn once the caret leaves it.
  await userEvent.keyboard('{Meta>}a{/Meta}2026-10-08 Report 2026-02-31')

  await expect.poll(() => nodeText(input())).toBe('2026-10-08 Report 2026-02-31')
  expect(document.activeElement).toBe(input())
  expect(underlines(input())).toEqual(hidden)

  await userEvent.keyboard('{Home}')

  await expect.poll(() => underlines(input())).toEqual(drawn)
  expect(document.activeElement).toBe(input())
  expect(nodeText(input())).toBe('2026-10-08 Report 2026-02-31')

  setCaret(input(), '2026-10-08 Report 2026-02-'.length)

  await expect.poll(() => underlines(input())).toEqual(hidden)

  // A node that is no longer being edited shows the underline whatever the caret was doing.
  await userEvent.click(other())

  await expect.poll(() => document.activeElement).toBe(other())
  expect(underlines(input())).toEqual(drawn)
})
