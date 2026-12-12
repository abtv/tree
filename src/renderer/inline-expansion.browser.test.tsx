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

async function renderNested(vimEnabled: boolean, roots = nested) {
  const rendered = await renderApp({
    vimEnabled,
    document: { roots },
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

it('windows on the flattened visible row count once inline descendants push past the threshold', async () => {
  const roots = Array.from({ length: 100 }, (_, i) => ({
    id: `t${i}`,
    text: `Top ${i}`,
    children: i < 10 ? [0, 1].map((n) => ({ id: `t${i}c${n}`, text: `Child ${n}`, children: [] })) : [],
  }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  await expect.poll(() => container.querySelectorAll('.node-row').length).toBe(100)
  const windowed = () => container.querySelector('.node-list')!.classList.contains('node-list-windowed')
  expect(windowed()).toBe(false)

  for (let i = 0; i < 10; i++) {
    container.querySelector<HTMLElement>(`[data-node-id="t${i}"] .node-disclosure-triangle`)!.click()
  }

  await expect.poll(windowed).toBe(true)
  expect(container.querySelectorAll('.node-row').length).toBeLessThan(120)
})

// @requirement PRODUCT.md §20.2.9
it('moves through expanded rows on j and k, including entering and leaving branches', async () => {
  const { row, button, focusedOn } = await renderNested(true)
  await userEvent.click(button('Expand node 1'))
  await userEvent.click(button('Expand node 2'))
  await userEvent.click(row(1))

  for (const [key, target] of [
    ['j', 2],
    ['j', 3],
    ['j', 4],
    ['j', 5],
    ['k', 4],
  ] as const) {
    await userEvent.keyboard(key)

    await focusedOn(target)
  }

  await userEvent.click(row(1))
  await userEvent.keyboard('2j')

  await focusedOn(3)

  await userEvent.keyboard('2k')

  await focusedOn(1)
})

it('keeps gg on the first displayed root while G reaches the last visible row', async () => {
  const { row, button, focusedOn } = await renderNested(true)
  await userEvent.click(button('Expand node 1'))
  await userEvent.click(row(2))
  await focusedOn(2)

  await userEvent.keyboard('gg')

  await focusedOn(1)
  expect(row(1).value).toBe('Alpha')

  await userEvent.click(row(2))
  await userEvent.keyboard('G')

  await focusedOn(4)
  expect(row(4).value).toBe('Bravo')

  await userEvent.keyboard('3gg')

  await focusedOn(3)

  await userEvent.keyboard('gk')

  await focusedOn(2)
})

// @requirement PRODUCT.md §20.2.10
// @requirement PRODUCT.md §20.2.19
it('keeps o and its dot replay before a following sibling at the empty node level', async () => {
  const { row, button, focusedOn, texts } = await renderNested(true, [
    {
      id: 'a',
      text: 'Inbox',
      children: [
        { id: 'blank', text: '', children: [] },
        { id: 'next', text: 'Next task', children: [] },
      ],
    },
  ])
  await userEvent.click(button('Expand node 1'))
  row(2).focus()

  await userEvent.keyboard('o')

  await focusedOn(3)
  expect(texts()).toEqual(['Inbox', '', '', 'Next task'])
  expect(row(3).selectionStart).toBe(0)
  expect(vimMode()).toBe('INSERT')

  await userEvent.keyboard('Inserted{Escape}')
  row(2).focus()
  await userEvent.keyboard('.')

  await focusedOn(3)
  expect(texts()).toEqual(['Inbox', '', 'Inserted', 'Inserted', 'Next task'])
  expect(vimMode()).toBe('NORMAL')

  await userEvent.keyboard('u')

  await expect.poll(texts).toEqual(['Inbox', '', 'Inserted', 'Next task'])

  row(4).focus()
  await userEvent.keyboard('o')
  await focusedOn(5)
  await userEvent.keyboard('{Backspace}{Escape}')

  await focusedOn(4)

  await userEvent.keyboard('.')

  await expect.poll(texts).toEqual(['Inbox', '', 'Inserted', 'Next task', 'Inserted'])
})

it('moves a last empty inline child left with o and stops at the focused boundary', async () => {
  const { row, button, focusedOn, texts, container } = await renderNested(true, [
    { id: 'a', text: 'Test', children: [{ id: 'text', text: 'something', children: [] }] },
  ])
  const heading = () => container.querySelector<HTMLTextAreaElement>('.current-parent-input')?.value
  await userEvent.click(button('Expand node 1'))
  row(2).focus()

  await userEvent.keyboard('o')

  await focusedOn(3)
  expect(texts()).toEqual(['Test', 'something', ''])
  const childX = row(3).getBoundingClientRect().x

  await userEvent.keyboard('{Escape}o')

  await focusedOn(3)
  expect(texts()).toEqual(['Test', 'something', ''])
  expect(vimMode()).toBe('INSERT')
  expect(row(3).getBoundingClientRect().x).toBe(row(1).getBoundingClientRect().x)
  expect(row(3).getBoundingClientRect().x).toBeLessThan(childX)

  await userEvent.keyboard('outside{Escape}')

  expect(row(3).value).toBe('outside')

  row(1).focus()
  await userEvent.keyboard('gd')

  await expect.poll(heading).toBe('Test')

  row(1).focus()
  await userEvent.keyboard('o')

  await focusedOn(2)
  expect(texts()).toEqual(['something', ''])
  expect(heading()).toBe('Test')

  await userEvent.keyboard('{Escape}o')

  await focusedOn(3)
  expect(texts()).toEqual(['something', '', ''])
  expect(heading()).toBe('Test')
})

it('opens below with o and dot at the visible level without changing folds or location', async () => {
  const { row, focusedOn, texts, container } = await renderNested(true)
  const location = () => container.querySelector('[aria-label="Current location"]')!.textContent
  const before = location()
  row(1).focus()
  expect(texts()).toEqual(['Alpha', 'Bravo'])

  await userEvent.keyboard('o')

  await focusedOn(2)
  expect(texts()).toEqual(['Alpha', '', 'Bravo'])
  expect(row(2).selectionStart).toBe(0)
  expect(vimMode()).toBe('INSERT')

  await userEvent.keyboard('New{Escape}')

  expect(texts()).toEqual(['Alpha', 'New', 'Bravo'])

  for (const [keys, expected] of [
    ['u', ['Alpha', '', 'Bravo']],
    ['u', ['Alpha', 'Bravo']],
    ['{Control>}r{/Control}', ['Alpha', '', 'Bravo']],
    ['{Control>}r{/Control}', ['Alpha', 'New', 'Bravo']],
  ] as const) {
    await userEvent.keyboard(keys)

    await expect.poll(texts).toEqual(expected)
  }

  await userEvent.keyboard('uu')
  row(1).focus()
  await userEvent.keyboard('zo.')

  await focusedOn(2)
  expect(texts()).toEqual(['Alpha', 'New', 'Alpha child one', 'Alpha child two', 'Bravo'])
  expect(vimMode()).toBe('NORMAL')
  expect(location()).toBe(before)

  await userEvent.keyboard('u')
  row(1).focus()
  await userEvent.keyboard('o')

  await focusedOn(2)
  expect(row(2).selectionStart).toBe(0)
  expect(vimMode()).toBe('INSERT')
  expect(texts()).toEqual(['Alpha', '', 'Alpha child one', 'Alpha child two', 'Bravo'])
  const depth = (index: number) => Number(row(index).closest('.node-row')?.getAttribute('data-depth'))
  expect(depth(2)).toBe(depth(3))
  expect(depth(2)).toBe(depth(1) + 1)

  await userEvent.keyboard('Child{Escape}')
  row(1).focus()
  await userEvent.keyboard('zc.')

  expect(texts()).toEqual(['Alpha', 'Child', 'Bravo'])
  expect(vimMode()).toBe('NORMAL')

  await userEvent.keyboard('u')
  row(1).focus()
  await userEvent.keyboard('zo')

  await expect.poll(texts).toEqual(['Alpha', 'Child', 'Alpha child one', 'Alpha child two', 'Bravo'])

  row(5).focus()
  await userEvent.keyboard('o{Escape}')

  expect(texts()).toEqual(['Alpha', 'Child', 'Alpha child one', 'Alpha child two', 'Bravo', ''])
})
