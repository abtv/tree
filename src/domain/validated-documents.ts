import type { Document } from './document-types'

// Documents are immutable. Remember validation, without retaining an ID set for every history snapshot.
const validatedDocuments = new WeakSet<Document>()

export function isValidated(document: Document): boolean {
  return validatedDocuments.has(document)
}

/** Only after a full check of the live and archived nodes. */
export function markValidated(document: Document): void {
  validatedDocuments.add(document)
}

/**
 * Carries validation over an edit that gave one existing node another text. That edit keeps every id, the tree,
 * Archive and every other field, so the only thing left to check is the text itself. A shared index does not justify
 * this: other edits share one too. An edit that adds, removes or moves nodes needs the full check.
 */
export function inheritValidationAfterTextEdit(from: Document, to: Document, text: unknown): void {
  if (typeof text === 'string' && validatedDocuments.has(from)) validatedDocuments.add(to)
}
