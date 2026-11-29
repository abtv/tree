import { expect, it } from 'vitest'
import { allKeywordResults } from './keyword-search'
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

it('reuses sorted keyword rows and yields while filtering 20000 of them', () => {
  const keywords = Array.from(
    { length: 20_000 },
    (_, index) => `Needle ${String((index * 7919) % 20_000).padStart(5, '0')}`,
  )
  const document = { roots: [{ id: 'one', text: 'Other text', children: [] }], keywords }
  const startCold = performance.now()
  const cached = allKeywordResults(keywords)
  const coldMs = performance.now() - startCold
  const scheduled: (() => void)[] = []
  const start = performance.now()
  let found = -1
  let first: unknown

  runGlobalSearch(
    document,
    'needle',
    (rows) => {
      found = rows.length
      first = rows[0]
    },
    {
      schedule: (callback) => {
        scheduled.push(callback)
        return () => undefined
      },
    },
  )
  scheduled.shift()!()

  expect(found).toBe(-1)
  while (scheduled.length > 0) scheduled.shift()!()
  expect(found).toBe(20_000)
  expect(first).toBe(cached[0])
  expect(cached[0]!.text).toBe('Needle 00000')
  // Cold opening includes the sort and construction of every keyword row, not just the warm query.
  expect(coldMs).toBeLessThan(250)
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
