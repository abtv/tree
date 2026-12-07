import { expect, it, vi } from 'vitest'
import { searchKeywords } from './keyword-search'
import { runGlobalSearch, searchNodes } from './node-search'
import type { Document } from '../domain/document'

const document: Document = {
  roots: [
    { id: 'a', text: 'Alpha #work #w', children: [{ id: 'b', text: 'alpha alpha #Work', children: [] }] },
    { id: 'c', text: 'ALPHA #worker', children: [] },
    { id: 'd', text: 'link #work', links: [{ start: 5, end: 10, url: 'https://example.com' }], children: [] },
  ],
}

it.each(['', ' \t\n'])('finishes an empty query %j without traversing the document', (query) => {
  const roots = vi.fn(() => document.roots)
  const work = searchNodes(
    {
      get roots() {
        return roots()
      },
    },
    query,
  )
  let step = work.next()
  while (!step.done) step = work.next()

  expect(step.value).toEqual([])
  expect(roots).not.toHaveBeenCalled()
})

it('restores ancestor paths after leaving nested branches and separates breadcrumb levels', () => {
  const work = searchNodes(
    {
      roots: [
        {
          id: 'root',
          text: 'needle root',
          children: [
            {
              id: 'branch',
              text: '  Done\n  branch ',
              struckThrough: true,
              children: [{ id: 'deep', text: 'needle deep', children: [] }],
            },
            { id: 'sibling', text: 'needle sibling', children: [] },
          ],
        },
        { id: 'outside', text: 'needle outside', children: [] },
      ],
    },
    'needle',
  )
  let next = work.next()
  while (!next.done) next = work.next()

  expect(next.value).toEqual([
    { id: 'root', text: 'needle root', path: null },
    {
      id: 'deep',
      text: 'needle deep',
      path: 'needle root › Done branch',
      parentId: 'branch',
      pathStruckMatches: [{ start: 14, end: 25 }],
    },
    { id: 'sibling', text: 'needle sibling', path: 'needle root', parentId: 'root' },
    { id: 'outside', text: 'needle outside', path: null },
  ])
})

// @requirement PRODUCT.md §20.14.3
it('puts matching stars first and preserves traversal order within each group', () => {
  const work = searchNodes(
    {
      roots: [
        {
          id: 'parent',
          text: 'Note',
          children: [{ id: 'star-child', text: 'Zulu note', starred: true, children: [] }],
        },
        { id: 'other', text: 'Another note', children: [] },
        { id: 'star-root', text: 'Alpha note', starred: true, children: [] },
        { id: 'unmatched', text: 'Meeting', starred: true, children: [] },
      ],
    },
    'note',
  )

  let next = work.next()
  while (!next.done) next = work.next()

  expect(next.value.map(({ id }) => id)).toEqual(['star-child', 'star-root', 'parent', 'other'])
})

// @requirement PRODUCT.md §20.14.3
it('puts matching marked nodes, then starred nodes, before ordinary matches', () => {
  const work = searchNodes(
    {
      roots: [
        { id: 'plain', text: 'Plain note', children: [] },
        { id: 'star', text: 'Star note', starred: true, children: [] },
        {
          id: 'mark-parent',
          text: 'Marked note',
          marked: true,
          children: [{ id: 'mark-child', text: 'Marked child note', marked: true, children: [] }],
        },
        { id: 'mark-root', text: 'Second marked note', marked: true, children: [] },
        { id: 'unmatched', text: 'Meeting', marked: true, children: [] },
      ],
    },
    'note',
  )

  let next = work.next()
  while (!next.done) next = work.next()

  expect(next.value.map(({ id }) => id)).toEqual(['mark-parent', 'mark-child', 'mark-root', 'star', 'plain'])
  expect(next.value[0]).toMatchObject({ marked: true })
})

function ids(roots: Document['roots'], query: string): string[] {
  const work = searchNodes({ roots }, query)
  let next = work.next()
  while (!next.done) next = work.next()
  return next.value.map(({ id }) => id)
}

// @requirement PRODUCT.md §20.14.3
it('puts full matches first inside each of the marked, starred and ordinary groups', () => {
  const roots: Document['roots'] = [
    { id: 'plain-part', text: 'Alpha plan', children: [] },
    { id: 'star-part', text: 'Alpha plan B', starred: true, children: [] },
    { id: 'mark-part', text: 'Plan alpha', marked: true, children: [] },
    { id: 'plain-full', text: 'alpha', children: [] },
    { id: 'star-full', text: 'ALPHA', starred: true, children: [] },
    { id: 'mark-full', text: 'Alpha', marked: true, children: [] },
    { id: 'plain-full-later', text: 'Alpha', children: [] },
  ]

  expect(ids(roots, 'alpha')).toEqual([
    'mark-full',
    'mark-part',
    'star-full',
    'star-part',
    'plain-full',
    'plain-full-later',
    'plain-part',
  ])
})

// @requirement PRODUCT.md §20.14.3
it.each([
  { flags: { marked: true as const }, text: 'Alpha' },
  { flags: { marked: true as const }, text: 'Plan alpha' },
  { flags: { starred: true as const }, text: 'Alpha' },
  { flags: { starred: true as const }, text: 'Plan alpha' },
])('keeps an isolated flagged match ahead of ordinary matches ($flags, $text)', ({ flags, text }) => {
  const roots: Document['roots'] = [
    { id: 'ordinary', text: 'Another alpha note', children: [] },
    { id: 'flagged', text, ...flags, children: [] },
  ]

  expect(ids(roots, 'alpha')).toEqual(['flagged', 'ordinary'])
})

// @requirement PRODUCT.md §20.14.3
it('treats a full match as the whole node text with smart case, collapsed whitespace and trimmed ends', () => {
  const roots: Document['roots'] = [
    { id: 'longer', text: 'Open the plan now', children: [] },
    { id: 'spaced', text: '  open   the\nplan ', children: [] },
    { id: 'lower', text: 'open the plan', children: [] },
    { id: 'title', text: 'Open the plan', children: [] },
  ]

  expect(ids(roots, 'open the plan')).toEqual(['spaced', 'lower', 'title', 'longer'])
  expect(ids(roots, 'Open the plan')).toEqual(['title', 'longer'])
  expect(ids(roots, 'plan open')).toEqual(['longer', 'spaced', 'lower', 'title'])
})

// @requirement PRODUCT.md §20.14.3
it('normalizes query whitespace and applies whole-query smart case when ranking full matches', () => {
  const roots: Document['roots'] = [
    { id: 'partial', text: 'Open THE PLAN', children: [] },
    { id: 'full', text: 'Open the plan', children: [] },
  ]

  expect(ids(roots, ' \tOpen  the\nplan ')).toEqual(['full', 'partial'])
})

// @requirement PRODUCT.md §20.14.3
it('judges a full match by the node own text, not by its ancestors', () => {
  const roots: Document['roots'] = [
    { id: 'alpha', text: 'Alpha', children: [{ id: 'child', text: 'child', children: [] }] },
    { id: 'exact', text: 'alpha child', children: [] },
  ]

  expect(ids(roots, 'alpha child')).toEqual(['exact', 'child'])
})

// @requirement PRODUCT.md §20.14.3
// @requirement PRODUCT.md §20.16.3
it('publishes matched keywords after flags and before ordinary matches in one list', () => {
  const scheduled: (() => void)[] = []
  const publish = vi.fn()

  runGlobalSearch(
    {
      roots: [
        { id: 'plain', text: 'Mass', children: [] },
        { id: 'star', text: 'Mass', starred: true, children: [] },
        { id: 'mark', text: 'Mass', marked: true, children: [] },
      ],
      keywords: ['Zeta', 'Maſſ Project', 'Mass'],
    },
    'Mass',
    publish,
    {
      schedule: (run) => {
        scheduled.push(run)
        return () => undefined
      },
    },
  )
  scheduled.shift()?.()

  expect(publish).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ id: 'mark', marked: true }),
    expect.objectContaining({ id: 'star', starred: true }),
    { id: 'mass', text: 'Mass', path: null, keyword: true },
    { id: 'mass project', text: 'Maſſ Project', path: null, keyword: true },
    expect.objectContaining({ id: 'plain' }),
  ])
})

// @requirement PRODUCT.md §20.14.3
// @requirement PRODUCT.md §20.16.3
it('matches whole query terms and puts keywords first when no matched nodes are flagged', () => {
  const scheduled: (() => void)[] = []
  const publish = vi.fn()

  runGlobalSearch(
    {
      roots: [{ id: 'plain', text: 'Blue Planet release', children: [] }],
      keywords: ['Lube Planet', 'blue Planet', 'Plan Blue'],
    },
    'Blue Plane',
    publish,
    {
      schedule: (run) => {
        scheduled.push(run)
        return () => undefined
      },
    },
  )
  scheduled.shift()?.()

  expect(publish).toHaveBeenCalledExactlyOnceWith([
    { id: 'blue planet', text: 'blue Planet', path: null, keyword: true },
    { id: 'plain', text: 'Blue Planet release', path: null },
  ])
})

// @requirement PRODUCT.md §20.16.3
it('does not start a keyword filter scan for a query made only of whitespace', () => {
  const work = searchKeywords(['Blue Planet'], ' \t\n')

  expect(work.next()).toEqual({ done: true, value: [] })
})

// @requirement PRODUCT.md §20.14.3
it.each([{ marked: true }, { starred: true }] as const)(
  'keeps the first priority group when the other groups do not match (%j)',
  (flags) => {
    const source: Document = {
      roots: [
        { id: 'plain', text: 'Note', children: [] },
        { id: 'priority', text: 'Note', ...flags, children: [] },
      ],
    }

    expect(results('note', source).map(({ id }) => id)).toEqual(['priority', 'plain'])
  },
)

// @requirement PRODUCT.md §20.14.2
it('carries the image of a matching node, with its natural size when stored', () => {
  const work = searchNodes(
    {
      roots: [
        {
          id: 'sized',
          text: 'Plan',
          attachment: { id: 'a1', mimeType: 'image/png', width: 800, height: 240, searchText: 'release' },
          children: [],
        },
        {
          id: 'unsized',
          text: '',
          attachment: { id: 'a2', mimeType: 'image/png', searchText: 'release' },
          children: [],
        },
        { id: 'plain', text: 'release notes', children: [] },
      ],
    },
    'release',
  )

  let next = work.next()
  while (!next.done) next = work.next()

  expect(next.value.map(({ id, text, attachment }) => ({ id, text, attachment }))).toEqual([
    { id: 'sized', text: 'Plan', attachment: { id: 'a1', width: 800, height: 240 } },
    { id: 'unsized', text: 'Image', attachment: { id: 'a2' } },
    { id: 'plain', text: 'release notes', attachment: undefined },
  ])
  expect(next.value[0]?.imageExcerpt).toEqual({ text: 'release', matches: [{ start: 0, end: 7 }] })
  expect(next.value[1]?.imageExcerpt?.replacesTitle).toBe(true)
  expect(next.value[2]?.imageExcerpt).toBeUndefined()
})

// @requirement PRODUCT.md §20.14.2
it('shows bounded evidence for image terms, including additional matches and ancestor attribution', () => {
  const searchText = `${'😀'.repeat(13)}xx version Tree Version ${'tail '.repeat(28)}`
  const work = searchNodes(
    {
      roots: [
        {
          id: 'source',
          text: 'Roadmap',
          attachment: { id: 'pic', mimeType: 'image/png', searchText },
          children: [
            { id: 'child', text: 'Release notes', children: [] },
            { id: 'visible', text: 'Release Tree Version', children: [] },
          ],
        },
        { id: 'outside', text: 'Release notes', children: [] },
      ],
    },
    'release tree Version',
  )

  let next = work.next()
  while (!next.done) next = work.next()

  expect(next.value.map(({ id }) => id)).toEqual(['child', 'visible'])
  const excerpt = next.value[0]?.imageExcerpt
  expect(excerpt).toMatchObject({ ancestor: 'Roadmap', text: expect.stringMatching(/^…😀.*…$/u) })
  expect(excerpt!.matches.map(({ start, end }) => excerpt!.text.slice(start, end))).toEqual(['Tree', 'Version'])
  expect(next.value[1]?.imageExcerpt).toBeUndefined()
})

// @requirement PRODUCT.md §20.14.2
// @requirement PRODUCT.md §20.14.3
it('keeps OCR evidence on its ancestor path and highlights every literal term inside an image', () => {
  const source: Document = {
    roots: [
      {
        id: 'outer',
        text: 'Roadmap',
        attachment: { id: 'outer-image', mimeType: 'image/png', searchText: 'tree @Project outer plan' },
        children: [
          {
            id: 'inner',
            text: 'Branch',
            attachment: { id: 'inner-image', mimeType: 'image/png', searchText: 'tree @Project inner' },
            children: [{ id: 'nested', text: 'Release @Project', children: [] }],
          },
          { id: 'sibling', text: 'Release @Project', children: [] },
          {
            id: 'own',
            text: 'Release @Project',
            attachment: { id: 'own-image', mimeType: 'image/png', searchText: 'plan @Project own' },
            children: [],
          },
          { id: 'visible', text: 'Release @Project tree plan', children: [] },
        ],
      },
      { id: 'outside', text: 'Release @Project', children: [] },
    ],
  }

  const matches = results('release tree plan @Project', source)

  expect(matches.map(({ id }) => id)).toEqual(['nested', 'sibling', 'own', 'visible'])
  expect(matches.find(({ id }) => id === 'sibling')?.imageExcerpt).toEqual({
    ancestor: 'Roadmap',
    text: 'tree @Project outer plan',
    matches: [
      { start: 0, end: 4 },
      { start: 5, end: 13 },
      { start: 20, end: 24 },
    ],
  })
  expect(matches.find(({ id }) => id === 'own')?.imageExcerpt).toEqual({
    text: 'plan @Project own',
    matches: [
      { start: 0, end: 4 },
      { start: 5, end: 13 },
    ],
  })
  expect(matches.find(({ id }) => id === 'visible')?.imageExcerpt).toBeUndefined()
})

// @requirement PRODUCT.md §20.14.2
it('does not reuse an earlier leaf image to explain a later node’s visible match', () => {
  const source: Document = {
    roots: [
      {
        id: 'image',
        text: 'Release',
        attachment: { id: 'pic', mimeType: 'image/png', searchText: 'Tree' },
        children: [],
      },
      { id: 'plain', text: 'Release Tree', children: [] },
    ],
  }

  const matches = results('release tree', source)

  // `plain` is the whole query, so it leads; `image` matches only through its image text.
  expect(matches.map(({ id }) => id)).toEqual(['plain', 'image'])
  expect(matches[0]?.imageExcerpt).toBeUndefined()
  expect(matches[1]?.imageExcerpt?.text).toBe('Tree')
})

// @requirement PRODUCT.md §20.14.2
it('keeps a clipped image match found after the streaming scan yields', () => {
  const term = `release${'x'.repeat(110)}`
  const context = 'before '.repeat(80)
  const source: Document = {
    roots: [
      {
        id: 'image',
        text: '',
        attachment: { id: 'pic', mimeType: 'image/png', searchText: context + term },
        children: [],
      },
    ],
  }

  const matches = results(term, source)

  expect(matches).toHaveLength(1)
  expect(matches[0]?.imageExcerpt).toEqual({
    text: `…${context.slice(-24)}${term.slice(0, 72)}…`,
    matches: [{ start: 25, end: 97 }],
    replacesTitle: true,
  })
})

// @requirement PRODUCT.md §20.14.2
it.each(['😀', '\u{10000}', '\u{203ff}', '\u{10fffd}'])('does not split %s at the excerpt end', (character) => {
  const before = `needle ${'x'.repeat(88)}`
  const source: Document = {
    roots: [
      {
        id: 'image',
        text: 'Photo',
        attachment: { id: 'pic', mimeType: 'image/png', searchText: `${before}${character} label` },
        children: [],
      },
    ],
  }

  expect(results('needle', source)[0]?.imageExcerpt).toEqual({
    text: `${before}…`,
    matches: [{ start: 0, end: 6 }],
  })
})

// @requirement PRODUCT.md §20.14.2
it('adds no image excerpt field to a result that no image explains', () => {
  const work = searchNodes({ roots: [{ id: 'plain', text: 'Release notes', children: [] }] }, 'release')
  let next = work.next()
  while (!next.done) next = work.next()

  expect(next.value).toHaveLength(1)
  expect(next.value[0]).not.toHaveProperty('imageExcerpt')
})

// @requirement PRODUCT.md §23.1
it('lists the notes of an Agenda day but never the day heading itself', () => {
  const work = searchNodes(
    {
      roots: [{ id: 'tree', text: 'Tree', children: [] }],
      agendaDays: [
        { id: 'agenda-day:20000', text: '2024-10-04', children: [{ id: 'note', text: '2024 plan', children: [] }] },
      ],
    },
    '2024',
  )
  let next = work.next()
  while (!next.done) next = work.next()

  expect(next.value.map(({ id }) => id)).toEqual(['note'])
})

it('cancels the pending callback and does not reschedule an already queued stale callback', () => {
  const callbacks: (() => void)[] = []
  const cancelled = vi.fn()
  const schedule = vi.fn((callback: () => void) => {
    callbacks.push(callback)
    return cancelled
  })
  const publish = vi.fn()
  const cancel = runGlobalSearch({ roots: [{ id: 'long', text: 'a'.repeat(100_000), children: [] }] }, 'xyz', publish, {
    schedule,
  })
  callbacks.shift()!()

  cancel()
  callbacks.shift()!()

  expect(cancelled).toHaveBeenCalledOnce()
  expect(schedule).toHaveBeenCalledTimes(2)
  expect(callbacks).toEqual([])
  expect(publish).not.toHaveBeenCalled()
})

it('includes finished branches', () => {
  const source: Document = {
    roots: [
      {
        id: 'finished',
        text: 'Report',
        struckThrough: true,
        children: [{ id: 'archived', text: 'Report draft', struckThrough: true, children: [] }],
      },
      { id: 'open', text: 'Report outline', children: [] },
    ],
  }
  const callbacks: (() => void)[] = []
  const scheduler = {
    schedule(callback: () => void) {
      callbacks.push(callback)
      return () => undefined
    },
  }
  const visible = vi.fn()

  runGlobalSearch(source, 'report', visible, scheduler)
  callbacks.forEach((callback) => callback())

  expect(visible).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ id: 'finished' }),
    expect.objectContaining({ id: 'archived' }),
    expect.objectContaining({ id: 'open' }),
  ])
})

function results(query: string, source = document) {
  const work = searchNodes(source, query)
  let next = work.next()
  while (!next.done) next = work.next()
  return next.value
}

// @requirement PRODUCT.md §20.14
it('searches the complete tree once per node using literal smart case and parent paths', () => {
  expect(results('alpha').map(({ id }) => id)).toEqual(['a', 'b', 'c'])
  expect(results('Alpha').map(({ id }) => id)).toEqual(['a'])
  expect(results('a.*')).toEqual([])
  expect(results('alpha')[1]).toMatchObject({ path: 'Alpha #work #w' })
})

// @requirement PRODUCT.md §20.14.3
it('matches # terms as literal smart-case text, including prefixes and link text', () => {
  expect(results('#work').map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd'])
  expect(results('#Work').map(({ id }) => id)).toEqual(['b'])
  expect(results('#w').map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd'])
  expect(results('#new_tag')).toEqual([])
})

it('keeps complete multiline text and normalizes ancestor paths', () => {
  const parent = '  Project\n  #tag  #tag'
  const text = `${'long '.repeat(50)}\n#tag #tag #tagged`
  const work = searchNodes(
    {
      roots: [
        {
          id: 'parent',
          text: parent,
          links: [{ start: parent.lastIndexOf('#tag'), end: parent.length, url: 'https://example.com' }],
          children: [
            {
              id: 'child',
              text,
              links: [{ start: text.indexOf('#tag'), end: text.indexOf('#tag') + 4, url: 'https://example.com' }],
              children: [],
            },
          ],
        },
      ],
    },
    '#tag',
  )
  let next = work.next()
  while (!next.done) next = work.next()
  const child = next.value.find((item) => item.id === 'child')!

  expect(child.text).toBe(text)
  expect(child.path).toBe('Project #tag #tag')
})

it('yields on long unmatched text and cancellation prevents stale publication', () => {
  const callbacks: (() => void)[] = []
  const publish = vi.fn()
  const cancel = runGlobalSearch({ roots: [{ id: 'a', text: 'a'.repeat(100_000), children: [] }] }, 'xyz', publish, {
    schedule: (callback) => {
      callbacks.push(callback)
      return () => undefined
    },
  })
  callbacks.shift()!()
  expect(publish).not.toHaveBeenCalled()
  expect(callbacks).toHaveLength(1)

  cancel()
  callbacks.shift()!()

  expect(publish).not.toHaveBeenCalled()
})
