import { describe, expect, it } from 'vitest'
import { MARKS_PANE_IDLE, marksPaneKey, type MarksPaneKeyEvent, type MarksPaneKeyState } from './marks-pane-keys'

const LENGTH = 10

function key(init: Partial<MarksPaneKeyEvent> & Pick<MarksPaneKeyEvent, 'key'>): MarksPaneKeyEvent {
  return { metaKey: false, ctrlKey: false, altKey: false, isComposing: false, ...init }
}

/** Types the keys from the cursor and returns the last action with the state after it. */
function type(keys: readonly string[], vim: boolean, cursor = 4) {
  let state: MarksPaneKeyState = MARKS_PANE_IDLE
  let result = marksPaneKey(key({ key: keys[0]! }), state, { vim, cursor, length: LENGTH })
  for (const next of keys.slice(1)) {
    state = result?.state ?? state
    result = marksPaneKey(key({ key: next }), state, { vim, cursor, length: LENGTH })
  }
  return result
}

// @requirement PRODUCT.md §27.4
describe('marks pane keys in both editing modes', () => {
  it.each([
    [['ArrowDown'], 5],
    [['ArrowUp'], 3],
    [['Home'], 0],
    [['End'], 9],
  ])('%j moves the cursor to item %i', (keys, index) => {
    for (const vim of [false, true]) expect(type(keys, vim)?.action).toEqual({ kind: 'move', index })
  })

  it.each([
    ['Enter', 'open'],
    ['/', 'search'],
    ['Escape', 'none'],
    ['Tab', 'none'],
  ] as const)('%s gives %s', (pressed, kind) => {
    for (const vim of [false, true]) expect(type([pressed], vim)?.action).toEqual({ kind })
  })

  it('stops at the ends of the list', () => {
    expect(type(['ArrowUp'], false, 0)?.action).toEqual({ kind: 'move', index: 0 })
    expect(type(['ArrowDown'], false, LENGTH - 1)?.action).toEqual({ kind: 'move', index: LENGTH - 1 })
  })

  it.each([
    ['Cmd+F', key({ key: 'f', metaKey: true })],
    ['Ctrl+Tab', key({ key: 'Tab', ctrlKey: true })],
    ['Option+ArrowDown', key({ key: 'ArrowDown', altKey: true })],
    ['a composing Enter', key({ key: 'Enter', isComposing: true })],
  ])('leaves %s to the application', (_, event) => {
    expect(marksPaneKey(event, MARKS_PANE_IDLE, { vim: true, cursor: 4, length: LENGTH })).toBeUndefined()
  })

  it('leaves letters to the application with Vim editing off', () => {
    expect(type(['j'], false)).toBeUndefined()
    expect(type([':'], false)).toBeUndefined()
  })

  it('claims nothing to move to in an empty list', () => {
    expect(marksPaneKey(key({ key: 'ArrowDown' }), MARKS_PANE_IDLE, { vim: false, cursor: 0, length: 0 })).toEqual({
      action: { kind: 'none' },
      state: MARKS_PANE_IDLE,
    })
  })
})

// @requirement PRODUCT.md §27.4
describe('marks pane keys with Vim editing', () => {
  it.each([
    [['j'], 5],
    [['k'], 3],
    [['3', 'j'], 7],
    [['3', 'k'], 1],
    [['2', 'ArrowDown'], 6],
    [['G'], 9],
    [['2', 'G'], 1],
    [['g', 'g'], 0],
    [['3', 'g', 'g'], 2],
    [['1', '0', 'G'], 9],
    [['9', '9', 'j'], 9],
    [['9', '9', 'k'], 0],
    [['5', '0', 'G'], 9],
  ])('%j moves the cursor to item %i', (keys, index) => {
    expect(type(keys, true)?.action).toEqual({ kind: 'move', index })
  })

  it('keeps a count and a g pending until the command completes', () => {
    expect(type(['1', '2'], true)).toEqual({ action: { kind: 'none' }, state: { count: 12, g: false } })
    expect(type(['3', 'g'], true)).toEqual({ action: { kind: 'none' }, state: { count: 3, g: true } })
    // A modifier on its own, as for Shift+G, is not a key of the command.
    expect(type(['3', 'Shift'], true)).toBeUndefined()
  })

  it.each([[['3', 'Escape']], [['g', 'Escape']], [['3', 'x']], [['g', 'j']], [['0']]])(
    '%j ends the command without moving',
    (keys) => {
      expect(type(keys, true)).toEqual({ action: { kind: 'none' }, state: MARKS_PANE_IDLE })
    },
  )

  it.each([[['g', 'PageDown']], [['3', 'ArrowLeft']]])(
    '%j leaves the named key to the browser and ends the command',
    (keys) => {
      expect(type(keys, true)).toEqual({ action: { kind: 'pass' }, state: MARKS_PANE_IDLE })
    },
  )

  it('opens the command panel with :', () => {
    expect(type([':'], true)?.action).toEqual({ kind: 'commands' })
  })
})
