// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import { createAppHarness, settleApp } from './test/app-harness'

// Real App and store coverage for structural editing rules: the Tab structure state matrix, Cmd+Backspace deletion
// and Backspace on empty nodes. The Electron specs keep the native keys: tab-structure.spec.ts the trusted Tab in
// standard editing, Replace mode and on an image caret; inline-expansion.spec.ts native Cmd+Backspace and Backspace on
// an empty row; empty-node.spec.ts native Backspace at a row start.
type Harness = Awaited<ReturnType<typeof createAppHarness>>
type VimState = 'normal' | 'insert' | 'replace' | 'visual' | 'visual-node'
type State = 'standard' | VimState

const STATES: readonly State[] = ['standard', 'normal', 'insert', 'replace', 'visual', 'visual-node']
const MODE_LABEL: Record<VimState, string> = {
  normal: 'NORMAL',
  insert: 'INSERT',
  replace: 'REPLACE',
  visual: 'VISUAL',
  'visual-node': 'VISUAL NODE',
}

const leaf = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
const row = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`.node-row[data-node-id="${id}"]`)
const inputOf = (id: string): HTMLTextAreaElement => row(id)!.querySelector<HTMLTextAreaElement>('.node-input')!
const depthOf = (id: string): string | undefined => row(id)?.dataset['depth']
const heading = (): HTMLElement | null => screen.queryByRole('textbox', { name: 'Current parent' })
const focused = (): HTMLElement => document.activeElement as HTMLElement
const mode = (): string | null => screen.queryByLabelText('Vim mode')?.textContent ?? null
const rowTexts = (): string[] =>
  screen.queryAllByRole('textbox', { name: /^Node \d+$/u }).map((input) => (input as HTMLTextAreaElement).value)

async function select(f: Harness, input: HTMLTextAreaElement, start: number, end: number): Promise<void> {
  await f.focus(input)
  act(() => input.setSelectionRange(start, end))
  fireEvent.select(input)
  await settleApp()
}

/** Puts the focused node `id` into `state` with the caret at `caret`; standard editing selects characters 1–3. */
async function enterState(f: Harness, state: State, id: string, caret: number): Promise<void> {
  if (state === 'standard') return select(f, inputOf(id), 1, 3)
  await f.focus(inputOf(id), caret)
  if (state === 'insert') await f.press(focused(), 'i')
  if (state === 'replace') {
    await f.press(focused(), 'R')
    await f.press(focused(), 'x')
  }
  if (state === 'visual') await f.press(focused(), 'v')
  if (state === 'visual-node') {
    await f.press(focused(), 'V')
    await f.press(focused(), 'j')
  }
}

const undo = (f: Harness): Promise<void> => f.press(focused(), 'z', { metaKey: true })

// @requirement PRODUCT.md §20.2.24
describe('Tab structure state matrix', () => {
  // @requirement PRODUCT.md §20.2.19
  it.each([false, true])('stops counted Insert only on a successful shift (outdent %s)', async (outdent) => {
    const f = await createAppHarness({
      vimEnabled: true,
      document: { roots: [leaf('a', 'Alpha'), leaf('b', 'Bravo')] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    await f.focus(inputOf('b'), 0)
    if (outdent) await f.press(focused(), 'Tab')
    await f.press(focused(), '3')
    await f.press(focused(), 'i')
    await f.input(focused(), 'XBravo', 1)

    await f.press(focused(), 'Tab', { shiftKey: outdent })

    expect(inputOf('b')).toHaveFocus()
    expect(f.selection(inputOf('b'))).toEqual({ start: 1, end: 1 })
    expect(mode()).toBe('INSERT')
    expect(depthOf('b')).toBe(outdent ? '0' : '1')

    await f.press(focused(), 'Escape')

    expect(f.node('b').text).toBe('XBravo')

    await f.press(focused(), 'u')

    expect(depthOf('b')).toBe(outdent ? '1' : '0')
    expect(f.node('b').text).toBe('XBravo')

    await f.press(focused(), '.')

    expect(depthOf('b')).toBe(outdent ? '0' : '1')
    expect(f.node('b').text).toBe('XBravo')
  })

  it('repeats the shift after Tab interrupts a structural Insert', async () => {
    const f = await createAppHarness({
      vimEnabled: true,
      document: { roots: [leaf('a', 'Alpha'), leaf('b', 'Bravo')] },
    })
    await f.focus(inputOf('a'), 0)
    await f.press(focused(), 'o')
    await f.input(focused(), 'Opened', 6)
    const id = f.snapshot().location.selectedNodeId

    await f.press(focused(), 'Tab')
    await f.press(focused(), 'Escape')
    await f.press(focused(), 'u')

    expect(depthOf(id)).toBe('0')
    expect(f.node(id).text).toBe('Opened')

    await f.press(focused(), '.')

    expect(depthOf(id)).toBe('1')
    expect(rowTexts()).toEqual(['Alpha', 'Opened', 'Bravo'])
  })

  it.each([false, true])('keeps counted Insert on a refused first-root shift (outdent %s)', async (outdent) => {
    const f = await createAppHarness({ vimEnabled: true, document: { roots: [leaf('a', 'Alpha')] } })
    await f.focus(inputOf('a'), 0)
    await f.press(focused(), '3')
    await f.press(focused(), 'i')
    await f.input(focused(), 'XAlpha', 1)

    await f.press(focused(), 'Tab', { shiftKey: outdent })
    await f.press(focused(), 'Escape')

    expect(f.node('a').text).toBe('XXXAlpha')
    expect(depthOf('a')).toBe('0')
  })

  it.each(STATES)(
    'indents and outdents the focused node in %s while keeping its mode, focus, selection and history',
    async (state) => {
      const f = await createAppHarness({
        vimEnabled: state !== 'standard',
        document: { roots: [leaf('a', 'Alpha'), leaf('b', 'Bravo'), leaf('c', 'Charlie')] },
        location: { currentParentId: null, selectedNodeId: 'b' },
      })
      await enterState(f, state, 'b', 2)
      // An unfinished Normal-mode count must not survive the move.
      if (state === 'normal') await f.press(focused(), '2')
      const focusId = state === 'visual-node' ? 'c' : 'b'
      const selection = f.selection(inputOf('b'))

      expect(inputOf('b')).toHaveValue(state === 'replace' ? 'Brxvo' : 'Bravo')
      // A scripted focus leaves the Normal caret collapsed here; the first motion draws its block.
      if (state !== 'visual-node' && state !== 'replace')
        expect(selection).toEqual(
          state === 'standard' ? { start: 1, end: 3 } : { start: 2, end: state === 'visual' ? 3 : 2 },
        )

      await f.press(focused(), 'Tab')

      expect(f.node('a').children.map(({ id }) => id)).toEqual(state === 'visual-node' ? ['b', 'c'] : ['b'])
      expect(depthOf('b')).toBe('1')
      expect(depthOf('c')).toBe(state === 'visual-node' ? '1' : '0')
      expect(inputOf(focusId)).toHaveFocus()
      if (state !== 'visual-node') expect(f.selection(inputOf('b'))).toEqual(selection)
      expect(mode()).toBe(state === 'standard' ? null : MODE_LABEL[state])

      // The text edit after the move continues at the kept caret: a new Replace session, or Insert text.
      if (state === 'replace') await f.press(focused(), 'y')
      if (state === 'insert') await f.input(focused(), 'Br!avo', 3)
      if (state === 'standard') await f.input(focused(), 'Bravo!', 6)
      if (state === 'normal') await f.press(focused(), 'l')

      const edited =
        state === 'standard' ? 'Bravo!' : state === 'insert' ? 'Br!avo' : state === 'replace' ? 'Brxyo' : 'Bravo'

      expect(inputOf('b')).toHaveValue(edited)
      if (state === 'normal') expect(f.selection(inputOf('b'))).toEqual({ start: 3, end: 4 })

      await f.press(focused(), 'Tab', { shiftKey: true })

      expect(f.snapshot().document.roots.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
      expect(depthOf('b')).toBe('0')
      expect(depthOf('c')).toBe('0')
      expect(inputOf(focusId)).toHaveFocus()
      expect(mode()).toBe(state === 'standard' ? null : MODE_LABEL[state])

      if (state !== 'standard' && state !== 'insert' && state !== 'replace') return
      if (state !== 'standard') await f.press(focused(), 'Escape')

      // Each move is its own undo step, separate from the text edits on either side of it.
      await undo(f)

      expect(depthOf('b')).toBe('1')
      expect(inputOf('b')).toHaveValue(edited)

      await undo(f)

      expect(depthOf('b')).toBe('1')
      expect(inputOf('b')).toHaveValue(state === 'replace' ? 'Brxvo' : 'Bravo')

      await undo(f)

      expect(depthOf('b')).toBe('0')
      expect(inputOf('b')).toHaveValue(state === 'replace' ? 'Brxvo' : 'Bravo')

      if (state !== 'replace') return

      await undo(f)

      expect(inputOf('b')).toHaveValue('Bravo')
    },
  )

  it.each(STATES)(
    'keeps a direct child inside the zoomed current parent with Shift+Tab in %s, preserving its session',
    async (state) => {
      const original: Document = { roots: [leaf('a', 'Alpha', [leaf('b', 'Bravo'), leaf('c', 'Charlie')])] }
      const f = await createAppHarness({
        vimEnabled: state !== 'standard',
        document: original,
        location: { currentParentId: 'a', selectedNodeId: 'b' },
      })
      await enterState(f, state, 'b', 0)
      if (state === 'insert') await f.input(focused(), '!Bravo', 1)
      const before = inputOf('b').value
      const focusId = state === 'visual-node' ? 'c' : 'b'
      const selection = f.selection(inputOf('b'))

      if (state === 'standard') expect(selection).toEqual({ start: 1, end: 3 })
      if (state === 'visual') expect(selection).toEqual({ start: 0, end: 1 })

      await f.press(focused(), 'Tab', { shiftKey: true })

      expect(heading()).toHaveValue('Alpha')
      expect(f.snapshot().location.currentParentId).toBe('a')
      expect(f.node('a').children.map(({ id }) => id)).toEqual(['b', 'c'])
      expect(rowTexts()).toEqual([before, 'Charlie'])
      expect(inputOf(focusId)).toHaveFocus()
      if (state !== 'visual-node') expect(f.selection(inputOf('b'))).toEqual(selection)
      expect(mode()).toBe(state === 'standard' ? null : MODE_LABEL[state])

      if (state !== 'insert' && state !== 'replace') return

      // The blocked move keeps the pending session, so one undo removes the text typed before and after it.
      if (state === 'replace') await f.press(focused(), 'y')
      else await f.input(focused(), '!!Bravo', 2)

      expect(inputOf('b')).toHaveValue(state === 'replace' ? 'xyavo' : '!!Bravo')

      await f.press(focused(), 'Escape')
      await undo(f)

      expect(inputOf('b')).toHaveValue('Bravo')
      expect(heading()).toHaveValue('Alpha')
    },
  )

  it.each(['standard', 'normal'] as const)(
    'consumes impossible root Tab and Shift+Tab moves in %s while keeping the focused editor',
    async (state) => {
      const original: Document = { roots: [leaf('a', 'Alpha'), leaf('b', 'Bravo')] }
      const f = await createAppHarness({
        vimEnabled: state === 'normal',
        document: original,
        location: { currentParentId: null, selectedNodeId: 'a' },
      })
      await f.focus(inputOf('a'), 1)

      await f.press(focused(), 'Tab')
      await f.press(focused(), 'Tab', { shiftKey: true })

      expect(f.snapshot().document).toEqual(original)
      expect(depthOf('a')).toBe('0')
      expect(inputOf('a')).toHaveFocus()
      expect(mode()).toBe(state === 'normal' ? 'NORMAL' : null)
    },
  )

  it('outdents a deeper descendant while keeping the zoomed current parent', async () => {
    const f = await createAppHarness({
      vimEnabled: false,
      document: {
        roots: [leaf('a', 'Alpha', [leaf('b', 'Bravo', [leaf('b1', 'Bravo child')]), leaf('c', 'Charlie')])],
      },
      location: { currentParentId: 'a', selectedNodeId: 'b' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))
    await settleApp()
    // Focusing an unselected row selects it first, so the caret is placed once the row is selected.
    await select(f, inputOf('b1'), 2, 2)

    expect(f.selection(inputOf('b1'))).toEqual({ start: 2, end: 2 })

    await f.press(focused(), 'Tab', { shiftKey: true })

    expect(heading()).toHaveValue('Alpha')
    expect(f.node('a').children.map(({ id }) => id)).toEqual(['b', 'b1', 'c'])
    expect(rowTexts()).toEqual(['Bravo', 'Bravo child', 'Charlie'])
    expect(inputOf('b1')).toHaveFocus()
    expect(f.selection(inputOf('b1'))).toEqual({ start: 2, end: 2 })
  })
})

// @requirement PRODUCT.md §8.1
describe('standard desktop editing', () => {
  it('filters invalid move targets before limiting search results', async () => {
    const children = Array.from({ length: 101 }, (_, i) => leaf('c' + i, 'Inbox'))
    await createAppHarness({
      vimEnabled: false,
      document: { roots: [leaf('moving', 'Folder', children), leaf('destination', 'Inbox')] },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Folder' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }))
    fireEvent.change(screen.getByPlaceholderText('Find a destination'), { target: { value: 'Inbox' } })
    await settleApp()

    expect(screen.getAllByRole('button', { name: 'Inbox' })).toHaveLength(1)
  })

  it('allows copying and striking the editable heading but protects it from cut and deletion', async () => {
    const f = await createAppHarness({
      vimEnabled: false,
      document: { roots: [leaf('parent', 'Parent', [leaf('child', 'Child')])] },
      location: { currentParentId: 'parent', selectedNodeId: 'child' },
    })
    const editor = heading()!
    await f.focus(editor)
    await f.focus(editor, 2)
    expect(f.selection(editor)).toEqual({ start: 2, end: 2 })
    const show = async () => f.press(editor, 'P', { metaKey: true, shiftKey: true })
    const action = (name: string) => document.getElementById('command-' + name)!

    await show()
    expect(action('cut-branch')).toHaveAttribute('aria-disabled', 'true')
    expect(action('delete-branch')).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(action('copy-branch'))
    await settleApp()

    expect(f.clipboard.content).toMatchObject({ kind: 'text', text: expect.stringContaining('Child') })
    expect(editor).toHaveFocus()
    expect(f.selection(editor)).toEqual({ start: 2, end: 2 })

    await show()
    fireEvent.click(action('toggle-strikethrough'))
    await settleApp()

    expect(f.node('parent').struckThrough).toBe(true)
    expect(f.node('child').struckThrough).toBeUndefined()
    expect(editor).toHaveFocus()
    expect(f.selection(editor)).toEqual({ start: 2, end: 2 })
  })

  it.each([false, true])('reserves Cmd+Backspace for text, including Shift %s', async (shiftKey) => {
    const original = { roots: [leaf('a', 'hello', [leaf('b', 'child')]), leaf('c', 'next')] }
    const f = await createAppHarness({ vimEnabled: false, document: original })
    await f.focus(inputOf('a'), 4)

    const native = fireEvent.keyDown(focused(), { key: 'Backspace', metaKey: true, shiftKey })
    await settleApp()

    expect(native).toBe(true)
    expect(f.snapshot().document).toEqual(original)
    expect(f.selection(focused())).toEqual({ start: 4, end: 4 })
  })

  it.each([
    leaf('empty', '', [leaf('b', 'child')]),
    { ...leaf('empty', ''), attachment: { id: 'photo', mimeType: 'image/png' as const } },
  ])('protects an empty node with children or an image', async (target) => {
    const original = { roots: [target, leaf('other', 'other')] }
    const f = await createAppHarness({ vimEnabled: false, document: original })
    await f.focus(inputOf('empty'), 0)

    await f.press(focused(), 'Backspace')

    expect(f.snapshot().document).toEqual(original)
    expect(inputOf('empty')).toHaveFocus()
    expect(f.store.canUndo).toBe(false)
  })

  it('keeps selection when opening and dismissing a different row menu and toggling a flag', async () => {
    const f = await createAppHarness({
      vimEnabled: false,
      document: { roots: [leaf('a', 'alpha'), leaf('b', 'beta')] },
    })
    await f.focus(inputOf('a'), 1)
    inputOf('a').setSelectionRange(1, 4)
    const more = screen.getByRole('button', { name: 'Actions for beta' })

    fireEvent.click(more)
    await f.press(focused(), 'Escape')
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(more)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Star' }))
    await settleApp()

    expect(f.node('b').starred).toBe(true)
    expect(inputOf('a')).toHaveFocus()
    expect(f.selection(focused())).toEqual({ start: 1, end: 4 })
  })

  it('replaces a backwards text selection from the keyboard and restores it with one undo', async () => {
    const f = await createAppHarness({
      vimEnabled: false,
      services: { readClipboard: async () => ({ kind: 'text', text: 'XY' }) },
    })
    const input = inputOf('node')
    await f.focus(input, 1)
    input.setSelectionRange(1, 4, 'backward')

    await f.press(input, 'v', { metaKey: true })

    expect(f.node().text).toBe('hXYo')
    expect(f.selection(input)).toEqual({ start: 3, end: 3 })

    await undo(f)

    expect(f.node().text).toBe('hello')
  })
})

describe('Cmd+Backspace node deletion in Vim or the browser', () => {
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])('deletes a middle sibling and focuses the next sibling (Vim %s, Shift %s)', async (vimEnabled, shiftKey) => {
    const f = await createAppHarness({
      vimEnabled,
      browser: !vimEnabled,
      document: { roots: [leaf('A', 'A'), leaf('B', 'B'), leaf('C', 'C')] },
      location: { currentParentId: null, selectedNodeId: 'B' },
    })
    await f.focus(inputOf('B'), 0)

    await f.press(focused(), 'Backspace', { metaKey: true, shiftKey })

    expect(f.snapshot().document.roots.map(({ id }) => id)).toEqual(['A', 'C'])
    expect(f.snapshot().location.selectedNodeId).toBe('C')
    expect(inputOf('C')).toHaveFocus()
  })

  // An empty node also checks that the press does not fall through to the plain Backspace of an empty node.
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])('keeps the node when Option joins the shortcut (Vim %s, Shift %s)', async (vimEnabled, shiftKey) => {
    const f = await createAppHarness({
      vimEnabled,
      browser: !vimEnabled,
      document: { roots: [leaf('A', 'A'), leaf('B', ''), leaf('C', 'C')] },
      location: { currentParentId: null, selectedNodeId: 'B' },
    })
    await f.focus(inputOf('B'), 0)

    await f.press(focused(), 'Backspace', { metaKey: true, altKey: true, shiftKey })

    expect(f.snapshot().document.roots.map(({ id }) => id)).toEqual(['A', 'B', 'C'])
    expect(inputOf('B')).toHaveFocus()
  })

  it.each([false, true])('replaces the only root with a focused empty root (Vim %s)', async (vimEnabled) => {
    const f = await createAppHarness({
      vimEnabled,
      browser: !vimEnabled,
      document: { roots: [leaf('only', 'Only')] },
      location: { currentParentId: null, selectedNodeId: 'only' },
    })
    await f.focus(inputOf('only'), 0)

    await f.press(focused(), 'Backspace', { metaKey: true })

    const [replacement] = f.snapshot().document.roots

    expect(f.snapshot().document.roots).toHaveLength(1)
    expect(replacement).toMatchObject({ text: '', children: [] })
    expect(replacement!.id).not.toBe('only')
    expect(rowTexts()).toEqual([''])
    expect(inputOf(replacement!.id)).toHaveFocus()
  })

  it.each([false, true])('does not delete the focused current-parent heading (Vim %s)', async (vimEnabled) => {
    const original: Document = { roots: [leaf('projects', 'Projects', [leaf('work', 'Work')])] }
    const f = await createAppHarness({
      vimEnabled,
      browser: !vimEnabled,
      document: original,
      location: { currentParentId: 'projects', selectedNodeId: 'work' },
    })
    await f.focus(heading()!, 0)

    await f.press(focused(), 'Backspace', { metaKey: true })

    expect(f.snapshot().document).toEqual(original)
    expect(heading()).toHaveValue('Projects')
    expect(rowTexts()).toEqual(['Work'])
  })
})

// @requirement PRODUCT.md §8.2
describe('Backspace on empty nodes', () => {
  // Vim editing handles the key in Insert mode; Normal-mode Backspace is the h motion.
  async function harness(vimEnabled: boolean, document: Document, location: { currentParentId: string | null }) {
    const selectedNodeId = 'empty'
    const f = await createAppHarness({ vimEnabled, document, location: { ...location, selectedNodeId } })
    await f.focus(inputOf(selectedNodeId), 0)
    if (vimEnabled) await f.press(focused(), 'i')
    return f
  }

  it.each([false, true])(
    'deletes an empty node, focuses the previous sibling at its end and restores it on undo (Vim %s)',
    async (vimEnabled) => {
      const f = await harness(vimEnabled, { roots: [leaf('a', 'A'), leaf('empty', '')] }, { currentParentId: null })

      await f.press(focused(), 'Backspace')

      expect(f.snapshot().document.roots.map(({ id }) => id)).toEqual(['a'])
      expect(inputOf('a')).toHaveFocus()
      expect(f.selection(inputOf('a'))).toEqual({ start: 1, end: 1 })

      if (vimEnabled) await f.press(focused(), 'Escape')
      await undo(f)

      expect(f.snapshot().document.roots.map(({ id }) => id)).toEqual(['a', 'empty'])
      expect(rowTexts()).toEqual(['A', ''])
    },
  )

  it.each([false, true])(
    'focuses the current parent when the empty first child is deleted (Vim %s)',
    async (vimEnabled) => {
      const f = await harness(
        vimEnabled,
        { roots: [leaf('projects', 'Projects', [leaf('empty', '')])] },
        {
          currentParentId: 'projects',
        },
      )

      await f.press(focused(), 'Backspace')

      expect(f.node('projects').children).toEqual([])
      expect(heading()).toHaveValue('Projects')
      expect(heading()).toHaveFocus()
      expect(rowTexts()).toEqual([])
    },
  )

  it.each([false, true])('keeps the only root when Backspace is pressed (Vim %s)', async (vimEnabled) => {
    const f = await harness(vimEnabled, { roots: [leaf('empty', '')] }, { currentParentId: null })

    await f.press(focused(), 'Backspace')

    expect(f.snapshot().document.roots).toEqual([leaf('empty', '')])
    expect(rowTexts()).toEqual([''])
    expect(inputOf('empty')).toHaveFocus()
  })

  it.each([false, true])(
    'selects the next root at its beginning when the empty first root is deleted (Vim %s)',
    async (vimEnabled) => {
      const f = await harness(
        vimEnabled,
        { roots: [leaf('empty', ''), leaf('second', 'Second')] },
        {
          currentParentId: null,
        },
      )

      await f.press(focused(), 'Backspace')

      expect(f.snapshot().document.roots.map(({ id }) => id)).toEqual(['second'])
      expect(inputOf('second')).toHaveFocus()
      expect(f.selection(inputOf('second'))).toEqual({ start: 0, end: 0 })
    },
  )
})
