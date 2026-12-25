import {
  attachImage,
  editNodeContent,
  nodeLinks,
  replaceLinkedText,
  removeTextRange,
  insertSiblingAfter,
  pasteMultilineText,
  pasteText,
  requireNode,
  type AttachmentReference,
  type Document,
  type Location,
  type NodeId,
} from '../domain/document'
import type { ClipboardPayload, ClipboardWritePayload } from '../shared/ipc'
import type { StructuralTransition } from './editor-command-transitions'

export interface ClipboardSelectionTransition {
  from: number
  to: number
  payload: ClipboardWritePayload
}

export function clipboardSelectionTransition(
  document: Document,
  nodeId: NodeId,
  start: number,
  end: number,
): ClipboardSelectionTransition | undefined {
  const node = requireNode(document, nodeId).node
  const from = Math.max(0, Math.min(start, end))
  const to = Math.min(node.text.length, Math.max(start, end))
  if (from === to) return undefined
  const text = node.text.slice(from, to)
  // Only a hyperlink that lies wholly inside the selection keeps its address (`docs/PRODUCT.md` §13.1).
  const links = nodeLinks(node)
    .filter((link) => link.start >= from && link.end <= to)
    .map((link) => ({ ...link, start: link.start - from, end: link.end - from }))
  return { from, to, payload: { text, html: clipboardHtml(text, links) } }
}

export function textPasteTransition(
  document: Document,
  location: Location,
  nodeId: NodeId,
  cursor: number,
  clipboard: Extract<ClipboardPayload, { kind: 'text' }>,
  createIds: (count: number) => NodeId[],
  selectionEnd = cursor,
): StructuralTransition {
  const pasted = normalizePasteLines(clipboard)
  const multiline = pasted.text.includes('\n')
  if (selectionEnd > cursor) {
    const node = requireNode(document, nodeId).node
    // Try a single splice first. Deleting the selected part alone could invalidate a URL
    // that stays valid after replacement. Otherwise use the normal clipboard link rules.
    if (
      !multiline &&
      node.links?.some(
        (link) => link.start <= cursor && selectionEnd <= link.end && (cursor > link.start || selectionEnd < link.end),
      )
    ) {
      const replacement = replaceLinkedText(node.text, node.links, cursor, selectionEnd, pasted.text)
      const end = cursor + pasted.text.length
      if (replacement.links.some((link) => link.start <= cursor && end <= link.end)) {
        return {
          document: editNodeContent(document, nodeId, replacement.text, replacement.links),
          location,
          focus: { nodeId, cursor: end },
        }
      }
    }
    document = removeTextRange(document, nodeId, cursor, selectionEnd)
  }
  if (!multiline) {
    return {
      document: pasteText(document, nodeId, cursor, pasted.text, pasted.links),
      location,
      focus: { nodeId, cursor: cursor + pasted.text.length },
    }
  }
  const lines = pasted.text.split('\n')
  const ids = createIds(lines.length - 1)
  const finalNodeId = ids.at(-1) ?? nodeId
  return {
    document: pasteMultilineText(document, nodeId, cursor, lines, ids, pasted.links),
    location: locationForSiblingOf(document, nodeId, finalNodeId, location),
    // `split` always returns at least one line, so the empty fallback only satisfies the type.
    focus: { nodeId: finalNodeId, cursor: (lines.at(-1) ?? '').length },
  }
}

/** Normalize native line endings without moving hyperlink endpoints onto neighboring characters. */
function normalizePasteLines(
  clipboard: Extract<ClipboardPayload, { kind: 'text' }>,
): Extract<ClipboardPayload, { kind: 'text' }> {
  if (!clipboard.text.includes('\r')) return clipboard
  const removed = [...clipboard.text.matchAll(/\r\n/g)].map((match) => match.index)
  const offset = (position: number): number => {
    let low = 0
    let high = removed.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (removed[middle]! < position) low = middle + 1
      else high = middle
    }
    return position - low
  }
  return {
    ...clipboard,
    text: clipboard.text.replace(/\r\n?/g, '\n'),
    ...(clipboard.links === undefined
      ? {}
      : { links: clipboard.links.map((link) => ({ ...link, start: offset(link.start), end: offset(link.end) })) }),
  }
}

export function imagePasteTransition(
  document: Document,
  location: Location,
  nodeId: NodeId,
  attachment: AttachmentReference,
  createId: () => NodeId,
): StructuralTransition {
  const target = requireNode(document, nodeId).node
  if (target.attachment === undefined) {
    return {
      document: attachImage(document, nodeId, attachment),
      location,
      focus: { nodeId, cursor: target.text.length },
    }
  }
  const newId = createId()
  return {
    document: insertSiblingAfter(document, nodeId, newId, '', attachment),
    location: locationForSiblingOf(document, nodeId, newId, location),
    focus: { nodeId: newId, cursor: 0 },
  }
}

function locationForSiblingOf(
  document: Document,
  nodeId: NodeId,
  selectedNodeId: NodeId,
  location: Location,
): Location {
  if (location.currentParentId !== nodeId) return { ...location, selectedNodeId }
  return { currentParentId: requireNode(document, nodeId).parent?.id ?? null, selectedNodeId }
}

function clipboardHtml(text: string, links: Array<{ start: number; end: number; url: string }>): string {
  const parts: string[] = []
  let position = 0
  for (const link of links) {
    parts.push(escapeClipboardHtml(text.slice(position, link.start)))
    const label = escapeClipboardHtml(text.slice(link.start, link.end))
    parts.push(`<a href="${escapeClipboardHtml(link.url)}">${label}</a>`)
    position = link.end
  }
  parts.push(escapeClipboardHtml(text.slice(position)))
  return parts.join('').replaceAll('\n', '<br>')
}

function escapeClipboardHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}
