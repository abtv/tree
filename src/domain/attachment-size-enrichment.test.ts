import { describe, expect, it } from 'vitest'
import {
  attachmentIdsWithoutDimensions,
  attachmentSizeEnrichment,
  sameDocumentExceptAttachmentSizes,
} from './attachment-size-enrichment'
import { attachmentSummary, type Document, type TreeNode } from './document'

function image(id: string, attachmentId: string, size?: { width: number; height: number }): TreeNode {
  return { id, text: id, attachment: { id: attachmentId, mimeType: 'image/png', ...size }, children: [] }
}

// @requirement PRODUCT.md §17
describe('attachment size enrichment', () => {
  it('lists each attachment without a stored size once, in tree order', () => {
    const document: Document = {
      roots: [
        {
          ...image('a', 'second'),
          children: [image('b', 'first'), image('c', 'sized', { width: 2, height: 3 }), image('f', 'third')],
        },
        image('d', 'first'),
        { id: 'e', text: '', children: [] },
      ],
    }

    expect(attachmentIdsWithoutDimensions(document)).toEqual(['second', 'first', 'third'])
    expect(attachmentIdsWithoutDimensions({ roots: [{ id: 'x', text: '', children: [] }] })).toEqual([])
  })

  it('fills every missing reference to an attachment and keeps unrelated nodes and summaries', () => {
    const unrelated = { id: 'plain', text: 'Plain', children: [image('deep', 'other')] }
    const document: Document = {
      roots: [image('a', 'image'), unrelated, { id: 'p', text: '', children: [image('b', 'image')] }],
    }
    const summary = attachmentSummary(document)
    const before = JSON.stringify(document)

    const sizes = new Map([
      ['absent', { width: 2, height: 3 }],
      ['image', { width: 640, height: 480 }],
    ])

    const result = attachmentSizeEnrichment(sizes, 'fill')(document)

    expect(JSON.stringify(document)).toBe(before)
    expect(result.roots[0]!.attachment).toEqual({ id: 'image', mimeType: 'image/png', width: 640, height: 480 })
    expect(result.roots[2]!.children[0]!.attachment).toEqual({
      id: 'image',
      mimeType: 'image/png',
      width: 640,
      height: 480,
    })
    expect(result.roots[1]).toBe(unrelated)
    expect(attachmentSummary(result)).toBe(summary)
  })

  it.each([
    { width: 20, height: 20 },
    { width: 10, height: 30 },
  ])('preserves the stored size during fill and corrects a single changed dimension to %j during replace', (size) => {
    const document: Document = { roots: [image('a', 'image', { width: 10, height: 20 })] }
    const sizes = new Map([['image', size]])

    const filled = attachmentSizeEnrichment(sizes, 'fill')(document)
    const replaced = attachmentSizeEnrichment(sizes, 'replace')(document)
    const same = attachmentSizeEnrichment(new Map([['image', { width: 10, height: 20 }]]), 'replace')(document)

    expect(filled).toBe(document)
    expect(replaced.roots[0]!.attachment).toMatchObject(size)
    expect(same).toBe(document)
  })

  it('shares each replacement across snapshots and returns the same result for the same document', () => {
    const shared = { id: 'p', text: '', children: [image('a', 'image')] }
    const current: Document = { roots: [shared, { id: 'edited', text: 'now', children: [] }] }
    const undo: Document = { roots: [shared, { id: 'edited', text: 'before', children: [] }] }
    const enrich = attachmentSizeEnrichment(new Map([['image', { width: 1, height: 1 }]]), 'fill')

    const next = enrich(current)
    const previous = enrich(undo)

    expect(previous.roots[0]).toBe(next.roots[0])
    expect(enrich(current)).toBe(next)
  })

  it('distinguishes size corrections from text edits and from an unacknowledged snapshot', () => {
    const saved: Document = { roots: [image('a', 'photo')] }
    const edited: Document = { roots: [{ ...saved.roots[0]!, text: 'New caption' }] }
    const fill = attachmentSizeEnrichment(new Map([['photo', { width: 2, height: 1 }]]), 'fill')
    const correct = attachmentSizeEnrichment(new Map([['photo', { width: 3, height: 1 }]]), 'replace')

    const filled = fill(saved)
    const corrected = correct(filled)
    const correctedEdit = correct(fill(edited))

    expect(sameDocumentExceptAttachmentSizes(corrected, saved)).toBe(true)
    expect(sameDocumentExceptAttachmentSizes(edited, saved)).toBe(false)
    expect(sameDocumentExceptAttachmentSizes(correctedEdit, corrected)).toBe(false)
    expect(sameDocumentExceptAttachmentSizes(corrected, undefined)).toBe(false)
  })

  it('skips tree traversal when the cached snapshot contains no images', () => {
    const roots: TreeNode[] = [{ id: 'plain', text: '', children: [] }]
    let rootReads = 0
    const document: Document = {
      get roots() {
        rootReads++
        return roots
      },
    }
    attachmentSummary(document)
    rootReads = 0
    const enrich = attachmentSizeEnrichment(new Map([['image', { width: 1, height: 1 }]]), 'replace')

    expect(enrich(document)).toBe(document)
    expect(attachmentIdsWithoutDimensions(document)).toEqual([])
    expect(rootReads).toBe(0)
  })

  describe('in Agenda days', () => {
    const day = (id: string, children: TreeNode[]): TreeNode => ({ id, text: '2026-12-03', children })
    const sizes = new Map([['image', { width: 640, height: 480 }]])

    it('fills an image that only an Agenda day holds and keeps the Tree roots', () => {
      const roots = [image('tree', 'other')]
      const untouchedDay = day('agenda-day:1', [image('plain', 'other')])
      const document: Document = { roots, agendaDays: [untouchedDay, day('agenda-day:2', [image('a', 'image')])] }
      const summary = attachmentSummary(document)

      const result = attachmentSizeEnrichment(sizes, 'fill')(document)

      expect(result.roots).toBe(roots)
      expect(result.agendaDays![0]).toBe(untouchedDay)
      expect(result.agendaDays![1]!.children[0]!.attachment).toMatchObject({ width: 640, height: 480 })
      expect(attachmentSummary(result)).toBe(summary)
    })

    it('keeps the Agenda days when only a Tree image changes', () => {
      const agendaDays = [day('agenda-day:1', [image('plain', 'other')])]
      const document: Document = { roots: [image('a', 'image')], agendaDays }

      const result = attachmentSizeEnrichment(sizes, 'fill')(document)

      expect(result.roots[0]!.attachment).toMatchObject({ width: 640, height: 480 })
      expect(result.agendaDays).toBe(agendaDays)
    })

    it('fills the same attachment in the Tree and in an Agenda day', () => {
      const document: Document = {
        roots: [image('a', 'image')],
        agendaDays: [day('agenda-day:1', [image('b', 'image')])],
      }

      const result = attachmentSizeEnrichment(sizes, 'fill')(document)

      expect(result.roots[0]!.attachment).toMatchObject({ width: 640, height: 480 })
      expect(result.agendaDays![0]!.children[0]!.attachment).toMatchObject({ width: 640, height: 480 })
    })

    it('adds no Agenda field to a document that had none', () => {
      const result = attachmentSizeEnrichment(sizes, 'fill')({ roots: [image('a', 'image')] })

      expect(result).not.toHaveProperty('agendaDays')
    })

    it('lists an image without a stored size that only an Agenda day holds', () => {
      const document: Document = {
        roots: [{ id: 'plain', text: '', children: [] }],
        agendaDays: [day('agenda-day:1', [image('a', 'first'), image('b', 'sized', { width: 1, height: 1 })])],
      }

      expect(attachmentIdsWithoutDimensions(document)).toEqual(['first'])
    })
  })

  it('returns a document that references none of the attachments unchanged', () => {
    const document: Document = { roots: [image('a', 'other')] }

    expect(attachmentSizeEnrichment(new Map([['image', { width: 1, height: 1 }]]), 'replace')(document)).toBe(document)
  })
})
