// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { HISTORY_LIMIT } from '../application/editor-history'
import * as editorDom from './editor-dom'
import { createAppHarness, settleApp } from './test/app-harness'

type Harness = Awaited<ReturnType<typeof createAppHarness>>

const vimModeBadge = () => document.querySelector('.status-controls .vim-mode')

beforeEach(() => {
  // jsdom has no scrolling. The real Archive scroller is exercised in trash.spec.ts.
  vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)
})

/** Opens Archive in the main view as the user does from notes: through its Search destination. */
async function showArchive(f: Harness): Promise<void> {
  await f.press(document.activeElement as HTMLElement, 'f', { metaKey: true })
  const input = screen.getByRole('searchbox', { name: 'Search query' })
  fireEvent.change(input, { target: { value: 'archive' } })
  await settleApp()
  await f.press(input, 'Enter')
  await settleApp()
}

/** Leaves Archive through the house button of its location bar, which shows the notes Top level. */
async function showNotesRoot(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Top level' }))
  await settleApp()
}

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
  act(() => f.store.openArchive(0))
  await settleApp()
  const keys = async (sequence: string) => {
    for (const key of sequence) {
      if (/[A-Z$]/u.test(key)) await f.press(document.activeElement as HTMLElement, 'Shift', { shiftKey: true })
      await f.press(document.activeElement as HTMLElement, key, { shiftKey: /[A-Z$]/u.test(key) })
    }
  }
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  return { ...f, keys, toNotes: showNotesRoot, toArchive: () => showArchive(f) }
}

const selectedRows = () =>
  Array.from(document.querySelectorAll('.read-only-outline .node-row-visual-selected'), (row) =>
    row.getAttribute('data-node-id'),
  )

const readOnlyMessage = 'Archived nodes are read-only'

/** The row with a selected display line and the character that names the line. An image stop has no line. */
const selectedLine = (): [string | null, string | null] | undefined => {
  const row = document.querySelector('.read-only-outline [data-read-only-line]')
  return row ? [row.getAttribute('data-read-only-node'), row.getAttribute('data-read-only-line')] : undefined
}

/** Presses the text of a row at the given character, which jsdom cannot find from a point. */
async function pressText(text: string, offset: number): Promise<void> {
  const cell = vi.spyOn(editorDom, 'textCellAtPoint').mockReturnValue(offset)
  fireEvent.mouseDown(screen.getByText(text))
  await settleApp()
  cell.mockRestore()
}

// @requirement PRODUCT.md §27.6
it('returns to the same Archive child and line after an unrelated deletion in notes', async () => {
  const f = await openDeletedNodes()
  await f.keys('za')
  await pressText('Child', 2)
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'child')
  expect(selectedLine()).toEqual(['child', '2'])

  await f.toNotes()
  await f.keys('dd')
  await f.toArchive()

  expect(f.snapshot().document.trash?.[0]?.id).toBe('live')
  expect(selectedLine()).toEqual(['child', '2'])
})

// @requirement PRODUCT.md §27.6.1
it('draws no caret and no selection in a row, and keeps its text out of the native selection', async () => {
  const f = await openDeletedNodes()
  await pressText('First match', 3)
  const row = document.activeElement as HTMLElement

  await f.keys('vlwe$')
  await f.press(row, 'a', { metaKey: true })

  expect(selectedLine()).toEqual(['first', '3'])
  expect(row.innerHTML).toBe('First match')
  expect(document.getSelection()?.toString()).toBe('')
  expect(vimModeBadge()).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §27.6
it('explains blocked Insert for five seconds from the last attempt without moving the selected line', async () => {
  const f = await openDeletedNodes()
  await pressText('First match', 1)
  const row = document.activeElement!
  const original = f.snapshot().document

  fireEvent.keyDown(row, { key: 'i' })

  expect(screen.getByText(readOnlyMessage)).toHaveRole('status')
  expect(screen.getByText(readOnlyMessage).closest('.status-bar')).not.toBeNull()
  expect(screen.getByText('NORMAL')).toBeVisible()
  expect(row).toHaveFocus()
  expect(selectedLine()).toEqual(['first', '1'])

  await act(async () => vi.advanceTimersByTimeAsync(4_000))
  fireEvent.keyDown(row, { key: 'a' })
  await act(async () => vi.advanceTimersByTimeAsync(4_999))

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  expect(f.snapshot().document).toBe(original)
})

it.each(['x', 'p', 'dw', 'ciw', 'df.', 'r.'])('explains the blocked edit %s', async (keys) => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document

  await f.keys(keys)

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(screen.getByText('NORMAL')).toBeVisible()
  expect(f.snapshot().document).toBe(original)
})

it('preserves a branch selection on a blocked edit and clears the message on a view change', async () => {
  const f = await openDeletedNodes()
  await f.keys('x')

  expect(screen.getByText(readOnlyMessage)).toBeVisible()

  await f.toNotes()
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  await f.toArchive()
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

// @requirement PRODUCT.md §20.2.27
it('never runs undo or explains an edit for gu, and the u after it is a plain undo', async () => {
  const f = await openDeletedNodes()
  await f.keys('ddgu')
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  expect(f.snapshot().document.trash).toHaveLength(1)

  await f.keys('u')

  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  expect(f.snapshot().document.trash).toHaveLength(2)
  await f.keys('ddddia')
  expect(screen.getByText('Archive is empty')).toHaveFocus()
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
})

it('explains a blocked paste in standard editing, and Select All and Copy do nothing', async () => {
  const f = await openDeletedNodes(false, false)
  const row = document.activeElement as HTMLElement
  await f.press(row, 'a', { metaKey: true })
  await f.press(row, 'c', { metaKey: true })
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  expect(f.clipboard.content).toBeUndefined()

  await f.press(row, 'v', { metaKey: true })

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(selectedLine()).toEqual(['first', '0'])
  expect(row.innerHTML).toBe('First match')
  expect(document.getSelection()?.toString()).toBe('')
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §27.6.1
it('keeps Space from scrolling the list in standard editing, and Select All from the page on a control', async () => {
  await openDeletedNodes(false, false)
  const row = document.activeElement as HTMLElement
  const control = screen.getByRole('button', { name: 'Actions for First match' })

  const handled = [
    fireEvent.keyDown(row, { key: ' ' }),
    fireEvent.keyDown(row, { key: ' ', shiftKey: true }),
    fireEvent.keyDown(control, { key: 'a', code: 'KeyA', metaKey: true }),
  ]
  const left = fireEvent.keyDown(control, { key: 'a', code: 'KeyA' })

  // `fireEvent` returns false for a key whose default action was prevented.
  expect(handled).toEqual([false, false, false])
  expect(left).toBe(true)
  expect(screen.queryByText(readOnlyMessage)).toBeNull()
  expect(selectedLine()).toEqual(['first', '0'])
})

// @requirement PRODUCT.md §27.6.1
it('selects the row of a clicked hyperlink and opens it only with Cmd, as notes do', async () => {
  const url = 'https://example.com/page'
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'live', text: 'Live', children: [] }],
      trash: [
        { id: 'plain', text: 'Plain', children: [] },
        { id: 'linked', text: `See ${url}`, children: [] },
      ],
    },
  })
  act(() => f.store.openArchive(0))
  await settleApp()
  const link = screen.getByRole('link', { name: url })
  const open = vi.spyOn(window, 'open').mockReturnValue(null)

  fireEvent.mouseDown(link)
  await settleApp()
  const plain = fireEvent.click(link)
  const middle = fireEvent(link, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))

  // `fireEvent` returns false for a click whose own action, following the address, was prevented.
  expect([plain, middle]).toEqual([false, false])
  expect(open).not.toHaveBeenCalled()
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'linked')

  fireEvent.mouseDown(link, { metaKey: true })
  await settleApp()
  const withCommand = fireEvent.click(link, { metaKey: true })

  expect(withCommand).toBe(false)
  expect(open.mock.calls).toEqual([[url, '_blank', 'noopener,noreferrer']])
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'linked')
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
  await f.toNotes()
  await f.keys('p')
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
  await f.keys('GkVjdggyy')
  const remaining = f.snapshot().document.trash

  await f.press(document.activeElement as HTMLElement, '.', { repeat: true })

  expect(f.snapshot().document.trash).toBe(remaining)
  await f.keys('...')
  expect(f.snapshot().document.trash?.map((node) => node.id)).toEqual(['extra-2'])
  await f.keys('u')
  expect(f.snapshot().document.trash).toEqual(remaining?.slice(2))
  await f.toNotes()
  await f.keys('p')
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
  await f.keys('dd')
  await f.toNotes()
  await f.keys('x')
  await f.toArchive()
  const original = f.snapshot().document
  await f.focus(document.querySelector<HTMLElement>('[data-read-only-node="second"]')!)

  await f.keys('.')
  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  await f.keys('xipVcsRpuU~><gJ.')

  expect(f.snapshot().document).toBe(original)
  expect(selectedRows()).toEqual(['second'])
  await f.keys('V')
  await f.toNotes()
  await f.keys('.')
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
it('retains a reversed branch selection through folds and Search cancellation until Escape', async () => {
  const f = await openDeletedNodes(false, true, 2)
  await f.keys('Vjjo')
  await f.press(document.activeElement as HTMLElement, 'e', { metaKey: true })
  expect(selectedRows()).toEqual(['first', 'child', 'second', 'extra-0'])
  await f.keys('g')
  await f.press(document.activeElement as HTMLElement, 'Escape')
  expect(selectedRows()).toEqual([])

  await f.keys('Vjjo')
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  await f.press(await searchFor(f, 'Second'), 'Escape')
  await settleApp()
  await f.keys('j')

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
  await pressText('Child', 2)
  await f.keys('VJKggGV')

  expect(selectedLine()).toEqual(['child', '2'])
  await f.keys('ddVdjj.')
  expect(selectedRows()).toEqual([])
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  expect(f.snapshot().document.trash).toHaveLength(2)
})

it('ends branch selection on a press, and Select All and Copy leave it alone', async () => {
  const f = await openDeletedNodes()
  await f.keys('Vj')

  // The press alone selects: a drag or a secondary press is followed by no click.
  fireEvent.mouseDown(screen.getByText('First match'), { button: 2 })
  await settleApp()
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  expect(selectedRows()).toEqual([])
  expect(vimModeBadge()).toHaveTextContent('NORMAL')
  await f.keys('Vj')
  await f.press(document.activeElement as HTMLElement, 'a', { metaKey: true })
  await f.press(document.activeElement as HTMLElement, 'c', { metaKey: true })

  expect(selectedRows()).toEqual(['first', 'second'])
  expect(vimModeBadge()).toHaveTextContent('VISUAL NODE')
  expect(f.clipboard.content).toBeUndefined()
  expect(document.getSelection()?.toString()).toBe('')
})

it.each([
  ['Vjy', 'First match', 'Second match'],
  ['jyk', 'First match', 'Second match'],
  ['Vjjy', 'First match', 'Second match', 'Extra 0'],
])('puts ordered branches in notes after %s without changing the archive', async (keys, ...expected) => {
  const f = await openDeletedNodes(false, true, 2)
  const original = f.snapshot().document.trash

  await f.keys(keys)
  await f.toNotes()
  await f.keys('p')

  expect(f.snapshot().document.roots.map((node) => node.text)).toEqual(['Live', ...expected])
  expect(f.snapshot().document.trash).toBe(original)
})

// @requirement PRODUCT.md §27.6.1
it.each(['vlly', 'llvl', 'yiw', 'yf ', 'wY', 'y$'])(
  'copies no deleted text with %s, to the clipboard or to the notes register',
  async (keys) => {
    const f = await openDeletedNodes()
    const original = f.snapshot().document

    await f.keys(keys)

    expect(f.clipboard.content).toBeUndefined()
    expect(selectedLine()).toEqual(['first', '0'])
    expect(screen.queryByText(readOnlyMessage)).toBeNull()
    await f.toNotes()
    await f.keys('p')
    expect(f.snapshot().document).toBe(original)
  },
)

it('reports a refused branch yank export without losing the register', async () => {
  const f = await openDeletedNodes()
  vi.spyOn(f.store, 'copyVimContent').mockRejectedValueOnce(new Error('Clipboard unavailable'))

  await f.keys('jyy')

  expect(f.snapshot().operationError).toBe('Clipboard unavailable')
  await f.toNotes()
  await f.keys('p')
  expect(f.snapshot().document.roots.map((node) => node.text)).toEqual(['Live', 'Second match'])
})

// @requirement PRODUCT.md §17
it('releases a cut image when Visual delete replaces both Vim sources', async () => {
  const f = await openDeletedNodes(true)
  f.attachments.set('photo', new Uint8Array([1]))
  await f.keys('dd')
  await f.toNotes()
  await f.keys('Vd')

  for (let i = 0; i < HISTORY_LIMIT; i++) f.store.toggleStarNode()
  await f.store.flushPersistence()

  expect(f.attachments.has('photo')).toBe(false)
})

// @requirement PRODUCT.md §17
it.each([
  ['register', '', 'p'],
  ['repeat', 'puyy', '.'],
  ['Visual repeat', 'Vpu', '.'],
])('protects an image held only by the Vim %s after history eviction', async (_, notesKeys, put) => {
  const f = await openDeletedNodes(true)
  f.attachments.set('photo', new Uint8Array([1]))
  await f.keys('dd')
  await f.toNotes()
  await f.keys(notesKeys)
  expect(f.snapshot().document.roots.map((node) => node.id)).toEqual(['live'])

  for (let i = 0; i < HISTORY_LIMIT; i++) f.store.toggleStarNode()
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
it('keeps the same toolbar pin across notes and Archive', async () => {
  const f = await openDeletedNodes()
  const toolbarPin = () => document.querySelector('.window-pin .always-on-top-toggle')
  const pin = screen.getByRole('button', { name: 'Pin window on top' })

  expect(toolbarPin()).toBe(pin)
  await f.toNotes()
  expect(toolbarPin()).toBe(pin)
  await f.toArchive()
  expect(toolbarPin()).toBe(pin)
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
// @requirement PRODUCT.md §20.14
it('drops a pending cut when / opens Search from Archive, and returns to the row on Escape', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash
  await f.keys('d')

  await f.keys('/')

  const query = screen.getByRole('searchbox', { name: 'Search query' })
  expect(query).toHaveFocus()
  expect(query).toHaveValue('')

  await f.press(query, 'Escape')
  await settleApp()
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  await f.keys('d')

  expect(f.snapshot().document.trash).toBe(original)
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.14
it.each(['f/', 't/', 'n', 'N', 'Cmd+G', 'Shift+Cmd+G', 'Cmd+;', 'Shift+Cmd+F', 'Option+Cmd+F'])(
  'does not open Search in Archive on %s',
  async (key) => {
    const f = await openDeletedNodes()
    const press = (value: string, code: string, modifiers: KeyboardEventInit) =>
      f.press(document.activeElement as HTMLElement, value, { code, metaKey: true, ...modifiers })

    if (key === 'Cmd+G') await press('g', 'KeyG', {})
    else if (key === 'Shift+Cmd+G') await press('G', 'KeyG', { shiftKey: true })
    else if (key === 'Cmd+;') await press(';', 'Semicolon', {})
    else if (key === 'Shift+Cmd+F') await press('F', 'KeyF', { shiftKey: true })
    else if (key === 'Option+Cmd+F') await press('ƒ', 'KeyF', { altKey: true })
    else await f.keys(key)

    expect(screen.queryByRole('searchbox', { name: 'Search query' })).toBeNull()
    expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
    expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('NORMAL')
  },
)

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.6
// @requirement PRODUCT.md §20.14
it.each(['/', 'n', 'N'])('keeps the whole-node range in Archive after %s', async (key) => {
  const f = await openDeletedNodes()
  await f.keys('Vj')

  await f.keys(key)

  expect(screen.queryByRole('searchbox', { name: 'Search query' })).toBeNull()
  expect(selectedRows()).toEqual(['first', 'second'])
  expect(vimModeBadge()).toHaveTextContent('VISUAL NODE')
})

// Notes keep the same range in src/renderer/App.vim-navigation.test.tsx.
// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.6
it('keeps a whole-node range in Archive after Cmd+E', async () => {
  const f = await openDeletedNodes()
  await f.keys('Vjo')

  await f.press(document.activeElement as HTMLElement, 'e', { metaKey: true })

  expect(vimModeBadge()).toHaveTextContent('VISUAL NODE')
  expect(selectedRows()).toEqual(['first', 'child', 'second'])

  await f.press(document.activeElement as HTMLElement, 'e', { metaKey: true })

  expect(vimModeBadge()).toHaveTextContent('VISUAL NODE')
  expect(selectedRows()).toEqual(['first', 'second'])
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.6
it('does not open a branch with gd during a whole-node selection', async () => {
  const f = await openDeletedNodes()
  await f.keys('V')
  const row = document.activeElement

  await f.keys('gd')

  expect(document.activeElement).toBe(row)
  expect(document.querySelector('.read-only-outline .current-parent-input')).toBeNull()
  expect(selectedRows()).toEqual(['first'])
  expect(vimModeBadge()).toHaveTextContent('VISUAL NODE')
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.14
it('keeps a whole-node range through Search cancellation and ends it on an opened result', async () => {
  const f = await openDeletedNodes(false, true, 1)
  await f.keys('Vj')

  await f.press(await searchFor(f, 'Extra'), 'Escape')
  await settleApp()

  expect(selectedRows()).toEqual(['first', 'second'])
  await f.press(await searchFor(f, 'Extra'), 'Enter')
  await settleApp()

  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'extra-0')
  expect(selectedRows()).toEqual([])
  expect(vimModeBadge()).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §27.6.1
it('has no branch selection and no text selection in standard editing', async () => {
  const f = await openDeletedNodes(false, false)
  const original = f.snapshot().document
  await f.keys('Vjdd.')

  expect(screen.getByText(readOnlyMessage)).toBeVisible()
  expect(f.snapshot().document).toBe(original)
  expect(selectedRows()).toEqual([])

  await f.press(document.activeElement as HTMLElement, 'a', { metaKey: true })
  await f.press(document.activeElement as HTMLElement, 'ArrowRight', { shiftKey: true })

  expect(vimModeBadge()).toHaveTextContent('READ ONLY')
  expect(selectedLine()).toEqual(['first', '0'])
  expect(document.getSelection()?.toString()).toBe('')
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
it('copies deleted branches into notes without consuming their archive entries', async () => {
  const f = await openDeletedNodes()
  const original = f.snapshot().document.trash!

  await f.keys('yj')
  await f.toNotes()
  await f.keys('p')

  const { roots, trash } = f.snapshot().document
  expect(roots.map((node) => node.text)).toEqual(['Live', 'First match', 'Second match'])
  expect(roots[1]!.children[0]!.text).toBe('Child')
  expect(roots[1]!.id).not.toBe(original[0]!.id)
  expect(trash).toEqual(original)
})

// @requirement PRODUCT.md §27.6
it('keeps leaving Archive and the last cut available on the empty view', async () => {
  const f = await openDeletedNodes()
  await f.keys('dj')
  expect(screen.getByText('Archive is empty')).toHaveFocus()

  await f.keys('v')

  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('READ ONLY')
  await f.keys('yy')
  await f.press(document.activeElement as HTMLElement, ',', { metaKey: true })
  expect(f.store.isArchiveOpen()).toBe(false)
  await f.keys('p')

  expect(f.snapshot().document.roots.map((node) => node.text)).toEqual(['Live', 'First match', 'Second match'])
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.28
it.each([true, false])('keeps live titles and flags out of Archive actions (empty: %s)', async (empty) => {
  const f = await createAppHarness({
    vimEnabled: !empty,
    document: {
      roots: [{ id: 'live', text: 'Private title', starred: true, children: [] }],
      ...(empty ? {} : { trash: [{ id: 'old', text: 'Deleted branch', children: [] }] }),
    },
  })
  act(() => f.store.openArchive(0))
  await settleApp()

  await f.press(document.activeElement as HTMLElement, 'P', { metaKey: true, shiftKey: true })

  const panel = screen.getByRole('listbox', { name: 'Application commands' })
  expect(panel).not.toHaveTextContent('Private title')
  expect(panel).not.toHaveTextContent('Node actions')
  expect(panel.querySelector('#command-toggle-star-node .command-state')).toBeEmptyDOMElement()
  expect(panel.querySelector('#command-toggle-star-node')).toHaveAttribute('aria-disabled', 'true')
  expect(panel.querySelector('#command-toggle-mark-node')).toBeNull()
})

const searchTitles = (): (string | null)[] =>
  Array.from(
    screen.getByRole('listbox', { name: 'Search results' }).querySelectorAll('.recent-node-text'),
    (title) => title.textContent,
  )

async function searchFor(f: Awaited<ReturnType<typeof createAppHarness>>, query: string) {
  await f.press(document.activeElement as HTMLElement, 'f', { metaKey: true })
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

  // Both nodes contain the term only inside a word; the shorter `Child` leads (§20.14.3).
  expect(searchTitles()).toEqual(['Archive', 'Child', 'First match'])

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

  // The line of the first match in the deleted node's text is selected (§20.14.7).
  await f.keys(vim ? '/' : '')
  if (!vim) await f.press(document.activeElement as HTMLElement, 'f', { metaKey: true })
  const again = screen.getByRole('searchbox', { name: 'Search query' })
  fireEvent.change(again, { target: { value: 'ild' } })
  await settleApp()
  await f.press(again, 'Enter')
  await settleApp()

  const row = document.activeElement
  expect(row).toHaveAttribute('data-read-only-node', 'child')
  expect(selectedLine()).toEqual(['child', '2'])
})

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.7
it('searches only live notes from the notes and returns to the Archive row on Escape', async () => {
  const f = await openDeletedNodes()

  const archiveInput = await searchFor(f, 'live')

  expect(searchTitles()).toEqual([])

  await f.press(archiveInput, 'Escape')
  await settleApp()

  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')

  await f.toNotes()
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
  await f.toNotes()
  await f.keys('p')

  expect(f.snapshot().document.roots[1]?.text).toBe(level === 'child' ? 'Child' : 'First match')
  expect(f.snapshot().document.trash).toEqual(original)
})

// @requirement PRODUCT.md §27.6
it('keeps the empty outline and the restored selection through standard undo and redo', async () => {
  const f = await openDeletedNodes()
  const undo = () => f.press(document.activeElement as HTMLElement, 'z', { metaKey: true })
  const redo = () => f.press(document.activeElement as HTMLElement, 'z', { metaKey: true, shiftKey: true })
  await f.keys('dj')
  expect(screen.getByText('Archive is empty')).toHaveFocus()

  await undo()
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')
  await f.keys('V')
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('VISUAL NODE')
  await redo()
  expect(screen.getByText('Archive is empty')).toHaveFocus()
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('READ ONLY')
  await redo()
  expect(screen.getByText('Archive is empty')).toHaveFocus()
  await f.keys('u')
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'first')

  await f.keys('Vj')
  await undo()
  expect(document.querySelector('.status-controls .vim-mode')).toHaveTextContent('NORMAL')
  expect(selectedRows()).toEqual([])
})

// @requirement PRODUCT.md §27.6
it('keeps notes shown when undoing an Archive cut from the notes', async () => {
  const f = await openDeletedNodes()
  await f.keys('dd')
  await f.toNotes()

  await f.keys('u')

  expect(f.snapshot().document.trash).toHaveLength(2)
  expect(f.store.isArchiveOpen()).toBe(false)
  expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveFocus()
})

// @requirement PRODUCT.md §27.6
it('leaves Archive and shows an undone notes deletion in the notes', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'a', text: 'Alpha', children: [] },
        { id: 'b', text: 'Beta', children: [] },
      ],
    },
  })
  await f.press(document.activeElement as HTMLElement, 'd')
  await f.press(document.activeElement as HTMLElement, 'd')
  expect(f.snapshot().document.trash?.map((node) => node.id)).toEqual(['a'])
  act(() => f.store.openArchive(0))
  await settleApp()
  expect(screen.getByRole('region', { name: 'Archive' })).toBeInTheDocument()

  await f.press(document.activeElement as HTMLElement, 'u')

  expect(f.store.isArchiveOpen()).toBe(false)
  expect(screen.queryByRole('region', { name: 'Archive' })).toBeNull()
  expect(f.snapshot().document.roots.map((node) => node.id)).toEqual(['a', 'b'])
  expect(document.activeElement?.closest('.node-row')).toHaveAttribute('data-node-id', 'a')
})

// @requirement PRODUCT.md §20.7
// @requirement PRODUCT.md §27.6
it.each(['Search', 'command panel'] as const)('finishes Vim Insert before opening Archive from %s', async (path) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })
  const activeInput = () => document.activeElement as HTMLElement
  await f.press(activeInput(), 'i')
  await f.input(activeInput(), 'XAlpha', 1)

  expect(vimModeBadge()).toHaveTextContent('INSERT')

  if (path === 'Search') await showArchive(f)
  else {
    await f.press(activeInput(), 'P', { metaKey: true, shiftKey: true })
    const command = screen.getByRole('combobox', { name: 'Command' })
    fireEvent.change(command, { target: { value: 'show-archive' } })
    await settleApp()
    await f.press(command, 'Enter')
    await settleApp()
  }

  expect(f.store.isArchiveOpen()).toBe(true)
  expect(f.node('a').text).toBe('XAlpha')

  await showNotesRoot()

  expect(vimModeBadge()).toHaveTextContent('NORMAL')
  expect(f.node('a').text).toBe('XAlpha')
})

/** Notes with a place below the top level, and one deleted branch with a child. */
async function openArchiveFromPlace(vimEnabled = true) {
  const f = await createAppHarness({
    vimEnabled,
    document: {
      roots: [
        {
          id: 'project',
          text: 'Project',
          children: [
            { id: 'task', text: 'Task', children: [] },
            { id: 'next', text: 'Next', children: [] },
          ],
        },
      ],
      trash: [{ id: 'old', text: 'Old branch', children: [{ id: 'old-child', text: 'Old child', children: [] }] }],
    },
    location: { currentParentId: 'project', selectedNodeId: 'next' },
  })
  await showArchive(f)
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'old')
  return f
}

// @requirement PRODUCT.md §27.6
it.each([
  ['Cmd+,', { key: ',', metaKey: true }],
  ['Ctrl+o', { key: 'o', ctrlKey: true }],
] as const)("returns with %s from Archive's top list to the notes place it was opened from", async (_, key) => {
  const f = await openArchiveFromPlace()

  await f.press(document.activeElement as HTMLElement, key.key, key)

  expect(f.store.isArchiveOpen()).toBe(false)
  expect(f.snapshot().location).toEqual({ currentParentId: 'project', selectedNodeId: 'next' })
  expect(document.activeElement?.closest('.node-row')).toHaveAttribute('data-node-id', 'next')
})

// @requirement PRODUCT.md §27.6
it('goes up within Archive with Cmd+, inside a deleted branch', async () => {
  const f = await openArchiveFromPlace()
  await f.press(document.activeElement as HTMLElement, 'Enter')
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'old-child')

  await f.press(document.activeElement as HTMLElement, ',', { metaKey: true })

  expect(f.store.isArchiveOpen()).toBe(true)
  expect(document.activeElement).toHaveAttribute('data-read-only-node', 'old')
})

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §27.6
it('shows the notes Top level from Archive with the house button', async () => {
  const f = await openArchiveFromPlace(false)

  await showNotesRoot()

  expect(f.store.isArchiveOpen()).toBe(false)
  expect(f.snapshot().location).toEqual({ currentParentId: null, selectedNodeId: 'project' })
  expect(document.activeElement?.closest('.node-row')).toHaveAttribute('data-node-id', 'project')
})

// @requirement PRODUCT.md §27
it.each([false, true])('does nothing on Cmd+W, also in Vim Insert (Vim %s)', async (vimEnabled) => {
  const f = await createAppHarness({
    vimEnabled,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })
  const input = document.activeElement as HTMLElement
  if (vimEnabled) await f.press(input, 'i')
  const before = f.snapshot()

  const handled = !fireEvent.keyDown(input, { key: 'w', code: 'KeyW', metaKey: true })
  await settleApp()

  expect(handled).toBe(true)
  expect(f.snapshot().document).toBe(before.document)
  expect(f.snapshot().location).toEqual(before.location)
  expect(document.activeElement).toBe(input)
  if (vimEnabled) expect(vimModeBadge()).toHaveTextContent('INSERT')
})

// @requirement PRODUCT.md §27
it.each(['notes', 'Archive'] as const)('leaves Vim gt and gT unbound in %s', async (view) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'a', text: 'Alpha', children: [] },
        { id: 'b', text: 'Beta', children: [] },
      ],
      trash: [{ id: 'old', text: 'Old', children: [] }],
    },
  })
  if (view === 'Archive') await showArchive(f)
  const focused = document.activeElement as HTMLElement
  const before = f.snapshot()

  await f.press(focused, 'g')
  await f.press(focused, 't')
  await f.press(focused, 'g')
  await f.press(focused, 'Shift', { shiftKey: true })
  await f.press(focused, 'T', { shiftKey: true })

  expect(f.store.isArchiveOpen()).toBe(view === 'Archive')
  expect(f.snapshot().document).toBe(before.document)
  expect(f.snapshot().location).toEqual(before.location)
  expect(document.activeElement).toBe(focused)
  expect(vimModeBadge()).toHaveTextContent('NORMAL')
})
