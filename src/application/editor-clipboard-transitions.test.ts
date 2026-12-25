import { describe, expect, it } from 'vitest'
import { nodeLinks, type Document } from '../domain/document'
import { clipboardSelectionTransition, imagePasteTransition, textPasteTransition } from './editor-clipboard-transitions'

describe('editor clipboard transitions', () => {
  // @requirement PRODUCT.md §13
  it.each([
    ['https', 'http', 'http://old.example'],
    ['old.example', 'new.example', 'https://new.example'],
  ])('updates the link and caret when pasting over %s at a URL boundary', (part, text, url) => {
    const original = 'https://old.example'
    const links = [{ start: 0, end: original.length, url: original }]
    const start = original.indexOf(part)

    const result = textPasteTransition(
      { roots: [{ id: 'root', text: original, links, children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
      'root',
      start,
      { kind: 'text', text },
      () => [],
      start + part.length,
    )

    expect(result.document.roots[0]).toMatchObject({ text: url, links: [{ start: 0, end: url.length, url }] })
    expect(result.focus).toEqual({ nodeId: 'root', cursor: start + text.length })
  })

  // @requirement PRODUCT.md §13
  it.each(['https://old.example', 'See https://old.example', 'https://old.example here'])(
    'takes the whole pasted word, with its trailing punctuation, as the address when replacing "%s"',
    (original) => {
      const old = 'https://old.example'
      const start = original.indexOf(old)
      const links = [{ start, end: start + old.length, url: old }]
      const pasted = 'https://new.example.'

      const result = textPasteTransition(
        { roots: [{ id: 'root', text: original, links, children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
        'root',
        0,
        { kind: 'text', text: pasted },
        () => [],
        original.length,
      )

      expect(result.document.roots[0]).toMatchObject({
        text: pasted,
        links: [{ start: 0, end: pasted.length, url: pasted }],
      })
    },
  )

  // @requirement PRODUCT.md §13.1
  it.each([
    ['word', 'word'],
    ['https://old.example', ':'],
  ])('keeps the neighboring links and the pasted address when editing "%s"', (target, selection) => {
    const left = 'https://left.example'
    const right = 'https://right.example'
    const url = 'https://new.example'
    const text = `${left} ${target} ${right}`
    const offset = left.length + 1
    const start = offset + target.indexOf(selection)
    const end = start + selection.length
    const link = (address: string, at: number) => ({ start: at, end: at + address.length, url: address })
    const links = [link(left, 0), link(right, text.indexOf(right))]
    if (target !== selection) links.splice(1, 0, link(target, offset))

    const result = textPasteTransition(
      { roots: [{ id: 'root', text, links, children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
      'root',
      start,
      { kind: 'text', text: url },
      () => [],
      end,
    )

    const expected = text.slice(0, start) + url + text.slice(end)
    expect(result.document.roots[0]).toMatchObject({
      text: expected,
      links: [link(left, 0), link(url, start), link(right, expected.indexOf(right))],
    })
  })

  // This covers the stored ranges only: the joined word is drawn as one hyperlink (`docs/PRODUCT.md` §13).
  it('stores a range of its own for an address pasted immediately after an existing URL', () => {
    const first = 'https://one.example/'
    const second = 'https://two.example'
    const link = { start: 0, end: first.length, url: first }

    const result = textPasteTransition(
      { roots: [{ id: 'root', text: first, links: [link], children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
      'root',
      first.length,
      { kind: 'text', text: second },
      () => [],
    )

    expect(result.document.roots[0]?.links).toEqual([
      link,
      { start: first.length, end: first.length + second.length, url: second },
    ])
  })

  // @requirement PRODUCT.md §13
  // @requirement PRODUCT.md §14
  it.each(['\r\n', '\r', '\n'])('recognizes the addresses of every pasted line with %j line endings', (lineBreak) => {
    const urls = ['https://one.example', 'https://two.example']
    const text = `First${lineBreak}See ${urls[0]} now${lineBreak}${urls[1]}`

    const result = textPasteTransition(
      { roots: [{ id: 'root', text: 'prefix suffix', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
      'root',
      7,
      { kind: 'text', text },
      () => ['second', 'third'],
    )

    expect(result.document.roots).toEqual([
      { id: 'root', text: 'prefix First', children: [] },
      {
        id: 'second',
        text: `See ${urls[0]} now`,
        links: [{ start: 4, end: 4 + urls[0]!.length, url: urls[0] }],
        children: [],
      },
      {
        id: 'third',
        text: `${urls[1]}suffix`,
        links: [{ start: 0, end: urls[1]!.length, url: urls[1] }],
        children: [],
      },
    ])
    expect(result.focus).toEqual({ nodeId: 'third', cursor: urls[1]!.length })
  })

  it('normalizes a copied selection, keeps complete links, and produces escaped rich HTML', () => {
    const url = 'https://example.com?a=1&b=2'
    const document: Document = { roots: [{ id: 'root', text: `A < ${url} >\nB`, children: [] }] }

    expect(clipboardSelectionTransition(document, 'root', 33, 2)).toEqual({
      from: 2,
      to: 33,
      payload: {
        text: `< ${url} >`,
        html: '&lt; <a href="https://example.com?a=1&amp;b=2">https://example.com?a=1&amp;b=2</a> &gt;',
      },
    })
    expect(clipboardSelectionTransition(document, 'root', 5, 31)?.payload).toEqual({
      text: 'ttps://example.com?a=1&b=2',
      html: 'ttps://example.com?a=1&amp;b=2',
    })
    expect(clipboardSelectionTransition(document, 'root', 4, 14)?.payload).toEqual({
      text: 'https://ex',
      html: 'https://ex',
    })
    expect(clipboardSelectionTransition(document, 'root', 0, 0)).toBeUndefined()
  })

  // @requirement PRODUCT.md §13.1
  it('copies an address joined to other characters as plain text, whatever range is stored with it', () => {
    const text = '(https://example.com)'
    const document: Document = {
      roots: [{ id: 'root', text, links: [{ start: 1, end: 20, url: 'https://example.com' }], children: [] }],
    }

    expect(clipboardSelectionTransition(document, 'root', 0, text.length)?.payload).toEqual({ text, html: text })
  })

  // @requirement PRODUCT.md §13.1
  it('writes an anchor for each separate address in text order, after a line break and a joined duplicate', () => {
    const first = 'https://example.test'
    const second = 'https://example.org/?a=1&b=2'
    const text = `(${first}) is plain\nGo to ${first} then ${second} please`
    const document: Document = { roots: [{ id: 'root', text, children: [] }] }

    expect(clipboardSelectionTransition(document, 'root', 0, text.length)?.payload).toEqual({
      text,
      html:
        `(${first}) is plain<br>Go to <a href="${first}">${first}</a> then ` +
        '<a href="https://example.org/?a=1&amp;b=2">https://example.org/?a=1&amp;b=2</a> please',
    })
  })

  // @requirement PRODUCT.md §13
  it('finds the hyperlinks of a copied selection again in the node its text is pasted into', () => {
    const urls = Array.from({ length: 101 }, (_, index) => `https://example.test/${index}?a=1&b=2`)
    const text = `<${urls[0]}> & ${urls.join(' ')} "end"`
    const source: Document = { roots: [{ id: 'source', text, children: [] }] }
    const copied = clipboardSelectionTransition(source, 'source', 0, text.length)!

    const pasted = textPasteTransition(
      { roots: [{ id: 'target', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'target' },
      'target',
      0,
      { kind: 'text', text: copied.payload.text },
      () => [],
    )

    expect(copied.payload.html.match(/<a href=/g)).toHaveLength(urls.length)
    expect(nodeLinks(pasted.document.roots[0]!)).toEqual(nodeLinks(source.roots[0]!))
    expect(nodeLinks(pasted.document.roots[0]!).map((link) => link.url)).toEqual(urls)
  })

  it('turns copied line breaks into <br> and escapes quotes in text and link targets', () => {
    const url = 'https://example.com/?q="x"'
    const text = `${url} "hi"\nnext`
    const document: Document = { roots: [{ id: 'root', text, children: [] }] }

    expect(clipboardSelectionTransition(document, 'root', 0, text.length)?.payload).toEqual({
      text,
      html: '<a href="https://example.com/?q=&quot;x&quot;">https://example.com/?q=&quot;x&quot;</a> &quot;hi&quot;<br>next',
    })
  })

  it('selects the last created node when a paste creates three or more', () => {
    const document: Document = { roots: [{ id: 'root', text: 'abcdef', children: [] }] }
    const transition = textPasteTransition(
      document,
      { currentParentId: null, selectedNodeId: 'root' },
      'root',
      3,
      { kind: 'text', text: 'one\ntwo\nthree\nfour' },
      () => ['n1', 'n2', 'n3'],
    )

    expect(transition.document.roots.map((node) => [node.id, node.text])).toEqual([
      ['root', 'abcone'],
      ['n1', 'two'],
      ['n2', 'three'],
      ['n3', 'fourdef'],
    ])
    expect(transition.location.selectedNodeId).toBe('n3')
    expect(transition.focus).toEqual({ nodeId: 'n3', cursor: 4 })
  })

  it('inserts a single pasted text value and positions focus after it', () => {
    const document: Document = { roots: [{ id: 'root', text: 'abcdef', children: [] }] }

    expect(
      textPasteTransition(
        document,
        { currentParentId: null, selectedNodeId: 'root' },
        'root',
        3,
        { kind: 'text', text: 'XYZ' },
        () => [],
      ),
    ).toMatchObject({
      document: { roots: [{ id: 'root', text: 'abcXYZdef' }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
      focus: { nodeId: 'root', cursor: 6 },
    })
  })

  it('normalizes multiline text and moves focus, selection, and an existing attachment to the final node', () => {
    const document: Document = {
      roots: [
        {
          id: 'root',
          text: 'abcdef',
          attachment: { id: 'image', mimeType: 'image/png' },
          children: [],
        },
      ],
    }
    const transition = textPasteTransition(
      document,
      { currentParentId: null, selectedNodeId: 'root' },
      'root',
      3,
      { kind: 'text', text: 'one\r\ntwo\rthree' },
      () => ['two', 'three'],
    )

    expect(transition.document.roots.map((node) => [node.id, node.text, node.attachment?.id])).toEqual([
      ['root', 'abcone', undefined],
      ['two', 'two', undefined],
      ['three', 'threedef', 'image'],
    ])
    expect(transition.location).toEqual({ currentParentId: null, selectedNodeId: 'three' })
    expect(transition.focus).toEqual({ nodeId: 'three', cursor: 5 })
  })

  it('attaches an image in place or creates a selected sibling, including from a current-parent selection', () => {
    const document: Document = {
      roots: [
        { id: 'empty', text: 'Empty', children: [] },
        { id: 'occupied', text: 'Occupied', attachment: { id: 'old', mimeType: 'image/png' }, children: [] },
      ],
    }
    const inPlace = imagePasteTransition(
      document,
      { currentParentId: null, selectedNodeId: 'empty' },
      'empty',
      { id: 'new', mimeType: 'image/png' },
      () => 'unused',
    )

    expect(inPlace.document.roots[0]).toMatchObject({ id: 'empty', attachment: { id: 'new' } })
    expect(inPlace.focus).toEqual({ nodeId: 'empty', cursor: 5 })

    const sibling = imagePasteTransition(
      document,
      { currentParentId: 'occupied', selectedNodeId: 'occupied' },
      'occupied',
      { id: 'new', mimeType: 'image/png' },
      () => 'sibling',
    )

    expect(sibling.document.roots.map((node) => node.id)).toEqual(['empty', 'occupied', 'sibling'])
    expect(sibling.document.roots[2]).toEqual({
      id: 'sibling',
      text: '',
      attachment: { id: 'new', mimeType: 'image/png' },
      children: [],
    })
    expect(sibling.location).toEqual({ currentParentId: null, selectedNodeId: 'sibling' })
    expect(sibling.focus).toEqual({ nodeId: 'sibling', cursor: 0 })
  })
})
