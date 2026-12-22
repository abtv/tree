// @vitest-environment jsdom

import type { KeyboardEvent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorStore } from '../application/editor-store'
import type { TreeNode } from '../domain/document'
import { createEditorKeyDownHandler, executeEditorContextMenuCommand } from './editor-input-handlers'
import type { VimKeyboardState, VimPendingCommand } from './editor-input-handlers'
import type { VimTextCommandState } from './vim-session-finish'
import { createEditorStoreDouble } from './test/editor-store-double'
import { createRealStoreHarness } from './test/real-store-harness'
import type { RealStoreOptions } from './test/real-store-harness'
import { createVimKeyboardDouble } from './test/vim-keyboard-double'
import type { VimCaretState } from './vim-caret-transition'
import { clearPending, setVisualRange } from './vim-command-state'
import { setNormalCaret } from './editor-dom'
import * as editorDom from './editor-dom'
import { APPLE_SHORTCUTS } from './shortcut-profile'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

function createStore(): EditorStore {
  return createEditorStoreDouble({
    snapshot: {
      status: 'ready',
      location: { currentParentId: null, selectedNodeId: 'node' },
    },
    createChild: vi.fn(() => true),
    createChildWithText: vi.fn(),
    copy: vi.fn(async () => true),
    createSiblingOrFirstChild: vi.fn(),
    createSibling: vi.fn(() => true),
    cut: vi.fn(async () => true),
    deleteEmptySelected: vi.fn(),
    backspaceAtStart: vi.fn(() => true),
    deleteLink: vi.fn(() => false),
    deleteSelected: vi.fn(() => true),
    endTextSession: vi.fn(),
    enter: vi.fn(),
    leave: vi.fn(),
    moveHorizontal: vi.fn(() => false),
    moveSelection: vi.fn(),
    paste: vi.fn(async () => {}),
    pasteNodeForest: vi.fn(() => true),
    redo: vi.fn(),
    reportError: vi.fn(),
    undo: vi.fn(),
  })
}

function keyEvent(
  input: HTMLElement,
  key: string,
  options: {
    altKey?: boolean
    ctrlKey?: boolean
    metaKey?: boolean
    shiftKey?: boolean
    isComposing?: boolean
    repeat?: boolean
    code?: string
  } = {},
) {
  return {
    currentTarget: input,
    key,
    code: options.code ?? '',
    altKey: options.altKey ?? false,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: options.metaKey ?? false,
    shiftKey: options.shiftKey ?? false,
    repeat: options.repeat ?? false,
    nativeEvent: { isComposing: options.isComposing ?? false },
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent<HTMLElement>
}

function handler(store: EditorStore, node: TreeNode, composing = false) {
  const onPreviewAttachment = vi.fn()
  const setSelectAllNodeId = vi.fn()
  return {
    onPreviewAttachment,
    setSelectAllNodeId,
    handle: createEditorKeyDownHandler({
      store,
      node,
      isComposing: () => composing,
      setSelectAllNodeId,
      onPreviewAttachment,
      shiftFocusedNode: (direction, selection) =>
        store.shiftNodeVisual(direction, node.id, node.id, 1, selection.start, true),
    }),
  }
}

function vimHandler(
  store: EditorStore,
  node: TreeNode,
  mode: VimKeyboardState['mode'] = 'normal',
  isComposing: () => boolean = () => false,
) {
  const onPreviewAttachment = vi.fn()
  const double = createVimKeyboardDouble({ mode, onPreviewAttachment })
  const { vim } = double
  let currentInput: HTMLElement | undefined
  const publish = vim.applyCaretState
  vim.applyCaretState = vi.fn((id, caret, fromFocus, timing) => {
    publish(id, caret, fromFocus, timing)
    if (currentInput !== undefined && timing !== 'preserve-selection') setNormalCaret(currentInput, caret.cursor)
  })
  const handle = createEditorKeyDownHandler({
    store,
    node,
    isComposing,
    setSelectAllNodeId: vi.fn(),
    onPreviewAttachment,
    shiftFocusedNode: (direction, selection) =>
      store.shiftNodeVisual(direction, node.id, node.id, 1, selection.start, true),
    vim,
  })
  return {
    vim,
    caret: double.caret,
    caretNodeId: double.caretNodeId,
    commandState: double.commandState,
    handle: (event: KeyboardEvent<HTMLElement>) => {
      currentInput = event.currentTarget
      handle(event)
    },
    onPreviewAttachment,
  }
}

async function textFixture(node: TreeNode, mode: VimKeyboardState['mode'] = 'normal', options: RealStoreOptions = {}) {
  const harness = await createRealStoreHarness({ document: { roots: [node] }, ...options })
  const input = document.createElement('textarea')
  input.value = node.text
  const keyboard = vimHandler(harness.store, harness.node(), mode)
  const caretRequests: number[] = []
  const publish = keyboard.vim.applyCaretState
  keyboard.vim.applyCaretState = vi.fn((id, caret, fromFocus, timing) => {
    publish(id, caret, fromFocus, timing)
    if (timing === 'after-edit') caretRequests.push(caret.cursor)
    if (timing !== 'preserve-selection') {
      input.value = harness.node().text
      setNormalCaret(input, caret.cursor)
    }
  })
  keyboard.vim.scheduleCaret = (_input, cursor) => {
    caretRequests.push(cursor)
  }
  const dispatch = (key: string, options: Parameters<typeof keyEvent>[2] = {}) => {
    const handle = createEditorKeyDownHandler({
      store: harness.store,
      node: harness.node(),
      isComposing: () => false,
      setSelectAllNodeId: vi.fn(),
      onPreviewAttachment: vi.fn(),
      shiftFocusedNode: (direction, selection) =>
        harness.store.shiftNodeVisual(direction, harness.node().id, harness.node().id, 1, selection.start),
      vim: keyboard.vim,
    })
    const event = keyEvent(input, key, options)
    handle(event)
    const cursor = input.selectionStart
    if (input.value !== harness.node().text) {
      input.value = harness.node().text
      input.setSelectionRange(cursor, cursor)
    }
    return event
  }
  const press = (...keys: string[]) => {
    const events: KeyboardEvent<HTMLElement>[] = []
    for (const key of keys) {
      events.push(dispatch(key))
    }
    return events
  }
  return { ...harness, ...keyboard, input, press, dispatch, caretRequests }
}

describe('Vim text commands rejected by the persistence lock', () => {
  async function lockedTextFixture(suffix = '') {
    const node: TreeNode = { id: 'node', text: 'one two' + suffix, children: [] }
    const f = await textFixture(node, 'normal', {
      document: { roots: [node, { id: 'empty', text: '', children: [] }] },
      services: { save: vi.fn().mockRejectedValue(new Error('save blocked')) },
    })
    f.input.setSelectionRange(0, 0)
    f.press('x', 'r', 'a')
    expect(f.node().text).toBe('ae two' + suffix)
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(f.store.flushPersistence()).rejects.toThrow('save blocked')
    }
    expect(f.snapshot().persistenceLocked).toBe(true)
    f.input.setSelectionRange(3, 3)
    return f
  }

  function editState(f: Awaited<ReturnType<typeof lockedTextFixture>>) {
    const { document, focus } = f.snapshot()
    return {
      document,
      focus,
      mode: f.vim.mode,
      register: f.vim.register.current,
      repeat: f.commandState.lastChange,
      selection: [f.input.selectionStart, f.input.selectionEnd],
      visualRange: [f.commandState.visualAnchor, f.commandState.visualFocus],
    }
  }

  // @requirement PRODUCT.md §20.2.19
  it.each(['x', 'cw', 'rz', 'gUw', '2.', 'o', 'O'])('leaves Normal edit %s unapplied', async (keys) => {
    const f = await lockedTextFixture()
    const prior = editState(f)
    f.caretRequests.length = 0
    vi.mocked(f.vim.applyCaretState).mockClear()

    f.press(...keys)

    expect(editState(f)).toEqual(prior)
    expect(f.commandState.pending).toBeUndefined()
    expect(f.caretRequests).toEqual([])
    expect(f.vim.applyCaretState).not.toHaveBeenCalled()
    expect(f.vim.beginInsert).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.19
  // @requirement PRODUCT.md §20.2.20
  it.each(['d', 'x', 'c', 's', 'U', 'gU'])('keeps the character Visual selection when %s is rejected', async (keys) => {
    const f = await lockedTextFixture()
    f.press('v', 'l')
    expect(f.vim.mode).toBe('visual')
    const prior = editState(f)
    f.caretRequests.length = 0
    vi.mocked(f.vim.applyCaretState).mockClear()

    f.press(...keys)

    expect(editState(f)).toEqual(prior)
    expect(f.commandState.pending).toBeUndefined()
    expect(f.caretRequests).toEqual([])
    expect(f.vim.applyCaretState).not.toHaveBeenCalled()
    expect(f.vim.beginInsert).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §16.2
  it.each([
    ['2ra', ' aa', 7, []],
    ['s', '\n\nend', 7, []],
    ['U', ' ABC', 7, ['v', 'l']],
  ])('keeps mode, selection and caret for a disabled no-op (%s)', async (keys, suffix, cursor, preparation) => {
    const f = await lockedTextFixture(suffix)
    f.input.setSelectionRange(cursor, cursor)
    f.press(...preparation)
    const prior = editState(f)

    f.press(...keys)

    expect(editState(f)).toEqual(prior)
  })

  // @requirement PRODUCT.md §16.2
  it.each(['d', 'x', 'c', 's'])('keeps character Visual on an empty node when %s is disabled', async (key) => {
    const f = await lockedTextFixture()
    f.store.selectNode('empty', 0)
    f.input.value = ''
    f.press('v')
    expect(f.vim.mode).toBe('visual')
    const prior = editState(f)

    f.press(key)

    expect(editState(f)).toEqual(prior)
  })
})

// @requirement PRODUCT.md §20.2.19
it('stops counted Visual put replay at the first rejected repetition', async () => {
  const f = await textFixture({ id: 'node', text: 'abc', children: [] })
  const previous = { kind: 'overwrite', text: 'XY', replaced: 1 } as const
  f.commandState.lastChange = previous
  f.input.setSelectionRange(0, 0)
  const apply = f.store.replaceTextRange.bind(f.store)
  const replace = vi.spyOn(f.store, 'replaceTextRange').mockImplementationOnce(apply).mockReturnValueOnce(false)

  f.press('3', '.')

  expect(replace).toHaveBeenCalledTimes(2)
  expect(f.node().text).toBe('XYbc')
  expect(f.commandState.lastChange).toBe(previous)
  expect(f.caretRequests).toEqual([1])

  f.store.undo()

  expect(f.node().text).toBe('abc')
})

// @requirement PRODUCT.md §20.2.19
it('copies the replaced word to the register when a completed change repeats with identical text', async () => {
  const f = await textFixture({ id: 'node', text: 'bar bar', children: [] })
  const prior = { kind: 'change', motion: 'w', count: 1, insertedText: 'bar' } as const
  f.commandState.lastChange = prior
  f.vim.register.current = { kind: 'text', value: 'foo' }
  f.input.setSelectionRange(4, 4)

  f.press('.')

  expect(f.node().text).toBe('bar bar')
  expect(f.vim.register.current).toEqual({ kind: 'text', value: 'bar' })
  expect(f.commandState.lastChange).toBe(prior)
  expect(f.caretRequests).toEqual([])
})

// @requirement PRODUCT.md §20.2.20
it('extends character Visual mode back to the previous word end with ge', async () => {
  const f = await textFixture({ id: 'node', text: 'one two', children: [] })
  f.input.setSelectionRange(4, 4)

  f.press('v', 'g', 'e')

  expect(f.vim.mode).toBe('visual')
  expect([f.input.selectionStart, f.input.selectionEnd]).toEqual([2, 5])
  expect([f.commandState.visualAnchor, f.commandState.visualFocus]).toEqual([4, 2])

  f.press('g', 'v')

  expect(f.vim.mode).toBe('visual')
  expect([f.commandState.visualAnchor, f.commandState.visualFocus]).toEqual([4, 2])
})

// @requirement PRODUCT.md §20.2.20
it.each([
  ['u', 'aBC', 'abc'],
  ['U', 'aBC', 'ABC'],
  ['~', 'aBC', 'Abc'],
])('keeps the Visual case alias g%s', async (key, text, expected) => {
  const f = await textFixture({ id: 'node', text, children: [] })
  f.input.setSelectionRange(0, 0)

  f.press('v', 'i', 'w', 'g', key)

  expect(f.node().text).toBe(expected)
  expect(f.vim.mode).toBe('normal')
})

// @requirement PRODUCT.md §20.2.17
it('keeps a compound character whole at the end of a Visual text object', async () => {
  const f = await textFixture({ id: 'node', text: '(a👩‍💻) x', children: [] })
  f.input.setSelectionRange(0, 0)

  f.press('v', 'i', ')')

  expect([f.input.selectionStart, f.input.selectionEnd]).toEqual([1, 7])
  expect([f.commandState.visualAnchor, f.commandState.visualFocus]).toEqual([1, 2])
})

// @requirement PRODUCT.md §20.2.17
it('keeps the existing Visual range when the inner block is empty', async () => {
  const f = await textFixture({ id: 'node', text: '() x', children: [] })
  f.input.setSelectionRange(0, 0)

  f.press('v', 'i', ')', 'd')

  expect(f.node().text).toBe(') x')
  expect(f.vim.register.current).toEqual({ kind: 'text', value: '(' })
})

// @requirement PRODUCT.md §20.2.16
it('treats a zero after an operator as a motion despite the command count', async () => {
  const f = await textFixture({ id: 'node', text: 'abc def', children: [] })
  f.input.setSelectionRange(4, 4)

  f.press('2', 'd', '0')

  expect(f.node().text).toBe('def')
  expect(f.vim.register.current).toEqual({ kind: 'text', value: 'abc ' })
  expect(f.commandState.pending).toBeUndefined()
})

// @requirement PRODUCT.md §20.2.11
it.each(['b', 'B'])('does not enter Insert when c%s cannot move back', async (motion) => {
  const f = await textFixture({ id: 'node', text: 'abc def', children: [] })
  f.input.setSelectionRange(0, 0)

  f.press('c', motion)

  expect(f.vim.mode).toBe('normal')
  expect(f.node().text).toBe('abc def')
  expect(f.commandState.pending).toBeUndefined()
})

// @requirement PRODUCT.md §20.2.20
it('keeps the Visual anchor and desired column across short lines, counts and reversed endpoints', async () => {
  const f = await textFixture({ id: 'node', text: 'abcdefghijklmnopqr', children: [] })
  vi.spyOn(f.input, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 60))
  const dispose = vi.fn()
  const geometry = vi.spyOn(editorDom, 'visualTextGeometry').mockReturnValue({
    position: (offset) => {
      const start = offset < 8 ? 0 : offset < 10 ? 8 : 10
      return { top: start === 0 ? 0 : start === 8 ? 20 : 40, left: (offset - start) * 10 }
    },
    dispose,
  })
  try {
    f.input.setSelectionRange(5, 5)
    f.press('v', 'j')

    expect(f.commandState.visualAnchor).toBe(5)
    expect(f.commandState.visualFocus).toBe(9)

    f.press('g', 'j')

    expect(f.commandState.visualFocus).toBe(15)
    expect(f.input.value.slice(f.input.selectionStart, f.input.selectionEnd)).toBe('fghijklmnop')

    f.press('2', 'k')

    expect(f.commandState.visualFocus).toBe(5)

    f.press('o', 'K')

    expect(f.commandState.visualFocus).toBe(5)
    expect(f.commandState.visualAnchor).toBe(5)
    expect(dispose).toHaveBeenCalledTimes(4)
    expect(f.node().text).toBe('abcdefghijklmnopqr')

    f.press('2', 'g', 'j')

    expect(f.commandState.visualAnchor).toBe(5)
    expect(f.commandState.visualFocus).toBe(15)

    f.press('g', 'k')

    expect(f.commandState.visualAnchor).toBe(5)
    expect(f.commandState.visualFocus).toBe(9)

    f.press('g', '0')

    expect(f.commandState.verticalGoal).toBeUndefined()
  } finally {
    geometry.mockRestore()
  }
})

// @requirement PRODUCT.md §20.2.20
it.each(['', 'abc'])('clamps Visual vertical selection within single-line text %j with an attachment', async (text) => {
  const f = await textFixture({ id: 'node', text, children: [], attachment: { id: 'image', mimeType: 'image/png' } })
  vi.spyOn(f.input, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 20))
  const geometry = vi.spyOn(editorDom, 'visualTextGeometry').mockReturnValue({
    position: (offset) => ({ top: 0, left: offset * 10 }),
    dispose: vi.fn(),
  })
  try {
    f.input.setSelectionRange(0, 0)
    f.press('v', '9', 'J', '9', 'K')

    expect(f.commandState.visualAnchor).toBe(0)
    expect(f.commandState.visualFocus).toBe(0)
    expect(f.input.selectionEnd).toBe(text.length === 0 ? 0 : 1)
    expect(f.vim.mode).toBe('visual')
    expect(f.vim.applyCaretState).not.toHaveBeenCalled()
  } finally {
    geometry.mockRestore()
  }
})

// @requirement PRODUCT.md §20.2.20
it('moves the character Visual end by ten display lines with J and K and reveals it', async () => {
  const f = await textFixture({ id: 'node', text: 'x'.repeat(30), children: [] })
  vi.spyOn(f.input, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 10, 600))
  const geometry = vi.spyOn(editorDom, 'visualTextGeometry').mockReturnValue({
    position: (offset) => ({ top: offset * 20, left: 0 }),
    dispose: vi.fn(),
  })
  try {
    f.input.setSelectionRange(0, 0)
    f.press('v', '2', 'J')
    expect(f.commandState.visualFocus).toBe(20)
    expect(f.vim.revealVerticalCaret).toHaveBeenLastCalledWith({ nodeId: 'node', cursor: 20 })

    f.press('K')
    expect(f.commandState.visualFocus).toBe(10)
  } finally {
    geometry.mockRestore()
  }
})

// @requirement PRODUCT.md §20.2.9
it('keeps the desired column across a short line with gk', async () => {
  const f = await textFixture({ id: 'node', text: 'abcdefghijklmnopqr', children: [] })
  vi.spyOn(f.input, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 60))
  const geometry = vi.spyOn(editorDom, 'visualTextGeometry').mockReturnValue({
    position: (offset) => {
      const start = offset < 8 ? 0 : offset < 10 ? 8 : 10
      return { top: start * 10, left: (offset - start) * 10 }
    },
    dispose: vi.fn(),
  })
  try {
    f.input.setSelectionRange(15, 15)
    f.press('g', 'k', 'g', 'k')

    expect(f.input.selectionStart).toBe(5)
  } finally {
    geometry.mockRestore()
  }
})

// @requirement PRODUCT.md §20.2.9
it.each([
  ['g', true],
  ['2', true],
  ['20', true],
  ['J', true],
  ['K', true],
  ['gJ', false],
  ['0', false],
  ['l', false],
  ['d', false],
  ['gg', false],
  ['ge', false],
])('keeps the desired column through %s only while a vertical motion can follow: %s', async (keys, kept) => {
  const f = await textFixture({ id: 'node', text: 'one two', children: [] })
  f.input.setSelectionRange(0, 0)
  const goal = { nodeId: 'node', cursor: 0, left: 30, viewportWidth: 0, focusToken: 0, text: 'one two' }
  f.commandState.verticalGoal = goal

  f.press(...keys)

  expect(f.commandState.verticalGoal).toBe(kept ? goal : undefined)
})

// @requirement PRODUCT.md §20.2.11
it.each([
  ['D', 'normal', 2],
  ['C', 'insert', 3],
] as const)('removes the rest of the line with %s and continues in %s mode', async (key, mode, caret) => {
  const f = await textFixture({ id: 'node', text: 'one two', children: [] })
  f.input.setSelectionRange(3, 3)

  f.press(key)

  expect(f.node().text).toBe('one')
  expect(f.vim.register.current).toEqual({ kind: 'text', value: ' two' })
  expect(f.vim.mode).toBe(mode)
  expect(f.caretRequests).toEqual([caret])
})

// @requirement PRODUCT.md §20.2.11
it.each([
  ['f-d;', 'ac-d'],
  ['f-;d,', 'a-c-d'],
  ['f-d2;', 'ad'],
  ['d;', 'a-b-c-d'],
])('applies an operator over a repeated character find with %s', async (keys, expected) => {
  const f = await textFixture({ id: 'node', text: 'a-b-c-d', children: [] })
  f.input.setSelectionRange(0, 0)

  f.press(...keys)

  expect(f.node().text).toBe(expected)
  expect(f.commandState.pending).toBeUndefined()
})

it('spends a count on a repeated character find', async () => {
  const f = await textFixture({ id: 'node', text: 'a-b-c-d', children: [] })
  f.input.setSelectionRange(0, 0)

  f.press(...'f-2;')

  expect(f.input.selectionStart).toBe(5)
  expect(f.commandState.pending).toBeUndefined()
})

// @requirement PRODUCT.md §20.2.17
it('selects around a word in character Visual mode and ignores an object without a match', async () => {
  const f = await textFixture({ id: 'node', text: 'one two six', children: [] })
  f.input.setSelectionRange(5, 5)

  f.press(...'vib')
  expect([f.vim.mode, f.input.selectionStart, f.input.selectionEnd]).toEqual(['visual', 5, 6])

  f.press(...'aw')
  expect([f.vim.mode, f.input.selectionStart, f.input.selectionEnd]).toEqual(['visual', 4, 8])
})

// @requirement PRODUCT.md §20.2.16
it.each(['dgp', 'dgP', 'dgJ', 'dgg', 'dgj', 'dgk', 'dgu', 'gq', 'guj', 'gUk', 'vgp', 'vgJ', 'vgg'])(
  'leaves the notes and the selected node alone for %s',
  async (keys) => {
    const nodes = ['a', 'b', 'c'].map((id): TreeNode => ({ id, text: id + id, children: [] }))
    const f = await textFixture(nodes[1]!, 'normal', {
      document: { roots: nodes },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    f.input.setSelectionRange(0, 0)
    f.vim.register.current = { kind: 'text', value: 'X' }
    const { document, location } = f.snapshot()

    f.press(...keys)

    expect(f.snapshot().document).toBe(document)
    expect(f.snapshot().location).toEqual(location)
    expect(f.vim.moveBoundary).not.toHaveBeenCalled()
    expect(f.vim.verticalOperator).not.toHaveBeenCalled()
    expect(f.commandState.pending).toBeUndefined()
    expect(f.vim.mode).toBe(keys.startsWith('v') ? 'visual' : 'normal')
  },
)

// @requirement PRODUCT.md §20.2.12
it('leaves the current-parent heading alone for dd', async () => {
  const parent: TreeNode = { id: 'parent', text: 'parent', children: [{ id: 'child', text: 'child', children: [] }] }
  const f = await textFixture(parent, 'normal', { location: { currentParentId: 'parent', selectedNodeId: 'parent' } })
  const { document } = f.snapshot()
  const register = f.vim.register.current

  f.press('d', 'd')

  expect(f.snapshot().document).toBe(document)
  expect(f.vim.register.current).toBe(register)
  expect(f.commandState.lastChange).toBeUndefined()
})

// @requirement PRODUCT.md §20.2.10
it.each([
  ['o', 'after'],
  ['O', 'before'],
] as const)('records which side %s opened', async (key, position) => {
  const f = await textFixture({ id: 'node', text: 'one', children: [] })

  f.press(key)

  expect(f.vim.beginStructuralOpen).toHaveBeenCalledExactlyOnceWith(position)
})

// @requirement PRODUCT.md §20.2.11
it('applies no text operator from the image caret and keeps a motion inside the row in that row', async () => {
  const f = await textFixture({
    id: 'node',
    text: 'one two',
    children: [],
    attachment: { id: 'image', mimeType: 'image/png' },
  })
  const select = vi.spyOn(f.store, 'selectNode')
  f.input.setSelectionRange(7, 7)

  f.press(...'dbcb')
  expect(f.node().text).toBe('one two')
  expect(f.vim.mode).toBe('normal')

  f.press('h')
  expect(f.input.selectionStart).toBe(6)
  expect(select).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §20.2.19
it.each(['d', 'x'])('repeats a character Visual %s over as many characters', async (key) => {
  const f = await textFixture({ id: 'node', text: 'abcdef', children: [] })
  f.input.setSelectionRange(0, 0)

  f.press('v', 'l', key)
  expect(f.node().text).toBe('cdef')
  f.press('.')

  expect(f.node().text).toBe('ef')
})

// @requirement PRODUCT.md §20.2.19
it('keeps the repeatable change through a character Visual yank and reports a failed copy', async () => {
  const f = await textFixture({ id: 'node', text: 'abcdef', children: [] })
  const error = new Error('clipboard unavailable')
  vi.spyOn(f.store, 'copyVimContent').mockRejectedValueOnce(error)
  const report = vi.spyOn(f.store, 'reportError')
  f.input.setSelectionRange(0, 0)
  f.press('x')
  const previous = f.commandState.lastChange

  f.press('v', 'l', 'y')

  expect(f.vim.register.current).toEqual({ kind: 'text', value: 'bc' })
  expect(f.commandState.lastChange).toBe(previous)
  await vi.waitFor(() => expect(report).toHaveBeenCalledExactlyOnceWith(error))
})

// @requirement PRODUCT.md §20.2.20
it.each([
  ['d', 'normal'],
  ['x', 'normal'],
  ['y', 'normal'],
  ['c', 'insert'],
  ['s', 'insert'],
] as const)('keeps the register when character Visual %s covers no text', async (key, mode) => {
  const f = await textFixture({ id: 'node', text: '', children: [] })
  f.vim.register.current = { kind: 'text', value: 'keep' }

  f.press('v', key)

  expect(f.vim.register.current).toEqual({ kind: 'text', value: 'keep' })
  expect(f.vim.mode).toBe(mode)
  expect(f.commandState.lastChange).toBeUndefined()
})

// @requirement PRODUCT.md §20.2.25
it.each(['v', 'vl', 'vo'])('remembers that %s selected an empty text', async (keys) => {
  const f = await textFixture({ id: 'node', text: '', children: [] })

  f.press(...keys)

  expect(f.commandState.lastVisual).toEqual({ kind: 'text', nodeId: 'node', anchor: 0, focus: 0, hadText: false })
})

// @requirement PRODUCT.md §20.2.20
it('starts Insert where character Visual c removed the text and records the replaced length', async () => {
  const f = await textFixture({ id: 'node', text: 'abcd', children: [] })
  f.input.setSelectionRange(1, 1)

  f.press('v', 'l', 'c')

  expect(f.vim.beginInsert).toHaveBeenCalledExactlyOnceWith('node', 'ad', 1, { kind: 'change', motion: 'x', count: 2 })
  expect(f.caretRequests).toEqual([1])
})

// @requirement PRODUCT.md §20.2.20
it('leaves the caret on the last character of a character Visual put', async () => {
  const f = await textFixture({ id: 'node', text: 'abcd', children: [] })
  f.vim.register.current = { kind: 'text', value: 'XYZ' }
  f.input.setSelectionRange(1, 1)

  f.press('v', 'l', 'p')

  expect(f.node().text).toBe('aXYZd')
  expect(f.caretRequests).toEqual([3])
})

// @requirement PRODUCT.md §20.2.19
it('records toggled case for repeat', async () => {
  const f = await textFixture({ id: 'node', text: 'abcd', children: [] })
  f.input.setSelectionRange(0, 0)

  f.press('v', 'l', '~')
  expect(f.node().text).toBe('ABcd')
  expect(f.commandState.lastChange).toEqual({ kind: 'case', mode: 'toggle', motion: 'x', count: 2 })

  f.press('~')
  expect(f.commandState.lastChange).toEqual({ kind: 'case', mode: 'toggle', count: 1 })
})

// @requirement PRODUCT.md §20.2.19
it('replays a counted change in Normal mode with its typed text', async () => {
  const f = await textFixture({ id: 'node', text: 'one two six', children: [] })
  f.commandState.lastChange = { kind: 'change', motion: 'w', count: 1, insertedText: 'X' }
  f.input.setSelectionRange(0, 0)

  f.press('2', '.')

  expect(f.node().text).toBe('X six')
  expect(f.vim.mode).toBe('normal')
  expect(f.vim.beginInsert).not.toHaveBeenCalled()
  expect(f.commandState.lastChange).toMatchObject({ kind: 'change', count: 2 })
})

// @requirement PRODUCT.md §20.2.19
it('starts only the first repetition of a structural change from the image caret', async () => {
  const f = await textFixture({
    id: 'node',
    text: 'one',
    children: [],
    attachment: { id: 'image', mimeType: 'image/png' },
  })
  const change = { kind: 'structural-delete', span: 1 } as const
  f.commandState.lastChange = change
  f.vim.setImageCaret('node', true)
  f.input.setSelectionRange(3, 3)

  f.press('2', '.')

  expect(vi.mocked(f.vim.repeatStructural).mock.calls).toEqual([
    [change, 3, true],
    [change, 3, undefined],
  ])
})

// @requirement PRODUCT.md §20.2.27
it('keeps unsupported and dead keys from the browser without opening the link under the caret', async () => {
  const url = 'https://example.com'
  const f = await textFixture({ id: 'node', text: url, children: [], links: [{ start: 0, end: url.length, url }] })
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  f.input.setSelectionRange(0, 0)

  const events = f.press('q', 'Dead')

  for (const event of events) expect(event.preventDefault).toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  open.mockRestore()
})

// @requirement PRODUCT.md §20.2.10
it('increments and decrements numbers with counts, dot repeat and separate history entries', async () => {
  const f = await textFixture({ id: 'node', text: 'count 009', children: [] })
  f.input.setSelectionRange(0, 0)

  f.press('2')
  f.dispatch('a', { ctrlKey: true })

  expect(f.node().text).toBe('count 011')
  expect(f.input.selectionStart).toBe(8)
  expect(f.vim.register.current).toEqual({ kind: 'empty' })

  f.dispatch('.')
  expect(f.node().text).toBe('count 013')

  f.dispatch('x', { ctrlKey: true })
  expect(f.node().text).toBe('count 012')

  f.dispatch('u')
  expect(f.node().text).toBe('count 013')
  f.dispatch('u')
  expect(f.node().text).toBe('count 011')
  f.dispatch('u')
  expect(f.node().text).toBe('count 009')
  f.dispatch('r', { ctrlKey: true })
  expect(f.node().text).toBe('count 011')
})

it('uses hexadecimal prefix case after a digit-only result and dot repeat', async () => {
  const f = await textFixture({ id: 'node', text: '0xFF', children: [] })
  f.input.setSelectionRange(0, 0)
  f.dispatch('a', { ctrlKey: true })
  expect(f.node().text).toBe('0x100')

  f.dispatch('x', { ctrlKey: true })
  expect(f.node().text).toBe('0x0ff')
  f.dispatch('.')
  expect(f.node().text).toBe('0x0fe')
})

it('replaces a counter count with a count before dot as one undoable change', async () => {
  const f = await textFixture({ id: 'node', text: '10', children: [] })
  f.input.setSelectionRange(0, 0)
  f.press('5')
  f.dispatch('x', { ctrlKey: true })
  expect(f.node().text).toBe('5')

  f.press('2', '.')
  expect(f.node().text).toBe('3')
  f.dispatch('u')
  expect(f.node().text).toBe('5')
  f.input.setSelectionRange(0, 0)
  f.dispatch('.')
  expect(f.node().text).toBe('3')
})

it('leaves caret and repeat unchanged when a number edit is rejected', async () => {
  const f = await textFixture({ id: 'node', text: '9', children: [] })
  f.input.setSelectionRange(0, 0)
  const previous = { kind: 'number' as const, amount: 3 }
  f.commandState.lastChange = previous
  vi.spyOn(f.store, 'replaceTextRange').mockReturnValue(false)
  const applyCaret = vi.mocked(f.vim.applyCaretState)
  applyCaret.mockClear()

  f.dispatch('a', { ctrlKey: true })

  expect(f.node().text).toBe('9')
  expect(applyCaret).not.toHaveBeenCalled()
  expect(f.commandState.lastChange).toBe(previous)
})

it.each(['d', 'g', 'r', 'f'])('discards pending %s instead of changing a number', async (prefix) => {
  const f = await textFixture({ id: 'node', text: '12', children: [] })
  f.press(prefix)

  f.dispatch('a', { ctrlKey: true })

  expect(f.node().text).toBe('12')
  expect(f.commandState.pending).toBeUndefined()
  expect(f.commandState.lastChange).toBeUndefined()
})

it('preserves caret, register and dot change when no number exists to the right', async () => {
  const f = await textFixture({ id: 'node', text: '9 tail', children: [] })
  f.commandState.lastChange = { kind: 'number', amount: 3 }
  f.vim.register.current = { kind: 'text', value: 'saved' }
  f.input.setSelectionRange(4, 4)

  f.dispatch('a', { ctrlKey: true })

  expect(f.node().text).toBe('9 tail')
  expect(f.input.selectionStart).toBe(4)
  expect(f.commandState.lastChange).toEqual({ kind: 'number', amount: 3 })
  expect(f.vim.register.current).toEqual({ kind: 'text', value: 'saved' })
})

it('routes Normal Ctrl counters before application shortcuts', () => {
  const store = createStore()
  const node: TreeNode = { id: 'node', text: '10', children: [] }
  const input = document.createElement('textarea')
  input.value = node.text
  input.setSelectionRange(0, 0)
  const { vim } = createVimKeyboardDouble({ mode: 'normal' })
  const selectAll = vi.fn()
  const handle = createEditorKeyDownHandler({
    store,
    node,
    vim,
    shortcuts: APPLE_SHORTCUTS,
    isComposing: () => false,
    setSelectAllNodeId: selectAll,
    onPreviewAttachment: vi.fn(),
    shiftFocusedNode: vi.fn(),
  })

  const increment = keyEvent(input, 'a', { ctrlKey: true })
  handle(increment)
  handle(keyEvent(input, 'x', { ctrlKey: true }))

  expect(increment.preventDefault).toHaveBeenCalled()
  expect(store.replaceTextRange).toHaveBeenNthCalledWith(1, 'node', 0, 2, '11')
  expect(store.replaceTextRange).toHaveBeenNthCalledWith(2, 'node', 0, 2, '9')
  expect(store.cut).not.toHaveBeenCalled()
  expect(selectAll).not.toHaveBeenCalledWith('node')
})

async function pendingReplaceFixture() {
  const fixture = await textFixture({ id: 'node', text: 'abcd', children: [] }, 'replace')
  fixture.input.value = 'abXd'
  // The session owner's callback is the handler's seam. Commit a known buffered edit here;
  // clipboard and history outcomes then prove that dispatch happened after this callback.
  fixture.vim.finishReplace = vi.fn(() => {
    fixture.store.replaceTextRange('node', 2, 3, 'X')
    return true
  })
  return fixture
}

/**
 * The image caret is owned by the caret authority, so assert the authority's resulting state rather
 * than the `setImageCaret` call that the pre-owner wiring used to emit. `fromFocus` is still a call
 * detail, so tests that care about it assert on `applyCaretState` directly.
 */
function expectImageCaret(
  caretNodeId: () => string | undefined,
  caret: () => VimCaretState,
  nodeId: string,
  active: boolean,
): void {
  expect(caretNodeId()).toBe(nodeId)
  expect(caret().imageActive).toBe(active)
}

describe('editor keyboard handler', () => {
  it('uses word and bracket text objects with operators and character Visual mode', async () => {
    const { store, node, input, press, vim } = await textFixture({ id: 'node', text: 'one (two three)', children: [] })
    input.setSelectionRange(6, 6)

    press('d', 'i', 'w')

    expect(node().text).toBe('one ( three)')
    expect(vim.register.current).toEqual({ kind: 'text', value: 'two' })

    store.undo()

    expect(node().text).toBe('one (two three)')

    input.value = node().text
    input.setSelectionRange(6, 6)

    press('v', 'i', '(')

    expect(input.selectionStart).toBe(5)
    expect(input.selectionEnd).toBe(14)
  })

  // @requirement PRODUCT.md §20.2.17
  it.each([
    ['2', 'y', 'i', 'Shift', 'W'],
    ['y', '2', 'i', 'Shift', 'W'],
  ])('uses the same counted WORD range for operator and motion prefixes (%j)', async (...keys) => {
    const { node, input, press, vim } = await textFixture({ id: 'node', text: 'one.two  three', children: [] })
    input.setSelectionRange(1, 1)

    press(...keys)

    expect(vim.register.current).toEqual({ kind: 'text', value: 'one.two  ' })
    expect(node().text).toBe('one.two  three')
    expect(vim.mode).toBe('normal')
    expect(input.selectionStart).toBe(0)
  })

  // @requirement PRODUCT.md §20.2.17
  // @requirement PRODUCT.md §20.2.19
  it('deletes and repeats a counted inner word range as one undoable change', async () => {
    const { node, input, press, store, vim } = await textFixture({ id: 'node', text: 'one ...', children: [] })
    input.setSelectionRange(1, 1)

    press('d', '2', 'i', 'w')

    expect(node().text).toBe('...')
    expect(vim.register.current).toEqual({ kind: 'text', value: 'one ' })
    expect(vim.mode).toBe('normal')
    expect(input.selectionStart).toBe(0)

    store.undo()
    input.value = node().text
    input.setSelectionRange(1, 1)
    press('.')

    expect(node().text).toBe('...')

    store.undo()

    expect(node().text).toBe('one ...')
  })

  // @requirement PRODUCT.md §20.2.17
  it('changes around words from whitespace and selects counted WORDs in character Visual mode', async () => {
    const change = await textFixture({ id: 'node', text: 'one  two  three', children: [] })
    change.input.setSelectionRange(3, 3)

    change.press('c', '2', 'a', 'w')

    expect(change.node().text).toBe('one')
    expect(change.vim.register.current).toEqual({ kind: 'text', value: '  two  three' })
    expect(change.vim.mode).toBe('insert')

    const visual = await textFixture({ id: 'node', text: 'one.two  three', children: [] })
    visual.input.setSelectionRange(1, 1)

    visual.press('v', '2', 'i', 'Shift', 'W')

    expect(visual.vim.mode).toBe('visual')
    expect(visual.input.selectionStart).toBe(0)
    expect(visual.input.selectionEnd).toBe(9)
    expect(visual.vim.commandState.visualAnchor).toBe(0)
    expect(visual.vim.commandState.visualFocus).toBe(8)
  })

  // @requirement PRODUCT.md §20.2.17
  it('keeps text, register and caret when the requested word count is unavailable', async () => {
    const { node, input, press, vim } = await textFixture({ id: 'node', text: 'one two', children: [] })
    const register = { kind: 'text' as const, value: 'kept' }
    vim.register.current = register
    input.setSelectionRange(4, 4)

    press('d', '2', 'i', 'w')

    expect(node().text).toBe('one two')
    expect(vim.register.current).toBe(register)
    expect(vim.mode).toBe('normal')
    expect(input.selectionStart).toBe(4)
  })

  it('routes whole-node Visual commands and leaves the parent heading unavailable', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    input.setSelectionRange(2, 2)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] })
    const enter = vi.fn(() => true)
    const move = vi.fn()
    const command = vi.fn()
    vim.nodeVisual = {
      enter,
      move,
      command,
      swap: vi.fn(),
      exit: vi.fn(),
      shift: vi.fn(),
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }

    handle(keyEvent(input, 'V'))

    expect(enter).toHaveBeenCalledWith('node')
    expect(vim.mode).toBe('visual-node')
    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(2)

    handle(keyEvent(input, 'j'))
    handle(keyEvent(input, 'd'))

    expect(move).toHaveBeenCalledWith('down', 1)
    expect(command).toHaveBeenCalledWith('d')
  })

  it('handles whole-node Visual boundaries, endpoint exchange, mutation keys, and exit', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')
    const move = vi.fn()
    const swap = vi.fn()
    const exit = vi.fn()
    const command = vi.fn()
    vim.nodeVisual = {
      enter: vi.fn(() => true),
      move,
      swap,
      exit,
      command,
      shift: vi.fn(),
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }

    handle(keyEvent(input, 'G'))
    handle(keyEvent(input, 'g'))
    handle(keyEvent(input, 'g'))
    handle(keyEvent(input, 'o'))
    handle(keyEvent(input, 'c'))
    handle(keyEvent(input, 's'))
    handle(keyEvent(input, 'u'))
    handle(keyEvent(input, 'U'))
    handle(keyEvent(input, 'p'))
    handle(keyEvent(input, 'P'))

    expect(move.mock.calls).toEqual([['last'], ['first']])
    expect(swap).toHaveBeenCalledOnce()
    expect(command.mock.calls.map(([key]) => key)).toEqual(['c', 's', 'u', 'U', 'p', 'P'])

    handle(keyEvent(input, 'Escape'))

    expect(exit).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')
    expect(vim.syncImageCaretToFocus).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.2.23
  it('runs whole-node Visual ~ and the linewise aliases D, X, Y, C, S and R', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')

    for (const key of ['~', 'D', 'X', 'Y', 'C', 'S', 'R']) handle(keyEvent(input, key))

    expect(vi.mocked(vim.nodeVisual.command).mock.calls.map(([command]) => command)).toEqual([
      '~',
      'd',
      'd',
      'y',
      'c',
      'c',
      'c',
    ])
  })

  it('routes whole-node Visual > and < with a count, and discards a count or prefix for anything else', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')
    const shift = vi.fn()
    const move = vi.fn()
    vim.nodeVisual = {
      enter: vi.fn(() => true),
      move,
      swap: vi.fn(),
      exit: vi.fn(),
      command: vi.fn(),
      shift,
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }
    const press = (key: string): ReturnType<typeof keyEvent> => {
      const event = keyEvent(input, key)
      handle(event)
      return event
    }

    const plain = press('>')

    expect(plain.preventDefault).toHaveBeenCalledOnce()

    press('<')
    press('1')
    press('2')
    press('>')
    press('0')
    press('<')
    // A lone `0` is not a count digit, but `10` is.
    press('1')
    press('0')
    press('<')

    expect(shift.mock.calls).toEqual([
      ['in', 1],
      ['out', 1],
      ['in', 12],
      ['out', 1],
      ['out', 10],
    ])
    expect(vim.commandState.pending).toBeUndefined()

    // A count does not reach another command, and `g` cancels `>` instead of leaving a stale prefix.
    shift.mockClear()

    press('3')
    press('j')
    press('>')
    press('g')
    press('>')

    // `j` and `k` carry the count; `>` after `3j` sees no leftover count.
    expect(move.mock.calls).toEqual([['down', 3]])
    expect(shift.mock.calls).toEqual([['in', 1]])
    expect(vim.commandState.pending).toBeUndefined()

    move.mockClear()

    press('k')
    press('g')
    press('j')

    expect(move.mock.calls).toEqual([
      ['up', 1],
      ['down', 1],
    ])
  })

  it('routes d, y, and c with j or k to the vertical operator with the multiplied count', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'normal')
    const press = (...keys: string[]): void => {
      for (const key of keys) handle(keyEvent(input, key))
    }

    press('d', 'j', 'y', 'k', 'c', 'j')
    press('2', 'd', '3', 'j')
    press('d', '2', 'k')

    expect(vim.verticalOperator).toHaveBeenNthCalledWith(1, 'node', 'd', 'down', 1)
    expect(vim.verticalOperator).toHaveBeenNthCalledWith(2, 'node', 'y', 'up', 1)
    expect(vim.verticalOperator).toHaveBeenNthCalledWith(3, 'node', 'c', 'down', 1)
    expect(vim.verticalOperator).toHaveBeenNthCalledWith(4, 'node', 'd', 'down', 6)
    expect(vim.verticalOperator).toHaveBeenNthCalledWith(5, 'node', 'd', 'up', 2)
    expect(vim.commandState.pending).toBeUndefined()

    // An unsupported `s` cancels the operator, so the next `j` is not an operator motion.
    vi.mocked(vim.verticalOperator).mockClear()

    press('y', 's', 'j')

    expect(vim.verticalOperator).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.23
  it('moves a whole-node Visual range with gj and gk like j and k, keeping the count typed before g', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')

    for (const key of ['g', 'j', '2', 'g', 'k']) handle(keyEvent(input, key))

    expect(vi.mocked(vim.nodeVisual.move).mock.calls).toEqual([
      ['down', 1],
      ['up', 2],
    ])
    expect(vim.commandState.pending).toBeUndefined()
  })

  it('routes whole-node Visual J and K as counted motions and keeps gJ as joining', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')
    const press = (...keys: string[]): void => {
      for (const key of keys) handle(keyEvent(input, key))
    }

    press('J', 'K', 'g', 'Shift', 'J', '3', 'Shift', 'J', '2', 'Shift', 'K', 'g', 'Shift', 'K')

    expect(vi.mocked(vim.nodeVisual.join).mock.calls).toEqual([[]])
    expect(vi.mocked(vim.nodeVisual.move).mock.calls).toEqual([
      ['down', 10],
      ['up', 10],
      ['down', 30],
      ['up', 20],
    ])
    expect(vim.commandState.pending).toBeUndefined()

    // Character Visual mode has no join: `J` neither joins nor edits there.
    const character = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual')

    character.handle(keyEvent(input, 'J'))
    character.handle(keyEvent(input, 'g'))
    character.handle(keyEvent(input, 'J'))

    expect(character.vim.nodeVisual.join).not.toHaveBeenCalled()
    expect(store.joinNodes).not.toHaveBeenCalled()
  })

  it('moves the current subtree for character Visual > and < and keeps the selection and mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'one two'
    input.setSelectionRange(0, 3)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'one two', children: [] }, 'visual')
    vim.commandState.visualAnchor = 0
    vim.commandState.visualFocus = 2

    const event = keyEvent(input, '>')

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()

    handle(keyEvent(input, '2'))
    handle(keyEvent(input, '<'))

    expect(vim.shiftCurrentNode).toHaveBeenNthCalledWith(1, 'node', 'in', 1, { start: 0, end: 3 }, 0)
    expect(vim.shiftCurrentNode).toHaveBeenNthCalledWith(2, 'node', 'out', 2, { start: 0, end: 3 }, 0)
    expect(vim.mode).toBe('visual')
    expect(vim.commandState.visualAnchor).toBe(0)
    expect(vim.commandState.visualFocus).toBe(2)
    expect(vim.commandState.pending).toBeUndefined()
  })

  it.each(['normal', 'insert', 'replace', 'visual'] as const)(
    'routes Tab and Shift+Tab through focused subtree shifts in %s mode',
    (mode) => {
      const store = createStore()
      const input = document.createElement('textarea')
      input.value = mode === 'replace' ? 'xBravo' : 'Bravo'
      input.setSelectionRange(1, 3)
      const { handle, vim } = vimHandler(store, { id: 'node', text: 'Bravo', children: [] }, mode)
      if (mode === 'normal') vim.commandState.pending = { count: '2', motionCount: '' }
      if (mode === 'visual') {
        vim.commandState.visualAnchor = 1
        vim.commandState.visualFocus = 2
      }

      const indent = keyEvent(input, 'Tab')

      handle(indent)
      const outdent = keyEvent(input, 'Tab', { shiftKey: true })

      handle(outdent)

      expect(indent.preventDefault).toHaveBeenCalledOnce()
      expect(outdent.preventDefault).toHaveBeenCalledOnce()
      expect(vim.shiftCurrentNode).toHaveBeenNthCalledWith(1, 'node', 'in', 1, { start: 1, end: 3 }, 1, true)
      expect(vim.shiftCurrentNode).toHaveBeenNthCalledWith(2, 'node', 'out', 1, { start: 1, end: 3 }, 1, true)
      expect(vim.mode).toBe(mode)
      expect(vim.commandState.pending).toBeUndefined()
      if (mode === 'insert') expect(vim.finishInsert).not.toHaveBeenCalled()
      if (mode === 'replace') {
        expect(vim.finishReplace).toHaveBeenNthCalledWith(1, input, 'preserve-selection')
        expect(vim.beginReplace).toHaveBeenNthCalledWith(1, 'node', input, 'xBravo', 1)
      }
      if (mode === 'visual') {
        expect(vim.commandState.visualAnchor).toBe(1)
        expect(vim.commandState.visualFocus).toBe(2)
      }
    },
  )

  it.each(['ArrowRight', 'z', 'o', 'G', 'p'])('consumes the whole-node Visual count and g on %s', (key) => {
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(createStore(), { id: 'node', text: '', children: [] }, 'visual-node')

    handle(keyEvent(input, '2'))
    handle(keyEvent(input, 'g'))
    if (key === 'G') handle(keyEvent(input, 'Shift'))
    handle(keyEvent(input, key))

    expect(vim.commandState.pending).toBeUndefined()

    handle(keyEvent(input, 'j'))

    expect(vim.nodeVisual.move).toHaveBeenLastCalledWith('down', 1)
  })

  it('shifts the whole-node Visual range with Tab while retaining its range mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')
    vim.nodeVisual.selection = vi.fn(() => ({ anchorId: 'a', focusId: 'b' }))
    const event = keyEvent(input, 'Tab')

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(vim.nodeVisual.shift).toHaveBeenCalledWith('in', 1, true)
    expect(vim.shiftCurrentNode).not.toHaveBeenCalled()
    expect(vim.mode).toBe('visual-node')
  })

  it('clears a pending whole-node Visual prefix when Shift+Tab is blocked at the zoom boundary', () => {
    const store = createStore()
    vi.mocked(store.canShiftNodeVisualOutWithinCurrentParent).mockReturnValue(false)
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')
    vim.nodeVisual.selection = vi.fn(() => ({ anchorId: 'a', focusId: 'b' }))
    vim.commandState.pending = { count: '', motionCount: '', prefix: 'g' }

    const event = keyEvent(input, 'Tab', { shiftKey: true })

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(vim.commandState.pending).toBeUndefined()
    expect(vim.nodeVisual.shift).not.toHaveBeenCalled()
    expect(vim.mode).toBe('visual-node')
    expect(vim.nodeVisual.selection).toHaveBeenCalled()
  })

  // Ctrl+Tab and Ctrl+Shift+Tab are unbound since the sidebar left (`docs/PRODUCT.md` §27).
  it.each([false, true])('keeps Ctrl+Tab outside the structural command (Shift %s)', (shiftKey) => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'normal')
    vim.commandState.pending = { count: '3', motionCount: '' }
    const event = keyEvent(input, 'Tab', { ctrlKey: true, shiftKey })

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(vim.commandState.pending).toBeUndefined()
    expect(vim.shiftCurrentNode).not.toHaveBeenCalled()
    expect(store.shiftNodeVisual).not.toHaveBeenCalled()
  })

  it('dispatches standard Tab to the selection-preserving callback', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'Bravo'
    input.setSelectionRange(1, 4)
    const shiftFocusedNode = vi.fn()
    const handle = createEditorKeyDownHandler({
      store,
      node: { id: 'node', text: 'Bravo', children: [] },
      isComposing: () => false,
      setSelectAllNodeId: vi.fn(),
      onPreviewAttachment: vi.fn(),
      shiftFocusedNode,
    })
    const event = keyEvent(input, 'Tab', { shiftKey: true })

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(shiftFocusedNode).toHaveBeenCalledWith('out', { start: 1, end: 4 }, 1)
  })

  it('moves and edits in Normal mode without inserting command characters', async () => {
    const { node, input, press, store, vim } = await textFixture({ id: 'node', text: 'one two', children: [] })
    input.setSelectionRange(0, 0)
    const [word] = press('w')

    expect(input.selectionStart).toBe(4)
    expect(word!.preventDefault).toHaveBeenCalledOnce()

    const [remove] = press('x')

    expect(node().text).toBe('one wo')
    expect(remove!.preventDefault).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')

    store.undo()

    expect(node().text).toBe('one two')
  })

  it('moves onto an attached image after deleting the final text character', async () => {
    const { store, node, input, press, caretRequests, caret, caretNodeId } = await textFixture({
      id: 'node',
      text: 'ab',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    input.setSelectionRange(1, 1)

    press('x')

    expect(node().text).toBe('a')
    expect(node().attachment?.id).toBe('image')
    expect(caretRequests).toEqual([1])
    expectImageCaret(caretNodeId, caret, 'node', true)

    store.undo()

    expect(node().text).toBe('ab')
  })

  it('keeps the sole image as the caret after deleting its only text character', async () => {
    const { node, input, press, caretRequests, caret, caretNodeId } = await textFixture({
      id: 'node',
      text: 'a',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })
    input.setSelectionRange(0, 0)

    press('x')

    expect(node().text).toBe('')
    expect(node().attachment?.id).toBe('image')
    expect(caretRequests).toEqual([0])
    expectImageCaret(caretNodeId, caret, 'node', true)
  })

  it('keeps a text-only deletion on the preceding character', async () => {
    const { node, input, press, caretRequests, caret, caretNodeId } = await textFixture({
      id: 'node',
      text: 'ab',
      children: [],
    })
    input.setSelectionRange(1, 1)

    press('x')

    expect(node().text).toBe('a')
    expect(caretRequests).toEqual([0])
    expectImageCaret(caretNodeId, caret, 'node', false)
  })

  it('activates the terminal image after a Visual deletion of final text', async () => {
    const { node, input, press, caretRequests, caret, caretNodeId } = await textFixture(
      { id: 'node', text: 'ab', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
      'visual',
    )

    input.setSelectionRange(1, 2)

    press('d')

    expect(node().text).toBe('a')
    expect(node().attachment?.id).toBe('image')
    expect(caretRequests).toEqual([1])
    expectImageCaret(caretNodeId, caret, 'node', true)
  })

  it('clears the image caret when putting plain text from an attached image', async () => {
    const { node, input, press, vim, caretRequests, caret, caretNodeId } = await textFixture({
      id: 'node',
      text: 'ab',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })
    input.setSelectionRange(2, 2)

    input.classList.add('node-input-image-caret')
    vim.register.current = { kind: 'text', value: 'Z' }

    press('P')

    expect(node().text).toBe('abZ')
    expect(node().attachment?.id).toBe('image')
    expect(caretRequests).toEqual([2])
    expectImageCaret(caretNodeId, caret, 'node', false)
  })

  it('preserves the saved return position when a no-op edit is pressed while already on the image', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abcd'
    input.setSelectionRange(4, 4)

    input.classList.add('node-input-image-caret')
    const { handle, vim, caret, caretNodeId } = vimHandler(store, {
      id: 'node',
      text: 'abcd',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    // Seed through the caret authority, as production does. Writing `imageTextCursor` alone is not
    // enough once the authority owns the node: an authority that has never seen this node reports
    // no saved return position regardless of what the DOM class says.
    vim.applyCaretState('node', { cursor: 4, imageActive: true, imageTextReturnCursor: 1 })

    handle(keyEvent(input, 'x'))

    expect(store.replaceTextRange).not.toHaveBeenCalled()
    expectImageCaret(caretNodeId, caret, 'node', true)
    expect(vim.imageTextCursor.current).toBe(1)
  })

  it('applies a navigation count before the next command', async () => {
    const roots = ['node', 'second', 'third'].map((id) => ({ id, text: 'abcd', children: [] }))
    const { snapshot, input, press } = await textFixture(roots[0]!, 'normal', { document: { roots } })
    input.setSelectionRange(0, 0)

    press('2', 'j')

    expect(snapshot().location.selectedNodeId).toBe('third')
    expect(snapshot().focus).toMatchObject({ nodeId: 'third', cursor: 0 })

    press('l')

    expect(input.selectionStart).toBe(1)
  })

  it('activates an attached parent image when k moves up from the first child', async () => {
    const child: TreeNode = { id: 'child', text: 'Child', children: [] }
    const { snapshot, input, press, vim, caret, caretNodeId } = await textFixture(child, 'normal', {
      document: {
        roots: [
          { id: 'parent', text: 'Parent', attachment: { id: 'image', mimeType: 'image/png' }, children: [child] },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'child' },
    })
    input.setSelectionRange(4, 5)

    press('k')

    expect(snapshot().location).toEqual({ currentParentId: 'parent', selectedNodeId: 'parent' })
    expect(snapshot().focus).toMatchObject({ nodeId: 'parent', cursor: 4 })
    expectImageCaret(caretNodeId, caret, 'parent', true)
    // The cross-node write is a focus-driven one, which the projection uses to consume the store's
    // focus token; assert that flag on the authority call, since it is not part of the caret value.
    expect(vim.applyCaretState).toHaveBeenLastCalledWith('parent', expect.objectContaining({ imageActive: true }), true)
  })

  it('moves from an active parent image to its text with k', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'Parent'
    input.setSelectionRange(4, 5)

    input.classList.add('node-input-image-caret')
    const { handle, caret, caretNodeId } = vimHandler(store, {
      id: 'parent',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    handle(keyEvent(input, 'k'))

    expect(input.selectionStart).toBe(5)
    expect(input.selectionEnd).toBe(6)
    expectImageCaret(caretNodeId, caret, 'parent', false)
  })

  it('restores the text position after moving from text to an image and back', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'Parent'
    input.setSelectionRange(2, 3)

    input.classList.add('node-input-image-caret')
    const { handle, vim, caret, caretNodeId } = vimHandler(store, {
      id: 'parent',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    vim.applyCaretState('parent', { cursor: 6, imageActive: true, imageTextReturnCursor: 2 })

    handle(keyEvent(input, 'k'))

    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(3)
    expectImageCaret(caretNodeId, caret, 'parent', false)
  })

  it('applies the remaining h count after restoring the text position from an image', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abcd'
    input.setSelectionRange(4, 4)

    input.classList.add('node-input-image-caret')
    const { handle, vim } = vimHandler(store, {
      id: 'node',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    vim.applyCaretState('node', { cursor: 4, imageActive: true, imageTextReturnCursor: 1 })

    handle(keyEvent(input, '2'))
    handle(keyEvent(input, 'h'))

    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(1)
  })

  it.each([
    { motion: '0', destination: 0, afterH: 0 },
    { motion: '$', destination: 3, afterH: 2 },
  ])('clears image state when $motion moves from image to text', ({ motion, destination, afterH }) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abcd'
    input.setSelectionRange(1, 1)
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'

    row.append(input)
    document.body.append(row)
    const { handle, vim, caret, caretNodeId } = vimHandler(store, {
      id: 'node',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    handle(keyEvent(input, 'j'))

    expectImageCaret(caretNodeId, caret, 'node', true)
    expect(vim.imageTextCursor.current).toBe(1)

    handle(keyEvent(input, motion))

    expect(input.selectionStart).toBe(destination)
    expectImageCaret(caretNodeId, caret, 'node', false)
    expect(vim.imageTextCursor.current).toBeUndefined()

    handle(keyEvent(input, 'h'))

    expect(input.selectionStart).toBe(afterH)

    row.remove()
  })

  // @requirement PRODUCT.md §20.2.20
  it.each(['Escape', 'v'])('leaves Visual at the active character with %s', (exitKey) => {
    for (const attachment of [undefined, { id: 'image', mimeType: 'image/png' as const }]) {
      for (const [keys, endpoint] of [
        [['0', 'l', 'v', 'l', 'l'], 3],
        [['$', 'h', 'v', 'h', 'h'], 2],
        [['0', 'l', 'v', 'l', 'l', 'o'], 1],
      ] as const) {
        const store = createStore()
        const input = document.createElement('textarea')
        input.value = 'abcdef'
        const row = document.createElement('div')
        row.className = 'node-row'
        if (attachment !== undefined) row.dataset.hasAttachment = 'true'

        row.append(input)
        document.body.append(row)
        const { handle, vim, commandState, caret, caretNodeId } = vimHandler(store, {
          id: 'node',
          text: input.value,
          children: [],
          ...(attachment === undefined ? {} : { attachment }),
        })
        if (attachment !== undefined) handle(keyEvent(input, 'j'))
        for (const key of keys) handle(keyEvent(input, key))

        expect(commandState.visualFocus).toBe(endpoint)

        handle(keyEvent(input, exitKey))

        expect(vim.mode).toBe('normal')
        expect(input.selectionStart).toBe(endpoint)
        expect(input.selectionEnd).toBe(endpoint + 1)
        expectImageCaret(caretNodeId, caret, 'node', false)
        expect(vim.imageTextCursor.current).toBeUndefined()

        row.remove()
      }
    }
  })

  it.each(['Escape', 'v'])('clears image state when Visual %s returns to text', (exitKey) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abcd'
    input.setSelectionRange(1, 1)
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'

    row.append(input)
    document.body.append(row)
    const { handle, vim, caret, caretNodeId } = vimHandler(store, {
      id: 'node',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    handle(keyEvent(input, 'j'))
    handle(keyEvent(input, 'v'))
    handle(keyEvent(input, '0'))
    handle(keyEvent(input, exitKey))

    expect(vim.mode).toBe('normal')
    expect(input.selectionStart).toBe(0)
    expectImageCaret(caretNodeId, caret, 'node', false)
    expect(vim.imageTextCursor.current).toBeUndefined()

    row.remove()
  })

  it('does not leave the last node image when j reaches the boundary', () => {
    const store = createStore()
    vi.mocked(store.getSnapshot).mockReturnValue({
      status: 'ready',
      document: {
        roots: [{ id: 'node', text: 'Last', attachment: { id: 'image', mimeType: 'image/png' }, children: [] }],
      },
      location: { currentParentId: null, selectedNodeId: 'node' },
    } as never)
    const input = document.createElement('textarea')
    input.value = 'Last'
    input.setSelectionRange(4, 4)

    input.classList.add('node-input-image-caret')
    const { handle, vim, caret, caretNodeId } = vimHandler(store, {
      id: 'node',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    vim.applyCaretState('node', { cursor: 4, imageActive: true, imageTextReturnCursor: 1 })

    handle(keyEvent(input, 'j'))

    expect(store.moveSelection).not.toHaveBeenCalled()
    expect(vim.imageTextCursor.current).toBe(1)
    expectImageCaret(caretNodeId, caret, 'node', true)
  })

  it('keeps an image caret on a current-parent heading with no child', () => {
    const store = createStore()
    vi.mocked(store.getSnapshot).mockReturnValue({
      status: 'ready',
      document: {
        roots: [{ id: 'parent', text: 'Parent', attachment: { id: 'image', mimeType: 'image/png' }, children: [] }],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'parent' },
    } as never)
    const input = document.createElement('textarea')
    input.value = 'Parent'
    input.setSelectionRange(6, 6)

    input.classList.add('node-input-image-caret')
    const { handle, caret, caretNodeId } = vimHandler(store, {
      id: 'parent',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    handle(keyEvent(input, 'j'))

    expect(store.moveSelection).not.toHaveBeenCalled()
    expectImageCaret(caretNodeId, caret, 'parent', true)
  })

  it('keeps image-only horizontal motions on its sole image character', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = ''
    input.classList.add('node-input-image-caret')
    const { handle, caret, caretNodeId } = vimHandler(store, {
      id: 'image-only',
      text: '',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    for (const key of ['h', 'l', '2', 'h', '2', 'l']) {
      handle(keyEvent(input, key))

      expect(input.selectionStart).toBe(0)
      expectImageCaret(caretNodeId, caret, 'image-only', true)
    }
  })

  it('does not reactivate the image when k reaches the current-parent text boundary', () => {
    const store = createStore()
    vi.mocked(store.getSnapshot).mockReturnValue({
      status: 'ready',
      document: {
        roots: [
          {
            id: 'parent',
            text: 'Parent',
            attachment: { id: 'image', mimeType: 'image/png' },
            children: [],
          },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'parent' },
    } as never)
    const input = document.createElement('textarea')
    input.value = 'Parent'
    input.setSelectionRange(5, 6)
    const { handle, vim, caret, caretNodeId } = vimHandler(store, {
      id: 'parent',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    handle(keyEvent(input, 'k'))

    expectImageCaret(caretNodeId, caret, 'parent', false)
    // A clamped `k` produces no new focus intent, so it must not be reported as a focus-driven
    // write: `docs/VIM_CONFORMANCE.md` requires a no-op to preserve the local caret rather than
    // consume the store's focus token. The removed fallback passed `fromFocus` here and the shipped
    // path never did; the shipped path is the one that matches the contract.
    expect(vim.applyCaretState).toHaveBeenLastCalledWith('parent', expect.objectContaining({ imageActive: false }))
  })

  it('opens a new child with Normal-mode o and enters Insert mode', async () => {
    const parent: TreeNode = { id: 'node', text: 'Parent', children: [] }
    const { store, snapshot, input, dispatch, vim } = await textFixture(parent, 'normal', {
      location: { currentParentId: 'node', selectedNodeId: 'node' },
    })
    input.setSelectionRange(2, 2)
    const event = dispatch('o')

    expect(snapshot().document.roots).toEqual([
      { ...parent, children: [{ id: 'generated-0', text: '', children: [] }] },
    ])
    expect(snapshot().location).toEqual({ currentParentId: 'node', selectedNodeId: 'generated-0' })
    expect(vim.mode).toBe('insert')
    expect(event.preventDefault).toHaveBeenCalledOnce()

    store.undo()

    expect(snapshot().document.roots).toEqual([parent])
  })

  it('uses counts and text operators without deleting the node', async () => {
    const { node, input, press, vim } = await textFixture({ id: 'node', text: 'one two three', children: [] })
    input.setSelectionRange(0, 0)

    press('2', 'd', 'w')

    expect(node()).toEqual({ id: 'node', text: 'three', children: [] })
    expect(vim.register.current).toEqual({ kind: 'text', value: 'one two ' })
    expect(vim.commandState.lastChange).toEqual({ kind: 'delete', motion: 'w', count: 2 })
  })

  it('changes the current word and enters Insert mode with a text baseline', async () => {
    const { node, input, press, vim } = await textFixture({ id: 'node', text: 'one two', children: [] })
    input.setSelectionRange(0, 0)

    press('c', 'w')

    expect(node().text).toBe(' two')
    expect(vim.register.current).toEqual({ kind: 'text', value: 'one' })
    expect(vim.beginInsert).toHaveBeenCalledWith('node', ' two', 0, { kind: 'change', motion: 'w', count: 1 })
    expect(vim.mode).toBe('insert')
  })

  it('supports end-of-node edits and yank without touching the subtree', async () => {
    const original: TreeNode = { id: 'node', text: 'one two', children: [{ id: 'child', text: 'Child', children: [] }] }
    const { store, node, input, press, vim } = await textFixture(original)
    input.setSelectionRange(4, 4)

    press('y', 'w')

    expect(vim.register.current).toEqual({ kind: 'text', value: 'two' })
    expect(node()).toEqual(original)

    press('D')

    expect(node()).toEqual({ ...original, text: 'one ' })

    store.undo()

    expect(node()).toEqual(original)
  })

  it('finds characters and replaces a counted run', async () => {
    const { node, input, press, store } = await textFixture({ id: 'node', text: 'a.b.c', children: [] })
    input.setSelectionRange(0, 0)

    press('2', 'f', '.')

    expect(input.selectionStart).toBe(3)

    press('2', 'r', 'X')

    expect(node().text).toBe('a.bXX')

    store.undo()

    expect(node().text).toBe('a.b.c')
  })

  it('handles backward and until searches and keeps failed searches stationary', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'a.b.c'
    input.setSelectionRange(0, 0)
    const { handle } = vimHandler(store, { id: 'node', text: input.value, children: [] })
    for (const key of ['t', 'c']) handle(keyEvent(input, key))

    expect(input.selectionStart).toBe(3)

    for (const key of ['T', 'a']) handle(keyEvent(input, key))

    expect(input.selectionStart).toBe(1)

    for (const key of ['f', 'z']) handle(keyEvent(input, key))

    expect(input.selectionStart).toBe(1)
  })

  it('applies backward h operators and inclusive adjacent t ranges', async () => {
    const first = await textFixture({ id: 'node', text: 'abc', children: [] })
    first.input.setSelectionRange(1, 1)

    first.press('d', 'h')

    expect(first.node().text).toBe('bc')

    const second = await textFixture({ id: 'node', text: 'abc', children: [] })
    second.input.setSelectionRange(1, 1)

    second.press('c', 'h')

    expect(second.node().text).toBe('bc')
    expect(second.vim.mode).toBe('insert')
    expect(second.vim.beginInsert).toHaveBeenCalledWith('node', 'bc', 0, {
      kind: 'change',
      motion: 'h',
      count: 1,
    })

    const third = await textFixture({ id: 'node', text: 'aXb', children: [] })
    third.input.setSelectionRange(0, 0)

    third.press('d', 't', 'X')

    expect(third.node().text).toBe('Xb')
  })

  it('applies inclusive end-of-text deletion and leaves a final character available to change', async () => {
    const { node, input, press, vim } = await textFixture({ id: 'node', text: 'abc def', children: [] })
    input.setSelectionRange(4, 4)

    press('d', '$')

    expect(node().text).toBe('abc ')
    expect(vim.register.current).toEqual({ kind: 'text', value: 'def' })
  })

  it('bounds a very large motion count by reaching the end of a short node', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'one two'
    input.setSelectionRange(0, 0)
    const { handle } = vimHandler(store, { id: 'node', text: input.value, children: [] })
    for (const key of '999999999w') handle(keyEvent(input, key))

    expect(input.selectionStart).toBe(6)
  })

  it('repeats the last text edit at the current caret without replacing it on yank', async () => {
    const { node, input, press, store, vim } = await textFixture({ id: 'node', text: 'one two three', children: [] })
    input.setSelectionRange(0, 0)

    press('d', 'w')

    expect(node().text).toBe('two three')

    input.setSelectionRange(4, 4)

    press('y', 'w', '.')

    expect(vim.register.current).toEqual({ kind: 'text', value: 'three' })
    expect(node().text).toBe('two ')

    store.undo()

    expect(node().text).toBe('two three')
    expect(vim.commandState.lastChange).toEqual({ kind: 'delete', motion: 'w', count: 1 })
  })

  it('enters Insert mode at the end of the node with A', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'one two'
    input.setSelectionRange(1, 1)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'one two', children: [] })

    const event = keyEvent(input, 'A')

    handle(event)

    expect(vim.mode).toBe('insert')
    expect(input.selectionStart).toBe(7)
    expect(input.selectionEnd).toBe(7)
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('enters Insert mode at position zero with A on an empty node', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: '', children: [] })

    handle(keyEvent(input, 'A'))

    expect(vim.mode).toBe('insert')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(0)
  })

  it('enters Insert mode at the first non-whitespace character with I', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = '  one two'
    input.setSelectionRange(6, 6)
    const { handle, vim } = vimHandler(store, { id: 'node', text: '  one two', children: [] })

    handle(keyEvent(input, 'I'))

    expect(vim.mode).toBe('insert')
    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(2)
  })

  it.each([false, true])('opens a sibling below with o and above with O (nested: %s)', async (nested) => {
    const node: TreeNode = { id: 'node', text: 'text', children: [] }
    const { store, snapshot, input, dispatch, vim } = await textFixture(
      node,
      'normal',
      nested
        ? {
            document: { roots: [{ id: 'parent', text: 'Parent', children: [node] }] },
            location: { currentParentId: 'parent', selectedNodeId: 'node' },
          }
        : {},
    )
    const siblings = () => (nested ? snapshot().document.roots[0]!.children : snapshot().document.roots)
    input.setSelectionRange(2, 2)
    const below = dispatch('o')

    expect(siblings().map(({ text }) => text)).toEqual(['text', ''])

    const belowId = snapshot().location.selectedNodeId

    expect(belowId).not.toBe('node')
    expect(snapshot().location.currentParentId).toBe(nested ? 'parent' : null)
    expect(snapshot().focus).toMatchObject({ nodeId: belowId, cursor: 0 })
    expect(vim.mode).toBe('insert')
    expect(below.preventDefault).toHaveBeenCalledOnce()

    vim.mode = 'normal'
    const above = dispatch('O')

    expect(siblings().map(({ text }) => text)).toEqual(['text', '', ''])
    expect(siblings()[1]!.id).toBe(snapshot().location.selectedNodeId)
    expect(siblings()[2]!.id).toBe(belowId)
    expect(vim.mode).toBe('insert')
    expect(above.preventDefault).toHaveBeenCalledOnce()

    store.undo()

    expect(siblings().map(({ id }) => id)).toEqual(['node', belowId])

    store.undo()

    expect(siblings().map(({ id }) => id)).toEqual(['node'])
  })

  it('does nothing when O is pressed on the current-parent heading', async () => {
    const { snapshot, dispatch, vim } = await textFixture({ id: 'parent', text: 'Parent', children: [] }, 'normal', {
      location: { currentParentId: 'parent', selectedNodeId: 'parent' },
    })
    const original = snapshot()
    const event = dispatch('O')

    expect(snapshot().document).toEqual(original.document)
    expect(snapshot().location).toEqual(original.location)
    expect(vim.mode).toBe('normal')
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('enters Insert mode at zero with I for an all-whitespace node', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = '   '
    const { handle } = vimHandler(store, { id: 'node', text: '   ', children: [] })

    handle(keyEvent(input, 'I'))

    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(0)
  })

  it('deletes the selected node only after dd', async () => {
    const { snapshot, store, press, vim } = await textFixture({ id: 'node', text: 'text', children: [] })
    const original = snapshot().document

    press('d')

    expect(snapshot().document).toEqual(original)

    press('d')

    expect(snapshot().document.roots).toEqual([{ id: 'generated-0', text: '', children: [] }])
    expect(vim.register.current).toMatchObject({ kind: 'nodes', value: { nodes: [{ id: 'node', text: 'text' }] } })

    store.undo()

    expect(snapshot().document).toEqual(original)
  })

  it('applies counts to node motions and G', async () => {
    const children = Array.from({ length: 12 }, (_, index) => ({
      id: index === 0 ? 'node' : `node-${index}`,
      text: 'text',
      children: [],
    }))
    const { snapshot, input, press, vim } = await textFixture(children[0]!, 'normal', {
      document: { roots: [{ id: 'parent', text: 'parent', children }] },
      location: { currentParentId: 'parent', selectedNodeId: 'node' },
    })
    input.setSelectionRange(0, 0)

    press('3', 'j')

    expect(snapshot().location.selectedNodeId).toBe('node-3')

    press('5', 'k')

    expect(snapshot().location.selectedNodeId).toBe('parent')
    expect(snapshot().focus).toMatchObject({ nodeId: 'parent', cursor: 0 })

    press('1', '0', 'G')

    expect(vim.moveBoundary).toHaveBeenLastCalledWith('last', 10)
  })

  it('yanks, deletes, and puts counted sibling subtrees', async () => {
    const treeDocument = {
      roots: [
        {
          id: 'root',
          text: 'Root',
          children: [
            { id: 'first', text: 'First', children: [] },
            { id: 'second', text: 'Second', children: [] },
          ],
        },
      ],
    }
    const options: RealStoreOptions = {
      document: treeDocument,
      location: { currentParentId: 'root', selectedNodeId: 'first' },
    }
    const node: TreeNode = treeDocument.roots[0]!.children[0]!
    const { store, snapshot, press, vim } = await textFixture(node, 'normal', options)

    press('2', 'y', 'y')

    expect(vim.register.current).toEqual({
      kind: 'nodes',
      value: { nodes: [node, treeDocument.roots[0]!.children[1]], sourceIds: ['first', 'second'] },
    })

    expect(snapshot().document).toEqual(treeDocument)

    press('3', 'p')
    const children = snapshot().document.roots[0]!.children

    expect(children.map(({ text }) => text)).toEqual([
      'First',
      'First',
      'Second',
      'First',
      'Second',
      'First',
      'Second',
      'Second',
    ])
    expect(new Set(children.map(({ id }) => id)).size).toBe(8)

    // A counted put is one undoable command (PRODUCT §20.2.16).
    store.undo()

    expect(snapshot().document).toEqual(treeDocument)

    const deletion = await textFixture(node, 'normal', options)

    deletion.press('3', 'd', 'd')

    expect(deletion.snapshot().document.roots).toEqual([{ id: 'root', text: 'Root', children: [] }])
    expect(deletion.vim.register.current.kind).toBe('nodes')

    // A counted deletion is one undoable command.
    deletion.store.undo()

    expect(deletion.snapshot().document).toEqual(treeDocument)
  })

  it('copies dd text without descendants, retaining the deleted subtree and one-step undo', async () => {
    const node: TreeNode = {
      id: 'node',
      text: 'https://example.com',
      links: [{ start: 0, end: 19, url: 'https://example.com' }],
      children: [{ id: 'child', text: 'child', children: [] }],
    }
    const f = await textFixture(node)

    f.press('d', 'd')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: node.text })
    expect(f.vim.register.current).toEqual({ kind: 'nodes', value: { nodes: [node], sourceIds: ['node'] } })
    expect(f.snapshot().document.roots.some((root) => root.id === node.id)).toBe(false)

    f.store.undo()

    expect(f.snapshot().document.roots).toEqual([node])
  })

  it('captures the image caret before dd changes focus', async () => {
    const f = await textFixture({
      id: 'node',
      text: 'ab',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    f.press('l', 'l', 'd', 'd')

    expect(f.clipboard.content).toEqual({ kind: 'image', attachmentId: 'image' })
    expect(f.vim.register.current.kind).toBe('nodes')
  })

  it('copies the image at the Normal caret without changing the Vim register or document', async () => {
    const node: TreeNode = {
      id: 'node',
      text: 'a',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    }
    const f = await textFixture(node)
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'
    row.append(f.input)
    setNormalCaret(f.input, 0)
    f.press('l')

    const event = f.dispatch('c', { metaKey: true })

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(f.clipboard.content).toEqual({ kind: 'image', attachmentId: 'image' })
    expect(f.vim.register.current).toEqual({ kind: 'empty' })
    expect(f.caret().imageActive).toBe(true)
    expect(f.node()).toEqual(node)

    f.dispatch('a', { metaKey: true })
    f.dispatch('c', { metaKey: true })

    expect(f.clipboard.written?.text).toBe('a')
    expect(f.input.selectionStart).toBe(0)
    expect(f.input.selectionEnd).toBe(1)
  })

  it('keeps the clipboard on empty and multi-node dd but exports a clamped single deletion', async () => {
    const first: TreeNode = { id: 'first', text: 'first', children: [] }
    const last: TreeNode = { id: 'last', text: 'last', children: [] }
    const multiple = await textFixture(first, 'normal', { document: { roots: [first, last] } })

    multiple.press('2', 'd', 'd')

    expect(multiple.clipboard.content).toBeUndefined()

    const clamped = await textFixture(last)

    clamped.press('2', 'd', 'd')

    expect(clamped.clipboard.content).toEqual({ kind: 'text', text: 'last' })

    const empty = await textFixture({ id: 'empty', text: '', children: [] })

    empty.press('d', 'd')

    expect(empty.clipboard.content).toBeUndefined()
  })

  it('does not undo dd or lose its register when external copying fails', async () => {
    const f = await textFixture({ id: 'node', text: 'text', children: [] }, 'normal', {
      services: {
        writeClipboardContent: async () => {
          throw new Error('native copy failed')
        },
      },
    })

    f.press('d', 'd')
    await vi.waitFor(() => expect(f.snapshot().operationError).toBe('native copy failed'))

    expect(f.snapshot().document.roots.some((root) => root.id === 'node')).toBe(false)
    expect(f.vim.register.current.kind).toBe('nodes')

    f.press('p')

    expect(f.snapshot().document.roots.some((root) => root.text === 'text')).toBe(true)
  })

  // @requirement PRODUCT.md §20.2.22
  it('copies operator yanks as plain text and keeps the clipboard for an empty yank', async () => {
    const node: TreeNode = { id: 'node', text: 'one two', children: [] }
    const f = await textFixture(node)
    f.input.setSelectionRange(0, 0)

    f.press('y', 'w')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'one ' })
    expect(f.vim.register.current).toEqual({ kind: 'text', value: 'one ' })

    f.press('Y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'one two' })

    f.press('y', 'i', 'w')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'one' })
    expect(f.node()).toEqual(node)
    expect(f.commandState.lastChange).toBeUndefined()

    const empty = await textFixture({ id: 'empty', text: '', children: [] })

    empty.press('Y')

    expect(empty.clipboard.content).toBeUndefined()
    expect(empty.vim.register.current).toEqual({ kind: 'empty' })
  })

  it('reports an external copy failure of an operator yank and keeps the local register', async () => {
    const f = await textFixture({ id: 'node', text: 'one two', children: [] }, 'normal', {
      services: {
        writeClipboardContent: async () => {
          throw new Error('native copy failed')
        },
      },
    })
    f.input.setSelectionRange(0, 0)

    f.press('y', 'w')
    await vi.waitFor(() => expect(f.snapshot().operationError).toBe('native copy failed'))

    expect(f.vim.register.current).toEqual({ kind: 'text', value: 'one ' })
  })

  it('copies subtree text externally with yy while preserving the subtree register', async () => {
    const node: TreeNode = {
      id: 'node',
      text: 'https://example.com',
      links: [{ start: 0, end: 19, url: 'https://example.com' }],
      children: [{ id: 'child', text: 'child', children: [] }],
    }
    const f = await textFixture(node)
    const before = f.snapshot()
    f.input.setSelectionRange(4, 4)

    f.press('y', 'y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: `${node.text}\n    child` })
    expect(f.snapshot()).toBe(before)
    expect(f.input.selectionStart).toBe(4)
    expect(f.vim.register.current).toEqual({ kind: 'nodes', value: { nodes: [node], sourceIds: ['node'] } })
  })

  it('copies a Visual character selection externally without expanding it to the node', async () => {
    const f = await textFixture({ id: 'node', text: 'one two', children: [] }, 'visual')
    f.input.setSelectionRange(0, 3)

    f.press('y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'one' })
    expect(f.vim.register.current).toEqual({ kind: 'text', value: 'one' })
    expect(f.snapshot().document.roots[0]!.text).toBe('one two')
  })

  it('copies only the attached image with yy on the image caret', async () => {
    const f = await textFixture({
      id: 'node',
      text: 'ab',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    f.press('l', 'l')
    const before = f.caret()

    f.press('y', 'y')

    expect(f.clipboard.content).toEqual({ kind: 'image', attachmentId: 'image' })
    expect(f.caret()).toEqual(before)
  })

  it('copies counted sibling text with yy and copies a clamped single node', async () => {
    const first: TreeNode = { id: 'first', text: 'first', children: [] }
    const last: TreeNode = { id: 'last', text: 'last', children: [] }
    const f = await textFixture(first, 'normal', { document: { roots: [first, last] } })

    f.press('2', 'y', 'y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'first\nlast' })

    f.store.selectNode('last', 0)
    f.press('2', 'y', 'y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'last' })
  })

  it('keeps local yy available and reports an external copy failure', async () => {
    const f = await textFixture({ id: 'node', text: 'text', children: [] }, 'normal', {
      services: {
        writeClipboardContent: async () => {
          throw new Error('native copy failed')
        },
      },
    })

    f.press('y', 'y')
    await vi.waitFor(() => expect(f.snapshot().operationError).toBe('native copy failed'))

    expect(f.vim.register.current.kind).toBe('nodes')

    f.press('p')

    expect(f.snapshot().document.roots).toHaveLength(2)
  })

  it('copies a node subtree with yy and pastes it as a sibling with p on a leaf or P', async () => {
    const node: TreeNode = {
      id: 'node',
      text: 'parent',
      children: [{ id: 'child', text: 'child', children: [] }],
    }
    const { store, snapshot, press, vim } = await textFixture(node)

    press('y')

    expect(snapshot().document.roots).toEqual([node])

    press('y')

    expect(vim.register.current).toEqual({ kind: 'nodes', value: { nodes: [node], sourceIds: ['node'] } })
    expect(vim.register.current).not.toBe(node)

    press('P')
    const beforeId = snapshot().location.selectedNodeId

    expect(snapshot().document.roots.map(({ id }) => id)).toEqual([beforeId, 'node'])

    // A leaf inside the copy: `p` on a leaf is the sibling-after put.
    const copyChildId = snapshot().document.roots[0]!.children[0]!.id

    store.selectNode(copyChildId, 0)
    press('p')
    const afterId = snapshot().location.selectedNodeId
    const children = snapshot().document.roots[0]!.children

    expect(children.map(({ id }) => id)).toEqual([copyChildId, afterId])
    expect(children[1]!.children.map(({ text }) => text)).toEqual(['child'])

    const ids = snapshot().document.roots.flatMap((root) => [root.id, ...root.children.map(({ id }) => id)])

    expect(new Set(ids).size).toBe(ids.length)

    store.undo()
    store.undo()

    expect(snapshot().document.roots).toEqual([node])
  })

  // @requirement PRODUCT.md §20.2.13
  describe('p on a node with children', () => {
    const parent = (): TreeNode => ({
      id: 'parent',
      text: 'parent',
      children: [
        { id: 'c1', text: 'one', children: [] },
        { id: 'c2', text: 'two', children: [] },
      ],
    })

    it('puts the register as the first child like o on an expanded branch', async () => {
      const { store, snapshot, press, vim } = await textFixture(parent())

      store.applyFold('open', 'parent')
      vim.register.current = {
        kind: 'nodes',
        value: { nodes: [{ id: 'src', text: 'copy', children: [] }], sourceIds: ['src'] },
      }

      press('p')
      const state = snapshot()

      expect(state.document.roots.map(({ id }) => id)).toEqual(['parent'])

      const children = state.document.roots[0]!.children

      expect(children.map(({ text }) => text)).toEqual(['copy', 'one', 'two'])
      expect(state.location).toEqual({ currentParentId: null, selectedNodeId: children[0]!.id })
      expect(state.expansion.expandedIds.has('parent')).toBe(true)

      store.undo()

      expect(snapshot().document.roots[0]!.children.map(({ text }) => text)).toEqual(['one', 'two'])
    })

    it('keeps P as a sibling before', async () => {
      const { snapshot, press, vim } = await textFixture(parent())
      vim.register.current = {
        kind: 'nodes',
        value: { nodes: [{ id: 'src', text: 'copy', children: [] }], sourceIds: ['src'] },
      }

      press('P')

      expect(snapshot().document.roots.map(({ text }) => text)).toEqual(['copy', 'parent'])
      expect(snapshot().document.roots[1]!.children).toHaveLength(2)
    })

    it('puts a counted forest as first children and gp leaves the selection on the old first child', async () => {
      const { store, snapshot, press, vim } = await textFixture(parent())

      store.applyFold('open', 'parent')
      vim.register.current = {
        kind: 'nodes',
        value: {
          nodes: [
            { id: 's1', text: 'S1', children: [] },
            { id: 's2', text: 'S2', children: [] },
          ],
          sourceIds: ['s1', 's2'],
        },
      }

      press('2', 'g', 'p')
      const children = snapshot().document.roots[0]!.children

      expect(children.map(({ text }) => text)).toEqual(['S1', 'S2', 'S1', 'S2', 'one', 'two'])
      expect(snapshot().location.selectedNodeId).toBe('c1')
    })

    it('leaves a text register to the text put', async () => {
      const { snapshot, press, vim } = await textFixture(parent())
      vim.register.current = { kind: 'text', value: 'abc' }

      press('p')

      expect(snapshot().document.roots[0]!.children).toHaveLength(2)
      expect(snapshot().document.roots[0]!.text).toBe('parentabc')
    })

    it('reports an error and changes nothing when the node is put into itself', async () => {
      const { store, snapshot, press } = await textFixture(parent())

      store.applyFold('open', 'parent')
      const before = snapshot().document

      press('y')
      press('y')
      press('p')

      expect(snapshot().document).toBe(before)
      expect(snapshot().operationError).toBe('Cannot paste a node into one of its descendants.')
    })
  })

  it('enters the selected node after gd and resyncs the image caret', async () => {
    const { snapshot, press, vim } = await textFixture({
      id: 'node',
      text: 'Parent',
      children: [{ id: 'child', text: 'Child', children: [] }],
    })
    const original = snapshot().document

    press('g')

    expect(snapshot().location).toEqual({ currentParentId: null, selectedNodeId: 'node' })

    press('d')

    expect(snapshot().location).toEqual({ currentParentId: 'node', selectedNodeId: 'child' })
    expect(snapshot().document).toEqual(original)
    expect(vim.syncImageCaretToFocus).toHaveBeenCalledOnce()
  })

  it('leaves the current node with Ctrl+o in Normal mode', async () => {
    const child: TreeNode = { id: 'child', text: 'Child', children: [] }
    const { snapshot, input, dispatch, vim } = await textFixture(child, 'normal', {
      document: { roots: [{ id: 'parent', text: 'Parent', children: [child] }] },
      location: { currentParentId: 'parent', selectedNodeId: 'child' },
    })
    input.setSelectionRange(2, 2)
    const event = dispatch('o', { ctrlKey: true })

    expect(snapshot().location).toEqual({ currentParentId: null, selectedNodeId: 'parent' })
    expect(vim.syncImageCaretToFocus).toHaveBeenCalledOnce()
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('blocks an unhandled Ctrl-modified key in every non-Insert Vim mode instead of letting it reach native editing', () => {
    for (const mode of ['normal', 'replace', 'visual', 'visual-node'] as const) {
      const store = createStore()
      const input = document.createElement('textarea')
      input.value = 'text'
      const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, mode)
      vim.commandState.pending = { count: '', motionCount: '', operator: 'd' }

      const event = keyEvent(input, 'w', { ctrlKey: true })

      handle(event)

      expect(event.preventDefault, mode).toHaveBeenCalledOnce()
      expect(vim.commandState.pending, mode).toBeUndefined()
      expect(store.leave, mode).not.toHaveBeenCalled()
      expect(store.enter, mode).not.toHaveBeenCalled()
      expect(store.undo, mode).not.toHaveBeenCalled()
      expect(store.redo, mode).not.toHaveBeenCalled()
    }
  })

  it('leaves Ctrl-modified keys unblocked in Insert mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'insert')

    const event = keyEvent(input, 'w', { ctrlKey: true })

    handle(event)

    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('moves to the first and last nodes with gg and G', () => {
    const store = createStore()
    vi.mocked(store.getSnapshot).mockReturnValue({
      status: 'ready',
      document: {
        roots: [
          {
            id: 'parent',
            text: 'parent',
            children: Array.from({ length: 12 }, (_, index) => ({
              id: index === 0 ? 'node' : `node-${index}`,
              text: 'text',
              children: [],
            })),
          },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'node' },
    } as never)
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'g'))
    handle(keyEvent(input, 'g'))
    handle(keyEvent(input, 'G'))

    expect(vim.moveBoundary).toHaveBeenNthCalledWith(1, 'parent')
    expect(vim.moveBoundary).toHaveBeenNthCalledWith(2, 'last')
  })

  it('moves by viewport positions with H, M, L, Ctrl+d, and Ctrl+u', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })
    const events = [
      keyEvent(input, 'H'),
      keyEvent(input, 'M'),
      keyEvent(input, 'L'),
      keyEvent(input, 'd', { ctrlKey: true }),
      keyEvent(input, 'u', { ctrlKey: true }),
    ]

    for (const event of events) handle(event)

    expect(vim.moveViewport).toHaveBeenNthCalledWith(1, 'node', 'top', 4, 1)
    expect(vim.moveViewport).toHaveBeenNthCalledWith(2, 'node', 'middle', 4, 1)
    expect(vim.moveViewport).toHaveBeenNthCalledWith(3, 'node', 'bottom', 4, 1)
    expect(vim.moveViewport).toHaveBeenNthCalledWith(4, 'node', 'half-down', 4)
    expect(vim.moveViewport).toHaveBeenNthCalledWith(5, 'node', 'half-up', 4)
    // macOS binds Ctrl+D to a forward delete in text fields, so every motion must keep the native default out.
    for (const event of events) expect(event.preventDefault, event.key).toHaveBeenCalledOnce()
  })

  it('passes a pending count to H, M, and L instead of discarding it', () => {
    for (const [key, motion] of [
      ['H', 'top'],
      ['M', 'middle'],
      ['L', 'bottom'],
    ] as const) {
      const store = createStore()
      const input = document.createElement('textarea')
      input.value = 'text'
      const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })
      vim.commandState.pending = { count: '3', motionCount: '' }

      handle(keyEvent(input, key))

      expect(vim.moveViewport, key).toHaveBeenCalledWith('node', motion, 4, 3)
      expect(vim.commandState.pending, key).toBeUndefined()
    }
  })

  it('undoes with u and redoes with Ctrl+r in Normal mode', async () => {
    const { node, input, press, dispatch, vim } = await textFixture({ id: 'node', text: 'text', children: [] })
    input.setSelectionRange(0, 0)

    press('x')

    expect(node().text).toBe('ext')

    press('u')

    expect(node().text).toBe('text')

    dispatch('r', { ctrlKey: true })

    expect(node().text).toBe('ext')
    expect(vim.syncImageCaretToFocus).toHaveBeenCalledTimes(2)
  })

  // Ctrl+r is dispatched outside handleVimKey, so it used to redo while the same unfinished command
  // followed by u correctly made no change.
  it('discards an unfinished Normal-mode command instead of undoing or redoing', () => {
    const unfinished: VimPendingCommand[] = [
      { count: '3', motionCount: '' },
      { count: '', motionCount: '', operator: 'd' },
      { count: '', motionCount: '', prefix: 'g' },
      { count: '', motionCount: '', prefix: 'z' },
      { count: '', motionCount: '', awaiting: 'r' },
      { count: '', motionCount: '', awaiting: 'f' },
    ]

    for (const pending of unfinished) {
      for (const key of ['u', 'r'] as const) {
        // `gu` is the lowercase operator, so `u` after the `g` prefix continues that command.
        if (key === 'u' && pending.prefix === 'g') continue
        const store = createStore()
        const input = document.createElement('textarea')
        input.value = 'text'
        const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })
        vim.commandState.pending = { ...pending }
        const context = `${JSON.stringify(pending)} then ${key === 'u' ? 'u' : 'Ctrl+r'}`

        handle(keyEvent(input, key, key === 'r' ? { ctrlKey: true } : {}))

        expect(store.undo, context).not.toHaveBeenCalled()
        expect(store.redo, context).not.toHaveBeenCalled()
        expect(vim.commandState.pending, context).toBeUndefined()
      }
    }
  })

  it('discards an unfinished Normal-mode command instead of leaving the current parent with Ctrl+o', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })
    vim.commandState.pending = { count: '', motionCount: '', operator: 'd' }

    handle(keyEvent(input, 'o', { ctrlKey: true }))

    expect(store.leave).not.toHaveBeenCalled()
    expect(vim.commandState.pending).toBeUndefined()
  })

  it('discards a pending count instead of moving by half a page with Ctrl+d and Ctrl+u', () => {
    for (const key of ['d', 'u'] as const) {
      const store = createStore()
      const input = document.createElement('textarea')
      input.value = 'text'
      const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })
      vim.commandState.pending = { count: '3', motionCount: '' }

      handle(keyEvent(input, key, { ctrlKey: true }))

      expect(vim.moveViewport, key).not.toHaveBeenCalled()
      expect(vim.commandState.pending, key).toBeUndefined()
    }
  })

  it('commits and ends a pending Replace session before undoing it', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'replace')
    const finishReplace = vi.fn(() => true)
    vim.finishReplace = finishReplace

    handle(keyEvent(input, 'z', { metaKey: true }))

    expect(finishReplace).toHaveBeenCalledWith(input, 'history')
    expect(finishReplace.mock.invocationCallOrder[0]).toBeLessThan(
      (store.undo as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!,
    )
    expect(store.undo).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')
    expect(vim.syncImageCaretToFocus).toHaveBeenCalledOnce()
  })

  it('commits and ends a pending Replace session before Cmd+Shift+Z redo', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'replace')
    const finishReplace = vi.fn(() => true)
    vim.finishReplace = finishReplace

    handle(keyEvent(input, 'z', { metaKey: true, shiftKey: true }))

    expect(finishReplace).toHaveBeenCalledWith(input, 'history')
    expect(finishReplace.mock.invocationCallOrder[0]).toBeLessThan(
      (store.redo as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!,
    )
    expect(store.redo).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')
    expect(vim.syncImageCaretToFocus).toHaveBeenCalledOnce()
  })

  it('finishes a pending Insert session before Cmd+Z undoes it, staying in Insert mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'insert')
    const finishInsert = vi.fn()
    vim.finishInsert = finishInsert

    handle(keyEvent(input, 'z', { metaKey: true }))

    expect(finishInsert).toHaveBeenCalledWith(input)
    expect(finishInsert.mock.invocationCallOrder[0]).toBeLessThan(
      (store.undo as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!,
    )
    expect(store.undo).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('insert')
  })

  // Cmd+P has no command (ADR 0050): it must not reach Vim as `p` or end the editing session.
  it.each(['normal', 'replace'] as const)('leaves %s mode and a pending command alone on Cmd+P', (mode) => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, mode)
    vim.commandState.pending = { count: '2', motionCount: '', prefix: 'g' }
    const pending = vim.commandState.pending
    vim.finishReplace = vi.fn(() => true)

    handle(keyEvent(input, 'p', { metaKey: true }))

    expect(vim.mode).toBe(mode)
    expect(vim.finishReplace).not.toHaveBeenCalled()
    expect(vim.commandState.pending).toBe(pending)
    expect(store.paste).not.toHaveBeenCalled()
    expect(store.pasteNodeForest).not.toHaveBeenCalled()
  })

  it('commits and ends a pending Replace session before Cmd+. enters the selected node', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'replace')
    const finishReplace = vi.fn(() => true)
    vim.finishReplace = finishReplace

    handle(keyEvent(input, '.', { metaKey: true }))

    expect(finishReplace).toHaveBeenCalledWith(input)
    expect(finishReplace.mock.invocationCallOrder[0]).toBeLessThan(
      (store.enter as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!,
    )
    expect(store.enter).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')
  })

  it('commits and ends a pending Replace session before Cmd+, leaves the current parent', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'replace')
    const finishReplace = vi.fn(() => true)
    vim.finishReplace = finishReplace

    handle(keyEvent(input, ',', { metaKey: true }))

    expect(finishReplace).toHaveBeenCalledWith(input)
    expect(finishReplace.mock.invocationCallOrder[0]).toBeLessThan(
      (store.leave as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!,
    )
    expect(store.leave).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')
  })

  it('commits and ends a pending Replace session before Cmd+Backspace deletes the node', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'replace')
    const finishReplace = vi.fn(() => true)
    vim.finishReplace = finishReplace

    handle(keyEvent(input, 'Backspace', { metaKey: true }))

    expect(finishReplace).toHaveBeenCalledWith(input)
    expect(finishReplace.mock.invocationCallOrder[0]).toBeLessThan(
      (store.deleteSelected as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!,
    )
    expect(store.deleteSelected).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')
  })

  it('finishes a pending Insert session before Cmd+. and Cmd+Backspace, staying in Insert mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'insert')
    const finishInsert = vi.fn()
    vim.finishInsert = finishInsert

    handle(keyEvent(input, '.', { metaKey: true }))
    handle(keyEvent(input, 'Backspace', { metaKey: true }))

    expect(finishInsert).toHaveBeenNthCalledWith(1, input)
    expect(finishInsert).toHaveBeenNthCalledWith(2, input)
    expect(store.enter).toHaveBeenCalledOnce()
    expect(store.deleteSelected).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('insert')
  })

  it('resyncs the image caret after Cmd+Z, Cmd+Shift+Z, and Cmd+, in Normal mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'z', { metaKey: true }))
    handle(keyEvent(input, 'z', { metaKey: true, shiftKey: true }))
    handle(keyEvent(input, ',', { metaKey: true }))

    expect(store.undo).toHaveBeenCalledOnce()
    expect(store.redo).toHaveBeenCalledOnce()
    expect(store.leave).toHaveBeenCalledOnce()
    expect(vim.syncImageCaretToFocus).toHaveBeenCalledTimes(3)
  })

  it('clears a whole-node Visual g prefix on Escape so a following d does not run gd', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')
    const exit = vi.fn()
    vim.nodeVisual = {
      enter: vi.fn(() => true),
      move: vi.fn(),
      swap: vi.fn(),
      exit,
      command: vi.fn(),
      shift: vi.fn(),
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }

    handle(keyEvent(input, 'g'))

    expect(vim.commandState.pending).toEqual({ count: '', motionCount: '', prefix: 'g' })

    handle(keyEvent(input, 'Escape'))

    expect(exit).toHaveBeenCalledOnce()
    expect(vim.commandState.pending).toBeUndefined()

    handle(keyEvent(input, 'd'))

    expect(store.enter).not.toHaveBeenCalled()
  })

  it('clears a whole-node Visual g prefix on V exit', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')
    const exit = vi.fn()
    vim.nodeVisual = {
      enter: vi.fn(() => true),
      move: vi.fn(),
      swap: vi.fn(),
      exit,
      command: vi.fn(),
      shift: vi.fn(),
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }

    handle(keyEvent(input, 'g'))
    handle(keyEvent(input, 'V'))

    expect(exit).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')
    expect(vim.commandState.pending).toBeUndefined()

    handle(keyEvent(input, 'd'))

    expect(store.enter).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    { name: 'Cmd+.', key: '.', options: { metaKey: true }, command: 'enter' },
    { name: 'Cmd+,', key: ',', options: { metaKey: true }, command: 'leave' },
    { name: 'Cmd+Backspace', key: 'Backspace', options: { metaKey: true }, command: 'deleteSelected' },
    { name: 'Cmd+Z', key: 'z', options: { metaKey: true }, command: 'undo' },
    { name: 'Cmd+Shift+Z', key: 'z', options: { metaKey: true, shiftKey: true }, command: 'redo' },
  ] as const)('ends character Visual mode and its range before $name', ({ key, options, command }) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'visual')
    setVisualRange(vim.commandState, 'node', 0, 1, true)
    vim.commandState.pending = { count: '', motionCount: '', prefix: 'i' }

    handle(keyEvent(input, key, options))

    expect(store[command]).toHaveBeenCalledOnce()
    expect(vim.mode).toBe('normal')
    expect(vim.commandState.visualAnchor).toBeUndefined()
    expect(vim.commandState.visualFocus).toBeUndefined()
    expect(vim.commandState.pending).toBeUndefined()
    // The `gv` memory keeps the selection the command ended.
    expect(vim.commandState.lastVisual).toEqual({ kind: 'text', nodeId: 'node', anchor: 0, focus: 1, hadText: true })
  })

  it.each([
    { name: 'Cmd+.', key: '.', options: { metaKey: true } },
    { name: 'Cmd+,', key: ',', options: { metaKey: true } },
    { name: 'Cmd+Backspace', key: 'Backspace', options: { metaKey: true } },
    { name: 'Cmd+Z', key: 'z', options: { metaKey: true } },
    { name: 'Cmd+Shift+Z', key: 'z', options: { metaKey: true, shiftKey: true } },
    { name: 'Cmd+A', key: 'a', options: { metaKey: true } },
  ])('clears a Normal-mode pending command before $name', ({ key, options }) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'd'))

    expect(vim.commandState.pending).toBeDefined()

    handle(keyEvent(input, key, options))

    expect(vim.commandState.pending).toBeUndefined()
    // Cmd+A selects everything as a Visual selection; the other commands stay in Normal mode.
    expect(vim.mode).toBe(key === 'a' ? 'visual' : 'normal')
    if (key === '.') expect(store.enter).toHaveBeenCalledOnce()
    else if (key === ',') expect(store.leave).toHaveBeenCalledOnce()
    else if (key === 'Backspace') expect(store.deleteSelected).toHaveBeenCalledOnce()
    else if (key === 'z') expect(options.shiftKey ? store.redo : store.undo).toHaveBeenCalledOnce()
    else expect(input.selectionEnd).toBe(input.value.length)
  })

  it('toggles the selected node fold on Cmd+E and clears a pending Normal-mode command', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'd'))

    handle(keyEvent(input, 'e', { metaKey: true }))

    expect(store.applyFold).toHaveBeenCalledExactlyOnceWith('toggle', 'node')
    expect(vim.commandState.pending).toBeUndefined()
    expect(vim.mode).toBe('normal')
  })

  it('toggles the fold on Cmd+E without leaving Insert mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'insert')

    handle(keyEvent(input, 'e', { metaKey: true }))

    expect(store.applyFold).toHaveBeenCalledExactlyOnceWith('toggle', 'node')
    expect(vim.mode).toBe('insert')
  })

  it('ignores Cmd+Shift+E and plain e as fold toggles', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'insert')

    handle(keyEvent(input, 'e', { metaKey: true, shiftKey: true }))
    handle(keyEvent(input, 'e'))

    expect(store.applyFold).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §2.5
  describe('Cmd+Enter strikethrough', () => {
    const node: TreeNode = { id: 'node', text: 'text', children: [] }

    function textInput(): HTMLTextAreaElement {
      const input = document.createElement('textarea')
      input.value = 'text'
      return input
    }

    it('toggles the node in standard editing', () => {
      const store = createStore()
      const input = textInput()
      const event = keyEvent(input, 'Enter', { metaKey: true })

      handler(store, node).handle(event)

      expect(store.toggleStrikethrough).toHaveBeenCalledExactlyOnceWith('node', 'node')
      expect(event.preventDefault).toHaveBeenCalled()
    })

    it('toggles the node in Normal mode and clears a pending command', () => {
      const store = createStore()
      const input = textInput()
      const { handle, vim } = vimHandler(store, node)

      handle(keyEvent(input, 'd'))

      handle(keyEvent(input, 'Enter', { metaKey: true }))

      expect(store.toggleStrikethrough).toHaveBeenCalledExactlyOnceWith('node', 'node')
      expect(vim.commandState.pending).toBeUndefined()
      expect(vim.mode).toBe('normal')
      // The aborted `d` must not have taken the key as `dy`, so no text operator ran.
      expect(store.replaceTextRange).not.toHaveBeenCalled()
    })

    it('leaves the saved change for . unchanged', () => {
      const store = createStore()
      const input = textInput()
      const { handle, vim } = vimHandler(store, node)
      const saved = { kind: 'structural-join', span: 2 } as const
      vim.commandState.lastChange = saved

      handle(keyEvent(input, 'Enter', { metaKey: true }))

      expect(vim.commandState.lastChange).toBe(saved)
    })

    it('toggles the node without leaving Insert mode or finishing its session', () => {
      const store = createStore()
      const input = textInput()
      const { handle, vim } = vimHandler(store, node, 'insert')

      handle(keyEvent(input, 'Enter', { metaKey: true }))

      expect(store.toggleStrikethrough).toHaveBeenCalledExactlyOnceWith('node', 'node')
      expect(vim.finishInsert).not.toHaveBeenCalled()
      expect(vim.mode).toBe('insert')
    })

    it('commits a pending Replace edit without rewriting the DOM, then returns to Normal', () => {
      const store = createStore()
      const input = textInput()
      const { handle, vim } = vimHandler(store, node, 'replace')
      const order: string[] = []
      vim.finishReplace = vi.fn(() => {
        order.push('commit')
        return true
      })
      vi.mocked(store.toggleStrikethrough).mockImplementation(() => {
        order.push('toggle')
        return true
      })

      handle(keyEvent(input, 'Enter', { metaKey: true }))

      expect(vim.finishReplace).toHaveBeenCalledExactlyOnceWith(input, 'preserve-selection')
      expect(order).toEqual(['commit', 'toggle'])
      expect(vim.mode).toBe('normal')
    })

    it('toggles the current node in character Visual mode and keeps the mode and its range', () => {
      const store = createStore()
      const input = textInput()
      const { handle, vim } = vimHandler(store, node, 'visual')
      setVisualRange(vim.commandState, 'node', 0, 2, true)

      handle(keyEvent(input, 'Enter', { metaKey: true }))

      expect(store.toggleStrikethrough).toHaveBeenCalledExactlyOnceWith('node', 'node')
      expect(vim.mode).toBe('visual')
      // The toggle neither replaces the selection nor moves to another node, so `d` still deletes it.
      expect([vim.commandState.visualAnchor, vim.commandState.visualFocus]).toEqual([0, 2])
    })

    it('toggles the whole-node Visual range and returns to Normal mode', () => {
      const store = createStore()
      const input = textInput()
      const { handle, vim } = vimHandler(store, node, 'visual-node')
      const exit = vi.fn()
      vim.nodeVisual = {
        enter: vi.fn(() => true),
        move: vi.fn(),
        swap: vi.fn(),
        exit,
        command: vi.fn(),
        shift: vi.fn(),
        join: vi.fn(),
        selection: vi.fn(() => ({ anchorId: 'first', focusId: 'node' })),
      }

      handle(keyEvent(input, 'Enter', { metaKey: true }))

      expect(store.toggleStrikethrough).toHaveBeenCalledExactlyOnceWith('first', 'node')
      expect(exit).toHaveBeenCalledOnce()
      expect(vim.mode).toBe('normal')
    })

    it('claims Cmd+Shift+Enter and Cmd+Option+Enter without toggling or creating a node', () => {
      const store = createStore()
      const input = textInput()
      const { handle } = vimHandler(store, node, 'insert')
      const shifted = keyEvent(input, 'Enter', { metaKey: true, shiftKey: true })
      const optioned = keyEvent(input, 'Enter', { metaKey: true, altKey: true })

      handle(shifted)
      handle(optioned)

      expect(shifted.preventDefault).toHaveBeenCalled()
      expect(optioned.preventDefault).toHaveBeenCalled()
      expect(store.toggleStrikethrough).not.toHaveBeenCalled()
      expect(store.createSiblingOrFirstChild).not.toHaveBeenCalled()
    })

    it('leaves plain Enter creating a node in Insert mode', () => {
      const store = createStore()
      const input = textInput()
      const { handle } = vimHandler(store, node, 'insert')

      handle(keyEvent(input, 'Enter'))

      expect(store.toggleStrikethrough).not.toHaveBeenCalled()
      expect(store.createSiblingOrFirstChild).toHaveBeenCalledOnce()
    })

    it('does not open the image preview on an attached node', () => {
      const store = createStore()
      const input = textInput()
      const attached: TreeNode = { ...node, attachment: { id: 'image', mimeType: 'image/png' } }
      const { handle, onPreviewAttachment } = handler(store, attached)

      handle(keyEvent(input, 'Enter', { metaKey: true }))

      expect(store.toggleStrikethrough).toHaveBeenCalledExactlyOnceWith('node', 'node')
      expect(onPreviewAttachment).not.toHaveBeenCalled()
    })
  })

  it('clears a Normal-mode g prefix before Cmd+.', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'g'))

    expect(vim.commandState.pending).toEqual({ count: '', motionCount: '', prefix: 'g' })

    handle(keyEvent(input, '.', { metaKey: true }))

    expect(store.enter).toHaveBeenCalledOnce()
    expect(vim.commandState.pending).toBeUndefined()
  })

  it('clears a Normal-mode z prefix before Cmd+.', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'z'))

    expect(vim.commandState.pending).toEqual({ count: '', motionCount: '', prefix: 'z' })

    handle(keyEvent(input, '.', { metaKey: true }))

    expect(store.enter).toHaveBeenCalledOnce()
    expect(vim.commandState.pending).toBeUndefined()
    expect(vim.fold).not.toHaveBeenCalled()
  })

  it.each([
    { keys: ['z', 'c'], command: 'close' },
    { keys: ['z', 'o'], command: 'open' },
    { keys: ['z', 'a'], command: 'toggle' },
    { keys: ['z', 'C'], command: 'close-recursive' },
    { keys: ['z', 'O'], command: 'open-recursive' },
    { keys: ['z', 'M'], command: 'close-all' },
    { keys: ['z', 'R'], command: 'open-all' },
  ])('dispatches the $command fold command for $keys', ({ keys, command }) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    for (const key of keys) handle(keyEvent(input, key))

    expect(vim.fold).toHaveBeenCalledExactlyOnceWith(command, 'node')
    expect(vim.commandState.pending).toBeUndefined()
  })

  it('ignores an unrecognized z key without editing or continuing the command', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'z'))
    handle(keyEvent(input, 'q'))

    expect(vim.fold).not.toHaveBeenCalled()
    expect(vim.commandState.pending).toBeUndefined()
    expect(store.replaceTextRange).not.toHaveBeenCalled()
  })

  it('discards a pending count and runs the fold command once', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, '3'))
    handle(keyEvent(input, 'z'))
    handle(keyEvent(input, 'c'))

    expect(vim.fold).toHaveBeenCalledExactlyOnceWith('close', 'node')
    expect(vim.commandState.pending).toBeUndefined()
  })

  it('clears a pending z prefix on Escape without dispatching a fold', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'z'))
    handle(keyEvent(input, 'Escape'))

    expect(vim.fold).not.toHaveBeenCalled()
    expect(vim.commandState.pending).toBeUndefined()
    expect(vim.mode).toBe('normal')
  })

  it('leaves a z key unhandled in character Visual mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'visual')

    handle(keyEvent(input, 'z'))

    expect(vim.fold).not.toHaveBeenCalled()
    expect(vim.mode).toBe('visual')
    expect(vim.commandState.pending).toBeUndefined()
  })

  it('leaves a z key unhandled in whole-node Visual mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'visual-node')
    const exit = vi.fn()
    vim.nodeVisual = {
      enter: vi.fn(() => true),
      move: vi.fn(),
      swap: vi.fn(),
      exit,
      command: vi.fn(),
      shift: vi.fn(),
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }
    const event = keyEvent(input, 'z')

    handle(event)

    expect(vim.fold).not.toHaveBeenCalled()
    expect(exit).not.toHaveBeenCalled()
    expect(vim.mode).toBe('visual-node')
    expect(vim.commandState.pending).toBeUndefined()
    expect(event.preventDefault).toHaveBeenCalled()
  })

  it('keeps a pending fold prefix across the Shift keydown of a capital key', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'z'))
    // A physical keyboard fires Shift's own keydown before the capital key that follows it.
    handle(keyEvent(input, 'Shift', { shiftKey: true }))

    expect(vim.commandState.pending).toEqual({ count: '', motionCount: '', prefix: 'z' })

    handle(keyEvent(input, 'O'))

    expect(vim.fold).toHaveBeenCalledExactlyOnceWith('open-recursive', 'node')
    expect(vim.commandState.pending).toBeUndefined()
  })

  it.each([
    { key: 'Shift', options: { shiftKey: true } },
    { key: 'CapsLock', options: {} },
    { key: 'NumLock', options: {} },
    { key: 'ScrollLock', options: {} },
    { key: 'Fn', options: {} },
    { key: 'FnLock', options: {} },
    { key: 'AltGraph', options: {} },
    { key: 'Dead', options: {} },
    { key: 'Compose', options: {} },
    { key: 'Process', options: {} },
    { key: 'Unidentified', options: {} },
    { key: 'Control', options: { ctrlKey: true } },
    { key: 'Meta', options: { metaKey: true } },
    { key: 'Alt', options: { altKey: true } },
  ])('keeps a pending fold prefix through the neutral $key keydown', ({ key, options }) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'z'))
    handle(keyEvent(input, key, options))

    expect(vim.commandState.pending).toEqual({ count: '', motionCount: '', prefix: 'z' })

    handle(keyEvent(input, 'c'))

    expect(vim.fold).toHaveBeenCalledExactlyOnceWith('close', 'node')
  })

  it.each(['Process', 'Unidentified'])(
    'clears a pending fold prefix through composition started by a %s keydown',
    (imeKey) => {
      const store = createStore()
      const input = document.createElement('textarea')
      input.value = 'text'
      input.setSelectionRange(2, 2)
      let composing = false
      const { handle, vim, commandState } = vimHandler(
        store,
        { id: 'node', text: 'text', children: [] },
        'normal',
        () => composing,
      )

      // Chromium can report the keydown that begins composition before `compositionstart` sets the
      // composing state, as `Process` (keyCode 229) or `Unidentified`. It is not the command key, so
      // the pending `z` must survive it and stay available for the composition path to clear.
      handle(keyEvent(input, 'z'))
      handle(keyEvent(input, imeKey))

      expect(commandState.pending).toEqual({ count: '', motionCount: '', prefix: 'z' })

      // `compositionstart` then clears the unfinished command — the same production `clearPending`
      // call `node-input-text-handlers.ts` makes — and the composed keydown is ignored because the
      // composing state is set.
      clearPending(commandState)
      composing = true

      handle(keyEvent(input, 'Enter'))

      expect(commandState.pending).toBeUndefined()
      expect(vim.fold).not.toHaveBeenCalled()
      expect(store.createSiblingOrFirstChild).not.toHaveBeenCalled()
      expect(store.replaceTextRange).not.toHaveBeenCalled()
      expect(input.value).toBe('text')
      expect(input.selectionStart).toBe(2)
      expect(input.selectionEnd).toBe(2)
    },
  )

  it.each(['w', 'x', 'Enter'])('ignores a keydown the native composition flag marks as composing: %s', (key) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'one two'
    input.setSelectionRange(0, 0)
    const { handle, commandState } = vimHandler(store, { id: 'node', text: input.value, children: [] })

    // The keydown that begins composition can arrive before `compositionstart` sets React's
    // composing state, so the native event flag is the only signal that the key belongs to the input
    // method. It must run no command — a motion (`w`), a text edit (`x`), or a structural command
    // (`Enter`) — and must stay available to the IME instead of being prevented and consumed.
    const event = keyEvent(input, key, { isComposing: true })

    handle(event)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(0)
    expect(commandState.pending).toBeUndefined()
    expect(store.moveHorizontal).not.toHaveBeenCalled()
    expect(store.replaceTextRange).not.toHaveBeenCalled()
    expect(store.createSiblingOrFirstChild).not.toHaveBeenCalled()
    expect(store.endTextSession).not.toHaveBeenCalled()
  })

  it('keeps a pending operator through a keydown the native composition flag marks as composing', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'one two'
    input.setSelectionRange(0, 0)
    const { handle, commandState } = vimHandler(store, { id: 'node', text: input.value, children: [] })

    handle(keyEvent(input, 'd'))
    handle(keyEvent(input, 'w', { isComposing: true }))

    // The composition keydown must not complete `dw`; `compositionstart` clears the unfinished
    // command itself, so it stays available for that path.
    expect(commandState.pending).toEqual({ count: '', motionCount: '', operator: 'd' })
    expect(store.replaceTextRange).not.toHaveBeenCalled()
  })

  it('does not type a keydown the native composition flag marks as composing in Replace mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abcd'
    input.setSelectionRange(2, 3)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'abcd', children: [] }, 'replace')

    const event = keyEvent(input, 'X', { isComposing: true })

    handle(event)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(vim.handleReplaceKey).not.toHaveBeenCalled()
    expect(vim.finishReplace).not.toHaveBeenCalled()
    expect(input.value).toBe('abcd')
    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(3)
    expect(store.replaceTextRange).not.toHaveBeenCalled()
  })

  it('does not end an Insert session for an Escape the native composition flag marks as composing', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'insert')

    const event = keyEvent(input, 'Escape', { isComposing: true })

    handle(event)

    // The first Escape during composition cancels the composition, so the Insert session must
    // survive it; the IME owns the event and the handler must not consume it.
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(vim.finishInsert).not.toHaveBeenCalled()
    expect(vim.setMode).not.toHaveBeenCalled()
    expect(vim.mode).toBe('insert')
    expect(store.endTextSession).not.toHaveBeenCalled()
  })

  it('keeps a pending operator and an awaited character across a bare Shift keydown', async () => {
    const { node, input, press, dispatch } = await textFixture({ id: 'node', text: 'abc def', children: [] })
    input.setSelectionRange(4, 4)

    press('d')
    dispatch('Shift', { shiftKey: true })
    press('$')

    expect(node().text).toBe('abc ')

    input.setSelectionRange(0, 0)

    press('r')
    dispatch('Shift', { shiftKey: true })
    press('A')

    expect(node().text).toBe('Abc ')
  })

  // Auto-repeat: holding a key sends keydowns with `repeat: true`, and the handler treats each as
  // one more ordinary press. `z`, `r`, `g`, and operator keys change pending state on the first
  // press, so the repeat completes or consumes that state. `l` follows each repeat because a
  // prefix that wrongly stayed pending would swallow it as an unrecognized key, and the repeat
  // event's `preventDefault` keeps the held key out of native editing.
  it('treats a repeated z keydown as the second press of the fold prefix', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'one two'
    input.setSelectionRange(0, 0)
    const { handle, vim, commandState } = vimHandler(store, { id: 'node', text: input.value, children: [] })

    handle(keyEvent(input, 'z'))

    expect(commandState.pending).toEqual({ count: '', motionCount: '', prefix: 'z' })

    const repeat = keyEvent(input, 'z', { repeat: true })

    handle(repeat)

    // `zz` is not one of the implemented fold keys, so the repeat consumes the prefix as an
    // ordinary second press and dispatches no fold.
    expect(vim.fold).not.toHaveBeenCalled()
    expect(commandState.pending).toBeUndefined()
    expect(store.replaceTextRange).not.toHaveBeenCalled()
    expect(input.value).toBe('one two')
    expect(input.selectionStart).toBe(0)
    expect(repeat.preventDefault).toHaveBeenCalledOnce()

    handle(keyEvent(input, 'l'))

    expect(input.selectionStart).toBe(1)
    expect(vim.fold).not.toHaveBeenCalled()
  })

  it('treats a repeated r keydown as the awaited replacement character', async () => {
    const { node, input, press, dispatch, commandState } = await textFixture({ id: 'node', text: 'abc', children: [] })
    input.setSelectionRange(0, 0)

    press('r')

    expect(commandState.pending).toEqual({ count: '', motionCount: '', awaiting: 'r' })

    const repeat = dispatch('r', { repeat: true })

    // Holding `r` types literal `r`s in Vim: the repeat is the awaited character, so it replaces
    // the character under the caret once and clears the pending command.
    expect(node().text).toBe('rbc')
    expect(commandState.pending).toBeUndefined()
    expect(input.selectionStart).toBe(0)
    expect(repeat.preventDefault).toHaveBeenCalledOnce()

    press('l')

    expect(input.selectionStart).toBe(1)
    expect(node().text).toBe('rbc')
  })

  it('treats a repeated g keydown as the second g of the parent-boundary motion', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 0)
    const { handle, vim, commandState } = vimHandler(store, { id: 'node', text: input.value, children: [] })

    handle(keyEvent(input, 'g'))

    expect(commandState.pending).toEqual({ count: '', motionCount: '', prefix: 'g' })

    const repeat = keyEvent(input, 'g', { repeat: true })

    handle(repeat)

    // `gg` consumes the prefix and selects the current parent; the repeat leaves no second `g`
    // pending and runs no store command.
    expect(vim.moveBoundary).toHaveBeenCalledExactlyOnceWith('parent')
    expect(commandState.pending).toBeUndefined()
    expect(store.replaceTextRange).not.toHaveBeenCalled()
    expect(input.selectionStart).toBe(0)
    expect(repeat.preventDefault).toHaveBeenCalledOnce()

    handle(keyEvent(input, 'l'))

    expect(input.selectionStart).toBe(1)
    expect(vim.moveBoundary).toHaveBeenCalledTimes(1)
  })

  it('treats a repeated d operator keydown as the second d of the node delete', async () => {
    const roots = [
      { id: 'node', text: 'text', children: [] },
      { id: 'next', text: 'next', children: [] },
    ]
    const { snapshot, input, press, dispatch, vim, commandState } = await textFixture(roots[0]!, 'normal', {
      document: { roots },
    })
    input.setSelectionRange(0, 0)

    press('d')

    expect(commandState.pending).toEqual({ count: '', motionCount: '', operator: 'd' })

    const repeat = dispatch('d', { repeat: true })

    // `dd` consumes the operator: the repeat deletes the node exactly once, records one repeatable
    // structural change, and does not fall through to a text edit.
    expect(snapshot().document.roots).toEqual([roots[1]])
    expect(snapshot().location.selectedNodeId).toBe('next')
    expect(vim.register.current).toMatchObject({
      kind: 'nodes',
      value: { nodes: [{ id: 'node', text: 'text' }], sourceIds: ['node'] },
    })
    expect(commandState.lastChange).toEqual({ kind: 'structural-delete', span: 1 })
    expect(commandState.pending).toBeUndefined()
    expect(input.selectionStart).toBe(0)
    expect(repeat.preventDefault).toHaveBeenCalledOnce()

    press('l')

    expect(input.selectionStart).toBe(1)
    expect(snapshot().document.roots).toEqual([roots[1]])
  })

  it.each([
    { name: 'Cmd+.', key: '.', options: { metaKey: true } },
    { name: 'Cmd+,', key: ',', options: { metaKey: true } },
    { name: 'Cmd+Backspace', key: 'Backspace', options: { metaKey: true } },
    { name: 'Cmd+Z', key: 'z', options: { metaKey: true } },
    { name: 'Cmd+Shift+Z', key: 'z', options: { metaKey: true, shiftKey: true } },
    { name: 'Cmd+A', key: 'a', options: { metaKey: true } },
  ])('exits whole-node Visual mode to Normal before $name', ({ key, options }) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'visual-node')
    const exit = vi.fn()
    vim.nodeVisual = {
      enter: vi.fn(() => true),
      move: vi.fn(),
      swap: vi.fn(),
      exit,
      command: vi.fn(),
      shift: vi.fn(),
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }
    vim.commandState.pending = { count: '', motionCount: '', prefix: 'g' }
    vim.commandState.visualAnchor = 0
    vim.commandState.visualFocus = 1

    handle(keyEvent(input, key, options))

    expect(exit).toHaveBeenCalledOnce()
    expect(vim.commandState.pending).toBeUndefined()
    // Cmd+A then selects the whole text in character Visual mode; the other commands leave Normal mode.
    expect(vim.mode).toBe(key === 'a' ? 'visual' : 'normal')
    expect([vim.commandState.visualAnchor, vim.commandState.visualFocus]).toEqual(
      key === 'a' ? [0, 3] : [undefined, undefined],
    )
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    { name: 'character Visual', mode: 'visual' as const, text: 'text', range: [0, 3], selected: 'visual' },
    { name: 'Normal', mode: 'normal' as const, text: 'a👍🏽', range: [0, 1], selected: 'visual' },
    {
      name: 'Normal on empty text',
      mode: 'normal' as const,
      text: '',
      range: [undefined, undefined],
      selected: 'normal',
    },
  ])('selects the whole text in character Visual mode when Cmd+A is pressed in $name mode', (example) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = example.text
    const { handle, vim } = vimHandler(store, { id: 'node', text: example.text, children: [] }, example.mode)
    if (example.mode === 'visual') setVisualRange(vim.commandState, 'node', 0, 2, true)
    vim.commandState.pending = { count: '', motionCount: '', prefix: 'i' }

    handle(keyEvent(input, 'a', { metaKey: true }))

    // As `ggVG` would in Vim, the whole text becomes the Visual range; empty text has none.
    expect(vim.mode).toBe(example.selected)
    expect([vim.commandState.visualAnchor, vim.commandState.visualFocus]).toEqual(example.range)
    expect(vim.commandState.pending).toBeUndefined()
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)
  })

  it('commits and ends a pending Replace session before Cmd+V pastes at the typed end', async () => {
    const { node, store, input, clipboard, dispatch, vim } = await pendingReplaceFixture()
    clipboard.current = { kind: 'text', text: 'YZ' }
    input.setSelectionRange(3, 3)

    dispatch('v', { metaKey: true })

    expect(vim.finishReplace).toHaveBeenCalledWith(input, 'preserve-selection')
    expect(vim.mode).toBe('normal')

    await vi.waitFor(() => expect(node().text).toBe('abXYZd'))

    store.undo()

    expect(node().text).toBe('abXd')

    store.undo()

    expect(node().text).toBe('abcd')
  })

  it('commits and ends a pending Replace session before Cmd+X cuts the visible selection', async () => {
    const { node, store, input, clipboard, dispatch, vim } = await pendingReplaceFixture()
    input.setSelectionRange(0, 4)

    dispatch('x', { metaKey: true })

    expect(vim.finishReplace).toHaveBeenCalledWith(input, 'preserve-selection')
    expect(vim.mode).toBe('normal')

    await vi.waitFor(() => expect(node().text).toBe(''))

    expect(clipboard.written?.text).toBe('abXd')

    store.undo()

    expect(node().text).toBe('abXd')

    store.undo()

    expect(node().text).toBe('abcd')
  })

  it('commits and ends a pending Replace session before Cmd+A selects all', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abXd'
    input.setSelectionRange(3, 3)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'abcd', children: [] }, 'replace')
    const finishReplace = vi.fn(() => true)
    vim.finishReplace = finishReplace

    handle(keyEvent(input, 'a', { metaKey: true }))

    expect(finishReplace).toHaveBeenCalledWith(input, 'preserve-selection')
    expect(vim.mode).toBe('visual')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)
  })

  it('does not commit a pending Replace session for a Cmd+X with no selection', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abXd'
    input.setSelectionRange(3, 3)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'abcd', children: [] }, 'replace')
    const finishReplace = vi.fn(() => true)
    vim.finishReplace = finishReplace

    handle(keyEvent(input, 'x', { metaKey: true }))

    expect(finishReplace).not.toHaveBeenCalled()
    expect(store.cut).not.toHaveBeenCalled()
    expect(vim.mode).toBe('replace')
  })

  it.each([
    { name: 'Cmd+V', key: 'v' },
    { name: 'Cmd+X', key: 'x' },
  ])('clears a Normal-mode pending command before $name', ({ key }) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 1)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'd'))

    expect(vim.commandState.pending).toBeDefined()

    handle(keyEvent(input, key, { metaKey: true }))

    expect(vim.commandState.pending).toBeUndefined()
    expect(vim.mode).toBe('normal')
    if (key === 'v') expect(store.paste).toHaveBeenCalledOnce()
    else expect(store.cut).toHaveBeenCalledWith('node', 0, 1)
  })

  // @requirement PRODUCT.md §20.2.6
  it('ends character Visual mode and its range before Cmd+V pastes at the selection start', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 2)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'visual')
    setVisualRange(vim.commandState, 'node', 0, 1, true)
    vim.commandState.pending = { count: '', motionCount: '', prefix: 'i' }

    handle(keyEvent(input, 'v', { metaKey: true }))

    expect(vim.mode).toBe('normal')
    expect(vim.commandState.visualAnchor).toBeUndefined()
    expect(vim.commandState.visualFocus).toBeUndefined()
    expect(vim.commandState.pending).toBeUndefined()
    expect(store.paste).toHaveBeenCalledWith('node', 0)
  })

  it('keeps whole-node Visual mode and its range before Cmd+V', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'visual-node')
    const exit = vi.fn()
    vim.nodeVisual = {
      enter: vi.fn(() => true),
      move: vi.fn(),
      swap: vi.fn(),
      exit,
      command: vi.fn(),
      shift: vi.fn(),
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }
    const pending = { count: '', motionCount: '', prefix: 'g' as const }
    vim.commandState.pending = pending

    handle(keyEvent(input, 'v', { metaKey: true }))

    expect(exit).not.toHaveBeenCalled()
    expect(vim.mode).toBe('visual-node')
    expect(vim.commandState.pending).toBe(pending)
    expect(store.paste).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.2.19
  it.each(['a', 'v', 'x'])('discards Insert recording and keeps Insert mode before Cmd+%s', (key) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 2)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] }, 'insert')

    handle(keyEvent(input, key, { metaKey: true }))

    expect(vim.finishInsert).toHaveBeenCalledExactlyOnceWith(input)
    expect(vim.setMode).not.toHaveBeenCalled()
    if (key === 'v') expect(store.paste).toHaveBeenCalledOnce()
    else if (key === 'x') expect(store.cut).toHaveBeenCalledWith('node', 0, 2)
    else expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4])
  })

  function textCommandState(vim: VimKeyboardState): VimTextCommandState {
    return {
      get mode() {
        return vim.mode
      },
      commandState: vim.commandState,
      finishInsert: vim.finishInsert,
      finishReplace: vim.finishReplace,
      setMode: vim.setMode,
    }
  }

  // @requirement PRODUCT.md §20.2.19
  it.each(['selectAll', 'cut', 'paste'] as const)('discards Insert recording before menu %s', (command) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 2)
    const treeNode = { id: 'node', text: 'text', children: [] }
    const { vim } = vimHandler(store, treeNode, 'insert')

    executeEditorContextMenuCommand(command, store, treeNode, input, textCommandState(vim))

    expect(vim.finishInsert).toHaveBeenCalledExactlyOnceWith(input)
    expect(vim.setMode).not.toHaveBeenCalled()
  })

  it('commits Replace before the context menu selects the visible text', async () => {
    const { node, store, input, vim } = await pendingReplaceFixture()

    executeEditorContextMenuCommand('selectAll', store, node(), input, textCommandState(vim))

    // The context menu's Select All is the same Visual selection of the whole text as Cmd+A.
    expect(vim.mode).toBe('visual')
    expect(node().text).toBe('abXd')
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4])
    store.undo()
    expect(node().text).toBe('abcd')
  })

  it('commits and ends a pending Replace session before the context-menu Paste', async () => {
    const { node, store, input, clipboard, vim } = await pendingReplaceFixture()
    clipboard.current = { kind: 'text', text: 'YZ' }
    input.setSelectionRange(3, 3)

    executeEditorContextMenuCommand('paste', store, node(), input, textCommandState(vim))

    expect(vim.finishReplace).toHaveBeenCalledWith(input, 'preserve-selection')
    expect(vim.mode).toBe('normal')

    await vi.waitFor(() => expect(node().text).toBe('abXYZd'))

    store.undo()

    expect(node().text).toBe('abXd')

    store.undo()

    expect(node().text).toBe('abcd')
  })

  it('commits and ends a pending Replace session before the context-menu Cut', async () => {
    const { node, store, input, clipboard, vim } = await pendingReplaceFixture()
    input.setSelectionRange(0, 4)

    executeEditorContextMenuCommand('cut', store, node(), input, textCommandState(vim))

    expect(vim.finishReplace).toHaveBeenCalledWith(input, 'preserve-selection')
    expect(vim.mode).toBe('normal')

    await vi.waitFor(() => expect(node().text).toBe(''))

    expect(clipboard.written?.text).toBe('abXd')

    store.undo()

    expect(node().text).toBe('abXd')

    store.undo()

    expect(node().text).toBe('abcd')
  })

  it('clears a Normal-mode pending command before the context-menu Paste', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 0)
    const { vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })
    vim.commandState.pending = { count: '', motionCount: '', prefix: 'g' }

    executeEditorContextMenuCommand(
      'paste',
      store,
      { id: 'node', text: 'text', children: [] },
      input,
      textCommandState(vim),
    )

    expect(vim.commandState.pending).toBeUndefined()
    expect(store.paste).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.2.27
  it('blocks unsupported editing keys in Normal mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle } = vimHandler(store, { id: 'node', text: 'text', children: [] })
    const event = keyEvent(input, 'Backspace')

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('keeps backward Visual movement inclusive of the anchor character', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abc'
    input.setSelectionRange(1, 1)
    const first = vimHandler(store, { id: 'node', text: 'abc', children: [] })

    first.handle(keyEvent(input, 'v'))
    const second = vimHandler(store, { id: 'node', text: 'abc', children: [] }, 'visual')
    second.vim.commandState.visualAnchor = first.vim.commandState.visualAnchor
    second.vim.commandState.visualFocus = first.vim.commandState.visualFocus

    second.handle(keyEvent(input, 'h'))

    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(2)
  })

  it('does not move between nodes from Visual mode', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abc'
    input.setSelectionRange(1, 1)
    const { handle } = vimHandler(store, { id: 'node', text: 'abc', children: [] }, 'visual')

    const event = keyEvent(input, 'j')

    handle(event)

    expect(store.moveSelection).not.toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('moves $ onto the final character', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abc'
    const { handle } = vimHandler(store, { id: 'node', text: 'abc', children: [] })

    handle(keyEvent(input, '$'))

    expect(input.selectionStart).toBe(2)
  })

  it('does not move Normal-mode motions past the final character', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abc'
    input.setSelectionRange(2, 2)
    const { handle } = vimHandler(store, { id: 'node', text: 'abc', children: [] })

    handle(keyEvent(input, 'l'))
    handle(keyEvent(input, 'w'))

    expect(input.selectionStart).toBe(2)
  })

  it('puts the local register before or after the current character', async () => {
    const { node, input, press, store, vim, caretRequests } = await textFixture({
      id: 'node',
      text: 'abcd',
      children: [],
    })
    input.setSelectionRange(1, 1)
    vim.register.current = { kind: 'text', value: 'XY' }

    const [after] = press('p')

    expect(node().text).toBe('abXYcd')
    expect(caretRequests).toEqual([3])
    expect(after!.preventDefault).toHaveBeenCalledOnce()

    input.setSelectionRange(3, 3)
    const [before] = press('P')

    expect(node().text).toBe('abXXYYcd')
    expect(caretRequests).toEqual([3, 4])
    expect(before!.preventDefault).toHaveBeenCalledOnce()

    store.undo()

    expect(node().text).toBe('abXYcd')

    store.undo()

    expect(node().text).toBe('abcd')
  })

  it('puts with gp and gP and leaves the caret after the inserted text', async () => {
    const { node, input, press, store, vim, caretRequests } = await textFixture({
      id: 'node',
      text: 'abcd',
      children: [],
    })
    input.setSelectionRange(1, 1)
    vim.register.current = { kind: 'text', value: 'XY' }

    press('g', 'p')

    expect(node().text).toBe('abXYcd')
    expect(caretRequests).toEqual([4])

    input.setSelectionRange(3, 3)

    press('g', 'P')

    expect(node().text).toBe('abXXYYcd')
    expect(caretRequests).toEqual([4, 5])

    // A count repeats the text; the caret still follows all of it.
    input.setSelectionRange(0, 0)

    press('g', 'P')
    press('2', 'g', 'p')

    expect(node().text).toBe('XYaXYXYbXXYYcd')
    // The insertion point was after `a` (index 3), and four characters went in.
    expect(caretRequests.at(-1)).toBe(7)
    expect(vim.mode).toBe('normal')

    store.undo()

    expect(node().text).toBe('XYabXXYYcd')
    expect(vim.register.current).toEqual({ kind: 'text', value: 'XY' })
  })

  it('repeats gp with the same caret destination on dot', async () => {
    const { node, input, press, vim, caretRequests } = await textFixture({ id: 'node', text: 'abcd', children: [] })
    input.setSelectionRange(0, 0)
    vim.register.current = { kind: 'text', value: 'X' }

    press('g', 'p')

    expect(node().text).toBe('aXbcd')

    input.setSelectionRange(3, 3)

    press('.')

    expect(node().text).toBe('aXbcXd')
    expect(caretRequests.at(-1)).toBe(5)
  })

  it('clamps the gp caret to the last character at the end of the text', async () => {
    const { node, input, press, vim, caretRequests } = await textFixture({ id: 'node', text: 'abc', children: [] })
    input.setSelectionRange(2, 2)
    vim.register.current = { kind: 'text', value: 'XY' }

    press('g', 'p')

    expect(node().text).toBe('abcXY')
    expect(caretRequests).toEqual([4])
  })

  it('moves the gp caret onto an attached image when the put ends the text', async () => {
    const { node, input, press, vim, caretNodeId, caret } = await textFixture({
      id: 'node',
      text: 'abc',
      attachment: { id: 'png', mimeType: 'image/png' },
      children: [],
    })
    input.setSelectionRange(2, 2)
    vim.register.current = { kind: 'text', value: 'XY' }

    press('g', 'p')

    expect(node().text).toBe('abcXY')
    expectImageCaret(caretNodeId, caret, 'node', true)
  })

  it('makes gp and gP select the node after the put forest, or the last copy', async () => {
    const treeDocument = {
      roots: [
        {
          id: 'root',
          text: 'Root',
          children: [
            { id: 'first', text: 'First', children: [] },
            { id: 'second', text: 'Second', children: [] },
          ],
        },
      ],
    }
    const options: RealStoreOptions = {
      document: treeDocument,
      location: { currentParentId: 'root', selectedNodeId: 'first' },
    }
    const { store, snapshot, press, vim } = await textFixture(treeDocument.roots[0]!.children[0]!, 'normal', options)
    vim.register.current = {
      kind: 'nodes',
      value: { nodes: [{ id: 'src', text: 'Put', children: [] }], sourceIds: ['src'] },
    }

    press('g', 'p')

    // `second` follows the inserted copy.
    expect(snapshot().document.roots[0]!.children.map(({ text }) => text)).toEqual(['First', 'Put', 'Second'])
    expect(snapshot().location.selectedNodeId).toBe('second')

    store.undo()

    expect(snapshot().document).toEqual(treeDocument)

    // `gP` puts before `first`, which then follows the copy.
    store.selectNode('first', 0)
    press('g', 'P')

    expect(snapshot().document.roots[0]!.children.map(({ text }) => text)).toEqual(['Put', 'First', 'Second'])
    expect(snapshot().location.selectedNodeId).toBe('first')

    store.undo()
    // A counted forest put after the last sibling selects the last inserted copy.
    vim.register.current = {
      kind: 'nodes',
      value: {
        nodes: [
          { id: 'x', text: 'X', children: [] },
          { id: 'y', text: 'Y', children: [] },
        ],
        sourceIds: ['x', 'y'],
      },
    }

    store.selectNode('second', 0)
    press('2', 'g', 'p')
    const children = snapshot().document.roots[0]!.children

    expect(children.map(({ text }) => text)).toEqual(['First', 'Second', 'X', 'Y', 'X', 'Y'])
    expect(snapshot().location.selectedNodeId).toBe(children[5]!.id)

    store.undo()

    expect(snapshot().document).toEqual(treeDocument)
  })

  it('leaves the caret and the document alone for gp with an empty register', async () => {
    const { input, press, snapshot, caretRequests } = await textFixture({ id: 'node', text: 'abc', children: [] })
    input.setSelectionRange(1, 1)
    const original = snapshot()

    press('g', 'p')

    expect(snapshot().document).toEqual(original.document)
    expect(caretRequests).toEqual([])
  })

  it('puts first children with gp on the editable current-parent heading and selects the former first child', async () => {
    const treeDocument = {
      roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }],
    }
    const { press, snapshot, vim } = await textFixture(treeDocument.roots[0]!, 'normal', {
      document: treeDocument,
      location: { currentParentId: 'root', selectedNodeId: 'root' },
    })
    vim.register.current = {
      kind: 'nodes',
      value: { nodes: [{ id: 'src', text: 'Put', children: [] }], sourceIds: ['src'] },
    }

    press('g', 'p')

    expect(snapshot().document.roots[0]!.children.map((node) => node.text)).toEqual(['Put', 'Child'])
    expect(snapshot().location).toEqual({ currentParentId: 'root', selectedNodeId: 'child' })
  })

  describe('fast vertical motions', () => {
    it.each(['J', 'K'])(
      'matches counted lowercase navigation for %s across text, images and boundaries',
      async (key) => {
        const roots: TreeNode[] = Array.from({ length: 26 }, (_, index) => ({
          id: `n${index}`,
          text: index % 5 === 0 ? '' : 'long enough text',
          children: [],
          ...(index % 3 === 0 ? { attachment: { id: `image${index}`, mimeType: 'image/png' as const } } : {}),
        }))
        for (const start of [0, 12, 25]) {
          for (const count of [1, 2]) {
            for (const cursor of [0, 4, roots[start]!.text.length]) {
              const options = { document: { roots }, location: { currentParentId: null, selectedNodeId: `n${start}` } }
              const fast = await textFixture(roots[start]!, 'normal', options)
              const slow = await textFixture(roots[start]!, 'normal', options)
              for (const f of [fast, slow]) {
                f.input.setSelectionRange(cursor, cursor)
                f.vim.commandState.lastChange = { kind: 'delete', motion: 'w', count: 1 }
                f.vim.register.current = { kind: 'text', value: 'kept' }
              }

              fast.press(String(count), key)
              slow.press(...String(count * 10), key.toLowerCase())

              expect(fast.snapshot().location).toEqual(slow.snapshot().location)
              expect(fast.snapshot().focus).toEqual(slow.snapshot().focus)
              expect(fast.caret()).toEqual(slow.caret())
              expect(fast.snapshot().document.roots).toEqual(roots)
              expect(fast.vim.commandState.lastChange).toEqual({ kind: 'delete', motion: 'w', count: 1 })
              expect(fast.vim.commandState.pending).toBeUndefined()
              expect(fast.vim.register.current).toEqual({ kind: 'text', value: 'kept' })
              expect(fast.vim.mode).toBe('normal')
            }
          }
        }
      },
    )

    it.each(['J', 'K'])('preserves character Visual selection and treats awaited %s as text', async (key) => {
      const n = { id: 'node', text: 'aJbKc', children: [] }
      const visual = await textFixture(n, 'visual')
      visual.input.setSelectionRange(1, 4)

      visual.press('2', key)

      expect([visual.input.selectionStart, visual.input.selectionEnd]).toEqual([1, 4])
      expect(visual.vim.mode).toBe('visual')

      const f = await textFixture(n)
      f.input.setSelectionRange(0, 0)

      f.press('f', key)

      expect(f.input.selectionStart).toBe(key === 'J' ? 1 : 3)

      f.press('r', key)

      expect(f.snapshot().document.roots[0]!.text).toBe(n.text)
    })

    it.each(['dJ', 'dK', 'gK', 'zJ', 'zK'])('does not navigate for unsupported sequence %s', async (keys) => {
      const roots = [
        { id: 'a', text: 'alpha', children: [] },
        { id: 'b', text: 'beta', children: [] },
      ]
      const f = await textFixture(roots[0]!, 'normal', { document: { roots } })
      const before = f.snapshot()

      f.press(...keys)

      expect(f.snapshot().location).toEqual(before.location)
      expect(f.snapshot().document).toBe(before.document)
      expect(f.vim.commandState.pending).toBeUndefined()
    })
  })

  describe('Normal gJ', () => {
    const siblings = {
      roots: [
        { id: 'a', text: 'alpha  ', children: [] },
        { id: 'b', text: '  beta', children: [] },
        { id: 'c', text: 'gamma', children: [] },
      ],
    }
    const fixture = (
      selected: string,
      location: { currentParentId: string | null; selectedNodeId: string } = {
        currentParentId: null,
        selectedNodeId: selected,
      },
    ) =>
      textFixture(
        siblings.roots.find((entry) => entry.id === selected)!,
        'normal',
        { document: siblings, location },
      )

    it('joins with the next sibling without changing whitespace for gJ', async () => {
      const { press, snapshot, vim } = await fixture('a')
      vim.register.current = { kind: 'text', value: 'kept' }

      press('g', 'J')

      expect(snapshot().document.roots.map((root) => root.text)).toEqual(['alpha    beta', 'gamma'])
      expect(snapshot().location.selectedNodeId).toBe('a')
      expect(vim.register.current).toEqual({ kind: 'text', value: 'kept' })
      expect(vim.mode).toBe('normal')
      expect(vim.syncImageCaretToFocus).toHaveBeenCalled()
    })

    it('keeps the texts unchanged for gJ and applies a count', async () => {
      const gj = await fixture('a')

      gj.press('g', 'J')

      expect(gj.snapshot().document.roots.map((root) => root.text)).toEqual(['alpha    beta', 'gamma'])

      const counted = await fixture('a')

      counted.press('3', 'g', 'J')

      expect(counted.snapshot().document.roots.map((root) => root.text)).toEqual(['alpha    betagamma'])

      const gCounted = await fixture('a')

      gCounted.press('3', 'g', 'J')

      expect(gCounted.snapshot().document.roots.map((root) => root.text)).toEqual(['alpha    betagamma'])

      // `1gJ` still joins two nodes, and a count past the end clamps at the last sibling.
      const one = await fixture('a')

      one.press('1', 'g', 'J')

      expect(one.snapshot().document.roots.map((root) => root.text)).toEqual(['alpha    beta', 'gamma'])

      const clamped = await fixture('b')

      clamped.press('9', 'g', 'J')

      expect(clamped.snapshot().document.roots.map((root) => root.text)).toEqual(['alpha  ', '  betagamma'])
    })

    it('does nothing on the last sibling or the current-parent heading, and discards the pending count', async () => {
      const last = await fixture('c')
      const before = last.snapshot().document

      last.press('J')
      last.press('g', 'J')

      expect(last.snapshot().document).toBe(before)
      expect(last.vim.commandState.pending).toBeUndefined()

      const heading = await fixture('a', { currentParentId: 'a', selectedNodeId: 'a' })
      const headingBefore = heading.snapshot().document

      heading.press('g', 'J')

      expect(heading.snapshot().document).toBe(headingBefore)
    })

    it('is not a continuation of an operator and records only a successful join', async () => {
      const { press, snapshot, vim } = await fixture('a')
      const saved = { kind: 'delete', motion: 'w', count: 1 } as const
      vim.commandState.lastChange = saved

      press('d', 'J')

      expect(snapshot().document.roots).toHaveLength(3)
      expect(vim.commandState.pending).toBeUndefined()
      expect(vim.commandState.lastChange).toBe(saved)

      press('g', 'J')

      expect(snapshot().document.roots.length).toBeLessThan(3)
      expect(vim.commandState.lastChange).toEqual({ kind: 'structural-join', span: 2 })
    })
  })

  describe('Normal gv', () => {
    it('asks the hook to restore the remembered Visual selection and keeps the saved change', async () => {
      const { press, vim } = await textFixture({ id: 'node', text: 'abc', children: [] })
      const saved = { kind: 'delete', motion: 'w', count: 1 } as const
      vim.commandState.lastChange = saved

      press('g', 'v')

      expect(vim.restoreVisual).toHaveBeenCalledTimes(1)
      expect(vim.commandState.pending).toBeUndefined()
      expect(vim.commandState.lastChange).toBe(saved)
    })

    it('is neither a continuation of an operator nor a Visual-mode command', async () => {
      const { press, vim } = await textFixture({ id: 'node', text: 'abc', children: [] })

      press('d', 'g', 'v')

      expect(vim.restoreVisual).not.toHaveBeenCalled()

      const visual = await textFixture({ id: 'node', text: 'abc', children: [] }, 'visual')

      visual.press('g', 'v')

      expect(visual.vim.restoreVisual).not.toHaveBeenCalled()
    })

    // @requirement PRODUCT.md §20.2.20
    it('exchanges ends at the caret, never before the text, when Visual mode has lost its range', async () => {
      const { input, press, vim } = await textFixture({ id: 'node', text: 'one two', children: [] }, 'visual')
      input.setSelectionRange(0, 0)

      press('o')

      expect(vim.commandState.lastVisual).toEqual({ kind: 'text', nodeId: 'node', anchor: 0, focus: 0, hadText: true })
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 1])
    })

    it('remembers a character Visual selection written by v, a motion, a text object, and o', async () => {
      const { input, press, vim } = await textFixture({ id: 'node', text: 'one two', children: [] })
      input.setSelectionRange(1, 1)

      press('v')

      expect(vim.commandState.lastVisual).toEqual({
        kind: 'text',
        nodeId: 'node',
        anchor: 1,
        focus: 1,
        hadText: true,
      })

      press('l')

      expect(vim.commandState.lastVisual).toEqual({
        kind: 'text',
        nodeId: 'node',
        anchor: 1,
        focus: 2,
        hadText: true,
      })

      press('o')

      expect(vim.commandState.lastVisual).toEqual({
        kind: 'text',
        nodeId: 'node',
        anchor: 2,
        focus: 1,
        hadText: true,
      })

      press('i', 'w')

      expect(vim.commandState.lastVisual).toEqual({
        kind: 'text',
        nodeId: 'node',
        anchor: 0,
        focus: 2,
        hadText: true,
      })

      press('Escape')

      expect(vim.commandState.visualAnchor).toBeUndefined()
      expect(vim.commandState.lastVisual).toEqual({
        kind: 'text',
        nodeId: 'node',
        anchor: 0,
        focus: 2,
        hadText: true,
      })
    })

    it('remembers the incoming text after a Visual put', async () => {
      const { input, press, vim } = await textFixture({ id: 'node', text: 'red blue', children: [] }, 'visual')
      vim.register.current = { kind: 'text', value: 'green' }
      input.setSelectionRange(4, 8)

      press('p')

      expect(vim.commandState.lastVisual).toEqual({
        kind: 'text',
        nodeId: 'node',
        anchor: 4,
        focus: 8,
        hadText: true,
      })
    })

    // @requirement PRODUCT.md §4.3
    it('remembers incoming text that ends with an emoji up to the start of that emoji', async () => {
      const { input, press, vim, node } = await textFixture({ id: 'node', text: 'red blue', children: [] }, 'visual')
      vim.register.current = { kind: 'text', value: 'go👩‍💻' }
      input.setSelectionRange(4, 8)

      press('p')

      // The Visual put repeat counts the four replaced characters, and `gv` ends on the whole emoji.
      expect(node().text).toBe('red go👩‍💻')
      expect(vim.commandState.lastVisual).toMatchObject({ anchor: 4, focus: 6 })
      expect(vim.commandState.lastChange).toEqual({ kind: 'overwrite', text: 'go👩‍💻', replaced: 4 })
    })
  })

  it('handles p and P without editing when the local register is empty', async () => {
    const { store, input, press, snapshot, vim, caretRequests } = await textFixture({
      id: 'node',
      text: 'abc',
      children: [],
    })
    input.setSelectionRange(1, 1)
    const original = snapshot()
    const [after, before] = press('p', 'P')

    expect(snapshot().document).toEqual(original.document)
    expect(snapshot().location).toEqual(original.location)

    store.undo()

    expect(snapshot().document).toEqual(original.document)
    expect(input.selectionStart).toBe(1)
    expect(vim.mode).toBe('normal')
    expect(caretRequests).toEqual([])
    expect(after!.preventDefault).toHaveBeenCalledOnce()
    expect(before!.preventDefault).toHaveBeenCalledOnce()
  })

  it('keeps the caret in place when Replace mode ends without a change', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abcd'
    input.setSelectionRange(2, 2)
    const { handle, vim } = vimHandler(store, { id: 'node', text: input.value, children: [] }, 'replace')
    vim.finishReplace = vi.fn(() => false)

    handle(keyEvent(input, 'Escape'))

    expect(vim.mode).toBe('normal')
    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(3)
  })

  it('supports WORD and backward word-end motions with operators', async () => {
    const { input, press, node, store } = await textFixture({ id: 'node', text: 'foo.bar  baz qux', children: [] })
    input.setSelectionRange(0, 0)

    press('W')

    expect(input.selectionStart).toBe(9)

    press('E')

    expect(input.selectionStart).toBe(11)

    press('g', 'e')

    expect(input.selectionStart).toBe(6)

    press('d', 'W')

    expect(node().text).toBe('foo.babaz qux')

    store.undo()

    expect(node().text).toBe('foo.bar  baz qux')
  })

  it('repeats and reverses the latest character find', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'a.b.c'
    input.setSelectionRange(0, 0)
    const { handle, vim } = vimHandler(store, { id: 'node', text: input.value, children: [] })

    for (const key of ['f', '.', ';']) handle(keyEvent(input, key))

    expect(input.selectionStart).toBe(3)

    handle(keyEvent(input, ','))

    expect(input.selectionStart).toBe(1)
    expect(vim.commandState.lastFind).toEqual({ kind: 'f', character: '.' })
  })

  it.each([['c', 'c'], ['S']])('clears text with %j while preserving subtree and metadata', async (...keys) => {
    const original: TreeNode = {
      id: 'node',
      text: 'parent',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [{ id: 'child', text: 'child', children: [] }],
    }
    const fixture = await textFixture(original)

    fixture.press(...keys)

    expect(fixture.node()).toEqual({ ...original, text: '' })
    expect(fixture.snapshot().location).toEqual({ currentParentId: null, selectedNodeId: 'node' })
    expect(fixture.vim.mode).toBe('insert')

    fixture.store.undo()

    expect(fixture.node()).toEqual(original)
  })

  it.each([
    { keys: ['2', 'X'], cursor: 3, text: 'aD', register: 'Bc' },
    { keys: ['3', '~'], cursor: 0, text: 'AbCD', register: 'xy' },
    { keys: ['3', 'p'], cursor: 1, text: 'aBxyxyxycD', register: 'xy' },
    { keys: ['P'], cursor: 1, text: 'axyBcD', register: 'xy' },
  ])('applies counted text edit $keys as one undoable change', async ({ keys, cursor, text, register }) => {
    const fixture = await textFixture({ id: 'node', text: 'aBcD', children: [] })
    fixture.vim.register.current = { kind: 'text', value: 'xy' }
    fixture.input.setSelectionRange(cursor, cursor)

    fixture.press(...keys)

    expect(fixture.node().text).toBe(text)
    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: register })
    expect(fixture.vim.mode).toBe('normal')

    fixture.store.undo()

    expect(fixture.node().text).toBe('aBcD')

    fixture.store.redo()

    expect(fixture.node().text).toBe(text)
  })

  it('completes Visual endpoint exchange and lowercase editing', async () => {
    const { input, press, node, store, vim, caretRequests } = await textFixture(
      { id: 'node', text: 'AbCd', children: [] },
      'visual',
    )
    input.setSelectionRange(0, 2)
    vim.commandState.visualAnchor = 0
    vim.commandState.visualFocus = 1

    press('o')

    expect(vim.commandState.visualAnchor).toBe(1)
    expect(vim.commandState.visualFocus).toBe(0)

    press('u')

    expect(node().text).toBe('abCd')
    expect(vim.mode).toBe('normal')
    expect(caretRequests.at(-1)).toBe(0)

    store.undo()

    expect(node().text).toBe('AbCd')
  })

  it.each([
    { key: 'c', text: 'Ad', mode: 'insert', register: 'bC' },
    // `p` exchanges the register with the replaced selection; `P` keeps the incoming value.
    { key: 'p', text: 'AZZd', mode: 'normal', register: 'bC' },
    { key: 'P', text: 'AZZd', mode: 'normal', register: 'ZZ' },
    { key: 'U', text: 'ABCd', mode: 'normal', register: 'ZZ' },
  ])('applies character Visual $key to the selected text', async ({ key, text, mode, register }) => {
    const fixture = await textFixture({ id: 'node', text: 'AbCd', children: [] }, 'visual')
    fixture.vim.register.current = { kind: 'text', value: 'ZZ' }
    fixture.vim.commandState.visualAnchor = 1
    fixture.vim.commandState.visualFocus = 2
    fixture.input.setSelectionRange(1, 3)

    fixture.press(key)

    expect(fixture.node().text).toBe(text)
    expect(fixture.vim.mode).toBe(mode)
    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: register })

    fixture.store.undo()

    expect(fixture.node().text).toBe('AbCd')
  })

  it.each([
    { key: 'p', register: 'bC' },
    { key: 'P', register: 'ZZ' },
  ])('repeats the incoming text for a counted character Visual $key as one edit', async ({ key, register }) => {
    const fixture = await textFixture({ id: 'node', text: 'AbCd', children: [] }, 'visual')
    fixture.vim.register.current = { kind: 'text', value: 'ZZ' }
    fixture.vim.commandState.visualAnchor = 1
    fixture.vim.commandState.visualFocus = 2
    fixture.input.setSelectionRange(1, 3)

    fixture.press('3', key)

    expect(fixture.node().text).toBe('AZZZZZZd')
    expect(fixture.vim.mode).toBe('normal')
    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: register })

    fixture.store.undo()

    expect(fixture.node().text).toBe('AbCd')
  })

  it('keeps register, mode, and selection when a character Visual put is rejected', async () => {
    const fixture = await textFixture({ id: 'node', text: 'AbCd', children: [] }, 'visual')
    fixture.vim.register.current = { kind: 'text', value: 'ZZ' }
    fixture.vim.commandState.visualAnchor = 1
    fixture.vim.commandState.visualFocus = 2
    fixture.input.setSelectionRange(1, 3)
    vi.spyOn(fixture.store, 'replaceTextRange').mockReturnValue(false)

    fixture.press('p')

    expect(fixture.node().text).toBe('AbCd')
    expect(fixture.vim.mode).toBe('visual')
    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: 'ZZ' })
    expect(fixture.input.selectionStart).toBe(1)
    expect(fixture.input.selectionEnd).toBe(3)
  })

  it('leaves the register and the Visual selection alone for an empty or node register', async () => {
    for (const register of [{ kind: 'empty' }, { kind: 'text', value: '' }] as const) {
      const fixture = await textFixture({ id: 'node', text: 'AbCd', children: [] }, 'visual')
      fixture.vim.register.current = register
      fixture.input.setSelectionRange(1, 3)

      fixture.press('p')

      expect(fixture.node().text).toBe('AbCd')
      expect(fixture.vim.mode).toBe('visual')
      expect(fixture.vim.register.current).toEqual(register)
    }
  })

  it('routes a count to whole-node Visual p and P only', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'node'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, 'visual-node')
    const command = vi.fn()
    vim.nodeVisual = {
      enter: vi.fn(() => true),
      move: vi.fn(),
      swap: vi.fn(),
      exit: vi.fn(),
      command,
      shift: vi.fn(),
      join: vi.fn(),
      selection: vi.fn(() => undefined),
    }
    for (const key of ['3', 'p', '2', 'P', '4', 'd', 'p']) handle(keyEvent(input, key))

    expect(command.mock.calls).toEqual([['p', 3], ['P', 2], ['d'], ['p', 1]])
  })

  it('leaves the caret at the start of a character-wise Visual case range', async () => {
    const lower = await textFixture({ id: 'node', text: 'aBcDe', children: [] }, 'visual')
    lower.input.setSelectionRange(1, 4)
    lower.vim.commandState.visualAnchor = 3
    lower.vim.commandState.visualFocus = 1

    lower.press('u')

    expect(lower.node().text).toBe('abcde')
    expect(lower.vim.mode).toBe('normal')
    expect(lower.caretRequests).toEqual([1])
    expectImageCaret(lower.caretNodeId, lower.caret, 'node', false)

    const upper = await textFixture({ id: 'node', text: 'ab', children: [] }, 'visual')
    upper.input.setSelectionRange(0, 2)
    upper.vim.commandState.visualAnchor = 0
    upper.vim.commandState.visualFocus = 1

    upper.press('U')

    expect(upper.node().text).toBe('AB')
    expect(upper.caretRequests).toEqual([0])

    const image = await textFixture(
      { id: 'node', text: 'ab', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
      'visual',
    )
    image.input.setSelectionRange(0, 2)
    image.vim.commandState.visualAnchor = 0
    image.vim.commandState.visualFocus = 1

    image.press('u')

    expect(image.node().text).toBe('ab')
    expect(image.node().attachment?.id).toBe('image')
    expect(image.caretRequests).toEqual([0])
    expectImageCaret(image.caretNodeId, image.caret, 'node', false)
  })

  it('toggles the case of a character Visual selection with ~ and returns to its start', async () => {
    const fixture = await textFixture({ id: 'node', text: 'aBcDe', children: [] }, 'visual')
    fixture.input.setSelectionRange(1, 4)
    fixture.vim.commandState.visualAnchor = 3
    fixture.vim.commandState.visualFocus = 1
    fixture.vim.register.current = { kind: 'text', value: 'keep' }

    fixture.press('~')

    expect(fixture.node().text).toBe('abCde')
    expect(fixture.vim.mode).toBe('normal')
    expect(fixture.caretRequests).toEqual([1])
    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: 'keep' })

    fixture.store.undo()

    expect(fixture.node().text).toBe('aBcDe')
  })

  it.each([
    { keys: ['g', 'u', 'w'], cursor: 0, text: 'foo BAR baz', expected: 'foo BAR baz', caret: 0 },
    { keys: ['g', 'U', 'w'], cursor: 0, text: 'foo bar baz', expected: 'FOO bar baz', caret: 0 },
    { keys: ['g', 'U', '2', 'w'], cursor: 0, text: 'foo bar baz', expected: 'FOO BAR baz', caret: 0 },
    { keys: ['2', 'g', 'U', 'w'], cursor: 0, text: 'foo bar baz', expected: 'FOO BAR baz', caret: 0 },
    { keys: ['2', 'g', 'U', '2', 'w'], cursor: 0, text: 'a b c d e', expected: 'A B C D e', caret: 0 },
    { keys: ['g', 'u', 'w'], cursor: 4, text: 'FOO BAR BAZ', expected: 'FOO bar BAZ', caret: 4 },
    { keys: ['g', '~', '$'], cursor: 4, text: 'foo bAr', expected: 'foo BaR', caret: 4 },
    { keys: ['g', 'U', 'b'], cursor: 4, text: 'foo bar', expected: 'FOO bar', caret: 0 },
    { keys: ['g', 'U', 'i', 'w'], cursor: 5, text: 'foo bar baz', expected: 'foo BAR baz', caret: 4 },
    { keys: ['g', 'u', 'a', '"'], cursor: 2, text: 'x "AB" y', expected: 'x "ab" y', caret: 2 },
    { keys: ['g', 'U', 'f', 'r'], cursor: 0, text: 'foo bar', expected: 'FOO BAR', caret: 0 },
    { keys: ['g', 'U', 'g', 'e'], cursor: 4, text: 'foo bar', expected: 'foO Bar', caret: 2 },
    { keys: ['g', 'U', 'U'], cursor: 3, text: 'foo bar', expected: 'FOO BAR', caret: 0 },
    { keys: ['g', 'u', 'u'], cursor: 3, text: 'Foo BAR', expected: 'foo bar', caret: 0 },
    { keys: ['g', '~', '~'], cursor: 3, text: 'Foo bAR', expected: 'fOO Bar', caret: 0 },
    { keys: ['3', 'g', 'U', 'U'], cursor: 0, text: 'foo bar', expected: 'FOO BAR', caret: 0 },
    // `ß` uppercases to two characters: the range grows, the node keeps its other text.
    { keys: ['g', 'U', 'w'], cursor: 0, text: 'straße x', expected: 'STRASSE x', caret: 0 },
  ])('applies $keys to $text as one undoable case change', async ({ keys, cursor, text, expected, caret }) => {
    const fixture = await textFixture({ id: 'node', text, children: [] })
    fixture.input.setSelectionRange(cursor, cursor)
    fixture.vim.register.current = { kind: 'text', value: 'keep' }

    fixture.press(...keys)

    expect(fixture.node().text).toBe(expected)
    expect(fixture.vim.mode).toBe('normal')
    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: 'keep' })
    expect(fixture.vim.commandState.pending).toBeUndefined()
    if (expected !== text) expect(fixture.caretRequests.at(-1)).toBe(caret)

    fixture.store.undo()

    expect(fixture.node().text).toBe(text)
  })

  it('leaves the document and the repeatable change alone for a case operator that matches nothing', async () => {
    const fixture = await textFixture({ id: 'node', text: 'ABC', children: [] })
    fixture.input.setSelectionRange(0, 0)

    fixture.press('x')
    const last = fixture.vim.commandState.lastChange
    fixture.input.setSelectionRange(0, 0)
    for (const keys of [
      ['g', 'U', 'w'],
      ['g', 'U', 'f', 'z'],
      ['g', 'U', 'i', '('],
      ['g', 'U', 'j'],
      ['g', 'U', 's'],
      ['g', 'U', 'x'],
    ])
      fixture.press(...keys)

    expect(fixture.node().text).toBe('BC')
    expect(fixture.vim.commandState.lastChange).toBe(last)
    expect(fixture.vim.commandState.pending).toBeUndefined()

    const empty = await textFixture({ id: 'node', text: '', children: [] })

    empty.press('g', 'U', 'U')

    expect(empty.node().text).toBe('')
  })

  it('cancels a case operator instead of reading the next g as a prefix command', async () => {
    const fixture = await textFixture({ id: 'node', text: 'ab cd', children: [] })
    fixture.input.setSelectionRange(3, 3)

    fixture.press('g', 'U', 'g', 'g')

    expect(fixture.node().text).toBe('ab cd')
    expect(fixture.vim.commandState.pending).toBeUndefined()

    for (const operator of ['U', 'u', '~']) {
      vi.spyOn(fixture.store, 'enter')

      fixture.press('g', operator, 'g', 'd')

      expect(fixture.store.enter).not.toHaveBeenCalled()
      expect(fixture.node().text).toBe('ab cd')
      expect(fixture.vim.commandState.pending).toBeUndefined()
    }
  })

  it('keeps the repeatable change when a Visual case command changes nothing', async () => {
    const fixture = await textFixture({ id: 'node', text: 'abCD', children: [] })
    fixture.input.setSelectionRange(0, 0)

    fixture.press('x')
    const last = fixture.vim.commandState.lastChange

    fixture.vim.setMode('visual')
    fixture.vim.commandState.visualAnchor = 1
    fixture.vim.commandState.visualFocus = 2
    fixture.input.setSelectionRange(1, 3)

    fixture.press('U')

    expect(fixture.node().text).toBe('bCD')
    expect(fixture.vim.mode).toBe('normal')
    expect(fixture.vim.commandState.lastChange).toBe(last)
  })

  it('records a case operator for repeat and replays it at the caret', async () => {
    const fixture = await textFixture({ id: 'node', text: 'ab cd ef', children: [] })
    fixture.input.setSelectionRange(0, 0)

    fixture.press('g', 'U', 'w')

    expect(fixture.node().text).toBe('AB cd ef')

    fixture.input.setSelectionRange(3, 3)

    fixture.press('.')

    expect(fixture.node().text).toBe('AB CD ef')
  })

  it('preserves hyperlinks, children, and the attachment through a case operator', async () => {
    const original: TreeNode = {
      id: 'node',
      text: 'ß see https://Example.test/Path now',
      links: [{ start: 6, end: 31, url: 'https://Example.test/Path' }],
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [{ id: 'child', text: 'child', children: [] }],
    }
    const upper = {
      ...original,
      text: 'SS SEE https://Example.test/Path NOW',
      links: [{ start: 7, end: 32, url: 'https://Example.test/Path' }],
    }
    const fixture = await textFixture(original)
    fixture.input.setSelectionRange(0, 0)

    // A link's text is its URL, so the case command rewrites around it and shifts the link when
    // an earlier character grows (`ß` to `SS`).
    fixture.press('g', 'U', 'U')

    expect(fixture.node()).toEqual(upper)

    fixture.store.undo()

    expect(fixture.node()).toEqual(original)

    fixture.input.setSelectionRange(0, 0)

    fixture.press('g', '~', '~')

    expect(fixture.node()).toEqual({ ...upper, text: 'SS SEE https://Example.test/Path NOW' })
  })

  it('does not run a case operator from the image caret', async () => {
    const original: TreeNode = {
      id: 'node',
      text: 'ab',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    }
    const fixture = await textFixture(original)
    fixture.input.setSelectionRange(2, 2)

    fixture.press('g', 'U', 'w')

    expect(fixture.node().text).toBe('ab')
  })

  it('yanks to the end of the text with Y without replacing the repeatable change', async () => {
    const fixture = await textFixture({ id: 'node', text: 'foo bar', children: [] })
    fixture.input.setSelectionRange(0, 0)

    fixture.press('x')
    const last = fixture.vim.commandState.lastChange
    fixture.input.setSelectionRange(3, 3)

    fixture.press('Y')

    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: 'bar' })
    expect(fixture.node().text).toBe('oo bar')
    expect(fixture.vim.commandState.lastChange).toBe(last)
    expect(fixture.vim.mode).toBe('normal')

    fixture.input.setSelectionRange(4, 4)

    // As in Vim, `2Y` (`y2$`) fails on the last line, so a single-line node keeps the register.
    fixture.press('2', 'Y')

    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: 'bar' })
  })

  // @requirement PRODUCT.md §20.2.9
  it.each([
    ['ArrowLeft moves like h', ['ArrowLeft'], 4, 'foo bar', 3],
    ['ArrowRight moves like l, with a count', ['2', 'ArrowRight'], 1, 'foo bar', 3],
    ['Home moves like 0 and ignores a count', ['3', 'Home'], 5, 'foo bar', 0],
    ['End moves like $', ['End'], 1, 'foo bar', 6],
    ['Backspace moves like h', ['Backspace'], 4, 'foo bar', 3],
    ['Delete deletes like x', ['Delete'], 0, 'oo bar', 0],
    ['Delete removes the last count digit', ['2', '1', 'Delete', 'x'], 0, 'o bar', 0],
    ['d with ArrowLeft deletes like dh', ['d', 'ArrowLeft'], 4, 'foobar', 3],
    ['d with End deletes like d$', ['d', 'End'], 3, 'foo', 2],
    ['f followed by an arrow cancels the find', ['f', 'ArrowLeft', 'x'], 0, 'oo bar', 0],
    [
      'g followed by Delete cancels the prefix instead of removing a count digit',
      ['2', 'g', 'Delete', 'e'],
      4,
      'foo bar',
      6,
    ],
  ] as const)('%s in Normal mode', async (_name, keys, cursor, text, caret) => {
    const fixture = await textFixture({ id: 'node', text: 'foo bar', children: [] })
    fixture.input.setSelectionRange(cursor, cursor)

    fixture.press(...keys)

    expect(fixture.node().text).toBe(text)
    expect(fixture.input.selectionStart).toBe(caret)
    expect(fixture.vim.mode).toBe('normal')
  })

  // @requirement PRODUCT.md §20.2.19
  it.each([
    ['3x then 2. deletes two characters, and . keeps the new count', 'abcdefgh', ['3', 'x', '2', '.', '.'], 'h'],
    ['2dw then 3. deletes three words', 'a b c d e f g', ['2', 'd', 'w', '3', '.'], 'f g'],
    ['2~ then 3. toggles three characters', 'abcdef', ['2', '~', '3', '.'], 'ABCDEf'],
    ['3. after an uncounted x deletes three characters', 'abcdef', ['x', '3', '.'], 'ef'],
  ] as const)('%s', async (_name, text, keys, expected) => {
    const fixture = await textFixture({ id: 'node', text, children: [] })
    fixture.input.setSelectionRange(0, 0)

    fixture.press(...keys)

    expect(fixture.node().text).toBe(expected)
  })

  // @requirement PRODUCT.md §20.2.19
  it('replaces the count of a counted text put with the count before dot', async () => {
    const fixture = await textFixture({ id: 'node', text: 'a', children: [] })
    fixture.vim.register.current = { kind: 'text', value: 'x' }
    fixture.input.setSelectionRange(0, 0)

    fixture.press('3', 'p')

    expect(fixture.node().text).toBe('axxx')

    fixture.input.setSelectionRange(0, 0)
    fixture.press('2', '.')

    expect(fixture.node().text).toBe('axxxxx')
  })

  // @requirement PRODUCT.md §20.2.16
  it.each(['p', 'P', 'gp', 'gP', 'vp', 'vP', '.'])('rejects an oversized text put (%s)', async (keys) => {
    const f = await textFixture({ id: 'node', text: 'abc', children: [] })
    const register = { kind: 'text', value: 'a'.repeat(256) } as const
    const last = { kind: 'paste', after: true, text: register.value } as const
    f.vim.register.current = register
    f.commandState.lastChange = last
    f.input.setSelectionRange(1, 1)
    if (keys.startsWith('v')) f.press('v', 'l')
    const mode = f.vim.mode
    const selection = [f.input.selectionStart, f.input.selectionEnd]
    const write = vi.spyOn(f.store, 'replaceTextRange').mockReturnValue(false)

    f.press(...'4097', ...keys.replace('v', ''))

    expect(write).not.toHaveBeenCalled()
    expect(f.vim.mode).toBe(mode)
    expect([f.input.selectionStart, f.input.selectionEnd]).toEqual(selection)
    expect(f.vim.register.current).toBe(register)
    expect(f.commandState.lastChange).toBe(last)
    expect(f.commandState.pending).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.19
  it('rejects the full counted dot before the first repeated Visual or node put', async () => {
    const f = await textFixture({ id: 'node', text: 'abc', children: [] })
    const write = vi.spyOn(f.store, 'replaceTextRange').mockReturnValue(false)
    const repeat = vi.spyOn(f.vim, 'repeatStructural').mockReturnValue(false)
    const source = { nodes: [f.node()], sourceIds: [] }

    for (const last of [
      { kind: 'overwrite', replaced: 1, text: 'x'.repeat(256) },
      { kind: 'structural-forest-put', source, position: 'after', repeat: 3 },
      { kind: 'structural-visual', source, command: 'P', span: 1, repeat: 3 },
    ] as const) {
      f.commandState.lastChange = last

      f.press(...'4097', '.')

      expect(f.commandState.lastChange).toBe(last)
      expect(f.commandState.pending).toBeUndefined()
    }
    expect(write).not.toHaveBeenCalled()
    expect(repeat).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.19
  it('rejects an oversized structural repeat before the first operation', async () => {
    const f = await textFixture({ id: 'node', text: 'abc', children: [] })
    const last = { kind: 'structural-open', position: 'after', text: '' } as const
    const repeat = vi.spyOn(f.vim, 'repeatStructural').mockReturnValue(true)
    const before = f.store.getSnapshot()
    f.commandState.lastChange = last

    f.press('1', '0', '1', '.')

    expect(repeat).not.toHaveBeenCalled()
    expect(f.store.getSnapshot()).toBe(before)
    expect(f.commandState.lastChange).toBe(last)
    expect(f.commandState.pending).toBeUndefined()

    f.press('1', '0', '0', '.')

    expect(repeat).toHaveBeenCalledTimes(100)
  })

  // @requirement PRODUCT.md §20.2.9
  it('selects the counted row with {count}gg like {count}G, and the current parent with gg', async () => {
    const fixture = await textFixture({ id: 'node', text: 'foo', children: [] })
    const moveBoundary = vi.spyOn(fixture.vim, 'moveBoundary').mockImplementation(() => undefined)

    fixture.press('3', 'g', 'g')
    fixture.press('g', 'g')

    expect(moveBoundary).toHaveBeenNthCalledWith(1, 'last', 3)
    expect(moveBoundary).toHaveBeenNthCalledWith(2, 'parent')
    expect(fixture.vim.commandState.pending).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.9
  it.each(['j', 'k'] as const)('runs g%s as the vertical motion %s', async (key) => {
    const fixture = await textFixture({ id: 'node', text: 'foo', children: [] })
    const reveal = vi.spyOn(fixture.vim, 'revealVerticalCaret')

    fixture.press('2', 'g', key)

    expect(reveal).toHaveBeenCalledOnce()
    expect(fixture.vim.commandState.pending).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.9
  it('crosses a line break inside a node with h and l without resting on it', async () => {
    const fixture = await textFixture({ id: 'node', text: 'ab\ncd\n\nef', children: [] })
    fixture.input.setSelectionRange(1, 1)

    fixture.press('l')

    expect(fixture.input.selectionStart).toBe(3)

    fixture.press('l', 'l')

    expect(fixture.input.selectionStart).toBe(6)

    fixture.press('h', 'h')

    expect(fixture.input.selectionStart).toBe(3)

    fixture.press('h')

    expect(fixture.input.selectionStart).toBe(1)
  })

  // @requirement PRODUCT.md §20.2.33
  it('keeps the caret off a final line break after x empties the last line', async () => {
    const fixture = await textFixture({ id: 'node', text: 'ab\nc', children: [] })
    fixture.input.setSelectionRange(3, 3)

    fixture.press('x')

    expect(fixture.node().text).toBe('ab\n')
    expect(fixture.input.selectionStart).toBe(1)
  })

  // @requirement PRODUCT.md §20.2.19
  it('replaces the count of an uncounted Replace with the count before dot', async () => {
    const fixture = await textFixture({ id: 'node', text: '123456789', children: [] })
    fixture.vim.commandState.lastChange = { kind: 'overwrite', text: 'ab', replaced: 2, count: 1 }
    fixture.input.setSelectionRange(4, 4)

    fixture.press('3', '.')

    expect(fixture.node().text).toBe('1234ababab')
  })

  // @requirement PRODUCT.md §20.2.27
  it.each(['y', 'd', 'c'])('cancels %ss without changing text, caret, register or dot', async (operator) => {
    const f = await textFixture({ id: 'node', text: '"one" two', children: [] })
    f.input.setSelectionRange(2, 2)
    const previousChange = { kind: 'delete', motion: 'l', count: 1 } as const
    f.commandState.lastChange = previousChange
    const previousRegister = { kind: 'text', value: 'kept' } as const
    f.vim.register.current = previousRegister

    f.press(operator, 's')

    expect(f.commandState.pending).toBeUndefined()
    expect(f.commandState.lastChange).toBe(previousChange)
    expect(f.vim.register.current).toBe(previousRegister)
    expect(f.input.selectionStart).toBe(2)
    expect(f.node().text).toBe('"one" two')
    expect(f.vim.mode).toBe('normal')

    f.press('.')

    expect(f.node().text).toBe('"oe" two')
  })

  // @requirement PRODUCT.md §20.2.19
  it('repeats a multiline character Visual case change over the same characters', async () => {
    const fixture = await textFixture({ id: 'node', text: 'ab\ncd\nef\ngh', children: [] })
    fixture.input.setSelectionRange(0, 0)
    fixture.press('v', 'w', 'U')

    expect(fixture.node().text).toBe('AB\nCd\nef\ngh')

    fixture.input.setSelectionRange(6, 6)
    fixture.press('.')

    expect(fixture.node().text).toBe('AB\nCd\nEF\nGh')
  })

  // @requirement PRODUCT.md §20.2.4
  it('keeps the caret on its line when Escape leaves Insert at a line start', async () => {
    const fixture = await textFixture({ id: 'node', text: 'ab\ncd', children: [] }, 'insert')
    fixture.input.setSelectionRange(3, 3)
    fixture.vim.beginInsert('node', 'ab\ncd', 3, { kind: 'insert', entry: 'i' })

    fixture.press('Escape')

    expect(fixture.input.selectionStart).toBe(3)
  })

  // @requirement PRODUCT.md §20.2.9
  it('cancels a pending text object when Shift+ArrowRight follows di', async () => {
    const fixture = await textFixture({ id: 'node', text: 'foo bar', children: [] })
    fixture.input.setSelectionRange(1, 1)

    fixture.press('d', 'i')
    fixture.dispatch('ArrowRight', { shiftKey: true })

    expect(fixture.node().text).toBe('foo bar')
    expect(fixture.vim.commandState.pending).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.20
  it('extends and deletes a character Visual selection with the arrow keys and Delete', async () => {
    const fixture = await textFixture({ id: 'node', text: 'foo bar', children: [] })
    fixture.input.setSelectionRange(1, 1)

    fixture.press('v', 'ArrowRight', 'Delete')

    expect(fixture.node().text).toBe('f bar')
    expect(fixture.vim.register.current).toEqual({ kind: 'text', value: 'oo' })
    expect(fixture.vim.mode).toBe('normal')
  })

  // @requirement PRODUCT.md §20.2.11
  it.each([
    ['yiw', ['y', 'i', 'w'], 5, 4, 'bar'],
    ['yb', ['y', 'b'], 6, 4, 'ba'],
    ['y0', ['y', '0'], 5, 0, 'foo b'],
    ['yFo', ['y', 'F', 'o'], 5, 2, 'o b'],
    ['yw', ['y', 'w'], 4, 4, 'bar'],
  ] as const)('leaves the caret at the start of the yanked text for %s', async (_name, keys, cursor, caret, value) => {
    const fixture = await textFixture({ id: 'node', text: 'foo bar', children: [] })
    fixture.input.setSelectionRange(cursor, cursor)

    fixture.press(...keys)

    expect(fixture.vim.register.current).toEqual({ kind: 'text', value })
    expect(fixture.input.selectionStart).toBe(caret)
    expect(fixture.node().text).toBe('foo bar')
  })

  it('does nothing for Y on an image caret or an empty node', async () => {
    const image = await textFixture({
      id: 'node',
      text: 'ab',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })
    image.vim.register.current = { kind: 'text', value: 'keep' }
    image.input.setSelectionRange(2, 2)

    image.press('Y')

    expect(image.vim.register.current).toEqual({ kind: 'text', value: 'keep' })

    const empty = await textFixture({ id: 'node', text: '', children: [] })
    empty.vim.register.current = { kind: 'text', value: 'keep' }

    empty.press('Y')

    expect(empty.vim.register.current).toEqual({ kind: 'text', value: 'keep' })
  })

  it('does not dispatch commands while native text composition is active', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(2, 2)

    handler(store, { id: 'node', text: 'text', children: [] }, true).handle(keyEvent(input, 'Enter'))

    expect(store.createSiblingOrFirstChild).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.4
  it.each<[string, Parameters<typeof keyEvent>[2], VimKeyboardState['mode'] | undefined]>([
    ['x', {}, 'replace'],
    ['r', { ctrlKey: true }, 'normal'],
    ['Escape', {}, 'insert'],
    ['q', {}, 'normal'],
    ['.', { metaKey: true }, undefined],
    [',', { metaKey: true }, undefined],
    ['e', { metaKey: true }, undefined],
    ['z', { metaKey: true }, undefined],
    ['Backspace', { metaKey: true }, undefined],
    ['Backspace', {}, undefined],
    ['Enter', {}, undefined],
    ['ArrowUp', {}, undefined],
    ['ArrowDown', {}, undefined],
  ])('keeps %s %j from the browser (Vim mode %s)', (key, options, mode) => {
    const store = createStore()
    const input = document.createElement('textarea')
    const node: TreeNode = { id: 'node', text: '', children: [] }
    const { handle } = mode === undefined ? handler(store, node) : vimHandler(store, node, mode)
    const event = keyEvent(input, key, options)

    handle(event)

    expect(event.preventDefault).toHaveBeenCalled()
  })

  it.each([
    ['b', {}, false],
    ['v', {}, false],
    ['x', { metaKey: true }, false],
    ['a', { metaKey: true }, true],
    ['c', { metaKey: true }, true],
    ['v', { metaKey: true }, true],
  ])('keeps the mark of a whole selection only for copy, paste and select all: %s %j', (key, options, kept) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.classList.add('select-all')
    const { handle, setSelectAllNodeId } = handler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, key, options))

    expect(input.classList.contains('select-all')).toBe(kept)
    expect(setSelectAllNodeId.mock.calls).toEqual(kept ? [] : [[undefined]])
  })

  it('leaves shortcuts without an editor command to their owner', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const node: TreeNode = { id: 'node', text: '', children: [] }
    const standard = createEditorKeyDownHandler({
      store,
      standardActions: true,
      node,
      isComposing: () => false,
      setSelectAllNodeId: vi.fn(),
      onPreviewAttachment: vi.fn(),
      shiftFocusedNode: vi.fn(),
    })
    const print = keyEvent(input, 'p', { metaKey: true })
    const erase = keyEvent(input, 'Backspace', { metaKey: true })
    const eraseWord = keyEvent(input, 'Backspace', { metaKey: true, altKey: true })

    for (const event of [print, erase, eraseWord]) standard(event)

    expect([print, erase, eraseWord].map((event) => vi.mocked(event.preventDefault).mock.calls.length)).toEqual([
      0, 0, 1,
    ])
    expect(store.deleteSelected).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.22
  it.each([
    ['copy', 'c'],
    ['cut', 'x'],
    ['paste', 'v'],
  ] as const)('reports a failed %s from the context menu and the keyboard', async (command, key) => {
    const store = createStore()
    const error = new Error('clipboard unavailable')
    vi.mocked(store[command]).mockRejectedValue(error)
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 2)
    const node: TreeNode = { id: 'node', text: 'text', children: [] }

    executeEditorContextMenuCommand(command, store, node, input)
    handler(store, node).handle(keyEvent(input, key, { metaKey: true }))

    await vi.waitFor(() => expect(vi.mocked(store.reportError).mock.calls).toEqual([[error], [error]]))
  })

  it('reports a failed copy of the image under the Normal caret', async () => {
    const f = await textFixture({
      id: 'node',
      text: 'one',
      children: [],
      attachment: { id: 'image', mimeType: 'image/png' },
    })
    const error = new Error('clipboard unavailable')
    vi.spyOn(f.store, 'copyVimContent').mockRejectedValueOnce(error)
    const report = vi.spyOn(f.store, 'reportError')
    f.vim.setImageCaret('node', true)
    f.input.setSelectionRange(3, 3)

    f.dispatch('c', { metaKey: true })

    await vi.waitFor(() => expect(report).toHaveBeenCalledExactlyOnceWith(error))
  })

  it.each(['copy', 'cut'] as const)('does nothing for the context-menu %s without a selection', (command) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(2, 2)

    executeEditorContextMenuCommand(command, store, { id: 'node', text: 'text', children: [] }, input)

    expect(store.copy).not.toHaveBeenCalled()
    expect(store.cut).not.toHaveBeenCalled()
    expect(store.paste).not.toHaveBeenCalled()
  })

  it('replaces the selection with the context-menu Paste only in standard editing', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(1, 3)
    const node: TreeNode = { id: 'node', text: 'text', children: [] }

    executeEditorContextMenuCommand('paste', store, node, input)
    executeEditorContextMenuCommand('paste', store, node, input, vimHandler(store, node, 'insert').vim)
    input.setSelectionRange(2, 2)
    executeEditorContextMenuCommand('paste', store, node, input)

    expect(vi.mocked(store.paste).mock.calls).toEqual([
      ['node', 1, undefined, 3],
      ['node', 1],
      ['node', 2],
    ])
  })

  // @requirement PRODUCT.md §20.2.24
  it.each(['normal', 'visual', 'visual-node'] as const)(
    'drops an unfinished command for both Tab directions at the zoom boundary in %s mode',
    (mode) => {
      const store = createStore()
      vi.mocked(store.canShiftNodeVisualOutWithinCurrentParent).mockReturnValue(false)
      const input = document.createElement('textarea')
      const { handle, vim } = vimHandler(store, { id: 'node', text: 'node', children: [] }, mode)
      const shift = mode === 'visual-node' ? vim.nodeVisual.shift : vim.shiftCurrentNode

      vim.commandState.pending = { count: '2', motionCount: '' }
      handle(keyEvent(input, 'Tab', { shiftKey: true }))
      expect(vim.commandState.pending).toBeUndefined()
      expect(shift).not.toHaveBeenCalled()

      vim.commandState.pending = { count: '2', motionCount: '' }
      handle(keyEvent(input, 'Tab'))
      expect(vim.commandState.pending).toBeUndefined()
      expect(shift).toHaveBeenCalledOnce()
      expect(vim.beginReplace).not.toHaveBeenCalled()
    },
  )

  // @requirement PRODUCT.md §20.2.5
  it.each(['insert', 'replace'] as const)('ends the text session when Escape leaves %s mode', (mode) => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: '', children: [] }, mode)

    handle(keyEvent(input, 'Escape'))

    expect(vim.mode).toBe('normal')
    expect(store.endTextSession).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.2.10
  it('inserts the counted copies after the typed text and rests on their last character', async () => {
    const f = await textFixture({ id: 'node', text: 'abcd', children: [] }, 'insert')
    vi.mocked(f.vim.finishInsert).mockReturnValueOnce({ nodeId: 'node', position: 2, text: 'XX' })
    const show = vi.spyOn(editorDom, 'setEditableText')
    f.input.setSelectionRange(2, 2)

    f.press('Escape')

    expect(f.node().text).toBe('abXXcd')
    expect(show).toHaveBeenCalledExactlyOnceWith(f.input, 'abXXcd')
    expect(f.input.selectionStart).toBe(3)
    show.mockRestore()
  })

  // @requirement PRODUCT.md §20.2.4
  it.each([
    ['', true, { cursor: 0, imageActive: true }],
    ['', false, { cursor: 0, imageActive: false }],
    ['ab', true, { cursor: 1, imageActive: false }],
  ])('places the caret of %j after Escape (image %s)', async (text, image, expected) => {
    const f = await textFixture(
      { id: 'node', text, children: [], ...(image && { attachment: { id: 'image', mimeType: 'image/png' } }) },
      'insert',
    )
    f.input.setSelectionRange(text.length, text.length)

    f.press('Escape')

    expect(f.caret()).toMatchObject(expected)
  })

  // @requirement PRODUCT.md §20.2.19
  it.each([true, false])('interrupts Insert recording only when Backspace removes the empty node: %s', (removed) => {
    const store = createStore()
    vi.mocked(store.deleteEmptySelected).mockReturnValue(removed)
    const input = document.createElement('textarea')
    const { handle, vim } = vimHandler(store, { id: 'node', text: '', children: [] }, 'insert')

    handle(keyEvent(input, 'Backspace'))

    expect(vim.finishInsert).toHaveBeenCalledTimes(removed ? 1 : 0)
  })

  it.each([
    ['a', { ctrlKey: true }, 1],
    ['E', { ctrlKey: true, shiftKey: true }, 1],
    ['a', {}, 0],
    ['a', { ctrlKey: true, altKey: true }, 0],
    ['k', { ctrlKey: true }, 0],
  ])('ends the text session for a native caret key only: %s %j', (key, options, ends) => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle } = handler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, key, options))

    expect(store.endTextSession).toHaveBeenCalledTimes(ends)
  })

  it('dispatches structural and navigation commands with the current caret position', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(2, 2)
    const { handle } = handler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'Enter'))
    handle(keyEvent(input, 'ArrowUp'))
    handle(keyEvent(input, 'ArrowDown'))
    handle(keyEvent(input, 'Backspace', { metaKey: true }))

    expect(store.createSiblingOrFirstChild).toHaveBeenCalledWith(2)
    expect(store.moveSelection).toHaveBeenNthCalledWith(1, 'up', 2)
    expect(store.moveSelection).toHaveBeenNthCalledWith(2, 'down', 2)
    expect(store.deleteSelected).toHaveBeenCalledOnce()
  })

  it('routes command navigation, history, and image preview actions', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const node: TreeNode = {
      id: 'node',
      text: 'texted',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    }
    const { handle, onPreviewAttachment } = handler(store, node)

    handle(keyEvent(input, '.', { metaKey: true }))
    handle(keyEvent(input, ',', { metaKey: true }))
    handle(keyEvent(input, 'z', { metaKey: true }))
    handle(keyEvent(input, 'z', { metaKey: true, shiftKey: true }))
    handle(keyEvent(input, 'y', { metaKey: true }))

    expect(store.enter).toHaveBeenCalledOnce()
    expect(store.leave).toHaveBeenCalledOnce()
    expect(store.undo).toHaveBeenCalledOnce()
    expect(store.redo).toHaveBeenCalledOnce()
    expect(onPreviewAttachment).toHaveBeenCalledWith('image')
  })

  it('resyncs the image caret after entering a node with Cmd+.', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, '.', { metaKey: true }))

    expect(store.enter).toHaveBeenCalledOnce()
    expect(vim.syncImageCaretToFocus).toHaveBeenCalledOnce()
  })

  it('dispatches Backspace at a collapsed start caret to preceding-empty-row deletion', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'Bugfixes'
    input.setSelectionRange(0, 0)
    const { handle } = handler(store, { id: 'node', text: 'Bugfixes', children: [] })
    const event = keyEvent(input, 'Backspace')

    handle(event)

    expect(store.backspaceAtStart).toHaveBeenCalledWith(0)
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it.each([
    { start: 1, end: 1, options: {} },
    { start: 0, end: 3, options: {} },
    { start: 0, end: 0, options: { altKey: true } },
    { start: 0, end: 0, options: { ctrlKey: true } },
    { start: 0, end: 0, options: { shiftKey: true } },
  ])(
    'keeps text ranges, nonzero carets and modified Backspace out of adjacent-row deletion: %j',
    ({ start, end, options }) => {
      const store = createStore()
      const input = document.createElement('textarea')
      input.value = 'Bugfixes'
      input.setSelectionRange(start, end, 'backward')
      const { handle } = handler(store, { id: 'node', text: 'Bugfixes', children: [] })

      handle(keyEvent(input, 'Backspace', options))

      expect(store.backspaceAtStart).not.toHaveBeenCalled()
    },
  )

  it.each([true, false])('interrupts Insert recording only after a successful adjacent-row deletion: %s', (removed) => {
    const store = createStore()
    vi.mocked(store.backspaceAtStart).mockReturnValue(removed)
    const input = document.createElement('textarea')
    input.value = 'Current'
    input.setSelectionRange(0, 0)
    const { handle, vim } = vimHandler(store, { id: 'node', text: 'Current', children: [] })
    vim.mode = 'insert'

    handle(keyEvent(input, 'Backspace'))

    expect(vim.finishInsert).toHaveBeenCalledTimes(removed ? 1 : 0)
    expect(vim.setMode).not.toHaveBeenCalled()
  })

  it('selects all linked content and leaves Backspace to native character editing', async () => {
    const store = createStore()
    const input = document.createElement('div')
    input.innerHTML = '<a href="https://example.test">link</a>'
    document.body.append(input)
    const node = {
      id: 'node',
      text: 'link',
      links: [{ start: 0, end: 4, url: 'https://example.test' }],
      children: [],
    }
    const { handle, setSelectAllNodeId } = handler(store, node)

    const selectAllEvent = keyEvent(input, 'a', { metaKey: true })

    handle(selectAllEvent)
    await Promise.resolve()
    const selection = window.getSelection()!
    const range = document.createRange()

    range.selectNodeContents(input)
    range.collapse(false)
    selection.removeAllRanges()
    selection.addRange(range)
    const deleteEvent = keyEvent(input, 'Backspace')

    handle(deleteEvent)

    expect(selectAllEvent.preventDefault).toHaveBeenCalledOnce()
    expect(setSelectAllNodeId).toHaveBeenCalledWith('node')
    expect(store.deleteLink).not.toHaveBeenCalled()
    expect(deleteEvent.preventDefault).not.toHaveBeenCalled()
  })

  it('selects all plain text content explicitly', async () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'plain text'
    input.setSelectionRange(2, 2)
    const { handle, setSelectAllNodeId } = handler(store, { id: 'node', text: 'plain text', children: [] })

    const event = keyEvent(input, 'a', { metaKey: true })

    handle(event)
    await Promise.resolve()

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)
    expect(setSelectAllNodeId).toHaveBeenCalledWith('node')
  })

  it('leaves collapsed copy and cut selections to the browser', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(2, 2)
    const { handle } = handler(store, { id: 'node', text: 'text', children: [] })

    const copyEvent = keyEvent(input, 'c', { metaKey: true })
    const cutEvent = keyEvent(input, 'x', { metaKey: true })

    handle(copyEvent)
    handle(cutEvent)

    expect(copyEvent.preventDefault).not.toHaveBeenCalled()
    expect(cutEvent.preventDefault).not.toHaveBeenCalled()
    expect(store.copy).not.toHaveBeenCalled()
    expect(store.cut).not.toHaveBeenCalled()
  })

  it('copies a non-empty plain-text selection through the store', async () => {
    const { store, node, clipboard } = await createRealStoreHarness({
      document: { roots: [{ id: 'node', text: 'text', children: [] }] },
    })
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 4)
    const { handle } = handler(store, node())

    const event = keyEvent(input, 'c', { metaKey: true })

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()

    await vi.waitFor(() => expect(clipboard.written?.text).toBe('text'))

    expect(node().text).toBe('text')
  })

  it('cuts a non-empty plain-text selection through the store', async () => {
    const { store, node, clipboard } = await createRealStoreHarness({
      document: { roots: [{ id: 'node', text: 'text', children: [] }] },
    })
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 4)
    const { handle } = handler(store, node())

    const event = keyEvent(input, 'x', { metaKey: true })

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()

    await vi.waitFor(() => expect(node().text).toBe(''))

    expect(clipboard.written?.text).toBe('text')

    store.undo()

    expect(node().text).toBe('text')
  })

  it('pastes the clipboard through the store on Cmd+V', async () => {
    const { store, node, clipboard } = await createRealStoreHarness({
      document: { roots: [{ id: 'node', text: 'text', children: [] }] },
    })
    clipboard.current = { kind: 'text', text: 'XY' }
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(2, 2)
    const { handle } = handler(store, node())

    const event = keyEvent(input, 'v', { metaKey: true })

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()

    await vi.waitFor(() => expect(node().text).toBe('teXYxt'))

    store.undo()

    expect(node().text).toBe('text')
  })

  it('does not open a preview for an image command when the node has no attachment', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, onPreviewAttachment } = handler(store, { id: 'node', text: 'text', children: [] })

    const event = keyEvent(input, 'y', { metaKey: true })

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(onPreviewAttachment).not.toHaveBeenCalled()
    expect(store.toggleStrikethrough).not.toHaveBeenCalled()
  })

  it('opens the image preview with Cmd+Y in Normal mode without toggling a strikethrough', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    const attached: TreeNode = {
      id: 'node',
      text: 'text',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    }
    const { handle, onPreviewAttachment } = vimHandler(store, attached)

    handle(keyEvent(input, 'y', { metaKey: true }))
    handle(keyEvent(input, 'y', { metaKey: true, shiftKey: true }))

    expect(onPreviewAttachment).toHaveBeenCalledExactlyOnceWith('image')
    expect(store.toggleStrikethrough).not.toHaveBeenCalled()
  })

  it('prevents the default for Cmd+0 without dispatching a command', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(2, 2)
    const { handle } = handler(store, { id: 'node', text: 'text', children: [] })

    const event = keyEvent(input, '0', { metaKey: true })

    handle(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(store.createSiblingOrFirstChild).not.toHaveBeenCalled()
    expect(store.moveSelection).not.toHaveBeenCalled()
    expect(store.endTextSession).not.toHaveBeenCalled()
  })

  it('ends the text session for boundary keys that do not move the selection', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(2, 2)
    const { handle } = handler(store, { id: 'node', text: 'text', children: [] })

    for (const key of ['Home', 'End', 'PageUp', 'PageDown']) handle(keyEvent(input, key))

    expect(store.endTextSession).toHaveBeenCalledTimes(4)
    expect(store.moveHorizontal).not.toHaveBeenCalled()
  })

  it('moves horizontally at a text boundary and prevents the browser default', () => {
    const store = createStore()
    vi.mocked(store.moveHorizontal).mockReturnValue(true)
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(2, 2)
    const { handle } = handler(store, { id: 'node', text: 'text', children: [] })

    const left = keyEvent(input, 'ArrowLeft')
    const right = keyEvent(input, 'ArrowRight')

    handle(left)
    handle(right)

    expect(store.moveHorizontal).toHaveBeenNthCalledWith(1, 'left', 2)
    expect(store.moveHorizontal).toHaveBeenNthCalledWith(2, 'right', 2)
    expect(left.preventDefault).toHaveBeenCalledOnce()
    expect(right.preventDefault).toHaveBeenCalledOnce()
    expect(store.endTextSession).not.toHaveBeenCalled()
  })

  it('moves onto an attached image with l, back to text with h, and opens it with Enter', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'texted'
    input.setSelectionRange(1, 2)
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'

    row.append(input, document.createElement('button'))
    document.body.append(row)
    const node = {
      id: 'node',
      text: 'texted',
      attachment: { id: 'image', mimeType: 'image/png' as const },
      children: [],
    }
    const { handle, onPreviewAttachment, caret, caretNodeId } = vimHandler(store, node)

    handle(keyEvent(input, '3'))
    handle(keyEvent(input, 'l'))
    handle(keyEvent(input, 'l'))
    handle(keyEvent(input, 'l'))

    expect(input.selectionStart).toBe(6)
    expect(input.selectionEnd).toBe(6)
    expectImageCaret(caretNodeId, caret, 'node', true)

    const enter = keyEvent(input, 'Enter')

    handle(enter)

    expect(onPreviewAttachment).toHaveBeenCalledOnce()
    expect(onPreviewAttachment).toHaveBeenCalledWith('image')
    expect(store.createSiblingOrFirstChild).not.toHaveBeenCalled()
    expect(enter.preventDefault).toHaveBeenCalledOnce()

    handle(keyEvent(input, 'h'))

    expect(input.selectionStart).toBe(5)
    expect(input.selectionEnd).toBe(6)
    expectImageCaret(caretNodeId, caret, 'node', false)

    row.remove()
  })

  it('restores the saved text position when h exits an image entered with j', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(1, 2)
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'

    row.append(input)
    document.body.append(row)
    const node = {
      id: 'node',
      text: 'text',
      attachment: { id: 'image', mimeType: 'image/png' as const },
      children: [],
    }
    const { handle, caret, caretNodeId } = vimHandler(store, node)

    handle(keyEvent(input, 'j'))
    input.classList.add('node-input-image-caret')
    handle(keyEvent(input, 'h'))

    expect(input.selectionStart).toBe(1)
    expect(input.selectionEnd).toBe(2)
    expectImageCaret(caretNodeId, caret, 'node', false)

    row.remove()
  })

  it('uses j and k to move between text and an attached image before changing nodes', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(1, 1)
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'

    row.append(input)
    document.body.append(row)
    const node = {
      id: 'node',
      text: 'text',
      attachment: { id: 'image', mimeType: 'image/png' as const },
      children: [],
    }
    const { handle, caret, caretNodeId } = vimHandler(store, node)

    handle(keyEvent(input, 'j'))

    expect(input.selectionStart).toBe(4)
    expect(store.moveSelection).not.toHaveBeenCalled()
    expectImageCaret(caretNodeId, caret, 'node', true)

    handle(keyEvent(input, 'k'))

    expect(input.selectionStart).toBe(1)
    expect(input.selectionEnd).toBe(2)
    expect(store.moveSelection).not.toHaveBeenCalled()
    expectImageCaret(caretNodeId, caret, 'node', false)

    row.remove()
  })

  it('keeps j on an image at the default next-node motion and uses k for an image-only previous node', async () => {
    const image: TreeNode = {
      id: 'node',
      text: 'text',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    }
    const first = await textFixture(image)
    const initialFocus = first.snapshot().focus
    first.input.setSelectionRange(4, 4)

    first.input.classList.add('node-input-image-caret')
    first.press('j')

    expect(first.snapshot().location.selectedNodeId).toBe('node')
    expect(first.snapshot().focus).toEqual(initialFocus)
    expectImageCaret(first.caretNodeId, first.caret, 'node', true)

    const imageOnly = {
      id: 'image-only',
      text: '',
      attachment: { id: 'image', mimeType: 'image/png' as const },
      children: [],
    }
    const second = await textFixture(imageOnly, 'normal', {
      document: { roots: [{ id: 'previous', text: 'Previous', children: [] }, imageOnly] },
      location: { currentParentId: null, selectedNodeId: 'image-only' },
    })

    second.press('k')

    expect(second.snapshot().location.selectedNodeId).toBe('previous')
    expect(second.snapshot().focus).toMatchObject({ nodeId: 'previous', cursor: 0 })
    expectImageCaret(second.caretNodeId, second.caret, 'previous', false)
  })

  it('restores a valid text character after an oversized counted l enters an image', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'abcd'
    input.setSelectionRange(1, 2)
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'

    row.append(input)
    document.body.append(row)
    const { handle, vim, caret, caretNodeId } = vimHandler(store, {
      id: 'node',
      text: input.value,
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    handle(keyEvent(input, '9'))
    handle(keyEvent(input, 'l'))

    expect(input.selectionStart).toBe(4)
    expect(vim.imageTextCursor.current).toBe(3)

    input.classList.add('node-input-image-caret')
    handle(keyEvent(input, 'h'))

    expect(input.selectionStart).toBe(3)
    expect(input.selectionEnd).toBe(4)
    expectImageCaret(caretNodeId, caret, 'node', false)

    row.remove()
  })

  it('does not save a text return position for an image-only node before its caret class settles', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const { handle, vim, caret, caretNodeId } = vimHandler(store, {
      id: 'node',
      text: '',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    handle(keyEvent(input, 'l'))

    expect(vim.imageTextCursor.current).toBeUndefined()
    expect(input.selectionStart).toBe(0)
    expectImageCaret(caretNodeId, caret, 'node', true)
  })

  it('starts the next node at its text caret when j leaves an active image', async () => {
    const image: TreeNode = {
      id: 'root-image',
      text: 'Root',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    }
    const { snapshot, input, press, caret, caretNodeId } = await textFixture(image, 'normal', {
      document: { roots: [image, { id: 'next', text: 'Next', children: [] }] },
    })
    input.setSelectionRange(3, 3)

    input.classList.add('node-input-image-caret')
    press('j')

    expect(snapshot().location.selectedNodeId).toBe('next')
    expect(snapshot().focus).toMatchObject({ nodeId: 'next', cursor: 0 })
    expectImageCaret(caretNodeId, caret, 'next', false)
  })

  it('opens an image-only node from its sole Normal-mode character', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'

    row.append(input, document.createElement('button'))
    document.body.append(row)
    const { handle, onPreviewAttachment } = vimHandler(store, {
      id: 'empty-image',
      text: '',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [],
    })

    handle(keyEvent(input, 'Enter'))

    expect(onPreviewAttachment).toHaveBeenCalledWith('image')
    expect(store.createSiblingOrFirstChild).not.toHaveBeenCalled()

    row.remove()
  })

  it('opens the hyperlink under the Normal-mode caret with Enter', () => {
    const store = createStore()
    const url = 'https://example.test'
    const text = `A${url}B`
    const links = [{ start: 1, end: 1 + url.length, url }]
    const input = document.createElement('textarea')
    input.value = text
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)

    const firstChar = keyEvent(input, 'Enter')
    input.setSelectionRange(1, 1)

    vimHandler(store, { id: 'node', text, links, children: [] }).handle(firstChar)

    expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer')
    expect(firstChar.preventDefault).toHaveBeenCalledOnce()

    open.mockClear()
    const lastChar = keyEvent(input, 'Enter')
    input.setSelectionRange(url.length, url.length)

    vimHandler(store, { id: 'node', text, links, children: [] }).handle(lastChar)

    expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer')

    open.mockRestore()
  })

  it('does nothing on Enter when the Normal-mode caret is adjacent to but outside a hyperlink', () => {
    const store = createStore()
    const url = 'https://example.test'
    const text = `A${url}B`
    const links = [{ start: 1, end: 1 + url.length, url }]
    const input = document.createElement('textarea')
    input.value = text
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)

    input.setSelectionRange(0, 0)

    vimHandler(store, { id: 'node', text, links, children: [] }).handle(keyEvent(input, 'Enter'))
    input.setSelectionRange(1 + url.length, 1 + url.length)

    vimHandler(store, { id: 'node', text, links, children: [] }).handle(keyEvent(input, 'Enter'))

    expect(open).not.toHaveBeenCalled()

    open.mockRestore()
  })

  it('does nothing on Enter when the node has no links', () => {
    const store = createStore()
    const input = document.createElement('textarea')
    input.value = 'plain text'
    input.setSelectionRange(2, 2)
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { handle } = vimHandler(store, { id: 'node', text: input.value, children: [] })

    handle(keyEvent(input, 'Enter'))

    expect(open).not.toHaveBeenCalled()

    open.mockRestore()
  })

  it('discards a pending count and does not open the link on Enter', () => {
    const store = createStore()
    const url = 'https://example.test'
    const text = `A${url}B`
    const links = [{ start: 1, end: 1 + url.length, url }]
    const input = document.createElement('textarea')
    input.value = text
    input.setSelectionRange(1, 1)
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { handle, vim } = vimHandler(store, { id: 'node', text, links, children: [] })
    vim.commandState.pending = { count: '3', motionCount: '' }

    handle(keyEvent(input, 'Enter'))

    expect(open).not.toHaveBeenCalled()

    open.mockRestore()
  })

  it('leaves Enter as a no-op over a hyperlink in character Visual mode', () => {
    const store = createStore()
    const url = 'https://example.test'
    const text = `A${url}B`
    const links = [{ start: 1, end: 1 + url.length, url }]
    const input = document.createElement('textarea')
    input.value = text
    input.setSelectionRange(1, 2)
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { handle } = vimHandler(store, { id: 'node', text, links, children: [] }, 'visual')

    handle(keyEvent(input, 'Enter'))

    expect(open).not.toHaveBeenCalled()

    open.mockRestore()
  })

  it('ends the text session instead of moving when text is selected', () => {
    const store = createStore()
    vi.mocked(store.moveHorizontal).mockReturnValue(true)
    const input = document.createElement('textarea')
    input.value = 'text'
    input.setSelectionRange(0, 4)
    const { handle } = handler(store, { id: 'node', text: 'text', children: [] })

    handle(keyEvent(input, 'ArrowLeft'))

    expect(store.moveHorizontal).not.toHaveBeenCalled()
    expect(store.endTextSession).toHaveBeenCalledOnce()
  })
})
