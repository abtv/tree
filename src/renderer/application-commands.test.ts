// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { quitTree, toggleKeywordAtCaret, toggleSelectedFold } from './application-commands'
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

function vimSession(mode: VimTextCommandState['mode']): VimTextCommandState {
  const session: VimTextCommandState = {
    mode,
    commandState: createVimCommandState(),
    setMode: vi.fn((next) => {
      session.mode = next
    }),
  }
  return session
}

function focusedEditor(start: number, end = start): HTMLTextAreaElement {
  const editor = document.createElement('textarea')
  editor.className = 'node-input'
  editor.value = 'call Carol now'
  document.body.append(editor)
  editor.focus()
  editor.setSelectionRange(start, end)
  return editor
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

describe('toggleKeywordAtCaret', () => {
  // @requirement PRODUCT.md §20.16.1
  it.each([
    { name: 'standard editing', vim: undefined, selection: [6, 12] },
    { name: 'Vim Insert', vim: 'insert', selection: [6, 12] },
    { name: 'Vim Replace', vim: 'replace', selection: [6, 12] },
    { name: 'Vim Normal with a kept selection', vim: 'normal', selection: [6, 12] },
    { name: 'Vim Normal with the block caret', vim: 'normal', selection: [6, 7] },
    { name: 'Vim Normal with a collapsed caret', vim: 'normal', selection: [10, 10] },
  ] as const)('reads the editor selection in $name', ({ vim, selection: [start, end] }) => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })
    focusedEditor(start, end)

    toggleKeywordAtCaret(store, vim === undefined ? undefined : vimSession(vim))

    expect(store.toggleKeyword).toHaveBeenCalledExactlyOnceWith('meet', start, end)
  })

  // @requirement PRODUCT.md §20.16.1
  it('marks the character Visual range and returns to Normal mode', () => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })
    focusedEditor(0)
    const vim = vimSession('visual')
    vim.commandState.visualNodeId = 'meet'
    vim.commandState.visualAnchor = 5
    vim.commandState.visualFocus = 9

    toggleKeywordAtCaret(store, vim)

    expect(store.toggleKeyword).toHaveBeenCalledExactlyOnceWith('meet', 5, 10)
    expect(vim.mode).toBe('normal')
  })

  // @requirement PRODUCT.md §20.16.1
  it.each([
    { result: { keyword: 'Carol', added: true }, message: 'Added keyword “Carol”.' },
    { result: { keyword: 'Carol now', added: false }, message: 'Removed keyword “Carol now”.' },
    { result: undefined, message: undefined },
  ])('returns the status message $message for the toggle result', ({ result, message }) => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })
    vi.mocked(store.toggleKeyword).mockReturnValue(result)
    focusedEditor(6)

    const shown = toggleKeywordAtCaret(store, undefined)

    expect(shown).toBe(message)
  })

  // @requirement PRODUCT.md §20.16.1
  it('does nothing without a focused node editor', () => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })

    toggleKeywordAtCaret(store, vimSession('normal'))

    expect(store.toggleKeyword).not.toHaveBeenCalled()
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
})
