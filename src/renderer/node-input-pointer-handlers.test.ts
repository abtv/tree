// @vitest-environment jsdom
import { beginInsertSession, createVimEditSessionState } from './vim-edit-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { getCaret, getSelectionRange, setCaret, setSelectionRange } from './editor-dom'
import { createPointerHandlers } from './node-input-pointer-handlers'
import { createRealStoreHarness } from './test/real-store-harness'
import { createVimCommandState } from './vim-command-state'
import { pointerCaretTransition, type VimCaretState } from './vim-caret-transition'

import type { MouseEvent } from 'react'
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
    finishInsert: vi.fn(),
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
    ownsSelection: vi.fn(() => false),
    applyCaretState: vi.fn(),
    changeVimMode: vi.fn((next: VimMode) => {
      mode = next
    }),
    finishVimInsert: vi.fn(),
    setSelectAllNodeId: vi.fn(),
  } satisfies Parameters<typeof createPointerHandlers>[0]
  return {
    ...harness,
    deps,
    inputs,
    commandState,
    session,
    handlers: () => createPointerHandlers(deps, harness.node()),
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
    f.commandState.pending = { operator: 'd' }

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
      f.commandState.pending = { operator: 'd' }

      f.handlers().onBlur({ relatedTarget: destination } as never)

      // A blur alone neither replaces the selection nor reaches another node; a command or a focus
      // on another node ends Visual mode through the mode writer.
      expect([f.commandState.visualAnchor, f.commandState.visualFocus]).toEqual([3, 1])
      expect(f.commandState.pending).toBeUndefined()
      expect(f.deps.changeVimMode).not.toHaveBeenCalled()
    },
  )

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
      const f = await fixture()
      f.inputs.set('node', textarea('hello'))
      const panel = document.createElement('label')
      if (surface === 'command-input-line') panel.className = surface
      else panel.setAttribute('data-editor-focus-borrow', '')
      const input = document.createElement('input')

      panel.append(input)
      f.handlers().onBlur({ relatedTarget: surface === 'menu-trigger' ? panel : input } as never)

      expect(f.deps.finishVimInsert).not.toHaveBeenCalled()
      expect(f.deps.changeVimMode).not.toHaveBeenCalled()
    },
  )
  it('clears command assembly, finishes the session, and ends the text session', async () => {
    const f = await fixture()
    const input = textarea('hello')

    f.inputs.set('node', input)
    f.commandState.pending = { operator: 'd' }
    const endTextSession = vi.spyOn(f.store, 'endTextSession')

    f.handlers().onBlur()

    expect(f.deps.setSelectAllNodeId).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(f.commandState.pending).toBeUndefined()
    expect(f.deps.finishVimInsert).toHaveBeenCalledExactlyOnceWith(input)
    expect(f.deps.changeVimMode).not.toHaveBeenCalled()
    expect(endTextSession).toHaveBeenCalledOnce()
  })

  it('does not finish Insert without a registered input', async () => {
    const f = await fixture()

    f.handlers().onBlur()

    expect(f.deps.finishVimInsert).not.toHaveBeenCalled()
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

  it.each(['insert', 'normal'] as const)('keeps %s mode', async (mode) => {
    const f = await fixture({ mode })

    f.handlers().onBlur()

    expect(f.deps.changeVimMode).not.toHaveBeenCalled()
  })
})

describe('mouse down', () => {
  it('publishes the pointer caret without rewriting the selection and resets pointer-bound state', async () => {
    const f = await fixture()
    const input = textarea('hello', 2)

    f.inputs.set('node', input)
    input.classList.add('select-all')
    f.commandState.pending = { operator: 'd' }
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
    expect(f.commandState.pending).toBeUndefined()
  })

  it.each([
    ['secondary', { button: 2 }],
    ['Ctrl', { ctrlKey: true }],
  ])('leaves the selection, the DOM and the caret to the menu of a %s press', async (_press, options) => {
    const f = await fixture({ mode: 'normal' })
    const input = textarea('hello', 1)
    const event = mouse(input, options)

    f.handlers().onMouseDown(event)
    f.handlers().onMouseUp(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['hello', 1, 1])
    expect(f.deps.applyCaretState).not.toHaveBeenCalled()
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
  it.each(['insert', 'visual'] as const)('does nothing outside Normal mode (%s)', async (mode) => {
    const f = await fixture({ mode })

    f.handlers().onMouseUp(mouse(textarea('hello')))

    expect(f.deps.applyCaretState).not.toHaveBeenCalled()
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

  // @requirement PRODUCT.md §20.2.4
  it.each([
    { source: 'the native caret', authority: {}, block: { start: 2, end: 3 } },
    { source: 'the caret authority', authority: { nodeId: 'node' }, block: { start: 1, end: 2 } },
    {
      source: 'the native caret for the caret of another node',
      authority: { nodeId: 'other' },
      block: { start: 2, end: 3 },
    },
  ])('draws the Normal block at $source when the selected node gets the focus', async ({ authority, block }) => {
    const f = await fixture({ mode: 'normal' })
    f.setAuthority({ ...authority, caret: { cursor: 1, imageActive: false } })
    const input = richInput('hello', 2)

    f.handlers().onFocus({ currentTarget: input } as never)

    expect(getSelectionRange(input)).toEqual(block)
  })

  it.each([
    { name: 'in Insert mode', mode: 'insert', selection: [2, 2], held: false },
    { name: 'during a held press', mode: 'normal', selection: [2, 2], held: true },
    { name: 'with a deliberate selection', mode: 'normal', selection: [1, 4], held: false },
  ] as const)('leaves the native selection alone $name', async ({ mode, selection: [start, end], held }) => {
    const f = await fixture({ mode })
    f.deps.ownsSelection.mockReturnValue(held)
    const input = richInput('hello')
    setSelectionRange(input, start, end)

    f.handlers().onFocus({ currentTarget: input } as never)

    expect(getSelectionRange(input)).toEqual({ start, end })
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

  it('finishes the Vim session, cancels the native paste, and pastes through the store', async () => {
    const f = await fixture()
    f.clipboard.current = { kind: 'text', text: ' world' }
    const input = textarea('hello', 5)
    const event = { currentTarget: input, preventDefault: vi.fn() } as never

    f.handlers().onPaste(event)

    expect(f.deps.setSelectAllNodeId).toHaveBeenCalledExactlyOnceWith(undefined)
    expect((event as { preventDefault: () => void }).preventDefault).toHaveBeenCalledOnce()
    expect(f.deps.vimTextCommandState.finishInsert).toHaveBeenCalledExactlyOnceWith(input)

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

  // @requirement PRODUCT.md §13.2
  // @requirement PRODUCT.md §20.2.6
  it.each([
    { editing: 'standard', kind: 'plain' },
    { editing: 'standard', kind: 'rich' },
    { editing: 'Vim Insert', kind: 'plain' },
    { editing: 'Vim Insert', kind: 'rich' },
  ])(
    'targets the press outside the $editing selection of a $kind editor before offering Copy',
    async ({ editing, kind }) => {
      const f = await fixture({ mode: 'insert' })
      const showEditorContextMenu = vi.fn(async () => null)
      window.treeApi = { showEditorContextMenu } as never
      const input = kind === 'plain' ? textarea('hello') : richInput('hello')
      input.tabIndex = 0
      input.focus()
      expect(document.activeElement).toBe(input)
      setSelectionRange(input, 1, 3)
      if (kind === 'plain') input.blur()
      const endSession = vi.spyOn(f.store, 'endTextSession')
      const handlers = createPointerHandlers({ ...f.deps, standardActions: editing === 'standard' }, f.node())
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

  // @requirement PRODUCT.md §13.2
  it('targets the press inside a stale selection of a row that is not the current node', async () => {
    const f = await fixture()
    const showEditorContextMenu = vi.fn(async () => null)
    window.treeApi = { showEditorContextMenu } as never
    const input = textarea('other')
    input.setSelectionRange(1, 3)
    const endSession = vi.spyOn(f.store, 'endTextSession')
    const handlers = createPointerHandlers({ ...f.deps, standardActions: true }, f.node('other'))
    Object.defineProperty(document, 'caretPositionFromPoint', {
      configurable: true,
      value: () => ({ offsetNode: input, offset: 2 }),
    })

    try {
      handlers.onContextMenu({ ...(menuEvent(input) as MouseEvent<HTMLElement>), button: 2 })

      expect(endSession).toHaveBeenCalledOnce()
      expect(getSelectionRange(input)).toEqual({ start: 2, end: 2 })
      expect(showEditorContextMenu).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ canCopy: false, canCut: false }),
      )
    } finally {
      Reflect.deleteProperty(document, 'caretPositionFromPoint')
    }
  })

  // @requirement PRODUCT.md §20.2.6
  describe('outside Insert mode', () => {
    // jsdom has no layout, so a press below the text box names the last character.
    async function openMenu(options: {
      mode: VimMode
      id: 'node' | 'other'
      selection?: [number, number]
      at?: number
    }) {
      const f = await fixture({ mode: options.mode })
      window.treeApi = { showEditorContextMenu: vi.fn(async () => null) } as never
      const input = textarea('hello')
      const selection = options.selection ?? [1, 2]
      input.setSelectionRange(...selection)
      Object.defineProperty(document, 'caretPositionFromPoint', {
        configurable: true,
        value: () => ({ offsetNode: input, offset: options.at ?? 0 }),
      })
      const handlers = createPointerHandlers(f.deps, f.node(options.id))

      try {
        handlers.onContextMenu({ ...(menuEvent(input) as MouseEvent<HTMLElement>), button: 2 })
      } finally {
        Reflect.deleteProperty(document, 'caretPositionFromPoint')
      }
      return { ...f, input }
    }

    it.each(['normal', 'visual', 'visual-node'] as const)(
      'moves the focus to another node from %s mode',
      async (mode) => {
        const f = await openMenu({ mode, id: 'other' })

        expect(document.activeElement).toBe(f.input)
        expect(f.deps.getMode()).toBe('normal')
        expect(f.deps.applyCaretState).toHaveBeenCalledExactlyOnceWith(
          'other',
          pointerCaretTransition({ cursor: 0, imageActive: false }, 4, 5, false),
        )
      },
    )

    it.each([
      { mode: 'visual', place: 'inside its selection', at: 2, keeps: true },
      { mode: 'visual', place: 'outside its selection', at: 5, keeps: false },
      { mode: 'visual-node', place: 'anywhere in its node', at: 5, keeps: true },
    ] as const)('keeps $mode mode only for a menu opened $place', async ({ mode, at, keeps }) => {
      const f = await openMenu({ mode, id: 'node', selection: [1, 3], at })

      expect(f.deps.getMode()).toBe(keeps ? mode : 'normal')
      expect(getSelectionRange(f.input)).toEqual({ start: 1, end: 3 })
      expect(f.deps.applyCaretState).toHaveBeenCalledTimes(keeps ? 0 : 1)
      expect(document.activeElement).toBe(f.input)
    })

    it.each([
      { place: 'the block', selection: [1, 2], at: 1, moves: true },
      { place: 'a selection', selection: [1, 4], at: 2, moves: false },
      { place: 'the text outside a selection', selection: [1, 3], at: 5, moves: true },
    ] as const)('places the Normal caret unless the menu opens inside a selection: $place', async (example) => {
      const f = await openMenu({ mode: 'normal', id: 'node', selection: [...example.selection], at: example.at })

      expect(f.deps.applyCaretState).toHaveBeenCalledTimes(example.moves ? 1 : 0)
    })
  })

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
