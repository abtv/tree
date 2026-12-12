// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { HISTORY_LIMIT } from '../application/editor-history'
import { createAppHarness, settleApp } from './test/app-harness'
import { createRendererInputLock } from './renderer-input-lock'

async function openDeletedNodes(withImage = false) {
  const child = {
    id: 'child',
    text: 'Child',
    children: [],
    ...(withImage ? { attachment: { id: 'photo', mimeType: 'image/png' as const, width: 40, height: 24 } } : {}),
  }
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'live', text: 'Live', children: [] }],
      trash: [
        { id: 'first', text: 'First match', children: [child] },
        { id: 'second', text: 'Second match', children: [] },
      ],
    },
  })
  f.store.openWorkspaceTab(0, 'trash')
  await settleApp()
  const keys = async (sequence: string) => {
    for (const key of sequence) await f.press(document.activeElement as HTMLElement, key)
  }
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  return { ...f, keys }
}

// @requirement PRODUCT.md §17
it('releases a cut image when Visual delete replaces both Vim sources', async () => {
  const f = await openDeletedNodes(true)
  f.attachments.set('photo', new Uint8Array([1]))
  await f.keys('ddgtVd')

  for (let i = 0; i < HISTORY_LIMIT; i++) f.store.toggleMarkNode()
  await f.store.flushPersistence()

  expect(f.attachments.has('photo')).toBe(false)
})

// @requirement PRODUCT.md §17
it.each([
  ['register', 'ddgt', 'p'],
  ['repeat', 'ddgtpuyy', '.'],
  ['Visual repeat', 'ddgtVpu', '.'],
])('protects an image held only by the Vim %s after history eviction', async (_, setup, put) => {
  const f = await openDeletedNodes(true)
  f.attachments.set('photo', new Uint8Array([1]))
  await f.keys(setup)
  expect(f.snapshot().document.roots.map((node) => node.id)).toEqual(['live'])

  for (let i = 0; i < HISTORY_LIMIT; i++) f.store.toggleMarkNode()
  f.attachments.set('unreferenced', new Uint8Array([2]))
  await f.store.flushPersistence()
  await settleApp()

  expect([...f.attachments.keys()]).toEqual(['photo'])
  await f.keys(put)
  expect(f.node().children[0]?.attachment?.id).toBe('photo')

  // Undo the put, replace the register and repeat, then trigger cleanup without restoring the image.
  await f.keys('uyyx')
  f.store.undo()
  await f.store.flushPersistence()

  expect(f.attachments.has('photo')).toBe(false)
})

// @requirement PRODUCT.md §27.6
it('requires two distinct d presses to cut and ignores repeats of either press', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash!
  const repeat = () => f.press(document.activeElement as HTMLElement, 'd', { repeat: true })

  await f.keys('d')
  await repeat()
  await repeat()

  expect(f.snapshot().document.trash).toBe(original)

  await f.keys('d')
  await repeat()
  await repeat()

  expect(f.snapshot().document.trash).toEqual(original.slice(1))
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'second')
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.21
it('copies counted deleted branches into notes without consuming their archive entries', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash!

  await f.keys('9yygtp')

  const { roots, trash } = f.snapshot().document
  expect(roots.map((node) => node.text)).toEqual(['Live', 'First match', 'Second match'])
  expect(roots[1]!.children[0]!.text).toBe('Child')
  expect(roots[1]!.id).not.toBe(original[0]!.id)
  expect(trash).toEqual(original)
})

// @requirement PRODUCT.md §27.6
it('keeps tab switching and the last cut available on the empty view', async () => {
  const f = await openDeletedNodes()
  await f.keys('2dd')
  expect(screen.getByText('No deleted nodes')).toHaveFocus()

  await f.keys('v')

  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('READ ONLY')
  await f.keys('yygtp')

  expect(f.snapshot().document.roots.map((node) => node.text)).toEqual(['Live', 'First match', 'Second match'])
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.28
it.each([true, false])('keeps live titles and flags out of Deleted Nodes actions (empty: %s)', async (empty) => {
  const f = await createAppHarness({
    vimEnabled: !empty,
    document: {
      roots: [{ id: 'live', text: 'Private title', marked: true, children: [] }],
      ...(empty ? {} : { trash: [{ id: 'old', text: 'Deleted branch', children: [] }] }),
    },
  })
  f.store.openWorkspaceTab(0, 'trash')
  await settleApp()

  await f.press(document.activeElement as HTMLElement, 'P', { metaKey: true, shiftKey: true })

  const panel = screen.getByRole('listbox', { name: 'Application commands' })
  expect(panel).not.toHaveTextContent('Private title')
  expect(panel).toHaveTextContent('Node actions')
  expect(panel).not.toHaveTextContent('Remove mark')
  for (const name of ['toggle-star-node', 'toggle-mark-node', 'toggle-keyword']) {
    expect(panel.querySelector('#command-' + name)).toHaveAttribute('aria-disabled', 'true')
  }
})

// @requirement PRODUCT.md §27.6
it.each(['root', 'child'])('keeps an undone archive cut when putting a %s in notes', async (level) => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash
  if (level === 'child') await f.press(document.activeElement as HTMLElement, 'Enter')

  await f.keys('ddu')

  expect(document.activeElement).toHaveAttribute('data-read-only-node', level === 'child' ? 'child' : 'first')
  await f.keys('gtp')

  expect(f.snapshot().document.roots[1]?.text).toBe(level === 'child' ? 'Child' : 'First match')
  expect(f.snapshot().document.trash).toEqual(original)
})

// @requirement PRODUCT.md §27.6
it('keeps the empty outline and the restored selection through standard undo and redo', async () => {
  const f = await openDeletedNodes()
  const undo = () => f.press(document.activeElement as HTMLElement, 'z', { metaKey: true })
  const redo = () => f.press(document.activeElement as HTMLElement, 'z', { metaKey: true, shiftKey: true })
  await f.keys('2dd')
  expect(screen.getByText('No deleted nodes')).toHaveFocus()

  await undo()
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  await f.keys('v')
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('VISUAL')
  await redo()
  expect(screen.getByText('No deleted nodes')).toHaveFocus()
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('READ ONLY')
  await redo()
  expect(screen.getByText('No deleted nodes')).toHaveFocus()
  await f.keys('u')
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')

  await f.keys('vl')
  await undo()
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §27.6
it('keeps notes active when undoing a cut from the notes tab', async () => {
  const f = await openDeletedNodes()
  await f.keys('ddgtu')

  expect(f.snapshot().document.trash).toHaveLength(2)
  expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveFocus()
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.26
it('recounts Find without dismissing it when dd removes the first deleted root', async () => {
  const f = await openDeletedNodes()
  await f.keys('/')
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: 'match' } })
  await settleApp()
  await f.press(prompt, 'Enter')
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  expect(document.querySelector('.search-count')).toHaveTextContent('1 / 2')

  await f.keys('dd')

  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'second')
  expect(screen.getByLabelText('Find in Deleted Nodes')).toHaveTextContent('/match')
  expect(document.querySelector('.search-count')?.textContent).toBe('1')

  await f.keys('n')

  expect(document.querySelector('.search-count')).toHaveTextContent('1 / 1')

  await f.keys('u')

  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  expect(screen.getByLabelText('Find in Deleted Nodes')).toHaveTextContent('/match')
  expect(document.querySelector('.search-count')?.textContent).toBe('2')
})

// @requirement PRODUCT.md §27.3
it.each([true, false])(
  'closes Find only on actual activation after a paste (withdraw choice: %s)',
  async (withdraw) => {
    const f = await createAppHarness({
      vimEnabled: false,
      document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
    })
    f.store.openWorkspaceTab(0)
    await settleApp()
    let finish!: (value: { kind: 'text'; text: string }) => void
    const clipboard = new Promise<{ kind: 'text'; text: string }>((resolve) => {
      finish = resolve
    })
    const paste = f.store.paste('a', 0, () => clipboard)
    const key = (value: string, code: string) =>
      f.press(document.activeElement as HTMLElement, value, { code, metaKey: true })

    await key('1', 'Digit1')
    await key('f', 'KeyF')
    if (withdraw) await key('2', 'Digit2')
    expect(f.store.search.session.getSnapshot().visible).toBe(true)
    finish({ kind: 'text', text: '' })
    await paste
    await settleApp()

    expect(f.store.getWorkspaceTabs().active).toBe(withdraw ? 1 : 0)
    expect(f.store.search.session.getSnapshot().visible).toBe(withdraw)
  },
)

// @requirement PRODUCT.md §27.2
it.each(['shortcut', 'pointer'] as const)('finishes Vim Insert before changing tabs through the %s', async (path) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })
  const activeInput = () => document.activeElement as HTMLElement
  f.store.openWorkspaceTab(0)
  await settleApp()
  const mode = screen.getByLabelText('Vim mode')
  await f.press(activeInput(), 'i')
  await f.input(activeInput(), 'XAlpha', 1)

  expect(mode).toHaveTextContent('INSERT')

  if (path === 'shortcut') await f.press(activeInput(), '1', { metaKey: true, code: 'Digit1' })
  else {
    // jsdom does not implement pointer capture; the tab list captures the pointer after selecting.
    screen.getByRole('tablist').setPointerCapture = () => undefined
    fireEvent.pointerDown(screen.getAllByRole('tab')[0]!, { button: 0, pointerId: 1 })
    await settleApp()
  }

  expect(f.store.getWorkspaceTabs().active).toBe(0)
  expect(mode).toHaveTextContent('NORMAL')
  expect(f.node('a').text).toBe('XAlpha')
})

// @requirement PRODUCT.md §27.4
it('hides and shows the tab column with Ctrl+Cmd+S, keeping Vim Insert and the hidden column for a new tab', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })
  const activeInput = () => document.activeElement as HTMLElement
  const sidebar = { metaKey: true, ctrlKey: true, code: 'KeyS' }
  f.store.openWorkspaceTab(0)
  await settleApp()
  const mode = screen.getByLabelText('Vim mode')
  await f.press(activeInput(), 'i')

  await f.press(activeInput(), 's', sidebar)

  expect(screen.queryByRole('tablist')).toBeNull()
  expect(mode).toHaveTextContent('INSERT')

  f.store.openWorkspaceTab(0)
  await settleApp()

  expect(screen.queryByRole('tablist')).toBeNull()

  await f.press(activeInput(), 's', sidebar)

  expect(screen.getAllByRole('tab')).toHaveLength(3)
  expect(f.store.isTabColumnHidden()).toBe(false)
})

// @requirement PRODUCT.md §16
// @requirement PRODUCT.md §26
it('keeps the active tab while quit or an update holds the input lock', async () => {
  // As in main.tsx, the lock exists before App renders, and App's own listeners register after it.
  const lockInput = createRendererInputLock(document.createElement('div'))
  const f = await createAppHarness({
    vimEnabled: false,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })
  f.store.openWorkspaceTab(0)
  await settleApp()
  const input = document.activeElement as HTMLElement
  const release = lockInput()

  for (const shortcut of [
    { key: '1', metaKey: true, code: 'Digit1' },
    { key: 'Tab', ctrlKey: true, code: 'Tab' },
    { key: 'w', metaKey: true, code: 'KeyW' },
  ])
    await f.press(input, shortcut.key, shortcut)

  expect(f.store.getWorkspaceTabs()).toMatchObject({ active: 1 })
  expect(f.store.getWorkspaceTabs().tabs).toHaveLength(2)

  release()
  await f.press(input, '1', { metaKey: true, code: 'Digit1' })

  expect(f.store.getWorkspaceTabs().active).toBe(0)
})
