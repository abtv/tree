import fc from 'fast-check'
import { expect, it } from 'vitest'
import { agentAnswerOutline, isAllowedAnswerLink } from './agent-answer'
import { normalizeLinks } from './document-links'
import type { TreeNode } from './document-types'
import { propertyRuns } from '../test/property-runs'

/** Addresses of allowed sites, addresses that only resemble them, and addresses of other sites. */
const address = fc.oneof(
  fc.constantFrom(
    'https://example.atlassian.net/browse/EX-1',
    'https://docs.google.com/document/d/example/edit',
    'https://drive.google.com/file/d/example/view',
    'https://drive.google.com/viewerng/viewer?url=https://example.com/',
    'https://docs.google.com/forms/d/e/example/viewform',
    'https://example.atlassian.net@example.com/',
    'http://example.atlassian.net/browse/EX-1',
    'https://example.com/?d=data',
  ),
  fc.webUrl(),
)

/** A piece of an answer: plain text, an address in each Markdown form, or a character with a Markdown meaning. */
const fragment = fc.oneof(
  fc.string({ maxLength: 12 }),
  address,
  fc.tuple(fc.string({ minLength: 1, maxLength: 8 }), address).map(([label, url]) => `[${label}](${url})`),
  address.map((url) => `<${url}>`),
  fc.constantFrom('**', '__', '`', ' ', '\n', '- ', '  ', '(', ')', '.', '# '),
)

function flat(nodes: readonly TreeNode[]): TreeNode[] {
  return nodes.flatMap((node) => [node, ...flat(node.children)])
}

// @requirement PRODUCT.md §28.2
it('links only allowed addresses, and every link covers exactly its own address', () => {
  fc.assert(
    fc.property(fc.array(fragment, { maxLength: 12 }), (fragments) => {
      const nodes = flat(agentAnswerOutline(fragments.join('')))

      for (const { text, links = [] } of nodes) {
        expect(links.filter((link) => !isAllowedAnswerLink(link.url))).toEqual([])
        // The checks that load a saved document: a link that fails them is lost at the next start.
        expect(normalizeLinks(links, text, true, true)).toEqual(links)
      }
    }),
    { numRuns: propertyRuns(500) },
  )
})
