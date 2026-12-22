import { describe, expect, it, vi } from 'vitest'
import { handleRowTextKey, type RowTextKeyContext } from './row-text-keys'
import { createVimCommandState } from './vim-command-state'
import type { VimPendingCommand } from './vim-keyboard-types'
import type { VimTextCommandState } from './vim-session-finish'

type Modifiers = Partial<Omit<RowTextKeyContext['event'], 'key'>>

const shift = { shiftKey: true }
const alt = { altKey: true }
const primary = { metaKey: true }

function press(
  text: string,
  [anchor, focus]: readonly [number, number],
  key: string,
  modifiers: Modifiers = {},
  vim?: VimTextCommandState,
) {
  const setCaret = vi.fn<RowTextKeyContext['setCaret']>()
  const copy = vi.fn<(text: string) => void>()
  const consumed = handleRowTextKey({
    event: { key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...modifiers },
    vim,
    text,
    caret: { key: 'row', anchor, focus },
    setCaret,
    copy,
  })
  const next = setCaret.mock.lastCall?.[0]
  return { consumed, range: next && [next.anchor, next.focus], copied: copy.mock.lastCall?.[0] }
}

// @requirement PRODUCT.md §27.6
describe('standard text keys of a read-only row', () => {
  it.each<[string, Modifiers, [number, number], [number, number]]>([
    ['ArrowLeft', {}, [3, 3], [2, 2]],
    ['ArrowRight', {}, [3, 3], [4, 4]],
    ['ArrowLeft', {}, [0, 0], [0, 0]],
    ['ArrowRight', {}, [7, 7], [7, 7]],
    ['ArrowLeft', {}, [1, 5], [1, 1]],
    ['ArrowLeft', {}, [5, 1], [1, 1]],
    ['ArrowRight', {}, [1, 5], [5, 5]],
    ['ArrowRight', {}, [5, 1], [5, 5]],
    ['ArrowLeft', shift, [1, 5], [1, 4]],
    ['ArrowRight', shift, [5, 1], [5, 2]],
    ['Home', {}, [2, 4], [0, 0]],
    ['End', {}, [2, 4], [7, 7]],
    ['Home', shift, [2, 4], [2, 0]],
    ['End', shift, [2, 4], [2, 7]],
    ['ArrowLeft', alt, [7, 7], [4, 4]],
    ['ArrowRight', alt, [0, 0], [3, 3]],
    ['ArrowLeft', { ...alt, ...shift }, [7, 7], [7, 4]],
    ['ArrowRight', { ...alt, ...shift }, [0, 0], [0, 3]],
    ['ArrowLeft', primary, [2, 4], [0, 0]],
    ['ArrowRight', primary, [2, 4], [7, 7]],
    ['ArrowLeft', { ...primary, ...shift }, [2, 4], [2, 0]],
    ['ArrowRight', { ...primary, ...shift }, [2, 4], [2, 7]],
    ['a', primary, [2, 4], [0, 7]],
  ])('moves with %s %j from %j to %j', (key, modifiers, from, to) => {
    expect(press('one two', from, key, modifiers)).toEqual({ consumed: true, range: to, copied: undefined })
  })

  it('steps over an emoji as one character', () => {
    const text = 'a👩🏽‍🚀b'
    const end = text.length - 1

    expect(press(text, [1, 1], 'ArrowRight').range).toEqual([end, end])
    expect(press(text, [end, end], 'ArrowLeft').range).toEqual([1, 1])
  })

  it('copies the selection in either direction and nothing from a caret', () => {
    expect(press('one two', [1, 5], 'c', primary)).toEqual({ consumed: true, range: undefined, copied: 'ne t' })
    expect(press('one two', [5, 1], 'c', primary).copied).toBe('ne t')
    expect(press('one two', [3, 3], 'c', primary)).toEqual({ consumed: true, range: undefined, copied: undefined })
  })

  it.each<[string, Modifiers]>([
    ['x', {}],
    ['v', {}],
    ['ArrowUp', {}],
    ['x', primary],
    ['c', { ...primary, ...alt }],
    ['C', { ...primary, ...shift }],
    ['A', { ...primary, ...shift }],
    ['c', { ctrlKey: true }],
    ['ArrowLeft', { ctrlKey: true }],
  ])('leaves %s %j to its caller', (key, modifiers) => {
    expect(press('one two', [1, 5], key, modifiers)).toEqual({
      consumed: false,
      range: undefined,
      copied: undefined,
    })
  })
})

// @requirement PRODUCT.md §27.6
describe('Vim text keys of a read-only row', () => {
  const vimState = (mode: VimTextCommandState['mode']): VimTextCommandState => ({
    mode,
    commandState: createVimCommandState(),
    setMode: vi.fn(),
  })

  it('selects the whole text in Visual mode and leaves empty text alone', () => {
    const vim = vimState('normal')

    expect(press('', [0, 0], 'a', primary, vim)).toEqual({ consumed: true, range: undefined, copied: undefined })
    expect(vim.setMode).not.toHaveBeenCalled()
    expect(press('one two', [2, 2], 'a', primary, vim).range).toEqual([0, 6])
    expect(vim.setMode).toHaveBeenCalledExactlyOnceWith('visual')
  })

  it.each<[VimTextCommandState['mode'], string, Modifiers]>([
    ['visual-node', 'ArrowLeft', {}],
    ['normal', 'l', alt],
    ['normal', 'ArrowLeft', primary],
    ['normal', 'o', {}],
    ['normal', 'y', {}],
    ['normal', 'j', {}],
    ['visual', 'j', {}],
  ])('leaves %s %s %j to its caller', (mode, key, modifiers) => {
    expect(press('one two', [2, 2], key, modifiers, vimState(mode))).toEqual({
      consumed: false,
      range: undefined,
      copied: undefined,
    })
  })

  /** Presses keys in order, keeping the caret, the mode and the command between them. */
  function type(
    keys: string,
    from: readonly [number, number],
    options: {
      mode?: 'normal' | 'visual'
      text?: string
      pending?: VimPendingCommand
      visualLine?: RowTextKeyContext['visualLine']
    } = {},
  ) {
    const { mode = 'normal', text = 'a-b-c-d', pending, visualLine } = options
    const vim = vimState(mode)
    vim.setMode = (next) => {
      vim.mode = next
    }
    vim.commandState.pending = pending
    let caret = { key: 'row', anchor: from[0], focus: from[1] }
    const setCaret = vi.fn((next: typeof caret) => {
      caret = next
    })
    const copy = vi.fn()
    const consumed = [...keys].map((key) =>
      handleRowTextKey({
        event: { key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false },
        vim,
        text,
        caret,
        setCaret,
        copy,
        visualLine,
      }),
    )
    return {
      consumed: consumed.every(Boolean),
      at: [caret.anchor, caret.focus, vim.mode],
      pending: vim.commandState.pending,
      setCaret,
      copy,
    }
  }

  it.each<[string, readonly [number, number], Parameters<typeof type>[2], readonly [number, number, string]]>([
    ['f-', [0, 0], {}, [1, 1, 'normal']],
    ['f-;', [0, 0], {}, [3, 3, 'normal']],
    ['f-;,', [0, 0], {}, [1, 1, 'normal']],
    [';', [2, 2], { pending: { count: '3', motionCount: '' } }, [2, 2, 'normal']],
    ['f-', [0, 0], { mode: 'visual' }, [0, 1, 'visual']],
    ['l', [0, 0], { pending: { count: '3', motionCount: '' } }, [3, 3, 'normal']],
    ['e', [4, 4], { text: 'one two', pending: { count: '', motionCount: '', prefix: 'g' } }, [2, 2, 'normal']],
    ['v', [2, 2], { pending: { count: '3', motionCount: '' } }, [2, 2, 'visual']],
    ['v', [1, 4], { mode: 'visual', pending: { count: '3', motionCount: '' } }, [4, 4, 'normal']],
    ['o', [1, 4], { mode: 'visual', pending: { count: '3', motionCount: '' } }, [4, 1, 'visual']],
    ['y', [1, 4], { mode: 'visual', pending: { count: '3', motionCount: '' } }, [1, 1, 'normal']],
  ])('handles %s from %j and finishes the command', (keys, from, options, expected) => {
    const result = type(keys, from, options)

    expect(result.at).toEqual(expected)
    expect(result.consumed).toBe(true)
    expect(result.pending).toBeUndefined()
  })

  it.each<[string, VimPendingCommand]>([
    ['u', { count: '', motionCount: '', prefix: 'g' }],
    ['l', { count: '', motionCount: '', prefix: 'z' }],
    ['l', { count: '', motionCount: '', operator: 'd' }],
  ])('leaves %s to the owner of the unfinished command %j', (key, pending) => {
    const result = type(key, [2, 2], { pending })

    expect(result.consumed).toBe(false)
    expect(result.pending).toEqual(pending)
    expect(result.setCaret).not.toHaveBeenCalled()
  })

  it.each([
    ['j', 'down', 2],
    ['k', 'up', 2],
    ['J', 'down', 20],
    ['K', 'up', 20],
  ])('extends the selection by display lines with 2%s', (key, direction, steps) => {
    const visualLine = vi.fn(() => 5)

    const result = type(key, [1, 4], { mode: 'visual', pending: { count: '2', motionCount: '' }, visualLine })

    expect(visualLine).toHaveBeenCalledExactlyOnceWith(4, direction, steps)
    expect(result.setCaret).toHaveBeenCalledExactlyOnceWith({ key: 'row', anchor: 1, focus: 5 }, true)
    expect(result.pending).toBeUndefined()
    expect(result.consumed).toBe(true)
    expect(type(key, [4, 4], { visualLine }).consumed).toBe(false)
  })

  it('copies nothing from an empty selection', () => {
    const result = type('y', [0, 0], { mode: 'visual', text: '' })

    expect(result.copy).not.toHaveBeenCalled()
    expect(result.at).toEqual([0, 0, 'normal'])
  })

  it('yanks without a register and returns to the start of the selection', () => {
    const vim = vimState('visual')

    expect(press('one two', [4, 1], 'y', {}, vim)).toEqual({ consumed: true, range: [1, 1], copied: 'ne t' })
    expect(vim.setMode).toHaveBeenCalledExactlyOnceWith('normal')
  })
})
