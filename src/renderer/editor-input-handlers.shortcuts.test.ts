// @vitest-environment jsdom

import type { KeyboardEvent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorStore } from '../application/editor-store'
import type { TreeNode } from '../domain/document'
import { createEditorKeyDownHandler } from './editor-input-handlers'
import type { VimKeyboardState } from './editor-input-handlers'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { createEditorStoreDouble } from './test/editor-store-double'
import { createVimKeyboardDouble } from './test/vim-keyboard-double'

type Mode = VimKeyboardState['mode'] | 'standard'

const modes: Mode[] = ['standard', 'insert', 'normal', 'visual', 'visual-node']
const node: TreeNode = { id: 'node', text: 'hello', children: [] }
const storeCalls = [
  'copy',
  'cut',
  'paste',
  'undo',
  'redo',
  'deleteSelected',
  'enter',
  'leave',
  'toggleStrikethrough',
  'applyFold',
] as const

const quit = vi.fn(async () => {})

beforeEach(() => {
  vi.useFakeTimers()
  quit.mockClear()
  Object.assign(window, { treeApi: { quit } })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

interface Press {
  key: string
  ctrl?: boolean
  meta?: boolean
  alt?: boolean
  shift?: boolean
}

const editCalls = [
  'deleteEmptySelected',
  'backspaceAtStart',
  'createSiblingOrFirstChild',
  'moveSelection',
  'moveHorizontal',
] as const

function setup(mode: Mode, text = node.text) {
  const store = createEditorStoreDouble({
    snapshot: { status: 'ready', location: { currentParentId: null, selectedNodeId: 'node' } },
    copy: vi.fn(async () => true),
    cut: vi.fn(async () => true),
    paste: vi.fn(async () => {}),
    deleteSelected: vi.fn(() => true),
  }) as EditorStore
  const input = document.createElement('textarea')
  input.value = text
  input.setSelectionRange(1, 3)
  const onPreviewAttachment = vi.fn()
  const double = mode === 'standard' ? undefined : createVimKeyboardDouble({ mode, onPreviewAttachment })
  const handle = createEditorKeyDownHandler({
    store,
    node: { ...node, text, attachment: { id: 'attachment', mimeType: 'image/png' } },
    isComposing: () => false,
    setSelectAllNodeId: vi.fn(),
    onPreviewAttachment,
    shiftFocusedNode: vi.fn(),
    vim: double?.vim,
    shortcuts: APPLE_SHORTCUTS,
  })
  const press = (spec: Press): KeyboardEvent<HTMLElement> => {
    const event = {
      currentTarget: input,
      key: spec.key,
      altKey: spec.alt ?? false,
      ctrlKey: spec.ctrl ?? false,
      metaKey: spec.meta ?? false,
      shiftKey: spec.shift ?? false,
      repeat: false,
      nativeEvent: { isComposing: false },
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent<HTMLElement>
    handle(event)
    return event
  }
  const outcome = (event: KeyboardEvent<HTMLElement>) => ({
    prevented: vi.mocked(event.preventDefault).mock.calls.length > 0,
    calls: storeCalls.filter((name) => vi.mocked(store[name] as () => unknown).mock.calls.length > 0),
    quit: quit.mock.calls.length,
  })
  return { store, double, input, press, outcome }
}

describe('Cmd and Ctrl in Vim modes', () => {
  it('runs Cmd+Z in every mode', () => {
    for (const mode of modes) {
      const { press, outcome, store } = setup(mode)

      expect(outcome(press({ key: 'z', meta: true })).calls).toEqual(['undo'])
      expect(vi.mocked(store.undo)).toHaveBeenCalledTimes(1)
    }
  })

  it.each([
    ['d', 'half-down'],
    ['u', 'half-up'],
  ] as const)('keeps Ctrl+%s the Vim viewport motion in Normal', (key, motion) => {
    const { press, double } = setup('normal')
    const event = press({ key, ctrl: true })

    expect(event.preventDefault).toHaveBeenCalled()
    expect(double!.vim.moveViewport).toHaveBeenCalledWith('node', motion, expect.any(Number))
  })

  it('keeps Ctrl+O leaving the node and Ctrl+R redoing in Normal', () => {
    const leave = setup('normal')

    leave.press({ key: 'o', ctrl: true })

    expect(leave.store.leave).toHaveBeenCalledTimes(1)

    const redo = setup('normal')

    redo.press({ key: 'r', ctrl: true })

    expect(redo.store.redo).toHaveBeenCalledTimes(1)
    expect(redo.store.undo).not.toHaveBeenCalled()
  })

  it.each(['visual', 'visual-node'] as const)('blocks Ctrl+D/U/O/R in %s', (mode) => {
    for (const key of ['d', 'u', 'o', 'r']) {
      const { press, store } = setup(mode)

      expect(press({ key, ctrl: true }).preventDefault).toHaveBeenCalled()
      expect(store.leave).not.toHaveBeenCalled()
      expect(store.redo).not.toHaveBeenCalled()
    }
  })

  it.each(['normal', 'visual', 'visual-node'] as const)('blocks an unmapped Ctrl key in %s', (mode) => {
    const { press } = setup(mode)

    expect(press({ key: 'n', ctrl: true }).preventDefault).toHaveBeenCalled()
    expect(press({ key: 'f', ctrl: true }).preventDefault).toHaveBeenCalled()
  })

  it.each(['standard', 'insert'] as const)('leaves an unmapped Ctrl key native in %s', (mode) => {
    const { press } = setup(mode)

    expect(press({ key: 'n', ctrl: true }).preventDefault).not.toHaveBeenCalled()
    expect(press({ key: 'd', ctrl: true }).preventDefault).not.toHaveBeenCalled()
  })

  it('keeps a pending operator through a bare Control keydown', () => {
    const { press, double } = setup('normal')
    double!.commandState.pending = { operator: 'd' }

    press({ key: 'Control', ctrl: true })

    expect(double!.commandState.pending).toEqual({ operator: 'd' })
  })

  it('discards a pending operator through a blocked Ctrl combination', () => {
    const { press, double } = setup('normal')
    double!.commandState.pending = { operator: 'd' }

    press({ key: 'n', ctrl: true })

    expect(double!.commandState.pending).toBeUndefined()
  })

  it.each(modes)('gives Ctrl no application command in %s', (mode) => {
    const { press, outcome } = setup(mode)
    for (const key of ['z', 'q', 'p', 'c', 'Backspace']) {
      const result = outcome(press({ key, ctrl: true }))

      expect(result.calls).toEqual([])
      expect(result.quit).toBe(0)
    }
  })
})

// @requirement PRODUCT.md §20.2.27
describe('Option and Cmd with editing and navigation keys', () => {
  const editing = ['Backspace', 'Delete', 'Enter']
  const navigation = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']
  // Cmd+Enter, Cmd+Backspace and Shift+Cmd+Backspace are application commands.
  const combinations = [
    ...[
      ...[...editing, ...navigation].map((key) => ({ key, alt: true })),
      ...['Delete', ...navigation].map((key) => ({ key, meta: true })),
      ...[...editing, ...navigation].map((key) => ({ key, alt: true, meta: true })),
    ].flatMap((press) => [press, { ...press, shift: true }]),
    { key: 'Enter', meta: true, shift: true },
  ]

  it.each(['normal', 'visual', 'visual-node'] as const)(
    'do nothing in %s and discard an unfinished command',
    (mode) => {
      for (const text of ['hello', '']) {
        for (const combination of combinations) {
          const { press, store, double, input } = setup(mode, text)
          double!.commandState.pending = { operator: 'd' }

          const event = press(combination)

          const name = JSON.stringify({ text, ...combination })
          expect(event.preventDefault, name).toHaveBeenCalled()
          expect(double!.commandState.pending, name).toBeUndefined()
          expect(double!.vim.mode, name).toBe(mode)
          expect([input.selectionStart, input.selectionEnd], name).toEqual(text ? [1, 3] : [0, 0])
          for (const command of editCalls) expect(store[command], name + command).not.toHaveBeenCalled()
        }
      }
    },
  )

  it.each(['standard', 'insert'] as const)('keep their native action in %s', (mode) => {
    for (const key of ['ArrowLeft', 'Delete']) {
      const { press } = setup(mode)

      expect(press({ key, alt: true }).preventDefault, key).not.toHaveBeenCalled()
    }
  })
})

// @requirement PRODUCT.md §10
describe('macOS caret keys while typing', () => {
  it.each(['standard', 'insert'] as const)(
    'ends the text session for a native Ctrl caret movement, without taking the key, in %s',
    (mode) => {
      for (const key of ['a', 'b', 'e', 'f', 'n', 'p', 'v', 'B']) {
        const { press, store } = setup(mode)

        const event = press({ key, ctrl: true, shift: key === 'B' })

        expect(vi.mocked(store.endTextSession), key).toHaveBeenCalledOnce()
        expect(vi.mocked(event.preventDefault), key).not.toHaveBeenCalled()
      }
    },
  )

  it('keeps the text session for Ctrl editing keys', () => {
    const { press, store } = setup('standard')
    for (const key of ['d', 'h', 'k', 't']) press({ key, ctrl: true })

    expect(vi.mocked(store.endTextSession)).not.toHaveBeenCalled()
  })
})
