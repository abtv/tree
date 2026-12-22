// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { quitTree, toggleSelectedFold } from './application-commands'
import { createVimCommandState } from './vim-command-state'
import type { VimTextCommandState } from './vim-session-finish'
import { createEditorStoreDouble, type EditorStoreSnapshotInput } from './test/editor-store-double'

const document_ = { roots: [{ id: 'meet', text: 'call Carol now', children: [] }] }
const location = { currentParentId: null, selectedNodeId: 'meet' }
const treeSnapshot: EditorStoreSnapshotInput = {
  status: 'ready',
  document: document_,
  location,
  focus: { nodeId: 'meet', cursor: 0, token: 1 },
}

function vimSession(mode: VimTextCommandState['mode']) {
  const session = {
    mode,
    commandState: createVimCommandState(),
    nodeVisual: { exit: vi.fn(), selection: () => ({ anchorId: 'child', focusId: 'child' }) },
    setMode: vi.fn((next: VimTextCommandState['mode']) => {
      session.mode = next
    }),
  }
  return session
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('quitTree', () => {
  // @requirement PRODUCT.md §20.15
  it('reports a rejected request and resolves', async () => {
    const failure = new Error('Synthetic quit failure')
    vi.stubGlobal('treeApi', { quit: vi.fn(async () => Promise.reject(failure)) })
    const store = createEditorStoreDouble()

    await expect(quitTree(store)).resolves.toBeUndefined()

    expect(store.reportError).toHaveBeenCalledExactlyOnceWith(failure)
  })

  // @requirement PRODUCT.md §9.1
  it('reports nothing when the request is accepted', async () => {
    vi.stubGlobal('treeApi', { quit: vi.fn(async () => undefined) })
    const store = createEditorStoreDouble()

    await quitTree(store)

    expect(window.treeApi.quit).toHaveBeenCalledOnce()
    expect(store.reportError).not.toHaveBeenCalled()
  })
})

describe('toggleSelectedFold', () => {
  // @requirement PRODUCT.md §2.4
  it('toggles the selected Tree node and clears an unfinished command without leaving its mode', () => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })
    const vim = vimSession('insert')
    vim.commandState.pending = { count: '2', motionCount: '' }

    toggleSelectedFold(store, vim)

    expect(store.applyFold).toHaveBeenCalledExactlyOnceWith('toggle', 'meet')
    expect(vim.commandState.pending).toBeUndefined()
    expect(vim.mode).toBe('insert')
  })

  // @requirement PRODUCT.md §2.4
  it('toggles the selected node in standard editing, which has no Vim session', () => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })

    toggleSelectedFold(store, undefined)

    expect(store.applyFold).toHaveBeenCalledExactlyOnceWith('toggle', 'meet')
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    { fold: 'a fold that hides the range', hides: true, currentParentId: null, ends: true },
    { fold: 'a fold that leaves the range displayed', hides: false, currentParentId: null, ends: false },
    { fold: 'the current parent, which has no fold', hides: true, currentParentId: 'meet', ends: false },
  ])('ends whole-node Visual mode only for a fold that hides its range: $fold', ({ hides, currentParentId, ends }) => {
    const store = createEditorStoreDouble({ snapshot: { ...treeSnapshot, location: { ...location, currentParentId } } })
    vi.mocked(store.foldHidesRow).mockReturnValue(hides)
    const vim = vimSession('visual-node')

    toggleSelectedFold(store, vim)

    expect(vim.mode).toBe(ends ? 'normal' : 'visual-node')
    expect(vim.nodeVisual.exit).toHaveBeenCalledTimes(ends ? 1 : 0)
  })
})
