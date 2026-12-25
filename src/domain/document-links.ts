import type { LinkRange } from './document-types'

/** Most ranges already follow the text. Keep the caller's array intact when they do not. */
export function rangesInTextOrder<T extends { readonly start: number }>(ranges: readonly T[]): readonly T[] {
  return ranges.some((range, index) => index > 0 && range.start < ranges[index - 1]!.start)
    ? ranges.toSorted((a, b) => a.start - b.start)
    : ranges
}

export function isHttpUrl(value: string): boolean {
  if (/\s/.test(value)) return false
  try {
    const url = new URL(value)
    // URL construction already rejects HTTP(S) URLs without a host. Removing just
    // this host-length guard is equivalent; changing protocol acceptance is not.
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0
  } catch {
    return false
  }
}

/** Scan pasted or edited words without retaining unrelated text tokens. */
export function* recognizeHttpLinks(text: string): Generator<LinkRange> {
  for (const match of text.matchAll(/\S+/g)) {
    const url = match[0]
    if (!/^https?:/i.test(url) || !isHttpUrl(url)) continue
    yield { start: match.index, end: match.index + url.length, url }
  }
}

/** Most text has no scheme at all, which spares it the scan of its words. */
function mayHoldHttpLink(text: string): boolean {
  return /https?:/i.test(text)
}

/** Whether any whitespace-delimited word of the text is a hyperlink. */
export function hasHttpLink(text: string): boolean {
  return mayHoldHttpLink(text) && !recognizeHttpLinks(text).next().done
}

const NO_LINKS: readonly LinkRange[] = Object.freeze([])
const linksByNode = new WeakMap<object, readonly LinkRange[]>()

/**
 * The hyperlinks of a node, in text order: every whitespace-delimited word of its text that is a valid
 * HTTP(S) URL (`docs/PRODUCT.md` §13). They are computed from the text, so no edit can leave them out of
 * step with it. A node is immutable, so its result is kept for as long as the node object lives.
 */
export function nodeLinks(node: { readonly text: string }): readonly LinkRange[] {
  const known = linksByNode.get(node)
  if (known !== undefined) return known
  const links = hasHttpLink(node.text) ? Array.from(recognizeHttpLinks(node.text)) : NO_LINKS
  linksByNode.set(node, links)
  return links
}

export function normalizeLinks(
  links: readonly LinkRange[],
  text: string,
  requireMatchingText = true,
  rejectInvalidUrls = false,
): LinkRange[] {
  const sorted = links
    .filter((link) => {
      const validUrl = isHttpUrl(link.url)
      if (rejectInvalidUrls && !validUrl) throw new Error('Saved link URLs must use HTTP or HTTPS.')
      return (
        // The overlap check below also rejects negative starts, even without this bound.
        link.start >= 0 &&
        link.end > link.start &&
        link.end <= text.length &&
        (!requireMatchingText || text.slice(link.start, link.end) === link.url) &&
        validUrl
      )
    })
    .sort((a, b) => a.start - b.start)
  const result: LinkRange[] = []
  for (const link of sorted) {
    if ((result.at(-1)?.end ?? 0) > link.start) continue
    result.push({ ...link })
  }
  return result
}

export function reconcileLinkTextEdit(
  text: string,
  links: readonly LinkRange[],
  nextText: string,
  draft?: LinkRange,
): { links: LinkRange[]; draft?: LinkRange; createsNewLink: boolean } {
  if (text === nextText)
    return { links: normalizeLinks(links, text), createsNewLink: false, ...(draft === undefined ? {} : { draft }) }
  let start = 0
  // For unequal strings, character comparison stops at the shorter string's end.
  // Removing/inclusively extending just these bounds, or changing their nested &&
  // to ||, is equivalent. The character comparison still rejects the first unequal pair.
  while (start < text.length && start < nextText.length && text[start] === nextText[start]) start += 1
  let oldEnd = text.length
  let newEnd = nextText.length
  while (oldEnd > start && newEnd > start && text[oldEnd - 1] === nextText[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }
  return reconcileLinkEditAt(links, nextText, { start, oldEnd, newEnd }, { kind: 'inferred', draft })
}

function reconcileLinkEditAt(
  links: readonly LinkRange[],
  nextText: string,
  { start, oldEnd, newEnd }: { start: number; oldEnd: number; newEnd: number },
  source: { kind: 'explicit' } | { kind: 'inferred'; draft: LinkRange | undefined },
): { links: LinkRange[]; draft?: LinkRange; createsNewLink: boolean } {
  const draft = source.kind === 'inferred' ? source.draft : undefined
  const delta = newEnd - oldEnd
  // At the only use below, containment plus link.end === start implies oldEnd === start;
  // forcing this flag true is equivalent, whereas false loses whitespace append handling.
  const isPureAppend = start === oldEnd
  const insertedIntroducesWhitespace = /\s/.test(nextText.slice(start, newEnd))
  const editedLink = [...links, ...(draft === undefined ? [] : [draft])].find((link) => {
    // start <= oldEnd, so the final start <= link.end guard follows from oldEnd <= link.end.
    // A malformed element in an otherwise empty fallback array cannot pass the first bound.
    if (!(link.start <= start && oldEnd <= link.end && start <= link.end)) return false
    // A known insertion at the first character's offset precedes the link. Keep the existing
    // suffix-typing behavior at its other end, where non-whitespace extends the link.
    if (source.kind === 'explicit' && isPureAppend && start === link.start) return false
    // A pure append exactly at a link's end that starts with whitespace begins new, unrelated
    // text rather than extending the link; leave the link untouched instead of absorbing it.
    if (isPureAppend && link.end === start && insertedIntroducesWhitespace) return false
    return true
  })
  const retained = links
    // This filter matters for edits spanning more than one range. Native reconciliation
    // models one contiguous edit; callers with disjoint edits use replaceLinkedTextRanges.
    .filter((link) => link !== editedLink && (link.end <= start || link.start >= oldEnd))
    .map((link) => (link.start >= oldEnd ? { ...link, start: link.start + delta, end: link.end + delta } : { ...link }))
  if (editedLink !== undefined) {
    const projected = {
      start: editedLink.start,
      end: editedLink.end + delta,
      url: nextText.slice(editedLink.start, editedLink.end + delta),
    }
    if (isHttpUrl(projected.url))
      return { links: normalizeLinks([...retained, projected], nextText), createsNewLink: false }
    // Whitespace typed inside a link splits it into words. Each word that is a valid URL stays a
    // link, so a URL typed in front of an existing word keeps its link once the space is typed.
    if (insertedIntroducesWhitespace) {
      const words: LinkRange[] = []
      for (const link of recognizeHttpLinks(nextText.slice(projected.start, projected.end))) {
        words.push({ ...link, start: projected.start + link.start, end: projected.start + link.end })
      }
      if (words.length > 0) return { links: normalizeLinks([...retained, ...words], nextText), createsNewLink: true }
    }
    return {
      links: normalizeLinks(retained, nextText),
      createsNewLink: false,
      ...(projected.end > projected.start ? { draft: projected } : {}),
    }
  }
  let tokenStart = Math.min(start, nextText.length)
  let tokenEnd = Math.min(newEnd, nextText.length)
  // The loop bounds make both indexed characters present; their ?? fallbacks are defensive.
  while (tokenStart > 0 && !/\s/.test(nextText[tokenStart - 1] ?? '')) tokenStart -= 1
  while (tokenEnd < nextText.length && !/\s/.test(nextText[tokenEnd] ?? '')) tokenEnd += 1
  const recognized = Array.from(recognizeHttpLinks(nextText.slice(tokenStart, tokenEnd)), (link) => ({
    ...link,
    start: tokenStart + link.start,
    end: tokenStart + link.end,
  })).filter((link) =>
    start === newEnd ? link.start <= start && start <= link.end : link.start < newEnd && start < link.end,
  )
  if (recognized.length > 0 && source.kind === 'explicit') {
    // The command did not touch these ranges. A recognized token can include an existing link
    // after a boundary deletion, but cannot replace it or mark it as newly created.
    const existing = normalizeLinks(retained, nextText)
    let index = 0
    const created = recognized.filter((link) => {
      while (index < existing.length && existing[index]!.end <= link.start) index += 1
      return index === existing.length || link.end <= existing[index]!.start
    })
    return {
      links: created.length === 0 ? existing : [...existing, ...created].sort((a, b) => a.start - b.start),
      createsNewLink: created.length > 0,
    }
  }
  if (recognized.length > 0) {
    // Token endpoints are a whitespace boundary or a string endpoint. A nonempty
    // matching URL cannot be immediately adjacent across that boundary, so strict
    // versus inclusive comparisons here agree for normalized links.
    const first = recognized[0]!.start
    const last = recognized.at(-1)!.end
    const untouched = retained.filter((link) => link.end <= first || link.start >= last)
    // A deletion can rediscover one unchanged URL on either side of the removed
    // text. Check the original ranges: a repeated prefix can make the inferred
    // deletion appear to overlap the first characters of an unchanged URL.
    const alreadyLinked =
      start === newEnd &&
      links.some(
        (link) =>
          link.url === recognized[0]!.url &&
          ((link.start === first && link.end === last) || (link.start + delta === first && link.end + delta === last)),
      )
    return {
      links: normalizeLinks([...untouched, ...recognized], nextText),
      createsNewLink: !alreadyLinked,
    }
  }
  const shiftedDraft =
    draft === undefined || (start < draft.end && draft.start < oldEnd)
      ? undefined
      : draft.start >= oldEnd
        ? { ...draft, start: draft.start + delta, end: draft.end + delta }
        : draft
  return {
    links: normalizeLinks(retained, nextText),
    createsNewLink: false,
    ...(shiftedDraft === undefined ? {} : { draft: shiftedDraft }),
  }
}

export function insertLinks(
  links: readonly LinkRange[],
  position: number,
  insertedText: string,
  insertedLinks?: readonly LinkRange[],
): LinkRange[] {
  const delta = insertedText.length
  const inserted = Array.from(insertedLinks ?? recognizeHttpLinks(insertedText))
    .filter((link) => insertedText.slice(link.start, link.end) === link.url)
    .map((link) => ({ ...link, start: link.start + position, end: link.end + position }))
  const shifted: LinkRange[] = []
  // Normalization below rechecks URLs and range bounds after shifting the links.
  for (const link of links) {
    if (link.start < position && position < link.end) {
      // A paste strictly inside a link mirrors typing: the destination follows the new covered
      // text, and the link is dropped when that text is no longer a valid HTTP(S) URL.
      const url = `${link.url.slice(0, position - link.start)}${insertedText}${link.url.slice(position - link.start)}`
      if (isHttpUrl(url)) shifted.push({ start: link.start, end: link.end + delta, url })
      continue
    }
    shifted.push({
      ...link,
      start: link.start >= position ? link.start + delta : link.start,
      end: link.end > position ? link.end + delta : link.end,
    })
  }
  return normalizeLinks(
    [...shifted, ...inserted],
    ' '.repeat(Math.max(position + delta, ...links.map((link) => link.end + delta), 0)),
    false,
  )
}

export function replaceLinkedText(
  text: string,
  links: readonly LinkRange[],
  start: number,
  end: number,
  insertedText: string,
): { text: string; links: LinkRange[]; createsNewLink: boolean } {
  const from = Math.max(0, Math.min(start, end, text.length))
  const to = Math.max(from, Math.min(Math.max(start, end), text.length))
  const nextText = `${text.slice(0, from)}${insertedText}${text.slice(to)}`
  if (text === nextText) return { text, links: normalizeLinks(links, text), createsNewLink: false }
  const reconciled = reconcileLinkEditAt(
    links,
    nextText,
    { start: from, oldEnd: to, newEnd: from + insertedText.length },
    { kind: 'explicit' },
  )
  return { text: nextText, links: reconciled.links, createsNewLink: reconciled.createsNewLink }
}

export interface LinkedTextEdit {
  start: number
  end: number
  inserted: string
}

/** Replay ordered, disjoint splices with the link rules of each original edit. */
export function replayLinkedTextSplices(text: string, links: readonly LinkRange[], edits: readonly LinkedTextEdit[]) {
  const tail = { text, links, createsNewLink: false }
  let previousEnd = 0
  for (const { start, end } of edits) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < previousEnd || end < start || end > text.length)
      return tail
    previousEnd = end
  }

  // Work from the end so each splice can use its offsets in the original text.
  return edits.reduceRight<typeof tail>((later, { start, end, inserted }) => {
    const result = replaceLinkedText(later.text, later.links, start, end, inserted)
    return { ...result, createsNewLink: later.createsNewLink || result.createsNewLink }
  }, tail)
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
export function caseEdits(text: string, start: number, end: number, mode: CaseChange): LinkedTextEdit[] {
  const edits: LinkedTextEdit[] = []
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

/**
 * Change the case of a whole text outside its hyperlinks. Each stored range keeps its text and address
 * and moves by the length change of the text before it; no new range is recognized.
 */
export function changeCaseOutsideLinks(
  text: string,
  links: readonly LinkRange[],
  mode: CaseChange,
): { text: string; links: LinkRange[] } {
  const edits = caseEdits(text, 0, text.length, mode)
  let nextText = ''
  let consumed = 0
  for (const edit of edits) {
    nextText += text.slice(consumed, edit.start) + edit.inserted
    consumed = edit.end
  }
  nextText += text.slice(consumed)

  // An edit lies wholly before or after a hyperlink of the text. A stored range that an edit changed
  // no longer matches its address, and normalization drops it.
  const moved = links.map((link) => {
    const delta = edits.reduce(
      (sum, edit) => (edit.end <= link.start ? sum + edit.inserted.length - (edit.end - edit.start) : sum),
      0,
    )
    return { ...link, start: link.start + delta, end: link.end + delta }
  })
  return { text: nextText, links: normalizeLinks(moved, nextText) }
}

/**
 * Apply several disjoint edits as one change, remapping link offsets instead of diffing text.
 * A single before/after diff cannot express an edit that touches two places at once, such as
 * wrapping a range in delimiters, so it would discard every link between the touched positions.
 */
export function replaceLinkedTextRanges(
  text: string,
  links: readonly LinkRange[],
  edits: readonly LinkedTextEdit[],
): { text: string; links: LinkRange[]; createsNewLink: boolean } {
  const ordered = edits
    .map((edit) => {
      const from = Math.max(0, Math.min(edit.start, edit.end, text.length))
      return {
        start: from,
        end: Math.max(from, Math.min(Math.max(edit.start, edit.end), text.length)),
        inserted: edit.inserted,
      }
    })
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const placements: { start: number; end: number }[] = []
  let nextText = ''
  let consumed = 0
  for (const edit of ordered) {
    if (edit.start < consumed) return { text, links: normalizeLinks(links, text), createsNewLink: false }
    nextText += text.slice(consumed, edit.start)
    placements.push({ start: nextText.length, end: nextText.length + edit.inserted.length })
    nextText += edit.inserted
    consumed = edit.end
  }
  nextText += text.slice(consumed)

  // A link ending exactly where text is inserted must not absorb the insertion, while a link
  // starting there moves behind it, so the two ends of a link shift by different amounts.
  const shift = (offset: number, isEnd: boolean): number => {
    let delta = 0
    for (const edit of ordered) {
      if (edit.end > offset) break
      // For a retained link, relaxing either equality alone is equivalent. start === offset
      // implies end === offset here; a nonempty edit ending at the link's end splits it
      // and is removed before remapping. Other changes still affect endpoint insertions.
      if (isEnd && edit.start === offset && edit.end === offset) continue
      delta += edit.inserted.length - (edit.end - edit.start)
    }
    return offset + delta
  }
  // Always choosing the replacement branch is equivalent: when start === end its two
  // comparisons are exactly the insertion predicate. The reverse change is meaningful.
  const splitsLink = (link: LinkRange, edit: { start: number; end: number }): boolean =>
    edit.start === edit.end
      ? link.start < edit.start && edit.start < link.end
      : edit.start < link.end && edit.end > link.start
  const retained = links
    .filter((link) => !ordered.some((edit) => splitsLink(link, edit)))
    .map((link) => ({ ...link, start: shift(link.start, false), end: shift(link.end, true) }))

  const created: LinkRange[] = []
  for (const placement of placements) {
    let tokenStart = placement.start
    let tokenEnd = placement.end
    // Placements are within nextText, so these bounded lookups never need the ?? fallbacks.
    while (tokenStart > 0 && !/\s/.test(nextText[tokenStart - 1] ?? '')) tokenStart -= 1
    while (tokenEnd < nextText.length && !/\s/.test(nextText[tokenEnd] ?? '')) tokenEnd += 1
    const candidate = nextText.slice(tokenStart, tokenEnd)
    if (!isHttpUrl(candidate)) continue
    if (retained.some((link) => link.start === tokenStart && link.end === tokenEnd)) continue
    created.push({ start: tokenStart, end: tokenEnd, url: candidate })
  }
  // As above, recognized token endpoints exclude adjacent normalized links. Strict
  // versus inclusive bounds agree; removing the whole filter does change overlapping URLs.
  const untouched = retained.filter((link) =>
    created.every((candidate) => link.end <= candidate.start || link.start >= candidate.end),
  )
  return {
    text: nextText,
    links: normalizeLinks([...untouched, ...created], nextText),
    createsNewLink: created.length > 0,
  }
}

export function linksForLine(
  links: readonly LinkRange[] | undefined,
  lineStart: number,
  lineLength: number,
): LinkRange[] {
  if (links === undefined) return []
  const lineEnd = lineStart + lineLength
  return links
    .filter((link) => link.start >= lineStart && link.end <= lineEnd)
    .map((link) => ({ ...link, start: link.start - lineStart, end: link.end - lineStart }))
}

export function linkAtPosition(links: readonly LinkRange[] | undefined, position: number): LinkRange | undefined {
  return links?.find((link) => link.start <= position && position < link.end)
}

export function splitLinks(links: readonly LinkRange[], position: number): { before: LinkRange[]; after: LinkRange[] } {
  return {
    before: links.filter((link) => link.end <= position).map((link) => ({ ...link })),
    after: links
      .filter((link) => link.start >= position)
      .map((link) => ({ ...link, start: link.start - position, end: link.end - position })),
  }
}
