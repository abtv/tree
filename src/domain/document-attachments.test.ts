import { describe, expect, it } from 'vitest'
import {
  attachImage,
  attachmentSummary,
  deleteNode,
  insertSiblingAfter,
  insertSubtreeSiblings,
  replaceSiblingRange,
  createInitialDocument,
  buildNodeIndex,
  deleteLink,
  removeTextRange,
  pasteText,
  editNodeContent,
  ensureRoot,
  retainedAttachmentSummary,
  type Document,
  type TreeNode,
} from './document'
import { forestAttachmentSummary, seedEmptyAttachmentSummary } from './document-attachments'
import { requireNode } from './document-index'

describe('derived attachment accounting', () => {
  // @requirement PRODUCT.md §22.1
  it('reuses the live counts when Archive contains only text', () => {
    const document = attachImage(createInitialDocument('root'), 'root', { id: 'image', mimeType: 'image/png' })
    const archived = deleteNode(insertSiblingAfter(document, 'root', 'note', 'Note'), 'note', true)

    expect(retainedAttachmentSummary(archived)).toBe(attachmentSummary(archived))
  })

  // @requirement PRODUCT.md §22.1
  it('counts shared images across notes and Archive once per reference and reuses the result while typing', () => {
    const attachment = { id: 'shared', mimeType: 'image/png' } as const
    const document: Document = {
      roots: [{ id: 'live', text: '', attachment, children: [] }],
      trash: [{ id: 'archived', text: '', attachment, children: [] }],
    }
    const retained = retainedAttachmentSummary(document)

    const edited = editNodeContent(document, 'live', 'Caption', [])

    expect(retained.get('shared')).toBe(2)
    expect(attachmentSummary(edited).get('shared')).toBe(1)
    expect(retainedAttachmentSummary(edited)).toBe(retained)
  })

  // @requirement PRODUCT.md §22.1
  it('does not revisit a retained branch when editing live text or deleting another node', () => {
    let reads = 0
    const photo: TreeNode = {
      id: 'photo',
      text: '',
      attachment: { id: 'image', mimeType: 'image/png' },
      get children() {
        reads += 1
        return []
      },
    }
    const document: Document = {
      roots: [
        { id: 'root', text: 'Live', children: [] },
        { id: 'remove', text: 'Remove', children: [] },
      ],
      trash: [{ id: 'branch', text: 'Archived', children: [photo] }],
    }
    const previous = retainedAttachmentSummary(document)
    const before = reads

    const edited = editNodeContent(document, 'root', 'Edited', [])
    const deleted = deleteNode(edited, 'remove', true)
    const withImage = attachImage(document, 'remove', { id: 'image', mimeType: 'image/png' })
    const archived = deleteNode(withImage, 'remove', true)

    expect(previous).toBe(forestAttachmentSummary(document.trash!))
    expect(retainedAttachmentSummary(edited)).toBe(previous)
    expect(retainedAttachmentSummary(deleted)).toBe(previous)
    expect(retainedAttachmentSummary(archived).get('image')).toBe(2)
    expect(previous).toEqual(new Map([['image', 1]]))
    expect(reads).toBe(before)
  })

  // @requirement PRODUCT.md §22.1
  it.each([false, true])('caches replacement counts (shared old ID: %s)', (sharedOldId) => {
    let reads = 0
    const retainedId = sharedOldId ? 'old' : 'unrelated'
    const watched: TreeNode = {
      id: 'watched',
      text: '',
      children: [],
      get attachment() {
        reads += 1
        return { id: retainedId, mimeType: 'image/png' as const }
      },
    }
    const document: Document = {
      roots: [
        { id: 'target', text: '', children: [], attachment: { id: 'old', mimeType: 'image/png' } },
        { id: 'existing-new', text: '', children: [], attachment: { id: 'new', mimeType: 'image/png' } },
        watched,
      ],
    }
    buildNodeIndex(document)
    const original = attachmentSummary(document)
    const before = reads

    const result = attachImage(document, 'target', { id: 'new', mimeType: 'image/png' })
    const summary = attachmentSummary(result)

    expect(summary).toEqual(
      new Map([
        ['new', 2],
        [retainedId, 1],
      ]),
    )
    expect(reads).toBe(before)
    expect(document.roots[0]!.attachment!.id).toBe('old')
    expect(attachmentSummary(document)).toBe(original)
    expect(original.get('old')).toBe(sharedOldId ? 2 : 1)
    expect(original.get('new')).toBe(1)
  })

  it('uses a seeded empty summary without traversing the known empty document', () => {
    let reads = 0
    const document: Document = {
      get roots() {
        reads += 1
        return []
      },
    }
    seedEmptyAttachmentSummary(document)

    expect(attachmentSummary(document).size).toBe(0)
    expect(reads).toBe(0)
  })

  it.each([
    ['initial', createInitialDocument('root')],
    ['replacement', ensureRoot({ roots: [] }, 'root')],
  ] as const)('seeds the %s root summary before its first query', (_, document) => {
    let reads = 0
    // Instrument the synthetic fixture only, retaining its original value.
    Object.defineProperty(document.roots[0]!, 'attachment', {
      get() {
        reads += 1
        return undefined
      },
    })

    expect(attachmentSummary(document).size).toBe(0)
    expect(reads).toBe(0)
  })

  it('keeps warm indexes through link deletion, range removal, paste and image insertion', () => {
    const url = 'https://a.test'
    let childrenReads = 0
    const watched: TreeNode = {
      id: 'watched',
      text: '',
      get children() {
        childrenReads += 1
        return []
      },
    }
    const document: Document = {
      roots: [{ id: 'target', text: url, links: [{ start: 0, end: url.length, url }], children: [] }, watched],
    }

    buildNodeIndex(document)
    attachmentSummary(document)
    for (const result of [
      deleteLink(document, 'target', url.length)!,
      editNodeContent(document, 'target', 'ordinary', []),
      removeTextRange(document, 'target', 0, 1),
      pasteText(document, 'target', 0, '!'),
      attachImage(document, 'target', { id: 'image', mimeType: 'image/png' }),
    ]) {
      const before = childrenReads

      expect(requireNode(result, 'target').node).toBe(result.roots[0])
      expect(childrenReads).toBe(before)
    }

    expect(() => requireNode(document, 'missing')).toThrow('Node missing does not exist.')
  })

  it('answers summary queries after document changes without traversing untouched nodes again', () => {
    let attachmentReads = 0
    const watched: TreeNode = {
      id: 'watched',
      text: '',
      children: [],
      get attachment() {
        attachmentReads += 1
        return { id: 'shared', mimeType: 'image/png' as const }
      },
    }
    const document: Document = { roots: [{ id: 'target', text: '', children: [] }, watched] }

    attachmentSummary(document)
    const image = { id: 'added', mimeType: 'image/png' as const }
    const operations = [
      () => attachImage(document, 'target', image),
      () => insertSiblingAfter(document, 'target', 'new', '', image),
      () =>
        insertSubtreeSiblings(
          document,
          'target',
          'after',
          [{ id: 'source', text: '', attachment: image, children: [] }],
          () => 'copy',
        ),
      () =>
        replaceSiblingRange(document, 'target', 1, [{ id: 'replacement', text: '', attachment: image, children: [] }]),
      () => deleteNode(document, 'target'),
      () => deleteNode(attachImage(document, 'target', image), 'target'),
    ]
    for (const operation of operations) {
      const result = operation()
      const readsBeforeQuery = attachmentReads

      expect(attachmentSummary(result).get('shared')).toBe(1)
      // Architecture §11 requires propagated summaries so cleanup and history
      // queries cost no additional traversal of the document's untouched nodes.
      expect(attachmentReads).toBe(readsBeforeQuery)
    }

    expect(attachmentSummary(deleteNode(document, 'target'))).toBe(attachmentSummary(document))
  })
})
