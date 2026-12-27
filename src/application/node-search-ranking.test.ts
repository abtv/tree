import { expect, it, vi } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import * as textSearch from '../domain/text-search'
import { runGlobalSearch, searchNodes } from './node-search'

function node(id: string, text: string, children: TreeNode[] = [], flags: Partial<TreeNode> = {}): TreeNode {
  return { id, text, children, ...flags }
}

function ids(roots: Document['roots'], query: string): string[] {
  const work = searchNodes({ roots }, query)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value.map((result) => result.id)
}

// @requirement PRODUCT.md §20.14.3
// @requirement PRODUCT.md §22.1
it('ranks a single term in one scan per note and keeps the earliest match for opening', () => {
  const roots = [
    node('inside', 'xana'),
    node('later', '🍌 banAna'),
    node('early', 'ana plan'),
    node('full', '  aNa\n'),
    node('absent', 'no fruit'),
    // Beyond the native text limit, so the streaming matcher scans it.
    node('long', `xana ${'.'.repeat(600)}`),
  ]
  const nativeScans = vi.spyOn(textSearch, 'nextOccurrence')
  const streamingScans = vi.spyOn(textSearch, 'searchText')
  try {
    const work = searchNodes({ roots }, '  ana\t')
    let step = work.next()
    while (!step.done) step = work.next()

    expect(step.value.map(({ id, firstMatch }) => [id, firstMatch])).toEqual([
      ['full', 2],
      ['early', 0],
      ['later', 4],
      ['inside', 1],
      ['long', 1],
    ])
    // A native scan resumes after an occurrence inside a word. It never starts over.
    const started = nativeScans.mock.calls.filter(([, , from]) => from === 0).map(([text]) => text)
    expect(started).toEqual(roots.slice(0, -1).map((node) => node.text))
    expect(streamingScans.mock.calls.map(([text]) => text)).toEqual([roots.at(-1)!.text])
  } finally {
    nativeScans.mockRestore()
    streamingScans.mockRestore()
  }
})

// @requirement PRODUCT.md §20.14.3
it('orders single-term text matches before a shorter image-only match', () => {
  const roots = [
    node('image', '', [], { attachment: { id: 'a', mimeType: 'image/png', searchText: 'Plan' } }),
    node('inside', 'explanation'),
    node('starts', 'ProjectPlan for Friday'),
    node('full', ' Plan '),
  ]

  expect(ids(roots, 'plan')).toEqual(['full', 'starts', 'inside', 'image'])
})

// @requirement PRODUCT.md §20.14.3
it('orders the five match levels from the full match to an ancestor or image match', () => {
  const roots = [
    node('parent', 'Release', [
      node('ancestor', 'plan'),
      node('inside', 'explanation of a prerelease'),
      node('terms', 'plan the release'),
      node('phrase', 'the release plan'),
      node('full', 'release plan'),
      node('image', 'scan', [], { attachment: { id: 'a', mimeType: 'image/png', searchText: 'release plan' } }),
    ]),
  ]

  const order = ids(roots, 'release plan')

  // `ancestor` takes `release` from its parent and `image` both terms from its image: both are level 5, of equal length.
  expect(order).toEqual(['full', 'phrase', 'terms', 'inside', 'ancestor', 'image'])
})

// @requirement PRODUCT.md §20.14.3
it.each([
  { text: 'Plans', strong: true },
  { text: 'my plan', strong: true },
  { text: '#plan', strong: true },
  { text: 'openPlan', strong: true },
  { text: '😀plan', strong: true },
  { text: 'explanation', strong: false },
  { text: '2plan', strong: false },
  { text: 'e\u0301plan', strong: false },
  { text: '\u{1d49c}plan', strong: false },
  // A letter and a digit whose surrogate pairs sit at the range bounds: U+10000 is D800 DC00 and U+1D7FF ends in DFFF.
  { text: '\u{10000}plan', strong: false },
  { text: '\u{1d7ff}plan', strong: false },
])('treats plan in $text as a word start: $strong', ({ text, strong }) => {
  // The reference contains the term inside a word, so it is weak and no longer than any candidate.
  const roots = [node('reference', 'xplan'), node('candidate', text)]

  const order = ids(roots, 'plan')

  expect(order).toEqual(strong ? ['candidate', 'reference'] : ['reference', 'candidate'])
})

// @requirement PRODUCT.md §20.14.3
it.each([
  { text: 'Планы на год', strong: true },
  { text: 'мой план', strong: true },
  { text: 'распланировать', strong: false },
])('applies word starts to Cyrillic text: $text is strong: $strong', ({ text, strong }) => {
  const roots = [node('reference', 'xплан'), node('candidate', text)]

  const order = ids(roots, 'план')

  expect(order).toEqual(strong ? ['candidate', 'reference'] : ['reference', 'candidate'])
})

// @requirement PRODUCT.md §20.14.3
it('keeps siblings in one run placed by its best match and moves weak siblings after the strong runs', () => {
  const roots = [
    node('notes', 'Notes', [node('notes-plan', 'Plan')]),
    node('work', 'Work', [node('explanation', 'Explanation of release'), node('q3', 'Plan Q3'), node('q4', 'Plan Q4')]),
    node('home', 'Home', [node('vacation', 'Vacation plan')]),
  ]

  const order = ids(roots, 'plan')

  expect(order).toEqual(['notes-plan', 'q3', 'q4', 'vacation', 'explanation'])
})

// @requirement PRODUCT.md §20.14.3
it('ranks by the shorter own text within a level, for runs and for their members, then by document order', () => {
  const roots = [
    node('maps', 'Maps', [
      node('longer', 'River crossing'),
      node('padded', '  River map  '),
      node('same', 'River map'),
    ]),
    node('trips', 'Trips', [node('middle', 'Pack a bag for the walk along the river')]),
    node('ideas', 'Ideas', [node('short', 'Old river bridge')]),
    node('notes', 'Notes', [node('starts', 'Riverbank: a long note that begins with the query word')]),
  ]

  const order = ids(roots, 'river')

  // Starting the text earns no extra rank, and surrounding whitespace does not count toward the length.
  expect(order).toEqual(['padded', 'same', 'longer', 'short', 'middle', 'starts'])
})

// @requirement PRODUCT.md §20.14.3
it('lists strong and weak starred matches before strong and weak ordinary ones', () => {
  const roots = [
    node('ordinary-weak', 'replanned'),
    node('ordinary-strong', 'Plan'),
    node('starred-weak', 'replan', [], { starred: true }),
    node('starred-strong', 'Plan later', [], { starred: true }),
  ]

  const order = ids(roots, 'plan')

  expect(order).toEqual(['starred-strong', 'starred-weak', 'ordinary-strong', 'ordinary-weak'])
})

// @requirement PRODUCT.md §20.14.3
it('ranks the run of a node’s children independently and after the run of that node at equal rank', () => {
  const roots = [
    node('parent', 'plan A', [node('child', 'plan B')]),
    node('sibling', 'plan C'),
    node('other', 'plan D', [node('better', 'plan')]),
  ]

  const order = ids(roots, 'plan')

  // `better` is a full match, so its run leads the run of its parent; `child` ties with its parent's run and follows it.
  expect(order).toEqual(['better', 'parent', 'sibling', 'other', 'child'])
})

// @requirement PRODUCT.md §20.14.3
it('orders runs of equal rank by their first matches, not by their best ones', () => {
  const roots = [
    node('notes', 'Notes', [
      node('first', 'plan long text here'),
      node('folder', 'Folder', [node('nested', 'plan ab')]),
      node('best', 'plan cd'),
    ]),
  ]

  const order = ids(roots, 'plan')

  // Both runs have a best match of level 2 and length 7; the run of `notes` starts earlier, at `first`.
  expect(order).toEqual(['best', 'first', 'nested'])
})

// @requirement PRODUCT.md §20.14.3
it('compares the whole query for level 2 with whole-query smart case and collapsed whitespace', () => {
  const roots = [
    node('mixed', 'Plan Q3 review'),
    node('spaced', 'the  plan\nQ3'),
    node('later', 'a plan Q3 here and more'),
  ]

  // Uppercase `Q3` makes the whole query case-sensitive, so `Plan Q3` lacks the phrase and reaches only level 3.
  const order = ids(roots, 'plan Q3')

  expect(order).toEqual(['spaced', 'later', 'mixed'])
})

// @requirement PRODUCT.md §20.14.3
it('finds the whole query at a later word start after a first occurrence inside a word', () => {
  const roots = [node('reference', 'plan the release'), node('candidate', 'prerelease plan, then release plan')]

  const order = ids(roots, 'release plan')

  // The later occurrence makes the longer candidate level 2, ahead of the level 3 reference.
  expect(order).toEqual(['candidate', 'reference'])
})

// @requirement PRODUCT.md §20.14.3
it.each([
  { place: 'a dotted number', query: '0.0', reference: 'x0.0', text: '10.0.0.1' },
  { place: 'a camel-case word', query: 'ana', reference: 'xana', text: 'banAna' },
  // Beyond the row length that the native matcher takes, so the streaming matcher finds the occurrence.
  { place: 'a long text', query: '0.0', reference: 'x0.0', text: `10.0.0.1 ${'filler '.repeat(80)}` },
  // `ana` starts a word only at `Ana`; with `note` at the text start every term then starts a word.
  { place: 'one of two terms', query: 'ana note', reference: 'xnote ana', text: 'note banAna' },
])('finds a word start that overlaps an earlier occurrence inside a word in $place', ({ query, reference, text }) => {
  // The reference contains a term only inside a word, so it is weak and no longer than the candidate.
  const roots = [node('reference', reference), node('candidate', text)]

  const order = ids(roots, query)

  expect(order).toEqual(['candidate', 'reference'])
})

// @requirement PRODUCT.md §20.14
it('yields while ranking a long text whose matches all lie inside a word', () => {
  const callbacks: (() => void)[] = []
  const publish = vi.fn()
  runGlobalSearch({ roots: [node('dense', `x${'a'.repeat(100_000)}`)] }, 'a', publish, {
    schedule: (callback) => {
      callbacks.push(callback)
      return () => undefined
    },
  })
  let slices = 0

  while (callbacks.length > 0) {
    callbacks.shift()!()
    slices++
  }

  // A slice matches at most 65,536 characters (ARCHITECTURE.md §4.2.1), so one scan of this text needs a second slice.
  expect(slices).toBeGreaterThanOrEqual(2)
  expect(publish).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'dense' })])
})

// @requirement PRODUCT.md §20.14.3
it('puts a long note that is the whole phrase before a shorter one that only contains it', () => {
  const [first, second] = ['x'.repeat(300), 'y'.repeat(300)]
  const roots = [node('contains', `${first} ${second}!`), node('whole', ` ${first} \n\t  ${second} `)]

  expect(ids(roots, `${first} ${second}`)).toEqual(['whole', 'contains'])
})

// @requirement PRODUCT.md §20.14.3
it('orders the phrase levels of notes too long for native scans', () => {
  // Better levels get longer texts, so the length alone would reverse the order.
  const filler = (length: number) => '.'.repeat(600 + length)
  const roots = [
    node('inside a word', `xplan ready ${filler(0)}`),
    node('words apart', `xplan, ready, plan ${filler(10)}`),
    node('phrase at the end', `${filler(50)} plan ready`),
    node('phrase at the start', `plan ready ${filler(40)}`),
  ]

  expect(ids(roots, 'plan ready')).toEqual(['phrase at the start', 'phrase at the end', 'words apart', 'inside a word'])
})

// @requirement PRODUCT.md §20.14.2
it('gives a result only the fields that apply to its note', () => {
  const plain = node('plain', 'plan')
  const nested = node('nested', 'plan B', [], { starred: true, struckThrough: true })
  const work = searchNodes({ roots: [plain, node('team', 'Team', [nested], { struckThrough: true })] }, 'plan')
  let step = work.next()
  while (!step.done) step = work.next()

  expect(step.value).toStrictEqual([
    {
      id: 'nested',
      text: 'plan B',
      path: 'Team',
      parentId: 'team',
      pathStruckMatches: [{ start: 0, end: 4 }],
      struckThrough: true,
      starred: true,
      firstMatch: 0,
    },
    { id: 'plain', text: 'plan', path: null, firstMatch: 0 },
  ])
})

// @requirement PRODUCT.md §22.1
it.each([
  { length: 'short', prefix: 'term', scan: 'nextOccurrence' },
  // Beyond the native query limit the streaming matcher takes over, and it finishes this note without a checkpoint.
  { length: 'long', prefix: 'term'.repeat(9), scan: 'searchText' },
] as const)('stays interruptible while a note is matched against thousands of $length pasted terms', (example) => {
  const query = Array.from({ length: 3000 }, (_, index) => `${example.prefix}${index}`).join(' ')
  const scans = vi.spyOn(textSearch, example.scan)
  try {
    const work = searchNodes({ roots: [node('note', 'plan')] }, query)
    let mostScansPerStep = 0
    for (let step = work.next(); !step.done; step = work.next()) {
      mostScansPerStep = Math.max(mostScansPerStep, scans.mock.calls.length)
      scans.mockClear()
    }

    expect(mostScansPerStep).toBeGreaterThan(0)
    expect(mostScansPerStep).toBeLessThanOrEqual(64)
  } finally {
    scans.mockRestore()
  }
})

// @requirement PRODUCT.md §22.1
it.each([
  // 511 occurrences inside a word, all in one note short enough for native scans.
  { work: 'dense matches', text: `x${'a'.repeat(511)}`, query: 'a', leastSlices: 100 },
  { work: 'characters without a match', text: 'b'.repeat(512), query: 'a', leastSlices: 2 },
  // Both terms, the phrase and the first term again: four scans of each note.
  { work: 'repeated scans', text: `xplan ${'.'.repeat(480)} ready`, query: 'plan ready', leastSlices: 9 },
])('ends slices by the $work of short notes, not by their number', ({ text, query, leastSlices }) => {
  const callbacks: (() => void)[] = []
  const publish = vi.fn()
  runGlobalSearch({ roots: Array.from({ length: 2000 }, (_, index) => node(String(index), text)) }, query, publish, {
    schedule: (callback) => {
      callbacks.push(callback)
      return () => undefined
    },
  })
  let slices = 0

  while (callbacks.length > 0) {
    callbacks.shift()!()
    slices++
  }

  expect(publish).toHaveBeenCalledOnce()
  expect(slices).toBeGreaterThanOrEqual(leastSlices)
})

// @requirement PRODUCT.md §20.14.3
it('needs every term at a word start for level 3 and any inside-word term makes the match weak', () => {
  const roots = [
    node('inside', 'release explanation'),
    node('starts', 'plan of the release'),
    node('later', 'explanation of the release, plan'),
  ]

  const order = ids(roots, 'release plan')

  expect(order).toEqual(['starts', 'later', 'inside'])
})

function scheduleRanking(roots: TreeNode[]) {
  const queue: (() => void)[] = []
  let published: number | undefined
  const cancel = runGlobalSearch(
    { roots },
    'plan',
    (results) => {
      published = results.length
    },
    {
      schedule: (callback) => {
        queue.push(callback)
        return () => undefined
      },
    },
  )

  return { queue, cancel, published: () => published }
}

// Choose two complete ranking batches. Either the sibling list or the list of
// parent runs is large. The last text read locates the end of the traversal.
function pendingRanking(shape: 'siblings' | 'parents') {
  const count = 16_384
  const matches = Array.from({ length: count - 1 }, (_, i) => node(String(i), `plan ${(i * 7) % 123}`))
  let scanned = false
  matches.push({
    id: 'last',
    get text() {
      scanned = true
      return 'plan'
    },
    children: [],
  })
  const roots = shape === 'siblings' ? matches : matches.map((match) => node('p' + match.id, 'Team', [match]))
  const search = scheduleRanking(roots)

  // Stop on a stalled scheduler as well as an early or missing publication.
  for (let turn = 0; !scanned && search.queue.length > 0 && turn < 100; turn++) search.queue.shift()!()
  expect(scanned).toBe(true)

  return { ...search, count }
}

// @requirement PRODUCT.md §20.14.3
// @requirement PRODUCT.md §22.1
it('lets the caller cancel ranking after the last matching node was read', () => {
  const { queue, cancel, published } = pendingRanking('siblings')
  expect(published()).toBeUndefined()
  expect(queue).toHaveLength(1)

  cancel()
  queue.shift()!()

  expect(published()).toBeUndefined()
  expect(queue).toHaveLength(0)
})

// @requirement PRODUCT.md §22.1
it.each(['siblings', 'parents'] as const)('keeps large groups of %s interruptible through publication', (shape) => {
  const { queue, count, published } = pendingRanking(shape)
  let turns = 0

  while (queue.length > 0 && turns < 12) {
    expect(published()).toBeUndefined()
    queue.shift()!()
    turns++
  }

  // Two opportunities for cancellation in each of grouping, reordering and
  // assembly. Handing every result to the scheduler would also stall completion.
  expect(turns).toBeGreaterThanOrEqual(6)
  expect(turns).toBeLessThan(12)
  expect(published()).toBe(count)
  expect(queue).toHaveLength(0)
})

// @requirement PRODUCT.md §22.1
it('finishes an ordinary list without an extra scheduling delay for ranking', () => {
  const roots = Array.from({ length: 1_200 }, (_, i) => node(String(i), 'plan'))
  const { queue, published } = scheduleRanking(roots)

  queue.shift()!()

  expect(published()).toBe(roots.length)
  expect(queue).toHaveLength(0)
})
