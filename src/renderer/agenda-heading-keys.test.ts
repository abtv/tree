// @vitest-environment jsdom

import type { KeyboardEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type AgendaHeadingKeys, handleAgendaHeadingKey } from './agenda-heading-keys'
import { APPLE_SHORTCUTS, OTHER_SHORTCUTS } from './shortcut-profile'
import { createVimCommandState } from './vim-command-state'
import type { VimMode } from './vim-editing'
import type { VimRegister } from './vim-keyboard-types'
import type { VimTextCommandState } from './vim-session-finish'

// Synthetic date text: `Tue`, `8`, `Dec` and `2026` start at 0, 4, 6 and 10.
const DATE = 'Tue 8 Dec 2026'
const DAY = 20_430

interface Modifiers {
  shiftKey?: boolean
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
}

function setup(
  options: {
    editing?: 'vim' | 'standard'
    mode?: VimMode
    selected?: boolean
    caret?: number
    endVimEditing?: () => void
  } = {},
) {
  const label = document.createElement('div')
  const input = document.createElement('input')
  input.type = 'text'
  input.readOnly = true
  input.value = DATE
  label.append(input)
  document.body.append(label)
  const caret = options.caret ?? 0
  input.setSelectionRange(caret, caret)
  const register: { current: VimRegister } = { current: { kind: 'empty' } }
  const vim: VimTextCommandState | undefined =
    options.editing === 'standard'
      ? undefined
      : {
          mode: options.mode ?? 'normal',
          commandState: createVimCommandState(),
          register,
          setMode: vi.fn((mode: VimMode) => {
            vim!.mode = mode
          }),
        }
  const store = {
    copyVimContent: vi.fn(async () => true),
    reportError: vi.fn(),
    selectNotebookDay: vi.fn(),
    leave: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    createNotebookChild: vi.fn(() => true),
    moveSelection: vi.fn(),
  }
  const keys: AgendaHeadingKeys = {
    store: store as unknown as AgendaHeadingKeys['store'],
    shortcuts: APPLE_SHORTCUTS,
    vim,
    normal: vim?.mode === 'normal',
    day: DAY,
    parentId: 'agenda-day-parent',
    selected: options.selected ?? true,
    dateVisual: { current: undefined },
    dateArrivalColumn: { current: undefined },
    toggleDay: vi.fn(),
    startVimInsert: vi.fn(),
    // The view passes this only outside Vim Normal mode (App.tsx), where Escape returns to Normal.
    endVimEditing: options.endVimEditing,
    navigateHeading: vi.fn(),
    restoreVisual: vi.fn(),
    openFind: vi.fn(),
    navigateFind: vi.fn(),
  }
  // The view passes the mode of its latest render; a command that changes the mode renders again.
  const press = (key: string, modifiers: Modifiers = {}, isComposing = false): boolean => {
    keys.normal = vim?.mode === 'normal'
    const event = {
      key,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      ...modifiers,
      currentTarget: input,
      nativeEvent: { isComposing },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }
    handleAgendaHeadingKey(event as unknown as KeyboardEvent<HTMLInputElement>, keys)
    const prevented = event.preventDefault.mock.calls.length > 0
    expect(event.stopPropagation.mock.calls.length > 0).toBe(prevented)
    return prevented
  }
  const typeKeys = (sequence: string): void => {
    for (const key of sequence) press(key)
  }
  const selection = (): [number | null, number | null] => [input.selectionStart, input.selectionEnd]
  return { input, label, vim, store, keys, register, press, typeKeys, selection }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('Agenda date-heading keys', () => {
  describe('counts', () => {
    it.each([
      ['3l', 3],
      ['2w', 6],
      ['3w', 10],
      ['12l', 12],
      ['20l', 13],
      ['$', 13],
    ])('moves the Normal caret by %s to %i', (sequence, caret) => {
      const { typeKeys, selection } = setup()

      typeKeys(sequence)

      expect(selection()).toEqual([caret, caret])
    })

    it.each([
      ['2j', 'down', 2],
      ['3k', 'up', 3],
      ['J', 'down', 10],
      ['2K', 'up', 20],
      ['2gj', 'down', 2],
      ['gk', 'up', 1],
    ] as const)('hands %s to the heading navigation as %s %i', (sequence, direction, count) => {
      const { typeKeys, keys, input } = setup()

      typeKeys(sequence)

      expect(keys.navigateHeading).toHaveBeenCalledExactlyOnceWith(input, direction, count)
    })

    it.each([
      ['j', true],
      ['2', true],
      ['g', true],
      ['l', false],
      ['w', false],
    ])('keeps the arrival column and the shared Agenda vertical goal through %s: %s', (key, kept) => {
      const { press, keys, vim } = setup({ caret: 2 })
      const goal = {
        nodeId: 'agenda-day-parent',
        agendaKey: 'heading',
        cursor: 9,
        left: 90,
        viewportWidth: 800,
        focusToken: undefined,
        text: DATE,
      }
      keys.dateArrivalColumn.current = 9
      vim!.commandState.verticalGoal = goal

      press(key)

      expect(keys.dateArrivalColumn.current).toBe(kept ? 9 : undefined)
      expect(vim!.commandState.verticalGoal).toBe(kept ? goal : undefined)
    })

    it('selects an unselected day before navigating from it', () => {
      const { press, keys, store } = setup({ selected: false })

      press('j')

      expect(store.selectNotebookDay).toHaveBeenCalledExactlyOnceWith(DAY)
      expect(keys.navigateHeading).toHaveBeenCalledOnce()
    })

    it('keeps a count pending in the shared command state until a motion uses it', () => {
      const { press, vim } = setup()

      const handled = press('4')

      expect(handled).toBe(true)
      expect(vim!.commandState.pending).toMatchObject({ count: '4' })
    })

    it.each([
      ['2n', 1, 2],
      ['N', -1, 1],
    ] as const)('passes %s to Find navigation', (sequence, direction, count) => {
      const { typeKeys, keys } = setup()

      typeKeys(sequence)

      expect(keys.navigateFind).toHaveBeenCalledExactlyOnceWith(direction, count)
    })
  })

  describe('g and z prefixes', () => {
    it('restores the last Visual selection with gv', () => {
      const { typeKeys, keys } = setup()

      typeKeys('gv')

      expect(keys.restoreVisual).toHaveBeenCalledOnce()
    })

    it('shows the day with gd and ends the unfinished command', () => {
      const { typeKeys, store, vim } = setup()

      typeKeys('gd')

      expect(store.selectNotebookDay).toHaveBeenCalledExactlyOnceWith(DAY, 'day')
      expect(vim!.commandState.pending).toBeUndefined()
    })

    it('consumes a counted gd without acting', () => {
      const { typeKeys, press, store } = setup()
      typeKeys('2g')

      const handled = press('d')

      expect(handled).toBe(true)
      expect(store.selectNotebookDay).not.toHaveBeenCalled()
    })

    it('toggles the day with za but not with a count', () => {
      const counted = setup()
      const plain = setup()

      counted.typeKeys('2za')
      plain.typeKeys('za')

      expect(counted.keys.toggleDay).not.toHaveBeenCalled()
      expect(plain.keys.toggleDay).toHaveBeenCalledOnce()
    })

    it('drops a prefix that the next key does not complete and leaves that key alone', () => {
      const { press, vim } = setup()
      press('z')

      const handled = press('x')

      expect(handled).toBe(false)
      expect(vim!.commandState.pending).toBeUndefined()
    })
  })

  describe('pending operators', () => {
    it.each(['d', 'c'])('consumes %sw without moving the caret or copying', (operator) => {
      const { press, typeKeys, selection, store } = setup({ caret: 4 })
      press(operator)

      typeKeys('w')

      expect(selection()).toEqual([4, 4])
      expect(store.copyVimContent).not.toHaveBeenCalled()
    })

    it('copies the whole date with yy into the clipboard and the register', () => {
      const { typeKeys, store, register } = setup({ caret: 6 })

      typeKeys('yy')

      expect(store.copyVimContent).toHaveBeenCalledExactlyOnceWith({ kind: 'text', text: DATE })
      expect(register.current).toEqual({ kind: 'text', value: DATE })
    })

    it('treats yw and a counted y as operators that cannot act on the date', () => {
      const bare = setup()
      const counted = setup()

      bare.typeKeys('yw')
      counted.typeKeys('2yy')

      expect(bare.store.copyVimContent).not.toHaveBeenCalled()
      expect(counted.store.copyVimContent).not.toHaveBeenCalled()
    })

    it('takes the character of a find after an operator without moving the caret', () => {
      const { typeKeys, press, selection, vim } = setup()
      typeKeys('df')

      const handled = press('D')

      expect(handled).toBe(true)
      expect(selection()).toEqual([0, 0])
      expect(vim!.commandState.pending).toBeUndefined()
    })
  })

  describe('character finds', () => {
    it('moves to the found character and repeats the find with ; and ,', () => {
      const { typeKeys, press, selection } = setup()

      typeKeys('f2')
      const found = selection()
      press(';')
      const repeated = selection()
      press(',')

      expect(found).toEqual([10, 10])
      expect(repeated).toEqual([12, 12])
      expect(selection()).toEqual([10, 10])
    })
  })

  describe('character Visual mode', () => {
    it('selects from the caret, extends with a motion and copies the selection with y', () => {
      const { press, selection, vim, store, register, keys } = setup({ caret: 4 })

      press('v')
      const started = selection()
      press('l')
      press('l')
      const extended = selection()
      press('y')

      expect(started).toEqual([4, 5])
      expect(extended).toEqual([4, 7])
      expect(store.copyVimContent).toHaveBeenCalledExactlyOnceWith({ kind: 'text', text: '8 D' })
      expect(register.current).toEqual({ kind: 'text', value: '8 D' })
      expect(vim!.mode).toBe('normal')
      expect(keys.dateVisual.current).toBeUndefined()
      expect(selection()).toEqual([4, 4])
    })

    it('leaves Visual mode with Escape at the active end', () => {
      const { press, selection, vim } = setup({ caret: 2 })
      press('v')
      press('w')

      press('Escape')

      expect(vim!.mode).toBe('normal')
      expect(selection()).toEqual([4, 4])
    })

    it('selects the whole date with the primary A shortcut inside Visual mode', () => {
      const { press, selection } = setup({ caret: 6 })
      press('v')

      press('a', { metaKey: true })

      expect(selection()).toEqual([0, DATE.length])
    })

    it('ends Visual mode before Undo', () => {
      const { press, vim, store } = setup()
      press('v')

      press('z', { metaKey: true })

      expect(vim!.mode).toBe('normal')
      expect(store.undo).toHaveBeenCalledOnce()
    })
  })

  describe('application commands', () => {
    it.each([
      ['u', {}, 'undo'],
      ['r', { ctrlKey: true }, 'redo'],
      ['z', { metaKey: true }, 'undo'],
      ['z', { metaKey: true, shiftKey: true }, 'redo'],
      [',', { metaKey: true }, 'leave'],
      ['o', { ctrlKey: true }, 'leave'],
    ] as const)('maps %s %o to %s', (key, modifiers, method) => {
      const { press, store } = setup()

      const handled = press(key, modifiers)

      expect(handled).toBe(true)
      expect(store[method]).toHaveBeenCalledOnce()
    })

    it('consumes a counted u and Ctrl+R without acting', () => {
      const { typeKeys, press, store } = setup()
      typeKeys('2')
      press('u')
      typeKeys('2')

      press('r', { ctrlKey: true })

      expect(store.undo).not.toHaveBeenCalled()
      expect(store.redo).not.toHaveBeenCalled()
    })

    it('shows the day with the primary period shortcut', () => {
      const { press, store } = setup()

      press('.', { metaKey: true })

      expect(store.selectNotebookDay).toHaveBeenCalledExactlyOnceWith(DAY, 'day')
    })

    it.each([
      ['e', { metaKey: true }],
      ['a', {}],
    ] as const)('toggles the day with %s', (key, modifiers) => {
      const { press, keys } = setup()
      if (key === 'a') press('z')

      press(key, modifiers)

      expect(keys.toggleDay).toHaveBeenCalledOnce()
    })

    it('opens Find with /', () => {
      const { press, keys } = setup()

      press('/')

      expect(keys.openFind).toHaveBeenCalledOnce()
    })

    it.each(['Enter', 'o', 'O'])('creates a note under an unselected day with %s and starts Insert', (key) => {
      const { press, store, keys } = setup({ selected: false })

      press(key)

      expect(store.selectNotebookDay).toHaveBeenCalledExactlyOnceWith(DAY)
      expect(store.createNotebookChild).toHaveBeenCalledOnce()
      expect(keys.startVimInsert).toHaveBeenCalledExactlyOnceWith('agenda-day-parent')
    })

    it('returns to Normal mode with Escape outside it and leaves Escape in Normal mode to the platform', () => {
      const endVimEditing = vi.fn()
      const inserting = setup({ mode: 'insert', endVimEditing })
      const normal = setup()

      const results = [inserting.press('Escape'), normal.press('Escape')]

      expect(results).toEqual([true, false])
      expect(endVimEditing).toHaveBeenCalledOnce()
    })

    it('leaves an unknown key, a neutral key and a composing key to the platform', () => {
      const { press } = setup()

      const results = [press('x'), press('Shift'), press('j', {}, true)]

      expect(results).toEqual([false, false, false])
    })
  })

  describe('Standard editing', () => {
    it.each([
      ['ArrowRight', {}, 4, [5, 5]],
      ['ArrowRight', { shiftKey: true }, 4, [4, 5]],
      ['ArrowLeft', {}, 4, [3, 3]],
      ['ArrowRight', { metaKey: true }, 4, [DATE.length, DATE.length]],
      ['End', {}, 4, [DATE.length, DATE.length]],
      ['Home', {}, 4, [0, 0]],
    ] as const)('moves the caret with %s %o', (key, modifiers, caret, expected) => {
      const { press, selection } = setup({ editing: 'standard', caret })

      press(key, modifiers)

      expect(selection()).toEqual(expected)
    })

    it('moves the selection with the column that the heading was reached with', () => {
      const { press, store, keys } = setup({ editing: 'standard', caret: 2 })
      keys.dateArrivalColumn.current = 9

      press('ArrowDown')

      expect(store.moveSelection).toHaveBeenCalledExactlyOnceWith('down', 9)
    })

    it('forgets that column after a horizontal move and then uses the caret', () => {
      const { press, store, keys } = setup({ editing: 'standard', caret: 2, selected: false })
      keys.dateArrivalColumn.current = 9

      press('ArrowRight')
      press('ArrowUp')

      expect(keys.dateArrivalColumn.current).toBeUndefined()
      expect(store.selectNotebookDay).toHaveBeenCalledExactlyOnceWith(DAY)
      expect(store.moveSelection).toHaveBeenCalledExactlyOnceWith('up', 3)
    })

    it('copies the selected date text with the primary C shortcut', () => {
      const { press, input, store } = setup({ editing: 'standard' })
      input.setSelectionRange(4, 9)

      press('c', { metaKey: true })

      expect(store.copyVimContent).toHaveBeenCalledExactlyOnceWith({ kind: 'text', text: '8 Dec' })
    })

    it('moves one character with Ctrl+ArrowRight on other platforms', () => {
      const { press, selection, keys } = setup({ editing: 'standard', caret: 4 })
      keys.shortcuts = OTHER_SHORTCUTS

      press('ArrowRight', { ctrlKey: true })

      expect(selection()).toEqual([5, 5])
    })

    it('creates a note with Enter without starting Vim Insert', () => {
      const { press, store, keys } = setup({ editing: 'standard' })

      press('Enter')

      expect(store.createNotebookChild).toHaveBeenCalledOnce()
      expect(keys.startVimInsert).not.toHaveBeenCalled()
    })
  })

  it('projects the caret onto the date label', () => {
    const { press, label } = setup()

    press('3')
    press('l')

    expect(label.dataset.caret).toBe('collapsed')
    expect(label.dataset.caretCharacter).toBe(' ')
    expect(label.style.getPropertyValue('--date-caret-column')).toBe('3')
  })
})
