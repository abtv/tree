import { describe, expect, it } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { Document, TreeNode } from '../domain/document'
import type { ReadySnapshot } from './editor-runtime-state'

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })

function services(initial: Document): EditorServices {
  return {
    load: async () => ({
      version: 7,
      document: initial,
      location: { currentParentId: null, selectedNodeId: initial.roots[0]!.id },
      view: { expandedIds: [] },
    }),
    save: async () => undefined,
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
}

async function setup(initial: Document): Promise<EditorStore> {
  const store = new EditorStore(services(initial), () => 'new')
  await store.initialize()
  return store
}

const ready = (store: EditorStore): ReadySnapshot => store.getSnapshot() as ReadySnapshot

describe('marking keywords', () => {
  // @requirement PRODUCT.md §20.16.1
  it('marks the word under a caret, removes it from the same word, and undoes each change', async () => {
    const store = await setup({ roots: [node('a', 'call Carol now')] })

    expect(store.toggleKeyword('a', 6, 7)).toEqual({ keyword: 'Carol', added: true })
    expect(ready(store).document.keywords).toEqual(['Carol'])

    expect(store.toggleKeyword('a', 9, 10)).toEqual({ keyword: 'Carol', added: false })
    expect(ready(store).document.keywords).toBeUndefined()

    store.undo()

    expect(ready(store).document.keywords).toEqual(['Carol'])

    store.undo()

    expect(ready(store).document.keywords).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.1
  it('marks a selection extended to whole words and ignores text without a word', async () => {
    const store = await setup({ roots: [node('a', 'meet Top   Bob -- soon')] })

    expect(store.toggleKeyword('a', 6, 13)).toEqual({ keyword: 'Top Bob', added: true })
    expect(ready(store).document.keywords).toEqual(['Top Bob'])
    const marked = ready(store).document

    expect(store.toggleKeyword('a', 15, 16)).toBeUndefined()
    expect(ready(store).document).toBe(marked)
  })

  // @requirement PRODUCT.md §20.16.1
  it('marks one word of a phrase keyword as its own keyword and removes the phrase when all of it is selected', async () => {
    const store = await setup({ roots: [node('a', 'meet Top Bob soon')], keywords: ['Top Bob'] })

    expect(store.toggleKeyword('a', 12, 12)).toEqual({ keyword: 'Bob', added: true })
    expect(ready(store).document.keywords).toEqual(['Top Bob', 'Bob'])

    expect(store.toggleKeyword('a', 5, 12)).toEqual({ keyword: 'Top Bob', added: false })
    expect(ready(store).document.keywords).toEqual(['Bob'])
  })

  // @requirement PRODUCT.md §20.16.1
  it('removes a keyword under a selection of one whole character, also outside the BMP or decomposed', async () => {
    // The Deseret letter takes two UTF-16 code units, the decomposed `é` a letter and a combining accent.
    const deseret = String.fromCodePoint(0x10400)
    const decomposed = `Cafe${String.fromCodePoint(0x301)}`
    const store = await setup({
      roots: [node('a', `${deseret} team`), node('b', `${decomposed} open`)],
      keywords: [deseret, 'Café'],
    })

    expect(store.toggleKeyword('a', 0, 2)).toEqual({ keyword: deseret, added: false })
    expect(ready(store).document.keywords).toEqual(['Café'])

    expect(store.toggleKeyword('b', 3, 5)).toEqual({ keyword: 'Café', added: false })
    expect(ready(store).document.keywords).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.1
  it('removes a keyword that case folding matches and reports its stored spelling', async () => {
    const store = await setup({ roots: [node('a', 'ς end'), node('b', 'ALEX later')], keywords: ['σ', 'Alex'] })

    expect(store.toggleKeyword('a', 0, 0)).toEqual({ keyword: 'σ', added: false })
    expect(store.toggleKeyword('b', 2, 2)).toEqual({ keyword: 'Alex', added: false })
    expect(ready(store).document.keywords).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.1
  it('adds a longer selection as a new phrase after the existing keywords', async () => {
    const store = await setup({ roots: [node('b', 'Alex later')], keywords: ['Alex'] })

    expect(store.toggleKeyword('b', 0, 7)).toEqual({ keyword: 'Alex later', added: true })

    expect(ready(store).document.keywords).toEqual(['Alex', 'Alex later'])
    expect(store.keywords()).toEqual(['Alex', 'Alex later'])
  })

  // @requirement PRODUCT.md §20.16.1
  it('marks the word that a pending edit shows, such as a Vim Replace draft, after finishing the edit', async () => {
    const store = await setup({ roots: [node('a', 'cat')], keywords: ['cat'] })
    let pending = true
    store.registerPendingEditFinisher(() => {
      if (!pending) return false
      pending = false
      store.editText('a', 'dog')
      return true
    })

    expect(store.toggleKeyword('a', 0, 0)).toEqual({ keyword: 'dog', added: true })

    expect(ready(store).document.roots[0]!.text).toBe('dog')
    expect(ready(store).document.keywords).toEqual(['cat', 'dog'])
  })

  // @requirement PRODUCT.md §20.16.1
  it('changes nothing before the notes are loaded, for a missing node or at a caret outside a word', async () => {
    const initial = { roots: [node('a', 'Alex  ')], keywords: ['Alex'] }
    const store = new EditorStore(services(initial), () => 'new')

    expect(store.keywords()).toEqual([])
    expect(store.toggleKeyword('a', 0, 0)).toBeUndefined()

    await store.initialize()
    const loaded = ready(store).document

    expect(store.keywords()).toEqual(['Alex'])
    expect(store.toggleKeyword('missing', 0, 0)).toBeUndefined()
    expect(store.toggleKeyword('a', 6, 6)).toBeUndefined()
    expect(ready(store).document).toBe(loaded)
  })
})

// @requirement PRODUCT.md §2.4
it('reports that a Tree fold hides a row only for a displayed row inside the open fold', async () => {
  const store = await setup({
    roots: [node('top', 'top', [node('child', 'child')]), node('side', 'side', [node('nested', 'nested')])],
  })

  expect(store.foldHidesRow('top', 'child')).toBe(false)

  store.toggleExpansion('top')

  expect(store.foldHidesRow('top', 'child')).toBe(true)
  expect(store.foldHidesRow('top', 'side')).toBe(false)
  expect(store.foldHidesRow('top', 'nested')).toBe(false)
  expect(store.foldHidesRow('top', 'missing')).toBe(false)
})
