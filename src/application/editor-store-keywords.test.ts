import { describe, expect, it } from 'vitest'
import { EditorStore, type ClipboardValue, type EditorServices } from './editor-store'
import type { Document, PersistedEditorState, TreeNode } from '../domain/document'
import type { ReadySnapshot } from './editor-runtime-state'
import { HISTORY_LIMIT } from './editor-history'

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })

/**
 * Tree project
 *   Alex needs Vim
 *   other
 * Telegram
 *   team
 *     alex reviews
 * Notes (child: alex later)
 */
const document: Document = {
  roots: [
    node('tree', 'Tree project', [node('vim', 'Alex needs Vim'), node('other', 'other')]),
    node('telegram', 'Telegram', [node('team', 'team', [node('reviews', 'alex reviews')])]),
    node('notes', 'Notes', [node('later', 'alex later')]),
  ],
  keywords: ['Alex', 'Bob'],
}

async function setup(
  initial: Document = document,
  clipboardText = '',
): Promise<{ store: EditorStore; saves: PersistedEditorState[] }> {
  const saves: PersistedEditorState[] = []
  let ids = 0
  const services: EditorServices = {
    load: async () => ({
      version: 7,
      document: initial,
      location:
        initial === document
          ? { currentParentId: 'tree', selectedNodeId: 'other' }
          : { currentParentId: null, selectedNodeId: initial.roots[0]!.id },
      view: { expandedIds: [] },
    }),
    save: async (state) => {
      saves.push(JSON.parse(JSON.stringify(state)) as PersistedEditorState)
    },
    readClipboard: async () => ({ kind: 'text', text: clipboardText }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
  const store = new EditorStore(services, () => `new-${ids++}`)
  await store.initialize()
  return { store, saves }
}

const ready = (store: EditorStore): ReadySnapshot => store.getSnapshot() as ReadySnapshot
const rows = (store: EditorStore): [string, string | undefined][] =>
  store.getVisibleRows().map((row) => [row.node.id, row.pathLabel])
const textOf = (store: EditorStore, id: string): string | undefined => {
  const stack = [...ready(store).document.roots]
  while (stack.length > 0) {
    const next = stack.pop()!
    if (next.id === id) return next.text
    stack.push(...next.children)
  }
  return undefined
}

describe('marking keywords', () => {
  // @requirement PRODUCT.md §20.16.1
  it('marks the word under a caret, removes it on an occurrence, and undoes each change', async () => {
    const { store } = await setup({ roots: [node('a', 'call Carol now')] })

    expect(store.toggleKeyword('a', 6, 7)).toBe(true)
    expect(ready(store).document.keywords).toEqual(['Carol'])
    expect(store.keywordRanges('a', 'call Carol now')).toEqual([{ start: 5, end: 10, key: 'carol' }])

    expect(store.toggleKeyword('a', 9, 10)).toBe(true)
    expect(ready(store).document.keywords).toBeUndefined()

    store.undo()

    expect(ready(store).document.keywords).toEqual(['Carol'])

    store.undo()

    expect(ready(store).document.keywords).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.1
  it('marks a selection extended to whole words and ignores text without a word', async () => {
    const { store } = await setup({ roots: [node('a', 'meet Top   Bob -- soon')] })

    expect(store.toggleKeyword('a', 6, 13)).toBe(true)
    expect(ready(store).document.keywords).toEqual(['Top Bob'])
    expect(store.toggleKeyword('a', 15, 16)).toBe(false)
    expect(store.keywordOccurrence('a', 12)).toBe('top bob')
  })

  // @requirement PRODUCT.md §20.16.1
  it('removes a phrase keyword from a collapsed caret at the end of its occurrence', async () => {
    const { store } = await setup({ roots: [node('a', 'meet Top Bob soon')], keywords: ['Top Bob'] })

    expect(store.toggleKeyword('a', 12, 12)).toBe(true)

    expect(ready(store).document.keywords).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.1
  it('removes the keyword under a selection of one whole character, also outside the BMP or decomposed', async () => {
    // The Deseret letter takes two UTF-16 code units, the decomposed `é` a letter and a combining accent.
    const deseret = String.fromCodePoint(0x10400)
    const decomposed = `Cafe${String.fromCodePoint(0x301)}`
    const { store } = await setup({
      roots: [node('a', `${deseret} team`), node('b', `${decomposed} open`)],
      keywords: [`${deseret} team`, 'Café'],
    })

    expect(store.toggleKeyword('a', 0, 2)).toBe(true)
    expect(ready(store).document.keywords).toEqual(['Café'])

    expect(store.toggleKeyword('b', 3, 5)).toBe(true)
    expect(ready(store).document.keywords).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.1
  it('removes a phrase on its final selected character but marks a longer selection as a new phrase', async () => {
    const { store } = await setup({
      roots: [node('a', 'Alpha Beta'), node('b', 'Alex later')],
      keywords: ['Alpha Beta', 'Alex'],
    })

    expect(store.toggleKeyword('a', 10, 9)).toBe(true)
    expect(ready(store).document.keywords).toEqual(['Alex'])

    expect(store.toggleKeyword('b', 0, 7)).toBe(true)
    expect(ready(store).document.keywords).toEqual(['Alex', 'Alex later'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('opens and removes a keyword from an occurrence that case folding matches', async () => {
    const { store } = await setup({ roots: [node('a', 'ς end')], keywords: ['σ'] })

    expect(store.openKeyword(store.keywordOccurrence('a', 0)!)).toBe(true)
    expect(ready(store).keywordView?.label).toBe('σ')

    store.leave()

    expect(store.toggleKeyword('a', 0, 0)).toBe(true)
    expect(ready(store).document.keywords).toBeUndefined()
  })
})

describe('keyword occurrences in a Search path', () => {
  // @requirement PRODUCT.md §20.16.2
  it('takes each ancestor occurrence outside its links and places it in the compact path', async () => {
    const { store } = await setup({
      roots: [
        {
          ...node('linked', 'See https://example.com/Launch now, Launch later', [
            node('plan', '  Launch\n\n  plan  ', [node('leaf', 'x')]),
          ]),
          links: [{ start: 4, end: 30, url: 'https://example.com/Launch' }],
        },
      ],
      keywords: ['Launch', 'Launch plan'],
    })

    const ranges = store.pathKeywordRanges('plan', 'See https://example.com/Launch now, Launch later › Launch plan')

    expect(ranges).toEqual([
      { start: 36, end: 42, key: 'launch' },
      { start: 51, end: 62, key: 'launch plan' },
    ])
  })

  // @requirement PRODUCT.md §20.16.2
  it('leaves out an occurrence the label cuts off and returns none for a stale or missing path', async () => {
    const { store } = await setup({
      roots: [node('long', `${'a'.repeat(156)} Launch`, [node('leaf', 'x')]), node('root', 'Launch')],
      keywords: ['Launch', 'Lau'],
    })

    expect(store.pathKeywordRanges('long', `${'a'.repeat(156)} Lau`)).toEqual([])
    expect(store.pathKeywordRanges('root', 'Launch')).toEqual([{ start: 0, end: 6, key: 'launch' }])
    expect(store.pathKeywordRanges('root', 'Renamed')).toEqual([])
    expect(store.pathKeywordRanges('missing', 'Launch')).toEqual([])
    expect(store.pathKeywordRanges(undefined, 'Launch')).toEqual([])
  })
})

// @requirement PRODUCT.md §20.16.2
it('does not apply keyword offsets to stale or substitute text in a Search result', async () => {
  const { store } = await setup()

  expect(store.keywordRanges('vim', 'Alex needs Vim')).toEqual([{ start: 0, end: 4, key: 'alex' }])
  expect(store.keywordRanges('vim', 'Image')).toEqual([])
  expect(store.keywordRanges('vanished', 'Alex needs Vim')).toEqual([])
})

it('finds no keyword before the notes are loaded, for a missing node or at a caret outside an occurrence', async () => {
  const services: EditorServices = {
    load: async () => ({
      version: 7,
      document,
      location: { currentParentId: null, selectedNodeId: 'tree' },
      view: { expandedIds: [] },
    }),
    save: async () => undefined,
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
  const store = new EditorStore(services, () => 'new')

  expect(store.keywordRanges('vim', 'Alex needs Vim')).toEqual([])
  expect(store.pathKeywordRanges('vim', 'Tree project › Alex needs Vim')).toEqual([])
  expect(store.keywordOccurrence('vim', 0)).toBeUndefined()

  await store.initialize()

  expect(store.pathKeywordRanges('vim', 'Tree project › Alex needs Vim')).toEqual([{ start: 15, end: 19, key: 'alex' }])
  expect(store.keywordOccurrence('vim', 0)).toBe('alex')
  expect(store.keywordOccurrence('vim', 8)).toBeUndefined()
  expect(store.keywordOccurrence('missing', 0)).toBeUndefined()
  const loaded = ready(store).document

  expect(store.toggleKeywordPhrase('   ')).toBe(false)
  expect(ready(store).document).toBe(loaded)
})

// @requirement PRODUCT.md §2.4
it('reports that a Tree fold hides a row only for a displayed row inside the open fold', async () => {
  const { store } = await setup({ roots: [node('top', 'top', [node('child', 'child')]), node('side', 'side')] })

  expect(store.foldHidesRow('top', 'child')).toBe(false)

  store.toggleExpansion('top')

  expect(store.foldHidesRow('top', 'child')).toBe(true)
  expect(store.foldHidesRow('top', 'side')).toBe(false)
  expect(store.foldHidesRow('top', 'missing')).toBe(false)
})

// @requirement PRODUCT.md §20.16.4
it('moves the selection to a keyword row whose fold hides the selected child', async () => {
  const { store } = await setup({
    roots: [node('top', 'Alex top', [node('plain', 'plain')]), node('side', 'side')],
    keywords: ['Alex'],
  })
  store.openKeyword('alex')
  store.toggleExpansion('top')
  store.selectNode('plain', 3)

  store.toggleExpansion('top')

  expect(rows(store).map(([id]) => id)).toEqual(['top'])
  expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'top' })
  expect(ready(store).focus).toMatchObject({ nodeId: 'top', cursor: 0 })
})

describe('the keyword view', () => {
  // @requirement PRODUCT.md §20.2.32
  it.each(['keyword', 'agenda'] as const)(
    'returns from %s to the original caret when already at the root',
    async (view) => {
      const { store } = await setup({ roots: [node('one', 'Origin'), node('two', 'Call Alex')], keywords: ['Alex'] })
      const original = ready(store)
      if (view === 'keyword') store.openKeyword('alex', 3)
      else store.openAgenda(3)

      store.navigateToRoot()

      const state = ready(store)
      expect(state.location).toEqual(original.location)
      expect(state.focus).toMatchObject({ nodeId: 'one', cursor: 3 })
      expect(state.agendaNotebook).toBeUndefined()
      expect(state.keywordView).toBeUndefined()
      expect(state.document).toBe(original.document)
      store.navigateToRoot()
      expect(ready(store)).toBe(state)
    },
  )

  // @requirement PRODUCT.md §20.16.4
  it('lists every node containing the keyword with shared path headings and selects the first row', async () => {
    const { store } = await setup()

    expect(store.openKeyword('alex')).toBe(true)
    expect(ready(store).keywordView).toMatchObject({ label: 'Alex', headingSelected: false })
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'vim' })
    expect(rows(store)).toEqual([
      ['vim', 'Tree project'],
      ['reviews', 'Telegram › team'],
      ['later', 'Notes'],
    ])
  })

  // @requirement PRODUCT.md §20.16.4
  it('keeps the caret at the start of the first keyword row instead of selecting its hidden parent', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    const before = ready(store)

    const moved = store.moveHorizontal('left', 0)

    expect(moved).toBe(false)
    expect(ready(store)).toBe(before)
    expect(ready(store).location.selectedNodeId).toBe('vim')
    expect(ready(store).focus).toMatchObject({ nodeId: 'vim', cursor: 0 })
  })

  // @requirement PRODUCT.md §20.16.4
  it('opens a keyword without occurrences with only its heading selected', async () => {
    const { store } = await setup()

    expect(store.openKeyword('bob')).toBe(true)
    expect(ready(store).keywordView?.headingSelected).toBe(true)
    expect(rows(store)).toEqual([])
    expect(store.openKeyword('nobody')).toBe(false)
  })

  // @requirement PRODUCT.md §20.16.4
  it('creates a top-level node that mentions the keyword from its heading', async () => {
    const { store } = await setup()
    store.openKeyword('bob')

    expect(store.createFromKeywordHeading()).toBe(true)

    const state = ready(store)
    expect(state.document.roots.at(-1)).toEqual({ id: 'new-0', text: 'Bob ', children: [] })
    expect(state.focus).toMatchObject({ nodeId: 'new-0', cursor: 4 })
    expect(state.keywordView?.headingSelected).toBe(false)
    expect(rows(store)).toEqual([['new-0', undefined]])
  })

  // @requirement PRODUCT.md §20.16.4
  it('creates a row sibling in its real parent, keeps it listed and keeps an edited row listed', async () => {
    const { store } = await setup()
    store.openKeyword('alex')

    expect(store.createSibling('after')).toBe(true)
    store.editText('vim', 'needs Vim')

    expect(ready(store).document.roots[0]!.children.map(({ id }) => id)).toEqual(['vim', 'new-0', 'other'])
    expect(rows(store)).toEqual([
      ['vim', 'Tree project'],
      ['new-0', undefined],
      ['reviews', 'Telegram › team'],
      ['later', 'Notes'],
    ])
  })

  // @requirement PRODUCT.md §20.16.4
  it('keeps a node created under an expanded row listed after that row folds', async () => {
    const { store } = await setup({
      roots: [node('top', 'Alex top', [node('child', 'Alex child')])],
      keywords: ['Alex'],
    })
    store.openKeyword('alex')
    store.toggleExpansion('top')
    store.selectNode('child', 0)
    store.createSibling('after')
    store.editText('new-0', 'created sibling')
    store.endTextSession()

    store.toggleExpansion('top')

    expect(rows(store)).toEqual([
      ['top', undefined],
      ['child', 'Alex top'],
      ['new-0', undefined],
    ])
  })

  // @requirement PRODUCT.md §20.16.4
  it('hides a descendant row only when the view folds collapse it and the view does not list it', async () => {
    const { store } = await setup({
      roots: [node('top', 'Alex top', [node('listed', 'Alex listed'), node('plain', 'plain')])],
      keywords: ['Alex'],
    })
    store.openKeyword('alex')

    // The view's own fold is closed although Tree's may differ, so toggling it expands and hides nothing.
    expect(store.foldHidesRow('top', 'listed')).toBe(false)
    expect(store.foldHidesRow('top', 'plain')).toBe(false)

    store.toggleExpansion('top')

    expect(store.foldHidesRow('top', 'listed')).toBe(false)
    expect(store.foldHidesRow('top', 'plain')).toBe(true)
    expect(store.foldHidesRow('top', 'top')).toBe(false)
  })

  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §22.1
  it('forgets deleted rows once no undo state can restore them and keeps those it can', async () => {
    const { store } = await setup({ roots: [node('alex', 'Alex')], keywords: ['Alex'] })
    store.openKeyword('alex')

    for (let cycle = 0; cycle < HISTORY_LIMIT; cycle += 1) {
      store.selectNode('alex', 0)
      store.createSibling('after')
      store.deleteSelected()
    }

    // A cycle adds two history entries, so history can restore at most half of HISTORY_LIMIT deleted rows.
    expect(ready(store).keywordView!.members.size).toBeLessThanOrEqual(1 + HISTORY_LIMIT / 2)
    store.undo()
    expect(rows(store).map(([id]) => id)).toEqual(['alex', `new-${HISTORY_LIMIT - 1}`])
  })

  // @requirement PRODUCT.md §20.16.4
  it('creates a first child of an expanded row with children under the view folds, as Tree does', async () => {
    const { store } = await setup({
      roots: [node('top', 'Alex top', [node('child', 'child')])],
      keywords: ['Alex'],
    })
    store.openKeyword('alex')
    store.toggleExpansion('top')

    store.createSibling('after')

    expect(ready(store).document.roots[0]!.children.map(({ id }) => id)).toEqual(['new-0', 'child'])
    store.toggleExpansion('top')
    expect(rows(store).map(([id]) => id)).toEqual(['top', 'new-0'])
  })

  // @requirement PRODUCT.md §20.16.4
  it.each(['o', 'Enter', 'a repeated o'] as const)(
    'creates a sibling with %s on an empty last child of a row instead of moving it out',
    async (command) => {
      const { store } = await setup({
        roots: [node('tree', 'Tree', [node('row', 'alex row', [node('empty', '')])])],
        keywords: ['Alex'],
      })
      store.openKeyword('alex')
      store.toggleExpansion('row')
      store.selectNode('empty', 0)

      if (command === 'o') store.createSibling('after')
      else if (command === 'Enter') store.createSiblingOrFirstChild(0)
      else store.createSiblingWithText('after', 'again')

      const row = ready(store).document.roots[0]!.children
      expect(row.map(({ id }) => id)).toEqual(['row'])
      expect(row[0]!.children.map(({ id }) => id)).toEqual(['empty', 'new-0'])
      expect(store.getVisibleRows().map((visible) => visible.node.id)).toEqual(['row', 'empty', 'new-0'])
      expect(ready(store).location.selectedNodeId).toBe('new-0')
    },
  )

  // @requirement PRODUCT.md §20.16.4
  it('moves the selection after a deletion to the next row, the previous row, then the heading', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    store.selectNode('reviews', 0)

    store.deleteSelected()

    expect(ready(store).location.selectedNodeId).toBe('later')

    store.deleteSelected()

    expect(ready(store).location.selectedNodeId).toBe('vim')

    store.deleteSelected()

    expect(ready(store).keywordView?.headingSelected).toBe(true)
  })

  // @requirement PRODUCT.md §20.16.4
  it('ignores commands that change real parents or merge nodes', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    store.selectNode('reviews', 0)
    const before = ready(store)

    expect(store.shiftNodeVisual('out', 'reviews', 'reviews')).toBe(false)
    expect(store.joinNodes({ count: 2 })).toBe(false)
    expect(store.backspaceAtStart(0)).toBe(false)
    expect(store.moveNodeToParent('reviews', null, 0)).toBe(false)
    store.moveNodeTo('reviews', 0)

    expect(ready(store).document).toBe(before.document)
  })

  // @requirement PRODUCT.md §20.16.4
  it('keeps its own folds, which neither change nor save Tree folds', async () => {
    const { store, saves } = await setup()
    store.openKeyword('alex')
    const treeExpansion = ready(store).expansion

    store.toggleExpansion('vim')
    store.toggleExpansion('later')

    expect(ready(store).expansion).toBe(treeExpansion)
    expect(store.getVisibleRows().map((row) => row.node.id)).toEqual(['vim', 'reviews', 'later'])

    store.toggleExpansion('reviews')
    store.applyFold('open-all')
    await store.flushPersistence()

    // View folds are not a persisted change, so no save is even requested.
    expect(ready(store).expansion).toBe(treeExpansion)
    expect(saves).toEqual([])
  })

  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §16.1
  it('requests no save when its selection changes or it scrolls', async () => {
    const { store, saves } = await setup()
    store.openKeyword('alex')
    await store.flushPersistence()
    const before = saves.length

    store.selectNode('reviews', 2)
    store.moveSelection('down', 0)
    store.noteViewportChange()
    store.selectKeywordHeading()
    store.selectFirstKeywordRow()
    await store.flushPersistence()

    // A save records the Tree origin and the last Tree row position, neither of which changed.
    expect(ready(store).location.selectedNodeId).toBe('vim')
    expect(saves).toHaveLength(before)
  })

  // @requirement PRODUCT.md §20.16.4
  it('applies global and row fold commands only to the keyword view', async () => {
    const { store } = await setup({
      roots: [node('other', 'Alex here'), node('root', 'Alex', [node('branch', 'Branch', [node('leaf', 'Leaf')])])],
      keywords: ['Alex'],
    })
    store.openKeyword('alex')
    const treeExpansion = ready(store).expansion
    const visible = () => rows(store).map(([id]) => id)

    store.applyFold('open-all')
    expect(visible()).toEqual(['other', 'root', 'branch', 'leaf'])

    store.applyFold('close-recursive', 'root')
    expect(visible()).toEqual(['other', 'root'])

    store.applyFold('open', 'root')
    expect(visible()).toEqual(['other', 'root', 'branch'])

    store.applyFold('open-all')
    store.selectNode('leaf', 2)
    store.applyFold('close-all')

    expect(visible()).toEqual(['other', 'root'])
    expect(ready(store).focus).toMatchObject({ nodeId: 'root', cursor: 0 })
    expect(ready(store).expansion).toBe(treeExpansion)

    // A row fold command without a row changes nothing.
    const settled = store.getSnapshot()
    store.applyFold('open')

    expect(store.getSnapshot()).toBe(settled)
  })

  // @requirement PRODUCT.md §20.16.4
  it('keeps the selection on a child that still shows as its own row after its parent folds', async () => {
    const { store } = await setup({
      roots: [node('parent', 'Alex parent', [node('child', 'child'), node('other', 'other')])],
      keywords: ['Alex'],
    })
    store.openKeyword('alex')
    store.toggleExpansion('parent')
    store.selectNode('child', 0)
    // The child gains the keyword, so it is listed in its own right from now on.
    store.editText('child', 'child alex')
    store.endTextSession()

    store.toggleExpansion('parent')

    expect(rows(store).map(([id]) => id)).toEqual(['parent', 'child'])
    expect(ready(store).location.selectedNodeId).toBe('child')

    store.toggleExpansion('parent')
    store.applyFold('close-all')

    expect(ready(store).location.selectedNodeId).toBe('child')

    store.toggleExpansion('parent')
    store.selectNode('other', 0)
    store.applyFold('close-all')

    // A child that no fold shows any more still moves the selection to its listed row.
    expect(rows(store).map(([id]) => id)).toEqual(['parent', 'child'])
    expect(ready(store).location.selectedNodeId).toBe('parent')
  })

  // @requirement PRODUCT.md §20.16.4
  it('moves between the heading and the first row', async () => {
    const { store } = await setup()
    store.openKeyword('alex')

    store.moveSelection('up', 0)

    expect(ready(store).keywordView?.headingSelected).toBe(true)

    store.moveSelection('down', 0)

    expect(ready(store).keywordView?.headingSelected).toBe(false)
    expect(ready(store).location.selectedNodeId).toBe('vim')

    store.moveSelectionBoundary('first', 0)

    expect(ready(store).keywordView?.headingSelected).toBe(true)

    // Nothing stands above the heading.
    const atHeading = store.getSnapshot()
    store.moveSelection('up', 0)

    expect(store.getSnapshot()).toBe(atHeading)

    store.moveSelectionBoundary('last', 0)
    expect(ready(store).location.selectedNodeId).toBe('later')

    store.moveSelectionBoundary('last', 0, 2)
    expect(ready(store).location.selectedNodeId).toBe('reviews')

    store.moveSelection('up', 0)
    expect(ready(store).keywordView?.headingSelected).toBe(false)
    expect(ready(store).location.selectedNodeId).toBe('vim')

    store.moveSelection('down', 0)
    expect(ready(store).location.selectedNodeId).toBe('reviews')
  })

  // @requirement PRODUCT.md §20.16.4
  it('starts a new undo step when the same row is edited from a keyword view', async () => {
    const { store } = await setup()
    store.selectNode('vim', 0)
    store.editText('vim', 'Alex needs Vim today')

    expect(store.openKeyword('alex')).toBe(true)
    expect(ready(store).location.selectedNodeId).toBe('vim')
    store.editText('vim', 'Alex needs Vim tomorrow')
    store.undo()

    expect(textOf(store, 'vim')).toBe('Alex needs Vim today')
    store.undo()
    expect(textOf(store, 'vim')).toBe('Alex needs Vim')
  })

  // @requirement PRODUCT.md §20.16.4
  it('stays open through Undo and Redo and keeps the heading after removing the keyword there', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    store.editText('vim', 'Alex needs Vim now')
    store.endTextSession()

    store.undo()

    expect(ready(store).keywordView).toBeDefined()
    expect(textOf(store, 'vim')).toBe('Alex needs Vim')

    store.redo()

    expect(ready(store).keywordView).toBeDefined()

    store.selectKeywordHeading()
    expect(store.toggleKeywordPhrase('Alex')).toBe(true)

    expect(ready(store).document.keywords).toEqual(['Bob'])
    expect(ready(store).keywordView?.headingSelected).toBe(true)
    expect(rows(store).map(([id]) => id)).toEqual(['vim', 'reviews', 'later'])
  })

  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §16.1
  it.each(['Tree', 'Agenda'])('keeps the last Tree row measurement when opening keywords from %s', async (from) => {
    const { store, saves } = await setup()
    let measured = 120
    store.registerSelectedRowTopReader(() => measured)
    store.noteViewportChange()
    if (from === 'Agenda') {
      store.openAgenda()
      measured = 35
    }

    store.openKeyword('alex')
    measured = 70
    store.openKeyword('bob')
    await store.flushPersistence()

    expect(saves).toHaveLength(1)
    expect(saves[0]?.view?.selectedRowTop).toBe(120)
    expect(saves[0]?.location).toEqual({ currentParentId: 'tree', selectedNodeId: 'other' })
  })

  // @requirement PRODUCT.md §20.16.4
  it('returns to its origin with the caret and saves the origin while it is open', async () => {
    const { store, saves } = await setup()
    store.selectNode('other', 3)
    store.openKeyword('alex')
    await store.flushPersistence()

    expect(saves.at(-1)?.location).toEqual({ currentParentId: 'tree', selectedNodeId: 'other' })

    store.leave()

    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).location).toEqual({ currentParentId: 'tree', selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 3 })
  })

  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §23.1
  it('returns from Agenda opened in the view to the view origin, as Ctrl+O would', async () => {
    const { store, saves } = await setup()
    store.selectNode('other', 3)
    store.openKeyword('alex')
    store.selectNode('reviews', 2)

    store.openAgenda(2)

    expect(ready(store).keywordView).toBeUndefined()

    await store.flushPersistence()

    expect(saves.at(-1)?.location).toEqual({ currentParentId: 'tree', selectedNodeId: 'other' })

    store.closeAgenda()

    expect(ready(store).location).toEqual({ currentParentId: 'tree', selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 3 })
  })

  // @requirement PRODUCT.md §20.16.4
  it('returns from Agenda to the view selection at the root level once the origin node is deleted', async () => {
    const { store } = await setup({
      roots: [node('origin', 'Alex origin'), node('next', 'alex next')],
      keywords: ['Alex'],
    })
    store.openKeyword('alex')
    store.deleteSelected()

    store.openAgenda()
    store.closeAgenda()

    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'next' })
  })

  // @requirement PRODUCT.md §20.16.4
  it('saves the view selection at the root level once the origin node is deleted', async () => {
    const { store, saves } = await setup({
      roots: [node('origin', 'Alex origin'), node('next', 'alex next')],
      keywords: ['Alex'],
    })
    store.openKeyword('alex')
    store.deleteSelected()
    await store.flushPersistence()

    // The origin no longer exists, so a restart opens where leaving the view would: the selected row.
    expect(saves.at(-1)?.location).toEqual({ currentParentId: null, selectedNodeId: 'next' })
  })

  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §2.4
  // @requirement PRODUCT.md §20.2.32
  it.each(['leave', 'navigateToRoot'] as const)(
    '%s returns to the displayed ancestor of a folded row after the origin was deleted',
    async (command) => {
      const { store } = await setup({
        roots: [node('origin', 'Alex origin'), node('folder', 'Folder', [node('hidden', 'alex hidden')])],
        keywords: ['Alex'],
      })
      store.openKeyword('alex')
      store.deleteSelected()
      expect(ready(store).location.selectedNodeId).toBe('hidden')

      store[command]()

      expect(ready(store).keywordView).toBeUndefined()
      expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'folder' })
      expect(ready(store).focus).toMatchObject({ nodeId: 'folder', cursor: 0 })
    },
  )

  // @requirement PRODUCT.md §20.16.4
  it('closes when a Search result is a top-level leaf, which keeps the root as its parent', async () => {
    const { store } = await setup({ ...document, roots: [...document.roots, node('loose', 'loose leaf')] })
    store.openKeyword('alex')

    store.openSearchResult('loose')

    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'loose' })
  })

  // @requirement PRODUCT.md §20.16.4
  it('deletes only the selected row for a counted dd and keeps whole-node commands from hidden siblings', async () => {
    const { store } = await setup()
    store.openKeyword('alex')

    expect(store.deleteSiblingRange(2)?.map(({ id }) => id)).toEqual(['vim'])
    expect(textOf(store, 'other')).toBe('other')
  })

  // @requirement PRODUCT.md §20.16.4
  it('ignores a vertical operator span such as dj, yj or cj that reaches an unlisted sibling', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    const before = ready(store).document

    expect(store.applyNodeVisual('d', 'vim', 'other')).toBeUndefined()
    expect(store.applyNodeVisual('y', 'vim', 'other')).toBeUndefined()
    // `dj` on a last child clamps its span to the row itself; it still does nothing in the view.
    expect(store.applyNodeVisual('d', 'vim', 'vim')).toBeUndefined()
    expect(ready(store).document).toBe(before)
  })

  // @requirement PRODUCT.md §20.16.4
  it('selects the next listed row after a deletion even when Tree would choose an earlier real sibling', async () => {
    const { store } = await setup({
      roots: [
        node('g1', 'Group one', [node('r1', 'alex a'), node('r2', 'alex b')]),
        node('g2', 'Group two', [node('r3', 'alex c')]),
      ],
      keywords: ['Alex'],
    })
    store.openKeyword('alex')
    store.selectNode('r2', 0)

    store.deleteSelected()

    expect(ready(store).location.selectedNodeId).toBe('r3')
  })

  // @requirement PRODUCT.md §20.16.4
  it('returns to the Tree caret Agenda saved, not the Agenda caret, when opened from Agenda', async () => {
    const { store } = await setup()
    store.selectNode('other', 2)
    store.openAgenda(2)

    store.openKeyword('alex', 15)
    store.leave()

    expect(ready(store).location).toEqual({ currentParentId: 'tree', selectedNodeId: 'other' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'other', cursor: 2 })
  })

  // @requirement PRODUCT.md §20.16.4
  it('keeps node-targeted commands off the hidden node while the heading is selected', async () => {
    const { store } = await setup()
    store.openKeyword('bob')
    const before = ready(store).document

    expect(store.starTarget).toBeUndefined()
    expect(store.toggleMarkNode()).toBe(false)
    expect(store.toggleStarNode()).toBe(false)
    expect(ready(store).document).toBe(before)
  })

  // @requirement PRODUCT.md §20.16.4
  it('does not paste into a row after the heading takes its selection while the clipboard read is pending', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    const before = ready(store).document
    let deliver!: (value: ClipboardValue) => void
    const clipboard = new Promise<ClipboardValue>((resolve) => {
      deliver = resolve
    })
    let notifyRead!: () => void
    const readStarted = new Promise<void>((resolve) => {
      notifyRead = resolve
    })

    const paste = store.paste('vim', 0, () => {
      notifyRead()
      return clipboard
    })
    await readStarted
    store.selectKeywordHeading()
    deliver({ kind: 'text', text: 'not for the heading' })
    await paste

    expect(ready(store).keywordView?.headingSelected).toBe(true)
    expect(ready(store).document).toBe(before)
  })

  // @requirement PRODUCT.md §20.16.4
  it('keeps a row listed after an edit removes an occurrence that only a later edit added', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    store.editText('other', 'Alex other')
    store.endTextSession()

    expect(rows(store).map(([id]) => id)).toContain('other')

    store.editText('other', 'Alx other')

    expect(rows(store).map(([id]) => id)).toContain('other')
  })

  // @requirement PRODUCT.md §20.16.4
  it('lists every node a multi-line paste creates on a row', async () => {
    const { store } = await setup(document, 'one\ntwo\nthree')
    store.openKeyword('alex')

    await store.paste('vim', 'Alex needs Vim'.length)

    const listed = rows(store).map(([id]) => id)
    const created = ready(store).document.roots[0]!.children.filter(({ id }) => id.startsWith('new-'))
    expect(created.length).toBeGreaterThan(0)
    for (const { id } of created) expect(listed).toContain(id)
  })

  // @requirement PRODUCT.md §20.16.4
  it('selects the heading, not a placeholder row, after deleting the only node', async () => {
    const { store } = await setup({ roots: [node('only', 'Alex')], keywords: ['Alex'] })
    store.openKeyword('alex')

    store.deleteSelected()

    expect(ready(store).keywordView?.headingSelected).toBe(true)
    expect(rows(store)).toEqual([])
    expect(ready(store).document.keywords).toEqual(['Alex'])
  })

  // @requirement PRODUCT.md §20.16.4
  it('selects the next listed row after deleting a row, or the nearest previous row after the last', async () => {
    const middle = (await setup()).store
    middle.openKeyword('alex')
    middle.selectNode('reviews', 0)

    middle.deleteSelected()

    expect(rows(middle).map(([id]) => id)).toEqual(['vim', 'later'])
    expect(ready(middle).location.selectedNodeId).toBe('later')

    const last = (await setup()).store
    last.openKeyword('alex')
    last.selectNode('later', 0)

    last.deleteSelected()

    expect(rows(last).map(([id]) => id)).toEqual(['vim', 'reviews'])
    expect(ready(last).location.selectedNodeId).toBe('reviews')
    expect(ready(last).keywordView?.headingSelected).toBe(false)
  })

  // @requirement PRODUCT.md §20.16.4
  it('lists only the matching nodes themselves, not the rows of their opened children', async () => {
    const { store } = await setup({
      roots: [node('parent', 'Alex parent', [node('child', 'child')]), node('plain', 'plain')],
      keywords: ['Alex'],
    })

    expect(store.getKeywordViewNodes()).toEqual([])

    store.openKeyword('alex')
    store.toggleExpansion('parent')

    expect(rows(store).map(([id]) => id)).toEqual(['parent', 'child'])
    expect(store.getKeywordViewNodes().map(({ id }) => id)).toEqual(['parent'])
  })

  // @requirement PRODUCT.md §20.16.4
  it('keeps the selected row when Undo changes an unlisted node', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    store.selectNode('reviews', 0)
    store.editText('other', 'changed elsewhere')
    store.endTextSession()

    store.undo()

    expect(textOf(store, 'other')).toBe('other')
    expect(ready(store).location.selectedNodeId).toBe('reviews')
  })

  // @requirement PRODUCT.md §20.16.4
  it('moves from the heading to the first row at the caret column, within the row text', async () => {
    const { store } = await setup()
    expect(store.selectKeywordHeading()).toBe(false)
    expect(store.selectFirstKeywordRow(2)).toBe(false)
    store.openKeyword('alex')

    expect(store.selectKeywordHeading()).toBe(true)
    expect(store.selectFirstKeywordRow(2)).toBe(true)

    expect(ready(store).keywordView?.headingSelected).toBe(false)
    expect(ready(store).focus).toMatchObject({ nodeId: 'vim', cursor: 2 })

    store.selectKeywordHeading()
    expect(store.selectFirstKeywordRow(99)).toBe(true)

    expect(ready(store).focus).toMatchObject({ nodeId: 'vim', cursor: 'Alex needs Vim'.length })
  })

  // @requirement PRODUCT.md §20.16.4
  it('has no first row for a keyword that no node mentions, and creates nothing from a heading outside a view', async () => {
    const { store } = await setup()
    const loaded = ready(store).document

    expect(store.createFromKeywordHeading()).toBe(false)
    expect(ready(store).document).toBe(loaded)

    store.openKeyword('bob')

    expect(store.selectFirstKeywordRow()).toBe(false)
    expect(ready(store).keywordView?.headingSelected).toBe(true)
  })

  // @requirement PRODUCT.md §20.16.4
  it('publishes a changed list structure when a keyword view opens and when it closes', async () => {
    const { store } = await setup()
    const before = ready(store).structuralVersion

    store.openKeyword('alex')
    const opened = ready(store).structuralVersion
    store.leave()

    expect(opened).not.toBe(before)
    expect(ready(store).keywordView).toBeUndefined()
    expect(ready(store).structuralVersion).not.toBe(opened)
  })

  // @requirement PRODUCT.md §20.16.4
  it('selects a listed row that Undo or Redo changes, with the caret at the change', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    store.selectNode('reviews', 0)
    store.editText('reviews', 'alex XX reviews')
    store.endTextSession()
    store.selectNode('vim', 3)

    store.undo()

    expect(textOf(store, 'reviews')).toBe('alex reviews')
    expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'reviews' })
    expect(ready(store).focus).toMatchObject({ nodeId: 'reviews', cursor: 5, revealLine: 'history' })

    store.selectNode('vim', 3)
    store.redo()

    expect(textOf(store, 'reviews')).toBe('alex XX reviews')
    expect(ready(store).location.selectedNodeId).toBe('reviews')
    expect(ready(store).focus).toMatchObject({ nodeId: 'reviews', cursor: 5, revealLine: 'history' })
  })

  // @requirement PRODUCT.md §20.16.4
  it('closes on entering a node and returns to Tree first when opened from Agenda', async () => {
    const { store } = await setup()
    store.openKeyword('alex')
    store.enter()

    expect(ready(store).keywordView).toBeUndefined()

    store.openAgenda()
    expect(store.openKeyword('alex')).toBe(true)

    expect(ready(store).agendaNotebook).toBeUndefined()
    expect(ready(store).keywordView?.label).toBe('Alex')
  })
})
