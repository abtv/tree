// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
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
    revealCaret: vi.fn(),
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
    expect(vim.revealCaret).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.2.9
  // @requirement PRODUCT.md §22.2
  it.each([0, 2])('uses the known first column only at the start of a single line (cursor %i)', async (cursor) => {
    const { f, input, vim } = await treeFixture()
    const firstLeft = 2 * CELL
    const position = vi.fn((offset: number) => ({ top: 0, left: firstLeft + offset * CELL }))
    vi.mocked(visualTextGeometry).mockReturnValueOnce({
      position,
      singleLine: { text: roots[0]!.text, firstLeft },
      dispose: vi.fn(),
    })

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor, direction: 'down', count: 1, vim })

    expect(vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: cursor + 2, imageActive: false }, true)
    expect(vim.commandState.verticalGoal?.left).toBe(firstLeft + cursor * CELL)
    expect(position).toHaveBeenCalledTimes(cursor === 0 ? 0 : 1)
  })

  // @requirement PRODUCT.md §20.2.9
  it('measures the first character when the first column is unknown', async () => {
    const { f, input, vim } = await treeFixture()
    vi.mocked(visualTextGeometry).mockReturnValueOnce({
      position: () => ({ top: 0, left: 3 * CELL }),
      dispose: vi.fn(),
    })

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 0, direction: 'down', count: 1, vim })

    expect(vim.applyCaretState).toHaveBeenCalledWith('b', { cursor: 3, imageActive: false }, true)
    expect(vim.commandState.verticalGoal?.left).toBe(3 * CELL)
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
    expect(visualTextGeometry).not.toHaveBeenCalled()
    expect(unmountedNodeGeometry).not.toHaveBeenCalled()
    expect(vim.commandState.verticalGoal).toBeUndefined()
    expect(vim.revealCaret).toHaveBeenCalledOnce()
  })

  it('does not publish a destination when no step can start', async () => {
    const { f, input, vim } = await treeFixture()
    vi.spyOn(f.store, 'getSnapshot').mockReturnValue({ status: 'loading' })

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 10, vim })

    expect(vim.applyCaretState).not.toHaveBeenCalled()
    expect(vim.commandState.verticalGoal).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.9
  it('keeps a same-node line motion local to its current focus', async () => {
    const { f, input, vim } = await treeFixture()
    const token = f.snapshot().focus.token
    const source = fixedGeometry()
    vi.mocked(visualTextGeometry).mockReturnValueOnce(source)
    vi.mocked(visualLineCursor).mockImplementationOnce(() => 5)

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim })

    expect(f.snapshot().focus.token).toBe(token)
    expect(source.dispose).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(vim.applyCaretState).toHaveBeenCalledExactlyOnceWith('a', { cursor: 5, imageActive: false })
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'a', cursor: 5, left: 2 * CELL })
  })

  // @requirement PRODUCT.md §20.2.9
  it('resets the column once the same counted motion leaves a caption and its image', async () => {
    const first = { ...node('a', 'abcdefgh'), attachment: IMAGE }
    const f = await createRealStoreHarness({ document: { roots: [first, ...roots.slice(1)] } })
    const input = boxed(document.createElement('textarea'), 200)
    document.body.append(input)
    const vim = vimFixture()

    navigateNormalRows({ store: f.store, input, node: first, cursor: 6, direction: 'down', count: 3, vim })

    expect(f.snapshot().location.selectedNodeId).toBe('c')
    expect(vim.applyCaretState).toHaveBeenCalledExactlyOnceWith('c', { cursor: 0, imageActive: false }, true)
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'c', cursor: 0, left: 0 })
  })

  // @requirement PRODUCT.md §4.3
  it.each([1, 2, 10])('projects only the final column through a shorter row (count %i)', async (count) => {
    const shortMiddle = [node('a', 'abcdefgh'), node('b', 'ij'), node('c', 'qrstuvwx')]
    const f = await createRealStoreHarness({ document: { roots: shortMiddle } })
    const input = boxed(document.createElement('textarea'), 200)
    document.body.append(input)
    const vim = vimFixture()

    navigateNormalRows({ store: f.store, input, node: shortMiddle[0]!, cursor: 6, direction: 'down', count, vim })

    const nodeId = count === 1 ? 'b' : 'c'
    const cursor = count === 1 ? 1 : 6
    expect(f.snapshot().location.selectedNodeId).toBe(nodeId)
    expect(vim.applyCaretState).toHaveBeenCalledExactlyOnceWith(nodeId, { cursor, imageActive: false }, true)
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId, cursor, left: 6 * CELL })
    expect(vim.revealCaret).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.2.9
  it.each([
    { count: 1, nodeId: 'b', caret: { cursor: 2, imageActive: true, imageTextReturnCursor: 1 } },
    { count: 2, nodeId: 'b', caret: { cursor: 1, imageActive: false } },
    { count: 3, nodeId: 'a', caret: { cursor: 6, imageActive: false } },
  ])(
    'keeps the desired column moving up through an image and caption (count $count)',
    async ({ count, nodeId, caret }) => {
      const first = node('a', 'abcdefgh')
      const middle = { ...node('b', 'ij'), attachment: IMAGE }
      const last = node('c', 'qrstuvwx')
      const f = await createRealStoreHarness({
        document: { roots: [first, middle, last] },
        location: { currentParentId: null, selectedNodeId: 'c' },
      })
      const input = boxed(document.createElement('textarea'), 200)
      document.body.append(input)
      const vim = vimFixture()

      navigateNormalRows({ store: f.store, input, node: last, cursor: 6, direction: 'up', count, vim })

      expect(f.snapshot().location.selectedNodeId).toBe(nodeId)
      expect(vim.applyCaretState).toHaveBeenCalledExactlyOnceWith(nodeId, caret, true)
      expect(vim.commandState.verticalGoal).toMatchObject({ nodeId, cursor: caret.cursor, left: 6 * CELL })
    },
  )

  it('records no goal while the window has no measurable width', async () => {
    const { f, vim } = await treeFixture()
    const unlaidOut = boxed(document.createElement('textarea'), 0)
    document.body.append(unlaidOut)
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 0 })

    navigateNormalRows({
      store: f.store,
      input: unlaidOut,
      node: roots[0]!,
      cursor: 2,
      direction: 'down',
      count: 1,
      vim,
    })

    expect(f.snapshot().location.selectedNodeId).toBe('b')
    expect(vim.commandState.verticalGoal).toBeUndefined()
    expect(visualLineCursor).not.toHaveBeenCalled()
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

  it('moves the selection from the index of the row being left', async () => {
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

  it('keeps the previous column when the destination row has no layout to measure', async () => {
    const { f, input, vim } = await treeFixture()
    const row = document.createElement('div')
    row.dataset.nodeId = 'b'
    row.append(Object.assign(boxed(document.createElement('textarea'), 0), { className: 'node-input' }))
    document.body.append(row)

    expect(() =>
      navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim }),
    ).not.toThrow()

    expect(f.snapshot().location.selectedNodeId).toBe('b')
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'b', left: 2 * CELL })
  })

  // @requirement PRODUCT.md §22.2
  it.each([0, 4, 9])(
    'measures only reached text after %i empty rows and releases it even on interruption',
    async (empty) => {
      const actual = await vi.importActual<typeof import('./editor-dom')>('./editor-dom')
      vi.mocked(visualTextGeometry).mockImplementation(actual.visualTextGeometry)
      vi.mocked(visualLineCursor).mockImplementation(actual.visualLineCursor)
      const notes = Array.from({ length: 20 }, (_, i) => node('n' + i, i > 0 && i <= empty ? '' : 'Task ' + i))
      const f = await createRealStoreHarness({ document: { roots: notes } })
      const vim = vimFixture()
      const inputs = notes.map((note) => {
        const row = document.createElement('div')
        row.className = 'node-row'
        row.dataset.nodeId = note.id
        const input = document.createElement('textarea')
        input.value = note.text
        input.className = 'node-input'
        input.style.lineHeight = '20px'
        input.getBoundingClientRect = () => new DOMRect(0, 0, 200, 20)
        row.append(input)
        document.body.append(row)
        return input
      })
      const move = (from: number, direction: 'up' | 'down') =>
        navigateNormalRows({
          store: f.store,
          node: notes[from]!,
          input: inputs[from]!,
          cursor: 2,
          count: 10,
          direction,
          vim,
        })
      const original = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
      const rect = vi.fn(function (this: Range) {
        return new DOMRect(this.startOffset * CELL, 0, CELL, 20)
      })
      Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: rect })
      const append = vi.spyOn(document.body, 'append')
      const batches = () =>
        append.mock.calls.map((call) => call.map((item) => (typeof item === 'string' ? item : item.textContent)))
      const texts = notes.map((note) => note.text)

      try {
        move(0, 'down')

        expect(f.snapshot().location.selectedNodeId).toBe('n10')
        expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'n10', cursor: 2, left: 2 * CELL })
        // Measure the origin, then only the nonempty destinations. Leave the following notes untouched.
        expect(batches()).toEqual([[texts[0]], texts.slice(empty + 1, 11)])
        expect(document.body.childElementCount).toBe(notes.length)
        append.mockClear()

        move(10, 'up')

        expect(f.snapshot().location.selectedNodeId).toBe('n0')
        expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'n0', cursor: 2, left: 2 * CELL })
        expect(batches()).toEqual([texts.slice(0, 10).filter(Boolean).reverse()])
        expect(document.body.childElementCount).toBe(notes.length)
        rect.mockImplementationOnce(() => {
          throw new Error('interrupted')
        })

        expect(() => move(0, 'down')).toThrow('interrupted')
        expect(document.body.childElementCount).toBe(notes.length)
      } finally {
        if (original === undefined) Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
        else Object.defineProperty(Range.prototype, 'getBoundingClientRect', original)
        append.mockRestore()
      }
    },
  )

  // @requirement PRODUCT.md §22.2
  it('offers only the measured final focus destination to the next caret projection', async () => {
    const { f, input, vim } = await treeFixture()
    const row = document.createElement('div')
    row.dataset.nodeId = 'b'
    const next = boxed(document.createElement('textarea'), 200)
    next.className = 'node-input'
    row.append(next)
    document.body.append(row)
    const source = fixedGeometry()
    const destination = fixedGeometry()
    vi.mocked(visualTextGeometry).mockReturnValueOnce(source).mockReturnValueOnce(destination)

    navigateNormalRows({ store: f.store, input, node: roots[0]!, cursor: 2, direction: 'down', count: 1, vim })

    expect(source.dispose).toHaveBeenCalledExactlyOnceWith()
    expect(destination.dispose).toHaveBeenCalledExactlyOnceWith('focus')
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

describe('Normal-mode vertical motion details', () => {
  async function pairFixture(first: TreeNode, second: TreeNode) {
    const f = await createRealStoreHarness({ document: { roots: [first, second] } })
    const input = boxed(document.createElement('textarea'), 200)
    document.body.append(input)
    return { f, input }
  }

  // @requirement PRODUCT.md §22.2
  it('releases the source immediately when moving onto an empty row', async () => {
    const first = node('a', 'caption')
    const { f, input } = await pairFixture(first, node('b', ''))
    const source = fixedGeometry()
    vi.mocked(visualTextGeometry).mockReturnValueOnce(source)

    navigateNormalRows({
      store: f.store,
      input,
      node: first,
      cursor: 2,
      direction: 'down',
      count: 1,
      vim: vimFixture(),
    })

    expect(f.snapshot().location.selectedNodeId).toBe('b')
    expect(source.dispose).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  // @requirement PRODUCT.md §4.3
  it('skips measuring the next row when leaving an image without layout', async () => {
    const first = { ...node('a', 'caption'), attachment: IMAGE }
    const { f, input } = await pairFixture(first, node('b', 'next'))
    boxed(input, 0)
    const cursor = first.text.length
    const vim = { ...vimFixture(), getCaretState: () => ({ cursor, imageActive: true }) }

    navigateNormalRows({ store: f.store, input, node: first, cursor, direction: 'down', count: 1, vim })

    expect(vim.applyCaretState).toHaveBeenLastCalledWith('b', { cursor: 0, imageActive: false }, true)
    expect(unmountedNodeGeometry).not.toHaveBeenCalled()
    expect(vim.commandState.verticalGoal).toBeUndefined()
  })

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

    expect(visualLineCursor).toHaveBeenCalledWith(
      'ijklmnop',
      expect.objectContaining({ position: expect.any(Function) }),
      0,
      'down',
      0,
      true,
    )
    expect(vim.applyCaretState).toHaveBeenLastCalledWith('b', { cursor: 0, imageActive: false }, true)
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'b', cursor: 0, left: inset })
  })

  // @requirement PRODUCT.md §4.3
  it('starts the first column after leaving an image onto a row that has no layout to measure', async () => {
    const first = { ...node('a', 'abcdefgh'), attachment: IMAGE }
    const { f, input } = await pairFixture(first, node('b', 'ijklmnop'))
    const row = document.createElement('div')
    row.dataset.nodeId = 'b'
    row.append(Object.assign(boxed(document.createElement('textarea'), 0), { className: 'node-input' }))
    document.body.append(row)
    const vim = { ...vimFixture(), getCaretState: vi.fn(() => ({ cursor: 8, imageActive: true })) }

    expect(() =>
      navigateNormalRows({ store: f.store, input, node: first, cursor: 8, direction: 'down', count: 1, vim }),
    ).not.toThrow()

    expect(f.snapshot().location.selectedNodeId).toBe('b')
    expect(vim.applyCaretState).toHaveBeenLastCalledWith('b', expect.objectContaining({ imageActive: false }), true)
    expect(vim.commandState.verticalGoal).toMatchObject({ nodeId: 'b', left: 0 })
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

  it.each([1, 2])('moves without optional Vim caret callbacks (count %i)', async (count) => {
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
        count,
        vim,
      }),
    ).not.toThrow()

    expect(f.snapshot().location.selectedNodeId).toBe(count === 1 ? 'a' : 'b')
    expect(vim.commandState.verticalGoal?.cursor).toBe(count === 1 ? 4 : 2)
  })
})
