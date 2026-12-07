import { describe, expect, it } from 'vitest'
import {
  attachImage,
  attachmentSummary,
  buildNodeIndex,
  cloneDocument,
  cloneNodeWithNewIds,
  createFirstChild,
  createInitialDocument,
  deleteLink,
  deleteNode,
  editNodeText,
  ensureRoot,
  insertSiblingAfter,
  insertSiblingBefore,
  insertSubtreeSibling,
  insertSubtreeSiblings,
  isValidLocation,
  joinSiblingRange,
  locateNode,
  moveSibling,
  moveSubtree,
  pasteMultilineText,
  pasteText,
  normalizeVisibleLocation,
  removeTextRange,
  replaceSiblingRange,
  shiftSiblingRange,
  splitNode,
  toggleMarkNode,
  toggleStarNode,
  toggleStrikethrough,
  type Document,
  type TreeNode,
} from './document'

const attachment = { id: 'shared-image', mimeType: 'image/png' as const }
const url = 'https://a.test'
const link = { start: 0, end: url.length, url }

// @requirement PRODUCT.md §2.7
// @requirement PRODUCT.md §20.16
it('keeps the mark on the original node and the keywords in the document after editing and splitting', () => {
  const document: Document = {
    roots: [{ id: 'task', text: 'Task', marked: true, children: [] }],
    keywords: ['Task'],
  }

  const edited = editNodeText(document, 'task', 'Task follow-up')
  const split = splitNode(edited, 'task', 4, 'follow-up')

  expect(edited.roots[0]).toMatchObject({ id: 'task', text: 'Task follow-up', marked: true })
  expect(split.roots.map(({ id, marked }) => [id, marked])).toEqual([
    ['task', true],
    ['follow-up', undefined],
  ])
  expect(split.keywords).toEqual(['Task'])
})

describe('document operation content and retention outcomes', () => {
  it('creates URL siblings with complete metadata and plain siblings without optional fields', () => {
    const document = createInitialDocument('root')

    expect(insertSiblingAfter(document, 'root', 'linked', url, attachment).roots[1]).toEqual({
      id: 'linked',
      text: url,
      links: [link],
      attachment,
      children: [],
    })
    expect(insertSiblingAfter(document, 'root', 'plain', 'ordinary').roots[1]).toEqual({
      id: 'plain',
      text: 'ordinary',
      children: [],
    })
    expect(insertSiblingAfter(document, 'root', 'plain', 'ordinary').roots[1]).not.toHaveProperty('attachment')
  })

  it('does not retain a deleted link over identical text after a larger range removal', () => {
    const document: Document = { roots: [{ id: 'root', text: `${url} ${url}`, links: [link], children: [] }] }

    expect(removeTextRange(document, 'root', 0, url.length + 1).roots[0]).toEqual({
      id: 'root',
      text: url,
      children: [],
    })
  })

  it('leaves images absent from every node in an image-free multiline paste', () => {
    const result = pasteMultilineText(createInitialDocument('root'), 'root', 0, ['a', 'b', 'c'], ['b', 'c'])

    for (const node of result.roots) expect(node).not.toHaveProperty('attachment')
  })

  it('normalizes a hidden selection beneath a current parent at depth two', () => {
    const document: Document = {
      roots: [
        {
          id: 'root',
          text: '',
          children: [
            {
              id: 'parent',
              text: '',
              children: [{ id: 'child', text: '', children: [{ id: 'leaf', text: '', children: [] }] }],
            },
          ],
        },
      ],
    }

    expect(
      normalizeVisibleLocation(document, { currentParentId: 'parent', selectedNodeId: 'leaf' }, () => false),
    ).toEqual({
      currentParentId: 'parent',
      selectedNodeId: 'child',
    })
  })

  it('preserves complete hyperlinks on both sides of a node split', () => {
    const text = `${url} ${url}`
    const document: Document = {
      roots: [{ id: 'root', text, links: [link, { ...link, start: url.length + 1, end: text.length }], children: [] }],
    }

    expect(splitNode(document, 'root', url.length + 1, 'new').roots).toEqual([
      { id: 'root', text: `${url} `, links: [link], children: [] },
      { id: 'new', text: url, links: [link], children: [] },
    ])
  })
  it('shares attachment summaries across operations that preserve their occurrences', () => {
    const document: Document = {
      roots: [
        {
          id: 'root',
          text: url,
          links: [link],
          attachment,
          children: [{ id: 'nested', text: '', children: [] }],
        },
        { id: 'other', text: '', children: [] },
      ],
    }
    const summary = attachmentSummary(document)

    const structural = [
      moveSubtree(document, 'other', 'root', 0),
      shiftSiblingRange(document, 'other', 1, 'in'),
      shiftSiblingRange(document, 'nested', 1, 'out'),
      joinSiblingRange(document, 'root', 2),
    ]
    const results = [
      deleteLink(document, 'root', url.length)!,
      removeTextRange(document, 'root', 0, 1),
      createFirstChild(document, 'root', 'child'),
      insertSiblingBefore(document, 'root', 'before'),
      splitNode(document, 'root', 1, 'new'),
      moveSibling(document, 'root', 1),
      pasteText(document, 'root', 0, '!'),
      pasteMultilineText(document, 'root', 0, ['a', 'b'], ['new']),
      attachImage(document, 'root', attachment),
      toggleMarkNode(document, 'nested'),
      toggleStarNode(document, 'nested'),
      insertSubtreeSibling(document, 'root', 'after', { id: 'source', text: '', children: [] }, () => 'copy'),
      toggleStrikethrough(document, 'root', 'other')!,
      ...structural.map((result) => {
        if (!('document' in result)) throw new Error(`Expected a structural change, got ${result.kind}`)
        return result.document
      }),
    ]

    for (const result of results) {
      expect(attachmentSummary(result)).toBe(summary)
      expect(new Map(attachmentSummary(result))).toEqual(new Map([[attachment.id, 1]]))
    }

    const initial = createInitialDocument('empty')

    expect(attachmentSummary(initial)).toBe(attachmentSummary(createFirstChild(initial, 'empty', 'child')))
  })
  it.each([
    ['marked', toggleMarkNode],
    ['starred', toggleStarNode],
    ['struckThrough', (document: Document, id: string) => toggleStrikethrough(document, id, id)],
  ] as const)('finds a %s node after editing without rescanning an untouched branch', (flag, toggle) => {
    let unrelatedReads = 0
    const children = [{ id: 'unrelated-child', text: '', children: [] }]
    const document: Document = {
      roots: [
        { id: 'edited', text: '', children: [] },
        {
          id: 'unrelated',
          text: '',
          get children() {
            unrelatedReads += 1
            return children
          },
        },
      ],
    }
    buildNodeIndex(document)
    attachmentSummary(document)
    unrelatedReads = 0

    const updated = toggle(document, 'edited')

    if (updated === undefined) throw new Error('Expected the existing node to be changed')
    expect(locateNode(updated, 'edited')?.node[flag]).toBe(true)
    expect(unrelatedReads).toBe(0)
  })

  // @requirement PRODUCT.md §2.4
  it('selects the collapsed child beneath an expanded root at the root location', () => {
    const document: Document = {
      roots: [
        {
          id: 'root',
          text: '',
          children: [
            {
              id: 'child',
              text: '',
              children: [{ id: 'leaf', text: '', children: [] }],
            },
          ],
        },
      ],
    }

    expect(
      normalizeVisibleLocation(document, { currentParentId: null, selectedNodeId: 'leaf' }, (id) => id === 'root'),
    ).toEqual({ currentParentId: null, selectedNodeId: 'child' })
  })
  it('creates a root only when the document has none', () => {
    expect(ensureRoot({ roots: [] }, 'new')).toEqual({ roots: [{ id: 'new', text: '', children: [] }] })

    const document: Document = { roots: [{ id: 'existing', text: 'keep', children: [] }] }

    expect(ensureRoot(document, 'new')).toBe(document)
  })

  it('clones all nested content without sharing mutable copies', () => {
    const leaf: TreeNode = { id: 'leaf', text: url, links: [link], attachment, starred: true, children: [] }
    const document: Document = {
      roots: [{ id: 'root', text: url, links: [link], attachment, marked: true, children: [leaf] }],
    }

    const cloned = cloneDocument(document)

    expect(cloned).toEqual(document)
    for (const [copy, original] of [
      [cloned.roots[0]!, document.roots[0]!],
      [cloned.roots[0]!.children[0]!, leaf],
    ]) {
      expect(copy).not.toBe(original)
      expect(copy!.links).not.toBe(original!.links)
      expect(copy!.links![0]).not.toBe(original!.links![0])
      expect(copy!.attachment).not.toBe(original!.attachment)
      expect(copy!.children).not.toBe(original!.children)
    }

    let id = 0
    const fresh = cloneNodeWithNewIds(document.roots[0]!, () => `copy-${id++}`)

    expect(fresh).toEqual({ ...document.roots[0], id: 'copy-0', children: [{ ...leaf, id: 'copy-1' }] })
    expect(fresh.children[0]!.attachment).not.toBe(leaf.attachment)
    expect(fresh.children[0]!.links![0]).not.toBe(leaf.links![0])
  })

  it('allocates fresh IDs for siblings before visiting their children from right to left', () => {
    const source: TreeNode = {
      id: 'root',
      text: '',
      children: [
        { id: 'left', text: '', children: [{ id: 'left-child', text: '', children: [] }] },
        { id: 'right', text: '', children: [{ id: 'right-child', text: '', children: [] }] },
      ],
    }
    let id = 0

    const copy = cloneNodeWithNewIds(source, () => `copy-${id++}`)

    expect(copy).toEqual({
      id: 'copy-0',
      text: '',
      children: [
        { id: 'copy-1', text: '', children: [{ id: 'copy-4', text: '', children: [] }] },
        { id: 'copy-2', text: '', children: [{ id: 'copy-3', text: '', children: [] }] },
      ],
    })
  })

  // @requirement PRODUCT.md §13
  it('removes old hyperlink ranges when replacing node text with ordinary text', () => {
    const document: Document = { roots: [{ id: 'root', text: url, links: [link], attachment, children: [] }] }

    expect(editNodeText(document, 'root', 'ordinary').roots[0]).toEqual({
      id: 'root',
      text: 'ordinary',
      attachment,
      children: [],
    })
  })

  it('deletes the middle of adjacent links and shifts only the links that follow it', () => {
    const urls = ['https://a.test', 'https://b.test', 'https://c.test']
    const length = urls[0]!.length
    const links = urls.map((url, index) => ({ start: index * length, end: (index + 1) * length, url }))
    const document: Document = { roots: [{ id: 'root', text: urls.join(''), links, attachment, children: [] }] }

    const result = deleteLink(document, 'root', length * 2)!

    expect(result.roots[0]).toEqual({
      id: 'root',
      text: urls[0]! + urls[2]!,
      attachment,
      children: [],
      links: [links[0], { start: length, end: length * 2, url: urls[2] }],
    })
    expect(document.roots[0]!.links).toEqual(links)
  })

  it('removes intersected links while retaining adjacent links around a reversed deletion', () => {
    const urls = ['https://a.test', 'https://b.test', 'https://c.test']
    const length = urls[0]!.length
    const links = urls.map((url, index) => ({ start: index * length, end: (index + 1) * length, url }))
    const document: Document = { roots: [{ id: 'root', text: urls.join(''), links, children: [] }] }

    const result = removeTextRange(document, 'root', length * 2, length)

    expect(result.roots[0]!.text).toBe(urls[0]! + urls[2]!)
    expect(result.roots[0]!.links).toEqual([links[0], { start: length, end: length * 2, url: urls[2] }])
    expect(removeTextRange(document, 'root', length, length).roots[0]).toEqual(document.roots[0])

    const partial = removeTextRange(document, 'root', length + 1, length + 2)

    expect(partial.roots[0]!.links).toEqual([links[0], { ...links[2], start: length * 2 - 1, end: length * 3 - 1 }])
  })

  it('does not transfer a deleted hyperlink onto identical ordinary text that follows it', () => {
    const document: Document = { roots: [{ id: 'root', text: url + url, links: [link], children: [] }] }

    expect(deleteLink(document, 'root', url.length)!.roots[0]).toEqual({ id: 'root', text: url, children: [] })
    expect(removeTextRange(document, 'root', 0, url.length).roots[0]).toEqual({ id: 'root', text: url, children: [] })
  })

  // @requirement PRODUCT.md §17
  it('keeps shared attachments until their last occurrence is removed by range replacement', () => {
    const node = (id: string, image = attachment): TreeNode => ({ id, text: '', attachment: image, children: [] })
    const document: Document = { roots: [node('a'), node('b'), node('c', { ...attachment, id: 'other-image' })] }

    expect(new Map(attachmentSummary(document))).toEqual(
      new Map([
        ['shared-image', 2],
        ['other-image', 1],
      ]),
    )

    const replaced = replaceSiblingRange(document, 'b', 1, [node('d', { ...attachment, id: 'new-image' })])

    expect(replaced.roots.map((node) => node.id)).toEqual(['a', 'd', 'c'])
    expect(new Map(attachmentSummary(replaced))).toEqual(
      new Map([
        ['shared-image', 1],
        ['other-image', 1],
        ['new-image', 1],
      ]),
    )

    const removed = replaceSiblingRange(replaced, 'a', 1, [])

    expect(new Map(attachmentSummary(removed))).toEqual(
      new Map([
        ['other-image', 1],
        ['new-image', 1],
      ]),
    )

    const duplicated = replaceSiblingRange(document, 'b', 1, [node('d'), node('e')])

    expect(attachmentSummary(duplicated).get('shared-image')).toBe(3)
    expect(attachmentSummary(deleteNode(deleteNode(duplicated, 'a'), 'd')).get('shared-image')).toBe(1)
    expect(attachmentSummary(document).get('shared-image')).toBe(2)
  })

  // @requirement PRODUCT.md §14
  it('recognizes URLs surrounded by text in every line of a plain multiline paste', () => {
    const lines = [`See ${url}`, ` ${url} `, `Last ${url} end`]

    const result = pasteMultilineText(createInitialDocument('root'), 'root', 0, lines, ['b', 'c'])

    expect(result.roots.map((node) => node.links)).toEqual(
      lines.map((text) => [{ start: text.indexOf(url), end: text.indexOf(url) + url.length, url }]),
    )
  })

  // @requirement PRODUCT.md §14
  it('splits rich multiline paste into exact line ranges while moving the original suffix and image', () => {
    const lines = [url, 'https://b.test', 'https://c.test']
    const pastedLinks = lines.map((url, index) => ({
      start: index * (lines[0]!.length + 1),
      end: index * (lines[0]!.length + 1) + url.length,
      url,
    }))
    const document: Document = {
      roots: [
        { id: 'root', text: `!${url}`, links: [{ ...link, start: 1, end: url.length + 1 }], attachment, children: [] },
      ],
    }

    const result = pasteMultilineText(document, 'root', 1, lines, ['middle', 'last'], pastedLinks)

    expect(result.roots).toEqual([
      { id: 'root', text: `!${url}`, links: [{ ...link, start: 1, end: url.length + 1 }], children: [] },
      { id: 'middle', text: lines[1], links: [{ ...link, url: lines[1] }], children: [] },
      {
        id: 'last',
        text: lines[2]! + url,
        attachment,
        children: [],
        links: [
          { ...link, url: lines[2] },
          { ...link, start: url.length, end: url.length * 2 },
        ],
      },
    ])
    expect(attachmentSummary(result).get(attachment.id)).toBe(1)

    const plain = pasteMultilineText({ roots: [{ id: 'root', text: '', children: [] }] }, 'root', 0, lines, ['b', 'c'])

    expect(plain.roots.map((node) => node.links)).toEqual(lines.map((url) => [{ ...link, url }]))

    const unlinked = pasteMultilineText(
      { roots: [{ id: 'root', text: '', children: [] }] },
      'root',
      0,
      lines,
      ['b', 'c'],
      [],
    )

    expect(unlinked.roots.map((node) => node.links)).toEqual([undefined, undefined, undefined])
  })

  // @requirement PRODUCT.md §14
  // @requirement PRODUCT.md §22.1
  it('maps rich paste ranges without repeatedly reading preceding lines', () => {
    const count = 256
    let reads = 0
    const lines = Array.from({ length: count }, () => url)
    for (let index = 0; index < count; index += 1) {
      Object.defineProperty(lines, index, {
        get: () => {
          reads += 1
          return url
        },
      })
    }
    const lastStart = (count - 1) * (url.length + 1)

    const result = pasteMultilineText(
      createInitialDocument('root'),
      'root',
      0,
      lines,
      Array.from({ length: count - 1 }, (_, index) => `pasted-${index}`),
      [{ start: lastStart, end: lastStart + url.length, url }],
    )

    expect(result.roots).toHaveLength(count)
    expect(result.roots.at(-1)?.links).toEqual([link])
    expect(reads).toBeLessThan(count * 4)
  })

  it('rejects multiline paste with too few lines or the wrong number of IDs', () => {
    const document: Document = { roots: [{ id: 'root', text: '', children: [] }] }

    for (const [lines, ids] of [
      [[], []],
      [['one'], []],
      [['one', 'two'], []],
      [
        ['one', 'two'],
        ['a', 'b'],
      ],
    ]) {
      expect(() => pasteMultilineText(document, 'root', 0, lines!, ids!)).toThrow(
        'Multiline paste requires one new node ID for every line after the first.',
      )
    }
  })

  it('retains one attachment occurrence when reattaching the same image', () => {
    const document: Document = { roots: [{ id: 'root', text: '', attachment, children: [] }] }

    attachmentSummary(document)
    const result = attachImage(document, 'root', attachment)

    expect(attachmentSummary(result).get(attachment.id)).toBe(1)
    expect(attachmentSummary(deleteNode(result, 'root')).size).toBe(0)
  })

  it.each(['\ud800\udc00', '\udbff\udfff'])('snaps a cursor inside the surrogate pair %j to its beginning', (pair) => {
    const document: Document = { roots: [{ id: 'root', text: `a${pair}z`, children: [] }] }

    expect(pasteText(document, 'root', 2, '!').roots[0]!.text).toBe(`a!${pair}z`)
    expect(splitNode(document, 'root', 2, 'new').roots.map((node) => node.text)).toEqual(['a', `${pair}z`])
  })

  it.each(['\ud7ff\udc00', '\ud800\udbff', '\udc00\udc00', '\ud800\ue000'])(
    'does not snap a cursor between characters that are not a surrogate pair %j',
    (pair) => {
      const document: Document = { roots: [{ id: 'root', text: `a${pair}z`, children: [] }] }

      expect(pasteText(document, 'root', 2, '!').roots[0]!.text).toBe(`a${pair[0]}!${pair[1]}z`)
    },
  )
})

// @requirement PRODUCT.md §2.5
describe('strikethrough across node operations', () => {
  const struck: Document = {
    roots: [
      {
        id: 'task',
        text: 'Task',
        struckThrough: true,
        children: [{ id: 'step', text: 'Step', struckThrough: true, children: [] }],
      },
    ],
  }

  it('keeps it on the original node and leaves every new node normal', () => {
    const split = splitNode(struck, 'task', 2, 'new')

    expect(split.roots.map((node) => [node.text, node.struckThrough])).toEqual([
      ['Ta', true],
      ['sk', undefined],
    ])

    const pasted = pasteMultilineText(struck, 'task', 4, ['!', 'next'], ['line'])

    expect(pasted.roots.map((node) => [node.text, node.struckThrough])).toEqual([
      ['Task!', true],
      ['next', undefined],
    ])
    expect(insertSiblingAfter(struck, 'task', 'after').roots[1]).not.toHaveProperty('struckThrough')

    const child = createFirstChild(struck, 'task', 'child')

    expect(child.roots[0]!.struckThrough).toBe(true)
    expect(child.roots[0]!.children[0]).not.toHaveProperty('struckThrough')
  })

  it('keeps it through text edits, link removal, and image attachment', () => {
    expect(editNodeText(struck, 'task', 'Done').roots[0]).toMatchObject({ text: 'Done', struckThrough: true })
    expect(removeTextRange(struck, 'task', 0, 1).roots[0]!.struckThrough).toBe(true)
    expect(pasteText(struck, 'task', 0, url).roots[0]!.struckThrough).toBe(true)
    expect(attachImage(struck, 'task', attachment).roots[0]!.struckThrough).toBe(true)
  })

  it('copies it with every cloned node', () => {
    let next = 0
    const copy = cloneNodeWithNewIds(struck.roots[0]!, () => `copy-${next++}`)

    expect(copy).toEqual({
      id: 'copy-0',
      text: 'Task',
      struckThrough: true,
      children: [{ id: 'copy-1', text: 'Step', struckThrough: true, children: [] }],
    })
    expect(cloneDocument(struck)).toEqual(struck)
    expect(
      insertSubtreeSibling(struck, 'task', 'after', struck.roots[0]!, () => `put-${next++}`).roots[1],
    ).toMatchObject({ struckThrough: true })
  })
})

describe('inserting several subtrees', () => {
  it('inserts copies in their order with new ids next to the node and counts their attachments', () => {
    const document: Document = {
      roots: [
        { id: 'question', text: 'Question', children: [] },
        { id: 'next', text: 'Next', attachment, children: [] },
      ],
    }
    let next = 0
    const sources: TreeNode[] = [
      { id: '', text: 'One', children: [{ id: '', text: 'Detail', children: [] }] },
      { id: '', text: 'Two', attachment, children: [] },
    ]

    const after = insertSubtreeSiblings(document, 'question', 'after', sources, () => `new-${next++}`)
    const before = insertSubtreeSiblings(document, 'next', 'before', sources, () => `new-${next++}`)

    expect(after.roots.map((node) => node.id)).toEqual(['question', 'new-0', 'new-2', 'next'])
    expect(after.roots[1]).toEqual({
      id: 'new-0',
      text: 'One',
      children: [{ id: 'new-1', text: 'Detail', children: [] }],
    })
    expect(before.roots.map((node) => node.text)).toEqual(['Question', 'One', 'Two', 'Next'])
    expect(new Map(attachmentSummary(after))).toEqual(new Map([[attachment.id, 2]]))
    expect(attachmentSummary(document).get(attachment.id)).toBe(1)
  })
})

// @requirement PRODUCT.md §23.10
describe('calendar day headings', () => {
  const day = (id: string, text: string): TreeNode => ({
    id,
    text,
    children: [{ id: `${id}-note`, text: 'Note', children: [] }],
  })
  const document: Document = {
    roots: [{ id: 'tree', text: 'Tree', children: [] }],
    agendaDays: [day('agenda-day:20734', '2026-10-08'), day('agenda-day:20735', '2026-10-09')],
  }
  const first = 'agenda-day:20734'
  const last = 'agenda-day:20735'

  it.each<[string, (document: Document) => unknown]>([
    ['delete', (document) => deleteNode(document, first)],
    ['edit', (document) => editNodeText(document, first, 'Renamed')],
    ['remove text', (document) => removeTextRange(document, first, 0, 4)],
    ['paste', (document) => pasteText(document, first, 0, 'x')],
    ['insert after', (document) => insertSiblingAfter(document, last, 'new')],
    ['insert before', (document) => insertSiblingBefore(document, first, 'new')],
    ['split', (document) => splitNode(document, first, 4, 'new')],
    ['reorder', (document) => moveSibling(document, first, 1)],
    ['join', (document) => joinSiblingRange(document, first, 2)],
    ['replace', (document) => replaceSiblingRange(document, first, 1, [])],
    ['mark', (document) => toggleMarkNode(document, first)],
    ['star', (document) => toggleStarNode(document, first)],
    ['strike through', (document) => toggleStrikethrough(document, first, first)],
    ['attach', (document) => attachImage(document, first, attachment)],
  ])('rejects an operation that would %s a day heading', (_name, operation) => {
    expect(() => operation(document)).toThrow('calendar day heading')
  })

  it('still changes the notes under a day heading', () => {
    const created = createFirstChild(document, first, 'first')
    const edited = editNodeText(document, `${first}-note`, 'Edited')

    expect(created.agendaDays![0]!.children.map(({ id }) => id)).toEqual(['first', `${first}-note`])
    expect(edited.agendaDays![0]).toMatchObject({ id: first, text: '2026-10-08', children: [{ text: 'Edited' }] })
    expect(edited.agendaDays![1]).toBe(document.agendaDays![1])
  })

  it('rejects replacing a heading with another ID for the same date', () => {
    const replacement = { ...document.agendaDays![0]!, id: `${first}~1` }

    expect(() => replaceSiblingRange(document, first, 1, [replacement])).toThrow('calendar day heading')
  })

  // @requirement PRODUCT.md §22.1
  it('leaves an empty Tree root and keeps both dates and their attachment summary after deleting the last Tree note', () => {
    const withImage = attachImage(document, `${first}-note`, attachment)
    const withoutTreeNote = deleteNode(withImage, 'tree')
    const summary = attachmentSummary(withoutTreeNote)

    const next = ensureRoot(withoutTreeNote, 'empty')

    expect(next.roots).toEqual([{ id: 'empty', text: '', children: [] }])
    expect(next.agendaDays).toBe(withImage.agendaDays)
    expect(summary.get(attachment.id)).toBe(1)
    expect(attachmentSummary(next)).toBe(summary)
  })

  it('does not make a calendar note reachable from the Tree root location', () => {
    const note = `${first}-note`

    expect(isValidLocation(document, { currentParentId: null, selectedNodeId: note })).toBe(false)
    expect(isValidLocation(document, { currentParentId: first, selectedNodeId: note })).toBe(true)
  })

  it('rejects moves between dates and between the two forests', () => {
    const note = `${first}-note`

    expect(moveSubtree(document, note, last, 0)).toEqual({ kind: 'impossible' })
    expect(moveSubtree(document, note, 'tree', 0)).toEqual({ kind: 'impossible' })
    expect(moveSubtree(document, 'tree', first, 0)).toEqual({ kind: 'impossible' })
  })

  it('rejects indenting a day heading beneath another date', () => {
    expect(shiftSiblingRange(document, last, 1, 'in')).toEqual({ kind: 'impossible' })
  })

  it('indents and outdents within a date without letting notes move above it', () => {
    const firstNote = `${first}-note`
    const siblings = insertSiblingAfter(document, firstNote, 'second-note', 'Second note')

    const indented = shiftSiblingRange(siblings, 'second-note', 1, 'in')

    expect(indented.kind).toBe('moved')
    if (indented.kind !== 'moved') return
    expect(locateNode(indented.document, 'second-note')?.parent?.id).toBe(firstNote)
    expect(shiftSiblingRange(indented.document, 'second-note', 1, 'out')).toEqual({
      kind: 'moved',
      document: siblings,
    })
    expect(shiftSiblingRange(siblings, 'second-note', 1, 'out')).toEqual({ kind: 'impossible' })
  })
})
