import { expect, it } from 'vitest'
import fc from 'fast-check'
import { propertyRuns } from '../test/property-runs'
import type { LinkRange, TreeNode } from '../domain/document'
import { textPasteTransition } from './editor-clipboard-transitions'

// @requirement PRODUCT.md §13.1
// @requirement PRODUCT.md §14
it('keeps rich link offsets through mixed line endings', () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom('\n', '\r\n', '\r'), { minLength: 1, maxLength: 30 }), (breaks) => {
      let text = ''
      const links: LinkRange[] = []
      const expectedNodes: TreeNode[] = []
      for (const [index, lineBreak] of breaks.entries()) {
        const url = `https://example.com/${index}`
        // A prefix keeps automatic URL recognition from masking lost clipboard metadata.
        const prefix = index % 2 === 0 ? 'X🔹' : 'X'
        links.push({ start: text.length + prefix.length, end: text.length + prefix.length + url.length, url })
        const linePrefix = (index === 0 ? 'abc' : '') + prefix
        expectedNodes.push({
          id: index === 0 ? 'target' : `new-${index}`,
          text: linePrefix + url,
          links: [{ start: linePrefix.length, end: linePrefix.length + url.length, url }],
          children: [],
        })
        text += prefix + url + lineBreak
      }

      const result = textPasteTransition(
        { roots: [{ id: 'target', text: 'abcdef', children: [] }] },
        { currentParentId: null, selectedNodeId: 'target' },
        'target',
        3,
        { kind: 'text', text, links },
        (count) => Array.from({ length: count }, (_, index) => `new-${index + 1}`),
      )

      expectedNodes.push({ id: `new-${breaks.length}`, text: 'def', children: [] })
      expect(result.document.roots).toEqual(expectedNodes)
      expect(result.focus).toEqual({ nodeId: `new-${breaks.length}`, cursor: 0 })
    }),
    { numRuns: propertyRuns(50) },
  )
})

// @requirement PRODUCT.md §13
it('pastes a replacement between the original prefix and suffix with the caret immediately after the insertion', () => {
  fc.assert(
    fc.property(
      fc.string(),
      fc.string({ minLength: 1 }),
      fc.string(),
      fc.stringMatching(/^[a-z]{1,20}$/),
      (prefix, selected, suffix, inserted) => {
        const node = { id: 'n', text: prefix + selected + suffix, children: [] }
        const result = textPasteTransition(
          { roots: [node] },
          { currentParentId: null, selectedNodeId: 'n' },
          'n',
          prefix.length,
          { kind: 'text', text: inserted },
          () => [],
          prefix.length + selected.length,
        )

        expect(result.document.roots[0]?.text).toBe(prefix + inserted + suffix)
        expect(result.focus).toEqual({ nodeId: 'n', cursor: prefix.length + inserted.length })
      },
    ),
    { numRuns: propertyRuns(100) },
  )
})
