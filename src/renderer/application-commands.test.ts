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
  it.each(['insert', 'visual-node'] as const)(
    'toggles the selected Tree node and clears an unfinished command without leaving %s mode',
    (mode) => {
      const store = createEditorStoreDouble({ snapshot: treeSnapshot })
      const vim = vimSession(mode)
      vim.commandState.pending = { operator: 'd' }

      toggleSelectedFold(store, vim)

      expect(store.applyFold).toHaveBeenCalledExactlyOnceWith('toggle', 'meet')
      expect(vim.commandState.pending).toBeUndefined()
      expect(vim.mode).toBe(mode)
    },
  )

  // @requirement PRODUCT.md §2.4
  it('toggles the selected node in standard editing, which has no Vim session', () => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })

    toggleSelectedFold(store, undefined)

    expect(store.applyFold).toHaveBeenCalledExactlyOnceWith('toggle', 'meet')
  })
})
