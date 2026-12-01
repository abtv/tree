import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { TreeNode } from '../domain/document'
import { caretOffset, renderApp } from './test/browser-harness'

// Inline expansion cases that need trusted clicks, real focus, caret or computed styles but no Electron boundary.
// They moved here from e2e/electron/inline-expansion.spec.ts, which keeps native Enter, Backspace, Cmd+Backspace and
// Cmd+E with history, relaunch, the shifted Vim fold keys and the disclosure screenshots. Real App tests own the
// expansion rules in src/renderer/App.test.tsx.
const nested: TreeNode[] = [
  {
    id: 'a',
    text: 'Alpha',
    children: [
      { id: 'a1', text: 'Alpha child one', children: [{ id: 'a1a', text: 'Alpha grandchild', children: [] }] },
      { id: 'a2', text: 'Alpha child two', children: [] },
    ],
  },
  { id: 'b', text: 'Bravo', children: [] },
]

async function renderNested(vimEnabled: boolean) {
  const rendered = await renderApp({
    vimEnabled,
    document: { roots: nested },
    location: { currentParentId: null, selectedNodeId: 'a' },
  })
  const { container } = rendered
  const row = (index: number): HTMLTextAreaElement => {
    const element = container.querySelector<HTMLTextAreaElement>(`textarea[aria-label="Node ${index}"]`)
    if (element === null) throw new Error(`Node ${index} has no plain editor`)
    return element
  }
  const button = (label: string): HTMLElement => {
    const element = container.querySelector<HTMLElement>(`button[aria-label="${label}"]`)
    if (element === null) throw new Error(`${label} is not rendered`)
    return element
  }
  const texts = () =>
    [...container.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label^="Node "]')].map((input) => input.value)
  const focusedOn = (index: number) => expect.poll(() => document.activeElement === row(index)).toBe(true)
  await vi.waitFor(() => row(1))
  return { ...rendered, row, button, texts, focusedOn }
}

const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

// @requirement PRODUCT.md §2.4
it('selects the collapsing node with the caret at the start when collapse hides the caret', async () => {
  const { row, button, texts, focusedOn, snapshot } = await renderNested(false)

  await userEvent.click(button('Expand node 1'))
  await userEvent.click(row(2))

  await focusedOn(2)
  expect(row(2).value).toBe('Alpha child one')
  expect(caretOffset(row(2))).toBeGreaterThan(0)

  await userEvent.click(button('Collapse node 1'))

  await focusedOn(1)
  expect(caretOffset(row(1))).toBe(0)
  expect(texts()).toEqual(['Alpha', 'Bravo'])
  expect(snapshot().location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
})

// @requirement PRODUCT.md §2.4
it('leaves the caret unchanged when collapsing a branch that does not contain it', async () => {
  const { row, button, texts, focusedOn } = await renderNested(false)

  await userEvent.click(button('Expand node 1'))
  // Bravo is the branch's next real sibling, not one of the children the collapse hides.
  await userEvent.click(row(4))

  await focusedOn(4)
  const caret = caretOffset(row(4))

  expect(row(4).value).toBe('Bravo')

  await userEvent.click(button('Collapse node 1'))

  await expect.poll(texts).toEqual(['Alpha', 'Bravo'])
  await focusedOn(2)
  expect(row(2).value).toBe('Bravo')
  expect(caretOffset(row(2))).toBe(caret)
})

// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §20.2.23
it('ends whole-node Visual mode when an ancestor collapses and hides its anchor and focus', async () => {
  const { row, button, focusedOn } = await renderNested(true)

  await userEvent.click(button('Expand node 1'))
  await userEvent.click(row(2))
  await focusedOn(2)
  await expect.poll(vimMode).toBe('NORMAL')
  await userEvent.keyboard('V')

  await expect.poll(vimMode).toBe('VISUAL NODE')

  await userEvent.click(button('Collapse node 1'))

  await expect.poll(vimMode).toBe('NORMAL')
  await focusedOn(1)
  expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(0)
})

// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §4.3
it('moves through expanded rows with the arrow keys and crosses an expanded branch boundary', async () => {
  const { row, button, focusedOn } = await renderNested(false)

  await userEvent.click(button('Expand node 1'))
  await userEvent.click(button('Expand node 2'))
  // Rows: Alpha(1), Alpha child one(2), Alpha grandchild(3), Alpha child two(4), Bravo(5).
  row(1).focus()
  await focusedOn(1)

  await userEvent.keyboard('{ArrowDown}')

  await focusedOn(2)

  await userEvent.keyboard('{ArrowDown}')

  await focusedOn(3)

  // Leaving the branch rightward from its last visible descendant reaches the row after the whole branch.
  await userEvent.keyboard('{End}{ArrowRight}')

  await focusedOn(4)
  expect(caretOffset(row(4))).toBe(0)

  // Entering it leftward from that row returns to the branch's last visible descendant.
  await userEvent.keyboard('{Home}{ArrowLeft}')

  await focusedOn(3)
  expect(caretOffset(row(3))).toBe('Alpha grandchild'.length)
})

// @requirement PRODUCT.md §20.5
it('keeps the outer ring and disclosure triangle distinguishable from the light document surface', async () => {
  await renderNested(false)

  const luminance = (color: string): number => {
    const channels = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
    const [r, g, b] = channels.map((value) => {
      const s = value / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
  }
  const ratio = (a: string, b: string): number => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
  }
  const surface = getComputedStyle(document.documentElement).backgroundColor
  const ring = document.querySelector('.node-enter-control-has-children')
  const triangle = document.querySelector('.node-disclosure-triangle')

  expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(false)
  // An opaque surface keeps a transparent fallback from passing as black.
  expect(surface).toMatch(/^rgb\(/)
  expect(ring).not.toBeNull()
  expect(triangle).not.toBeNull()
  expect(ratio(getComputedStyle(ring!).backgroundColor, surface)).toBeGreaterThanOrEqual(1.25)
  expect(ratio(getComputedStyle(triangle!, '::before').borderLeftColor, surface)).toBeGreaterThanOrEqual(2.5)
})
