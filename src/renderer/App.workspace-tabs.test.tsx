// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { HISTORY_LIMIT } from '../application/editor-history'
import { setSelectionRange } from './editor-dom'
import { createAppHarness, settleApp } from './test/app-harness'
import { createRendererInputLock } from './renderer-input-lock'

async function openDeletedNodes(withImage = false, vimEnabled = true, extra = 0) {
  const child = {
    id: 'child',
    text: 'Child',
    children: [],
    ...(withImage ? { attachment: { id: 'photo', mimeType: 'image/png' as const, width: 40, height: 24 } } : {}),
  }
  const f = await createAppHarness({
    vimEnabled,
    document: {
      roots: [{ id: 'live', text: 'Live', children: [] }],
      trash: [
        { id: 'first', text: 'First match', children: [child] },
        { id: 'second', text: 'Second match', children: [] },
        ...Array.from({ length: extra }, (_, i) => ({ id: `extra-${i}`, text: `Extra ${i}`, children: [] })),
      ],
    },
  })
  f.store.openWorkspaceTab(0, 'trash')
  await settleApp()
  const keys = async (sequence: string) => {
    for (const key of sequence) {
      if (/[A-Z$]/u.test(key)) await f.press(document.activeElement as HTMLElement, 'Shift', { shiftKey: true })
      await f.press(document.activeElement as HTMLElement, key, { shiftKey: /[A-Z$]/u.test(key) })
    }
  }
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  return { ...f, keys }
}

const selectedRows = () =>
  Array.from(document.querySelectorAll('.read-only-outline .node-row-visual-selected'), (row) =>
    row.getAttribute('data-node-id'),
  )

const readOnlyMessage = 'Archived nodes are read-only'

// @requirement PRODUCT.md §27.3
// @requirement PRODUCT.md §27.6
it('returns to the same Archive child and character after an unrelated deletion in notes', async () => {
  const f = await openDeletedNodes()
  await f.keys('zaj0ll')
  const child = document.activeElement
  expect(child).toHaveAttribute('data-read-only-node', 'child')
  expect(child?.querySelector('.row-caret')).toHaveTextContent('i')

  await f.keys('gtddgt')

  expect(f.snapshot().document.trash?.[0]?.id).toBe('live')
  const caret = document.querySelector('.read-only-outline .row-caret')
  expect(caret?.closest('[data-read-only-node]')).toHaveAttribute('data-read-only-node', 'child')
  expect(caret).toHaveTextContent('i')
})

// @requirement PRODUCT.md §27.6
it('explains blocked Insert for five seconds from the last attempt without moving the caret', async () => {
  const f = await openDeletedNodes()
  await f.keys('l')
  const row = document.activeElement!
  const original = f.snapshot().document

  fireEvent.keyDown(row, { key: 'i' })

  expect(screen.getByText(readOnlyMessage)).toHaveRole('status')
  expect(screen.getByText(readOnlyMessage).closest('.status-bar')).not.toBeNull()
  expect(screen.getByText('NORMAL')).toBeVisible()
  expect(row).toHaveFocus()
  expect(row.querySelector('.row-caret')).toHaveTextContent('i')

  await act(async () => vi.advanceTimersByTimeAsync(4_000))
  fireEvent.keyDown(row, { key: 'a' })
  await act(async () => vi.advanceTimersByTimeAsync(4_999))

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  expect(f.snapshot().document).toBe(original)
})

it.each(['R', 'x', 'p', 'dw', 'ciw', 'df.', 'r.', 'gJ'])('explains the blocked edit %s', async (keys) => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document

  await f.keys(keys)

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(screen.getByText('NORMAL')).toBeVisible()
  expect(f.snapshot().document).toBe(original)
})

it('preserves both Visual selections on blocked edits and clears the message on tab change', async () => {
  const f = await openDeletedNodes()
  await f.keys('vld')

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(document.querySelector('.read-only-node .row-selection')).toHaveTextContent('Fi')

  await f.keys('vgt')
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  await f.keys('gt')
  await f.focus(document.querySelector<HTMLElement>('[data-read-only-node="first"]')!)
  await f.keys('Vj')
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  await f.keys('p')

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(selectedRows()).toEqual(['first', 'second'])
})

it('keeps unknown keys, motion arguments, yanks, folds and branch cuts silent', async () => {
  const f = await openDeletedNodes(false, true, 4)
  await f.keys('qfiyiwzaVjoy')
  await f.keys('dd.Vjd')

  expect(f.snapshot().document.trash).toHaveLength(2)
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
})

it('waits for a complete command and never runs undo for the u in guu', async () => {
  const f = await openDeletedNodes()
  await f.keys('ddgu')
  expect(screen.queryByText(readOnlyMessage)).toBeNull()

  await f.keys('u')

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(f.snapshot().document.trash).toHaveLength(1)
  await f.keys('ddia')
  expect(screen.getByText('Archive is empty')).toHaveFocus()
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
})

it('explains a blocked paste in standard editing without changing the selection', async () => {
  const f = await openDeletedNodes(false, false)
  const row = document.activeElement as HTMLElement
  await f.press(row, 'a', { metaKey: true })
  expect(screen.queryByText(readOnlyMessage)).toBeNull()

  await f.press(row, 'v', { metaKey: true })

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(row.querySelector('.row-selection')).toHaveTextContent('First match')
})

// @requirement PRODUCT.md §2.5
// @requirement PRODUCT.md §27.6
it.each([true, false])('only explains the active strikethrough shortcut with Vim enabled=%s', async (vimEnabled) => {
  const f = await openDeletedNodes(false, vimEnabled)
  const row = document.activeElement as HTMLElement
  const original = f.snapshot().document

  await f.press(row, 'Enter', { metaKey: true, shiftKey: true })
  expect(screen.queryByText(readOnlyMessage)).toBeNull()

  await f.press(row, 'Enter', { metaKey: true })
  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(f.snapshot().document).toBe(original)
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.23
it('selects deleted siblings with descendants and cuts the backward range in one step', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash

  await f.keys('zaVjo')

  expect(screen.getByText('VISUAL NODE')).toBeVisible()
  expect(selectedRows()).toEqual(['first', 'child', 'second'])
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')

  await f.keys('d')

  expect(screen.getByText('Archive is empty')).toHaveFocus()
  await f.keys('u')
  expect(f.snapshot().document.trash).toEqual(original)
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  await f.keys('gtp')
  expect(f.snapshot().document.roots.map((node) => node.text)).toEqual(['Live', 'First match', 'Second match'])
  expect(f.snapshot().document.trash).toEqual(original)
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.19
it('repeats dd in Archive and undoes each deletion separately', async () => {
  const f = await openDeletedNodes()
  await f.keys('dd')

  await f.keys('.')

  expect(screen.getByText('Archive is empty')).toHaveFocus()
  await f.keys('u')
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'second')
  expect(f.snapshot().document.trash).toHaveLength(1)
  await f.keys('u')
  expect(f.snapshot().document.trash).toHaveLength(2)
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.19
it('repeats the actual cut size, stops before a short range and preserves dot across yanks', async () => {
  const f = await openDeletedNodes(false, true, 5)
  await f.keys('Gk9ddggyy')
  const remaining = f.snapshot().document.trash

  await f.keys('101.')
  await f.press(document.activeElement as HTMLElement, '.', { repeat: true })

  expect(f.snapshot().document.trash).toBe(remaining)
  await f.keys('3.')
  expect(f.snapshot().document.trash?.map((node) => node.id)).toEqual(['extra-2'])
  await f.keys('u')
  expect(f.snapshot().document.trash).toEqual(remaining?.slice(2))
  await f.keys('gtp')
  expect(f.snapshot().document.roots.map((node) => node.text)).toEqual(['Live', 'Extra 0', 'Extra 1'])
})

it.each(['df.', 'ct.', 'di.', 'ca.', 'dg.', 'yf.'])('consumes the dot in %s without repeating a cut', async (keys) => {
  const f = await openDeletedNodes()
  await f.keys('dd')
  const original = f.snapshot().document

  await f.keys(keys)

  expect(f.snapshot().document).toBe(original)
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'second')
  await f.keys('.')
  expect(screen.getByText('Archive is empty')).toHaveFocus()
})

it('rejects unrelated repeats and text edits even after a prior cut', async () => {
  const f = await openDeletedNodes()
  await f.keys('ddgtxgt')
  const original = f.snapshot().document
  // jsdom allows focus in inert notes. The Electron case checks the actual tab handoff.
  await f.focus(document.querySelector<HTMLElement>('[data-read-only-node="second"]')!)

  await f.keys('.')
  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  await f.keys('xipVcsRpuU~><gJ.')

  expect(f.snapshot().document).toBe(original)
  expect(selectedRows()).toEqual(['second'])
  await f.keys('Vgt.')
  expect(f.snapshot().document.roots[0]?.text).toBe('ve')
})

it.each(['Vjx', 'VjD', 'VjX', 'dj', 'jdk'])('repeats a deleted sibling range after %s', async (keys) => {
  const f = await openDeletedNodes(false, true, 2)

  await f.keys(keys)

  expect(f.snapshot().document.trash?.map((node) => node.id)).toEqual(['extra-0', 'extra-1'])
  await f.keys('.')
  expect(screen.getByText('Archive is empty')).toHaveFocus()
  expect(f.clipboard.content).toBeUndefined()
})

// @requirement PRODUCT.md §20.2.23
// @requirement PRODUCT.md §20.2.25
it('restores reversed sibling endpoints and retains the selection through folds and Find cancellation', async () => {
  const f = await openDeletedNodes(false, true, 2)
  await f.keys('V2jo')
  await f.press(document.activeElement as HTMLElement, 'e', { metaKey: true })
  expect(selectedRows()).toEqual(['first', 'child', 'second', 'extra-0'])
  await f.keys('g')
  await f.press(document.activeElement as HTMLElement, 'Escape')
  expect(selectedRows()).toEqual([])

  await f.keys('Ggv')
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  await f.press(document.activeElement as HTMLElement, 'f', { metaKey: true })
  const search = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(search, { target: { value: 'Second' } })
  await settleApp()
  await f.press(search, 'Escape')
  await f.keys('gj')

  expect(selectedRows()).toEqual(['second', 'extra-0'])
  await f.keys('G')
  expect(selectedRows()).toEqual(['extra-0', 'extra-1'])
  await f.keys('ggY')
  expect(f.clipboard.content).toEqual({ kind: 'text', text: 'First match\n    Child\nSecond match\nExtra 0' })
  expect(selectedRows()).toEqual([])
})

it('keeps a clamped selection inside one branch and rejects its heading', async () => {
  const f = await openDeletedNodes()
  await f.press(document.activeElement as HTMLElement, 'Enter')
  await f.keys('2lVJKggGV')

  expect(document.querySelector('.read-only-node .row-caret')).toHaveTextContent('i')
  await f.keys('ddVdjj.')
  expect(selectedRows()).toEqual([])
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  expect(f.snapshot().document.trash).toHaveLength(2)
})

it('ends branch selection on a click or select all', async () => {
  const f = await openDeletedNodes()
  await f.keys('Vj')

  fireEvent.click(screen.getByText('First match'))
  await settleApp()
  expect(selectedRows()).toEqual([])
  await f.keys('V')
  await f.press(document.activeElement as HTMLElement, 'a', { metaKey: true })

  expect(selectedRows()).toEqual([])
  expect(document.querySelector('.read-only-node .row-selection')).toHaveTextContent('First match')
})

it.each([
  ['Vjy', 'First match', 'Second match'],
  ['jyk', 'First match', 'Second match'],
  ['2y1j', 'First match', 'Second match', 'Extra 0'],
])('puts ordered branches in notes after %s without changing the archive', async (keys, ...expected) => {
  const f = await openDeletedNodes(false, true, 2)
  const original = f.snapshot().document.trash

  await f.keys(keys + 'gtp')

  expect(f.snapshot().document.roots.map((node) => node.text)).toEqual(['Live', ...expected])
  expect(f.snapshot().document.trash).toBe(original)
})

it.each([
  ['v2ly', 'Fir'],
  ['llvlvgvy', 'rs'],
  ['yiw', 'First'],
  ['yf ', 'First '],
  ['wY', 'match'],
  ['wyge', 't m'],
])('shares deleted text copied with %s with the notes register', async (keys, text) => {
  const f = await openDeletedNodes()

  await f.keys(keys)

  expect(f.clipboard.content).toEqual({ kind: 'text', text })
  await f.keys('gtp')
  expect(f.snapshot().document.roots[0]?.text).toBe('L' + text + 'ive')
})

it('reports a refused text yank export without losing the register', async () => {
  const f = await openDeletedNodes()
  vi.spyOn(f.store, 'copyVimContent').mockRejectedValueOnce(new Error('Clipboard unavailable'))

  await f.keys('yiw')

  expect(f.snapshot().operationError).toBe('Clipboard unavailable')
  await f.keys('gtp')
  expect(f.snapshot().document.roots[0]?.text).toBe('LFirstive')
})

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
it('keeps the pin after the mode badge across notes and Archive', async () => {
  const f = await openDeletedNodes()
  const controls = () => Array.from(document.querySelectorAll('.status-controls .vim-mode, .always-on-top-toggle'))
  const pin = screen.getByRole('button', { name: 'Pin window on top' })

  expect(controls().at(-1)).toBe(pin)
  await f.keys('gt')
  expect(controls().at(-1)).toBe(pin)
  await f.keys('gt')
  expect(controls().at(-1)).toBe(pin)
})

// @requirement PRODUCT.md §27.6
it('drops a pending cut when keyboard focus leaves the deleted row and returns', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash
  const row = document.activeElement as HTMLElement
  await f.keys('d')

  await f.focus(screen.getByRole('button', { name: 'Pin window on top' }))
  await f.focus(row)
  await f.keys('d')

  expect(f.snapshot().document.trash).toBe(original)
})

// @requirement PRODUCT.md §27.6
it('drops a pending cut when the Archive breadcrumb changes level', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash
  await f.press(document.activeElement as HTMLElement, 'Enter')
  await f.keys('d')

  fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
  await settleApp()
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  await f.keys('d')

  expect(f.snapshot().document.trash).toBe(original)
  await f.keys('d')
  expect(f.snapshot().document.trash).toHaveLength(1)
})

// @requirement PRODUCT.md §27.6
it('drops a counted cut before Find Next selects another deleted branch', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash
  await f.keys('/')
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: 'match' } })
  await settleApp()
  await f.press(prompt, 'Enter')
  await f.keys('2d')

  await f.press(document.activeElement as HTMLElement, 'g', { metaKey: true })
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'second')
  await f.keys('d')

  expect(f.snapshot().document.trash).toBe(original)
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.6
// @requirement PRODUCT.md §20.2.26
it.each(['/', 'n', 'N', 'Cmd+E'])('keeps the visible Visual range in Archive after %s', async (key) => {
  const f = await openDeletedNodes()
  await f.keys('lvl')

  if (key === 'Cmd+E') await f.press(document.activeElement as HTMLElement, 'e', { metaKey: true })
  else await f.keys(key)

  expect(screen.queryByRole('textbox', { name: 'Search' })).toBeNull()
  if (key === 'Cmd+E') expect(screen.getByText('Child')).toBeVisible()
  expect(document.querySelector('.read-only-node .row-selection')).toHaveTextContent('ir')
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('VISUAL')
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.6
it.each(['gg', 'gd'])('ignores Normal navigation %s during a deleted row selection', async (keys) => {
  const f = await openDeletedNodes()
  if (keys === 'gg') await f.keys('j')
  await f.keys('vl')
  const row = document.activeElement
  const selection = () => document.querySelector('.read-only-node .row-selection')?.textContent
  const before = selection()

  await f.keys(keys)

  expect(document.activeElement).toBe(row)
  expect(selection()).toBe(before)
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('VISUAL')
})

// @requirement PRODUCT.md §27.6
it('drops a pending cut even when Find Next has no query to repeat', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash
  await f.keys('d')

  await f.press(document.activeElement as HTMLElement, 'g', { metaKey: true })
  await f.keys('d')

  expect(f.snapshot().document.trash).toBe(original)
})

// @requirement PRODUCT.md §27.6
it('keeps a Visual range through Find cancellation and ends it on a match', async () => {
  const f = await openDeletedNodes()
  const selection = () => document.querySelector('.read-only-node .row-selection')
  const search = () => screen.getByRole('textbox', { name: 'Search' })
  const find = async () => {
    await f.press(document.activeElement as HTMLElement, 'f', { metaKey: true })
    fireEvent.change(search(), { target: { value: 'Second' } })
    await settleApp()
  }
  await f.keys('lvl')
  expect(selection()).toHaveTextContent('ir')

  await find()
  await f.press(search(), 'Escape')
  await f.keys('l')

  expect(selection()).toHaveTextContent('irs')
  await find()
  await f.press(search(), 'Enter')

  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'second')
  expect(selection()).toBeNull()
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §27.6
it('selects the whole deleted row without entering Visual in standard editing', async () => {
  const f = await openDeletedNodes(false, false)
  const original = f.snapshot().document
  await f.keys('Vjdd.')

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(f.snapshot().document).toBe(original)
  expect(selectedRows()).toEqual([])

  await f.press(document.activeElement as HTMLElement, 'a', { metaKey: true })

  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('READ ONLY')
  expect(document.querySelector('.read-only-node .row-selection')).toHaveTextContent('First match')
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
  expect(screen.getByText('Archive is empty')).toHaveFocus()

  await f.keys('v')

  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('READ ONLY')
  await f.keys('yygtp')

  expect(f.snapshot().document.roots.map((node) => node.text)).toEqual(['Live', 'First match', 'Second match'])
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.28
it.each([true, false])('keeps live titles and flags out of Archive actions (empty: %s)', async (empty) => {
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

const searchTitles = (): (string | null)[] =>
  Array.from(
    screen.getByRole('listbox', { name: 'Search results' }).querySelectorAll('.recent-node-text'),
    (title) => title.textContent,
  )

async function searchFor(f: Awaited<ReturnType<typeof createAppHarness>>, query: string) {
  await f.press(document.activeElement as HTMLElement, ';', { metaKey: true })
  const input = screen.getByRole('searchbox', { name: 'Search query' })
  fireEvent.change(input, { target: { value: query } })
  await settleApp()

  return input
}

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.7
// @requirement PRODUCT.md §27.6
it.each([true, false])('searches deleted branches from Archive and opens a result there (Vim %s)', async (vim) => {
  const f = await openDeletedNodes(false, vim)

  // The term also matches the note `Live`, which Archive does not list.
  const input = await searchFor(f, 'i')

  expect(searchTitles()).toEqual(['Archive', 'First match', 'Child'])

  fireEvent.change(input, { target: { value: 'child' } })
  await settleApp()
  await f.press(input, 'Enter')
  await settleApp()

  // A leaf opens under its parent, inside Archive, and takes the focus.
  expect(screen.queryByRole('searchbox', { name: 'Search query' })).toBeNull()
  expect(screen.getByRole('region', { name: 'Archive' })).toBeInTheDocument()
  expect(document.querySelector('.read-only-outline .current-parent-input')).toHaveTextContent('First match')
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'child')
  expect(f.snapshot().location.selectedNodeId).toBe('live')

  // The caret goes to the first match in the deleted node's text (§20.14.7).
  await f.press(document.activeElement as HTMLElement, ';', { metaKey: true })
  const again = screen.getByRole('searchbox', { name: 'Search query' })
  fireEvent.change(again, { target: { value: 'ild' } })
  await settleApp()
  await f.press(again, 'Enter')
  await settleApp()

  const row = document.activeElement
  expect(row).toHaveAttribute('data-read-only-node', 'child')
  if (vim) expect(row?.querySelector('.row-caret')).toHaveTextContent('i')
  else expect(row).toHaveAttribute('data-read-only-cursor', '2')
})

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.7
it('searches only live notes from a notes tab and returns to the Archive row on Escape', async () => {
  const f = await openDeletedNodes()

  const archiveInput = await searchFor(f, 'live')

  expect(searchTitles()).toEqual([])

  await f.press(archiveInput, 'Escape')
  await settleApp()

  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')

  await f.keys('gt')
  await settleApp()
  await searchFor(f, 'match')

  expect(searchTitles()).toEqual([])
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
  expect(screen.getByText('Archive is empty')).toHaveFocus()

  await undo()
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  await f.keys('v')
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('VISUAL')
  await redo()
  expect(screen.getByText('Archive is empty')).toHaveFocus()
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('READ ONLY')
  await redo()
  expect(screen.getByText('Archive is empty')).toHaveFocus()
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
it('keeps a backward standard text selection when the click dismisses Archive Find', async () => {
  const f = await openDeletedNodes(false, false)
  const first = document.activeElement as HTMLElement
  await f.press(first, 'f', { metaKey: true })
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: 'match' } })
  await settleApp()
  await f.press(prompt, 'Enter')

  setSelectionRange(first, 5, 0)
  fireEvent.click(first)
  await settleApp()

  expect(screen.queryByRole('textbox', { name: 'Search' })).toBeNull()
  expect(first.querySelector('.row-selection')).toHaveTextContent('First')
  expect(first).toHaveAttribute('data-caret-end', 'start')
  expect(first).toHaveAttribute('data-read-only-cursor', '0')
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.26
it.each([false, true])('yanks the exact Archive word when dismissing Find (backward %s)', async (backward) => {
  const f = await openDeletedNodes()
  await f.keys('/')
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: 'match' } })
  await settleApp()
  await f.press(prompt, 'Enter')
  const first = document.activeElement as HTMLElement

  setSelectionRange(first, backward ? 5 : 0, backward ? 0 : 5)
  fireEvent.click(first)
  await settleApp()

  expect(first.querySelector('.row-selection')?.textContent).toBe('First')
  await f.keys('y')
  expect(f.clipboard.content).toEqual({ kind: 'text', text: 'First' })
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.26
it('dismisses Archive Find at the current caret before a pending repeat can jump', async () => {
  const f = await openDeletedNodes()
  await f.keys('/')
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: 'match' } })
  await settleApp()
  await f.press(prompt, 'Enter')
  const first = document.activeElement as HTMLElement
  expect(first).toHaveAttribute('data-read-only-node', 'first')
  expect(first.querySelector('.row-caret')).toHaveTextContent('m')
  fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))
  expect(screen.getByLabelText('Find in Archive')).toHaveTextContent('/match')

  fireEvent.keyDown(first, { key: 'n' })
  setSelectionRange(first, 6, 6)
  fireEvent.click(first)
  await settleApp()

  expect(screen.queryByLabelText('Find in Archive')).toBeNull()
  expect(document.querySelector('.read-only-outline .search-match')).toBeNull()
  expect(first).toHaveFocus()
  expect(first.querySelector('.row-caret')).toHaveTextContent('m')

  await f.keys('n')

  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'second')
  expect(screen.getByLabelText('Find in Archive')).toHaveTextContent('/match')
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
  expect(screen.getByLabelText('Find in Archive')).toHaveTextContent('/match')
  expect(document.querySelector('.search-count')?.textContent).toBe('1')

  await f.keys('n')

  expect(document.querySelector('.search-count')).toHaveTextContent('1 / 1')

  await f.keys('u')

  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  expect(screen.getByLabelText('Find in Archive')).toHaveTextContent('/match')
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
