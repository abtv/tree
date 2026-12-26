import { expect, it } from 'vitest'
import { starredNodes } from './starred-nodes'
import { editNodeText, type Document } from '../domain/document'

it('reuses unchanged branch summaries after editing a 10000-node document', () => {
  let reads = 0
  const document: Document = {
    roots: [
      {
        id: 'root',
        text: 'Root',
        children: Array.from({ length: 10_000 }, (_, index) => ({
          id: `${index}`,
          text: `Node ${index}`,
          ...(index === 5000 ? { starred: true as const } : {}),
          get children() {
            reads++
            return []
          },
        })),
      },
    ],
  }
  const start = performance.now()
  expect(starredNodes(document)).toHaveLength(1)
  const changed = editNodeText(document, '0', 'Edited')
  reads = 0

  const result = starredNodes(changed)
  expect(result).toHaveLength(1)
  expect(reads).toBeLessThan(10)
  expect(starredNodes(changed)).toBe(result)
  expect(performance.now() - start).toBeLessThan(2000)
})

it('lists 3000 starred nodes among 6000 nodes, half struck through, in document order within budget', () => {
  const document: Document = {
    roots: Array.from({ length: 100 }, (_, release) => ({
      id: `release-${release}`,
      text: `Release 0.${99 - release} - shared release title`,
      children: Array.from({ length: 60 }, (_, index) => ({
        id: `${release}-${index}`,
        text: `${59 - index} - Shared task title`,
        children: [],
        ...(index % 2 === 0 ? { struckThrough: true as const } : { starred: true as const }),
      })),
    })),
  }

  const start = performance.now()
  const results = starredNodes(document)
  const elapsed = performance.now() - start

  expect(results).toHaveLength(3000)
  expect(results.slice(0, 2).map(({ id }) => id)).toEqual(['0-1', '0-3'])
  // Sorted grouping measured 9.5 ms on an Apple Silicon Mac (2026-11-23); document order does less work.
  expect(elapsed).toBeLessThan(200)
})

it('bounds the first empty Search traversal over a large document with sparse stars', () => {
  const durations: number[] = []
  for (let run = 0; run < 5; run++) {
    const roots = Array.from({ length: 100_000 }, (_, i) => ({
      id: String(i),
      text: 'Note',
      children: [],
      ...(i % 1000 === 0 ? { starred: true as const } : {}),
    }))

    const start = performance.now()
    const results = starredNodes({ roots })
    durations.push(performance.now() - start)

    expect(results).toHaveLength(100)
    expect(results.at(-1)?.id).toBe('99000')
  }

  const medianMs = durations.sort((a, b) => a - b)[2]!
  console.log('PERF first starred entries', { medianMs, durations })
  expect(medianMs).toBeLessThan(4)
})
