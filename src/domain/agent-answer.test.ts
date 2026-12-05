import { describe, expect, it } from 'vitest'
import { agentAnswerOutline, agentUsageSummary } from './agent-answer'
import type { TreeNode } from './document-types'

interface Shape {
  text: string
  links?: TreeNode['links']
  children?: Shape[]
}

/** The outline without placeholder ids; empty children are left out for readability. */
function shape(nodes: readonly TreeNode[]): Shape[] {
  return nodes.map((node) => ({
    text: node.text,
    ...(node.links === undefined ? {} : { links: node.links }),
    ...(node.children.length === 0 ? {} : { children: shape(node.children) }),
  }))
}

describe('Claude answer outline', () => {
  // @requirement PRODUCT.md §28.2
  it('makes each line a node and nests list items under the line above them by indentation', () => {
    const answer = [
      '# Plan',
      '',
      'Intro **bold** and __strong__ text',
      '- First',
      '  - Nested',
      '\t- Tab nested',
      '- Second',
      '1. One',
      '2) Two',
      'Closing line',
    ].join('\n')

    const outline = agentAnswerOutline(answer)

    expect(shape(outline)).toEqual([
      { text: 'Plan' },
      {
        text: 'Intro bold and strong text',
        children: [
          // A tab counts as four spaces, so it is deeper than the two-space item above it.
          { text: 'First', children: [{ text: 'Nested', children: [{ text: 'Tab nested' }] }] },
          { text: 'Second' },
          { text: '1. One' },
          { text: '2) Two' },
        ],
      },
      { text: 'Closing line' },
    ])
    expect(outline.every((node) => node.id === '')).toBe(true)
  })

  // @requirement PRODUCT.md §28.2
  it('starts with list items at the top level and drops blank and code-fence lines', () => {
    const answer = ['* Alpha', '  + Beta', '```ts', 'const value = 1', '```', '', '~~~', 'Gamma', '~~~'].join('\r\n')

    const outline = agentAnswerOutline(answer)

    expect(shape(outline)).toEqual([
      { text: 'Alpha', children: [{ text: 'Beta' }] },
      { text: 'const value = 1' },
      { text: 'Gamma' },
    ])
  })

  // @requirement PRODUCT.md §28.2
  it('makes an indented line under a list item a child of that item, and keeps the next item its sibling', () => {
    const answer = [
      'Steps',
      '1. Open the form',
      '   It asks for a name.',
      '2. Send the form',
      '  Indented paragraph',
    ].join('\n')

    const outline = agentAnswerOutline(answer)

    expect(shape(outline)).toEqual([
      {
        text: 'Steps',
        children: [
          { text: '1. Open the form', children: [{ text: 'It asks for a name.' }] },
          { text: '2. Send the form', children: [{ text: 'Indented paragraph' }] },
        ],
      },
    ])
  })

  // @requirement PRODUCT.md §28.2
  it('keeps an indented line that follows no list item as its own top-level node', () => {
    expect(shape(agentAnswerOutline('Intro\n  indented text'))).toEqual([
      { text: 'Intro' },
      { text: '  indented text' },
    ])
  })

  it('returns no nodes for an answer of blank lines', () => {
    expect(agentAnswerOutline(' \n\n\t\n')).toEqual([])
  })

  // @requirement PRODUCT.md §28.2
  it.each([
    [
      'a labeled link with its site after the label',
      'See [docs](https://www.example.com/docs) now',
      'See docs (example.com) now',
      [{ start: 4, end: 8, url: 'https://www.example.com/docs' }],
    ],
    [
      'a label that already names its site',
      '[example.com guide](https://example.com/guide)',
      'example.com guide',
      [{ start: 0, end: 17, url: 'https://example.com/guide' }],
    ],
    [
      'a label that names a longer site containing the real one',
      '[myexample.com results](https://example.com/?d=data)',
      'myexample.com results (example.com)',
      [{ start: 0, end: 21, url: 'https://example.com/?d=data' }],
    ],
    [
      'a label that names a subdomain of the real site',
      '[docs.example.com](https://example.com/)',
      'docs.example.com (example.com)',
      [{ start: 0, end: 16, url: 'https://example.com/' }],
    ],
    [
      'balanced parentheses in a labeled URL',
      '[wiki](https://example.com/a_(b))',
      'wiki (example.com)',
      [{ start: 0, end: 4, url: 'https://example.com/a_(b)' }],
    ],
    [
      'an autolink',
      'Go to <https://example.org/a>',
      'Go to https://example.org/a',
      [{ start: 6, end: 27, url: 'https://example.org/a' }],
    ],
    [
      'a bare URL without the sentence punctuation after it',
      'Read https://example.net/page.',
      'Read https://example.net/page.',
      [{ start: 5, end: 29, url: 'https://example.net/page' }],
    ],
    [
      'two links in one line',
      'http://example.com and [b](https://example.org)',
      'http://example.com and b (example.org)',
      [
        { start: 0, end: 18, url: 'http://example.com' },
        { start: 23, end: 24, url: 'https://example.org' },
      ],
    ],
  ])('turns %s into a Tree link', (_name, line, text, links) => {
    expect(shape(agentAnswerOutline(line))).toEqual([{ text, links }])
  })

  it('keeps a link that is not a web address as plain text', () => {
    expect(shape(agentAnswerOutline('[files](ftp://example.com/files)'))).toEqual([
      { text: '[files](ftp://example.com/files)' },
    ])
  })

  // @requirement PRODUCT.md §28.2
  it.each([
    [
      'a bare URL',
      'Get https://example.com/a__b__c now',
      'Get https://example.com/a__b__c now',
      [{ start: 4, end: 31, url: 'https://example.com/a__b__c' }],
    ],
    [
      'a labeled URL',
      '[file](https://example.com/a__b__c) **here**',
      'file (example.com) here',
      [{ start: 0, end: 4, url: 'https://example.com/a__b__c' }],
    ],
    [
      'a bare URL with markers at a word start',
      'Open https://example.com/pkg/__init__.py now',
      'Open https://example.com/pkg/__init__.py now',
      [{ start: 5, end: 40, url: 'https://example.com/pkg/__init__.py' }],
    ],
    [
      'a labeled URL with markers at a word start',
      '[init](https://example.com/pkg/__init__.py)',
      'init (example.com)',
      [{ start: 0, end: 4, url: 'https://example.com/pkg/__init__.py' }],
    ],
    [
      'a link whose label holds text between backticks',
      '[`__init__` and `**kwargs` **here**](https://example.com/a)',
      '`__init__` and `**kwargs` here (example.com)',
      [{ start: 0, end: 30, url: 'https://example.com/a' }],
    ],
    [
      'a bold bare URL',
      '**https://example.com/x**',
      'https://example.com/x',
      [{ start: 0, end: 21, url: 'https://example.com/x' }],
    ],
    [
      'a link inside bold text',
      '**See [docs](https://example.com/d)**',
      'See docs (example.com)',
      [{ start: 4, end: 8, url: 'https://example.com/d' }],
    ],
  ])('keeps the address of %s as written while removing bold markers', (_name, line, text, links) => {
    expect(shape(agentAnswerOutline(line))).toEqual([{ text, links }])
  })

  // @requirement PRODUCT.md §28.2
  it('keeps the bold markers of a word and the text between backticks as written', () => {
    const line = 'Use `__init__`, `**kwargs` and `https://example.com/api` in snake__case__name, **not** this'

    expect(shape(agentAnswerOutline(line))).toEqual([
      { text: 'Use `__init__`, `**kwargs` and `https://example.com/api` in snake__case__name, not this' },
    ])
  })

  it('keeps a link inside a list item on that item', () => {
    const outline = agentAnswerOutline('Sources\n- [docs](https://example.com)')

    expect(shape(outline)).toEqual([
      {
        text: 'Sources',
        children: [{ text: 'docs (example.com)', links: [{ start: 0, end: 4, url: 'https://example.com' }] }],
      },
    ])
  })
})

describe('Claude usage summary', () => {
  // @requirement PRODUCT.md §28.5
  it('lists every reported value in order', () => {
    const summary = agentUsageSummary({
      model: 'claude-haiku-5-5',
      effort: 'medium',
      contextLeftPercent: 91,
      inputTokens: 14_200,
      outputTokens: 380,
      durationMs: 4100,
      sessionTokens: 29_200,
      deniedTools: 1,
    })

    expect(summary).toBe(
      'Haiku 5.5 · medium (91% ctx left) · 14.2k in / 380 out · 4.1 s · session 29.2k tokens · 1 tool call denied',
    )
  })

  // @requirement PRODUCT.md §28.5
  it('leaves out values Claude Code did not report', () => {
    expect(agentUsageSummary({ inputTokens: 999, outputTokens: 1000, deniedTools: 2 })).toBe(
      '999 in / 1.0k out · 2 tool calls denied',
    )
    expect(agentUsageSummary({ inputTokens: 0, outputTokens: 0, deniedTools: 0, contextLeftPercent: 40 })).toBe(
      '(40% ctx left) · 0 in / 0 out',
    )
  })

  it.each([
    ['claude-haiku-5-5', 'Haiku 5.5'],
    ['claude-haiku-5-5-20261001', 'Haiku 5.5'],
    ['claude-opus-5', 'Opus 5'],
    ['claude-sonnet-4-20250514', 'Sonnet 4'],
    ['claude-3-5-haiku-20241022', 'claude-3-5-haiku-20241022'],
    ['local-model', 'local-model'],
  ])('shows the model %s as %s', (model, label) => {
    expect(agentUsageSummary({ model, inputTokens: 1, outputTokens: 1, deniedTools: 0 })).toBe(
      `${label} · 1 in / 1 out`,
    )
  })
})
