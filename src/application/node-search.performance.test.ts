import { expect, it } from 'vitest'
import type { Document } from '../domain/document'
import { runGlobalSearch, searchNodes } from './node-search'

it('slices a 10000-node result set and a 250000-character nonmatch', () => {
  for (const document of [
    { roots: Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), text: 'needle', children: [] })) },
    { roots: [{ id: 'long', text: 'a'.repeat(250_000), children: [] }] },
    {
      roots: [
        {
          id: 'image',
          text: '',
          attachment: {
            id: 'png',
            mimeType: 'image/png' as const,
            searchText: 'a'.repeat(1_048_576),
          },
          children: [],
        },
      ],
    },
  ]) {
    const callbacks: (() => void)[] = []
    let count = -1
    let slices = 0
    const start = performance.now()
    runGlobalSearch(
      document,
      'needle',
      (results) => {
        count = results.length
      },
      {
        schedule: (callback) => {
          callbacks.push(callback)
          return () => undefined
        },
      },
    )
    while (callbacks.length > 0) {
      callbacks.shift()!()
      slices++
    }

    expect(count).toBe(document.roots.length === 1 ? 0 : 10_000)
    expect(slices).toBeGreaterThan(1)
    expect(performance.now() - start).toBeLessThan(2000)
  }
})

it.each(['needle', 'needle plan'])('matches many short notes per generator step for "%s"', (query) => {
  const count = 10_000
  const roots = Array.from({ length: count }, (_, i) => ({ id: String(i), text: 'needle plan', children: [] }))
  const work = searchNodes({ roots }, query)
  let steps = 0
  let units = 0

  let step = work.next()
  while (!step.done) {
    steps++
    if (typeof step.value === 'number') units += step.value
    step = work.next()
  }

  expect(step.value).toHaveLength(count)
  // One step per checkpoint took more CPU than matching: 40,000 steps for one term.
  expect(steps).toBeLessThan(count / 5)
  // The scheduler bounds a slice by these units, so every note has to count.
  expect(units).toBeGreaterThan(count)
})

/** Runs a search slice by slice and reports the result count and the duration of the slowest slice in ms. */
function slowestSlice(document: Document, query: string): { count: number; longest: number } {
  const callbacks: (() => void)[] = []
  let count = -1
  let longest = 0
  runGlobalSearch(
    document,
    query,
    (results) => {
      count = results.length
    },
    {
      schedule: (callback) => {
        callbacks.push(callback)
        return () => undefined
      },
    },
  )
  while (callbacks.length > 0) {
    const start = performance.now()
    callbacks.shift()!()
    longest = Math.max(longest, performance.now() - start)
  }
  return { count, longest }
}

const child = (id: string, index: number, length: number) => ({
  id,
  text: `${index % 3 === 0 ? 'x' : ''}needle ${'detail '.repeat(length)}`,
  children: [],
})

it.each([
  {
    shape: 'across 500 parents',
    roots: Array.from({ length: 500 }, (_, parent) => ({
      id: `p${parent}`,
      text: `Group ${parent}`,
      children: Array.from({ length: 100 }, (_, index) =>
        child(`p${parent}c${index}`, index, (parent * 7 + index) % 13),
      ),
    })),
  },
  {
    // One run per section with scattered lengths makes the member sort the largest.
    shape: 'under one parent',
    roots: [
      {
        id: 'parent',
        text: 'Group',
        children: Array.from({ length: 50_000 }, (_, index) => child(`c${index}`, index, (index * 7919) % 97)),
      },
    ],
  },
])('ranks 50000 results $shape in short slices', ({ roots }) => {
  const { count, longest } = slowestSlice({ roots }, 'needle')

  expect(count).toBe(50_000)
  // Before ranking was split into batches, the slowest slice measured 4.8 to 9.8 ms across 500 parents
  // and 7.2 to 7.5 ms under one parent on an M4 (2026-12-18). Keep the same limit for every slice.
  expect(longest).toBeLessThan(60)
})

it('keeps every slice short while ranking a long text whose matches all lie inside a word', () => {
  const { count, longest } = slowestSlice(
    { roots: [{ id: 'dense', text: `x${'a'.repeat(1_000_000)}`, children: [] }] },
    'a',
  )

  expect(count).toBe(1)
  // The slowest slice measured 6.9 ms on an M4 (2026-12-19). Without a checkpoint after each occurrence inside a word,
  // both ranking scans ran in one slice of 112 ms.
  expect(longest).toBeLessThan(60)
})

it('scans long ancestor context once while matching many descendants', () => {
  const document = {
    roots: [
      {
        id: 'root',
        text: `${'x'.repeat(250_000)} context @alex #k8s &meeting`,
        children: Array.from({ length: 1000 }, (_, index) => ({
          id: String(index),
          text: 'opensearch-dashboards',
          children: [],
        })),
      },
    ],
  }
  const start = performance.now()
  const work = searchNodes(document, 'context @alex #k8s &meeting opensearch')
  let step = work.next()
  let checkpoints = 0
  while (!step.done) {
    checkpoints++
    step = work.next()
  }

  expect(step.value).toHaveLength(1000)
  expect(checkpoints).toBeLessThan(600_000)
  expect(performance.now() - start).toBeLessThan(2000)
})

it('does not rebuild a shared path and its struck ranges for every sibling result', () => {
  let labelReads = 0
  const text = '  Project\n  #work'
  const count = 2000
  const document = {
    roots: [
      {
        id: 'root',
        get text() {
          labelReads++
          return text
        },
        struckThrough: true as const,
        children: Array.from({ length: count }, (_, index) => ({
          id: String(index),
          text: 'meeting',
          children: [],
        })),
      },
    ],
  }

  const work = searchNodes(document, '#work meeting')
  let step = work.next()
  while (!step.done) step = work.next()

  expect(step.value).toHaveLength(count)
  expect(step.value[0]).toMatchObject({
    parentId: 'root',
    path: 'Project #work',
    pathStruckMatches: [{ start: 0, end: 13 }],
  })
  expect(step.value.at(-1)?.pathStruckMatches).toBe(step.value[0]?.pathStruckMatches)
  expect(labelReads).toBeLessThan(30)
})

it('reuses long ancestor image evidence and a bounded set of highlights across descendants', () => {
  const count = 2000
  const document = {
    roots: [
      {
        id: 'source',
        text: 'Roadmap',
        attachment: {
          id: 'image',
          mimeType: 'image/png' as const,
          searchText: `${'x'.repeat(250_000)} release Version`,
        },
        children: Array.from({ length: count }, (_, index) => ({ id: String(index), text: 'Notes', children: [] })),
      },
    ],
  }
  const work = searchNodes(document, 'release Version notes')

  let step = work.next()
  let checkpoints = 0
  while (!step.done) {
    checkpoints++
    step = work.next()
  }

  expect(step.value).toHaveLength(count)
  expect(checkpoints).toBeLessThan(220_000)
  const excerpt = step.value[0]!.imageExcerpt!
  expect(excerpt.text.length).toBeLessThanOrEqual(98)
  expect(excerpt.matches.map(({ start, end }) => excerpt.text.slice(start, end))).toEqual(['release', 'Version'])
  expect(step.value.every((result) => result.imageExcerpt?.matches === excerpt.matches)).toBe(true)
})
