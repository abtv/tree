import { isHttpUrl, type LinkRange } from '../domain/document'

const MAX_CLIPBOARD_HTML_LENGTH = 1_048_576
const MAX_ANCHOR_SEARCHES = 100

export function extractClipboardLinks(html: string, text: string): LinkRange[] {
  if (html.length > MAX_CLIPBOARD_HTML_LENGTH) return []
  const links: LinkRange[] = []
  let searchFrom = 0
  let scanFrom = 0
  let anchorsExamined = 0
  // Only fully aligned URL markup can continue past the general HTML budget. It advances
  // through both strings in lockstep, without searching the remaining text for each label.
  let exact = true
  while (exact || anchorsExamined < MAX_ANCHOR_SEARCHES) {
    const opening = findAnchorTag(html, scanFrom, false)
    if (opening === undefined) break
    anchorsExamined += 1
    const closing = findAnchorTag(html, opening.end, true)
    if (closing === undefined) break

    // The plain (unlinked) text preceding this anchor also occupies `text`, so a duplicate of the
    // label there must not be mistaken for this anchor's position: raise the floor by its decoded
    // length before searching, rather than only advancing past a previously found link.
    const gap = decodeHtmlSegment(html, scanFrom, opening.start)
    const gapEnd: number | undefined = exact ? alignedGapEnd(text, searchFrom, gap) : undefined
    exact = gapEnd !== undefined
    searchFrom = gapEnd ?? searchFrom + gap.length
    scanFrom = closing.end

    const url = decodeHtml(readQuotedHref(html.slice(opening.start, opening.end)) ?? '')
    const label = decodeHtmlSegment(html, opening.end, closing.start)
    exact = exact && label === url && text.startsWith(label, searchFrom) && isHttpUrl(url)
    if (!exact && anchorsExamined > MAX_ANCHOR_SEARCHES) break
    if (label.length === 0) continue
    const start = exact ? searchFrom : text.indexOf(label, searchFrom)
    if (start < 0) continue
    links.push({ start, end: start + label.length, url })
    searchFrom = start + label.length
  }
  return links
}

// A <br> and a native line ending occupy the same place in the copy. Keep offsets in
// the original text until the paste transition normalizes the lines and their links together.
function alignedGapEnd(text: string, offset: number, gap: string): number | undefined {
  for (let index = 0; index < gap.length; index++, offset++) {
    const character = gap[index]
    if (character === '\r' || character === '\n') {
      if (text[offset] !== '\r' && text[offset] !== '\n') return undefined
      if (character === '\r' && gap[index + 1] === '\n') index++
      if (text[offset] === '\r' && text[offset + 1] === '\n') offset++
    } else if (text[offset] !== character) return undefined
  }
  return offset
}

interface AnchorTagRange {
  start: number
  end: number
}

function findAnchorTag(html: string, from: number, closing: boolean): AnchorTagRange | undefined {
  let searchFrom = from
  while (searchFrom < html.length) {
    const start = html.indexOf('<', searchFrom)
    if (start < 0) return undefined
    searchFrom = start + 1
    let nameStart = start + 1
    if (closing) {
      if (html[nameStart] !== '/') continue
      nameStart += 1
    } else if (html[nameStart] === '/') {
      continue
    }
    if (html[nameStart]?.toLowerCase() !== 'a' || !isTagNameBoundary(html[nameStart + 1])) continue
    const end = findTagEnd(html, nameStart + 1)
    if (end < 0) return undefined
    return { start, end: end + 1 }
  }
  return undefined
}

function isTagNameBoundary(value: string | undefined): boolean {
  return value === undefined || value === '>' || value === '/' || isHtmlWhitespace(value)
}

function findTagEnd(html: string, from: number, to = html.length): number {
  let quote: string | undefined
  for (let index = from; index < to; index += 1) {
    const character = html[index]!
    if (quote !== undefined) {
      if (character === quote) quote = undefined
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '>') {
      return index
    }
  }
  return -1
}

function readQuotedHref(openingTag: string): string | undefined {
  let index = 2
  while (index < openingTag.length - 1) {
    while (isHtmlWhitespace(openingTag[index])) index += 1
    if (openingTag[index] === '>' || openingTag[index] === '/') return undefined
    const nameStart = index
    while (
      index < openingTag.length &&
      !isHtmlWhitespace(openingTag[index]) &&
      openingTag[index] !== '=' &&
      openingTag[index] !== '>'
    ) {
      index += 1
    }
    if (nameStart === index) {
      index += 1
      continue
    }
    const name = openingTag.slice(nameStart, index).toLowerCase()
    while (isHtmlWhitespace(openingTag[index])) index += 1
    if (openingTag[index] !== '=') {
      if (name === 'href') return undefined
      continue
    }
    index += 1
    while (isHtmlWhitespace(openingTag[index])) index += 1
    const quote = openingTag[index]
    if (quote === '"' || quote === "'") {
      const valueStart = index + 1
      const valueEnd = openingTag.indexOf(quote, valueStart)
      if (valueEnd < 0) return undefined
      if (name === 'href') return openingTag.slice(valueStart, valueEnd)
      index = valueEnd + 1
    } else {
      while (index < openingTag.length && !isHtmlWhitespace(openingTag[index]) && openingTag[index] !== '>') {
        index += 1
      }
      if (name === 'href') return undefined
    }
  }
  return undefined
}

// Decodes an arbitrary HTML span into the plain text it renders as: entities are unescaped, `<br>`
// becomes a newline, and any other tag is dropped. Used both for an anchor's label and for the
// plain text between two anchors, so their decoded lengths stay comparable within `text`.
function decodeHtmlSegment(html: string, from: number, to: number): string {
  let label = ''
  let cursor = from
  while (cursor < to) {
    const tagStart = html.indexOf('<', cursor)
    if (tagStart < 0 || tagStart >= to) {
      label += html.slice(cursor, to)
      break
    }
    label += html.slice(cursor, tagStart)
    const tagEnd = findTagEnd(html, tagStart + 1, to)
    if (tagEnd < 0 || tagEnd >= to) {
      label += html.slice(tagStart, to)
      break
    }
    const tag = html.slice(tagStart, tagEnd + 1)
    // A second whitespace run requires a slash, so malformed tags cannot split one run quadratically.
    if (/^<br\s*(?:\/\s*)?>$/i.test(tag)) label += '\n'
    cursor = tagEnd + 1
  }
  return decodeHtml(label)
}

function isHtmlWhitespace(value: string | undefined): boolean {
  return value !== undefined && (value === ' ' || value === '\t' || value === '\n' || value === '\r' || value === '\f')
}

function decodeHtml(value: string): string {
  return value.replace(/&(?:amp|quot|lt|gt|nbsp|#(?:\d+|x[\da-f]+));/gi, (reference) => {
    switch (reference.toLowerCase()) {
      case '&amp;':
        return '&'
      case '&quot;':
        return '"'
      case '&lt;':
        return '<'
      case '&gt;':
        return '>'
      case '&nbsp;':
        return '\u00a0'
    }

    const numeric = reference.slice(2, -1)
    const codePoint =
      numeric[0]?.toLowerCase() === 'x' ? Number.parseInt(numeric.slice(1), 16) : Number.parseInt(numeric, 10)
    if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return '\ufffd'
    return String.fromCodePoint(codePoint)
  })
}
