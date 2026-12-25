import { describe, expect, it } from 'vitest'
import { CaretProjectionState, caretStateFor } from './caret-projection-state'

const focus = { nodeId: 'first', cursor: 2, token: 1 }
const caret = { cursor: 3, imageActive: true, imageTextReturnCursor: 1 }

describe('caret projection ownership', () => {
  it('starts from focus without claiming a node-specific image destination', () => {
    const owner = new CaretProjectionState<string>(focus, 'normal')

    expect(owner.authority).toEqual({ caret: { cursor: 2, imageActive: false } })
    expect(owner.mode).toBe('normal')
    expect(owner.syncedFocusToken).toBe(1)
    expect(owner.pendingCaret).toBeUndefined()

    const empty = new CaretProjectionState(undefined, 'insert')

    expect(empty.authority.caret.cursor).toBe(0)
    expect(empty.focusToken).toBeUndefined()
    expect(empty.captureFocusWork()).toEqual({ token: undefined, revision: 0 })
  })

  it('projects focus and mode only when their committed inputs change', () => {
    const owner = new CaretProjectionState(focus, 'normal')

    expect(owner.beginCommit(focus, 'normal')).toEqual({ focusChanged: true, modeChanged: true })
    expect(owner.beginCommit(focus, 'normal')).toEqual({ focusChanged: false, modeChanged: false })

    owner.changeMode('insert')

    expect(owner.beginCommit(focus, 'insert')).toEqual({ focusChanged: false, modeChanged: true })

    const sameNode = { ...focus, cursor: 4, token: 2 }

    expect(owner.beginCommit(sameNode, 'insert')).toEqual({ focusChanged: true, modeChanged: true })
    expect(owner.focusToken).toBe(2)
    expect(owner.beginCommit(undefined, 'insert')).toEqual({ focusChanged: true, modeChanged: true })
  })

  it('runs the initial projection without a focus and recognizes the first focus when loading finishes', () => {
    const owner = new CaretProjectionState(undefined, 'normal')

    expect(owner.beginCommit(undefined, 'normal')).toEqual({ focusChanged: true, modeChanged: true })
    expect(owner.beginCommit(undefined, 'normal')).toEqual({ focusChanged: false, modeChanged: false })
    expect(owner.beginCommit(focus, 'normal')).toEqual({ focusChanged: true, modeChanged: true })
    expect(owner.focusToken).toBe(focus.token)
    expect(owner.beginCommit(focus, 'normal')).toEqual({ focusChanged: false, modeChanged: false })
  })

  it('keeps command caret authority until an explicit placement replaces it', () => {
    const owner = new CaretProjectionState(focus, 'normal')

    owner.placeCaret('first', caret, { focusToken: 7, fromFocus: true, defer: false })

    expect(owner.authority).toEqual({ nodeId: 'first', caret })
    expect(owner.syncedFocusToken).toBe(7)
    expect(owner.takeCaret()).toBeUndefined()

    owner.beginCommit({ ...focus, token: 7 }, 'normal')

    expect(owner.authority.caret).toBe(caret)

    owner.consumeFocus(8)
    owner.placeCaret('second', { cursor: 0, imageActive: false }, { focusToken: 9, fromFocus: false, defer: false })

    expect(owner.syncedFocusToken).toBe(8)
    expect(owner.authority.nodeId).toBe('second')
  })

  it('starts a command from the authority only on the node it holds', () => {
    const owner = new CaretProjectionState(focus, 'normal')

    // Before any placement the authority holds no node, so the caller's reading applies.
    expect(caretStateFor(owner.authority, 'first', 4, true)).toEqual({ cursor: 4, imageActive: true })

    owner.placeCaret('first', caret, { focusToken: 7, fromFocus: false, defer: false })

    expect(caretStateFor(owner.authority, 'first', 4, false)).toEqual({ ...caret, cursor: 4 })
    expect(caretStateFor(owner.authority, 'second', 4, false)).toEqual({ cursor: 4, imageActive: false })
    expect(owner.authority.caret).toBe(caret)
  })

  it('keeps an event-time mode change through an unrelated commit with the previous rendered mode', () => {
    const owner = new CaretProjectionState(focus, 'normal')

    owner.beginCommit(focus, 'normal')
    owner.changeMode('insert')

    expect(owner.beginCommit(focus, 'normal')).toEqual({ focusChanged: false, modeChanged: false })
    expect(owner.mode).toBe('insert')
    expect(owner.beginCommit(focus, 'insert')).toEqual({ focusChanged: false, modeChanged: true })
    expect(owner.mode).toBe('insert')
  })

  it('retains only the newest placement, including the scheduled element and focus token', () => {
    const owner = new CaretProjectionState<string>(focus, 'insert')

    owner.requestCaret({ nodeId: 'first', cursor: 1 }, 1)
    owner.requestCaret({ nodeId: 'second', cursor: 4, input: 'replacement', refocus: true }, 2)

    expect(owner.pendingCaret).toEqual({
      nodeId: 'second',
      cursor: 4,
      input: 'replacement',
      refocus: true,
      normal: false,
      revision: 2,
      focusToken: 2,
    })
    expect(owner.takeCaret()?.cursor).toBe(4)
    expect(owner.takeCaret()).toBeUndefined()

    owner.requestCaret({ nodeId: 'first', cursor: 1 }, undefined)

    expect(owner.pendingCaret?.focusToken).toBeUndefined()

    owner.invalidateCaret()

    expect(owner.pendingCaret).toBeUndefined()
  })

  it('defers Normal placement after an edit and invalidates it when insertion replaces Normal', () => {
    const owner = new CaretProjectionState(focus, 'normal')

    owner.placeCaret('first', caret, { focusToken: 1, fromFocus: false, defer: true })

    expect(owner.pendingCaret).toEqual({ nodeId: 'first', cursor: 3, normal: true, revision: 1, focusToken: 1 })

    owner.changeMode('insert')

    expect(owner.pendingCaret).toBeUndefined()
    expect(owner.authority.caret).toBe(caret)
  })

  // @requirement PRODUCT.md §20.8
  it('carries the reveal request of an edit with its deferred Normal placement', () => {
    const owner = new CaretProjectionState(focus, 'normal')

    owner.placeCaret('first', caret, { focusToken: 1, fromFocus: false, defer: true, reveal: true })

    expect(owner.takeCaret()).toEqual({
      nodeId: 'first',
      cursor: 3,
      normal: true,
      revision: 1,
      focusToken: 1,
      reveal: true,
    })

    // A caret placed at once has no rendered text to wait for.
    owner.placeCaret('first', caret, { focusToken: 1, fromFocus: false, defer: false, reveal: true })

    expect(owner.pendingCaret).toBeUndefined()
  })

  it('retains replacement selection with the previous committed focus currency', () => {
    const owner = new CaretProjectionState<string>(focus, 'insert')
    owner.beginCommit(focus, 'insert')
    const work = owner.captureFocusWork()

    owner.retainInputSelection('first', 'textarea', { anchor: 4, focus: 1 })
    owner.beginCommit({ ...focus, cursor: 7, token: 2 }, 'insert')

    expect(owner.takeCaret()).toEqual({
      nodeId: 'first',
      input: 'textarea',
      cursor: 1,
      normal: false,
      revision: work.revision,
      focusToken: 1,
      refocus: true,
      retainedSelection: { anchor: 4, focus: 1 },
    })
    expect(owner.focusToken).toBe(2)
  })

  it('does not project a retained Normal selection after switching to Insert', () => {
    const owner = new CaretProjectionState<string>(focus, 'normal')
    owner.beginCommit(focus, 'normal')
    const selection = { anchor: 4, focus: 1 }

    owner.retainInputSelection('first', 'textarea', selection)
    expect(owner.pendingCaret?.retainedSelection).toEqual(selection)

    owner.changeMode('insert')

    expect(owner.takeCaret()).toBeUndefined()
  })

  it('lets explicit caret or Visual work win over replacement selection in either order', () => {
    const owner = new CaretProjectionState<string>(focus, 'insert')
    const retain = (): void => owner.retainInputSelection('first', 'textarea', { anchor: 4, focus: 1 })

    retain()
    owner.requestCaret({ nodeId: 'first', cursor: 8 }, 1)
    retain()

    expect(owner.takeCaret()).toMatchObject({ cursor: 8 })

    owner.requestVisual({ nodeId: 'first', start: 2, end: 6 })
    retain()

    expect(owner.takeCaret()).toBeUndefined()
    expect(owner.takeVisual()).toEqual({ nodeId: 'first', start: 2, end: 6 })

    retain()
    const pending = owner.pendingCaret!
    owner.requestVisual({ nodeId: 'first', start: 3, end: 7 })
    owner.takeVisual()

    expect(pending.revision).not.toBe(owner.currentRevision)
  })

  it('keeps a change command insertion through a compatible mode switch without reviving old focus work', () => {
    const owner = new CaretProjectionState(focus, 'normal')
    const work = owner.captureFocusWork()

    owner.requestCaret({ nodeId: 'first', cursor: 4, refocus: true }, 1)
    owner.changeMode('insert')

    expect(owner.pendingCaret).toMatchObject({ cursor: 4, normal: false, refocus: true, revision: 2 })
    expect(owner.isCurrentFocusWork(work)).toBe(false)

    const pending = owner.pendingCaret
    const current = owner.captureFocusWork()

    owner.changeMode('insert')

    expect(owner.pendingCaret).toBe(pending)
    expect(owner.isCurrentFocusWork(current)).toBe(true)
  })

  it('lets Visual restoration supersede focus and earlier caret work exactly once', () => {
    const owner = new CaretProjectionState(focus, 'visual')

    owner.requestCaret({ nodeId: 'first', cursor: 0 }, 1)
    const pending = owner.pendingCaret!
    const work = owner.captureFocusWork()
    const selection = { nodeId: 'first', start: 1, end: 4 }

    owner.requestVisual(selection)

    expect(owner.takeVisual()).toBe(selection)
    expect(owner.isCurrentFocusWork(work)).toBe(false)
    expect(pending.revision).not.toBe(owner.currentRevision)

    const current = owner.captureFocusWork()

    expect(owner.takeVisual()).toBeUndefined()
    expect(owner.isCurrentFocusWork(current)).toBe(true)
  })

  it('restores a released drag as authority and consumes its new focus token', () => {
    const owner = new CaretProjectionState(focus, 'normal')

    owner.requestCaret({ nodeId: 'first', cursor: 3, restoredCaret: caret, refocus: true }, 4)
    const pending = owner.takeCaret()!
    const work = owner.captureFocusWork()

    owner.restoreDrag(pending.nodeId, pending.restoredCaret!, pending.focusToken)

    expect(owner.authority).toEqual({ nodeId: 'first', caret })
    expect(owner.syncedFocusToken).toBe(4)
    expect(owner.isCurrentFocusWork(work)).toBe(false)
    expect(owner.pendingCaret).toBeUndefined()
  })

  it('rejects work from an earlier focus even when no command has advanced the revision', () => {
    const owner = new CaretProjectionState(focus, 'normal')
    const work = owner.captureFocusWork()

    owner.beginCommit({ ...focus, token: 2 }, 'normal')

    expect(owner.isCurrentFocusWork(work)).toBe(false)

    const current = owner.captureFocusWork()

    owner.beginCommit(undefined, 'normal')

    expect(owner.isCurrentFocusWork(current)).toBe(false)
  })
})
