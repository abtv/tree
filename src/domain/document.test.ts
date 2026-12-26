import { describe, expect, it, vi } from 'vitest'
import {
  assertDocument,
  attachImage,
  attachmentSummary,
  buildNodeIndex,
  cloneNode,
  cloneNodeWithNewIds,
  collectAttachmentIds,
  createInitialDocument,
  createFirstChild,
  insertSiblingAfter,
  insertSiblingBefore,
  deleteNode,
  editNodeText,
  isValidLocation,
  locateNode,
  moveSubtree,
  nodeLinks,
  nodePath,
  normalizeVisibleLocation,
  parsePersistedState,
  pasteMultilineText,
  pasteText,
  removeTextRange,
  replaceSiblingRange,
  releaseNodeIndex,
  serializeState,
  splitNode,
  subtreeHeight,
  isHttpUrl,
  validatePersistedState,
  visitStarredNodes,
  MAX_DOCUMENT_DEPTH,
  MAX_DOCUMENT_DEPTH_ERROR,
  type Document,
  type TreeNode,
} from './document'

describe('document operations', () => {
  it('updates text by cloning only the path to the edited node', () => {
    const base = createFirstChild(createInitialDocument('root'), 'root', 'child')
    const document: Document = {
      roots: [
        ...base.roots,
        { id: 'other', text: 'Other', children: [{ id: 'other-child', text: 'Child', children: [] }] },
      ],
    }

    const result = editNodeText(document, 'child', 'Updated')

    expect(result.roots[0]).not.toBe(document.roots[0])
    expect(result.roots[0]!.children[0]!.text).toBe('Updated')
    expect(result.roots[1]).toBe(document.roots[1])
    expect(result.roots[1]!.children[0]).toBe(document.roots[1]!.children[0])
  })

  it('path-copies structural commands and shares untouched roots and siblings', () => {
    const base = createFirstChild(createInitialDocument('a'), 'a', 'a-child')
    const root = base.roots[0]!
    const aChild = root.children[0]!
    const document: Document = {
      roots: [
        { ...root, children: [{ ...aChild, children: [{ id: 'a-grandchild', text: 'G', children: [] }] }] },
        { id: 'b', text: 'B', children: [{ id: 'b-child', text: 'Bc', children: [] }] },
      ],
    }

    const inserted = insertSiblingAfter(document, 'a-child', 'new-after')

    expect(inserted.roots[1]).toBe(document.roots[1])
    expect(inserted.roots[1]!.children[0]).toBe(document.roots[1]!.children[0])
    expect(inserted.roots[0]).not.toBe(document.roots[0])
    expect(inserted.roots[0]!.children[0]).toBe(document.roots[0]!.children[0])
    expect(inserted.roots[0]!.children[0]!.children[0]).toBe(document.roots[0]!.children[0]!.children[0])
    expect(inserted.roots[0]!.children.map((node) => node.id)).toEqual(['a-child', 'new-after'])
  })

  it('rebuilds only the ancestor path when deleting a deep node', () => {
    const base = createFirstChild(createInitialDocument('a'), 'a', 'a-child')
    const root = base.roots[0]!
    const aChild = root.children[0]!
    const document: Document = {
      roots: [
        { ...root, children: [{ ...aChild, children: [{ id: 'a-grandchild', text: 'G', children: [] }] }] },
        { id: 'b', text: 'B', children: [] },
      ],
    }

    const result = deleteNode(document, 'a-grandchild')

    expect(result.roots[1]).toBe(document.roots[1])
    expect(result.roots[0]).not.toBe(document.roots[0])
    expect(result.roots[0]!.children[0]).not.toBe(document.roots[0]!.children[0])
    expect(result.roots[0]!.children[0]!.children).toEqual([])
  })

  it('inserts an empty sibling before a node without changing its subtree', () => {
    const base = createFirstChild(createInitialDocument('a'), 'a', 'child')
    const document: Document = { roots: base.roots.map((node) => ({ ...node, text: 'Current' })) }

    const result = insertSiblingBefore(document, 'a', 'before')

    expect(result.roots.map((node) => [node.id, node.text, node.children.map((child) => child.id)])).toEqual([
      ['before', '', []],
      ['a', 'Current', ['child']],
    ])
  })

  it('inserts a deep subtree with fresh node IDs and preserved content', () => {
    const document: Document = {
      roots: [{ id: 'target', text: 'Target', children: [] }],
    }
    const source: TreeNode = {
      id: 'source',
      text: 'Source',
      attachment: { id: 'image', mimeType: 'image/png' },
      children: [{ id: 'source-child', text: 'Child', children: [] }],
    }

    const ids = ['copy', 'copy-child']

    // A node paste inserts copies this way (`editor-node-visual-transitions.ts`).
    const replacements = [document.roots[0]!, cloneNodeWithNewIds(source, () => ids.shift()!)]
    const inserted = replaceSiblingRange(document, 'target', 1, replacements)
    const copy = inserted.roots[1]!

    expect(copy).toEqual({
      id: 'copy',
      text: 'Source',
      attachment: source.attachment,
      children: [{ id: 'copy-child', text: 'Child', children: [] }],
    })
    expect(copy).not.toBe(source)
    expect(copy.children[0]).not.toBe(source.children[0])
    expect(collectAttachmentIds(inserted)).toEqual(new Set(['image']))
    expect(source.id).toBe('source')
  })

  // @requirement PRODUCT.md §5.1
  it('keeps an image on the first part when splitting a node', () => {
    const base = attachImage(createInitialDocument('a'), 'a', { id: 'image', mimeType: 'image/png' })
    const document: Document = { roots: base.roots.map((node) => ({ ...node, text: 'Current' })) }

    const result = splitNode(document, 'a', 3, 'b')

    expect(result.roots.map((node) => [node.id, node.text, node.attachment?.id])).toEqual([
      ['a', 'Cur', 'image'],
      ['b', 'rent', undefined],
    ])
  })

  // @requirement PRODUCT.md §14
  it('moves an image to the final node of multiline paste', () => {
    const base = attachImage(createInitialDocument('a'), 'a', { id: 'image', mimeType: 'image/png' })
    const document: Document = { roots: base.roots.map((node) => ({ ...node, text: 'abcdef' })) }

    const result = pasteMultilineText(document, 'a', 3, ['one', 'two', 'three'], ['b', 'c'])

    expect(result.roots.map((node) => [node.id, node.text, node.attachment?.id])).toEqual([
      ['a', 'abcone', undefined],
      ['b', 'two', undefined],
      ['c', 'threedef', 'image'],
    ])
  })

  // @requirement PRODUCT.md §11
  // @requirement PRODUCT.md §18
  it('moves a complete subtree without changing its identity', () => {
    const base = createFirstChild(createInitialDocument('a'), 'a', 'child')
    const document: Document = { roots: [...base.roots, { id: 'b', text: 'B', children: [] }] }

    const result = moveSubtree(document, 'a', null, 1)

    if (result.kind !== 'moved') throw new Error('Expected a move')
    expect(result.document.roots.map((node) => node.id)).toEqual(['b', 'a'])
    expect(result.document.roots[1]).toBe(document.roots[0])
    expect(result.document.roots[1]!.children[0]!.id).toBe('child')
  })

  it('validates the persisted location against the displayed level', () => {
    const document = createFirstChild(createInitialDocument('parent'), 'parent', 'child')

    expect(isValidLocation(document, { currentParentId: 'parent', selectedNodeId: 'child' })).toBe(true)
    expect(isValidLocation(document, { currentParentId: 'parent', selectedNodeId: 'parent' })).toBe(true)
    expect(isValidLocation(document, { currentParentId: 'parent', selectedNodeId: 'missing' })).toBe(false)
  })

  it('derives the complete node path without storing parent IDs', () => {
    const base = createFirstChild(createInitialDocument('parent'), 'parent', 'child')
    const root = base.roots[0]!
    const document: Document = {
      roots: [{ ...root, text: 'Parent', children: [{ ...root.children[0]!, text: 'Child' }] }],
    }

    expect(nodePath(document, 'child').map((node) => node.text)).toEqual(['Parent', 'Child'])
  })

  it('round-trips a valid persisted state and rejects duplicate IDs', () => {
    const document = createInitialDocument('root')

    const state = serializeState(document, { currentParentId: null, selectedNodeId: 'root' })

    expect(state.document).toBe(document)
    expect(parsePersistedState(JSON.parse(JSON.stringify(state)))).toEqual(state)
    expect(() =>
      parsePersistedState({
        ...state,
        document: { roots: [{ ...document.roots[0]!, children: [{ id: 'root', text: '', children: [] }] }] },
      }),
    ).toThrow('unique')
  })

  it('validates persisted state without rebuilding the document', () => {
    const document = createInitialDocument('root')

    const state = serializeState(document, { currentParentId: null, selectedNodeId: 'root' })

    expect(validatePersistedState(state)).toBe(state)
    expect(validatePersistedState({ ...state, version: 1 })).toEqual({ ...state, version: 1 })
    expect(() => validatePersistedState({ ...state, version: 11 })).toThrow('unsupported format')
    expect(() => validatePersistedState({ ...state, document: { roots: [] } })).toThrow('at least one root node')
    expect(() =>
      validatePersistedState({ ...state, location: { currentParentId: 'missing', selectedNodeId: 'root' } }),
    ).toThrow('does not match its tree')
  })

  it('validates persisted state with a single traversal and no derived index build', () => {
    const childSiblings: unknown[] = []
    const child: Record<string, unknown> = { id: 'b', text: '', children: childSiblings }
    const rootChildren = [child]
    let childListReads = 0
    const countingChildren = new Proxy(rootChildren, {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) childListReads += 1
        return Reflect.get(target, property, receiver)
      },
    })
    const root: Record<string, unknown> = { id: 'a', text: '', children: countingChildren }
    const state = {
      version: 2,
      document: { roots: [root] },
      location: { currentParentId: 'a', selectedNodeId: 'b' },
    }

    expect(validatePersistedState(state)).toBe(state)
    expect(childListReads).toBe(1)
  })

  it('deletes a subtree as one operation', () => {
    const document = createFirstChild(createInitialDocument('a'), 'a', 'child')

    const result = deleteNode(document, 'a')

    expect(result.roots).toEqual([])
  })

  // @requirement PRODUCT.md §2.3
  it('accepts exactly the maximum depth and rejects the next level', () => {
    const depth = MAX_DOCUMENT_DEPTH
    const rooted = (count: number): Document => {
      let node: TreeNode = { id: `n${count - 1}`, text: `t${count - 1}`, children: [] }
      for (let index = count - 2; index >= 0; index -= 1) {
        node = { id: `n${index}`, text: index === 0 ? 'root' : `t${index}`, children: [node] }
      }
      return { roots: [node] }
    }
    const document = rooted(depth)
    const overDepth = rooted(depth + 1)

    expect(() => assertDocument(document)).not.toThrow()
    expect(() => cloneNode(document.roots[0]!)).not.toThrow()
    expect(() => serializeState(document, { currentParentId: null, selectedNodeId: 'n0' })).not.toThrow()
    expect(locateNode(document, `n${depth - 1}`)?.ancestors).toHaveLength(depth - 1)
    expect(nodePath(document, `n${depth - 1}`)).toHaveLength(depth)
    expect(collectAttachmentIds(document).size).toBe(0)
    expect(() => createFirstChild(document, 'n18', 'another-level-20')).not.toThrow()
    expect(() =>
      parsePersistedState({ version: 1, document, location: { currentParentId: null, selectedNodeId: 'n0' } }),
    ).not.toThrow()

    expect(() => assertDocument(overDepth)).toThrow(MAX_DOCUMENT_DEPTH_ERROR)
    expect(() =>
      parsePersistedState({
        version: 2,
        document: overDepth,
        location: { currentParentId: null, selectedNodeId: 'n0' },
      }),
    ).toThrow(MAX_DOCUMENT_DEPTH_ERROR)
  })

  it('rejects creating a child below the maximum depth without cloning or changing the source', () => {
    let node: TreeNode = { id: `n${MAX_DOCUMENT_DEPTH - 1}`, text: '', children: [] }
    for (let index = MAX_DOCUMENT_DEPTH - 2; index >= 0; index -= 1) {
      node = { id: `n${index}`, text: '', children: [node] }
    }
    const document: Document = { roots: [node] }
    const deepest = nodePath(document, `n${MAX_DOCUMENT_DEPTH - 1}`).at(-1)!

    expect(() => createFirstChild(document, deepest.id, 'new')).toThrow(MAX_DOCUMENT_DEPTH_ERROR)
    expect(deepest.children).toEqual([])
  })

  it('rejects a sibling range replacement below the maximum depth', () => {
    let node: TreeNode = { id: `n${MAX_DOCUMENT_DEPTH - 1}`, text: '', children: [] }
    for (let index = MAX_DOCUMENT_DEPTH - 2; index >= 0; index -= 1) {
      node = { id: `n${index}`, text: '', children: [node] }
    }
    const document: Document = { roots: [node] }
    const deepestId = `n${MAX_DOCUMENT_DEPTH - 1}`
    const source: TreeNode = {
      id: 'source',
      text: 'Source',
      children: [{ id: 'source-child', text: 'Child', children: [] }],
    }

    expect(subtreeHeight(source)).toBe(2)

    expect(() => replaceSiblingRange(document, deepestId, 1, [source])).toThrow(MAX_DOCUMENT_DEPTH_ERROR)

    const shallower = nodePath(document, `n${MAX_DOCUMENT_DEPTH - 2}`).at(-1)!
    const accepted = replaceSiblingRange(document, shallower.id, 1, [shallower, source])

    expect(() => assertDocument(accepted)).not.toThrow()
  })

  it('does not split a surrogate pair when the cursor is inside it', () => {
    const base = createInitialDocument('a')
    const document: Document = { roots: base.roots.map((node) => ({ ...node, text: '😀b' })) }

    expect(splitNode(document, 'a', 1, 'b').roots.map((node) => node.text)).toEqual(['', '😀b'])
    expect(pasteText(document, 'a', 1, 'X').roots[0]!.text).toBe('X😀b')
  })

  it('recognizes only valid HTTP and HTTPS URLs', () => {
    expect(isHttpUrl('https://example.com')).toBe(true)
    expect(isHttpUrl('http://localhost:8080/path')).toBe(true)
    expect(isHttpUrl('HTTPS://EXAMPLE.COM')).toBe(true)
    expect(isHttpUrl('example.com')).toBe(false)
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
  })

  // @requirement PRODUCT.md §13
  it.each([
    'https:example.com',
    'http:example.com',
    'https:/example.com',
    'https:///example.com',
    'https:\\\\example.com',
    'https://\\example.com',
  ])('takes %s, an address without exactly two slashes before its host, for ordinary text', (word) => {
    expect(isHttpUrl(word)).toBe(false)
    expect(nodeLinks({ text: `See ${word} now` })).toEqual([])
  })

  // @requirement PRODUCT.md §13
  it('makes a hyperlink of a pasted address and none of a pasted host name without a scheme', () => {
    const document = createInitialDocument('a')

    const linked = pasteText(document, 'a', 0, 'https://example.com')
    const plain = pasteText(document, 'a', 0, 'example.com')

    expect(nodeLinks(linked.roots[0]!)).toEqual([{ start: 0, end: 19, url: 'https://example.com' }])
    expect(nodeLinks(plain.roots[0]!)).toEqual([])
  })

  // @requirement PRODUCT.md §13
  it('gives an address its new text when text is pasted inside it, or no hyperlink when that text is no address', () => {
    const document: Document = { roots: [{ id: 'a', text: 'https://example.com', children: [] }] }

    const invalid = pasteText(document, 'a', 5, 'XYZ').roots[0]!
    const valid = pasteText(document, 'a', 15, 'x').roots[0]!

    expect(invalid.text).toBe('httpsXYZ://example.com')
    expect(nodeLinks(invalid)).toEqual([])
    expect(valid.text).toBe('https://examplex.com')
    expect(nodeLinks(valid)).toEqual([{ start: 0, end: 20, url: 'https://examplex.com' }])
  })

  // @requirement PRODUCT.md §13
  // @requirement PRODUCT.md §16.1.3
  it('saves no hyperlink ranges and finds the same hyperlinks after a reload', () => {
    const document: Document = { roots: [{ id: 'a', text: 'https://example.com', children: [] }] }
    const location = { currentParentId: null, selectedNodeId: 'a' }
    const edited = pasteText(document, 'a', 15, 'x')

    const state = serializeState(edited, location)
    const reloaded = parsePersistedState(JSON.parse(JSON.stringify(state)))

    expect(JSON.stringify(state)).not.toContain('links')
    expect(reloaded).toEqual(state)
    expect(nodeLinks(reloaded.document.roots[0]!)).toEqual(nodeLinks(edited.roots[0]!))
    expect(nodeLinks(reloaded.document.roots[0]!)).toEqual([{ start: 0, end: 20, url: 'https://examplex.com' }])
  })

  it('rejects malformed persisted nodes', () => {
    const base = {
      version: 1,
      document: { roots: [{ id: 'a', text: '', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    }

    expect(() => parsePersistedState({ ...base, document: { roots: 'not an array' } })).toThrow('children')
    expect(() => parsePersistedState({ ...base, document: { roots: [{ id: '', text: '', children: [] }] } })).toThrow(
      'node is invalid',
    )
    expect(() => parsePersistedState({ ...base, document: { roots: [{ id: 'a', text: '', children: {} }] } })).toThrow(
      'children',
    )
    expect(() =>
      parsePersistedState({ ...base, document: { roots: [{ id: 'a', text: '', attachment: {}, children: [] }] } }),
    ).toThrow('attachment')
  })

  it('rejects malformed persisted nodes when validating', () => {
    const base = {
      version: 1,
      document: { roots: [{ id: 'a', text: '', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    }

    expect(() => validatePersistedState({ ...base, document: { roots: 'not an array' } })).toThrow('children')
    expect(() =>
      validatePersistedState({ ...base, document: { roots: [{ id: '', text: '', children: [] }] } }),
    ).toThrow('node is invalid')
    expect(() =>
      validatePersistedState({ ...base, document: { roots: [{ id: 'a', text: '', children: {} }] } }),
    ).toThrow('children')
    expect(() =>
      validatePersistedState({ ...base, document: { roots: [{ id: 'a', text: '', attachment: {}, children: [] }] } }),
    ).toThrow('attachment')
    expect(() =>
      validatePersistedState({
        ...base,
        document: { roots: [{ id: 'a', text: '', children: [{ id: 'a', text: '', children: [] }] }] },
      }),
    ).toThrow('unique')
  })

  // @requirement PRODUCT.md §13
  it('handles hyperlink removal, insertion, and range edge cases', () => {
    const linked = pasteText(createInitialDocument('a'), 'a', 0, 'https://example.com')
    const lines = pasteMultilineText(linked, 'a', 0, ['https://example.com', 'next'], ['b']).roots

    expect(removeTextRange(linked, 'a', 4, 4).roots[0]!.text).toBe('https://example.com')
    expect(nodeLinks(removeTextRange(linked, 'a', 0, 4).roots[0]!)).toEqual([])
    expect(lines.map((node) => node.text)).toEqual(['https://example.com', 'nexthttps://example.com'])
    expect(lines.map((node) => nodeLinks(node))).toEqual([[{ start: 0, end: 19, url: 'https://example.com' }], []])
    expect(() => pasteMultilineText(linked, 'a', 0, ['one'], [])).toThrow('one new node ID')
  })

  // @requirement PRODUCT.md §13
  it('finds an address within pasted text', () => {
    const result = pasteText(createInitialDocument('a'), 'a', 0, 'See https://example.com')

    expect(nodeLinks(result.roots[0]!)).toEqual([{ start: 4, end: 23, url: 'https://example.com' }])
  })

  it('migrates version one documents with an empty view and persists a note with an address as version seven', () => {
    const parsed = parsePersistedState({
      version: 1,
      document: { roots: [{ id: 'a', text: 'https://example.com', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })

    expect(parsed.version).toBe(7)
    expect(parsed.view).toEqual({ expandedIds: [] })

    const document = pasteText(parsed.document, 'a', 0, 'https://example.com')

    expect(serializeState(document, parsed.location).version).toBe(7)
  })

  it('migrates a version two document to version seven with every node collapsed', () => {
    const parsed = parsePersistedState({
      version: 2,
      document: { roots: [{ id: 'a', text: '', children: [{ id: 'b', text: '', children: [] }] }] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })

    expect(parsed).toMatchObject({ version: 7, view: { expandedIds: [] } })
  })

  it('persists only expanded ids of nodes the document contains, with the selected row position', () => {
    const document = createFirstChild(createInitialDocument('root'), 'root', 'child')

    const state = serializeState(
      document,
      { currentParentId: null, selectedNodeId: 'child' },
      { expandedIds: new Set(['deleted', 'root']), selectedRowTop: 48 },
    )

    expect(state.view).toEqual({ expandedIds: ['root'], selectedRowTop: 48 })
    expect(parsePersistedState(JSON.parse(JSON.stringify(state)))).toEqual(state)
    expect(serializeState(document, state.location).view).toEqual({ expandedIds: [] })
  })

  it('drops loaded expanded ids that name no node', () => {
    const parsed = parsePersistedState({
      version: 3,
      document: { roots: [{ id: 'a', text: '', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'a' },
      view: { expandedIds: ['missing', 'a'] },
    })

    expect(parsed.view).toEqual({ expandedIds: ['a'] })
  })

  it('builds a parent index that maps every node to its parent or the root collection', () => {
    const document = createFirstChild(createInitialDocument('root'), 'root', 'child')

    const index = buildNodeIndex(document)

    expect(index.get('root')).toBeNull()
    expect(index.get('child')).toBe('root')
    expect(index.has('missing')).toBe(false)
  })

  it('locates a node created by a topology-changing operation', () => {
    const document = createInitialDocument('a')

    const result = insertSiblingAfter(document, 'a', 'b')

    const located = locateNode(result, 'b')

    expect(located?.node.id).toBe('b')
    expect(located?.parent).toBeNull()
    expect(located?.siblings.map((node) => node.id)).toEqual(['a', 'b'])
    expect(located?.index).toBe(1)
  })

  it('does not reuse an index across different documents', () => {
    const first = createInitialDocument('a')
    const second = createFirstChild(createInitialDocument('b'), 'b', 'b-child')

    expect(locateNode(first, 'b-child')).toBeUndefined()
    expect(locateNode(second, 'b-child')?.node.id).toBe('b-child')
    expect(locateNode(first, 'a')?.node.id).toBe('a')
  })

  it('retains the index for each document across interleaved lookups', () => {
    const makeCountingDocument = (prefix: string) => {
      const siblings: TreeNode[] = Array.from({ length: 1000 }, (_, index) => ({
        id: `${prefix}${index}`,
        text: '',
        children: [],
      }))
      let elementReads = 0
      const roots = new Proxy(siblings, {
        get(target, property, receiver) {
          if (typeof property === 'string' && /^\d+$/.test(property)) elementReads += 1
          return Reflect.get(target, property, receiver)
        },
      })
      return {
        document: { roots } as Document,
        reads: () => elementReads,
        reset: () => {
          elementReads = 0
        },
      }
    }

    const first = makeCountingDocument('a')
    const second = makeCountingDocument('b')

    locateNode(first.document, 'a0')
    locateNode(second.document, 'b0')

    first.reset()

    expect(locateNode(first.document, 'a999')?.index).toBe(999)
    expect(first.reads()).toBe(1)

    second.reset()

    expect(locateNode(second.document, 'b999')?.index).toBe(999)
    expect(second.reads()).toBe(1)
  })

  it('resolves a warm lookup with a single sibling access instead of scanning the level', () => {
    const siblings: TreeNode[] = Array.from({ length: 1000 }, (_, index) => ({
      id: `n${index}`,
      text: '',
      children: [],
    }))
    let elementReads = 0
    const roots = new Proxy(siblings, {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) elementReads += 1
        return Reflect.get(target, property, receiver)
      },
    })
    const document: Document = { roots }

    locateNode(document, 'n0')
    elementReads = 0

    const located = locateNode(document, 'n999')

    expect(located?.index).toBe(999)
    expect(elementReads).toBe(1)
  })

  it('keeps the weak subtree cache independent of the number of ordinary leaves', () => {
    const children = Array.from({ length: 200 }, (_, i) => ({ id: String(i), text: 'Note', children: [] }))
    const document = { roots: [{ id: 'folder', text: 'Folder', children }] }
    const leaves = new Set<unknown>(children)
    const additions = vi.spyOn(WeakSet.prototype, 'add')
    try {
      visitStarredNodes(document, () => {
        throw new Error('No node in this folder is starred')
      })

      expect(additions.mock.calls.filter(([key]) => leaves.has(key))).toHaveLength(0)
    } finally {
      additions.mockRestore()
    }
  })

  it('prepares stars on demand and releases the order with the document index', () => {
    let reads = 0
    const leaf: TreeNode = {
      id: 'leaf',
      text: 'Todo',
      get starred() {
        reads++
        return true as const
      },
      children: [],
    }
    const source = { roots: [leaf, { id: 'other', text: 'Other', children: [] }] }
    buildNodeIndex(source)
    const edited = editNodeText(source, 'other', 'Updated')
    expect(reads).toBe(0)

    const ids: string[] = []
    const visit = (node: TreeNode): void => {
      ids.push(node.id)
    }
    visitStarredNodes(edited, visit)
    visitStarredNodes(edited, visit)
    expect(reads).toBe(1)

    releaseNodeIndex(edited)
    visitStarredNodes(edited, visit)

    expect(reads).toBe(2)
    expect(ids).toEqual(['leaf', 'leaf', 'leaf'])
  })

  it('rebuilds a released document index on the next lookup', () => {
    const siblings: TreeNode[] = Array.from({ length: 1000 }, (_, index) => ({
      id: `n${index}`,
      text: '',
      children: [],
    }))
    let elementReads = 0
    const roots = new Proxy(siblings, {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) elementReads += 1
        return Reflect.get(target, property, receiver)
      },
    })
    const document: Document = { roots }

    locateNode(document, 'n0')
    releaseNodeIndex(document)
    elementReads = 0

    const located = locateNode(document, 'n999')

    expect(located?.index).toBe(999)
    expect(elementReads).toBe(1001)
  })

  it('resolves a warm lookup without traversing unrelated subtrees', () => {
    const unrelatedChildren: TreeNode[] = [{ id: 'unrelated-child', text: '', children: [] }]
    const unrelated: TreeNode = { id: 'unrelated', text: '', children: unrelatedChildren }
    let unrelatedReads = 0
    Object.defineProperty(unrelated, 'children', {
      configurable: true,
      enumerable: true,
      get() {
        unrelatedReads += 1
        return unrelatedChildren
      },
    })
    const document: Document = {
      roots: [{ id: 'target', text: '', children: [{ id: 'target-child', text: '', children: [] }] }, unrelated],
    }

    locateNode(document, 'target-child')
    unrelatedReads = 0

    expect(locateNode(document, 'target-child')?.node.id).toBe('target-child')
    expect(unrelatedReads).toBe(0)
  })

  it('inherits the derived attachment ids for a path-copied result without rescanning', () => {
    const related: TreeNode = {
      id: 'target',
      text: '',
      children: [
        { id: 'target-child', text: '', attachment: { id: 'target-image', mimeType: 'image/png' }, children: [] },
      ],
    }
    const unrelatedChildren: TreeNode[] = [{ id: 'unrelated-child', text: '', children: [] }]
    const unrelated: TreeNode = { id: 'unrelated', text: '', children: unrelatedChildren }
    let unrelatedReads = 0
    Object.defineProperty(unrelated, 'children', {
      configurable: true,
      enumerable: true,
      get() {
        unrelatedReads += 1
        return unrelatedChildren
      },
    })
    const document: Document = { roots: [related, unrelated] }

    expect([...collectAttachmentIds(document)]).toEqual(['target-image'])

    locateNode(document, 'target-child')
    unrelatedReads = 0

    const inserted = insertSiblingAfter(document, 'target-child', 'new-after')
    const added = insertSiblingAfter(document, 'target-child', 'new-image', '', {
      id: 'added-image',
      mimeType: 'image/png',
    })

    expect([...collectAttachmentIds(inserted)].sort()).toEqual(['target-image'])
    expect([...collectAttachmentIds(added)].sort()).toEqual(['added-image', 'target-image'])
    expect(unrelatedReads).toBe(0)
  })

  it('tracks attachment id changes when attaching an image', () => {
    const empty = createInitialDocument('a')
    const attached = attachImage(empty, 'a', { id: 'one', mimeType: 'image/png' })

    expect([...collectAttachmentIds(attached)]).toEqual(['one'])

    const same = attachImage(attached, 'a', { id: 'one', mimeType: 'image/png' })

    expect([...collectAttachmentIds(same)]).toEqual(['one'])

    const replaced = attachImage(attached, 'a', { id: 'two', mimeType: 'image/png' })

    expect([...collectAttachmentIds(replaced)]).toEqual(['two'])
  })

  it('removes an attachment id only when the last referencing node is deleted', () => {
    const document: Document = {
      roots: [
        { id: 'a', text: '', attachment: { id: 'shared', mimeType: 'image/png' }, children: [] },
        { id: 'b', text: '', attachment: { id: 'shared', mimeType: 'image/png' }, children: [] },
      ],
    }

    collectAttachmentIds(document)

    const withoutA = deleteNode(document, 'a')

    expect([...collectAttachmentIds(withoutA)]).toEqual(['shared'])

    const withoutB = deleteNode(withoutA, 'b')

    expect([...collectAttachmentIds(withoutB)]).toEqual([])
  })

  it('shares one attachment summary across path-copied text edits', () => {
    const document = attachImage(createInitialDocument('root'), 'root', { id: 'a', mimeType: 'image/png' })
    const first = attachmentSummary(document)
    const second = attachmentSummary(editNodeText(document, 'root', 'changed'))

    expect(second).toBe(first)
    expect([...second.keys()]).toEqual(['a'])
  })

  it('replaces the attachment summary when membership changes', () => {
    const document = attachImage(createInitialDocument('root'), 'root', { id: 'a', mimeType: 'image/png' })
    const first = attachmentSummary(document)

    const edited = editNodeText(document, 'root', 'changed')

    expect(attachmentSummary(edited)).toBe(first)
    expect(
      attachmentSummary(insertSiblingAfter(edited, 'root', 'new', '', { id: 'b', mimeType: 'image/png' })),
    ).not.toBe(first)
    expect([...attachmentSummary(deleteNode(edited, 'root')).keys()]).toEqual([])
  })

  it('returns a defensive attachment id copy without exposing the cached summary', () => {
    const document = attachImage(createInitialDocument('root'), 'root', { id: 'a', mimeType: 'image/png' })
    const summary = attachmentSummary(document)

    const collected = collectAttachmentIds(document)

    collected.add('mutated')

    expect([...summary.keys()]).toEqual(['a'])
    expect([...collectAttachmentIds(document)]).toEqual(['a'])
    expect(collected).not.toBe(summary as unknown as Set<string>)
  })

  it('exposes read-only document and node collections', () => {
    const document = createInitialDocument('root')
    const mutateRoots = (): void => {
      // @ts-expect-error Document roots are read-only.
      document.roots.push({ id: 'other', text: '', children: [] })
    }
    const mutateNode = (): void => {
      const node = document.roots[0]!
      // @ts-expect-error Node children are read-only.
      node.children.push({ id: 'child', text: '', children: [] })
      // @ts-expect-error Node text is read-only.
      node.text = 'changed'
    }

    expect(mutateRoots).toBeTypeOf('function')
    expect(mutateNode).toBeTypeOf('function')
  })
})

describe('normalizeVisibleLocation', () => {
  const collapsed = (): boolean => false
  const expandedOnly =
    (...ids: string[]) =>
    (id: string): boolean =>
      ids.includes(id)

  it('returns a location already at the displayed level unchanged', () => {
    const document = createFirstChild(createInitialDocument('parent'), 'parent', 'child')
    const location = { currentParentId: 'parent', selectedNodeId: 'child' }

    expect(normalizeVisibleLocation(document, location, collapsed)).toEqual(location)
  })

  it('returns the current parent heading unchanged', () => {
    const document = createFirstChild(createInitialDocument('parent'), 'parent', 'child')
    const location = { currentParentId: 'parent', selectedNodeId: 'parent' }

    expect(normalizeVisibleLocation(document, location, collapsed)).toEqual(location)
  })

  it('walks a descendant back to the direct child of a non-null current parent', () => {
    const document = createFirstChild(
      createFirstChild(createInitialDocument('parent'), 'parent', 'child'),
      'child',
      'grandchild',
    )

    expect(
      normalizeVisibleLocation(document, { currentParentId: 'parent', selectedNodeId: 'grandchild' }, collapsed),
    ).toEqual({
      currentParentId: 'parent',
      selectedNodeId: 'child',
    })
  })

  it('walks a descendant back to the top-level root when the current parent is null', () => {
    const document = createFirstChild(
      createFirstChild(createInitialDocument('root'), 'root', 'child'),
      'child',
      'grandchild',
    )

    expect(
      normalizeVisibleLocation(document, { currentParentId: null, selectedNodeId: 'grandchild' }, collapsed),
    ).toEqual({
      currentParentId: null,
      selectedNodeId: 'root',
    })
  })

  it('keeps a descendant whose every ancestor below the current parent is expanded', () => {
    const document = createFirstChild(
      createFirstChild(createInitialDocument('root'), 'root', 'child'),
      'child',
      'grandchild',
    )
    const location = { currentParentId: null, selectedNodeId: 'grandchild' }

    expect(normalizeVisibleLocation(document, location, expandedOnly('root', 'child'))).toBe(location)
  })

  it('selects the outermost collapsed ancestor, ignoring expansion above the current parent', () => {
    const document = createFirstChild(
      createFirstChild(createFirstChild(createInitialDocument('parent'), 'parent', 'child'), 'child', 'grandchild'),
      'grandchild',
      'leaf',
    )

    expect(
      normalizeVisibleLocation(document, { currentParentId: 'parent', selectedNodeId: 'leaf' }, expandedOnly('child')),
    ).toEqual({ currentParentId: 'parent', selectedNodeId: 'grandchild' })
  })
})
