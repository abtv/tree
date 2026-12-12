import type { AttachmentId, AttachmentSummary, Document, TreeNode } from './document-types'

const attachmentIdPattern = /^[A-Za-z0-9_-]+$/

export function isValidAttachmentId(value: string): boolean {
  // The regex's + also rejects empty IDs; removing only the length guard is equivalent.
  // Keep the mutators enabled because rejecting nonempty IDs is meaningful.
  return value.length > 0 && attachmentIdPattern.test(value)
}

const attachmentCountCache = new WeakMap<Document, ReadonlyMap<AttachmentId, number>>()

export function collectAttachmentIds(document: Document): Set<AttachmentId> {
  return new Set(retainedAttachmentSummary(document).keys())
}

const forestImages = new WeakMap<readonly TreeNode[], AttachmentSummary>()
const retainedImages = new WeakMap<AttachmentSummary, WeakMap<AttachmentSummary, AttachmentSummary>>()

export function forestAttachmentSummary(roots: readonly TreeNode[]): AttachmentSummary {
  const cached = forestImages.get(roots)
  if (cached !== undefined) return cached
  const counts = countAttachmentIdsByTraversal(roots)
  forestImages.set(roots, counts)
  return counts
}

/** Update from the added and evicted branches without revisiting the rest of Trash. */
export function updateTrashAttachmentSummary(
  from: readonly TreeNode[],
  to: readonly TreeNode[],
  added: AttachmentSummary,
  evicted: readonly TreeNode[],
): void {
  const previous = forestAttachmentSummary(from)
  const removed = countAttachmentIdsByTraversal(evicted)
  if (added.size === 0 && removed.size === 0) {
    forestImages.set(to, previous)
    return
  }
  const next = new Map(previous)
  subtractAttachmentCounts(next, removed)
  for (const [id, count] of added) next.set(id, (next.get(id) ?? 0) + count)
  forestImages.set(to, next)
}

// Text edits share both inputs, so recording undo reuses the combined summary.
export function retainedAttachmentSummary(document: Document): AttachmentSummary {
  const live = attachmentCountsFor(document)
  if (!document.trash?.length) return live
  const deleted = forestAttachmentSummary(document.trash)
  if (deleted.size === 0) return live
  if (live.size === 0) return deleted
  let byLive = retainedImages.get(deleted)
  if (byLive === undefined) {
    byLive = new WeakMap()
    retainedImages.set(deleted, byLive)
  }
  const previous = byLive.get(live)
  if (previous) return previous
  const combined = new Map(live)
  for (const [id, count] of deleted) combined.set(id, (combined.get(id) ?? 0) + count)
  byLive.set(live, combined)
  return combined
}

export function attachmentSummary(document: Document): AttachmentSummary {
  return attachmentCountsFor(document)
}

export function seedEmptyAttachmentSummary(document: Document): void {
  attachmentCountCache.set(document, new Map())
}

export function setAttachmentSummary(document: Document, counts: ReadonlyMap<AttachmentId, number>): void {
  attachmentCountCache.set(document, counts)
}

function attachmentCountsFor(document: Document): ReadonlyMap<AttachmentId, number> {
  const cached = attachmentCountCache.get(document)
  if (cached !== undefined) return cached
  const counts = countAttachmentIdsByTraversal(document.roots)
  attachmentCountCache.set(document, counts)
  return counts
}

export function inheritAttachmentIds(from: Document, to: Document): void {
  attachmentCountCache.set(to, attachmentCountsFor(from))
}

export function addAttachmentId(from: Document, to: Document, id: AttachmentId): void {
  const counts = new Map(attachmentCountsFor(from))
  counts.set(id, (counts.get(id) ?? 0) + 1)
  attachmentCountCache.set(to, counts)
}

export function addAttachmentIds(from: Document, to: Document, added: ReadonlyMap<AttachmentId, number>): void {
  if (added.size === 0) {
    inheritAttachmentIds(from, to)
    return
  }
  const counts = new Map(attachmentCountsFor(from))
  for (const [id, count] of added) counts.set(id, (counts.get(id) ?? 0) + count)
  attachmentCountCache.set(to, counts)
}

export function removeAttachmentIds(from: Document, to: Document, removed: ReadonlyMap<AttachmentId, number>): void {
  if (removed.size === 0) {
    inheritAttachmentIds(from, to)
    return
  }
  const counts = new Map(attachmentCountsFor(from))
  subtractAttachmentCounts(counts, removed)
  attachmentCountCache.set(to, counts)
}

function subtractAttachmentCounts(counts: Map<AttachmentId, number>, removed: AttachmentSummary): void {
  for (const [id, count] of removed) {
    const remaining = (counts.get(id) ?? 0) - count
    if (remaining > 0) counts.set(id, remaining)
    else counts.delete(id)
  }
}

export function countAttachmentIdsByTraversal(nodes: readonly TreeNode[]): Map<AttachmentId, number> {
  const counts = new Map<AttachmentId, number>()
  const stack = [...nodes]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node.attachment !== undefined) {
      counts.set(node.attachment.id, (counts.get(node.attachment.id) ?? 0) + 1)
    }
    for (const child of node.children) {
      stack.push(child)
    }
  }
  return counts
}
