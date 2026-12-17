// @vitest-environment jsdom
import {
  replaceClickMoved,
  continueReplaceClickAfterBlur,
  beginInsertSession,
  beginReplaceClick,
  beginReplaceSession,
  rememberReplaceWord,
  createVimEditSessionState,
} from './vim-edit-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { getCaret, getSelectionRange, setCaret, setSelectionRange } from './editor-dom'
import { createPointerHandlers } from './node-input-pointer-handlers'
import { createRealStoreHarness } from './test/real-store-harness'
import { createVimCommandState } from './vim-command-state'
import { pointerCaretTransition, type VimCaretState } from './vim-caret-transition'

import type { MouseEvent } from 'react'
import { OTHER_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'
import type { VimMode } from './vim-editing'
import type { VimTextCommandState } from './vim-session-finish'

afterEach(() => {
  document.body.replaceChildren()
  window.treeApi = undefined as never
  vi.restoreAllMocks()
})

it('ignores a stale input focus after its notes are no longer ready', async () => {
  const f = await fixture()
  const handlers = f.handlers()
  const input = richInput('hello')
  const selectNode = vi.spyOn(f.store, 'selectNode')
  vi.spyOn(f.store, 'getSnapshot').mockReturnValue({ status: 'loading' })

  handlers.onFocus({ currentTarget: input } as never)

  expect(selectNode).not.toHaveBeenCalled()
})

function textarea(text: string, cursor = text.length) {
  const input = document.createElement('textarea')
  input.value = text
  document.body.append(input)
  input.setSelectionRange(cursor, cursor)
  return input
}

function richInput(text: string, cursor = text.length, hasAttachment = false) {
  const row = document.createElement('div')
  row.className = 'node-row'
  if (hasAttachment) row.dataset.hasAttachment = 'true'
  const input = document.createElement('div')
  input.contentEditable = 'true'
  input.textContent = text
  row.append(input)
  document.body.append(row)
  setCaret(input, cursor)
  return input
}

async function fixture(options: { mode?: VimMode; node?: Partial<TreeNode> } = {}) {
  const other: TreeNode = { id: 'other', text: 'other', children: [] }
  const node: TreeNode = { id: 'node', text: 'hello', children: [], ...options.node }
  const harness = await createRealStoreHarness({
    document: { roots: [node, other] },
    location: { currentParentId: null, selectedNodeId: 'node' },
  })
  let mode: VimMode = options.mode ?? 'insert'
  let authority: { nodeId?: string; caret: VimCaretState } = { caret: { cursor: 0, imageActive: false } }
  const inputs = new Map<string, HTMLElement>()
  const commandState = createVimCommandState()
  const session = createVimEditSessionState()
  const vimTextCommandState: VimTextCommandState = {
    get mode() {
      return mode
    },
    commandState,
    finishReplace: vi.fn(() => true),
    setMode: vi.fn(),
  }
  const deps = {
    store: harness.store,
    persistenceLocked: false as boolean,
    commandState,
    session,
    vimTextCommandState,
    getMode: () => mode,
    getInput: (id: string) => inputs.get(id),
    readAuthority: () => authority,
    applyCaretState: vi.fn(),
    changeVimMode: vi.fn((next: VimMode) => {
      mode = next
    }),
    finishVimInsert: vi.fn(),
    finishVimReplace: vi.fn(() => true),
    setSelectAllNodeId: vi.fn(),
  } satisfies Parameters<typeof createPointerHandlers>[0]
  return {
    ...harness,
    deps,
    inputs,
    commandState,
    session,
    handlers: (shortcuts?: ShortcutProfile) =>
      createPointerHandlers(shortcuts === undefined ? deps : { ...deps, shortcuts }, harness.node()),
    setMode: (value: VimMode) => {
      mode = value
    },
    setAuthority: (value: { nodeId?: string; caret: VimCaretState }) => {
      authority = value
    },
  }
}

function mouse(currentTarget: HTMLElement, extra: Record<string, unknown> = {}) {
  return { currentTarget, button: 0, preventDefault: vi.fn(), ...extra } as unknown as MouseEvent<HTMLElement>
}

describe('blur', () => {
  // @requirement PRODUCT.md §20.2.20
  it.each([
    { focused: false, destination: false },
    { focused: true, destination: false },
    { focused: false, destination: true },
  ])('keeps the Visual range with its mode through a blur: %j', async ({ focused, destination }) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(focused)
    const f = await fixture({ mode: 'visual' })
    f.commandState.visualNodeId = 'node'
    f.commandState.visualAnchor = 3
    f.commandState.visualFocus = 1
    f.commandState.pending = { count: '2', motionCount: '' }

    f.handlers().onBlur({ relatedTarget: destination ? document.createElement('button') : null } as never)

    expect([f.commandState.visualAnchor, f.commandState.visualFocus]).toEqual([3, 1])
    expect(f.commandState.pending).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.20
  it.each([false, true])(
    'keeps character Visual mode and its range together when focus leaves the editor (returning: %s)',
    async (returns) => {
      const f = await fixture({ mode: 'visual' })
      const destination = document.createElement('button')
      const container = document.createElement('div')
      if (returns) container.setAttribute('data-editor-selection-return', '')
      container.append(destination)
      f.commandState.visualNodeId = 'node'
      f.commandState.visualAnchor = 3
      f.commandState.visualFocus = 1
      f.commandState.pending = { count: '2', motionCount: '' }

      f.handlers().onBlur({ relatedTarget: destination } as never)

      // A blur alone neither replaces the selection nor reaches another node; a command or a focus
      // on another node ends Visual mode through the mode writer.
      expect([f.commandState.visualAnchor, f.commandState.visualFocus]).toEqual([3, 1])
      expect(f.commandState.pending).toBeUndefined()
      expect(f.deps.changeVimMode).not.toHaveBeenCalled()
    },
  )

  it('finishes Replace normally when a returning modal takes focus', async () => {
    const f = await fixture({ mode: 'replace' })
    const input = textarea('hello')
    f.inputs.set('node', input)
    const destination = document.createElement('button')
    destination.setAttribute('data-editor-selection-return', '')

    f.handlers().onBlur({ relatedTarget: destination } as never)

    expect(f.deps.finishVimReplace).toHaveBeenCalledExactlyOnceWith()
    expect(f.deps.changeVimMode).toHaveBeenCalledExactlyOnceWith('normal')
  })

  it.each(['arrival', 'same-node', 'different-selection', 'stale-focus', 'no-goal', 'control', 'loading'] as const)(
    'retains the desired vertical column only for its verified destination: %s',
    async (context) => {
      const f = await fixture({ mode: 'normal' })
      const handlers = f.handlers()

      f.store.selectNode('other', 0)
      const goal = {
        nodeId: context === 'same-node' ? 'node' : context === 'different-selection' ? 'missing' : 'other',
        cursor: 0,
        left: 120,
        viewportWidth: 640,
        focusToken: f.snapshot().focus.token + (context === 'stale-focus' ? 1 : 0),
        text: 'other',
      }
      f.commandState.verticalGoal = context === 'no-goal' ? undefined : goal
      const destination = document.createElement(context === 'control' ? 'button' : 'textarea')
      if (context !== 'control') destination.className = 'node-input'
      if (context === 'loading') vi.spyOn(f.store, 'getSnapshot').mockReturnValue({ status: 'loading' })

      handlers.onBlur({ relatedTarget: destination } as never)

      expect(f.commandState.verticalGoal).toBe(context === 'arrival' ? goal : undefined)
    },
  )

  it.each(['command-input-line', 'menu-trigger', 'menu-item'])(
    'preserves editing sessions while %s borrows focus',
    async (surface) => {
      const f = await fixture({ mode: 'replace' })
      const panel = document.createElement('label')
      if (surface === 'command-input-line') panel.className = surface
      else panel.setAttribute('data-editor-focus-borrow', '')
      const input = document.createElement('input')

      panel.append(input)
      f.handlers().onBlur({ relatedTarget: surface === 'menu-trigger' ? panel : input } as never)

      expect(f.deps.finishVimInsert).not.toHaveBeenCalled()
      expect(f.deps.finishVimReplace).not.toHaveBeenCalled()
      expect(f.deps.changeVimMode).not.toHaveBeenCalled()
    },
  )
  it('clears command assembly, finishes the session, and ends the text session', async () => {
    const f = await fixture()
    const input = textarea('hello')

    f.inputs.set('node', input)
    f.commandState.pending = { count: '2', motionCount: '' }
    const endTextSession = vi.spyOn(f.store, 'endTextSession')

    f.handlers().onBlur()

    expect(f.deps.setSelectAllNodeId).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(f.commandState.pending).toBeUndefined()
    expect(f.deps.finishVimInsert).toHaveBeenCalledExactlyOnceWith(input)
    expect(f.deps.finishVimReplace).toHaveBeenCalledExactlyOnceWith()
    expect(f.deps.changeVimMode).not.toHaveBeenCalled()
    expect(endTextSession).toHaveBeenCalledOnce()
  })

  it('does not finish Insert without a registered input', async () => {
    const f = await fixture()

    f.handlers().onBlur()

    expect(f.deps.finishVimInsert).not.toHaveBeenCalled()
    expect(f.deps.finishVimReplace).toHaveBeenCalledOnce()
  })

  it.each(['node', 'other'])('ends structural Insert when the destination blurs (origin %s)', async (originNodeId) => {
    const f = await fixture()
    const input = textarea('created')
    f.inputs.set('node', input)
    beginInsertSession(f.session, { nodeId: 'node', structural: { kind: 'open', originNodeId, position: 'after' } })

    f.handlers().onBlur()

    expect(f.deps.finishVimInsert).toHaveBeenCalledExactlyOnceWith(input)
  })

  it('ignores the initial transfer from the origin to a different structural Insert target', async () => {
    const f = await fixture()

    f.inputs.set('node', textarea('hello'))
    beginInsertSession(f.session, {
      nodeId: 'other',
      structural: { kind: 'open', originNodeId: 'node', position: 'after' },
    })
    f.handlers().onBlur()

    expect(f.deps.finishVimInsert).not.toHaveBeenCalled()
  })

  it.each([
    ['replace', 'normal'],
    ['insert', undefined],
    ['normal', undefined],
  ] as const)('handles %s mode by switching to %s', async (mode, expected) => {
    const f = await fixture({ mode })

    f.handlers().onBlur()

    if (expected === undefined) expect(f.deps.changeVimMode).not.toHaveBeenCalled()
    else expect(f.deps.changeVimMode).toHaveBeenCalledExactlyOnceWith(expected)
  })

  it('keeps Replace mode while an ordinary text click is pending, but still commits the replacement', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const f = await fixture({ mode: 'replace' })

    beginReplaceClick(f.session)
    f.handlers().onBlur()

    expect(f.deps.finishVimReplace).toHaveBeenCalledOnce()
    expect(f.deps.changeVimMode).not.toHaveBeenCalled()
    expect(replaceClickMoved(f.session)).toBe(true)
  })

  it('ends Replace when the window lost focus during the press', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const f = await fixture({ mode: 'replace' })

    beginReplaceClick(f.session)
    f.handlers().onBlur()

    expect(f.deps.changeVimMode).toHaveBeenCalledExactlyOnceWith('normal')
  })
})

describe('mouse down', () => {
  it('publishes the pointer caret without rewriting the selection and resets pointer-bound state', async () => {
    const f = await fixture()
    const input = textarea('hello', 2)

    f.inputs.set('node', input)
    input.classList.add('select-all')
    f.commandState.pending = { count: '', motionCount: '' }
    const endTextSession = vi.spyOn(f.store, 'endTextSession')
    const event = mouse(input)

    f.handlers().onMouseDown(event)

    expect(f.deps.applyCaretState).toHaveBeenCalledExactlyOnceWith(
      'node',
      expect.objectContaining({ cursor: 2 }),
      false,
      'preserve-selection',
    )
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(f.deps.setSelectAllNodeId).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(input.classList.contains('select-all')).toBe(false)
    expect(endTextSession).toHaveBeenCalledOnce()
    expect(f.deps.finishVimInsert).toHaveBeenCalledExactlyOnceWith(input)
    expect(f.deps.finishVimReplace).toHaveBeenCalledExactlyOnceWith(input, 'interruption')
    expect(f.commandState.pending).toBeUndefined()
  })

  it('keeps the visible selection and DOM on a right click', async () => {
    const f = await fixture()
    const input = textarea('hello', 1)
    const event = mouse(input, { button: 2 })

    f.handlers().onMouseDown(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(f.deps.finishVimReplace).toHaveBeenCalledExactlyOnceWith(input, 'preserve-selection')
  })

  it('commits without rewriting a double-click selection', async () => {
    const f = await fixture({ mode: 'replace' })
    const input = textarea('hello word')
    input.setSelectionRange(6, 10)

    f.handlers().onMouseDown(mouse(input, { detail: 2 }))

    expect(f.deps.finishVimReplace).toHaveBeenCalledExactlyOnceWith(input, 'preserve-selection')
  })

  it('commits the original node without moving focus or writing into the pressed editor', async () => {
    const f = await fixture({ mode: 'replace' })

    beginReplaceSession(f.session, { nodeId: 'other', baseline: 'other', position: 0 })
    f.handlers().onMouseDown(mouse(textarea('hello')))

    expect(f.deps.finishVimReplace).toHaveBeenCalledExactlyOnceWith(undefined, 'preserve-selection')
    expect(f.session.replaceGesture.kind).toBe('pressed')
  })

  it.each([{ button: 2 }, { button: 0, ctrlKey: true }])(
    'keeps a different node’s Replace buffer on a context press %o',
    async (press) => {
      const f = await fixture({ mode: 'replace' })
      beginReplaceSession(f.session, { nodeId: 'other', baseline: 'other', position: 0 })

      f.handlers().onMouseDown(mouse(textarea('hello'), press))

      expect(f.deps.finishVimReplace).not.toHaveBeenCalled()
      expect(f.session.replaceGesture.kind).toBe('idle')
    },
  )

  it.each([
    ['a primary click in Replace', 'replace', { button: 0 }, true],
    ['a right click in Replace', 'replace', { button: 2 }, false],
    ['a Control-click in Replace', 'replace', { button: 0, ctrlKey: true }, false],
    ['a primary click in Insert', 'insert', { button: 0 }, false],
    ['a primary click in Normal', 'normal', { button: 0 }, false],
  ] as const)('marks the click intent for %s: %s', async (_name, mode, extra, marked) => {
    const f = await fixture({ mode })

    f.handlers().onMouseDown(mouse(textarea('hello'), extra))

    expect(f.session.replaceGesture.kind !== 'idle').toBe(marked)
  })

  // @requirement PRODUCT.md §1.5
  it.each([
    ['a Control-click in Replace', { button: 0, ctrlKey: true }, true],
    ['a primary click in Replace', { button: 0 }, true],
    ['a right click in Replace', { button: 2 }, false],
  ] as const)('marks the click intent on the other profile for %s: %s', async (_name, extra, marked) => {
    const f = await fixture({ mode: 'replace' })

    f.handlers(OTHER_SHORTCUTS).onMouseDown(mouse(textarea('hello'), extra))

    expect(f.session.replaceGesture.kind !== 'idle').toBe(marked)
  })

  it('interrupts a structural session even when there is no blur', async () => {
    const f = await fixture()

    beginInsertSession(f.session, {
      nodeId: 'node',
      structural: { kind: 'open', originNodeId: 'node', position: 'after' },
    })
    const input = textarea('hello')

    f.handlers().onMouseDown(mouse(input))

    expect(f.deps.finishVimInsert).toHaveBeenCalledExactlyOnceWith(input)
  })

  it('reads the caret authority at event time', async () => {
    const f = await fixture()
    const readAuthority = vi.spyOn(f.deps, 'readAuthority')
    const handlers = f.handlers()

    expect(readAuthority).not.toHaveBeenCalled()

    handlers.onMouseDown(mouse(textarea('hello', 1)))

    expect(readAuthority).toHaveBeenCalledOnce()

    const expected = pointerCaretTransition({ cursor: 0, imageActive: false }, 1, 5, false)

    expect(f.deps.applyCaretState).toHaveBeenCalledExactlyOnceWith('node', expected, false, 'preserve-selection')
  })
})

describe('mouse up', () => {
  it('keeps the original word when a small pointer movement leaves its selection intact', async () => {
    const f = await fixture({ mode: 'replace' })
    const input = textarea('hello word tail')
    input.focus()
    input.setSelectionRange(6, 10)
    beginReplaceClick(f.session, 2)
    rememberReplaceWord(f.session, { start: 6, end: 10 })

    f.handlers().onMouseUp(mouse(input, { detail: 2 }))

    expect(f.session.replace).toMatchObject({ position: 6, selectionEnd: 10 })
  })

  it.each([false, true])('keeps a double-clicked word as the new Replace range (cross-node: %s)', async (moved) => {
    const f = await fixture({ mode: 'replace' })

    beginReplaceClick(f.session, 2)
    if (moved) continueReplaceClickAfterBlur(f.session, true)
    const input = textarea('hello word tail')
    input.focus()
    input.setSelectionRange(6, 10)

    f.handlers().onMouseUp(mouse(input, { detail: 2 }))

    expect(f.session.replace).toEqual({
      nodeId: 'node',
      baseline: 'hello word tail',
      position: 6,
      selectionEnd: 10,
      typed: '',
    })
    expect([input.selectionStart, input.selectionEnd]).toEqual([6, 10])
    expect(f.deps.changeVimMode).not.toHaveBeenCalled()
  })

  it.each(['insert', 'replace', 'visual'] as const)(
    'does nothing outside Normal mode without a pending Replace click (%s)',
    async (mode) => {
      const f = await fixture({ mode })

      f.handlers().onMouseUp(mouse(textarea('hello')))

      expect(f.deps.applyCaretState).not.toHaveBeenCalled()
      expect(f.session.replace).toBeUndefined()
    },
  )

  it('continues Replace with a new session at the clicked caret and the current text', async () => {
    const f = await fixture({ mode: 'replace' })

    beginReplaceClick(f.session)
    const input = textarea('hello', 2)
    input.focus()

    f.handlers().onMouseUp(mouse(input))

    expect(f.session.replace).toEqual({ nodeId: 'node', baseline: 'hello', position: 2, typed: '' })
    expect(f.session.replaceGesture.kind).toBe('idle')
    expect(f.deps.applyCaretState).toHaveBeenCalledExactlyOnceWith(
      'node',
      expect.objectContaining({ cursor: 2 }),
      false,
      'preserve-selection',
    )
  })

  it('reads rich input text for the new session', async () => {
    const f = await fixture({ mode: 'replace' })

    beginReplaceClick(f.session)
    const input = richInput('hello', 4)
    input.tabIndex = 0
    input.focus()

    setCaret(input, 4)
    f.handlers().onMouseUp(mouse(input))

    expect(f.session.replace).toEqual({ nodeId: 'node', baseline: 'hello', position: 4, typed: '' })
  })

  it('starts no session for a same-node dragged selection and keeps the mode', async () => {
    const f = await fixture({ mode: 'replace' })

    beginReplaceClick(f.session)
    const input = textarea('hello')
    input.focus()
    input.setSelectionRange(1, 3)

    f.handlers().onMouseUp(mouse(input))

    expect(f.session.replace).toBeUndefined()
    expect(f.session.replaceGesture.kind).toBe('idle')
    expect(f.deps.changeVimMode).not.toHaveBeenCalled()
  })

  it('ends Replace for a selection dragged in a node the press moved to', async () => {
    const f = await fixture({ mode: 'replace' })

    beginReplaceClick(f.session)
    continueReplaceClickAfterBlur(f.session, true)
    const input = textarea('hello')
    input.focus()
    input.setSelectionRange(1, 3)

    f.handlers().onMouseUp(mouse(input))

    expect(f.session.replace).toBeUndefined()
    expect(f.deps.changeVimMode).toHaveBeenCalledExactlyOnceWith('normal')
  })

  it('starts no session when the release lands on an input that is not focused', async () => {
    const f = await fixture({ mode: 'replace' })

    beginReplaceClick(f.session)
    f.handlers().onMouseUp(mouse(textarea('hello', 2)))

    expect(f.session.replace).toBeUndefined()
    expect(f.session.replaceGesture.kind).toBe('idle')
  })

  it('publishes the pointer caret in Normal mode', async () => {
    const f = await fixture({ mode: 'normal' })

    f.handlers().onMouseUp(mouse(textarea('hello', 3)))

    expect(f.deps.applyCaretState).toHaveBeenCalledExactlyOnceWith(
      'node',
      expect.objectContaining({ cursor: 3 }),
      false,
      'preserve-selection',
    )
  })

  it('reads the mode at event time', async () => {
    const f = await fixture({ mode: 'insert' })
    const handlers = f.handlers()

    f.setMode('normal')
    handlers.onMouseUp(mouse(textarea('hello')))

    expect(f.deps.applyCaretState).toHaveBeenCalledOnce()
  })
})

describe('focus', () => {
  it('ignores focus from a mounted editor while the store is loading', async () => {
    const f = await fixture()
    const handlers = f.handlers()
    const selectNode = vi.spyOn(f.store, 'selectNode')
    vi.spyOn(f.store, 'getSnapshot').mockReturnValue({ status: 'loading' })

    handlers.onFocus({ currentTarget: textarea('hello') } as never)

    expect(selectNode).not.toHaveBeenCalled()
  })

  it('selects a node the store has not selected when the handler receives focus', async () => {
    const f = await fixture()
    const handlers = f.handlers()
    f.store.selectNode('other', 0)

    handlers.onFocus({ currentTarget: textarea('hello', 4) } as never)

    expect(f.snapshot().location.selectedNodeId).toBe('node')
    expect(f.snapshot().focus?.cursor).toBe(4)
  })

  // @requirement PRODUCT.md §20.2.9
  it('keeps the focus token when a caret placement focuses an editor the store already selected', async () => {
    const f = await fixture({
      mode: 'normal',
      node: { attachment: { id: 'image', mimeType: 'image/png' } },
    })
    const selectNode = vi.spyOn(f.store, 'selectNode')
    const focus = f.snapshot().focus

    f.handlers().onFocus({ currentTarget: richInput('hello', 5, true) } as never)

    expect(selectNode).not.toHaveBeenCalled()
    expect(f.snapshot().focus).toBe(focus)
  })

  it('does not select again when the node is already selected', async () => {
    const f = await fixture()
    const selectNode = vi.spyOn(f.store, 'selectNode')

    f.handlers().onFocus({ currentTarget: textarea('hello') } as never)

    expect(selectNode).not.toHaveBeenCalled()
  })

  it('redraws the Normal caret at the terminal position of an attached node', async () => {
    const f = await fixture({
      mode: 'normal',
      node: { attachment: { id: 'image', mimeType: 'image/png' } },
    })
    const input = richInput('hello', 5, true)
    input.focus()

    setCaret(input, 0)
    setCaret(input, 5)
    f.handlers().onFocus({ currentTarget: input } as never)

    expect(getCaret(input)).toBe(5)
    expect(getSelection()?.isCollapsed).toBe(true)
  })

  it.each([
    ['text without an attachment', 'normal', undefined, 5],
    ['a caret before the end', 'normal', { id: 'image', mimeType: 'image/png' as const }, 2],
    ['a non-Normal mode', 'insert', { id: 'image', mimeType: 'image/png' as const }, 5],
  ] as const)('leaves the caret alone for %s', async (_name, mode, attachment, cursor) => {
    const f = await fixture({ mode, node: attachment === undefined ? {} : { attachment } })
    const input = richInput('hello', cursor, attachment !== undefined)

    f.handlers().onFocus({ currentTarget: input } as never)

    expect(getCaret(input)).toBe(cursor)
  })
})

describe('select', () => {
  it('ignores selection changes in Normal mode', async () => {
    const f = await fixture({ mode: 'normal' })
    const endTextSession = vi.spyOn(f.store, 'endTextSession')
    const input = textarea('hello', 0)
    input.setSelectionRange(0, 3)

    f.handlers().onSelect({ currentTarget: input } as never)

    expect(endTextSession).not.toHaveBeenCalled()
  })

  it('ends the text session only for a non-collapsed textarea selection', async () => {
    const f = await fixture()
    const endTextSession = vi.spyOn(f.store, 'endTextSession')
    const input = textarea('hello', 2)

    f.handlers().onSelect({ currentTarget: input } as never)

    expect(endTextSession).not.toHaveBeenCalled()

    input.setSelectionRange(0, 3)

    f.handlers().onSelect({ currentTarget: input } as never)

    expect(endTextSession).toHaveBeenCalledOnce()
  })

  it('ends the text session only for a non-collapsed rich selection', async () => {
    const f = await fixture()
    const endTextSession = vi.spyOn(f.store, 'endTextSession')
    const input = richInput('hello', 2)

    f.handlers().onSelect({ currentTarget: input } as never)

    expect(endTextSession).not.toHaveBeenCalled()

    const range = document.createRange()

    range.setStart(input.firstChild!, 0)
    range.setEnd(input.firstChild!, 3)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
    f.handlers().onSelect({ currentTarget: input } as never)

    expect(endTextSession).toHaveBeenCalledOnce()
  })
})

describe('paste', () => {
  it.each([
    [1, 1, 'hXello'],
    [1, 4, 'hXo'],
  ] as const)('uses the standard text selection %i–%i for event paste', async (start, end, expected) => {
    const f = await fixture()
    const input = textarea('hello')
    input.setSelectionRange(start, end)
    f.clipboard.current = { kind: 'text', text: 'X' }

    createPointerHandlers({ ...f.deps, standardActions: true }, f.node()).onPaste({
      currentTarget: input,
      preventDefault: vi.fn(),
    } as never)

    await vi.waitFor(() => expect(f.node().text).toBe(expected))
  })

  it('captures event clipboard data and forwards its reader to the real store', async () => {
    const f = await fixture()
    const source = vi.fn(async () => ({ kind: 'text' as const, text: ' event' }))
    const transfer = {} as DataTransfer
    const capturePasteClipboard = vi.fn(() => source)
    const input = textarea('hello', 5)

    createPointerHandlers({ ...f.deps, capturePasteClipboard }, f.node()).onPaste({
      currentTarget: input,
      clipboardData: transfer,
      preventDefault: vi.fn(),
    } as never)

    expect(capturePasteClipboard).toHaveBeenCalledExactlyOnceWith(transfer)

    await vi.waitFor(() => expect(f.node().text).toBe('hello event'))

    expect(source).toHaveBeenCalledOnce()
  })

  it('finishes the Vim session, cancels the native paste, and pastes through the store', async () => {
    const f = await fixture({ mode: 'replace' })
    f.clipboard.current = { kind: 'text', text: ' world' }
    const input = textarea('hello', 5)
    const event = { currentTarget: input, preventDefault: vi.fn() } as never

    f.handlers().onPaste(event)

    expect(f.deps.setSelectAllNodeId).toHaveBeenCalledExactlyOnceWith(undefined)
    expect((event as { preventDefault: () => void }).preventDefault).toHaveBeenCalledOnce()
    expect(f.deps.vimTextCommandState.finishReplace).toHaveBeenCalledOnce()

    await vi.waitFor(() => expect(f.node().text).toBe('hello world'))
  })

  it('reports a failed paste through the store', async () => {
    const f = await fixture()
    const failure = new Error('paste failed')
    vi.spyOn(f.store, 'paste').mockRejectedValue(failure)
    const reportError = vi.spyOn(f.store, 'reportError')
    f.handlers().onPaste({ currentTarget: textarea('hello'), preventDefault: vi.fn() } as never)
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith(failure))
  })
})

describe('cut', () => {
  it('marks the next text edit standalone', async () => {
    const f = await fixture()
    const mark = vi.spyOn(f.store, 'markNextTextEditStandalone')
    const input = textarea('hello')
    input.setSelectionRange(1, 3)

    f.handlers().onCut({ currentTarget: input } as never)

    expect(mark).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §10
  it('marks nothing when the cut has nothing selected', async () => {
    const f = await fixture()
    const mark = vi.spyOn(f.store, 'markNextTextEditStandalone')

    f.handlers().onCut({ currentTarget: textarea('hello') } as never)

    expect(mark).not.toHaveBeenCalled()
  })
})

describe('link click', () => {
  function linkInput() {
    const input = document.createElement('div')
    input.innerHTML = 'see <a href="https://example.test">link</a>'
    document.body.append(input)
    return { input, link: input.querySelector('a')! }
  }

  it('prevents navigation when a link is clicked and does not open it without Cmd', async () => {
    const f = await fixture()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { input, link } = linkInput()
    const event = { target: link, currentTarget: input, metaKey: false, preventDefault: vi.fn() } as never

    f.handlers().onClick(event)

    expect((event as { preventDefault: () => void }).preventDefault).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
  })

  it('opens the link without an opener or referrer on Cmd+click', async () => {
    const f = await fixture()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { input, link } = linkInput()

    f.handlers().onClick({ target: link, currentTarget: input, metaKey: true, preventDefault: vi.fn() } as never)

    expect(open).toHaveBeenCalledExactlyOnceWith('https://example.test', '_blank', 'noopener,noreferrer')
  })

  // @requirement PRODUCT.md §1.5
  it.each([
    ['Ctrl', { ctrlKey: true }, 1],
    ['Cmd', { metaKey: true }, 0],
    ['Ctrl+Meta', { ctrlKey: true, metaKey: true }, 0],
    ['no modifier', {}, 0],
  ] as const)('opens the link on %s+click on the other profile: %s opens', async (_name, modifiers, opens) => {
    const f = await fixture()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { input, link } = linkInput()
    const event = { target: link, currentTarget: input, preventDefault: vi.fn(), ...modifiers } as never

    f.handlers(OTHER_SHORTCUTS).onClick(event)

    expect((event as { preventDefault: () => void }).preventDefault).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledTimes(opens)
    if (opens) expect(open).toHaveBeenCalledWith('https://example.test', '_blank', 'noopener,noreferrer')
  })

  it('does not open the link on Ctrl+click on the Apple profile', async () => {
    const f = await fixture()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { input, link } = linkInput()

    f.handlers().onClick({ target: link, currentTarget: input, ctrlKey: true, preventDefault: vi.fn() } as never)

    expect(open).not.toHaveBeenCalled()
  })

  it.each(['plain text', 'a link outside the input', 'a non-element target'] as const)(
    'ignores a click on %s',
    async (kind) => {
      const f = await fixture()
      const open = vi.spyOn(window, 'open').mockReturnValue(null)
      const { input } = linkInput()
      const outside = document.createElement('a')
      outside.href = 'https://outside.test'
      document.body.append(outside)
      const target = kind === 'plain text' ? input : kind === 'a link outside the input' ? outside : document
      const event = { target, currentTarget: input, metaKey: true, preventDefault: vi.fn() } as never

      f.handlers().onClick(event)

      expect((event as { preventDefault: () => void }).preventDefault).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
    },
  )
})

describe('context menu', () => {
  function menuEvent(input: HTMLElement) {
    return { currentTarget: input, clientX: 10, clientY: 20, preventDefault: vi.fn() } as never
  }

  it('does nothing while persistence is locked', async () => {
    const f = await fixture()
    f.deps.persistenceLocked = true
    const showEditorContextMenu = vi.fn()
    window.treeApi = { showEditorContextMenu } as never
    const event = menuEvent(textarea('hello'))

    f.handlers().onContextMenu(event)

    expect((event as { preventDefault: () => void }).preventDefault).not.toHaveBeenCalled()
    expect(showEditorContextMenu).not.toHaveBeenCalled()
  })

  it('suppresses the native menu but stays quiet when the API is unavailable', async () => {
    const f = await fixture()
    window.treeApi = {} as never
    const event = menuEvent(textarea('hello'))

    f.handlers().onContextMenu(event)

    expect((event as { preventDefault: () => void }).preventDefault).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §13.2
  it.each(['plain', 'rich'])(
    'targets the press outside the standard %s selection before offering Copy',
    async (kind) => {
      const f = await fixture()
      const showEditorContextMenu = vi.fn(async () => null)
      window.treeApi = { showEditorContextMenu } as never
      const input = kind === 'plain' ? textarea('hello') : richInput('hello')
      input.tabIndex = 0
      input.focus()
      expect(document.activeElement).toBe(input)
      setSelectionRange(input, 1, 3)
      if (kind === 'plain') input.blur()
      const endSession = vi.spyOn(f.store, 'endTextSession')
      const handlers = createPointerHandlers({ ...f.deps, standardActions: true }, f.node())
      const event = { ...(menuEvent(input) as MouseEvent<HTMLElement>), button: 2 }
      let offset = 2
      Object.defineProperty(document, 'caretPositionFromPoint', {
        configurable: true,
        value: () => ({ offsetNode: input.firstChild ?? input, offset }),
      })

      try {
        handlers.onContextMenu(event)

        expect(getSelectionRange(input)).toEqual({ start: 1, end: 3 })
        expect(showEditorContextMenu).toHaveBeenLastCalledWith(expect.objectContaining({ canCopy: true, canCut: true }))

        offset = 4
        handlers.onContextMenu(event)

        expect(endSession).toHaveBeenCalledOnce()
        expect(getSelectionRange(input)).toEqual({ start: 4, end: 4 })
        expect(showEditorContextMenu).toHaveBeenLastCalledWith(
          expect.objectContaining({ canCopy: false, canCut: false }),
        )
      } finally {
        Reflect.deleteProperty(document, 'caretPositionFromPoint')
      }
    },
  )

  it('replaces selected rich text on standard desktop context-menu paste', async () => {
    const f = await fixture()
    window.treeApi = { showEditorContextMenu: async () => 'paste' } as never
    f.clipboard.current = { kind: 'text', text: 'X' }
    const input = richInput('hello')
    getSelection()!.setBaseAndExtent(input.firstChild!, 4, input.firstChild!, 1)

    createPointerHandlers({ ...f.deps, standardActions: true }, f.node()).onContextMenu(menuEvent(input))

    await vi.waitFor(() => expect(f.node().text).toBe('hXo'))
  })

  it('sends selection availability without the selected text and runs the chosen command', async () => {
    const f = await fixture()
    const showEditorContextMenu = vi.fn(async () => 'copy' as const)
    window.treeApi = { showEditorContextMenu } as never
    const copy = vi.spyOn(f.store, 'copy').mockResolvedValue(true)
    const input = textarea('hello')
    input.setSelectionRange(1, 3)

    f.handlers().onContextMenu(menuEvent(input))

    expect(showEditorContextMenu).toHaveBeenCalledExactlyOnceWith({
      x: 10,
      y: 20,
      canCut: true,
      canCopy: true,
      canPaste: true,
      canSelectAll: true,
    })

    await vi.waitFor(() => expect(copy).toHaveBeenCalledExactlyOnceWith('node', 1, 3))
  })

  it('describes an empty rich input as having nothing to cut, copy, or select', async () => {
    const f = await fixture()
    const showEditorContextMenu = vi.fn(async () => 'selectAll' as const)
    window.treeApi = { showEditorContextMenu } as never
    const input = richInput('', 0)

    f.handlers().onContextMenu(menuEvent(input))

    expect(showEditorContextMenu).toHaveBeenCalledExactlyOnceWith({
      x: 10,
      y: 20,
      canCut: false,
      canCopy: false,
      canPaste: true,
      canSelectAll: false,
    })
  })

  it('disables Cut and Copy when a rich editor has no selection', async () => {
    const f = await fixture()
    const showEditorContextMenu = vi.fn(async () => 'selectAll' as const)
    window.treeApi = { showEditorContextMenu } as never
    const input = richInput('hello', 0)
    vi.spyOn(window, 'getSelection').mockReturnValue(null)

    f.handlers().onContextMenu(menuEvent(input))

    expect(showEditorContextMenu).toHaveBeenCalledWith(expect.objectContaining({ canCut: false, canCopy: false }))
  })

  it('reports a failing menu round trip through the store', async () => {
    const f = await fixture()
    const failure = new Error('menu failed')
    window.treeApi = { showEditorContextMenu: vi.fn(async () => Promise.reject(failure)) } as never
    const reportError = vi.spyOn(f.store, 'reportError')
    f.handlers().onContextMenu(menuEvent(textarea('hello')))
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith(failure))
  })
})
