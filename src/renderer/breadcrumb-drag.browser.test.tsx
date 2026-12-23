import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'
import { center, characterPoint, hold, path } from './test/drag-pointer'

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §10
// @requirement PRODUCT.md §11
// @requirement PRODUCT.md §20.2.8
async function mount(vimEnabled: boolean, expanded = false) {
  const { container, snapshot } = await renderApp({
    vimEnabled,
    document: {
      roots: [
        {
          id: 'r',
          text: 'Ancestor',
          children: [
            {
              id: 'p',
              text: 'Parent',
              children: [{ id: 'x', text: 'Moved', children: [{ id: 'leaf', text: 'Subtree', children: [] }] }],
            },
            { id: 's', text: 'Sibling', children: [] },
          ],
        },
        { id: 'tail', text: 'Last root', children: [] },
      ],
    },
    location: { currentParentId: 'p', selectedNodeId: 'x' },
    expandedIds: expanded ? ['r', 'p'] : [],
  })
  await editorAt(container, 1)
  expect(document.activeElement).toBe(source())
  return snapshot
}

const source = () => document.querySelector<HTMLTextAreaElement>('.node-row[data-node-id="x"] .node-input')!
const current = () => document.querySelector('.location-current')?.textContent
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const target = () => document.querySelectorAll('.location-drop-target')

function point(selector: string) {
  const segment = document.querySelector(selector)!.getBoundingClientRect()
  const toolbar = document.querySelector('.location-bar')!.getBoundingClientRect()
  return { x: segment.x + segment.width / 2, y: toolbar.y + toolbar.height / 2 }
}

it.each([
  { vim: false, root: false, expanded: false },
  { vim: true, root: false, expanded: true },
  { vim: false, root: true, expanded: true },
  { vim: true, root: true, expanded: false },
])(
  'appends to a breadcrumb and restores the correct level on undo (Vim $vim, root $root, expanded $expanded)',
  async ({ vim, root, expanded }) => {
    const snapshot = await mount(vim, expanded)
    // Normal restores the pressed character, even when the native caret is past it.
    const from = await hold(source(), vim ? characterPoint(source())(1, 0.8) : 8)
    const frozen = vim ? 1 : source().selectionStart
    const destination = root ? undefined : 'Ancestor'

    await userEvent.pointer(path(from, point(root ? '.location-root' : '.location-segment[data-breadcrumb-id="r"]'), 5))

    expect(target()).toHaveLength(1)
    expect(document.querySelectorAll('.node-row-drop-before, .node-row-drop-after, .node-row-drop-on')).toHaveLength(0)

    await userEvent.pointer('[/MouseLeft]')

    expect(document.activeElement).toBe(source())
    expect([source().selectionStart, source().selectionEnd]).toEqual([frozen, frozen + Number(vim)])
    if (vim) expect(mode()).toBe('NORMAL')
    expect(source().value).toBe('Moved')
    expect([...document.querySelectorAll('.node-row')].at(-1)).toHaveAttribute('data-node-id', 'x')
    expect(current()).toBe(destination)
    const roots = snapshot().document.roots
    const moved = (root ? roots : roots[0]!.children).at(-1)!
    expect(moved.id).toBe('x')
    expect(moved.children[0]!.id).toBe('leaf')

    await userEvent.keyboard('{Meta>}z{/Meta}')

    expect(document.activeElement).toBe(source())
    expect(current()).toBe(expanded ? destination : 'Parent')
    if (expanded) expect(source().closest('.node-row')).toHaveAttribute('data-depth', root ? '2' : '1')
    expect(source().selectionStart).toBe(0)

    await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')

    expect(document.activeElement).toBe(source())
    expect(current()).toBe(destination)
    expect(target()).toHaveLength(0)
  },
)

function richOffsets() {
  const selection = document.getSelection()!
  const selected = selection.getRangeAt(0)
  expect(source().contains(selected.startContainer)).toBe(true)
  expect(source().contains(selected.endContainer)).toBe(true)
  const prefix = selected.cloneRange()
  prefix.selectNodeContents(source())
  prefix.setEnd(selected.startContainer, selected.startOffset)
  const start = prefix.toString().length
  return [start, start + selected.toString().length] as const
}

it.each([false, true])(
  'restores a rich-text caret after a breadcrumb remount and then accepts a new caret (Vim %s)',
  async (vim) => {
    const url = 'https://example.com'
    const text = 'Read ' + url
    const children = [{ id: 'x', text, links: [{ start: 5, end: text.length, url }], children: [] }]
    const { container } = await renderApp({
      vimEnabled: vim,
      document: { roots: [{ id: 'p', text: 'Parent', children }] },
      location: { currentParentId: 'p', selectedNodeId: 'x' },
    })
    await editorAt(container, 1)
    expect(source()).toHaveAttribute('contenteditable', 'true')
    const from = await hold(source(), vim ? characterPoint(source())(1, 0.8) : 24)
    const start = vim ? 1 : richOffsets()[0]
    expect(start).toBeGreaterThan(0)

    await userEvent.pointer([...path(from, point('.location-root'), 5), '[/MouseLeft]'])

    expect(document.activeElement).toBe(source())
    expect(current()).toBeUndefined()
    expect(source().textContent).toBe(text)
    expect(source().querySelector('a')).toHaveAttribute('href', url)
    await expect.poll(richOffsets).toEqual([start, start + Number(vim)])

    await userEvent.keyboard(vim ? 'l' : '{ArrowRight}')

    await expect.poll(richOffsets).toEqual([start + 1, start + 1 + Number(vim)])

    await userEvent.keyboard('{Meta>}z{/Meta}')

    expect(current()).toBe('Parent')
    expect(document.activeElement).toBe(source())
    await expect.poll(richOffsets).toEqual([0, Number(vim)])
  },
)

it.each([
  { vim: false, state: 'insert', keys: 'x', text: 'xMoved' },
  { vim: true, state: 'visual', keys: 'v', text: 'Moved' },
])('resolves $state mode and its caret after a breadcrumb drop', async ({ vim, keys, text }) => {
  await mount(vim)
  await userEvent.keyboard(keys)
  const from = await hold(source())
  const frozen = source().selectionStart

  await userEvent.pointer([...path(from, point('.location-root'), 5), '[/MouseLeft]'])

  expect(document.activeElement).toBe(source())
  expect(source().selectionStart).toBe(frozen)
  expect(source().value).toBe(text)
  if (vim) expect(mode()).toBe('NORMAL')
  expect(current()).toBeUndefined()
})

it('rejects the current parent and toolbar whitespace, and clears cancelled breadcrumb highlights', async () => {
  await mount(true)
  const first = await hold(source())

  await userEvent.pointer(path(first, point('.location-segment[data-breadcrumb-id="p"]'), 5))

  expect(document.body).toHaveClass('node-drag-invalid')
  expect(target()).toHaveLength(0)

  await userEvent.pointer('[/MouseLeft]')

  expect(current()).toBe('Parent')

  const second = await hold(source())
  const root = point('.location-root')
  await userEvent.pointer(path(second, root, 5))

  expect(target()).toHaveLength(1)

  const toolbar = document.querySelector('.location-bar')!
  const blank = center(toolbar, toolbar.getBoundingClientRect().width - 2)
  await userEvent.pointer({ coords: blank })

  expect(document.body).toHaveClass('node-drag-invalid')
  expect(target()).toHaveLength(0)

  await userEvent.pointer(path(blank, root, 5))
  expect(target()).toHaveLength(1)

  await userEvent.keyboard('{Escape}')

  expect(target()).toHaveLength(0)

  await userEvent.pointer('[/MouseLeft]')

  expect(document.activeElement).toBe(source())
  expect(current()).toBe('Parent')
})
