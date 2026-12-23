import { describe, expect, it } from 'vitest'
import { HeldPressOwner, type HeldPressFacts, type PressEvent, type TextPress } from './held-press'
import type { VimMode } from './vim-editing'

type Editor = 'a' | 'b'

interface Page {
  mode: VimMode
  focused: Editor | undefined
  multi: boolean
  within: boolean
  text: string
  image: boolean
  /** The pressed editor is registered and the document is ready. */
  registered: boolean
  selection: { anchor: number; focus: number }
  reads: string[]
}

function page(overrides: Partial<Page> = {}): Page & { facts: HeldPressFacts<Editor> } {
  const state: Page = {
    mode: 'normal',
    focused: 'a',
    multi: false,
    within: true,
    text: 'abcdef',
    image: false,
    registered: true,
    selection: { anchor: 1, focus: 1 },
    reads: [],
    ...overrides,
  }
  const read = <T>(name: string, value: T): T => {
    state.reads.push(name)
    return value
  }
  const facts: HeldPressFacts<Editor> = {
    mode: () => read('mode', state.mode),
    editorContaining: (target) => read('hit', target === 'a' || target === 'b' ? target : undefined),
    hasFocus: (editor) => read('focus', state.focused === editor),
    focusedEditor: () => read('focused', state.focused),
    textAreaOffsetAt: () => read('offset', 4),
    cellAt: (_editor, point) => read('cell', Math.floor(point.x)),
    hasMultiCharacterSelection: () => read('multi', state.multi),
    isSelectionWithin: () => read('within', state.within),
    selectionEndpoints: () => read('endpoints', { ...state.selection }),
    text: () => read('text', state.text),
    node: (editor) =>
      read('node', state.registered ? { id: `node-${editor}`, text: state.text, image: state.image } : undefined),
    // The fake's drag has no direction of its own: the selection is the one the press made.
    pointerEndpoints: () => read('pointer-endpoints', { ...state.selection }),
    nativeAnchor: (_editor, pressOffset) => read('native-anchor', pressOffset ?? state.selection.anchor),
    dragExtended: () => read('extended', state.selection.anchor !== state.selection.focus),
  }
  return Object.assign(state, { facts })
}

/** The node the fake page shows in editor `a`. */
const NODE = { id: 'node-a', text: 'abcdef', image: false }

const mouse = (overrides: Partial<PressEvent> = {}): PressEvent => ({
  button: 0,
  pointer: { id: 1, type: 'mouse' },
  isPrimary: true,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  point: { x: 2.5, y: 0 },
  target: 'a',
  ...overrides,
})

function textOf(owner: HeldPressOwner<Editor>): TextPress<Editor> {
  const state = owner.state
  if (state.kind !== 'held' || state.text === undefined) throw new Error('no text press is held')
  return state.text
}

/** A held drag that followed its selection into character Visual mode. */
function followedDrag(p: ReturnType<typeof page>): HeldPressOwner<Editor> {
  const owner = new HeldPressOwner<Editor>()
  owner.press(mouse(), p.facts)
  owner.move(1, { x: 4.5, y: 0 }, p.facts)
  p.mode = 'visual'
  p.reads.length = 0
  return owner
}

/** A press that a key gave up, with the selection the keyboard left kept by a move. */
function keyedWithKept(p: ReturnType<typeof page>): HeldPressOwner<Editor> {
  const owner = new HeldPressOwner<Editor>()
  owner.press(mouse(), p.facts)
  owner.keyDown('y', p.facts)
  owner.move(1, { x: 4, y: 0 }, p.facts)
  p.selection = { anchor: 1, focus: 5 }
  return owner
}

describe('HeldPressOwner press', () => {
  it('records an ordinary cell press on a focused editor and collapses its selection', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()

    const effects = owner.press(mouse(), p.facts)

    expect(effects).toEqual([{ kind: 'collapse', input: 'a' }])
    expect(owner.state).toEqual({
      kind: 'held',
      pointer: { id: 1, type: 'mouse' },
      text: {
        input: 'a',
        ordinary: true,
        extending: false,
        pressOffset: 4,
        pressCell: 2,
        anchorBoundary: undefined,
        point: { x: 2.5, y: 0 },
        followedMode: undefined,
      },
    })
    expect(owner.ownsSelection('a')).toBe(true)
    expect(owner.ownsSelection('b')).toBe(false)
    expect(owner.isHeld).toBe(true)
  })

  it.each([
    ['a Shift press', { shiftKey: true }, 'normal'],
    ['a Command press', { metaKey: true }, 'normal'],
    ['a touch press', { pointer: { id: 1, type: 'touch' } }, 'normal'],
    ['an Insert-mode press', {}, 'insert'],
  ] as const)('measures no cell for %s', (_case, overrides, mode) => {
    const p = page({ mode })
    const owner = new HeldPressOwner<Editor>()

    owner.press(mouse(overrides), p.facts)

    expect(textOf(owner).pressCell).toBeUndefined()
    expect(p.reads).not.toContain('cell')
  })

  it('measures the cell of a press in whole-node Visual mode', () => {
    const p = page({ mode: 'visual-node' })
    const owner = new HeldPressOwner<Editor>()

    expect(owner.press(mouse(), p.facts)).toEqual([])
    expect(textOf(owner).pressCell).toBe(2)
  })

  it('reads only the mode and the hit test for a press outside every editor', () => {
    const p = page({ mode: 'visual' })
    const owner = new HeldPressOwner<Editor>()

    const effects = owner.press(mouse({ target: 'outside' }), p.facts)

    expect(effects).toEqual([])
    expect(owner.state).toEqual({ kind: 'held', pointer: { id: 1, type: 'mouse' }, text: undefined })
    expect(p.reads).toEqual(['mode', 'hit'])
  })

  it('leaves character Visual mode at a cell press and starts a new selection', () => {
    const p = page({ mode: 'visual', multi: true })
    const owner = new HeldPressOwner<Editor>()

    expect(owner.press(mouse(), p.facts)).toEqual([{ kind: 'leave-visual' }, { kind: 'collapse', input: 'a' }])
  })

  it.each([
    ['a Visual range', { mode: 'visual', multi: false }],
    ['a multi-character selection', { mode: 'normal', multi: true }],
  ] as const)('keeps %s for a modified press', (_case, overrides) => {
    const p = page(overrides)
    const owner = new HeldPressOwner<Editor>()

    expect(owner.press(mouse({ metaKey: true }), p.facts)).toEqual([])
  })

  it.each([
    ['a secondary button', { button: 2 }],
    ['a press on an editor without focus', { target: 'b' }],
    ['a Shift press', { shiftKey: true }],
  ] as const)('does not collapse the selection for %s', (_case, overrides) => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()

    expect(owner.press(mouse(overrides), p.facts)).toEqual([])
  })

  it('ignores a secondary button entirely', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()

    owner.press(mouse({ button: 2 }), p.facts)

    expect(owner.state).toEqual({ kind: 'idle' })
  })

  it.each([
    ['another touch', { id: 7, type: 'touch' }, false, false],
    ['a primary pen', { id: 11, type: 'pen' }, true, false],
    ['a primary touch', { id: 10, type: 'touch' }, true, true],
    ['a mouse', { id: 1, type: 'mouse' }, false, true],
    ['the same touch again', { id: 9, type: 'touch' }, false, true],
  ] as const)('lets %s take over a held touch press: %s', (_case, pointer, isPrimary, takes) => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ pointer: { id: 9, type: 'touch' } }), p.facts)

    owner.press(mouse({ pointer, isPrimary, target: 'b' }), p.facts)

    expect(owner.state.kind === 'held' && owner.state.pointer).toEqual(takes ? pointer : { id: 9, type: 'touch' })
  })

  it('ends a Visual mode the press it takes over followed, and drops a kept selection', () => {
    const p = page()
    const followed = followedDrag(p)

    expect(followed.press(mouse(), p.facts)).toEqual([{ kind: 'leave-visual' }, { kind: 'collapse', input: 'a' }])

    const keyed = keyedWithKept(p)
    keyed.press(mouse({ shiftKey: true }), p.facts)

    expect(keyed.release({ type: 'pointerup', pointerId: 1, point: undefined }, p.facts)).toEqual([
      { kind: 'redraw-focused-block' },
    ])
  })
})

// @requirement PRODUCT.md §20.2.6
describe('HeldPressOwner Shift press on another editor', () => {
  const shiftOnB = (overrides: Partial<PressEvent> = {}) => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ shiftKey: true, target: 'b', ...overrides }), p.facts)
    // Chromium extended the selection of `a` and gave the focus back to it.
    p.selection = { anchor: 1, focus: 6 }
    return { p, owner }
  }
  const settled = [
    { kind: 'place-caret', node: NODE, cursor: 5, keepSelection: true },
    { kind: 'visual-range', node: NODE, anchor: 1, focus: 5 },
    { kind: 'change-mode', mode: 'visual' },
  ]

  it('follows the selection it extended in the focused editor and settles it there', () => {
    const { p, owner } = shiftOnB()
    expect(owner.ownsSelection('a')).toBe(true)
    expect(owner.ownsSelection('b')).toBe(true)

    expect(owner.selectionChange(p.facts)).toEqual(settled)
    expect(textOf(owner).input).toBe('a')

    expect(owner.release({ type: 'pointerup', pointerId: 1, point: { x: 9, y: 9 } }, p.facts)).toEqual([
      ...settled,
      { kind: 'redraw-focused-block' },
    ])
  })

  it('stays with the pressed editor when that one has the focus or none has', () => {
    for (const focused of ['b', undefined] as const) {
      const { p, owner } = shiftOnB()
      p.focused = focused

      owner.selectionChange(p.facts)

      expect(textOf(owner).input).toBe('b')
    }
  })

  it('stops following and settling the extended editor when the press becomes a node drag', () => {
    const { p, owner } = shiftOnB()
    owner.selectionChange(p.facts)
    p.mode = 'visual'

    expect(owner.dragBegan(p.facts)).toEqual([{ kind: 'leave-visual' }])
    p.mode = 'normal'

    // Chromium goes on extending the selection there, so the press keeps the one the drag left.
    expect(owner.ownsSelection('a')).toBe(false)
    expect(owner.selectionChange(p.facts)).toEqual([{ kind: 'redraw-authority-block' }])
    expect(owner.release({ type: 'pointerup', pointerId: 1, point: { x: 9, y: 9 } }, p.facts)).toEqual([
      { kind: 'redraw-authority-block' },
      { kind: 'redraw-focused-block' },
    ])
  })

  it('leaves the block on the character under the pointer when nothing was extended', () => {
    const { p, owner } = shiftOnB()
    p.focused = 'b'
    p.selection = { anchor: 0, focus: 0 }

    expect(owner.selectionChange(p.facts)).toEqual([])
    expect(owner.release({ type: 'pointerup', pointerId: 1, point: { x: 4, y: 9 } }, p.facts)).toEqual([
      { kind: 'place-caret', node: { ...NODE, id: 'node-b' }, cursor: 4, keepSelection: false },
      { kind: 'redraw-focused-block' },
    ])
  })

  it('leaves the other editor alone for a press with another modifier', () => {
    const { p, owner } = shiftOnB({ metaKey: true })

    expect(owner.ownsSelection('a')).toBe(false)
    expect(owner.selectionChange(p.facts)).toEqual([])
    expect(textOf(owner).input).toBe('b')
  })
})

describe('HeldPressOwner multi-click and move', () => {
  it('clears the cell for a double or triple click only', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)

    owner.multiClick(1)

    expect(textOf(owner).pressCell).toBe(2)

    owner.multiClick(2)

    expect(textOf(owner).pressCell).toBeUndefined()
  })

  it('updates the point and follows a cell press on the focused editor', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)

    const moved = owner.move(1, { x: 4, y: 1 }, p.facts)

    expect(textOf(owner).point).toEqual({ x: 4, y: 1 })
    expect(moved).toEqual([
      { kind: 'place-caret', node: NODE, cursor: 4, keepSelection: true },
      { kind: 'visual-range', node: NODE, anchor: 2, focus: 4 },
      { kind: 'change-mode', mode: 'visual' },
    ])
    // Before the native drag extends, nothing is written, and the press's own boundary stays.
    expect(textOf(owner)).toMatchObject({ followedMode: 'visual', anchorBoundary: 4 })
  })

  it('writes the anchor of a cell drag once the drag extends, only where the press chose another boundary', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)
    p.selection = { anchor: 4, focus: 5 }

    const first = owner.move(1, { x: 4.5, y: 0 }, p.facts)

    expect(first[0]).toEqual({ kind: 'select', input: 'a', anchor: 2, focus: 5 })
    expect(textOf(owner).anchorBoundary).toBe(2)

    p.reads.length = 0
    const second = owner.move(1, { x: 5.5, y: 0 }, p.facts)

    expect(second.map((effect) => effect.kind)).toEqual(['place-caret', 'visual-range', 'change-mode'])
    expect(p.reads).not.toContain('native-anchor')
  })

  it('writes no collapsed anchor for a cell press past the end of the text', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ point: { x: 6.5, y: 0 } }), p.facts)
    p.selection = { anchor: 4, focus: 5 }

    const moved = owner.move(1, { x: 6.25, y: 0 }, p.facts)

    expect(moved).toEqual([])
    expect(textOf(owner)).toMatchObject({ followedMode: 'normal', anchorBoundary: 4 })
  })

  it('follows a cell press back onto its character in Normal mode without writing its anchor again', () => {
    const p = page({ selection: { anchor: 4, focus: 2 } })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)
    owner.move(1, { x: 4.5, y: 0 }, p.facts)
    p.mode = 'visual'

    const moved = owner.move(1, { x: 2.25, y: 0 }, p.facts)

    expect(moved).toEqual([{ kind: 'change-mode', mode: 'normal' }])
    expect(textOf(owner)).toMatchObject({ followedMode: 'normal', anchorBoundary: 2 })
  })

  it('updates the point of a native press without following it', () => {
    const p = page({ selection: { anchor: 1, focus: 4 } })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ shiftKey: true }), p.facts)

    const moved = owner.move(1, { x: 4, y: 1 }, p.facts)

    expect(textOf(owner).point).toEqual({ x: 4, y: 1 })
    expect(moved).toEqual([])
  })

  it('ignores a move while idle, from another pointer or of a press without text', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()

    expect(owner.move(1, { x: 4, y: 0 }, p.facts)).toEqual([])
    expect(owner.state).toEqual({ kind: 'idle' })

    owner.press(mouse(), p.facts)
    const point = textOf(owner).point

    expect(owner.move(2, { x: 4, y: 0 }, p.facts)).toEqual([])
    expect(textOf(owner).point).toEqual(point)

    owner.press(mouse({ target: 'outside' }), p.facts)

    expect(owner.move(1, { x: 4, y: 0 }, p.facts)).toEqual([])
  })

  it('keeps the selection a key left once, from the first move after the key', () => {
    const p = page({ selection: { anchor: 1, focus: 2 } })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)
    owner.keyDown('y', p.facts)

    owner.move(1, { x: 4, y: 0 }, p.facts)
    p.selection = { anchor: 1, focus: 5 }
    owner.move(1, { x: 5, y: 0 }, p.facts)

    expect(owner.state).toEqual({
      kind: 'keyed',
      pointer: { id: 1, type: 'mouse' },
      kept: { input: 'a', text: 'abcdef', anchor: 1, focus: 2 },
    })
  })

  it.each([
    ['no editor has focus', { focused: undefined }],
    ['the selection has left the editor', { within: false }],
  ] as const)('keeps nothing when %s', (_case, overrides) => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)
    owner.keyDown('y', p.facts)
    Object.assign(p, overrides)

    owner.move(1, { x: 4, y: 0 }, p.facts)

    expect(owner.state.kind === 'keyed' && owner.state.kept).toBeUndefined()
  })
})

describe('HeldPressOwner selection change and key', () => {
  it('follows an ordinary press on the focused editor', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ shiftKey: true }), p.facts)
    p.selection = { anchor: 1, focus: 4 }

    expect(owner.selectionChange(p.facts)).toEqual([
      { kind: 'place-caret', node: NODE, cursor: 3, keepSelection: true },
      { kind: 'visual-range', node: NODE, anchor: 1, focus: 3 },
      { kind: 'change-mode', mode: 'visual' },
    ])
    expect(textOf(owner).followedMode).toBe('visual')

    p.focused = 'b'

    expect(owner.selectionChange(p.facts)).toEqual([])
  })

  it.each([
    ['Visual', 'visual', [{ kind: 'leave-visual' }]],
    ['Normal', 'normal', []],
  ] as const)('follows a collapsed native selection from %s mode into Normal mode', (_mode, mode, effects) => {
    const p = page({ mode })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ shiftKey: true }), p.facts)

    expect(owner.selectionChange(p.facts)).toEqual(effects)
    expect(textOf(owner).followedMode).toBe('normal')
  })

  it.each([
    ['in Insert mode', { mode: 'insert' }],
    ['for an editor without a ready node', { registered: false }],
  ] as const)('follows nothing %s', (_case, overrides) => {
    const p = page({ selection: { anchor: 1, focus: 4 } })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ shiftKey: true }), p.facts)
    Object.assign(p, overrides)

    expect(owner.selectionChange(p.facts)).toEqual([])
    expect(textOf(owner).followedMode).toBeUndefined()
  })

  it('follows neither a modified press nor anything while idle', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()

    expect(owner.selectionChange(p.facts)).toEqual([])

    owner.press(mouse({ altKey: true }), p.facts)

    expect(owner.selectionChange(p.facts)).toEqual([])
  })

  it('writes back the selection a key left at a selection change, once', () => {
    const p = page({ selection: { anchor: 1, focus: 2 } })
    const owner = keyedWithKept(p)

    expect(owner.selectionChange(p.facts)).toEqual([
      { kind: 'restore', input: 'a', anchor: 1, focus: 2 },
      { kind: 'redraw-authority-block' },
    ])
    expect(owner.selectionChange(p.facts)).toEqual([{ kind: 'redraw-authority-block' }])
  })

  it.each([
    ['the text changed', { text: 'abXYef' }],
    ['the editor lost focus', { focused: 'b' }],
    ['the selection is unchanged', { selection: { anchor: 1, focus: 1 } }],
  ] as const)('writes nothing back when %s', (_case, overrides) => {
    const p = page()
    const owner = keyedWithKept(p)
    Object.assign(p, overrides)

    expect(owner.selectionChange(p.facts)).toEqual([{ kind: 'redraw-authority-block' }])
  })

  it('writes back a selection whose anchor alone has moved', () => {
    const p = page({ selection: { anchor: 1, focus: 2 } })
    const owner = keyedWithKept(p)
    p.selection = { anchor: 0, focus: 2 }

    expect(owner.selectionChange(p.facts)).toEqual([
      { kind: 'restore', input: 'a', anchor: 1, focus: 2 },
      { kind: 'redraw-authority-block' },
    ])
  })

  it('writes back an unchanged selection that has left the editor', () => {
    const p = page()
    const owner = keyedWithKept(p)
    Object.assign(p, { selection: { anchor: 1, focus: 1 }, within: false })

    expect(owner.selectionChange(p.facts)).toEqual([
      { kind: 'restore', input: 'a', anchor: 1, focus: 1 },
      { kind: 'redraw-authority-block' },
    ])
  })

  it.each(['normal', 'visual'] as const)('gives up the press for a key in %s mode and settles it', (mode) => {
    const p = page({ mode })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ shiftKey: true }), p.facts)
    p.selection = { anchor: 1, focus: 4 }
    p.reads.length = 0

    expect(owner.keyDown('d', p.facts)).toEqual([
      { kind: 'place-caret', node: NODE, cursor: 3, keepSelection: true },
      { kind: 'visual-range', node: NODE, anchor: 1, focus: 3 },
      { kind: 'change-mode', mode: 'visual' },
    ])
    expect(p.reads.filter((read) => read === 'mode')).toHaveLength(1)
    expect(owner.state).toEqual({ kind: 'keyed', pointer: { id: 1, type: 'mouse' }, kept: undefined })
    expect(owner.ownsSelection('a')).toBe(false)
    expect(owner.isHeld).toBe(true)
  })

  it.each([
    ['Escape', false],
    ['2', true],
  ] as const)('leaves the click caret for %s in whole-node Visual mode', (key, collapse) => {
    const p = page({ mode: 'visual-node' })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)
    const text = textOf(owner)

    expect(owner.keyDown(key, p.facts)).toEqual([{ kind: 'click-caret', press: text, collapse }])
  })

  it.each([
    ['a modifier key', 'Shift', {}],
    ['a key in Insert mode', 'x', { mode: 'insert' }],
    ['a key while another editor has focus', 'x', { focused: 'b' }],
  ] as const)('keeps the press for %s', (_case, key, overrides) => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)
    Object.assign(p, overrides)

    expect(owner.keyDown(key, p.facts)).toEqual([])
    expect(owner.state.kind).toBe('held')
  })

  it.each(['Control', 'Alt', 'Meta'])('keeps the press for %s alone', (key) => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)

    expect(owner.keyDown(key, p.facts)).toEqual([])
  })

  it('writes back the selection a key left before the next key acts', () => {
    const p = page({ selection: { anchor: 1, focus: 2 } })
    const owner = keyedWithKept(p)

    expect(owner.keyDown('Shift', p.facts)).toEqual([{ kind: 'restore', input: 'a', anchor: 1, focus: 2 }])
  })
})

describe('HeldPressOwner ends', () => {
  it('settles a mouse release of an ordinary press at its point and redraws the block', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)
    const text = textOf(owner)

    const released = owner.release({ type: 'pointerup', pointerId: 1, point: { x: 5, y: 0 } }, p.facts)

    expect(released).toEqual([
      { kind: 'select', input: 'a', anchor: 2, focus: 6 },
      { kind: 'place-caret', node: NODE, cursor: 5, keepSelection: true },
      { kind: 'visual-range', node: NODE, anchor: 2, focus: 5 },
      { kind: 'change-mode', mode: 'visual' },
      { kind: 'redraw-focused-block' },
    ])
    expect(text.point).toEqual({ x: 5, y: 0 })
    expect(owner.state).toEqual({ kind: 'idle' })
  })

  it.each([
    ['a text node', false],
    ['an image node', true],
  ] as const)('draws the block where a click on %s settles, leaving a followed Visual mode', (_case, image) => {
    const p = page({ image })
    const owner = followedDrag(p)

    const released = owner.release({ type: 'pointerup', pointerId: 1, point: { x: 2.5, y: 0 } }, p.facts)

    expect(released).toEqual([
      { kind: 'change-mode', mode: 'normal' },
      { kind: 'place-caret', node: { ...NODE, image }, cursor: 2, keepSelection: false },
      { kind: 'redraw-focused-block' },
    ])
  })

  it('settles a click that ends whole-node Visual mode in Normal mode, without reading the mode again', () => {
    const p = page({ mode: 'visual-node' })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)
    p.reads.length = 0

    const released = owner.release({ type: 'pointerup', pointerId: 1, point: { x: 2.5, y: 0 } }, p.facts)

    expect(released).toEqual([
      { kind: 'end-node-visual' },
      { kind: 'place-caret', node: NODE, cursor: 2, keepSelection: false },
      { kind: 'redraw-focused-block' },
    ])
    expect(p.reads.filter((read) => read === 'mode')).toHaveLength(1)
  })

  it('keeps a released native selection within its editor before it settles', () => {
    const p = page({ selection: { anchor: 1, focus: 4 }, within: false })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ shiftKey: true }), p.facts)

    const released = owner.release({ type: 'pointerup', pointerId: 1, point: { x: 4, y: 0 } }, p.facts)

    expect(released.slice(0, 2)).toEqual([
      { kind: 'select', input: 'a', anchor: 1, focus: 4 },
      { kind: 'place-caret', node: NODE, cursor: 3, keepSelection: true },
    ])
  })

  it('ends whole-node Visual mode for a release on the focused pressed editor, of any press', () => {
    const p = page({ mode: 'visual-node' })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse({ metaKey: true }), p.facts)

    expect(owner.release({ type: 'pointerup', pointerId: 1, point: { x: 2, y: 0 } }, p.facts)).toEqual([
      { kind: 'end-node-visual' },
      { kind: 'redraw-focused-block' },
    ])
  })

  it.each(['pointercancel', 'blur'] as const)('keeps whole-node Visual mode for a %s', (type) => {
    const p = page({ mode: 'visual-node' })
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)

    expect(owner.release({ type, pointerId: 1, point: undefined }, p.facts)).toEqual([{ kind: 'redraw-focused-block' }])
  })

  it('ends a followed Visual mode for a release without a point', () => {
    const p = page()
    const owner = followedDrag(p)

    expect(owner.release({ type: 'pointerup', pointerId: 1, point: undefined }, p.facts)).toEqual([
      { kind: 'leave-visual' },
      { kind: 'redraw-focused-block' },
    ])
  })

  it('keeps the mode a command changed during the press', () => {
    const p = page()
    const owner = followedDrag(p)
    p.mode = 'insert'

    expect(owner.release({ type: 'pointercancel', pointerId: 1, point: undefined }, p.facts)).toEqual([
      { kind: 'redraw-focused-block' },
    ])
  })

  it('ignores the release of another pointer, but never a lost window', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)

    expect(owner.release({ type: 'pointerup', pointerId: 2, point: { x: 1, y: 0 } }, p.facts)).toEqual([])
    expect(owner.state.kind).toBe('held')

    owner.release({ type: 'blur', pointerId: undefined, point: undefined }, p.facts)

    expect(owner.state).toEqual({ kind: 'idle' })
  })

  it('does nothing for a release while idle', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()

    expect(owner.release({ type: 'pointerup', pointerId: 3, point: { x: 1, y: 0 } }, p.facts)).toEqual([])
  })

  it('writes back the kept selection and redraws both blocks at the release of a keyed press', () => {
    const p = page({ selection: { anchor: 1, focus: 2 } })
    const owner = keyedWithKept(p)

    expect(owner.release({ type: 'pointerup', pointerId: 1, point: { x: 5, y: 0 } }, p.facts)).toEqual([
      { kind: 'restore', input: 'a', anchor: 1, focus: 2 },
      { kind: 'redraw-authority-block' },
      { kind: 'redraw-focused-block' },
    ])
  })

  it('lets a context menu take the press, end its followed Visual mode and drop a kept selection', () => {
    const p = page()
    const followed = followedDrag(p)

    expect(followed.contextMenu(p.facts)).toEqual([{ kind: 'leave-visual' }])
    expect(followed.state).toEqual({ kind: 'held', pointer: { id: 1, type: 'mouse' }, text: undefined })

    const keyed = keyedWithKept(p)
    keyed.contextMenu(p.facts)

    expect(keyed.state).toEqual({ kind: 'held', pointer: { id: 1, type: 'mouse' }, text: undefined })
    expect(keyed.release({ type: 'pointerup', pointerId: 1, point: undefined }, p.facts)).toEqual([
      { kind: 'redraw-focused-block' },
    ])
    expect(new HeldPressOwner<Editor>().contextMenu(p.facts)).toEqual([])
  })

  it('ends the followed Visual mode once when the press becomes a node drag, and keeps the press', () => {
    const p = page()
    const owner = followedDrag(p)

    expect(owner.dragBegan(p.facts)).toEqual([{ kind: 'leave-visual' }])
    expect(owner.dragBegan(p.facts)).toEqual([])
    expect(owner.state.kind).toBe('held')
    expect(new HeldPressOwner<Editor>().dragBegan(p.facts)).toEqual([])
  })

  it('forgets the press at a reset', () => {
    const p = page()
    const owner = new HeldPressOwner<Editor>()
    owner.press(mouse(), p.facts)

    owner.reset()

    expect(owner.state).toEqual({ kind: 'idle' })
    expect(owner.isHeld).toBe(false)
  })
})
