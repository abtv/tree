// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRealStoreHarness } from './test/real-store-harness'
import { clearVisualRange, createVimCommandState, setVisualRange } from './vim-command-state'
import {
  beginInsertSession,
  beginReplaceClick,
  beginReplaceSession,
  createVimEditSessionState,
  takeReplaceClick,
} from './vim-edit-session'
import {
  finishInsertSession,
  finishPendingEditSessions,
  finishReplaceSession,
  prepareVimCommand,
  resumeVimReplace,
  startVimReplace,
  switchVimEditing,
  type VimTextCommandState,
} from './vim-session-finish'
import type { VimCaretState } from './vim-caret-transition'
import type { VimMode } from './vim-editing'

afterEach(() => document.body.replaceChildren())

function input(text: string, rich = false): HTMLElement {
  const element = document.createElement(rich ? 'div' : 'textarea')
  if (element instanceof HTMLTextAreaElement) element.value = text
  else {
    element.contentEditable = 'true'
    element.textContent = text
  }
  document.body.append(element)
  return element
}

async function fixture(attached = false) {
  const harness = await createRealStoreHarness({
    document: {
      roots: [
        {
          id: 'node',
          text: 'hello',
          children: [],
          ...(attached ? { attachment: { id: 'image', mimeType: 'image/png' as const } } : {}),
        },
      ],
    },
  })
  const session = createVimEditSessionState()
  const commandState = createVimCommandState()
  const authority: { nodeId?: string; caret: VimCaretState } = {
    nodeId: 'node',
    caret: { cursor: 1, imageActive: false },
  }
  const applyCaretState = vi.fn()
  const deps = { store: harness.store, session, commandState, readAuthority: () => authority, applyCaretState }
  return { ...harness, session, commandState, authority, deps, applyCaretState }
}

describe('structural and plain Insert completion', () => {
  it.each([false, true])('rejects another row on Escape after a structural edit (removed %s)', async (removed) => {
    const f = await fixture()
    const target = input('created')
    const other = input('neighbor')
    const previous = { kind: 'delete' as const, motion: 'l', count: 1 }
    f.commandState.lastChange = previous
    beginInsertSession(f.session, {
      nodeId: 'node',
      structural: { kind: 'open', originNodeId: 'origin', position: 'after' },
    })
    const getInput = (id: string) => (id === 'node' && !removed ? target : undefined)

    finishInsertSession({ ...f.deps, getInput }, other, 'escape')

    expect(f.commandState.lastChange).toBe(previous)
    expect(f.session.insert).toBeUndefined()
  })

  it.each([false, true])('captures structural text once (rich: %s)', (rich) => {
    const commandState = createVimCommandState()
    const session = createVimEditSessionState()
    beginInsertSession(session, {
      nodeId: 'child',
      structural: { kind: 'open', originNodeId: 'node', position: 'after' },
    })
    const element = input('created', rich)
    const deps = { commandState, session, getInput: (id: string) => (id === 'child' ? element : undefined) }

    finishInsertSession(deps, element, 'escape')

    expect(commandState.lastChange).toEqual({ kind: 'structural-open', position: 'after', text: 'created' })

    const change = commandState.lastChange

    finishInsertSession(deps, input('ignored'), 'escape')

    expect(commandState.lastChange).toBe(change)
  })

  it.each([
    { completed: true, matching: true, text: 'hello!', rich: false, records: true },
    { completed: true, matching: true, text: 'hello!', rich: true, records: true },
    { completed: false, matching: true, text: 'hello!', rich: false, records: false },
    { completed: true, matching: false, text: 'hello!', rich: false, records: false },
    { completed: true, matching: true, text: 'hello', rich: false, records: false },
  ])(
    'records only a completed matching edit: $completed/$matching/$text/$rich',
    async ({ completed, matching, text, rich, records }) => {
      const f = await fixture()
      const element = input(text, rich)
      const previous = { kind: 'delete' as const, motion: 'l', count: 1 }
      f.commandState.lastChange = previous

      beginInsertSession(f.session, {
        nodeId: 'node',
        baseline: 'hello',
        position: 5,
        change: { kind: 'insert', entry: 'i' },
      })
      const deps = { ...f.deps, getInput: () => (matching ? element : undefined) }

      const copies = finishInsertSession(deps, element, completed ? 'escape' : undefined)

      expect(copies).toBeUndefined()
      expect(f.session.insert).toBeUndefined()
      if (records)
        expect(f.commandState.lastChange).toEqual({
          kind: 'insert',
          entry: 'i',
          insertedText: '!',
          insertOffset: 0,
          deleteCount: 0,
        })
      else expect(f.commandState.lastChange).toBe(previous)

      const recorded = f.commandState.lastChange

      finishInsertSession(deps, element, 'escape')

      expect(f.commandState.lastChange).toBe(recorded)
    },
  )
})

describe('counted Insert copies', () => {
  // @requirement PRODUCT.md §20.2.10
  it.each([false, true])('adds the typed text count - 1 more times at the caret (rich: %s)', (rich) => {
    const session = createVimEditSessionState()
    beginInsertSession(session, {
      nodeId: 'node',
      baseline: 'ab',
      position: 1,
      change: { kind: 'insert', entry: 'i', count: 3 },
    })
    const element = input('axyb', rich)
    if (element instanceof HTMLTextAreaElement) element.setSelectionRange(3, 3)

    const deps = { session, commandState: createVimCommandState(), getInput: () => element }

    const copies = finishInsertSession(deps, element, 'escape')

    expect(copies?.nodeId).toBe('node')
    expect(copies?.text).toBe('xyxy')
    if (!rich) expect(copies?.position).toBe(3)
    expect(deps.commandState.lastChange).toMatchObject({ kind: 'insert', count: 3, insertedText: 'xy' })
    expect(finishInsertSession(deps, element, 'escape')).toBeUndefined()
  })

  it('discards both dot capture and counted copies if another editor receives Escape', () => {
    const session = createVimEditSessionState()
    beginInsertSession(session, {
      nodeId: 'removed',
      baseline: '',
      position: 0,
      change: { kind: 'insert', entry: 'i', count: 3 },
    })
    const commandState = createVimCommandState()
    const previous = { kind: 'delete', motion: 'l', count: 1 } as const
    commandState.lastChange = previous

    const copies = finishInsertSession({ session, commandState, getInput: () => undefined }, input('ABC'), 'escape')

    expect(copies).toBeUndefined()
    expect(session.insert).toBeUndefined()
    expect(commandState.lastChange).toBe(previous)
  })

  it.each([
    ['no session', undefined, 'abc'],
    ['a change session', { kind: 'change', motion: 'w', count: 3 } as const, 'abc'],
    ['an uncounted Insert', { kind: 'insert', entry: 'i' } as const, 'abc'],
    ['a counted Insert that inserted nothing', { kind: 'insert', entry: 'i', count: 2 } as const, 'ab'],
    ['an excessive count', { kind: 'insert', entry: 'i', count: Number.MAX_SAFE_INTEGER } as const, 'abc'],
    ['a deletion only', { kind: 'insert', entry: 'i', count: 3 } as const, 'a'],
  ])('adds nothing for %s', (_name, change, text) => {
    const session = createVimEditSessionState()
    if (change !== undefined) beginInsertSession(session, { nodeId: 'node', baseline: 'ab', position: 1, change })

    const element = input(text)
    const deps = { session, commandState: createVimCommandState(), getInput: () => element }

    expect(finishInsertSession(deps, element, 'escape')).toBeUndefined()
  })
})

describe('Replace completion', () => {
  it('retains the existing draft when a new Replace starts during a save lock', async () => {
    const f = await fixture()
    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 0 })
    const draft = f.session.replace!
    draft.typed = 'X'
    vi.spyOn(f.store, 'isPersistenceLocked').mockReturnValue(true)

    startVimReplace(f.store, f.session, { nodeId: 'node', baseline: 'hello', position: 3 })

    expect(f.session.replace).toBe(draft)
    expect(f.session.replace?.typed).toBe('X')
  })

  it('commits a draft without moving the caret when another node already has focus', async () => {
    const f = await fixture()
    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 0 })
    f.session.replace!.typed = 'X'
    f.store.createSiblingWithText('after', 'peer')

    expect(finishReplaceSession(f.deps)).toBe(true)

    expect(f.node('node').text).toBe('Xello')
    expect(f.applyCaretState).not.toHaveBeenCalled()
  })

  it('keeps the previous dot and the pending draft when the store rejects Replace', async () => {
    const f = await fixture()
    const previous = { kind: 'delete', motion: 'l', count: 1 } as const
    f.commandState.lastChange = previous
    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 0 })
    f.session.replace!.typed = 'X'
    vi.spyOn(f.store, 'replaceTextRange').mockReturnValueOnce(false)

    expect(finishReplaceSession(f.deps, undefined, 'escape')).toBe(false)

    expect(f.commandState.lastChange).toBe(previous)
    expect(f.session.replace?.typed).toBe('X')
    expect(f.node().text).toBe('hello')
    expect(f.applyCaretState).not.toHaveBeenCalled()
  })

  it('drops a paste still waiting for the clipboard when Replace starts in its node', async () => {
    const f = await fixture()
    let deliver!: () => void
    const clipboard = new Promise<void>((resolve) => {
      deliver = resolve
    })
    const pasting = f.store.paste('node', 5, async () => {
      await clipboard
      return { kind: 'text', text: 'pasted' }
    })

    startVimReplace(f.store, f.session, { nodeId: 'node', baseline: 'hello', position: 0 })
    deliver()
    await pasting

    expect(f.node().text).toBe('hello')
    expect(f.session.replace).toMatchObject({ baseline: 'hello', position: 0 })
  })

  it('leaves the next session to a press that has not been released', async () => {
    const f = await fixture()
    beginReplaceClick(f.session)

    resumeVimReplace(f.store, f.session, 'node', input('hello'))

    expect(f.session.replace).toBeUndefined()

    takeReplaceClick(f.session)
    resumeVimReplace(f.store, f.session, 'node', input('hello'))

    expect(f.session.replace).toMatchObject({ nodeId: 'node', baseline: 'hello', typed: '' })
  })

  // The later commit must report itself: the quit flush saves again only after a committed edit.
  it.each(['a save lock', 'a refused edit'])(
    'commits a Replace later as Escape ended it, without moving the caret, after %s',
    async (obstacle) => {
      const f = await fixture()
      beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 0, count: 2 })
      f.session.replace!.typed = 'X'
      const locked = vi.spyOn(f.store, 'isPersistenceLocked').mockReturnValue(obstacle === 'a save lock')
      if (obstacle === 'a refused edit') vi.spyOn(f.store, 'replaceTextRange').mockReturnValueOnce(false)

      expect(finishReplaceSession(f.deps, undefined, 'escape')).toBe(false)
      expect(f.node().text).toBe('hello')

      locked.mockReturnValue(false)

      expect(finishReplaceSession(f.deps)).toBe(true)
      expect(f.node().text).toBe('XXllo')
      expect(f.applyCaretState).not.toHaveBeenCalled()
    },
  )

  it.each([
    { attached: false, caret: { cursor: 4, imageActive: false } },
    { attached: true, caret: { cursor: 5, imageActive: true, imageTextReturnCursor: 4 } },
  ])('ends a Replace typed to the end on the last character or the image: $attached', async ({ attached, caret }) => {
    const f = await fixture(attached)
    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 3 })
    f.session.replace!.typed = 'XY'

    expect(finishReplaceSession(f.deps)).toBe(true)

    expect(f.node().text).toBe('helXY')
    expect(f.applyCaretState).toHaveBeenCalledExactlyOnceWith('node', caret, false, 'after-edit')
  })

  // @requirement PRODUCT.md §20.2.4
  it('commits a counted Replace repeated only when Escape applies the count', async () => {
    const f = await fixture()
    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 0, count: 2 })
    f.session.replace!.typed = 'XY'

    expect(finishReplaceSession(f.deps, undefined, 'escape')).toBe(true)
    expect(f.node().text).toBe('XYXYo')
    expect(f.commandState.lastChange).toEqual({ kind: 'overwrite', text: 'XY', replaced: 2, count: 2 })

    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'XYXYo', position: 0, count: 2 })
    f.session.replace!.typed = 'ab'

    expect(finishReplaceSession(f.deps)).toBe(true)
    expect(f.node().text).toBe('abXYo')
    expect(f.commandState.lastChange).toEqual({ kind: 'overwrite', text: 'ab', replaced: 2, count: 1 })
  })

  it.each([false, true])('consumes absent or empty work without committing (empty: %s)', async (empty) => {
    const f = await fixture()
    if (empty) beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 1 })

    expect(finishReplaceSession(f.deps)).toBe(false)
    expect(f.session.replace).toBeUndefined()
    expect(f.node().text).toBe('hello')
    expect(f.applyCaretState).not.toHaveBeenCalled()
  })

  it.each([
    { present: true, reason: 'interruption', preserve: false, cursor: 3, attached: false, same: true },
    { present: false, reason: 'history', preserve: false, cursor: 2, attached: false, same: false },
    { present: true, reason: 'preserve-selection', preserve: true, cursor: 3, attached: true, same: true },
    { present: false, reason: 'preserve-selection', preserve: true, cursor: 3, attached: false, same: true },
  ] as const)(
    'commits once with correct publication timing: $present/$reason/$attached/$same',
    async ({ present, reason, preserve, cursor, attached, same }) => {
      const f = await fixture(attached)
      if (!same) f.authority.nodeId = 'other'

      beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 1 })
      f.session.replace!.typed = 'XY'
      const element = present ? input('native selection') : undefined
      if (element instanceof HTMLTextAreaElement) element.setSelectionRange(1, 4)

      expect(finishReplaceSession(f.deps, element, reason)).toBe(true)
      expect(f.node().text).toBe('hXYlo')
      expect(f.commandState.lastChange).toEqual({ kind: 'overwrite', text: 'XY', replaced: 2, count: 1 })
      expect(f.applyCaretState).toHaveBeenCalledWith(
        'node',
        { cursor, imageActive: false },
        false,
        preserve ? 'preserve-selection' : present ? 'immediate' : 'after-edit',
      )
      if (element instanceof HTMLTextAreaElement) {
        expect(element.value).toBe(preserve ? 'native selection' : 'hXYlo')
        if (preserve) expect([element.selectionStart, element.selectionEnd]).toEqual([1, 4])
      }
      expect(finishReplaceSession(f.deps, element)).toBe(false)
      expect(f.applyCaretState).toHaveBeenCalledTimes(1)
    },
  )
})

describe('command interruption policy', () => {
  async function commandFixture(initialMode: VimMode) {
    const f = await fixture()
    const element = input('Xello') as HTMLTextAreaElement
    element.setSelectionRange(1, 3)
    let mode = initialMode
    let nodeVisual = true
    const previous = { kind: 'delete' as const, motion: 'l', count: 1 }
    f.commandState.lastChange = previous
    f.commandState.pending = { count: '2', motionCount: '' }
    // Only character Visual mode owns a range.
    if (initialMode === 'visual') setVisualRange(f.commandState, 'node', 1, 2, true)
    const vim: VimTextCommandState = {
      get mode() {
        return mode
      },
      commandState: f.commandState,
      finishInsert: (input, completion) =>
        finishInsertSession({ ...f.deps, getInput: () => element }, input, completion),
      finishReplace: (input, reason) => finishReplaceSession(f.deps, input, reason),
      applyCaretState: f.applyCaretState,
      nodeVisual: {
        exit: () => {
          nodeVisual = false
        },
      },
      // Mirrors the bindings' one mode writer: character Visual mode and its range end together.
      setMode: (next) => {
        if (next !== 'visual') clearVisualRange(f.commandState)
        mode = next
      },
    }
    return { ...f, element, vim, previous, nodeVisual: () => nodeVisual }
  }

  // @requirement PRODUCT.md §20.2.6
  it.each([
    { reason: 'text-edit', keeps: false, block: 1 },
    { reason: 'navigation', keeps: false, block: 3 },
    { reason: 'view-change', keeps: false, block: 3 },
    { reason: 'history', keeps: false, block: 3 },
    { reason: 'select-all', keeps: false, block: undefined },
    { reason: 'search-open', keeps: true, block: undefined },
    { reason: 'selection-command', keeps: true, block: undefined },
    { reason: 'command', keeps: true, block: undefined },
  ] as const)('ends or keeps character Visual mode with its range for $reason', async ({ reason, keeps, block }) => {
    const f = await commandFixture('visual')
    // The range covers more than one character, so its start differs from its active end.
    setVisualRange(f.commandState, 'node', 1, 3, true)

    prepareVimCommand(f.vim, reason, f.element)

    // Visual mode and its range end together or survive together; neither outlives the other.
    expect(f.vim.mode).toBe(keeps ? 'visual' : 'normal')
    expect([f.commandState.visualAnchor, f.commandState.visualFocus]).toEqual(keeps ? [1, 3] : [undefined, undefined])
    expect(f.commandState.pending).toBeUndefined()
    expect(f.commandState.lastVisual).toEqual({ kind: 'text', nodeId: 'node', anchor: 1, focus: 3, hadText: true })
    // An ending draws the Normal block where the command acts, so a command that then changes
    // nothing leaves no Visual highlight behind; select-all draws its own whole-text selection.
    if (block === undefined) expect(f.applyCaretState).not.toHaveBeenCalled()
    else expect(f.applyCaretState).toHaveBeenCalledExactlyOnceWith('node', { cursor: block, imageActive: false })
  })

  it.each([
    { reason: 'text-edit', normal: true, preserve: true, cursor: 1, clear: true },
    { reason: 'navigation', normal: true, preserve: false, cursor: 1, clear: true },
    { reason: 'view-change', normal: true, preserve: false, cursor: 1, clear: true },
    // Search commits the replacement so the store holds the text it searches, and stays in Replace (§20.14.7).
    { reason: 'search-open', normal: false, preserve: true, cursor: 1, clear: true },
    { reason: 'history', normal: true, preserve: false, cursor: 0, clear: true },
    { reason: 'selection-command', normal: true, preserve: true, cursor: 1, clear: true },
  ] as const)('resolves Replace for $reason without losing its command-specific outcome', async (expected) => {
    const f = await commandFixture('replace')
    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 0 })
    f.session.replace!.typed = 'X'

    prepareVimCommand(f.vim, expected.reason, f.element)

    expect(f.node().text).toBe('Xello')
    expect(f.session.replace).toBeUndefined()
    expect(f.vim.mode).toBe(expected.normal ? 'normal' : 'replace')
    expect(f.commandState.pending === undefined).toBe(expected.clear)
    expect(f.commandState.lastChange).toEqual({ kind: 'overwrite', text: 'X', replaced: 1, count: 1 })
    expect(f.applyCaretState).toHaveBeenCalledWith(
      'node',
      { cursor: expected.cursor, imageActive: false },
      false,
      expected.preserve ? 'preserve-selection' : 'immediate',
    )
    if (expected.preserve) expect([f.element.selectionStart, f.element.selectionEnd]).toEqual([1, 3])
  })

  describe.each(['plain', 'structural'])('%s Insert', (kind) => {
    it.each([
      { reason: 'text-edit', consumed: true, clear: false },
      { reason: 'navigation', consumed: true, clear: true },
      { reason: 'view-change', consumed: true, clear: true },
      { reason: 'search-open', consumed: false, clear: true },
      { reason: 'history', consumed: true, clear: true },
      { reason: 'selection-command', consumed: false, clear: true },
      { reason: 'command', consumed: false, clear: true },
    ] as const)('keeps mode and dot through $reason', async ({ reason, consumed, clear }) => {
      const f = await commandFixture('insert')
      if (kind === 'plain') {
        beginInsertSession(f.session, {
          nodeId: 'node',
          baseline: 'hello',
          position: 0,
          change: { kind: 'insert', entry: 'i' },
        })
      } else {
        beginInsertSession(f.session, {
          nodeId: 'node',
          structural: { kind: 'open', originNodeId: 'origin', position: 'after' },
        })
      }

      prepareVimCommand(f.vim, reason, f.element)

      expect(f.vim.mode).toBe('insert')
      expect(f.session.insert === undefined).toBe(consumed)
      expect(f.commandState.pending === undefined).toBe(clear)
      expect(f.commandState.lastChange).toBe(f.previous)
      expect(f.node().text).toBe('hello')
    })
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    { reason: 'text-edit', keeps: true },
    { reason: 'navigation', keeps: false },
    { reason: 'view-change', keeps: false },
    { reason: 'search-open', keeps: true },
    { reason: 'history', keeps: false },
    { reason: 'select-all', keeps: false },
    { reason: 'selection-command', keeps: false },
    { reason: 'command', keeps: true },
  ] as const)('ends or keeps whole-node Visual mode with its range for $reason', async ({ reason, keeps }) => {
    const f = await commandFixture('visual-node')

    prepareVimCommand(f.vim, reason, f.element)

    // The mode and its range end together or survive together, as in character Visual mode.
    expect(f.vim.mode).toBe(keeps ? 'visual-node' : 'normal')
    expect(f.nodeVisual()).toBe(keeps)
    expect(f.commandState.lastChange).toBe(f.previous)
  })

  // @requirement PRODUCT.md §2.4
  it('discards an unfinished command before a fold command in whole-node Visual mode', async () => {
    const f = await commandFixture('visual-node')

    prepareVimCommand(f.vim, 'command')

    expect(f.commandState.pending).toBeUndefined()
    expect(f.vim.mode).toBe('visual-node')
  })

  it.each(['text-edit', 'navigation'] as const)(
    'leaves an Insert session open for %s without an editor',
    async (reason) => {
      const f = await commandFixture('insert')
      beginInsertSession(f.session, {
        nodeId: 'node',
        baseline: 'hello',
        position: 0,
        change: { kind: 'insert', entry: 'i' },
      })

      prepareVimCommand(f.vim, reason)

      expect(f.vim.mode).toBe('insert')
      expect(f.session.insert).toBeDefined()
      expect(f.node().text).toBe('hello')
    },
  )

  it('ends a view mode without an editor and leaves the Replace text uncommitted', async () => {
    const f = await commandFixture('replace')
    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 0 })
    f.session.replace!.typed = 'X'

    prepareVimCommand(f.vim, 'view-change')

    expect(f.vim.mode).toBe('normal')
    expect(f.nodeVisual()).toBe(false)
    expect(f.node().text).toBe('hello')
    expect(f.commandState.pending).toBeUndefined()
  })
})

describe('pending edit flush', () => {
  it('commits a real Replace session once while discarding structural capture', async () => {
    const f = await fixture()

    beginInsertSession(f.session, {
      nodeId: 'node',
      structural: { kind: 'open', originNodeId: 'origin', position: 'after' },
    })
    beginReplaceSession(f.session, { nodeId: 'node', baseline: 'hello', position: 0 })
    f.session.replace!.typed = 'X'
    const changeVimMode = vi.fn()
    const deps = {
      session: f.session,
      finishVimReplace: () => finishReplaceSession(f.deps),
      getMode: () => 'replace' as const,
      changeVimMode,
    }

    expect(finishPendingEditSessions(deps)).toBe(true)
    expect(finishPendingEditSessions(deps)).toBe(false)
    expect(f.node().text).toBe('Xello')
    expect(f.session.insert).toBeUndefined()
    expect(f.applyCaretState).toHaveBeenCalledTimes(1)
  })
  it.each([true, false])('consumes plain Insert and forwards the commit flag (%s)', (committed) => {
    const session = createVimEditSessionState()

    beginInsertSession(session, {
      nodeId: 'node',
      baseline: '',
      position: 0,
      change: { kind: 'insert', entry: 'i' },
    })
    const changeVimMode = vi.fn()
    const finishVimReplace = vi.fn(() => {
      expect(session.insert).toBeUndefined()

      return committed
    })

    expect(
      finishPendingEditSessions({
        session,
        finishVimReplace,
        getMode: () => (committed ? 'replace' : 'insert'),
        changeVimMode,
      }),
    ).toBe(committed)
    expect(changeVimMode.mock.calls).toEqual(committed ? [['normal']] : [])
  })
})

describe('Vim editing switch', () => {
  it('finishes structural Insert when disabling and reads the updated authority', async () => {
    const f = await fixture()
    const element = input('created') as HTMLTextAreaElement
    element.focus()

    beginInsertSession(f.session, {
      nodeId: 'node',
      structural: { kind: 'open', originNodeId: 'origin', position: 'after' },
    })
    const events: string[] = []

    switchVimEditing(
      {
        ...f.deps,
        getInput: () => element,
        changeVimMode: () => events.push('mode'),
        finishVimInsert: (input) => {
          events.push('insert')
          finishInsertSession({ ...f.deps, getInput: () => element }, input)
        },
        finishVimReplace: () => {
          events.push('replace')
          f.authority.caret = { cursor: 5, imageActive: true }
          return false
        },
        setNodeVisualSelection: () => events.push('visual'),
        applyCaretState: (...args) => {
          events.push('caret')
          f.applyCaretState(...args)
        },
      },
      false,
    )

    expect(events).toEqual(['insert', 'replace', 'visual', 'caret', 'mode'])
    expect(f.commandState.lastChange).toBeUndefined()
    expect(f.applyCaretState).toHaveBeenCalledWith(
      'node',
      { cursor: 5, imageActive: false },
      false,
      'preserve-selection',
    )
  })
  async function switching(attached = false) {
    const f = await fixture(attached)
    const element = input('hello') as HTMLTextAreaElement
    const changeVimMode = vi.fn()
    const finishVimInsert = vi.fn()
    const finishVimReplace = vi.fn(() => false)
    const setNodeVisualSelection = vi.fn()
    return {
      ...f,
      element,
      switchDeps: {
        ...f.deps,
        getInput: (): HTMLElement | undefined => element,
        changeVimMode,
        finishVimInsert,
        finishVimReplace,
        setNodeVisualSelection,
      },
    }
  }

  it.each([true, false])('switches only the mode while the store is loading (%s)', async (enabled) => {
    const f = await switching()
    vi.spyOn(f.store, 'getSnapshot').mockReturnValue({ status: 'loading' })

    switchVimEditing(f.switchDeps, enabled)

    expect(f.switchDeps.changeVimMode).toHaveBeenCalledWith(enabled ? 'normal' : 'insert')
    expect(f.applyCaretState).not.toHaveBeenCalled()
  })

  it.each([
    { enabled: true, focused: true, selection: false, image: false, registered: true },
    { enabled: true, focused: true, selection: true, image: false, registered: true },
    { enabled: true, focused: false, selection: false, image: false, registered: true },
    { enabled: false, focused: true, selection: true, image: false, registered: true },
    { enabled: false, focused: true, selection: false, image: true, registered: true },
    { enabled: false, focused: false, selection: false, image: false, registered: false },
  ])(
    'switches a ready editor: $enabled/$focused/$selection/$image/$registered',
    async ({ enabled, focused, selection, image, registered }) => {
      const f = await switching(image)
      if (focused) f.element.focus()
      f.element.setSelectionRange(1, selection ? 4 : 1)
      f.authority.caret = { cursor: 5, imageActive: image }
      if (!registered) f.switchDeps.getInput = () => undefined
      const endTextSession = vi.spyOn(f.store, 'endTextSession')

      switchVimEditing(f.switchDeps, enabled)

      expect(f.switchDeps.changeVimMode).toHaveBeenCalledWith(enabled ? 'normal' : 'insert')
      // Typing before the switch is its own undo step in either direction (PRODUCT §10).
      expect(endTextSession).toHaveBeenCalledOnce()

      const cursor = image && !enabled ? 5 : focused ? 1 : f.snapshot().focus.cursor

      expect(f.applyCaretState).toHaveBeenCalledWith(
        'node',
        { cursor, imageActive: false },
        false,
        !enabled || !focused || selection ? 'preserve-selection' : 'immediate',
      )
      if (!enabled) {
        expect(f.switchDeps.finishVimInsert.mock.calls).toEqual(focused ? [[f.element]] : [])
        const input = focused ? f.element : undefined
        expect(f.switchDeps.finishVimReplace).toHaveBeenCalledWith(input, 'preserve-selection')
        expect(f.switchDeps.setNodeVisualSelection).toHaveBeenCalledWith(undefined)
      }
    },
  )

  it.each([
    { image: false, caret: { cursor: 4, imageActive: false } },
    { image: true, caret: { cursor: 5, imageActive: true, imageTextReturnCursor: 4 } },
  ])(
    'enables Vim with the caret after the text on the last character or the image: $image',
    async ({ image, caret }) => {
      const f = await switching(image)
      f.element.focus()
      f.element.setSelectionRange(5, 5)

      switchVimEditing(f.switchDeps, true)

      expect(f.applyCaretState).toHaveBeenCalledExactlyOnceWith('node', caret, false, 'immediate')
    },
  )

  it('disables Vim at the live caret when the last recorded caret belongs to another row', async () => {
    const f = await switching()
    f.element.focus()
    f.element.setSelectionRange(2, 2)
    f.authority.nodeId = 'other'
    f.authority.caret = { cursor: 7, imageActive: true }

    switchVimEditing(f.switchDeps, false)

    expect(f.applyCaretState).toHaveBeenCalledExactlyOnceWith(
      'node',
      { cursor: 2, imageActive: false },
      false,
      'preserve-selection',
    )
  })

  it('disables Vim at the stored caret when no editor has focus', async () => {
    const f = await switching()
    f.store.selectNode('node', 3)

    switchVimEditing(f.switchDeps, false)

    expect(f.applyCaretState).toHaveBeenCalledExactlyOnceWith(
      'node',
      { cursor: 3, imageActive: false },
      false,
      'preserve-selection',
    )
  })
})
