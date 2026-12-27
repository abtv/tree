import { expect, it } from 'vitest'
import fc from 'fast-check'
import type { TreeNode } from '../domain/document'
import { propertyRuns } from '../test/property-runs'
import { searchNodes } from './node-search'

interface NodeSpec {
  readonly parent: number
  readonly words: readonly string[]
  readonly separator: string
  readonly starred: boolean
}

const nodeSpec = fc.record({
  parent: fc.nat(),
  words: fc.array(fc.constantFrom('plan', 'Plan', 'xplan', 'planx', 'note', 'Note', 'a'), { maxLength: 4 }),
  separator: fc.constantFrom(' ', '', '-'),
  starred: fc.boolean(),
})

const query = fc
  .array(fc.constantFrom('plan', 'Plan', 'note', 'pl', 'an'), { minLength: 1, maxLength: 2 })
  .map((terms) => terms.join(' '))

/** Builds a forest in which each node's parent is an earlier node or the root list. */
function forest(specs: readonly NodeSpec[]): { roots: TreeNode[]; parents: Map<string, string>; texts: string[] } {
  const roots: TreeNode[] = []
  const nodes: TreeNode[] = []
  const parents = new Map<string, string>()
  specs.forEach((spec, index) => {
    const parent = (spec.parent % (index + 1)) - 1
    const created: TreeNode = {
      id: `n${index}`,
      text: spec.words.join(spec.separator),
      children: [],
      ...(spec.starred ? { starred: true } : {}),
    }
    nodes.push(created)
    if (parent < 0) roots.push(created)
    else (nodes[parent]!.children as TreeNode[]).push(created)
    parents.set(created.id, parent < 0 ? 'root' : `n${parent}`)
  })
  return { roots, parents, texts: nodes.map(({ text }) => text) }
}

/** ASCII smart case: a term with an uppercase letter keeps its case. */
function contains(text: string, term: string): boolean {
  return /[A-Z]/.test(term) ? text.includes(term) : text.toLowerCase().includes(term)
}

function eligible(specs: readonly NodeSpec[], parents: Map<string, string>, texts: string[], search: string): string[] {
  const terms = [...new Set(search.split(' '))]
  const ancestorTexts = (id: string): string[] => {
    const parent = parents.get(id)!
    return parent === 'root' ? [] : [texts[Number(parent.slice(1))]!, ...ancestorTexts(parent)]
  }
  return specs.flatMap((_, index) => {
    const chain = ancestorTexts(`n${index}`)
    const own = texts[index]!
    const local = terms.some((term) => contains(own, term))
    const covered = terms.every((term) => contains(own, term) || chain.some((text) => contains(text, term)))
    return local && covered ? [`n${index}`] : []
  })
}

// @requirement PRODUCT.md §20.14.3
it('only reorders matching nodes, lists stars first and keeps each parent in at most a strong and a weak run', () => {
  fc.assert(
    fc.property(fc.array(nodeSpec, { maxLength: 24 }), query, (specs, search) => {
      const { roots, parents, texts } = forest(specs)
      const work = searchNodes({ roots }, search)
      let step = work.next()
      while (!step.done) step = work.next()
      const results = step.value

      const ids = results.map(({ id }) => id)
      expect(new Set(ids).size).toBe(ids.length)
      expect([...ids].sort()).toEqual(eligible(specs, parents, texts, search).sort())
      const starred = results.map((result) => result.starred === true)
      expect(starred).toEqual([...starred].sort((left, right) => Number(right) - Number(left)))
      const blocks = new Map<string, number>()
      results.forEach((result, index) => {
        const key = `${result.starred === true}:${parents.get(result.id)}`
        const previous = results[index - 1]
        if (previous === undefined || `${previous.starred === true}:${parents.get(previous.id)}` !== key) {
          blocks.set(key, (blocks.get(key) ?? 0) + 1)
        }
      })
      expect(Math.max(0, ...blocks.values())).toBeLessThanOrEqual(2)
    }),
  )
})

/** Every occurrence, overlapping ones included, from the engine's own Unicode matching. */
function occurrences(text: string, query: string): number[] {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const flags = /\p{Lu}/u.test(query) ? 'gu' : 'giu'
  return [...text.matchAll(new RegExp(`(?=${literal})`, flags))].map((match) => match.index)
}

function beginsWord(text: string, offset: number): boolean {
  const before = text.slice(0, offset)
  if (!/[\p{L}\p{N}\p{M}]$/u.test(before)) return true
  return /\p{Ll}$/u.test(before) && /^\p{Lu}/u.test(text.slice(offset))
}

/** The match level of a note without ancestors or an image, or undefined when a term is absent (§20.14.3). */
function referenceLevel(text: string, terms: readonly string[]): number | undefined {
  if (terms.some((term) => occurrences(text, term).length === 0)) return undefined
  const query = terms.join(' ')
  const folded = text.trim().replace(/\s+/gu, ' ')
  const found = occurrences(folded, query)
  // Matching pairs code points one to one, whatever UTF-16 length a case variant has.
  if (found[0] === 0 && [...folded].length === [...query].length) return 1
  if (found.some((offset) => beginsWord(folded, offset))) return 2
  if (terms.length === 1) return 4
  return terms.every((term) => occurrences(text, term).some((offset) => beginsWord(text, offset))) ? 3 : 4
}

// @requirement PRODUCT.md §20.14.3
it('ranks short and long notes by an independent reading of the match levels across scripts and overlaps', () => {
  const letters = [
    'a',
    'A',
    'n',
    'к',
    'К',
    'ß',
    'ẞ',
    '\u{1df95}',
    's',
    '\u{10400}',
    '\u{10428}',
    '\u0301',
    '0',
    '.',
    '-',
    '😀',
  ]
  const text = fc
    .array(fc.constantFrom(...letters, ' ', '  ', '\n', '\t'), { maxLength: 14 })
    .map((parts) => parts.join(''))
  const term = fc.array(fc.constantFrom(...letters), { minLength: 1, maxLength: 2 }).map((parts) => parts.join(''))
  // The filler pushes a note past the native text limit, onto the streaming matcher.
  const note = fc.tuple(text, fc.boolean()).map(([value, long]) => (long ? `${value} ${'_'.repeat(520)}` : value))

  fc.assert(
    fc.property(
      fc.array(note, { minLength: 1, maxLength: 12 }),
      fc.uniqueArray(term, { minLength: 1, maxLength: 2 }),
      (texts, terms) => {
        const roots = texts.map((value, index) => ({ id: String(index), text: value, children: [] }))
        const expected = texts
          .flatMap((value, index) => {
            const level = referenceLevel(value, terms)
            if (level === undefined) return []
            const firstMatch = Math.min(...terms.map((item) => occurrences(value, item)[0]!))
            return [{ id: String(index), level, length: value.trim().length, firstMatch }]
          })
          .sort((left, right) => left.level - right.level || left.length - right.length)
        // Siblings share one run for strong results and one for weak ones, so the levels alone order them.

        const work = searchNodes({ roots }, terms.join(' '))
        let step = work.next()
        while (!step.done) step = work.next()

        expect(step.value.map(({ id, firstMatch }) => ({ id, firstMatch }))).toEqual(
          expected.map(({ id, firstMatch }) => ({ id, firstMatch })),
        )
      },
    ),
    { numRuns: propertyRuns(300) },
  )
})

// @requirement PRODUCT.md §20.14.3
it('keeps large groups in stable rank order both as siblings and as distinct parent runs', () => {
  // Known ranks for "plan ready": full, phrase at a word start, then both words.
  // Level takes precedence over length. Equal lengths retain their input order.
  const examples = [
    ['  plan ready  ', 0],
    ['plan ready B', 1],
    ['plan ready A', 1],
    ['plan ready tomorrow', 2],
    ['ready plan', 3],
    ['ready for plan', 4],
  ] as const
  const order = (roots: TreeNode[]) => {
    const work = searchNodes({ roots }, 'plan ready')
    let step = work.next()
    while (!step.done) step = work.next()
    return step.value.map(({ id }) => id)
  }

  fc.assert(
    fc.property(fc.array(fc.constantFrom(...examples), { minLength: 4, maxLength: 40 }), (cycle) => {
      const entries = Array.from({ length: 1600 }, (_, index) => {
        const [text, rank] = cycle[index % cycle.length]!
        return { node: { id: String(index), text, children: [] }, rank }
      })
      const flat = entries.map(({ node }) => node)
      const groups = flat.map((node) => ({
        id: 'group' + node.id,
        text: 'Team',
        children: [{ id: 'last' + node.id, text: 'ready for the next project plan', children: [] }, node],
      }))
      const expected = [...entries].sort((a, b) => a.rank - b.rank).map(({ node }) => node.id)

      expect(order(flat)).toEqual(expected)
      expect(order(groups)).toEqual(expected.flatMap((id) => [id, 'last' + id]))
    }),
    { numRuns: propertyRuns(8) },
  )
})
