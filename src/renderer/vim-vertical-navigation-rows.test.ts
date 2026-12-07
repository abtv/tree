// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { calendarDateOf, dayNumberOf, formatCanonicalDate } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import { agendaDateLabel } from './agenda-labels'
import { unmountedNodeGeometry, visualLineCursor, visualTextGeometry } from './editor-dom'
import { createRealStoreHarness } from './test/real-store-harness'
import { createVimCommandState } from './vim-command-state'
import type { VimTextCommandState } from './vim-session-finish'
import { navigateNormalRows } from './vim-vertical-navigation'

vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  visualTextGeometry: vi.fn(),
  visualLineCursor: vi.fn(),
  unmountedNodeGeometry: vi.fn(),
}))

const CELL = 10
const VIEWPORT = 800
const IMAGE = { id: 'image', mimeType: 'image/png' as const }
const today = dayNumberOf({ year: 2026, month: 10, day: 8 })

function node(id: string, text: string, children: TreeNode[] = []): TreeNode {
  return { id, text, children }
}

/** Text positions every character `CELL` pixels apart on one line, so motions are exact. */
function fixedGeometry() {
  return { position: (offset: number) => ({ top: 0, left: offset * CELL }), dispose: vi.fn() }
}

function boxed(element: HTMLElement, width: number): HTMLElement {
  element.getBoundingClientRect = () => ({ width }) as DOMRect
  return element
}

function vimFixture() {
  const vim = {
    mode: 'normal' as const,
    commandState: createVimCommandState(),
    setMode: vi.fn(),
    applyCaretState: vi.fn(),
    revealVerticalCaret: vi.fn(),
  } satisfies VimTextCommandState
  return vim
}

beforeEach(() => {
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: VIEWPORT })
  vi.mocked(visualTextGeometry).mockImplementation(() => fixedGeometry())
  vi.mocked(unmountedNodeGeometry).mockImplementation(() => fixedGeometry())
  // A single line has no further line to enter or leave; entering a node lands at the goal column.
  vi.mocked(visualLineCursor).mockImplementation((text, _position, _cursor, _direction, left, entering = false) =>
    entering ? Math.min(Math.max(0, text.length - 1), Math.round(left / CELL)) : undefined,
  )
})

afterEach(() => {
  document.body.replaceChildren()
  vi.clearAllMocks()
})

describe('Normal-mode vertical motion between rows', () => {
  const roots = [node('a', 'abcdefgh'), node('b', 'ijklmnop'), node('c', 'qrstuvwx')]

  async function treeFixture(location?: { currentParentId: string | null; selectedNodeId: string }) {
    const f = await createRealStoreHarness({
      document: { roots },
      ...(location === undefined ? {} : { location }),
    })
    const input = boxed(document.createElement('textarea'), 200)
    document.body.append(input)
    return { f, input, vim: vimFixture() }
  }

  // @requirement PRODUCT.md §4.3
  it('keeps the starting text column on the next row and records it as the vertical goal', async () => {
    const { f, input, vim } = await treeFixture()

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim })

    expect(vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: 2, imageActive: false }, true)
    expect(vim.commandState.verticalGoal).toEqual({
      nodeId: 'b',
      cursor: 2,
      left: 2 * CELL,
      viewportWidth: VIEWPORT,
      focusToken: f.snapshot().focus.token,
      text: 'ijklmnop',
    })
    expect(vim.revealVerticalCaret).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §4.3
  it('reuses the goal column of the previous motion on the same node and focus', async () => {
    const { f, input, vim } = await treeFixture()
    vim.commandState.verticalGoal = {
      nodeId: 'a',
      cursor: 2,
      left: 5 * CELL,
      viewportWidth: VIEWPORT,
      focusToken: f.snapshot().focus.token,
      text: 'abcdefgh',
    }

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim })

    expect(vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: 5, imageActive: false }, true)
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'b', left: 5 * CELL })
  })

  // @requirement PRODUCT.md §4.3
  it.each([
    ['another cursor', { cursor: 3 }],
    ['another viewport width', { viewportWidth: VIEWPORT - 1 }],
    ['another focus', { focusToken: -1 }],
    ['another node', { nodeId: 'c' }],
    ['other text', { text: 'abcdefgX' }],
    ['a calendar heading', { agendaKey: String(today) }],
  ])('measures the column again when the stored goal belongs to %s', async (_name, change) => {
    const { f, input, vim } = await treeFixture()
    vim.commandState.verticalGoal = {
      nodeId: 'a',
      cursor: 2,
      left: 5 * CELL,
      viewportWidth: VIEWPORT,
      focusToken: f.snapshot().focus.token,
      text: 'abcdefgh',
      ...change,
    }

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim })

    expect(vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: 2, imageActive: false }, true)
  })

  it('moves by rows without measuring or recording a goal when the editor has no layout', async () => {
    const { f, vim } = await treeFixture()
    const unlaidOut = boxed(document.createElement('textarea'), 0)
    document.body.append(unlaidOut)

    navigateNormalRows({
      store: f.store,
      input: unlaidOut,
      node: roots[0]!,
      cursor: 2,
      direction: 'down',
      count: 1,
      vim,
    })

    expect(vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: 2, imageActive: false }, true)
    expect(visualLineCursor).not.toHaveBeenCalled()
    expect(vim.commandState.verticalGoal).toBeUndefined()
    expect(vim.revealVerticalCaret).toHaveBeenCalledOnce()
  })

  it('measures a destination row that is mounted and skips one that has no layout', async () => {
    const { f, input, vim } = await treeFixture()
    const row = document.createElement('div')
    row.dataset.nodeId = 'b'
    const mounted = boxed(document.createElement('textarea'), 150)
    mounted.className = 'node-input'
    row.append(mounted)
    document.body.append(row)

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim })

    expect(visualTextGeometry).toHaveBeenCalledWith(mounted)
    expect(unmountedNodeGeometry).not.toHaveBeenCalled()
    expect(vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: 2, imageActive: false }, true)

    vi.mocked(visualTextGeometry).mockClear()
    vi.mocked(visualLineCursor).mockClear()
    mounted.getBoundingClientRect = () => ({ width: 0 }) as DOMRect
    const second = await treeFixture()
    row.remove()
    const hidden = document.createElement('div')
    hidden.dataset.nodeId = 'b'
    const hiddenInput = boxed(document.createElement('textarea'), 0)
    hiddenInput.className = 'node-input'
    hidden.append(hiddenInput)
    document.body.append(hidden)

    navigateNormalRows({
      store: second.f.store,
      input: second.input,
      node: roots[0]!,
      cursor: 2,
      direction: 'down',
      count: 1,
      vim: second.vim,
    })

    expect(visualTextGeometry).not.toHaveBeenCalledWith(hiddenInput)
    expect(unmountedNodeGeometry).not.toHaveBeenCalled()
    expect(second.vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: 2, imageActive: false }, true)
  })

  it('measures an unmounted destination at the depth of its visible row', async () => {
    const { f, input, vim } = await treeFixture()

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim })

    expect(unmountedNodeGeometry).toHaveBeenCalledWith(roots[1], 0)
  })

  it('measures the current-parent heading from its own input when moving up onto it', async () => {
    const parent = node('p', 'heading', [node('c1', 'abcdefgh')])
    const f = await createRealStoreHarness({
      document: { roots: [parent] },
      location: { currentParentId: 'p', selectedNodeId: 'c1' },
    })
    const input = boxed(document.createElement('textarea'), 200)
    const heading = boxed(document.createElement('div'), 120)
    heading.className = 'current-parent-input'
    document.body.append(input, heading)
    const vim = vimFixture()

    navigateNormalRows({ store: f.store, input, node: parent.children[0]!, cursor: 2, direction: 'up', count: 1, vim })

    expect(visualTextGeometry).toHaveBeenCalledWith(heading)
    expect(unmountedNodeGeometry).not.toHaveBeenCalled()
    expect(f.snapshot().location.selectedNodeId).toBe('p')
  })

  it('moves a Tree row without a calendar column', async () => {
    const { f, input, vim } = await treeFixture()
    const moveSelection = vi.spyOn(f.store, 'moveSelection')

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim })

    expect(moveSelection.mock.calls).toEqual([['down', 2, 0]])
  })

  it('measures an unmounted current-parent heading at the top depth', async () => {
    const parent = node('p', 'heading', [node('c1', 'abcdefgh')])
    const f = await createRealStoreHarness({
      document: { roots: [parent] },
      location: { currentParentId: 'p', selectedNodeId: 'c1' },
    })
    const input = boxed(document.createElement('textarea'), 200)
    document.body.append(input)

    navigateNormalRows({
      store: f.store,
      input,
      node: parent.children[0]!,
      cursor: 2,
      direction: 'up',
      count: 1,
      vim: vimFixture(),
    })

    expect(unmountedNodeGeometry).toHaveBeenCalledWith(parent, 0)
  })

  it('takes the first column from the editor input when it is the node being left', async () => {
    const { f, input, vim } = await treeFixture()

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 4, direction: 'down', count: 1, vim })

    expect(visualTextGeometry).toHaveBeenCalledWith(input)
    expect(vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: 4, imageActive: false }, true)
  })

  it('releases the measured row after the motion, including when it fails', async () => {
    const { f, input, vim } = await treeFixture()
    const disposables: Array<ReturnType<typeof vi.fn>> = []
    vi.mocked(visualTextGeometry).mockImplementation(() => {
      const geometry = fixedGeometry()
      disposables.push(geometry.dispose)
      return geometry
    })
    vi.spyOn(f.store, 'moveSelection').mockImplementation(() => {
      throw new Error('stopped')
    })

    expect(() =>
      navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim }),
    ).toThrow('stopped')

    expect(disposables).toHaveLength(1)
    expect(disposables[0]).toHaveBeenCalledOnce()
  })
})

describe('Normal-mode vertical motion through Agenda date headings', () => {
  const note = node('note', 'abcdefgh')
  const day = (offset: number, notes: TreeNode[] = []) =>
    node(agendaDayId(today + offset), formatCanonicalDate(calendarDateOf(today + offset)), notes)

  async function weekFixture(days: TreeNode[]) {
    const f = await createRealStoreHarness({
      services: { today: () => today },
      document: { roots: [node('tree', 'Tree')], agendaDays: days },
    })
    f.store.openAgenda()
    f.store.selectNotebookDay(today)
    const heading = boxed(document.createElement('input'), 104)
    heading.className = 'agenda-notebook-heading'
    heading.style.paddingLeft = '4px'
    heading.style.paddingRight = '6px'
    ;(heading as HTMLInputElement).value = '2026-10-08'
    document.body.append(heading)
    return { f, heading, vim: vimFixture() }
  }

  // The date field is 104 px wide with 4 px and 6 px of padding, so each of its 10 characters is 9.4 px.
  const dateCell = 9.4
  const dateLeft = 4

  // @requirement PRODUCT.md §23.4
  it('carries the heading column onto the first note below it', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim })

    expect(f.snapshot().location.selectedNodeId).toBe('note')
    expect(vim.applyCaretState).toHaveBeenCalledWith('note', { cursor: 2, imageActive: false }, true)
    expect(vim.commandState.verticalGoal?.left).toBeCloseTo(dateLeft + 2 * dateCell)
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'note', cursor: 2, viewportWidth: VIEWPORT })
  })

  // @requirement PRODUCT.md §23.4
  it('rounds a stored goal column to the nearest date character', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])
    vim.commandState.verticalGoal = {
      nodeId: 'tree',
      agendaKey: String(today),
      cursor: 2,
      left: dateLeft + 3.6 * dateCell,
      viewportWidth: VIEWPORT,
      focusToken: f.snapshot().focus.token,
      text: 'Thu Oct 8',
    }

    const moveSelection = vi.spyOn(f.store, 'moveSelection')

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim })

    expect(moveSelection).toHaveBeenCalledWith('down', 4)
    expect(vim.applyCaretState).toHaveBeenCalledWith('note', { cursor: 4, imageActive: false }, true)
  })

  // @requirement PRODUCT.md §23.4
  it('uses the heading cursor when a stored goal cannot be converted to a date character', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])
    heading.getBoundingClientRect = () => ({ width: 10 }) as DOMRect
    vim.commandState.verticalGoal = {
      nodeId: 'tree',
      agendaKey: String(today),
      cursor: 2,
      left: 40,
      viewportWidth: VIEWPORT,
      focusToken: f.snapshot().focus.token,
      text: 'Thu Oct 8',
    }
    const moveSelection = vi.spyOn(f.store, 'moveSelection')

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim })

    expect(moveSelection).toHaveBeenCalledWith('down', 2)
  })

  // @requirement PRODUCT.md §23.4
  it('keeps the column on the heading of the previous day and labels it', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'up', count: 1, vim })

    const state = f.snapshot()
    expect(state.agendaNotebook).toMatchObject({ day: today - 1, headingSelected: true })
    expect(vim.applyCaretState).not.toHaveBeenCalled()
    expect(vim.commandState.verticalGoal).toMatchObject({
      agendaKey: String(today - 1),
      nodeId: state.location.selectedNodeId,
      cursor: 2,
      viewportWidth: VIEWPORT,
      focusToken: state.focus.token,
      text: agendaDateLabel(today - 1, today, true),
    })
    expect(vim.commandState.verticalGoal?.left).toBeCloseTo(dateLeft + 2 * dateCell)
  })

  it('keeps the goal cursor inside the label of a short date', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])

    navigateNormalRows({ store: f.store, input: heading, cursor: 40, direction: 'up', count: 1, vim })

    const label = agendaDateLabel(today - 1, today, true)
    expect(vim.commandState.verticalGoal?.cursor).toBe(label.length - 1)
  })

  // @requirement PRODUCT.md §23.4
  it('starts at the first date column after leaving an image downward onto a heading', async () => {
    const withImage = { ...node('picture', 'abcdefgh'), attachment: IMAGE }
    const { f, heading, vim } = await weekFixture([day(0, [withImage])])
    f.store.selectNode('picture', 8)
    const imageInput = boxed(document.createElement('textarea'), 200)
    document.body.append(imageInput)
    const caret = { cursor: 8, imageActive: true }
    const withCaret = { ...vim, getCaretState: vi.fn(() => caret) }
    void heading

    navigateNormalRows({
      store: f.store,
      input: imageInput,
      node: withImage,
      cursor: 8,
      direction: 'down',
      count: 1,
      vim: withCaret,
    })

    expect(f.snapshot().agendaNotebook).toMatchObject({ day: today + 1, headingSelected: true })
    expect(f.snapshot().focus.cursor).toBe(0)
    expect(withCaret.commandState.verticalGoal).toMatchObject({ agendaKey: String(today + 1), left: dateLeft })
  })

  // @requirement PRODUCT.md §23.4
  it('keeps the desired date column on an upward return from an image-only note', async () => {
    const picture = { ...node('picture', ''), attachment: IMAGE }
    const { f, heading, vim } = await weekFixture([day(0, [picture])])
    const imageInput = boxed(document.createElement('textarea'), 200)
    document.body.append(imageInput)

    navigateNormalRows({ store: f.store, input: heading, cursor: 4, direction: 'down', count: 1, vim })
    expect(f.snapshot().location.selectedNodeId).toBe('picture')
    expect(vim.applyCaretState).toHaveBeenLastCalledWith('picture', { cursor: 0, imageActive: true }, true)
    const onImage = { ...vim, getCaretState: vi.fn(() => ({ cursor: 0, imageActive: true })) }
    navigateNormalRows({
      store: f.store,
      input: imageInput,
      node: picture,
      cursor: 0,
      direction: 'up',
      count: 1,
      vim: onImage,
    })

    expect(f.snapshot().agendaNotebook).toMatchObject({ day: today, headingSelected: true })
    expect(f.snapshot().focus.cursor).toBe(4)
    expect(vim.commandState.verticalGoal?.left).toBeCloseTo(dateLeft + 4 * dateCell)
  })

  it('does not record a calendar goal when the motion ends away from a date heading', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim })

    expect(vim.commandState.verticalGoal).not.toHaveProperty('agendaKey')
  })

  // @requirement PRODUCT.md §23.4
  it.each([
    ['another day', { agendaKey: String(today + 1) }],
    ['another cursor', { cursor: 1 }],
    ['another focus', { focusToken: -1 }],
    ['another viewport width', { viewportWidth: VIEWPORT + 1 }],
  ])('ignores a stored goal that belongs to %s when leaving a date heading', async (_name, change) => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])
    vim.commandState.verticalGoal = {
      nodeId: 'tree',
      agendaKey: String(today),
      cursor: 2,
      left: dateLeft + 3.6 * dateCell,
      viewportWidth: VIEWPORT,
      focusToken: f.snapshot().focus.token,
      text: 'Thu Oct 8',
      ...change,
    }

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim })

    expect(vim.applyCaretState).toHaveBeenCalledWith('note', { cursor: 2, imageActive: false }, true)
  })

  // @requirement PRODUCT.md §23.4
  it('ignores a stored goal that belongs to a note instead of a date when leaving a date heading', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])
    vim.commandState.verticalGoal = {
      nodeId: 'tree',
      cursor: 2,
      left: dateLeft + 3.6 * dateCell,
      viewportWidth: VIEWPORT,
      focusToken: f.snapshot().focus.token,
      text: 'Thu Oct 8',
    }

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim })

    expect(vim.applyCaretState).toHaveBeenCalledWith('note', { cursor: 2, imageActive: false }, true)
  })

  it('records no goal while the window has no measurable width', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 0 })

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim })

    expect(f.snapshot().location.selectedNodeId).toBe('note')
    expect(vim.commandState.verticalGoal).toBeUndefined()
    expect(visualLineCursor).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §23.4
  it('measures the note column when the date field has no character width to measure', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])
    // 10 px of width, all of it padding.
    heading.getBoundingClientRect = () => ({ width: 10 }) as DOMRect
    const moveSelection = vi.spyOn(f.store, 'moveSelection')
    const inset = 3
    vi.mocked(unmountedNodeGeometry).mockImplementation(() => ({
      position: (offset: number) => ({ top: 0, left: offset * CELL + inset }),
      dispose: vi.fn(),
    }))

    navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim })

    const caret = vim.applyCaretState.mock.calls[0]![1]
    expect(moveSelection).toHaveBeenCalledWith('down', 2)
    expect(vim.applyCaretState).toHaveBeenCalledWith('note', expect.objectContaining({ imageActive: false }), true)
    expect(vim.commandState.verticalGoal).toMatchObject({
      nodeId: 'note',
      cursor: caret.cursor,
      left: caret.cursor * CELL + inset,
    })
  })

  it('keeps the previous column when the destination note has no layout to measure', async () => {
    const { f, heading, vim } = await weekFixture([day(0, [note])])
    heading.getBoundingClientRect = () => ({ width: 10 }) as DOMRect
    const row = document.createElement('div')
    row.dataset.nodeId = 'note'
    row.append(Object.assign(boxed(document.createElement('textarea'), 0), { className: 'node-input' }))
    document.body.append(row)

    expect(() =>
      navigateNormalRows({ store: f.store, input: heading, cursor: 2, direction: 'down', count: 1, vim }),
    ).not.toThrow()

    expect(f.snapshot().location.selectedNodeId).toBe('note')
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'note', left: 0 })
  })

  // @requirement PRODUCT.md §23.4
  it('keeps the text column when a text note moves down onto a date heading', async () => {
    const last = node('last', 'abcdefgh')
    const { f, vim } = await weekFixture([day(0, [last])])
    const input = boxed(document.createElement('textarea'), 200)
    document.body.append(input)
    f.store.selectNode('last', 3)

    navigateNormalRows({ store: f.store, input, node: last, cursor: 3, direction: 'down', count: 1, vim })

    expect(f.snapshot().agendaNotebook).toMatchObject({ day: today + 1, headingSelected: true })
    expect(f.snapshot().focus.cursor).toBe(3)
    expect(vim.commandState.verticalGoal).toMatchObject({ agendaKey: String(today + 1), left: 3 * CELL })
  })

  // @requirement PRODUCT.md §23.4
  it('keeps a valid heading cursor when the source note has no measured column', async () => {
    const last = node('last', 'abcdefgh')
    const { f, vim } = await weekFixture([day(0, [last])])
    const input = boxed(document.createElement('textarea'), 0)
    document.body.append(input)
    f.store.selectNode('last', 3)

    navigateNormalRows({ store: f.store, input, node: last, cursor: 3, direction: 'down', count: 1, vim })

    expect(f.snapshot().agendaNotebook).toMatchObject({ day: today + 1, headingSelected: true })
    expect(f.snapshot().focus.cursor).toBe(3)
    expect(visualLineCursor).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §23.4
  it('forgets the image once a date heading was reached, so the next note keeps the heading column', async () => {
    const withImage = { ...node('picture', 'abcdefgh'), attachment: IMAGE }
    const { f, vim } = await weekFixture([day(0, [withImage]), day(1, [node('below', 'ijklmnop')])])
    f.store.selectNode('picture', 8)
    const input = boxed(document.createElement('textarea'), 200)
    document.body.append(input)
    const withCaret = { ...vim, getCaretState: vi.fn(() => ({ cursor: 8, imageActive: true })) }

    navigateNormalRows({
      store: f.store,
      input,
      node: withImage,
      cursor: 8,
      direction: 'down',
      count: 2,
      vim: withCaret,
    })

    expect(f.snapshot().location.selectedNodeId).toBe('below')
    expect(withCaret.commandState.verticalGoal).toMatchObject({ nodeId: 'below', left: dateLeft })
  })
})

describe('Normal-mode vertical motion details', () => {
  async function pairFixture(first: TreeNode, second: TreeNode) {
    const f = await createRealStoreHarness({ document: { roots: [first, second] } })
    const input = boxed(document.createElement('textarea'), 200)
    document.body.append(input)
    return { f, input }
  }

  // @requirement PRODUCT.md §4.3
  it('measures the text column again after leaving an image and asks for its first column', async () => {
    const first = { ...node('a', 'abcdefgh'), attachment: IMAGE }
    const { f, input } = await pairFixture(first, node('b', 'ijklmnop'))
    const vim = { ...vimFixture(), getCaretState: vi.fn(() => ({ cursor: 8, imageActive: true })) }
    const inset = 3
    vi.mocked(unmountedNodeGeometry).mockImplementation(() => ({
      position: (offset: number) => ({ top: 0, left: offset * CELL + inset }),
      dispose: vi.fn(),
    }))

    navigateNormalRows({ store: f.store, input, node: first, cursor: 8, direction: 'down', count: 1, vim })

    expect(visualLineCursor).toHaveBeenCalledWith('ijklmnop', expect.any(Function), expect.any(Number), 'down', 0, true)
    expect(vim.applyCaretState).toHaveBeenLastCalledWith('b', { cursor: 0, imageActive: false }, true)
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'b', cursor: 0, left: inset })
  })

  it('measures an unmounted destination at the depth of its visible row', async () => {
    const parent = node('a', 'abcdefgh', [node('a1', 'ijklmnop')])
    const { f, input } = await pairFixture(parent, node('b', 'qrstuvwx'))
    f.store.toggleExpansion('a')

    navigateNormalRows({
      store: f.store,
      input,
      node: parent,
      cursor: 2,
      direction: 'down',
      count: 1,
      vim: vimFixture(),
    })

    expect(unmountedNodeGeometry).toHaveBeenCalledWith(parent.children[0], 1)
  })

  it('moves without the optional caret callbacks of the Vim session', async () => {
    const { f, input } = await pairFixture(node('a', 'abcdefgh'), node('b', 'ijklmnop'))
    const vim = { mode: 'normal' as const, commandState: createVimCommandState(), setMode: vi.fn() }
    // A wrapped line first: the caret moves inside the node, then crosses to the next one.
    vi.mocked(visualLineCursor).mockImplementationOnce(() => 4)

    expect(() =>
      navigateNormalRows({
        store: f.store,
        input,
        node: node('a', 'abcdefgh'),
        cursor: 2,
        direction: 'down',
        count: 2,
        vim,
      }),
    ).not.toThrow()

    expect(f.snapshot().location.selectedNodeId).toBe('b')
  })
})
