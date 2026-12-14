import { describe, expect, it } from 'vitest'
import { agentAnswerOutline, agentUsageSummary, isAllowedAnswerLink } from './agent-answer'
import { reconcileLinkTextEdit, normalizeLinks } from './document-links'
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
  it('recognizes indented headings and fences but keeps the same markers inside a line', () => {
    const answer = ['  ##   Checklist', '10.   Last step', '  ~~~text', 'Keep # and ~~~ here', '  ~~~'].join('\n')

    const outline = agentAnswerOutline(answer)

    expect(shape(outline)).toEqual([
      { text: 'Checklist', children: [{ text: '10. Last step' }] },
      { text: 'Keep # and ~~~ here' },
    ])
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
  it('attaches a continuation to a less-indented list item, not the equally indented item above it', () => {
    const answer = ['Steps', '- Parent', '  - Nested item', '  More about the parent.'].join('\n')

    const outline = agentAnswerOutline(answer)

    expect(shape(outline)).toEqual([
      {
        text: 'Steps',
        children: [{ text: 'Parent', children: [{ text: 'Nested item' }, { text: 'More about the parent.' }] }],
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
      'a labeled link, with its whole address after the label',
      'See [the page](https://example.atlassian.net/wiki/spaces/EX/pages/1) now',
      'See the page (https://example.atlassian.net/wiki/spaces/EX/pages/1) now',
      [{ start: 14, end: 66, url: 'https://example.atlassian.net/wiki/spaces/EX/pages/1' }],
    ],
    [
      'a labeled link whose label is its address, once',
      '[https://example.atlassian.net/browse/EX-1](https://example.atlassian.net/browse/EX-1)',
      'https://example.atlassian.net/browse/EX-1',
      [{ start: 0, end: 41, url: 'https://example.atlassian.net/browse/EX-1' }],
    ],
    [
      'a labeled link whose label is the address of another site, which stays plain text',
      '[https://example.com/a](https://example.atlassian.net/browse/EX-1)',
      'https://example.com/a (https://example.atlassian.net/browse/EX-1)',
      [{ start: 23, end: 64, url: 'https://example.atlassian.net/browse/EX-1' }],
    ],
    [
      'balanced parentheses in a labeled URL',
      '[wiki](https://example.atlassian.net/a_(b))',
      'wiki (https://example.atlassian.net/a_(b))',
      [{ start: 6, end: 41, url: 'https://example.atlassian.net/a_(b)' }],
    ],
    [
      'a path continuing after parentheses in a labeled URL',
      '[wiki](https://example.atlassian.net/a_(plan)/edit)',
      'wiki (https://example.atlassian.net/a_(plan)/edit)',
      [{ start: 6, end: 49, url: 'https://example.atlassian.net/a_(plan)/edit' }],
    ],
    [
      'an autolink',
      'Go to <https://docs.google.com/document/d/example/edit>',
      'Go to https://docs.google.com/document/d/example/edit',
      [{ start: 6, end: 53, url: 'https://docs.google.com/document/d/example/edit' }],
    ],
    [
      'a bare URL without the sentence punctuation after it',
      'Read https://example.atlassian.net/browse/EX-1.',
      'Read https://example.atlassian.net/browse/EX-1.',
      [{ start: 5, end: 46, url: 'https://example.atlassian.net/browse/EX-1' }],
    ],
    [
      'two links in one line',
      'https://drive.google.com/file/d/example and [b](https://docs.google.com/spreadsheets/d/example)',
      'https://drive.google.com/file/d/example and b (https://docs.google.com/spreadsheets/d/example)',
      [
        { start: 0, end: 39, url: 'https://drive.google.com/file/d/example' },
        { start: 47, end: 93, url: 'https://docs.google.com/spreadsheets/d/example' },
      ],
    ],
  ])('turns %s into a Tree link', (_name, line, text, links) => {
    expect(shape(agentAnswerOutline(line))).toEqual([{ text, links }])
  })

  // @requirement PRODUCT.md §28.2
  it.each([
    [
      'a labeled link, with its whole address after the label',
      'See [docs](https://www.example.com/docs?d=data) now',
      'See docs (https://www.example.com/docs?d=data) now',
    ],
    [
      'a labeled link whose label is its address, once',
      '[https://example.com/docs](https://example.com/docs)',
      'https://example.com/docs',
    ],
    ['an autolink', 'Go to <https://example.org/a>', 'Go to https://example.org/a'],
    [
      'HTTP links with a label, angle brackets and bold-like path text',
      '[docs](http://example.org/a) <http://example.org/b> http://example.org/__init__.py',
      'docs (http://example.org/a) http://example.org/b http://example.org/__init__.py',
    ],
    ['a bare URL', 'Read https://example.net/page.', 'Read https://example.net/page.'],
    ['a bold bare URL', '**https://example.com/x**', 'https://example.com/x'],
    [
      'a labeled link next to a bare URL',
      '[a](https://example.com/a) and https://example.org/b',
      'a (https://example.com/a) and https://example.org/b',
    ],
  ])('keeps %s to another site as plain text', (_name, line, text) => {
    expect(shape(agentAnswerOutline(line))).toEqual([{ text }])
  })

  // @requirement PRODUCT.md §28.2
  it('links only the allowed address of a line that also names another site', () => {
    const line = '[issue](https://example.atlassian.net/browse/EX-1) and [copy](https://example.com/?d=data)'

    expect(shape(agentAnswerOutline(line))).toEqual([
      {
        text: 'issue (https://example.atlassian.net/browse/EX-1) and copy (https://example.com/?d=data)',
        links: [{ start: 7, end: 48, url: 'https://example.atlassian.net/browse/EX-1' }],
      },
    ])
  })

  // @requirement PRODUCT.md §28.2
  it('gives every link its own address as text, so loading its notes and typing in its node keep it', () => {
    const line =
      'See [the page](https://example.atlassian.net/wiki/page), [sheet](https://docs.google.com/spreadsheets/d/example) and <https://drive.google.com/file/d/example>.'

    const { text, links = [] } = agentAnswerOutline(line)[0]!

    expect(links.map((link) => text.slice(link.start, link.end))).toEqual([
      'https://example.atlassian.net/wiki/page',
      'https://docs.google.com/spreadsheets/d/example',
      'https://drive.google.com/file/d/example',
    ])
    // A saved document is loaded with these checks, and a text edit keeps a link under the same rule.
    expect(normalizeLinks(links, text, true, true)).toEqual(links)
    expect(reconcileLinkTextEdit(text, links, `${text} ok`).links).toEqual(links)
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
      'Get https://example.atlassian.net/a__b__c now',
      'Get https://example.atlassian.net/a__b__c now',
      [{ start: 4, end: 41, url: 'https://example.atlassian.net/a__b__c' }],
    ],
    [
      'a labeled URL',
      '[file](https://example.atlassian.net/a__b__c) **here**',
      'file (https://example.atlassian.net/a__b__c) here',
      [{ start: 6, end: 43, url: 'https://example.atlassian.net/a__b__c' }],
    ],
    [
      'a bare URL with markers at a word start',
      'Open https://example.atlassian.net/pkg/__init__.py now',
      'Open https://example.atlassian.net/pkg/__init__.py now',
      [{ start: 5, end: 50, url: 'https://example.atlassian.net/pkg/__init__.py' }],
    ],
    [
      'a labeled URL with markers at a word start',
      '[init](https://example.atlassian.net/pkg/__init__.py)',
      'init (https://example.atlassian.net/pkg/__init__.py)',
      [{ start: 6, end: 51, url: 'https://example.atlassian.net/pkg/__init__.py' }],
    ],
    [
      'a link whose label holds text between backticks',
      '[`__init__` and `**kwargs` **here**](https://example.atlassian.net/a)',
      '`__init__` and `**kwargs` here (https://example.atlassian.net/a)',
      [{ start: 32, end: 63, url: 'https://example.atlassian.net/a' }],
    ],
    [
      'a bold bare URL',
      '**https://example.atlassian.net/x**',
      'https://example.atlassian.net/x',
      [{ start: 0, end: 31, url: 'https://example.atlassian.net/x' }],
    ],
    [
      'a link inside bold text',
      '**See [docs](https://example.atlassian.net/d)**',
      'See docs (https://example.atlassian.net/d)',
      [{ start: 10, end: 41, url: 'https://example.atlassian.net/d' }],
    ],
  ])('keeps the address of %s as written while removing bold markers', (_name, line, text, links) => {
    expect(shape(agentAnswerOutline(line))).toEqual([{ text, links }])
  })

  // @requirement PRODUCT.md §28.2
  it('keeps the bold markers of a word and the text between backticks as written', () => {
    const line = 'Use `__init__`, `**kwargs` and `https://example.atlassian.net/api` in snake__case__name, **not** this'

    expect(shape(agentAnswerOutline(line))).toEqual([
      { text: 'Use `__init__`, `**kwargs` and `https://example.atlassian.net/api` in snake__case__name, not this' },
    ])
  })

  it('keeps a link inside a list item on that item', () => {
    const outline = agentAnswerOutline('Sources\n- [docs](https://example.atlassian.net)')

    expect(shape(outline)).toEqual([
      {
        text: 'Sources',
        children: [
          {
            text: 'docs (https://example.atlassian.net)',
            links: [{ start: 6, end: 35, url: 'https://example.atlassian.net' }],
          },
        ],
      },
    ])
  })
})

describe('allowed answer link', () => {
  // @requirement PRODUCT.md §28.2
  it.each([
    'https://example.atlassian.net',
    'https://example.atlassian.net?view=summary',
    'https://example.atlassian.net#overview',
    'https://example.atlassian.net/browse/EX-1',
    'https://example.atlassian.net/wiki/spaces/EX/pages/1/Title?focusedCommentId=2#comment',
    'https://team.example.atlassian.net/wiki',
    'https://docs.google.com/document/d/example/edit',
    'https://docs.google.com/document/u/1/d/example/edit#heading=h.example',
    'https://docs.google.com/spreadsheets/d/example/edit?gid=0',
    'https://docs.google.com/presentation/d/example/edit',
    'https://drive.google.com/file/d/example/view',
    'https://drive.google.com/drive/folders/example',
    'https://drive.google.com/drive/u/0/folders/example',
    'HTTPS://Example.Atlassian.NET/browse/EX-1',
  ])('accepts %s', (address) => {
    expect(isAllowedAnswerLink(address)).toBe(true)
  })

  // @requirement PRODUCT.md §28.2
  it.each([
    ['another site', 'https://example.com/?d=data'],
    ['a document-shaped path on another site', 'https://example.com/document/d/example/edit'],
    ['an address without encryption', 'http://example.atlassian.net/browse/EX-1'],
    ['a site root without encryption', 'http://example.atlassian.net/'],
    ['the Atlassian domain without a site name', 'https://atlassian.net/'],
    ['an empty Atlassian site name', 'https://.atlassian.net/'],
    ['a name that only ends like the Atlassian domain', 'https://exampleatlassian.net/'],
    ['the Atlassian domain inside another host', 'https://example.atlassian.net.example.com/'],
    ['the Atlassian domain in the path', 'https://example.com/example.atlassian.net/'],
    ['an account before another host', 'https://example.atlassian.net@example.com/'],
    ['an account before an allowed host', 'https://user@example.atlassian.net/'],
    ['a backslash that some parsers read as the end of the host', 'https://example.atlassian.net\\@example.com/'],
    ['a port', 'https://example.atlassian.net:8443/'],
    ['a host that ends with a dot', 'https://example.atlassian.net./'],
    ['a Google form, which can receive data', 'https://docs.google.com/forms/d/e/example/viewform?entry.1=data'],
    ['a path that leaves the document section', 'https://docs.google.com/document/../forms/d/e/example/viewform'],
    ['an encoded path that leaves the document section', 'https://docs.google.com/document/%2e%2e/forms/d/example'],
    ['the Google documents host without a document path', 'https://docs.google.com/'],
    ['a document path inside another section', 'https://docs.google.com/forms/document/d/example'],
    ['a document path without its final slash', 'https://docs.google.com/document'],
    ['another Google host', 'https://sites.google.com/view/example'],
    ['a subdomain of the Drive host', 'https://example.drive.google.com/'],
    ['the Drive host without a file or folder path', 'https://drive.google.com/'],
    ['a file path inside another section', 'https://drive.google.com/other/file/d/example'],
    [
      'a Drive page that takes another address',
      'https://drive.google.com/viewerng/viewer?url=https://example.com/?d=data',
    ],
    ['a Drive address that opens by identifier', 'https://drive.google.com/open?id=example'],
    ['a path that leaves the Drive file section', 'https://drive.google.com/file/../viewerng/viewer?url=example'],
    ['an encoded path that leaves the Drive folder section', 'https://drive.google.com/drive/%2e%2e/viewerng/viewer'],
    ['a Drive folder path without its final slash', 'https://drive.google.com/drive'],
    ['text that is not an address', 'example.atlassian.net'],
    ['an address with a space', 'https://example.atlassian.net/a b'],
  ])('refuses %s', (_name, address) => {
    expect(isAllowedAnswerLink(address)).toBe(false)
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
      deniedTools: 1,
    })

    expect(summary).toBe('Haiku 5.5 · medium (91% ctx left) · 14.2k in / 380 out · 4.1 s · 1 tool call denied')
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
    ['anthropic.claude-sonnet-4-20250514-v1:0', 'anthropic.claude-sonnet-4-20250514-v1:0'],
    ['local-model', 'local-model'],
  ])('shows the model %s as %s', (model, label) => {
    expect(agentUsageSummary({ model, inputTokens: 1, outputTokens: 1, deniedTools: 0 })).toBe(
      `${label} · 1 in / 1 out`,
    )
  })
})
