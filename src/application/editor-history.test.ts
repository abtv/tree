import { describe, expect, it } from 'vitest'
import {
  attachmentSummary,
  editNodeContent,
  locateNode,
  type AttachmentSummary,
  type Document,
  type Location,
} from '../domain/document'
import { EditorHistory, HISTORY_LIMIT } from './editor-history'

function countingSummary(ids: string[]): { summary: AttachmentSummary; reads: () => number } {
  let reads = 0
  const inner = new Map(ids.map((id) => [id, 1]))
  const summary = {
    get size() {
      return inner.size
    },
    get: (id: string) => inner.get(id),
    has: (id: string) => inner.has(id),
    keys: () => {
      reads += 1
      return inner.keys()
    },
    values: () => inner.values(),
    entries: () => inner.entries(),
    forEach: (callback: (value: number, key: string) => void) => inner.forEach(callback),
    [Symbol.iterator]: () => inner.entries(),
  } as unknown as AttachmentSummary
  return { summary, reads: () => reads }
}

const root = (text: string): Document => ({ roots: [{ id: 'root', text, children: [] }] })
const attached = (id: string): Document => ({
  roots: [{ id: 'root', text: '', attachment: { id, mimeType: 'image/png' }, children: [] }],
})
const location: Location = { currentParentId: null, selectedNodeId: 'root' }

describe('EditorHistory', () => {
  // @requirement PRODUCT.md §27.6
  it('keeps an archive-only step across independent attachment enrichment and history transfers', () => {
    const history = new EditorHistory()
    const notes = attached('image')
    const before = { ...notes, trash: [{ id: 'deleted', text: 'Deleted', children: [] }] }
    history.begin(before, notes)
    const enrich = (document: Document): Document => ({
      ...document,
      roots: document.roots.map((node) => ({
        ...node,
        attachment: { ...node.attachment!, width: 40, height: 24 },
      })),
    })
    history.enrichAttachments(enrich)

    const restored = history.undo(enrich(notes), location)!
    const redone = history.redo(restored.document, location)!

    expect(restored.archiveOnly).toBe(true)
    expect(restored.document.trash).toBe(before.trash)
    expect(redone.archiveOnly).toBe(true)
    expect(redone.document.trash).toBeUndefined()
    expect(history.undo(redone.document, location)?.archiveOnly).toBe(true)
  })

  it('retains snapshots by reference instead of deep-cloning them', () => {
    const history = new EditorHistory()
    const initial = root('Before')

    const edited = root('After')

    history.begin(initial)
    const undone = history.undo(edited, location)

    expect(undone).toEqual({ document: initial, location })
    expect(undone?.document).toBe(initial)
    expect(undone?.document.roots[0]).toBe(initial.roots[0])
  })

  it('returns a retained snapshot unchanged after the live document is edited', () => {
    const history = new EditorHistory()
    const initial = root('Before')

    history.begin(initial)
    const edited = editNodeContent(initial, 'root', 'After', [])

    expect(history.undo(edited, location)?.document.roots[0]?.text).toBe('Before')
    expect(initial.roots[0]!.text).toBe('Before')
  })

  // @requirement PRODUCT.md §10
  it('bounds retained entries to the history limit, discarding the oldest', () => {
    const history = new EditorHistory()
    for (let index = 0; index <= HISTORY_LIMIT; index += 1) {
      history.begin(root(`v${index}`))
    }

    const current = root('live')
    let count = 0
    while (history.undo(current, location) !== undefined) {
      count += 1
      if (count > HISTORY_LIMIT + 1) break
    }

    expect(count).toBe(HISTORY_LIMIT)
  })

  it('reports a reachability change when a new edit discards the redo branch', () => {
    const history = new EditorHistory()

    history.begin(root('v1'))
    history.undo(root('v2'), location)

    expect(history.canRedo).toBe(true)
    expect(history.begin(root('v3'))).toBe(true)
    expect(history.canRedo).toBe(false)
  })

  it('reports no reachability change when there is no eviction or redo branch', () => {
    const history = new EditorHistory()

    expect(history.begin(root('v1'))).toBe(false)
    expect(history.begin(root('v2'))).toBe(false)
  })

  it('reports no reachability change when a full history evicts an entry without attachments', () => {
    const history = new EditorHistory()
    for (let index = 0; index < HISTORY_LIMIT; index += 1) history.begin(root(`v${index}`))

    expect(history.begin(root('next'))).toBe(false)
    expect(history.begin(root('after'))).toBe(false)
  })

  it('reports a reachability change when eviction releases the last entry that references an image', () => {
    const history = new EditorHistory()
    history.begin(attached('image'))
    for (let index = 1; index < HISTORY_LIMIT; index += 1) history.begin(root(`v${index}`))

    expect(history.begin(root('next'))).toBe(true)
    expect([...history.attachmentIds()]).toEqual([])
  })

  it('reports no reachability change when an evicted image is still referenced by a retained entry', () => {
    const history = new EditorHistory()
    history.begin(attached('image'))
    history.begin(attached('image'))
    for (let index = 2; index < HISTORY_LIMIT; index += 1) history.begin(root(`v${index}`))

    expect(history.begin(root('next'))).toBe(false)
    expect([...history.attachmentIds()]).toEqual(['image'])

    expect(history.begin(root('after'))).toBe(true)
    expect([...history.attachmentIds()]).toEqual([])
  })

  it('tracks attachment references across undo and redo', () => {
    const history = new EditorHistory()

    history.begin(attached('image'))

    expect([...history.attachmentIds()]).toEqual(['image'])

    history.undo(root('live'), location)

    expect([...history.attachmentIds()]).toEqual([])

    history.redo(root('live'), location)

    expect([...history.attachmentIds()]).toEqual([])
  })

  it('keeps an attachment referenced until every retained snapshot releases it', () => {
    const history = new EditorHistory()
    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      history.begin(root(`v${index}`))
    }

    history.begin(attached('image'))
    history.begin(attached('image'))

    expect([...history.attachmentIds()]).toEqual(['image'])

    history.undo(root('live'), location)

    expect([...history.attachmentIds()]).toEqual(['image'])

    history.undo(root('live'), location)

    expect([...history.attachmentIds()]).toEqual([])
  })

  it('reads retained attachment ids without re-traversing snapshots', () => {
    let collections = 0
    const history = new EditorHistory((document) => {
      collections += 1
      return attachmentSummary(document)
    })
    for (let index = 0; index < HISTORY_LIMIT + 25; index += 1) {
      history.begin(attached(`image-${index}`))
    }

    const before = collections

    history.attachmentIds()
    history.attachmentIds()

    expect(collections).toBe(before)
  })

  it('enumerates a shared summary once on retention and once on final release', () => {
    const shared = countingSummary(['a', 'b'])
    const other = countingSummary(['c'])
    const history = new EditorHistory((document) =>
      document.roots[0]!.text === 'shared' ? shared.summary : other.summary,
    )

    for (let index = 0; index < HISTORY_LIMIT; index += 1) history.begin(root('shared'))

    expect(shared.reads()).toBe(1)
    expect([...history.attachmentIds()].sort()).toEqual(['a', 'b'])

    for (let index = 0; index < HISTORY_LIMIT; index += 1) history.begin(root('other'))

    expect(shared.reads()).toBe(2)
    expect(other.reads()).toBe(1)
    expect([...history.attachmentIds()]).toEqual(['c'])
  })

  it('enumerates a path-copied shared summary once across many retained entries', () => {
    const wrappers = new Map<AttachmentSummary, { summary: AttachmentSummary; reads: () => number }>()
    const history = new EditorHistory((document) => {
      const real = attachmentSummary(document)
      let wrapper = wrappers.get(real)
      if (wrapper === undefined) {
        wrapper = countingSummary([...real.keys()])
        wrappers.set(real, wrapper)
      }
      return wrapper.summary
    })

    let document = attached('a')
    const changes: boolean[] = []
    for (let index = 0; index < HISTORY_LIMIT + 25; index += 1) {
      changes.push(history.begin(document))
      document = editNodeContent(document, 'root', `edit-${index}`, [])
    }

    expect(wrappers.size).toBe(1)
    expect([...wrappers.values()][0]!.reads()).toBe(1)
    expect([...history.attachmentIds()]).toEqual(['a'])
    // Evicting an entry whose summary later entries share releases no attachment.
    expect(changes.slice(HISTORY_LIMIT)).toEqual(Array.from({ length: 25 }, () => false))
  })

  it('does not enumerate a 10,000-id summary per retained entry', () => {
    const roots = Array.from({ length: 10_000 }, (_, index) => ({
      id: `r${index}`,
      text: '',
      attachment: { id: `image-${index}`, mimeType: 'image/png' as const },
      children: [],
    }))
    const wrappers = new Map<AttachmentSummary, { summary: AttachmentSummary; reads: () => number }>()
    const history = new EditorHistory((document) => {
      const real = attachmentSummary(document)
      let wrapper = wrappers.get(real)
      if (wrapper === undefined) {
        wrapper = countingSummary([...real.keys()])
        wrappers.set(real, wrapper)
      }
      return wrapper.summary
    })

    let document: Document = { roots }
    for (let index = 0; index < HISTORY_LIMIT; index += 1) {
      history.begin(document)
      document = editNodeContent(document, `r${index}`, `edit-${index}`, [])
    }

    expect(wrappers.size).toBe(1)
    expect([...wrappers.values()][0]!.reads()).toBe(1)
    expect([...history.attachmentIds()]).toHaveLength(10_000)
  })

  it('keeps an id while any distinct summary still references it', () => {
    const first = countingSummary(['shared'])
    const second = countingSummary(['shared', 'extra'])
    const third = countingSummary(['extra'])
    let current = first.summary
    const history = new EditorHistory(() => current)

    for (let index = 0; index < HISTORY_LIMIT; index += 1) history.begin(root('one'))
    current = second.summary
    for (let index = 0; index < HISTORY_LIMIT; index += 1) history.begin(root('two'))

    expect([...history.attachmentIds()].sort()).toEqual(['extra', 'shared'])

    current = third.summary
    for (let index = 0; index < HISTORY_LIMIT; index += 1) history.begin(root('three'))

    expect([...history.attachmentIds()]).toEqual(['extra'])
  })

  it('reconciles an invalid location to the nearest surviving ancestor', () => {
    const history = new EditorHistory()
    const before: Document = {
      roots: [{ id: 'root', text: 'Root', children: [{ id: 'parent', text: 'Parent', children: [] }] }],
    }
    const after: Document = { roots: [{ id: 'root', text: 'Root', children: [] }] }
    const invalid: Location = { currentParentId: 'parent', selectedNodeId: 'parent' }

    history.begin(before)

    expect(history.undo(after, invalid)).toEqual({ document: before, location: invalid })
    expect(history.redo(before, invalid)).toEqual({
      document: after,
      location: { currentParentId: 'root', selectedNodeId: 'root' },
    })
  })

  it('preserves a valid location and selection away from the first root', () => {
    const history = new EditorHistory()
    const before: Document = {
      roots: [
        { id: 'first', text: 'First', children: [] },
        { id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Before', children: [] }] },
      ],
    }

    const after = editNodeContent(before, 'child', 'After', [])
    const selectedChild = { currentParentId: 'parent', selectedNodeId: 'child' }

    history.begin(before)

    expect(history.undo(after, selectedChild)).toEqual({ document: before, location: selectedChild })

    const selectedRoot = { currentParentId: null, selectedNodeId: 'parent' }

    expect(history.redo(before, selectedRoot)).toEqual({ document: after, location: selectedRoot })
  })

  it('reconciles a removed parent to the closest surviving ancestor rather than the outermost', () => {
    const history = new EditorHistory()
    const before: Document = {
      roots: [{ id: 'root', text: '', children: [{ id: 'middle', text: '', children: [] }] }],
    }
    const after: Document = {
      roots: [
        {
          id: 'root',
          text: '',
          children: [
            {
              id: 'middle',
              text: '',
              children: [{ id: 'removed', text: '', children: [] }],
            },
          ],
        },
      ],
    }

    history.begin(before)

    expect(history.undo(after, { currentParentId: 'removed', selectedNodeId: 'removed' })).toEqual({
      document: before,
      location: { currentParentId: 'middle', selectedNodeId: 'middle' },
    })
  })

  it('falls back to the first root when no ancestor survives', () => {
    const history = new EditorHistory()
    const before = root('Restored')
    const after: Document = { roots: [{ id: 'removed', text: '', children: [] }] }

    history.begin(before)

    expect(history.undo(after, { currentParentId: 'removed', selectedNodeId: 'removed' })).toEqual({
      document: before,
      location,
    })
  })

  it('falls back to the first root from the container without inventing an ancestor ID', () => {
    const history = new EditorHistory()
    const before: Document = {
      roots: [
        { id: 'first', text: 'First', children: [] },
        // IDs are opaque strings: a mutation tool's placeholder is also a valid node ID.
        { id: 'Stryker was here', text: 'Second', children: [] },
      ],
    }
    const after: Document = { roots: [{ id: 'removed', text: '', children: [] }] }

    history.begin(before)

    expect(history.undo(after, { currentParentId: null, selectedNodeId: 'removed' })).toEqual({
      document: before,
      location: { currentParentId: null, selectedNodeId: 'first' },
    })
  })

  it('keeps every entry and attachment when transferring a full history between stacks', () => {
    const history = new EditorHistory()
    const snapshots = Array.from({ length: HISTORY_LIMIT + 1 }, (_, index) => attached(`image-${index}`))
    for (const snapshot of snapshots.slice(0, HISTORY_LIMIT)) history.begin(snapshot)
    let current = snapshots[HISTORY_LIMIT]!
    for (let index = HISTORY_LIMIT - 1; index >= 0; index -= 1) {
      const previous = history.undo(current, location)

      expect(previous?.document).toBe(snapshots[index])

      current = previous!.document
    }

    expect(history.undo(current, location)).toBeUndefined()
    expect([...history.documents()]).toHaveLength(HISTORY_LIMIT)
    expect([...history.attachmentIds()].sort()).toEqual(
      Array.from({ length: HISTORY_LIMIT }, (_, index) => `image-${index + 1}`).sort(),
    )

    for (let index = 1; index <= HISTORY_LIMIT; index += 1) {
      const next = history.redo(current, location)

      expect(next?.document).toBe(snapshots[index])

      current = next!.document
    }

    expect(history.redo(current, location)).toBeUndefined()
    expect([...history.documents()]).toHaveLength(HISTORY_LIMIT)
    expect([...history.attachmentIds()].sort()).toEqual(
      Array.from({ length: HISTORY_LIMIT }, (_, index) => `image-${index}`).sort(),
    )
  })
})

// @requirement PRODUCT.md §2.4
describe('EditorHistory view owners', () => {
  // A document whose root text starts with `x` holds the node of the view owner `x`.
  const departedViewOwners = (recorded: Document, replacement: Document): readonly string[] =>
    recorded.roots[0]!.text.startsWith('x') && !replacement.roots[0]!.text.startsWith('x') ? ['x'] : []

  it('reports an owner when the snapshot recorded as its node left leaves history', () => {
    const history = new EditorHistory(attachmentSummary, departedViewOwners)
    history.begin(root('x present'), root('removed'))
    for (let index = 0; index < HISTORY_LIMIT - 1; index += 1) history.begin(root(`v${index}`))

    expect(history.takeReleasedViewOwners()).toEqual([])

    history.begin(root('evicts the departure'))

    expect(history.takeReleasedViewOwners()).toEqual(['x'])
    expect(history.takeReleasedViewOwners()).toEqual([])
  })

  it('keeps an owner while another retained snapshot still records its departure', () => {
    const history = new EditorHistory(attachmentSummary, departedViewOwners)
    history.begin(root('x first'), root('removed'))
    history.begin(root('x restored'), root('removed again'))
    for (let index = 0; index < HISTORY_LIMIT - 1; index += 1) history.begin(root(`v${index}`))

    expect(history.takeReleasedViewOwners()).toEqual([])

    history.begin(root('evicts the second departure'))

    expect(history.takeReleasedViewOwners()).toEqual(['x'])
  })

  it('reports an owner whose node undo restores, for the caller to keep', () => {
    const history = new EditorHistory(attachmentSummary, departedViewOwners)
    history.begin(root('x present'), root('removed'))

    history.undo(root('removed'), location)

    expect(history.takeReleasedViewOwners()).toEqual(['x'])
  })

  it('does not release an owner that became restorable again before releases were read', () => {
    const deleted = root('kept')
    const present: Document = { roots: [...deleted.roots, { id: 'x', text: '', children: [] }] }
    const history = new EditorHistory(attachmentSummary, (recorded, replacement) =>
      locateNode(recorded, 'x') !== undefined && locateNode(replacement, 'x') === undefined ? ['x'] : [],
    )
    history.begin(present, deleted)

    const restored = history.undo(deleted, location)!
    const removedAgain = history.redo(restored.document, restored.location)!

    expect(history.takeReleasedViewOwners()).toEqual([])

    history.undo(removedAgain.document, removedAgain.location)

    expect(history.takeReleasedViewOwners()).toEqual(['x'])
  })

  it('records the departure of an undo and reports it when a new entry discards the redo branch', () => {
    const history = new EditorHistory(attachmentSummary, departedViewOwners)
    history.begin(root('before'), root('x created'))
    history.undo(root('x created'), location)

    expect(history.takeReleasedViewOwners()).toEqual([])

    history.begin(root('before'), root('before, edited'))

    expect(history.takeReleasedViewOwners()).toEqual(['x'])
  })

  it('records no departure for an entry whose replacement holds the same nodes', () => {
    const history = new EditorHistory(attachmentSummary, departedViewOwners)
    history.begin(root('x present'))
    for (let index = 0; index < HISTORY_LIMIT; index += 1) history.begin(root(`v${index}`))

    expect(history.takeReleasedViewOwners()).toEqual([])
  })
})
