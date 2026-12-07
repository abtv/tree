import { describe, expect, it } from 'vitest'
import { dayNumberOf, formatCanonicalDate } from './calendar-date'
import { agendaDayId } from './document-agenda'
import { attachmentSummary } from './document-attachments'
import { imageSearchTextEnrichment } from './image-search-text'
import type { TreeNode } from './document-types'

const image = (id: string, searchText?: string): TreeNode => ({
  id,
  text: '',
  attachment: { id, mimeType: 'image/png', ...(searchText === undefined ? {} : { searchText }) },
  children: [],
})

// @requirement PRODUCT.md §15.1
it('updates a nested image without changing its ancestors attachments or unrelated branches', () => {
  const target = image('target')
  const other = image('other', 'Other recognition')
  const parent = { ...image('parent', 'Parent recognition'), children: [target] }
  const document = { roots: [parent, other] }
  const summary = attachmentSummary(document)

  const result = imageSearchTextEnrichment('target', 'Recognized')(document)

  expect(result.roots[0]!.attachment).toBe(parent.attachment)
  expect(result.roots[0]!.children[0]!.attachment?.searchText).toBe('Recognized')
  expect(result.roots[1]).toBe(other)
  expect(target.attachment?.searchText).toBeUndefined()
  expect(attachmentSummary(result)).toBe(summary)
})

it('preserves the document when the recognized value is already present', () => {
  const target = image('target', 'Recognized')
  const document = { roots: [{ id: 'parent', text: '', children: [target] }] }

  const result = imageSearchTextEnrichment('target', 'Recognized')(document)

  expect(result).toBe(document)
})

it('finds a moved image when the previous nested path no longer exists', () => {
  const target = image('target')
  const parent = { id: 'parent', text: '', children: [target] }
  const enrich = imageSearchTextEnrichment('target', 'Recognized')
  enrich({ roots: [parent] })
  const moved = { roots: [{ ...parent, children: [] }, target] }

  const result = enrich(moved)

  expect(result.roots[0]).toBe(moved.roots[0])
  expect(result.roots[1]!.attachment?.searchText).toBe('Recognized')
})

// @requirement PRODUCT.md §15.1
it('does not reuse a previous image position occupied by another attachment', () => {
  const target = image('target')
  const other = image('other', 'Other recognition')
  const enrich = imageSearchTextEnrichment('target', 'Recognized')
  enrich({ roots: [target, other] })
  const reordered = { roots: [other, target] }

  const result = enrich(reordered)

  expect(result.roots[0]).toBe(other)
  expect(result.roots[1]!.attachment?.searchText).toBe('Recognized')
})

it('finds the image again when its previous position now holds a note without an attachment', () => {
  const enrich = imageSearchTextEnrichment('target', 'Recognized')
  enrich({ roots: [image('target'), image('other', 'Other recognition')] })
  const plain: TreeNode = { id: 'plain', text: '', children: [] }
  const reordered = { roots: [plain, image('other', 'Other recognition'), image('target')] }

  const result = enrich(reordered)

  expect(result.roots[0]).toBe(plain)
  expect(result.roots[2]!.attachment?.searchText).toBe('Recognized')
})

// @requirement PRODUCT.md §15.1
it('reuses the previous image position for an edited document without reading unrelated branches', () => {
  let branchReads = 0
  const unrelated = (): TreeNode => ({
    id: 'unrelated',
    text: '',
    get children() {
      branchReads += 1
      return []
    },
  })
  const enrich = imageSearchTextEnrichment('target', 'Recognized')
  enrich({ roots: [image('target'), unrelated()] })
  const edited = { roots: [image('target'), unrelated()] }
  attachmentSummary(edited)
  branchReads = 0

  const result = enrich(edited)

  expect(result.roots[0]!.attachment?.searchText).toBe('Recognized')
  expect(branchReads).toBe(0)
})

// @requirement PRODUCT.md §15.1
// @requirement PRODUCT.md §23.1
describe('an image in an Agenda day', () => {
  const day = (dayOfMonth: number, children: TreeNode[]): TreeNode => {
    const date = { year: 2026, month: 12, day: dayOfMonth }
    return { id: agendaDayId(dayNumberOf(date)), text: formatCanonicalDate(date), children }
  }

  it('updates only the Agenda days and keeps the Tree roots', () => {
    const roots = [{ id: 'tree', text: 'Tree', children: [] }]
    const untouchedDay = day(3, [image('other', 'Other recognition')])
    const nested = { id: 'parent', text: '', children: [image('target')] }
    const document = { roots, agendaDays: [untouchedDay, day(4, [nested])] }

    const result = imageSearchTextEnrichment('target', 'Recognized')(document)

    expect(result.roots).toBe(roots)
    expect(result.agendaDays![0]).toBe(untouchedDay)
    expect(result.agendaDays![1]!.children[0]!.children[0]!.attachment?.searchText).toBe('Recognized')
    expect(document.agendaDays[1]!.children[0]!.children[0]!.attachment?.searchText).toBeUndefined()
  })

  it('updates only the Tree roots and keeps the unchanged list of Agenda days', () => {
    const agendaDays = [day(3, [image('other', 'Other recognition')]), day(4, [image('another')])]
    const document = { roots: [image('target')], agendaDays }

    const result = imageSearchTextEnrichment('target', 'Recognized')(document)

    expect(result.roots[0]!.attachment?.searchText).toBe('Recognized')
    expect(result.agendaDays).toBe(agendaDays)
  })

  it('updates the same image wherever it appears, in Tree and in Agenda', () => {
    const otherRoot = image('tree-only', 'Other recognition')
    const otherDay = day(3, [image('agenda-only', 'Other recognition')])
    const agendaReference = { ...image('target'), id: 'agenda-reference' }
    const document = {
      roots: [otherRoot, image('target')],
      agendaDays: [otherDay, day(4, [agendaReference])],
    }

    const result = imageSearchTextEnrichment('target', 'Recognized')(document)

    expect(result.roots).toHaveLength(2)
    expect(result.roots[0]).toBe(otherRoot)
    expect(result.roots[1]!.attachment?.searchText).toBe('Recognized')
    expect(result.agendaDays).toHaveLength(2)
    expect(result.agendaDays![0]).toBe(otherDay)
    expect(result.agendaDays![1]!.children[0]!.attachment?.searchText).toBe('Recognized')
  })

  it('treats an empty list of Agenda days like a document without any', () => {
    const agendaDays: TreeNode[] = []
    const document = { roots: [image('target')], agendaDays }

    const result = imageSearchTextEnrichment('target', 'Recognized')(document)

    expect(result.roots[0]!.attachment?.searchText).toBe('Recognized')
    expect(result.agendaDays).toBe(agendaDays)
  })
})

// @requirement PRODUCT.md §22.1
it('does not scan a history snapshot known to have no copy of the image', () => {
  let branchReads = 0
  const target = image('target')
  const unrelated: TreeNode = {
    id: 'unrelated',
    text: '',
    get children() {
      branchReads += 1
      return []
    },
  }
  const enrich = imageSearchTextEnrichment('target', 'Recognized')
  enrich({ roots: [target, unrelated] })
  const removed = { roots: [unrelated] }
  attachmentSummary(removed)
  branchReads = 0

  const result = enrich(removed)

  expect(result).toBe(removed)
  expect(branchReads).toBe(0)
})
