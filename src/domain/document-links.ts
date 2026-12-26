import type { LinkRange } from './document-types'

/**
 * The scheme, exactly two slashes and the first character of the host. URL construction alone is more lenient: it
 * also takes `https:example.com`, `https:/example.com` and backslashes for a complete address.
 */
const HTTP_ADDRESS_START = /^https?:\/\/[^/\\]/i

export function isHttpUrl(value: string): boolean {
  if (/\s/.test(value) || !HTTP_ADDRESS_START.test(value)) return false
  try {
    const url = new URL(value)
    // URL construction already rejects HTTP(S) URLs without a host. Removing just
    // this host-length guard is equivalent; changing protocol acceptance is not.
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0
  } catch {
    return false
  }
}

/** Only complete whitespace-delimited words starting with an HTTP(S) scheme can be links. */
export function* recognizeHttpLinks(text: string): Generator<LinkRange> {
  for (const match of text.matchAll(/(?:^|\s)(https?:\/\/\S+)/gi)) {
    const url = match[1]!
    if (!isHttpUrl(url)) continue
    const end = match.index + match[0].length
    yield { start: end - url.length, end, url }
  }
}

/** Most text has no scheme at all, which spares it the scan of its words. */
function mayHoldHttpLink(text: string): boolean {
  return /https?:\/\//i.test(text)
}

/** Whether any whitespace-delimited word of the text is a hyperlink. */
export function hasHttpLink(text: string): boolean {
  return mayHoldHttpLink(text) && !recognizeHttpLinks(text).next().done
}

const NO_LINKS: readonly LinkRange[] = Object.freeze([])
const linksByNode = new WeakMap<object, readonly LinkRange[]>()

/**
 * The hyperlinks of a node, in text order: every whitespace-delimited word of its text that is a valid
 * HTTP(S) URL (`docs/PRODUCT.md` §13). They are computed from the text and stored nowhere, so no edit can
 * leave them out of step with it. A node is immutable, so its result is kept for as long as the node
 * object lives.
 */
export function nodeLinks(node: { readonly text: string }): readonly LinkRange[] {
  const known = linksByNode.get(node)
  if (known !== undefined) return known
  const found = mayHoldHttpLink(node.text) ? Array.from(recognizeHttpLinks(node.text)) : NO_LINKS
  const links = found.length === 0 ? NO_LINKS : found
  linksByNode.set(node, links)
  return links
}

export interface TextEdit {
  start: number
  end: number
  inserted: string
}

/**
 * Apply edits to separate spans of a text as one change. The edits are in text order and do not overlap;
 * a list that breaks this, or leaves the text, changes nothing.
 */
export function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
  let output = ''
  let consumed = 0
  for (const edit of edits) {
    if (edit.start < consumed || edit.end < edit.start || edit.end > text.length) return text
    output += text.slice(consumed, edit.start) + edit.inserted
    consumed = edit.end
  }
  return output + text.slice(consumed)
}

export type CaseChange = 'toggle' | 'lower' | 'upper'

/** Vim's case change. It does not depend on the system locale, as in Vim. */
export function transformCase(text: string, mode: CaseChange): string {
  if (mode === 'lower') return text.toLowerCase()
  if (mode === 'upper') return text.toUpperCase()
  return Array.from(text, (character) =>
    character === character.toUpperCase() ? character.toLowerCase() : character.toUpperCase(),
  ).join('')
}

/**
 * The edits that change the case of `[start, end)` outside every hyperlink of the text. A link's text
 * is its URL, so recasing it would change the address; the case commands leave link text as it is
 * (`docs/PRODUCT.md` §20.2.11) and rewrite only the segments between links. Segments whose case does
 * not change produce no edit.
 */
export function caseEdits(text: string, start: number, end: number, mode: CaseChange): TextEdit[] {
  const edits: TextEdit[] = []
  const addSegment = (from: number, to: number): void => {
    if (to <= from) return
    const original = text.slice(from, to)
    const inserted = transformCase(original, mode)
    if (inserted !== original) edits.push({ start: from, end: to, inserted })
  }
  let from = start
  for (const link of mayHoldHttpLink(text) ? recognizeHttpLinks(text) : NO_LINKS) {
    if (link.end <= from) continue
    if (link.start >= end) break
    addSegment(from, link.start)
    from = Math.max(from, link.end)
  }
  addSegment(from, end)
  return edits
}

export function linkAtPosition(links: readonly LinkRange[], position: number): LinkRange | undefined {
  return links.find((link) => link.start <= position && position < link.end)
}
