import { expect, it } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import { searchNodes } from './node-search'

function ids(document: Document, query: string): string[] {
  const work = searchNodes(document, query)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value.map(({ id }) => id)
}

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.3
it('requires all unordered terms with flexible whitespace and smart case per term', () => {
  const document = { roots: [node('a', 'OpenSearch    slow'), node('b', 'SLOW opensearch'), node('c', 'slow')] }

  // `b` is the whole query, ignoring case, so it leads (§20.14.3).
  expect(ids(document, 'slow opensearch')).toEqual(['b', 'a'])
  expect(ids(document, '  opensearch\t\n slow\u00a0')).toEqual(['a', 'b'])
  expect(ids(document, 'OpenSearch slow')).toEqual(['a'])
  expect(ids(document, 'opensearch SLOW')).toEqual(['b'])
  // The matcher receives the repeated term undeduplicated, so no text contains the query; the shortest text leads.
  expect(ids(document, 'slow slow')).toEqual(['c', 'b', 'a'])
  expect(ids(document, ' \t\n')).toEqual([])
  expect(ids(document, '')).toEqual([])
})

it('inherits every term through the full chain and excludes siblings without their own match', () => {
  const document = {
    roots: [
      node('root', '@Alex', [
        node('second', '#K8s', [
          node('third', '&Meeting', [
            node('fourth', 'Infrastructure', [node('leaf', 'opensearch-dashboards'), node('sibling', 'postgres')]),
          ]),
        ]),
      ]),
      node('outside', 'opensearch'),
      node('direct', '@Alex #K8s &Meeting Infrastructure opensearch'),
    ],
  }

  // A node that matches terms only through its ancestors is weak, so it follows `direct` (§20.14.3).
  expect(ids(document, '@alex #k8s &meeting infrastructure opensearch')).toEqual(['direct', 'leaf'])
  expect(ids(document, 'opensearch #k8s @alex')).toEqual(['direct', 'leaf'])
  expect(ids(document, '@ALEX #k8s opensearch')).toEqual([])
  expect(ids(document, '@alex #K8s opensearch')).toEqual(['direct', 'leaf'])
  expect(ids(document, '@alex #k8s')).toEqual(['direct', 'second'])
  expect(ids(document, '@alex')).toEqual(['root', 'direct'])
})

it('returns both a matching ancestor and descendant without leaking across sibling branches', () => {
  const document = {
    roots: [
      node('root', 'alpha beta', [node('child', 'beta'), node('blank', 'unrelated')]),
      node('other-root', 'beta', [node('other-child', 'beta')]),
    ],
  }

  expect(ids(document, 'alpha beta')).toEqual(['root', 'child'])
})

// @requirement PRODUCT.md §20.14.3
it.each(['#', '@', '&'])('matches a %s term as literal text, like any other term', (prefix) => {
  const document = {
    roots: [
      node('exact', `${prefix}Alex opensearch`),
      node('longer', `${prefix}Alexander opensearch`),
      node('embedded', `email${prefix}Alex opensearch`),
      node('bare', 'Alex opensearch'),
    ],
  }

  expect(ids(document, `${prefix}alex opensearch`)).toEqual(['exact', 'longer', 'embedded'])
  expect(ids(document, `${prefix}ALEX opensearch`)).toEqual([])
})

it('inherits from complete ancestor text beyond the displayed path cutoff', () => {
  const document = { roots: [node('root', `${'x'.repeat(200)} alpha`, [node('leaf', 'beta')])] }

  expect(ids(document, 'alpha beta')).toEqual(['leaf'])
})
