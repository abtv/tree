import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { TreeNode } from '../domain/document'
import { caretOffset, renderApp } from './test/browser-harness'

// Inline expansion cases that need trusted clicks, real focus, caret or computed styles but no Electron boundary.
// Electron retains Cmd+E dispatch, relaunch, location restoration and disclosure screenshots.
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

async function renderNested(vimEnabled: boolean, roots = nested, selectedNodeId = 'a') {
  const rendered = await renderApp({
    vimEnabled,
    document: { roots },
    location: { currentParentId: null, selectedNodeId },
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

// @requirement PRODUCT.md §20.2.19
it.each(['', 'x'])('keeps dot (%s) on leaving an empty child that o moved to the root', async (previous) => {
  const { row, button, texts, focusedOn, snapshot } = await renderNested(true, [
    { id: 'a', text: 'Alpha', children: [{ id: 'empty', text: '', children: [] }] },
    { id: 'b', text: 'Bravo', children: [] },
  ])
  await userEvent.click(button('Expand node 1'))
  if (previous) {
    row(1).focus()
    await userEvent.keyboard(previous)
  }
  row(2).focus()
  await userEvent.keyboard('o')
  expect(snapshot().document.roots[1]?.id).toBe('empty')
  expect(vimMode()).toBe('INSERT')

  await userEvent.keyboard('{ArrowDown}{Escape}.')

  expect(texts()).toEqual(previous ? ['lpha', '', 'ravo'] : ['Alpha', '', 'Bravo'])
  await focusedOn(3)
  expect(vimMode()).toBe('NORMAL')
})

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
// @requirement PRODUCT.md §20.2.6
it.each([
  { mode: 'NORMAL', enter: '', start: 'd', probe: 'd1' },
  { mode: 'VISUAL', enter: 'vl', start: 'f', probe: 'oo' },
  { mode: 'VISUAL NODE', enter: 'V', start: 'g', probe: 'g1' },
])('cancels an unfinished $mode command on a chevron click and keeps the mode', async (press) => {
  const { row, button, texts, focusedOn, snapshot } = await renderNested(true, nested, 'b')
  await focusedOn(2)
  await expect.poll(vimMode).toBe('NORMAL')
  await userEvent.keyboard('0' + press.enter)
  await expect.poll(vimMode).toBe(press.mode)
  const documentBefore = snapshot().document
  const selection = [row(2).selectionStart, row(2).selectionEnd]

  await userEvent.keyboard(press.start)
  await userEvent.click(button('Expand node 1'))
  await expect.poll(texts).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])
  await userEvent.keyboard(press.probe)

  await focusedOn(4)
  expect(vimMode()).toBe(press.mode)
  expect([row(4).selectionStart, row(4).selectionEnd]).toEqual(selection)
  expect(snapshot().document).toBe(documentBefore)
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
  await userEvent.keyboard('jj')

  await focusedOn(3)

  await userEvent.keyboard('kk')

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

  await userEvent.keyboard('k')

  await focusedOn(3)

  // `gk` has no command, so the row stays.
  await userEvent.keyboard('gk')

  await focusedOn(3)

  await userEvent.keyboard('k')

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
    ['u', ['Alpha', 'Bravo']],
    ['{Control>}r{/Control}', ['Alpha', 'New', 'Bravo']],
  ] as const) {
    await userEvent.keyboard(keys)

    await expect.poll(texts).toEqual(expected)
  }

  await userEvent.keyboard('u')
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

// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §8.2
const undo = '{Meta>}z{/Meta}'
const redo = '{Meta>}{Shift>}z{/Shift}{/Meta}'
const locationText = () => document.querySelector<HTMLElement>('[aria-label="Current location"]')!.innerText

it.each([false, true])(
  'Backspace on an empty row returns to the end of the preceding expanded child (Vim %s)',
  async (vim) => {
    const roots = [
      {
        id: 'parent',
        text: 'Bugfixes',
        children: [{ id: 'child', text: 'Child', children: [{ id: 'last', text: 'Last child', children: [] }] }],
      },
      { id: 'empty', text: '', children: [] },
    ]
    const { row, button, texts, focusedOn } = await renderNested(vim, roots, 'empty')
    if (vim) await userEvent.keyboard('i')
    await userEvent.click(button('Expand node 1'))
    await userEvent.click(button('Expand node 2'))
    row(4).focus()
    if (vim) {
      await userEvent.keyboard('{Escape}i')
      expect(vimMode()).toBe('INSERT')
    }

    await userEvent.keyboard('{Backspace}')

    const remaining = ['Bugfixes', 'Child', 'Last child']
    expect(texts()).toEqual(remaining)
    await focusedOn(3)
    expect([row(3).selectionStart, row(3).selectionEnd]).toEqual([10, 10])

    await userEvent.keyboard('!')

    expect(row(3).value).toBe('Last child!')
    if (vim) {
      // The unmounted field's Insert session must not reach the replacement editor.
      await userEvent.keyboard('{Escape}')

      expect(vimMode()).toBe('NORMAL')
      expect(row(3).value).toBe('Last child!')
      expect([row(3).selectionStart, row(3).selectionEnd]).toEqual([10, 11])
    }

    await userEvent.keyboard(undo)

    expect(row(3).value).toBe('Last child')

    await userEvent.keyboard(undo)

    expect(texts()).toEqual([...remaining, ''])

    await userEvent.keyboard(redo)

    expect(texts()).toEqual(remaining)
  },
)

// @requirement PRODUCT.md §5.1
it.each([false, true])('Enter at text end follows expansion and focuses the new node (Vim %s)', async (vim) => {
  const { row, button, texts, focusedOn } = await renderNested(vim)
  if (vim) await userEvent.keyboard('i')
  const before = locationText()
  row(1).focus()
  row(1).setSelectionRange(5, 5)

  await userEvent.keyboard('{Enter}')

  expect(texts()).toEqual(['Alpha', '', 'Bravo'])
  await focusedOn(2)
  expect(row(2).selectionStart).toBe(0)

  await userEvent.keyboard(undo)

  expect(texts()).toEqual(['Alpha', 'Bravo'])

  await userEvent.click(button('Expand node 1'))
  row(1).focus()
  row(1).setSelectionRange(5, 5)
  await userEvent.keyboard('{Enter}')

  const inserted = ['Alpha', '', 'Alpha child one', 'Alpha child two', 'Bravo']
  expect(texts()).toEqual(inserted)
  await focusedOn(2)
  expect([row(2).selectionStart, row(2).selectionEnd]).toEqual([0, 0])
  if (vim) expect(vimMode()).toBe('INSERT')
  const child = row(2).getBoundingClientRect()
  const following = row(3).getBoundingClientRect()
  expect(child.x).toBe(following.x)
  expect(child.x).toBeGreaterThan(row(1).getBoundingClientRect().x)
  expect(child.y).toBeLessThan(following.y)
  expect(locationText()).toBe(before)

  await userEvent.keyboard(undo)

  expect(texts()).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])

  await userEvent.keyboard(redo)

  expect(texts()).toEqual(inserted)
  await focusedOn(2)

  await userEvent.keyboard('New child')

  expect(row(2).value).toBe('New child')
})

it.each([false, true])(
  'keeps Enter on an empty inline node before a following sibling at the same level (Vim %s)',
  async (vim) => {
    const children = [
      { id: 'blank', text: '', children: [] },
      { id: 'next', text: 'Next task', children: [] },
    ]
    const { row, button, texts, focusedOn } = await renderNested(
      vim,
      [{ id: 'parent', text: 'Inbox', children }],
      'blank',
    )
    if (vim) await userEvent.keyboard('i')
    await userEvent.click(button('Expand node 1'))
    row(2).focus()

    await userEvent.keyboard('{Enter}{Enter}')

    const inserted = ['Inbox', '', '', '', 'Next task']
    expect(texts()).toEqual(inserted)
    await focusedOn(4)
    expect(row(4).selectionStart).toBe(0)
    if (vim) expect(vimMode()).toBe('INSERT')
    expect([2, 3, 4, 5].map((index) => row(index).getBoundingClientRect().x)).toEqual(
      Array(4).fill(row(2).getBoundingClientRect().x),
    )

    await userEvent.keyboard(undo)

    expect(texts()).toEqual(['Inbox', '', '', 'Next task'])

    await userEvent.keyboard(redo)

    expect(texts()).toEqual(inserted)
    await focusedOn(4)

    await userEvent.keyboard('New task')

    expect(row(4).value).toBe('New task')
  },
)

it.each([false, true])(
  'creates one empty child then moves that empty node one level left with Enter (Vim %s)',
  async (vim) => {
    const children = [{ id: 'text', text: 'something', children: [] }]
    const { row, button, texts, focusedOn } = await renderNested(
      vim,
      [{ id: 'branch', text: 'Test', children }],
      'text',
    )
    if (vim) await userEvent.keyboard('i')
    await userEvent.click(button('Expand node 1'))
    row(2).focus()
    // Focus projects the selected row's initial caret on the next frame.
    await new Promise(requestAnimationFrame)
    row(2).setSelectionRange(row(2).value.length, row(2).value.length)
    expect(document.activeElement).toBe(row(2))
    expect(row(2).selectionStart).toBe(9)

    await userEvent.keyboard('{Enter}')

    const expected = ['Test', 'something', '']
    expect(texts()).toEqual(expected)
    await focusedOn(3)
    const x = () => row(3).getBoundingClientRect().x
    const childX = x()

    await userEvent.keyboard('{Enter}')

    expect(texts()).toEqual(expected)
    await focusedOn(3)
    expect(row(3).selectionStart).toBe(0)
    const rootX = row(1).getBoundingClientRect().x
    expect(x()).toBe(rootX)
    expect(x()).toBeLessThan(childX)

    await userEvent.keyboard(undo)

    expect(texts()).toEqual(expected)
    expect(x()).toBe(childX)

    await userEvent.keyboard(redo)

    expect(x()).toBe(rootX)
    await focusedOn(3)

    await userEvent.keyboard('new sibling')

    expect(row(3).value).toBe('new sibling')
  },
)

const expanded = ['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo']

it.each([
  { vim: false, remove: 'Delete branch', restore: undo },
  { vim: true, remove: '{Meta>}{Backspace}{/Meta}', restore: undo },
  { vim: true, remove: 'dd', restore: 'u' },
])(
  'keeps the location when deleting and undoing a visible descendant with $remove (Vim $vim)',
  async ({ vim, remove, restore }) => {
    const { row, button, texts, focusedOn } = await renderNested(vim)
    const before = locationText()
    await userEvent.click(button('Expand node 1'))
    await userEvent.click(button('Expand node 2'))
    await userEvent.click(row(3))

    if (vim) await userEvent.keyboard(remove)
    else {
      await userEvent.click(button('Actions for Alpha grandchild'))
      await page.getByRole('menuitem', { name: remove }).click()
    }

    expect(texts()).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])
    await focusedOn(2)
    expect(locationText()).toBe(before)

    await userEvent.keyboard(restore)

    expect(texts()).toEqual(expanded)
    await focusedOn(3)
    expect(locationText()).toBe(before)
  },
)

// @requirement PRODUCT.md §20.2.15
it('folds inline expansion with the Vim fold keys, moving the caret to the displayed ancestor it hides', async () => {
  const { row, texts, focusedOn } = await renderNested(true)
  row(1).focus()

  for (const key of ['za', 'zc', 'zo']) {
    await userEvent.keyboard(key)

    expect(row(2).value).toBe(key === 'zc' ? 'Bravo' : 'Alpha child one')
  }

  row(2).focus()
  await userEvent.keyboard('z{Shift>}R{/Shift}')

  expect(texts()).toEqual(expanded)

  row(3).focus()
  await userEvent.keyboard('z{Shift>}M{/Shift}')

  await focusedOn(1)
  expect(row(1).selectionStart).toBe(0)
  expect(texts()).toEqual(['Alpha', 'Bravo'])

  await userEvent.keyboard('za')
  row(2).focus()
  await userEvent.keyboard('za')
  row(1).focus()
  await userEvent.keyboard('z{Shift>}C{/Shift}zo')

  const oneLevel = ['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo']
  expect(texts()).toEqual(oneLevel)

  row(4).focus()
  await userEvent.keyboard('z{Shift>}O{/Shift}')

  expect(texts()).toEqual(oneLevel)

  row(1).focus()
  await userEvent.keyboard('z{Shift>}O{/Shift}')

  expect(texts()).toEqual(expanded)
})

it('keeps whole-node Visual, dd, and yy scoped to actual siblings across an expanded branch', async () => {
  const { row, button, texts, snapshot } = await renderNested(true, [
    ...nested,
    { id: 'c', text: 'Charlie', children: [] },
  ])
  await userEvent.click(button('Expand node 1'))
  await userEvent.click(button('Expand node 2'))
  await userEvent.click(row(1))

  await userEvent.keyboard('Vj')

  expect(vimMode()).toBe('VISUAL NODE')
  expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(5)

  await userEvent.keyboard('{Escape}')

  expect(vimMode()).toBe('NORMAL')

  await userEvent.click(row(1))
  await userEvent.keyboard('yj')
  await userEvent.click(row(6))
  await userEvent.keyboard('p')

  expect(texts()).toEqual([...expanded, 'Charlie', 'Alpha', 'Bravo'])
  const copy = snapshot().document.roots[3]!
  expect(copy.id).not.toBe('a')
  expect(copy.children[0]!.children[0]!.text).toBe('Alpha grandchild')

  await userEvent.click(row(1))
  await userEvent.keyboard('dj')

  expect(texts()).toEqual(['Charlie', 'Alpha', 'Bravo'])
  expect(snapshot().document.roots[1]?.id).toBe(copy.id)
})
