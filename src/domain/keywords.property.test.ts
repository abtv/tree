import { expect, it } from 'vitest'
import fc from 'fast-check'
import { propertyRuns } from '../test/property-runs'
import type { Document } from './document-types'
import { parsePersistedState, serializeState } from './document-serialization'
import { keywordKey, normalizeKeyword, normalizeKeywordList, toggleKeyword } from './keywords'

// @requirement PRODUCT.md §20.16.1
it('gives two texts one identity exactly when a case-insensitive match takes one for the other', () => {
  // Letters whose case classes hold more than two members, or none beyond themselves.
  const letter = fc.constantFrom(
    ...['a', 'A', 's', 'S', 'ſ', 'σ', 'ς', 'Σ', 'ß', 'ẞ', 'ı', 'i', 'I', 'İ', 'k', 'K', 'é', 'É', 'μ', 'Μ'],
    ...[String.fromCodePoint(0x212a), String.fromCodePoint(0xb5), String.fromCodePoint(0x10400)],
  )
  const text = fc.array(letter, { minLength: 1, maxLength: 4 }).map((letters) => letters.join(''))
  fc.assert(
    fc.property(text, text, (first, second) => {
      const matches = new RegExp(`^${first.normalize('NFC')}$`, 'iu').test(second.normalize('NFC'))

      expect(keywordKey(first) === keywordKey(second)).toBe(matches)
    }),
    { numRuns: propertyRuns(500) },
  )
})

// @requirement PRODUCT.md §20.16.1
it('normalizes idempotently and toggles a keyword back to the original document', () => {
  fc.assert(
    fc.property(fc.string(), fc.array(fc.string(), { maxLength: 4 }), (phrase, existing) => {
      const normalized = normalizeKeyword(phrase)
      const document: Document = {
        roots: [{ id: 'a', text: '', children: [] }],
        ...(normalizeKeywordList(existing).length === 0 ? {} : { keywords: normalizeKeywordList(existing) }),
      }
      const toggle = (current: Document): Document => toggleKeyword(current, phrase)?.document ?? current

      if (normalized !== undefined) expect(normalizeKeyword(normalized)).toBe(normalized)
      expect(normalizeKeywordList(normalizeKeywordList(existing))).toEqual(normalizeKeywordList(existing))
      expect(toggleKeyword(document, phrase)).toEqual(
        normalized === undefined ? undefined : expect.objectContaining({ added: expect.any(Boolean) }),
      )
      expect(toggle(toggle(document)).keywords ?? []).toEqual(
        // Toggling an existing keyword removes it, and adding it back appends it at the end.
        (document.keywords ?? []).some((keyword) => keyword.toLowerCase() === normalized?.toLowerCase())
          ? [
              ...(document.keywords ?? []).filter((keyword) => keyword.toLowerCase() !== normalized!.toLowerCase()),
              normalized,
            ]
          : (document.keywords ?? []),
      )
    }),
    { numRuns: propertyRuns(300) },
  )
})

// @requirement PRODUCT.md §20.16
it('saves and restores any keyword list in its normalized form', () => {
  fc.assert(
    fc.property(fc.array(fc.string(), { maxLength: 5 }), (keywords) => {
      const document: Document = { roots: [{ id: 'a', text: '', children: [] }], keywords }
      const saved = JSON.parse(
        JSON.stringify(serializeState(document, { currentParentId: null, selectedNodeId: 'a' })),
      ) as unknown
      const restored = parsePersistedState(saved).document

      expect(restored.keywords ?? []).toEqual(normalizeKeywordList(keywords))
    }),
    { numRuns: propertyRuns(200) },
  )
})
