import { expect, it } from 'vitest'
import fc from 'fast-check'
import type { TreeNode } from '../domain/document'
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
