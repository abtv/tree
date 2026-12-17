import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { propertyRuns } from '../test/property-runs'
import {
  assertDocument,
  attachImage,
  attachmentSummary,
  cloneNode,
  cloneNodeWithNewIds,
  collectAttachmentIds,
  createFirstChild,
  deleteLink,
  deleteNode,
  editNodeContent,
  ensureRoot,
  insertSiblingAfter,
  insertSiblingBefore,
  insertSubtreeSiblings,
  isHttpUrl,
  isValidLocation,
  joinSiblingRange,
  reconcileLinkTextEdit,
  locateNode,
  moveSubtree,
  nodePath,
  parsePersistedState,
  pasteMultilineText,
  pasteText,
  removeTextRange,
  replaceLinkedTextRanges,
  replaceSiblingRange,
  serializeState,
  shiftSiblingRange,
  splitNode,
  toggleStrikethrough,
  validatePersistedState,
  MAX_DOCUMENT_DEPTH,
  MAX_DOCUMENT_DEPTH_ERROR,
  type Document,
  type LinkRange,
  type LocatedNode,
  type Location,
  type TreeNode,
} from './document'

function moveSibling(document: Document, id: string, index: number): Document {
  const parentId = locateNode(document, id)!.parent?.id ?? null
  const result = moveSubtree(document, id, parentId, index)
  if (result.kind !== 'moved') throw new Error(`Expected a sibling move, got ${result.kind}`)
  return result.document
}

interface RawNode {
  text: string
  hasAttachment: boolean
  struckThrough: boolean
  starred: boolean
  children: RawNode[]
}

function rawNode(depth: number): fc.Arbitrary<RawNode> {
  if (depth === 0) {
    return fc.record<RawNode>({
      text: fc.string(),
      hasAttachment: fc.boolean(),
      struckThrough: fc.boolean(),
      starred: fc.boolean(),
      children: fc.constant<RawNode[]>([]),
    })
  }
  return fc.record<RawNode>({
    text: fc.string(),
    hasAttachment: fc.boolean(),
    struckThrough: fc.boolean(),
    starred: fc.boolean(),
    children: fc.array(rawNode(depth - 1), { maxLength: 3 }),
  })
}

const forest = fc.array(rawNode(2), { minLength: 1, maxLength: 4 })

function materialize(rawForest: RawNode[]): Document {
  let counter = 0
  const build = (raw: RawNode): TreeNode => {
    const id = `n${counter++}`
    const children = raw.children.map(build)
    return {
      id,
      text: raw.text,
      ...(raw.hasAttachment ? { attachment: { id: `a${id}`, mimeType: 'image/png' as const } } : {}),
      ...(raw.struckThrough ? { struckThrough: true as const } : {}),
      ...(raw.starred ? { starred: true as const } : {}),
      children,
    }
  }
  return { roots: rawForest.map(build) }
}

function allNodes(document: Document): TreeNode[] {
  const nodes: TreeNode[] = []
  const visit = (node: TreeNode): void => {
    nodes.push(node)
    node.children.forEach(visit)
  }
  document.roots.forEach(visit)
  return nodes
}

function allIds(document: Document): string[] {
  return allNodes(document).map((node) => node.id)
}

function maxDepth(document: Document): number {
  let maximum = 0
  const stack = document.roots.map((node) => ({ node, depth: 1 }))
  while (stack.length > 0) {
    const entry = stack.pop()!
    maximum = Math.max(maximum, entry.depth)
    entry.node.children.forEach((child) => stack.push({ node: child, depth: entry.depth + 1 }))
  }
  return maximum
}

function heightOf(node: TreeNode): number {
  let maximum = 0
  const stack = [{ node, depth: 1 }]
  while (stack.length > 0) {
    const entry = stack.pop()!
    maximum = Math.max(maximum, entry.depth)
    entry.node.children.forEach((child) => stack.push({ node: child, depth: entry.depth + 1 }))
  }
  return maximum
}

function subtreeIds(node: TreeNode): string[] {
  const ids: string[] = []
  const visit = (current: TreeNode): void => {
    ids.push(current.id)
    current.children.forEach(visit)
  }
  visit(node)
  return ids
}

function pick(document: Document, seed: number): TreeNode {
  const nodes = allNodes(document)
  return nodes[seed % nodes.length]!
}

function locationFor(document: Document, node: TreeNode): Location {
  const located = locateNode(document, node.id)!
  return { currentParentId: located.parent?.id ?? null, selectedNodeId: node.id }
}

function clamp(value: number, length: number): number {
  return Math.max(0, Math.min(length, value))
}

function positionOf(text: string, cursor: number): number {
  const position = clamp(cursor, text.length)
  if (position > 0 && position < text.length) {
    const before = text.charCodeAt(position - 1)
    const after = text.charCodeAt(position)
    if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) {
      return position - 1
    }
  }
  return position
}

/** A node text with non-overlapping HTTP(S) links separated by ordinary text. */
const linkedText = fc
  .array(
    fc.tuple(
      fc.string({ maxLength: 8 }).map((segment) => segment.replace(/\s/g, 'x')),
      fc.webUrl().filter(isHttpUrl),
    ),
    { maxLength: 3 },
  )
  .map((parts) => {
    let text = ''
    const links: LinkRange[] = []
    for (const [prefix, url] of parts) {
      if (text.length > 0) text += ' '
      text += prefix
      links.push({ start: text.length, end: text.length + url.length, url })
      text += url
    }
    return { text, links }
  })

/** Asserts the link-text invariant: each link covers exactly the text its URL names. */
function expectLinksAligned(text: string, links: readonly LinkRange[]): void {
  let previousEnd = 0
  for (const link of links) {
    expect(link.end).toBeGreaterThan(link.start)
    expect(text.slice(link.start, link.end)).toBe(link.url)
    expect(isHttpUrl(link.url)).toBe(true)
    expect(link.start).toBeGreaterThanOrEqual(previousEnd)

    previousEnd = link.end
  }
}

function expectDocumentLinksAligned(document: Document): void {
  for (const node of allNodes(document)) expectLinksAligned(node.text, node.links ?? [])
}

interface NormalizedLocation {
  nodeId: string
  parentId: string | null
  siblingIds: string[]
  index: number
  ancestorIds: string[]
}

function normalizeLocation(located: LocatedNode | undefined): NormalizedLocation | undefined {
  if (located === undefined) return undefined
  return {
    nodeId: located.node.id,
    parentId: located.parent?.id ?? null,
    siblingIds: located.siblings.map((node) => node.id),
    index: located.index,
    ancestorIds: located.ancestors.map((node) => node.id),
  }
}

function locateNodeReference(document: Document, id: string): NormalizedLocation | undefined {
  const parents = new Map<TreeNode, TreeNode | null>()
  const stack: TreeNode[] = []
  for (let index = document.roots.length - 1; index >= 0; index -= 1) {
    const node = document.roots[index]!
    parents.set(node, null)
    stack.push(node)
  }
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node.id === id) {
      const parent = parents.get(node) ?? null
      const siblings = parent === null ? document.roots : parent.children
      const ancestors: string[] = []
      let current = parent
      while (current !== null) {
        ancestors.push(current.id)
        current = parents.get(current) ?? null
      }
      ancestors.reverse()
      return {
        nodeId: node.id,
        parentId: parent?.id ?? null,
        siblingIds: siblings.map((sibling) => sibling.id),
        index: siblings.indexOf(node),
        ancestorIds: ancestors,
      }
    }
    for (let index = node.children.length - 1; index >= 0; index -= 1) {
      const child = node.children[index]!
      parents.set(child, node)
      stack.push(child)
    }
  }
  return undefined
}

describe('document invariants', () => {
  it('accepts only safe attachment identifiers across generated persisted states', () => {
    const safeId = fc
      .array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'), {
        minLength: 1,
        maxLength: 48,
      })
      .map((characters) => characters.join(''))

    fc.assert(
      fc.property(safeId, (attachmentId) => {
        const state = {
          version: 2,
          document: {
            roots: [{ id: 'root', text: '', attachment: { id: attachmentId, mimeType: 'image/png' }, children: [] }],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        }

        expect(validatePersistedState(state)).toBe(state)
      }),
    )
  })

  it('round-trips any valid document and location through serialization', () => {
    fc.assert(
      fc.property(forest, fc.nat(), (rawForest, seed) => {
        const document = materialize(rawForest)

        expect(maxDepth(document)).toBeLessThanOrEqual(MAX_DOCUMENT_DEPTH)

        const node = pick(document, seed)

        const state = serializeState(document, locationFor(document, node))

        expect(state.document).toBe(document)
        expect(validatePersistedState(state)).toBe(state)
        expect(parsePersistedState(JSON.parse(JSON.stringify(state)))).toEqual(state)
      }),
    )
  })

  // @requirement PRODUCT.md §16.1.3
  it('opens notes saved with any tab list at their saved place and saves them without it', () => {
    // Ids beyond the generated nodes name nodes the document does not contain.
    const id = fc.nat({ max: 40 }).map((value) => `n${value}`)
    const place = fc.record({ currentParentId: fc.option(id, { nil: null }), selectedNodeId: id })
    const tab = fc.record(
      {
        location: place,
        selectedRowTop: fc.integer({ min: -5, max: 50 }),
        trash: fc.boolean(),
        pinned: fc.boolean(),
        keyword: fc.string(),
      },
      { requiredKeys: [] },
    )
    const legacyTabs = fc.oneof(
      fc.record({ active: fc.integer({ min: -1, max: 5 }), list: fc.array(tab, { maxLength: 5 }) }),
      fc.jsonValue(),
    )
    fc.assert(
      fc.property(forest, fc.nat(), legacyTabs, (rawForest, seed, workspaceTabs) => {
        const document = materialize(rawForest)
        const location = locationFor(document, pick(document, seed))
        const current = serializeState(document, location, { expandedIds: [], selectedRowTop: 30 })
        const stored = { ...current, version: 9, view: { ...current.view, workspaceTabs } }

        const parsed = parsePersistedState(JSON.parse(JSON.stringify(stored)))
        const saved = serializeState(parsed.document, parsed.location, parsed.view)

        expect(validatePersistedState(stored)).toStrictEqual({ ...current, version: 9 })
        expect(stored.view.workspaceTabs).toBe(workspaceTabs)
        expect(parsed).toEqual(current)
        expect(saved).toEqual(current)
        expect(saved.view).not.toHaveProperty('workspaceTabs')
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('never places a pasted sibling subtree or sibling range replacement below the maximum depth', () => {
    const chain = (depth: number): { document: Document; deepestId: string } => {
      let node: TreeNode = { id: `n${depth - 1}`, text: '', children: [] }
      for (let index = depth - 2; index >= 0; index -= 1) {
        node = { id: `n${index}`, text: '', children: [node] }
      }
      return { document: { roots: [node] }, deepestId: `n${depth - 1}` }
    }

    fc.assert(
      fc.property(fc.integer({ min: 1, max: MAX_DOCUMENT_DEPTH }), forest, (targetDepth, rawSources) => {
        const { document, deepestId } = chain(targetDepth)
        const before = JSON.parse(JSON.stringify(document)) as Document
        const sources = rawSources.map((raw) => materialize([raw]).roots[0]!)
        const tallest = sources.reduce((current, candidate) =>
          heightOf(candidate) > heightOf(current) ? candidate : current,
        )
        const overDepth = targetDepth + heightOf(tallest) - 1 > MAX_DOCUMENT_DEPTH
        let nextId = 0
        const createId = (): string => `copy-${nextId++}`

        if (overDepth) {
          expect(() => insertSubtreeSiblings(document, deepestId, 'after', [tallest], createId)).toThrow(
            MAX_DOCUMENT_DEPTH_ERROR,
          )
          expect(() => replaceSiblingRange(document, deepestId, 1, sources)).toThrow(MAX_DOCUMENT_DEPTH_ERROR)
          expect(JSON.parse(JSON.stringify(document))).toEqual(before)

          return
        }

        const inserted = insertSubtreeSiblings(document, deepestId, 'after', [tallest], createId)

        expect(maxDepth(inserted)).toBeLessThanOrEqual(MAX_DOCUMENT_DEPTH)

        const replaced = replaceSiblingRange(document, deepestId, 1, sources)

        expect(maxDepth(replaced)).toBeLessThanOrEqual(MAX_DOCUMENT_DEPTH)
      }),
    )
  })

  it('splitNode reconstructs the text and keeps the image and children on the original', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: -2, max: 40 }), (rawForest, seed, cursor) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        const before = locateNode(document, node.id)!.node

        const result = splitNode(document, node.id, cursor, 'split-node')
        const located = locateNode(result, node.id)!
        const created = located.siblings[located.index + 1]!
        const position = positionOf(before.text, cursor)

        expect(located.node.text + created.text).toBe(before.text)
        expect(located.node.text).toBe(before.text.slice(0, position))
        expect(created.text).toBe(before.text.slice(position))
        expect(created.attachment).toBeUndefined()
        expect(located.node.attachment).toEqual(before.attachment)
        expect(located.node.children).toEqual(before.children)
      }),
    )
  })

  it('insertSiblingBefore preserves the selected node and places one empty sibling before it', () => {
    fc.assert(
      fc.property(forest, fc.nat(), (rawForest, seed) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        const before = locateNode(document, node.id)!

        const result = insertSiblingBefore(document, node.id, 'inserted')
        const located = locateNode(result, node.id)!
        const created = located.siblings[located.index - 1]

        expect(created).toEqual({ id: 'inserted', text: '', children: [] })
        expect(located.node).toEqual(before.node)
        expect(allIds(result)).toContain('inserted')
        expect(subtreeIds(located.node)).toEqual(subtreeIds(before.node))
      }),
    )
  })

  it('pasteText inserts at the clamped cursor and leaves every other node intact', () => {
    fc.assert(
      fc.property(
        forest,
        fc.nat(),
        fc.integer({ min: -2, max: 40 }),
        fc.string(),
        (rawForest, seed, cursor, insert) => {
          const document = materialize(rawForest)
          const node = pick(document, seed)
          const before = locateNode(document, node.id)!.node

          const result = pasteText(document, node.id, cursor, insert)
          const after = locateNode(result, node.id)!.node
          const position = positionOf(before.text, cursor)

          expect(after.text).toBe(before.text.slice(0, position) + insert + before.text.slice(position))
          expect(allIds(result)).toEqual(allIds(document))
        },
      ),
    )
  })

  it('keeps a pasted HTTP link range aligned with its URL text', () => {
    fc.assert(
      fc.property(fc.integer({ min: -10, max: 10 }), (cursor) => {
        const document = { roots: [{ id: 'root', text: 'prefix', children: [] }] }

        const result = pasteText(document, 'root', cursor, 'https://example.com')
        const node = result.roots[0]!
        const link = node.links?.[0]

        expect(link).toBeDefined()
        expect(node.text.slice(link!.start, link!.end)).toBe(link!.url)
      }),
    )
  })

  it('projects only the explicit rich links on each pasted line, even with empty lines and reversed input', () => {
    const url = 'https://example.test'
    const line = fc.array(fc.boolean(), { maxLength: 5 })

    fc.assert(
      fc.property(fc.array(line, { minLength: 2, maxLength: 12 }), fc.boolean(), (rows, reverse) => {
        const lines = rows.map((row) => row.map(() => url).join(' '))
        const ids = lines.slice(1).map((_, index) => `pasted-${index}`)
        const expected = rows.map((row) =>
          row.flatMap((linked, index) => {
            const start = index * (url.length + 1)
            return linked ? [{ start, end: start + url.length, url }] : []
          }),
        )
        let offset = 0
        const links = expected.flatMap((row, index) => {
          const ranges = row.map(({ start, end }) => ({ start: offset + start, end: offset + end, url }))
          offset += lines[index]!.length + 1
          return ranges
        })

        const result = pasteMultilineText(
          { roots: [{ id: 'target', text: '', children: [] }] },
          'target',
          0,
          lines,
          ids,
          reverse ? links.toReversed() : links,
        )

        expect(result.roots.map((node) => node.links ?? [])).toEqual(expected)
      }),
    )
  })

  it('pasteMultilineText inserts the lines and moves the image to the final node', () => {
    fc.assert(
      fc.property(
        forest,
        fc.nat(),
        fc.integer({ min: -2, max: 40 }),
        fc.array(fc.string(), { minLength: 2, maxLength: 4 }),
        (rawForest, seed, cursor, lines) => {
          const document = materialize(rawForest)
          const node = pick(document, seed)
          const before = locateNode(document, node.id)!.node
          const position = positionOf(before.text, cursor)
          const suffix = before.text.slice(position)
          const ids = lines.slice(1).map((_, index) => `pasted-${index}`)

          const result = pasteMultilineText(document, node.id, cursor, lines, ids)
          const located = locateNode(result, node.id)!
          const created = located.siblings.slice(located.index + 1, located.index + 1 + ids.length)

          expect(located.node.text).toBe(before.text.slice(0, position) + lines[0])
          expect(located.node.attachment).toBeUndefined()
          expect(created.map((entry) => entry.id)).toEqual(ids)
          expect(created.map((entry) => entry.text)).toEqual(
            lines.slice(1).map((line, index) => (index === lines.length - 2 ? line + suffix : line)),
          )
          expect(created.at(-1)!.attachment).toEqual(before.attachment)
        },
      ),
    )
  })

  it('moveSubtree permutes siblings and preserves subtrees and ids', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: -2, max: 20 }), (rawForest, seed, destination) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        const located = locateNode(document, node.id)!

        const result = moveSibling(document, node.id, destination)
        const moved = locateNode(result, node.id)!

        expect(
          moved.siblings
            .map((entry) => entry.id)
            .slice()
            .sort(),
        ).toEqual(
          located.siblings
            .map((entry) => entry.id)
            .slice()
            .sort(),
        )
        expect(moved.node.children).toEqual(located.node.children)
        expect(allIds(result).slice().sort()).toEqual(allIds(document).slice().sort())
      }),
    )
  })

  it('shiftSiblingRange keeps every node, retains the range, and changes its depth by exactly one level', () => {
    fc.assert(
      fc.property(
        forest,
        fc.nat(),
        fc.integer({ min: 1, max: 3 }),
        fc.constantFrom('in' as const, 'out' as const),
        (rawForest, seed, count, direction) => {
          const document = materialize(rawForest)
          const first = pick(document, seed)
          const before = locateNode(document, first.id)!

          const result = shiftSiblingRange(document, first.id, count, direction)
          if (result.kind !== 'moved') {
            expect(result.kind).toBe('impossible')

            return
          }
          const range = before.siblings.slice(before.index, before.index + count)

          expect(allIds(result.document).slice().sort()).toEqual(allIds(document).slice().sort())
          expect(attachmentSummary(result.document)).toEqual(attachmentSummary(document))

          const after = locateNode(result.document, first.id)!

          expect(after.ancestors.length).toBe(before.ancestors.length + (direction === 'in' ? 1 : -1))

          const placed = after.siblings.slice(after.index, after.index + count)

          expect(placed.map((node) => node.id)).toEqual(range.map((node) => node.id))

          // Moved subtrees are reused, not copied.
          placed.forEach((node, index) => expect(node).toBe(range[index]))

          assertDocument(result.document)
        },
      ),
    )
  })

  it('shiftSiblingRange out restores the document after in, keeping every node state', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: 1, max: 3 }), (rawForest, seed, count) => {
        const document = materialize(rawForest)
        const first = pick(document, seed)
        const shifted = shiftSiblingRange(document, first.id, count, 'in')
        if (shifted.kind !== 'moved') return

        expect(allIds(shifted.document)).toEqual(allIds(document))

        const restored = shiftSiblingRange(shifted.document, first.id, count, 'out')

        expect(restored.kind).toBe('moved')
        if (restored.kind === 'moved') expect(restored.document).toEqual(document)
      }),
    )
  })

  it('moveSubtree keeps the moved subtree and its inverse restores the document with every node state', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.nat(), fc.integer({ min: -1, max: 6 }), (rawForest, seed, parentSeed, index) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        const before = locateNode(document, node.id)!
        const nodes = allNodes(document)
        const slot = parentSeed % (nodes.length + 1)
        const parentId = slot === nodes.length ? null : nodes[slot]!.id

        const result = moveSubtree(document, node.id, parentId, index)
        if (result.kind === 'impossible') {
          expect(parentId !== null && subtreeIds(node).includes(parentId)).toBe(true)

          return
        }
        if (result.kind === 'too-deep') {
          const landing = parentId === null ? 1 : locateNode(document, parentId)!.ancestors.length + 2

          expect(landing + heightOf(node) - 1).toBeGreaterThan(MAX_DOCUMENT_DEPTH)

          return
        }

        expect(allIds(result.document).slice().sort()).toEqual(allIds(document).slice().sort())
        expect(attachmentSummary(result.document)).toEqual(attachmentSummary(document))

        const after = locateNode(result.document, node.id)!

        expect(after.node).toBe(node)
        expect(after.parent?.id ?? null).toBe(parentId)

        const siblingCount = (parentId === null ? document.roots : locateNode(document, parentId)!.node.children).length
        const expectedLength =
          siblingCount - (before.parent?.id === parentId || (before.parent === null && parentId === null) ? 1 : 0)

        expect(after.index).toBe(Math.max(0, Math.min(index, expectedLength)))
        assertDocument(result.document)

        const restored = moveSubtree(result.document, node.id, before.parent?.id ?? null, before.index)

        expect(restored.kind).toBe('moved')
        if (restored.kind === 'moved') expect(restored.document).toEqual(document)
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('joinSiblingRange merges only the later nodes, keeps every other node and attachment, and shares children', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: 1, max: 4 }), (rawForest, seed, count) => {
        const document = materialize(rawForest)
        const first = pick(document, seed)
        const before = locateNode(document, first.id)!

        const result = joinSiblingRange(document, first.id, count)
        const range = before.siblings.slice(before.index, before.index + count)
        if (count < 2 || before.index + count > before.siblings.length) {
          expect(result.kind).toBe('impossible')

          return
        }
        const attached = range.filter((node) => node.attachment !== undefined)
        if (attached.length > 1) {
          expect(result.kind).toBe('attachments')

          return
        }
        if (result.kind !== 'joined') throw new Error(`expected a join, got ${result.kind}`)
        const mergedIds = new Set(range.slice(1).map((node) => node.id))

        expect(allIds(result.document)).toEqual(allIds(document).filter((id) => !mergedIds.has(id)))
        expect(attachmentSummary(result.document)).toEqual(attachmentSummary(document))

        const after = locateNode(result.document, first.id)!

        expect(after.node.attachment).toBe(attached[0]?.attachment)

        const children = range.flatMap((node) => node.children)

        expect(after.node.children).toHaveLength(children.length)

        after.node.children.forEach((child, index) => expect(child).toBe(children[index]))

        expect(after.siblings.length).toBe(before.siblings.length - (count - 1))
        expect(after.node.text).toBe(range.map((node) => node.text).join(''))
        expect(result.cursor).toBeGreaterThanOrEqual(0)
        expect(result.cursor).toBeLessThanOrEqual(after.node.text.length)
        assertDocument(result.document)
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('toggleStrikethrough changes only the selected sibling nodes while sharing unrelated branches', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.nat(), (rawForest, seed, otherSeed) => {
        const document = materialize(rawForest)
        const anchor = pick(document, seed)
        const located = locateNode(document, anchor.id)!
        const focus = located.siblings[otherSeed % located.siblings.length]!
        const start = Math.min(located.index, located.siblings.indexOf(focus))
        const end = Math.max(located.index, located.siblings.indexOf(focus))
        const range = located.siblings.slice(start, end + 1)
        const strike = !range.every((node) => node.struckThrough === true)

        const result = toggleStrikethrough(document, anchor.id, focus.id)!
        const rangeIds = new Set(range.map((node) => node.id))
        const ancestorIds = new Set(located.ancestors.map((ancestor) => ancestor.id))

        expect(allIds(result)).toEqual(allIds(document))
        expect(attachmentSummary(result)).toEqual(attachmentSummary(document))

        const before = new Map(allNodes(document).map((node) => [node.id, node]))
        for (const node of allNodes(result)) {
          const original = before.get(node.id)!

          if (rangeIds.has(node.id)) {
            expect(node.struckThrough === true).toBe(strike)
            expect(node.text).toBe(original.text)
            expect(node.links).toBe(original.links)
            expect(node.attachment).toBe(original.attachment)
            expect(node.children).toBe(original.children)
          } else if (ancestorIds.has(node.id)) {
            expect(node.struckThrough).toBe(original.struckThrough)
          } else {
            expect(node).toBe(original)
          }
        }

        if (strike && range.every((node) => node.struckThrough !== true)) {
          expect(toggleStrikethrough(result, anchor.id, focus.id)).toEqual(document)
        }
        assertDocument(result)
        expect(
          parsePersistedState(JSON.parse(JSON.stringify(serializeState(result, locationFor(result, anchor))))),
        ).toEqual(serializeState(result, locationFor(result, anchor)))
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('toggleStrikethrough rejects ends that are not siblings', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.nat(), (rawForest, seed, otherSeed) => {
        const document = materialize(rawForest)
        const anchor = pick(document, seed)
        const other = pick(document, otherSeed)
        if (locateNode(document, anchor.id)!.siblings.includes(other)) return

        expect(toggleStrikethrough(document, anchor.id, other.id)).toBeUndefined()
      }),
    )
  })

  it('moving a sibling to its current index preserves the document', () => {
    fc.assert(
      fc.property(forest, fc.nat(), (rawForest, seed) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        const index = locateNode(document, node.id)!.index

        const result = moveSibling(document, node.id, index)

        expect(allIds(result)).toEqual(allIds(document))
      }),
    )
  })

  it('deleteNode removes exactly the selected subtree', () => {
    fc.assert(
      fc.property(forest, fc.nat(), (rawForest, seed) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        const removed = subtreeIds(node)

        const result = deleteNode(document, node.id)
        const remaining = allIds(result)

        expect(remaining.length).toBe(allIds(document).length - removed.length)
        for (const id of removed) {
          expect(remaining).not.toContain(id)
        }
      }),
    )
  })

  it('locates every node with a path ending at it and a valid location', () => {
    fc.assert(
      fc.property(forest, (rawForest) => {
        const document = materialize(rawForest)
        const nodes = allNodes(document)

        for (const node of nodes) {
          const located = locateNode(document, node.id)!

          expect(located.node.id).toBe(node.id)
          expect(nodePath(document, node.id).at(-1)!.id).toBe(node.id)
          expect(nodePath(document, node.id).length).toBe(located.ancestors.length + 1)
          expect(isValidLocation(document, locationFor(document, node))).toBe(true)
        }

        expect(collectAttachmentIds(document).size).toBe(nodes.filter((node) => node.attachment !== undefined).length)
      }),
    )
  })

  it('rejects duplicate node ids', () => {
    fc.assert(
      fc.property(forest, (rawForest) => {
        const document = materialize(rawForest)
        const duplicate: Document = {
          roots: [...document.roots, { ...cloneNode(document.roots[0]!), children: [] }],
        }

        expect(() => assertDocument(duplicate)).toThrow('unique')
      }),
    )
  })

  it('accepts a location only when its parent contains the selected node', () => {
    fc.assert(
      fc.property(forest, fc.nat(), (rawForest, seed) => {
        const document = materialize(rawForest)
        const selected = pick(document, seed)

        expect(isValidLocation(document, { currentParentId: null, selectedNodeId: selected.id })).toBe(true)

        for (const parent of allNodes(document)) {
          expect(isValidLocation(document, { currentParentId: parent.id, selectedNodeId: selected.id })).toBe(
            subtreeIds(parent).includes(selected.id),
          )
        }
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('rejects a location that does not match the tree', () => {
    fc.assert(
      fc.property(forest, fc.nat(), (rawForest, seed) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)

        expect(() => serializeState(document, { currentParentId: 'missing', selectedNodeId: node.id })).toThrow()
      }),
    )
  })

  it('does not mutate its input document for any operation', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: -2, max: 40 }), fc.string(), (rawForest, seed, cursor, text) => {
        const document = materialize(rawForest)
        const before = JSON.parse(JSON.stringify(document)) as Document
        const node = pick(document, seed)

        editNodeContent(document, node.id, text, [])
        deleteLink(document, node.id, cursor)
        removeTextRange(document, node.id, cursor, cursor + 1)
        insertSiblingAfter(document, node.id, 'new-after')
        insertSiblingBefore(document, node.id, 'new-before')
        createFirstChild(document, node.id, 'new-child')

        splitNode(document, node.id, cursor, 'new-split')
        deleteNode(document, node.id)
        moveSibling(document, node.id, cursor)
        pasteText(document, node.id, cursor, text)
        pasteMultilineText(document, node.id, cursor, [text, text], ['pasted-node'])
        attachImage(document, node.id, { id: 'new-attachment', mimeType: 'image/png' })
        toggleStrikethrough(document, node.id, node.id)
        ensureRoot(document, 'new-root')

        expect(JSON.parse(JSON.stringify(document))).toEqual(before)
      }),
    )
  })

  it('shares every node outside the edited path by reference', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: -2, max: 40 }), fc.string(), (rawForest, seed, cursor, text) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        let copiedId = 0
        const located = locateNode(document, node.id)!
        const path = new Set<string>([...located.ancestors.map((ancestor) => ancestor.id), node.id])
        const before = new Map(allNodes(document).map((entry) => [entry.id, entry]))
        const results: Document[] = [
          editNodeContent(document, node.id, text, []),
          deleteLink(document, node.id, cursor) ?? document,
          removeTextRange(document, node.id, cursor, cursor + 1),
          insertSiblingAfter(document, node.id, 'new-after'),
          insertSiblingBefore(document, node.id, 'new-before'),
          insertSubtreeSiblings(document, node.id, 'after', [node], () => `copy-${copiedId++}`),
          replaceSiblingRange(document, node.id, 1, [cloneNodeWithNewIds(node, () => `range-${copiedId++}`)]),
          createFirstChild(document, node.id, 'new-child'),
          splitNode(document, node.id, cursor, 'new-split'),
          deleteNode(document, node.id),
          moveSibling(document, node.id, cursor),
          pasteText(document, node.id, cursor, text),
          pasteMultilineText(document, node.id, cursor, [text, text], ['pasted-node']),
          attachImage(document, node.id, { id: 'new-attachment', mimeType: 'image/png' }),
          ensureRoot(document, 'new-root'),
        ]
        for (const result of results) {
          for (const candidate of allNodes(result)) {
            if (path.has(candidate.id)) continue
            const original = before.get(candidate.id)
            if (original === undefined) continue

            expect(candidate).toBe(original)
          }
        }
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('reports exactly the referenced attachment ids after any operation', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: -2, max: 40 }), fc.string(), (rawForest, seed, cursor, text) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        const reference = (target: Document): string[] =>
          [
            ...new Set(
              allNodes(target)
                .map((entry) => entry.attachment?.id)
                .filter((id): id is string => id !== undefined),
            ),
          ].sort()
        const results: Document[] = [
          editNodeContent(document, node.id, text, []),
          deleteLink(document, node.id, cursor) ?? document,
          removeTextRange(document, node.id, cursor, cursor + 1),
          insertSiblingAfter(document, node.id, 'new-after'),
          insertSiblingAfter(document, node.id, 'new-after-image', '', {
            id: 'inserted-attachment',
            mimeType: 'image/png',
          }),
          insertSiblingBefore(document, node.id, 'new-before'),
          createFirstChild(document, node.id, 'new-child'),
          splitNode(document, node.id, cursor, 'new-split'),
          deleteNode(document, node.id),
          moveSibling(document, node.id, cursor),
          pasteText(document, node.id, cursor, text),
          pasteMultilineText(document, node.id, cursor, [text, text], ['pasted-node']),
          attachImage(document, node.id, { id: 'new-attachment', mimeType: 'image/png' }),
          toggleStrikethrough(document, node.id, node.id)!,
          ensureRoot(document, 'new-root'),
        ]

        for (const result of results) {
          expect([...collectAttachmentIds(result)].sort()).toEqual(reference(result))
        }
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('preserves attachment multiplicity and every other node state after every editing operation', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: -2, max: 40 }), fc.string(), (rawForest, seed, cursor, text) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        let copiedId = 0
        const reference = (target: Document): [string, number][] =>
          [
            ...allNodes(target).reduce((counts, entry) => {
              const id = entry.attachment?.id
              if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1)
              return counts
            }, new Map<string, number>()),
          ].sort()
        const results: Document[] = [
          editNodeContent(document, node.id, text, []),
          deleteLink(document, node.id, cursor) ?? document,
          removeTextRange(document, node.id, cursor, cursor + 1),
          insertSiblingAfter(document, node.id, 'new-after'),
          insertSiblingAfter(document, node.id, 'new-after-image', '', {
            id: 'inserted-attachment',
            mimeType: 'image/png',
          }),
          insertSiblingBefore(document, node.id, 'new-before'),
          insertSubtreeSiblings(document, node.id, 'after', [node], () => `copy-${copiedId++}`),
          createFirstChild(document, node.id, 'new-child'),
          splitNode(document, node.id, cursor, 'new-split'),
          deleteNode(document, node.id),
          moveSibling(document, node.id, cursor),
          pasteText(document, node.id, cursor, text),
          pasteMultilineText(document, node.id, cursor, [text, text], ['pasted-node']),
          attachImage(document, node.id, { id: 'new-attachment', mimeType: 'image/png' }),
          toggleStrikethrough(document, node.id, node.id)!,
          ensureRoot(document, 'new-root'),
        ]

        const before = new Map(allNodes(document).map((entry) => [entry.id, entry.struckThrough === true]))
        const toggled = results[results.length - 2]!
        for (const result of results) {
          expect([...attachmentSummary(result).entries()].sort()).toEqual(reference(result))
          for (const candidate of allNodes(result)) {
            const original = before.get(candidate.id)
            if (original === undefined) continue
            const expected = result === toggled && candidate.id === node.id ? !original : original

            expect(candidate.struckThrough === true).toBe(expected)
          }
        }
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('replaces a sibling interval atomically while preserving unaffected node identity and order', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.nat(), (rawForest, startSeed, countSeed) => {
        const document = materialize(rawForest)
        const start = startSeed % document.roots.length
        const count = 1 + (countSeed % (document.roots.length - start))
        const replacement: TreeNode = { id: 'replacement', text: 'new', children: [] }

        const next = replaceSiblingRange(document, document.roots[start]!.id, count, [replacement])

        expect(next.roots.map((node) => node.id)).toEqual([
          ...document.roots.slice(0, start).map((node) => node.id),
          'replacement',
          ...document.roots.slice(start + count).map((node) => node.id),
        ])
        for (const node of document.roots.slice(0, start)) expect(next.roots).toContain(node)
        for (const node of document.roots.slice(start + count)) expect(next.roots).toContain(node)
        expect(allIds(next).length).toBe(new Set(allIds(next)).size)
        assertDocument(next)
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('preserves duplicate attachment references within a document', () => {
    const document: Document = {
      roots: [
        {
          id: 'root',
          text: '',
          children: [
            { id: 'a', text: '', attachment: { id: 'shared', mimeType: 'image/png' }, children: [] },
            { id: 'b', text: '', attachment: { id: 'shared', mimeType: 'image/png' }, children: [] },
          ],
        },
      ],
    }

    expect(attachmentSummary(document).get('shared')).toBe(2)

    const withoutA = deleteNode(document, 'a')

    expect(attachmentSummary(withoutA).get('shared')).toBe(1)
    expect(attachmentSummary(deleteNode(withoutA, 'b')).has('shared')).toBe(false)
  })

  it('locates every node exactly like a full-traversal reference', () => {
    fc.assert(
      fc.property(forest, (rawForest) => {
        const document = materialize(rawForest)

        for (const node of allNodes(document)) {
          expect(normalizeLocation(locateNode(document, node.id))).toEqual(locateNodeReference(document, node.id))
        }
        expect(locateNode(document, 'not-a-node')).toBeUndefined()
        expect(locateNodeReference(document, 'not-a-node')).toBeUndefined()
      }),
    )
  })

  it('locates every node exactly like the reference after any operation', () => {
    fc.assert(
      fc.property(forest, fc.nat(), fc.integer({ min: -2, max: 40 }), fc.string(), (rawForest, seed, cursor, text) => {
        const document = materialize(rawForest)
        const node = pick(document, seed)
        const results: Document[] = [
          editNodeContent(document, node.id, text, []),
          deleteLink(document, node.id, cursor) ?? document,
          removeTextRange(document, node.id, cursor, cursor + 1),
          insertSiblingAfter(document, node.id, 'new-after'),
          insertSiblingBefore(document, node.id, 'new-before'),
          createFirstChild(document, node.id, 'new-child'),
          splitNode(document, node.id, cursor, 'new-split'),
          deleteNode(document, node.id),
          moveSibling(document, node.id, cursor),
          pasteText(document, node.id, cursor, text),
          pasteMultilineText(document, node.id, cursor, [text, text], ['pasted-node']),
          attachImage(document, node.id, { id: 'new-attachment', mimeType: 'image/png' }),
          toggleStrikethrough(document, node.id, node.id)!,
          ensureRoot(document, 'new-root'),
        ]

        for (const result of results) {
          for (const candidate of allNodes(result)) {
            expect(normalizeLocation(locateNode(result, candidate.id))).toEqual(
              locateNodeReference(result, candidate.id),
            )
          }
          expect(locateNode(result, 'not-a-node')).toBeUndefined()
        }
      }),
      { numRuns: propertyRuns(100) },
    )
  })

  it('keeps edited hyperlink ranges valid and nonoverlapping', () => {
    const first = 'https://first.test'
    const second = 'https://second.test'
    const text = `${first} ${second}`
    const links = [
      { start: 0, end: first.length, url: first },
      { start: first.length + 1, end: text.length, url: second },
    ]
    fc.assert(
      fc.property(fc.nat(text.length), fc.nat(text.length), fc.string(), (a, b, inserted) => {
        const start = Math.min(a, b)
        const end = Math.max(a, b)
        const nextText = text.slice(0, start) + inserted + text.slice(end)
        const nextLinks = reconcileLinkTextEdit(text, links, nextText).links

        for (const [index, link] of nextLinks.entries()) {
          expect(nextText.slice(link.start, link.end)).toBe(link.url)
          expect(isHttpUrl(link.url)).toBe(true)
          expect(link.start).toBeGreaterThanOrEqual(index === 0 ? 0 : nextLinks[index - 1]!.end)
        }
      }),
    )
  })

  // @requirement PRODUCT.md §27.6
  it('retains all archived roots in command order without splitting their subtrees', () => {
    fc.assert(
      fc.property(forest, fc.array(fc.nat(30), { minLength: 2, maxLength: 12 }), (raw, selections) => {
        const survivor = { id: 'keep', text: 'Still here', children: [] }
        const archived = Array.from({ length: 500 }, (_, index) => ({
          id: `already-deleted-${index}`,
          text: '',
          children: [],
        }))
        let expected: readonly TreeNode[] = archived
        let document: Document = { roots: [...materialize(raw).roots, survivor], trash: archived }

        for (const seed of selections) {
          const count = document.roots.length - 1
          if (count === 0) break
          const first = seed % count
          const size = Math.min(1 + (seed % 3), count - first)
          const removed = document.roots.slice(first, first + size)
          document = replaceSiblingRange(document, removed[0]!.id, size, [], true)
          const retained = removed.filter((node) => node.text || node.attachment || node.children.length)
          expected = [...retained, ...expected]
          expect(document.trash).toEqual(expected)
          expect(locateNode(document, removed[0]!.id)).toBeUndefined()
        }

        const saved = serializeState(document, { currentParentId: null, selectedNodeId: survivor.id })
        expect(parsePersistedState(JSON.parse(JSON.stringify(saved))).document).toEqual(document)
      }),
      { numRuns: propertyRuns(30) },
    )
  })

  it('keeps every link aligned with its URL across paste and text operations', () => {
    fc.assert(
      fc.property(
        linkedText,
        fc.nat(),
        fc.string({ maxLength: 8 }),
        fc.array(fc.string({ maxLength: 4 }), { minLength: 2, maxLength: 3 }),
        (generated, seed, inserted, lines) => {
          const document: Document = {
            roots: [
              {
                id: 'root',
                text: generated.text,
                ...(generated.links.length === 0 ? {} : { links: generated.links }),
                children: [],
              },
            ],
          }
          const cursor = seed % (generated.text.length + 1)
          const results: Document[] = [
            pasteText(document, 'root', cursor, inserted),
            pasteMultilineText(
              document,
              'root',
              cursor,
              lines,
              lines.slice(1).map((_, index) => `pasted-${index}`),
            ),
            splitNode(document, 'root', cursor, 'split'),
            removeTextRange(document, 'root', cursor, cursor + 2),
          ]
          const target = generated.links.length === 0 ? undefined : generated.links[seed % generated.links.length]
          const deleted = target === undefined ? undefined : deleteLink(document, 'root', target.end)
          if (deleted !== undefined) results.push(deleted)

          for (const result of results) expectDocumentLinksAligned(result)

          const ranges = replaceLinkedTextRanges(generated.text, generated.links, [
            { start: cursor, end: Math.min(cursor + 2, generated.text.length), inserted },
          ])

          expectLinksAligned(ranges.text, ranges.links)
        },
      ),
      { numRuns: propertyRuns(200) },
    )
  })
})
