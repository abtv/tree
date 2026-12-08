// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgendaNotebook } from '../application/agenda-notebook'
import {
  quitTree,
  showView,
  toggleKeywordAtCaret,
  toggleSelectedFold,
  toggleView,
  type ViewChange,
} from './application-commands'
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
const agendaSnapshot = (headingSelected: boolean): EditorStoreSnapshotInput => ({
  ...treeSnapshot,
  agendaNotebook: { day: 20_369, headingSelected } as AgendaNotebook,
})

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
    { name: 'standard editing', vim: undefined, normalTarget: 'caret', expected: [6, 12] },
    { name: 'Vim Insert', vim: 'insert', normalTarget: 'caret', expected: [6, 12] },
    { name: 'Vim Replace', vim: 'replace', normalTarget: 'caret', expected: [6, 12] },
    { name: 'Vim Normal for Leader', vim: 'normal', normalTarget: 'caret', expected: [6, 7] },
    { name: 'Vim Normal for the command', vim: 'normal', normalTarget: 'selection', expected: [6, 12] },
  ] as const)('reads the editor selection in $name', ({ vim, normalTarget, expected }) => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })
    focusedEditor(6, 12)

    toggleKeywordAtCaret(store, vim === undefined ? undefined : vimSession(vim), normalTarget)

    expect(store.toggleKeyword).toHaveBeenCalledExactlyOnceWith('meet', ...expected)
  })

  // @requirement PRODUCT.md §20.16.1
  it('marks the character Visual range and returns to Normal mode', () => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })
    focusedEditor(0)
    const vim = vimSession('visual')
    vim.commandState.visualNodeId = 'meet'
    vim.commandState.visualAnchor = 5
    vim.commandState.visualFocus = 9

    toggleKeywordAtCaret(store, vim, 'selection')

    expect(store.toggleKeyword).toHaveBeenCalledExactlyOnceWith('meet', 5, 10)
    expect(vim.mode).toBe('normal')
  })

  // @requirement PRODUCT.md §20.16.1
  it('does nothing without a focused node editor', () => {
    const store = createEditorStoreDouble({ snapshot: treeSnapshot })

    toggleKeywordAtCaret(store, vimSession('normal'), 'caret')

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

  // @requirement PRODUCT.md §23.5
  it.each([
    { headingSelected: true, day: 1, node: 0 },
    { headingSelected: false, day: 0, node: 1 },
  ])('toggles the Agenda day only on its selected heading ($headingSelected)', ({ headingSelected, day, node }) => {
    const store = createEditorStoreDouble({ snapshot: agendaSnapshot(headingSelected) })

    toggleSelectedFold(store, undefined)

    expect(store.toggleNotebookDay).toHaveBeenCalledTimes(day)
    expect(store.applyFold).toHaveBeenCalledTimes(node)
  })
})

describe('showView', () => {
  function viewChange(snapshot: EditorStoreSnapshotInput, overrides: Partial<ViewChange> = {}) {
    const calls: string[] = []
    const store = createEditorStoreDouble({ snapshot })
    const change: ViewChange = {
      store,
      blocked: false,
      leaveHelp: vi.fn(() => calls.push('leave help')),
      prepare: vi.fn(() => {
        calls.push('prepare')
        return undefined
      }),
      tabs: false,
      ...overrides,
    }
    return { store, change, calls }
  }

  // @requirement PRODUCT.md §23.1
  it('does nothing while an image preview or the quit prompt blocks it', () => {
    const { store, change } = viewChange(treeSnapshot, { blocked: true })

    showView('agenda', change)

    expect(change.leaveHelp).not.toHaveBeenCalled()
    expect(store.openAgenda).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.32
  it('leaves the shortcut reference even for the view already shown', () => {
    const { store, change } = viewChange(treeSnapshot)

    showView('tree', change)

    expect(change.leaveHelp).toHaveBeenCalledOnce()
    expect(change.prepare).not.toHaveBeenCalled()
    expect(store.closeAgenda).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §27.3
  it.each([
    { caret: 4, left: 4 },
    { caret: undefined, left: 0 },
  ])('changes the workspace tab on desktop and leaves the tab at caret $left', ({ caret, left }) => {
    const { store, change, calls } = viewChange(treeSnapshot, {
      tabs: true,
      prepare: () => {
        calls.push('prepare')
        return caret
      },
    })

    showView('agenda', change)

    expect(calls).toEqual(['leave help', 'prepare'])
    expect(store.showAgendaTab).toHaveBeenCalledExactlyOnceWith(left)
    expect(store.openAgenda).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §23.1
  it('opens Agenda in place in the browser at the caret that the preparation read', () => {
    const { store, change, calls } = viewChange(treeSnapshot, {
      prepare: () => {
        calls.push('prepare')
        return 3
      },
    })

    showView('agenda', change)

    expect(calls).toEqual(['leave help', 'prepare'])
    expect(store.openAgenda).toHaveBeenCalledExactlyOnceWith(3)
    expect(store.showAgendaTab).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §23.1
  it('closes Agenda in place in the browser', () => {
    const { store, change, calls } = viewChange(agendaSnapshot(false))

    showView('tree', change)

    expect(calls).toEqual(['leave help', 'prepare'])
    expect(store.closeAgenda).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.2.32
  it.each([
    { from: 'Tree', snapshot: treeSnapshot, opens: 'showAgendaTab' },
    { from: 'Agenda', snapshot: agendaSnapshot(true), opens: 'showTreeTab' },
  ] as const)('switches from $from to the other view', ({ snapshot, opens }) => {
    const { store, change } = viewChange(snapshot, { tabs: true })

    toggleView(change)

    expect(store[opens]).toHaveBeenCalledExactlyOnceWith(0)
  })
})
