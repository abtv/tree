// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import {
  collapseSelectionToAnchor,
  getPointerSelectionEndpoints,
  hasMultiCharacterSelection,
  isSelectionWithin,
  nodeTextLength,
  getCaret,
  getSelectionRange,
  isCollapsedSelection,
  readEditableContent,
  richTextHtml,
  selectAll,
  setCaret,
  setNormalCaret,
  setSelectionRange,
  textAreaOffsetAtPoint,
  updateSelectedLinks,
  visualLineCursor,
  visualTextGeometry,
  unmountedNodeGeometry,
  caretLineRect,
  caretFocusMark,
  caretLineIsBetween,
  caretLineOffset,
} from './editor-dom'

describe('visual text geometry', () => {
  it.each([
    { text: 'wrapped text', cursor: 3, top: 135 },
    { text: 'wrapped text\n', cursor: 13, top: 155 },
  ])('measures textarea offset $cursor in viewport coordinates and disposes its mirror', ({ text, cursor, top }) => {
    const input = document.createElement('textarea')
    input.value = text
    input.style.lineHeight = '20px'
    input.scrollTop = 5
    input.setSelectionRange(3, 4)
    const range = document.createRange()
    Object.assign(range, { getBoundingClientRect: () => new DOMRect(10, 40, 10, 20) })
    const create = vi.spyOn(document, 'createRange').mockReturnValue(range)
    const bounds = vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(new DOMRect(30, 100, 200, 80))
    const children = document.body.childElementCount
    try {
      expect(caretLineRect(input, cursor)).toEqual(new DOMRect(30, top, 200, 20))
      expect(getSelectionRange(input)).toEqual({ start: 3, end: 4 })
      expect(document.body.childElementCount).toBe(children)
    } finally {
      create.mockRestore()
      bounds.mockRestore()
    }
  })

  it('uses the padded first line for an empty editor', () => {
    const input = document.createElement('textarea')
    input.style.lineHeight = '20px'
    input.style.paddingTop = '4px'
    const bounds = vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(new DOMRect(30, 100, 200, 28))
    try {
      expect(caretLineRect(input, 0)).toEqual(new DOMRect(30, 104, 200, 20))
    } finally {
      bounds.mockRestore()
    }
  })

  // @requirement PRODUCT.md §22.2
  it('leaves a single line of mixed script without measuring the outgoing glyphs again', () => {
    const input = document.createElement('textarea')
    input.className = 'node-input'
    input.value = 'abc אבג 👩‍💻'
    input.style.lineHeight = '20px'
    const bounds = vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 20))
    const children = document.body.childElementCount
    const geometry = visualTextGeometry(input)

    try {
      expect(document.body.childElementCount).toBe(children)
      expect(visualLineCursor(input.value, geometry, 4, 'down', 24)).toBeUndefined()
      expect(document.body.childElementCount).toBe(children)
    } finally {
      geometry.dispose()
      bounds.mockRestore()
    }
  })

  // @requirement PRODUCT.md §22.2
  it.each(['plain', 'linked'])('bounds column measurements on a wide %s line with punctuation and emoji', (kind) => {
    const line = 'Речь — “Café…” ' + 'x'.repeat(90) + ' ⭐️ 👩🏽‍🚀'
    const input = document.createElement(kind === 'plain' ? 'textarea' : 'div')
    input.className = 'node-input'
    input.style.cssText =
      'direction: ltr; line-height: 20px; text-align: left; text-indent: 0px; border-left-width: 0px; padding-left: 6px'
    if (input instanceof HTMLTextAreaElement) input.value = line
    else input.append(line.slice(0, 20), Object.assign(document.createElement('a'), { textContent: line.slice(20) }))
    input.getBoundingClientRect = () => new DOMRect(0, 0, 960, 20)
    const geometry = visualTextGeometry(input)
    const astronaut = line.indexOf('👩')
    const position = vi.fn((offset: number) => ({ top: 0, left: 6 + Math.min(astronaut, offset) * 8 }))

    try {
      const measured = { ...geometry, position }
      expect(visualLineCursor(line, measured, 0, 'down', 6, true)).toBe(0)
      expect(visualLineCursor(line, measured, 80, 'up', 646)).toBeUndefined()
      expect(position).not.toHaveBeenCalled()

      expect(visualLineCursor(line, measured, 0, 'up', 646, true)).toBe(80)
      expect(position.mock.calls.length).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(line.length)) + 3)

      position.mockClear()

      expect(visualLineCursor(line, measured, 0, 'down', 960, true)).toBe(astronaut)
      expect(position.mock.calls.length).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(line.length)) + 3)
    } finally {
      geometry.dispose()
    }
  })

  // @requirement PRODUCT.md §22.2
  it('reuses a measurement range across rows without retaining the measured text', () => {
    const list = document.createElement('div')
    const plain = Object.assign(document.createElement('textarea'), { value: 'Lunch' })
    const rich = document.createElement('div')
    rich.innerHTML = 'See <a>here</a>'
    list.append(plain, rich)
    const range = document.createRange()
    Object.assign(range, { getBoundingClientRect: () => new DOMRect(range.startOffset * 8, 0, 8, 20) })
    const create = vi.spyOn(document, 'createRange').mockReturnValue(range)

    try {
      for (const editor of [plain, rich, plain]) {
        const geometry = visualTextGeometry(editor)
        try {
          expect(geometry.position(2).left).toBe(16)
          expect(range.toString()).toBe(editor === plain ? 'n' : 'e')
        } finally {
          geometry.dispose()
        }
      }

      expect(create).toHaveBeenCalledOnce()
      expect(range.collapsed).toBe(true)
      expect(range.startContainer).toBe(document)
    } finally {
      create.mockRestore()
    }
  })

  it('measures a textarea through a disposable mirror without changing its selection', () => {
    const input = document.createElement('textarea')
    input.value = 'before 👩‍💻 after'
    input.style.fontSize = '17px'
    input.setSelectionRange(2, 4)
    const range = document.createRange()
    Object.assign(range, { getBoundingClientRect: () => new DOMRect(20, 40, 10, 20) })
    const create = vi.spyOn(document, 'createRange').mockReturnValue(range)
    const rect = vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 40))
    try {
      const geometry = visualTextGeometry(input)

      expect(document.body.lastElementChild?.getAttribute('style')).toContain('width: 200px')
      expect(document.body.lastElementChild?.getAttribute('style')).toContain('font-size: 17px')
      expect(geometry.position(8)).toEqual({ left: 20, top: 40 })
      expect(range.toString()).toBe('👩‍💻')
      expect(getSelectionRange(input)).toEqual({ start: 2, end: 4 })

      const mirror = document.body.lastElementChild!

      geometry.dispose()

      expect(mirror.isConnected).toBe(false)
    } finally {
      create.mockRestore()
      rect.mockRestore()
    }
  })

  // @requirement PRODUCT.md §22.2
  it('drops an unclaimed layout after the immediate focus commit', async () => {
    const input = document.createElement('textarea')
    input.value = 'First line\nSecond line'
    input.getBoundingClientRect = () => new DOMRect(0, 0, 200, 40)
    const geometry = visualTextGeometry(input)
    const mirror = document.body.lastElementChild!

    geometry.dispose('focus')

    expect(mirror.textContent).toBe(input.value)
    expect(mirror.isConnected).toBe(true)
    await Promise.resolve()
    expect(mirror.isConnected).toBe(false)
  })

  it('measures rich graphemes across spans without creating a textarea mirror', () => {
    const input = document.createElement('div')
    input.innerHTML = 'a<span>👩</span><a>‍💻</a>b'
    const range = document.createRange()
    Object.assign(range, { getBoundingClientRect: () => new DOMRect(15, 20, 10, 20) })
    const create = vi.spyOn(document, 'createRange').mockReturnValue(range)
    const before = document.body.childElementCount
    try {
      const geometry = visualTextGeometry(input)

      expect(geometry.position(2)).toEqual({ left: 15, top: 20 })
      expect(range.toString()).toBe('👩‍💻')

      geometry.dispose()

      expect(document.body.childElementCount).toBe(before)
    } finally {
      create.mockRestore()
    }
  })

  // @requirement PRODUCT.md §22.2
  it('uses an isolated row with the destination indentation and removes it after measurement', () => {
    const list = document.createElement('section')
    list.className = 'node-list'
    const column = document.createElement('div')
    column.className = 'outline-content'
    const content = document.createElement('div')
    column.append(content)
    list.append(column)
    const styles = document.createElement('style')
    styles.textContent =
      '.node-input { direction: ltr; line-height: 20px; text-align: left; text-indent: 0; padding: 0; border-width: 0 }'
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 20))
    document.body.append(styles, list)
    try {
      const text = 'A note — https://example.test'
      const geometry = unmountedNodeGeometry(node(text), 3)

      expect(geometry).toBeDefined()

      const row = content.firstElementChild as HTMLElement

      expect(row.style.getPropertyValue('--row-depth')).toBe('3')
      expect(row.getAttribute('aria-hidden')).toBe('true')

      const position = vi.fn((offset: number) => ({ top: 0, left: offset * 10 }))
      const measured = { ...geometry, position }
      expect(visualLineCursor(text, measured, 0, 'down', 0, true)).toBe(0)
      expect(position).not.toHaveBeenCalled()

      expect(visualLineCursor(text, measured, 0, 'up', 950, true)).toBe(text.length - 1)
      expect(position.mock.calls.length).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(text.length)) + 3)

      geometry?.dispose()

      expect(content.children).toHaveLength(0)
      expect(list.firstElementChild).toBe(column)
    } finally {
      bounds.mockRestore()
      styles.remove()
      list.remove()
    }
  })
})

describe('visual line cursor', () => {
  const text = 'abcdefghijkl'
  const position = (offset: number) => ({ top: Math.floor(offset / 4) * 20, left: (offset % 4) * 10 })

  it.each([
    [30, 20, 10, 0],
    [0, 30, 20, 10],
  ])('keeps the column when a line has nonmonotonic character positions: %j', (...left) => {
    const bidiPosition = (offset: number) => ({ top: Math.floor(offset / 4) * 20, left: left[offset % 4]! })
    const column = left.indexOf(20)

    expect(visualLineCursor('abcdefgh', { position: bidiPosition }, column, 'down', 20)).toBe(column + 4)
    expect(visualLineCursor('abcdefgh', { position: bidiPosition }, column + 4, 'up', 20)).toBe(column)
  })

  it('moves within wrapped text in both directions and stops at its edges', () => {
    expect(visualLineCursor(text, { position }, 1, 'down', 10)).toBe(5)
    expect(visualLineCursor(text, { position }, 5, 'up', 10)).toBe(1)
    expect(visualLineCursor(text, { position }, 1, 'up', 10)).toBeUndefined()
    expect(visualLineCursor(text, { position }, 9, 'down', 10)).toBeUndefined()
  })

  it('enters the first or last displayed line and clamps to a short line', () => {
    expect(visualLineCursor(text, { position }, 0, 'up', 20, true)).toBe(10)
    expect(visualLineCursor(text, { position }, 0, 'down', 20, true)).toBe(2)
    expect(visualLineCursor(text.slice(0, 10), { position }, 6, 'down', 20)).toBe(9)
  })

  // @requirement PRODUCT.md §22.2
  it('searches only for the horizontal position when entering a known single line', () => {
    const line = 'a'.repeat(120)
    const position = vi.fn((offset: number) => ({ top: 0, left: 6 + offset * 8 }))
    const geometry = { position, orderedText: line, singleLine: { text: line, firstLeft: 6 } }

    const result = visualLineCursor(line, geometry, 0, 'down', 650, true)

    expect(result).toBe(80)
    // Two binary searches suffice even when the closest position has tied offsets.
    expect(position.mock.calls.length).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(line.length)) + 3)

    position.mockClear()

    expect(visualLineCursor(line, geometry, 80, 'up', 646, true)).toBe(80)
    expect(position).toHaveBeenCalledTimes(2)
  })

  it('keeps the first exact column without measuring the rest of a wide destination line', () => {
    const wide = 'x'.repeat(240)
    let measurements = 0
    const columns = (offset: number) => {
      measurements++
      const column = offset % 120
      return { top: Math.floor(offset / 120) * 20, left: column === 2 ? 0 : column * 10 }
    }

    expect(visualLineCursor(wide, { position: columns }, 20, 'down', 0, true)).toBe(0)
    expect(visualLineCursor(wide, { position: columns }, 20, 'down', 0)).toBe(120)

    expect(measurements).toBeLessThan(60)
  })
})

function node(text: string): TreeNode {
  return { id: 'node', text, children: [] }
}

function setDomSelection(startNode: Node, start: number, endNode = startNode, end = start): void {
  const selection = window.getSelection()
  if (selection === null) throw new Error('Selection is unavailable.')
  const range = document.createRange()
  range.setStart(startNode, start)
  range.setEnd(endNode, end)
  selection.removeAllRanges()
  selection.addRange(range)
}

describe('editor DOM adapters', () => {
  it('reads editable text lengths from textarea values and contenteditable text', () => {
    const textarea = document.createElement('textarea')
    textarea.value = 'hello'
    textarea.textContent = 'unused'

    expect(nodeTextLength(textarea)).toBe(5)

    const editable = document.createElement('div')
    editable.contentEditable = 'true'

    expect(nodeTextLength(editable)).toBe(0)

    editable.textContent = 'hello'

    expect(nodeTextLength(editable)).toBe(5)
  })

  it.each([0, 1, 2])('recognizes textarea selection width %i', (width) => {
    const textarea = document.createElement('textarea')
    textarea.value = 'hello'
    textarea.setSelectionRange(1, 1 + width)

    expect(hasMultiCharacterSelection(textarea)).toBe(width > 1)
  })

  it.each([0, 1, 2])('recognizes contenteditable selection width %i', (width) => {
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    editable.textContent = 'hello'
    document.body.append(editable)
    const range = document.createRange()
    range.setStart(editable.firstChild!, 1)
    range.setEnd(editable.firstChild!, 1 + width)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    try {
      expect(hasMultiCharacterSelection(editable)).toBe(width > 1)
    } finally {
      selection.removeAllRanges()
      editable.remove()
    }
  })

  it('renders escaped text and editable links', () => {
    expect(richTextHtml(node('A < https://example.test/?a=1&b=2 & https://example.test C'))).toBe(
      'A &lt; <a href="https://example.test/?a=1&amp;b=2" rel="noreferrer" target="_blank">https://example.test/?a=1&amp;b=2</a> &amp; <a href="https://example.test" rel="noreferrer" target="_blank">https://example.test</a> C',
    )
  })

  // @requirement PRODUCT.md §13
  it('draws an address joined to other characters as plain text', () => {
    const text = '(https://example.test) Xhttps://example.test'

    expect(richTextHtml(node(text))).toBe(text)
  })

  it('renders an empty node as an empty editable text surface', () => {
    expect(richTextHtml(node(''))).toBe('')
  })

  it('reads text and link ranges from editable markup', () => {
    const element = document.createElement('div')
    element.innerHTML = 'before<a href="https://example.test">linked</a>after'

    expect(readEditableContent(element)).toEqual({
      text: 'beforelinkedafter',
      links: [{ start: 6, end: 12, url: 'https://example.test' }],
    })
  })

  it('reads textarea caret and selection positions', () => {
    const element = document.createElement('textarea')
    element.value = 'hello'
    element.setSelectionRange(1, 4)

    expect(getCaret(element)).toBe(1)
    expect(getSelectionRange(element)).toEqual({ start: 1, end: 4 })
  })

  it('reads a collapsed contenteditable selection and rejects selections outside the element', () => {
    const element = document.createElement('div')
    const text = document.createTextNode('hello')

    element.append(text)
    document.body.append(element)

    setDomSelection(text, 3)

    expect(getCaret(element)).toBe(3)
    expect(getSelectionRange(element)).toEqual({ start: 3, end: 3 })
    expect(isCollapsedSelection()).toBe(true)

    const outside = document.createTextNode('outside')
    document.body.append(outside)

    setDomSelection(outside, 2)

    expect(getCaret(element)).toBe(0)
    expect(getSelectionRange(element)).toEqual({ start: 0, end: 0 })
  })

  it('falls back to the caret when no DOM selection exists', () => {
    const element = document.createElement('div')
    element.textContent = 'hello'
    document.body.append(element)
    const getSelection = vi.spyOn(globalThis, 'getSelection').mockReturnValue(null)

    expect(getCaret(element)).toBe(0)
    expect(getSelectionRange(element)).toEqual({ start: 0, end: 0 })
    expect(isCollapsedSelection()).toBe(true)

    getSelection.mockRestore()
  })

  it.each(['forward', 'backward'] as const)(
    'reads a %s contenteditable range without mutating the selection',
    (direction) => {
      const element = document.createElement('div')
      element.contentEditable = 'true'
      element.innerHTML = 'one<a href="https://example.test">two<strong>three</strong></a>four'
      document.body.append(element)
      const first = element.firstChild!
      const last = element.querySelector('strong')!.firstChild!
      const selection = window.getSelection()!
      if (direction === 'forward') selection.setBaseAndExtent(first, 1, last, 2)
      else selection.setBaseAndExtent(last, 2, first, 1)
      const anchor = { node: selection.anchorNode, offset: selection.anchorOffset }
      const focus = { node: selection.focusNode, offset: selection.focusOffset }
      const remove = vi.spyOn(selection, 'removeAllRanges')
      const add = vi.spyOn(selection, 'addRange')
      try {
        expect(getSelectionRange(element)).toEqual({ start: 1, end: 8 })
        expect(remove).not.toHaveBeenCalled()
        expect(add).not.toHaveBeenCalled()
        expect({ node: selection.anchorNode, offset: selection.anchorOffset }).toEqual(anchor)
        expect({ node: selection.focusNode, offset: selection.focusOffset }).toEqual(focus)
      } finally {
        vi.restoreAllMocks()
        selection.removeAllRanges()
        element.remove()
      }
    },
  )

  it('reads element-container boundaries without mutating the selection', () => {
    const element = document.createElement('div')
    element.contentEditable = 'true'
    element.innerHTML = 'one<a href="https://example.test">two<strong>three</strong></a>four'
    document.body.append(element)
    const link = element.querySelector('a')!
    setDomSelection(element, 1, link, 1)
    const selection = window.getSelection()!
    const remove = vi.spyOn(selection, 'removeAllRanges')
    const add = vi.spyOn(selection, 'addRange')
    try {
      expect(getSelectionRange(element)).toEqual({ start: 3, end: 6 })
      expect(remove).not.toHaveBeenCalled()
      expect(add).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
      selection.removeAllRanges()
      element.remove()
    }
  })

  it('reads a contenteditable range in document order and preserves the selection', () => {
    const element = document.createElement('div')
    const first = document.createTextNode('one')
    const second = document.createTextNode('two')

    element.append(first, second)
    document.body.append(element)

    setDomSelection(first, 1, second, 2)

    expect(getSelectionRange(element)).toEqual({ start: 1, end: 5 })
    expect(window.getSelection()?.anchorNode).toBe(first)
    expect(window.getSelection()?.focusNode).toBe(second)
  })

  it('calculates caret offsets through nested inline elements', () => {
    const element = document.createElement('div')
    element.innerHTML = '<span>one<strong>two</strong></span><span>three</span>'
    document.body.append(element)
    const nestedText = element.querySelector('strong')?.firstChild
    if (nestedText === undefined || nestedText === null) throw new Error('Nested text was not created.')

    setDomSelection(nestedText, 1)

    expect(getCaret(element)).toBe(4)
  })

  it('selects all content and reports a non-collapsed selection', () => {
    const element = document.createElement('div')
    element.textContent = 'select me'
    document.body.append(element)

    selectAll(element)

    expect(getSelectionRange(element)).toEqual({ start: 0, end: 9 })
    expect(isCollapsedSelection()).toBe(false)
  })

  it('places a caret in ordinary text and clamps past the end', () => {
    const element = document.createElement('div')
    element.textContent = 'hello'
    document.body.append(element)

    setCaret(element, 2)

    expect(getCaret(element)).toBe(2)

    setCaret(element, 99)

    expect(getCaret(element)).toBe(5)
  })

  it('places a collapsed caret in a textarea and clamps to its value', () => {
    const element = document.createElement('textarea')
    element.value = 'hello'
    element.setSelectionRange(0, 3)

    setCaret(element, 2)

    expect(getSelectionRange(element)).toEqual({ start: 2, end: 2 })

    setCaret(element, -4)

    expect(getSelectionRange(element)).toEqual({ start: 0, end: 0 })

    setCaret(element, 99)

    expect(getSelectionRange(element)).toEqual({ start: 5, end: 5 })
  })

  it('selects the current character for a Normal-mode block caret', () => {
    const element = document.createElement('textarea')
    element.value = 'hello'

    setNormalCaret(element, 2)

    expect(getSelectionRange(element)).toEqual({ start: 2, end: 3 })

    setNormalCaret(element, 99)

    expect(getSelectionRange(element)).toEqual({ start: 4, end: 5 })
  })

  it('reuses the exact native block on repeated Normal redraws and corrects its direction', () => {
    const element = document.createElement('textarea')
    element.value = 'a🎯z'
    element.setSelectionRange(1, 3, 'backward')
    const write = vi.spyOn(element, 'setSelectionRange')

    setNormalCaret(element, 1)
    setNormalCaret(element, 1)

    expect(write).toHaveBeenCalledTimes(1)
    expect(getSelectionRange(element)).toEqual({ start: 1, end: 3 })
    expect(element.selectionDirection).toBe('forward')

    setNormalCaret(element, 3)

    expect(getSelectionRange(element)).toEqual({ start: 3, end: 4 })
  })

  it('reuses the focused rich block, but restores the exact link boundary and a displaced selection', () => {
    const element = document.createElement('div')
    element.tabIndex = 0
    element.innerHTML = 'a<a href="https://example.test">link</a>z'
    document.body.append(element)
    element.focus()
    const link = element.querySelector('a')!.firstChild!
    const selection = getSelection()!
    selection.setBaseAndExtent(element.firstChild!, 1, link, 1)
    const write = vi.spyOn(selection, 'setBaseAndExtent')
    try {
      setNormalCaret(element, 1)
      setNormalCaret(element, 1)

      expect(write).toHaveBeenCalledTimes(1)
      expect(selection.anchorNode).toBe(link)
      expect(selection.anchorOffset).toBe(0)
      expect(selection.focusNode).toBe(link)
      expect(selection.focusOffset).toBe(1)

      selection.collapse(link, 0)
      setNormalCaret(element, 1)

      expect(selection.toString()).toBe('l')
    } finally {
      write.mockRestore()
      element.remove()
    }
  })

  it('keeps the DOM caret after text when the image is the active Normal-mode character', () => {
    const row = document.createElement('div')
    row.className = 'node-row'
    row.dataset.hasAttachment = 'true'
    const element = document.createElement('textarea')
    element.value = 'hello'

    row.append(element, document.createElement('button'))

    setNormalCaret(element, 5)

    expect(getSelectionRange(element)).toEqual({ start: 5, end: 5 })
  })

  it('selects each linked character for a Normal-mode block caret', () => {
    const element = document.createElement('div')
    element.innerHTML = 'a<a href="https://example.test">link</a>z'
    document.body.append(element)

    setNormalCaret(element, 2)

    expect(getSelectionRange(element)).toEqual({ start: 2, end: 3 })

    setNormalCaret(element, 4)

    expect(getSelectionRange(element)).toEqual({ start: 4, end: 5 })
  })

  it('selects the Normal-mode block caret in plain text around links', () => {
    const element = document.createElement('div')
    element.innerHTML =
      'test <a contenteditable="false" href="https://example.test">link</a>\n<a contenteditable="false" href="https://example.test">link</a> after'
    document.body.append(element)

    setNormalCaret(element, 0)

    expect(getSelectionRange(element)).toEqual({ start: 0, end: 1 })

    setNormalCaret(element, 1)

    expect(getSelectionRange(element)).toEqual({ start: 1, end: 2 })

    // The line break belongs to the line that it ends, whose last character takes the block.
    setNormalCaret(element, 9)

    expect(getSelectionRange(element)).toEqual({ start: 8, end: 9 })

    setNormalCaret(element, 10)

    expect(getSelectionRange(element)).toEqual({ start: 10, end: 11 })
  })

  it('places a caret at each position inside an editable link', () => {
    const element = document.createElement('div')
    element.innerHTML = 'a<a href="https://example.test">link</a>z'
    document.body.append(element)

    setCaret(element, 3)

    expect(getCaret(element)).toBe(3)

    setCaret(element, 4)

    expect(getCaret(element)).toBe(4)
  })

  it('collapses a textarea selection to its anchor without moving a collapsed caret', () => {
    const element = document.createElement('textarea')
    element.value = 'hello'
    element.setSelectionRange(1, 4, 'forward')

    collapseSelectionToAnchor(element)

    expect(getSelectionRange(element)).toEqual({ start: 1, end: 1 })

    element.setSelectionRange(2, 5, 'backward')

    collapseSelectionToAnchor(element)

    expect(getSelectionRange(element)).toEqual({ start: 5, end: 5 })

    element.setSelectionRange(3, 3)

    collapseSelectionToAnchor(element)

    expect(getSelectionRange(element)).toEqual({ start: 3, end: 3 })
  })

  it('collapses a contenteditable selection to its anchor', () => {
    const element = document.createElement('div')
    const first = document.createTextNode('one')
    const second = document.createTextNode('two')

    element.append(first, second)
    document.body.append(element)

    setDomSelection(first, 1, second, 2)

    collapseSelectionToAnchor(element)

    expect(window.getSelection()?.anchorNode).toBe(first)
    expect(window.getSelection()?.anchorOffset).toBe(1)
    expect(isCollapsedSelection()).toBe(true)
  })

  it('leaves selections outside the element and missing selections untouched', () => {
    const element = document.createElement('div')
    element.textContent = 'hello'
    document.body.append(element)
    const outside = document.createTextNode('outside')
    document.body.append(outside)

    setDomSelection(outside, 1, outside, 4)

    collapseSelectionToAnchor(element)

    expect(window.getSelection()?.anchorNode).toBe(outside)
    expect(window.getSelection()?.isCollapsed).toBe(false)

    const getSelection = vi.spyOn(globalThis, 'getSelection').mockReturnValue(null)

    expect(() => collapseSelectionToAnchor(element)).not.toThrow()

    getSelection.mockRestore()
  })

  // @requirement PRODUCT.md §20.5
  it.each(['textarea', 'div'])('marks a written selection wider than one character in a %s at once', (tag) => {
    const element = document.createElement(tag)
    element.tabIndex = 0
    if (element instanceof HTMLTextAreaElement) element.value = 'plan'
    else element.textContent = 'plan'
    document.body.append(element)
    element.focus()

    setSelectionRange(element, 0, 1)

    expect(element.classList.contains('node-input-text-selected')).toBe(false)

    // No selection event is dispatched: the mark must be in place for the first frame that paints the text.
    setSelectionRange(element, 0, 3)

    expect(element.classList.contains('node-input-text-selected')).toBe(true)

    setSelectionRange(element, 2, 3)

    expect(element.classList.contains('node-input-text-selected')).toBe(false)

    const other = document.createElement('button')
    document.body.append(other)
    other.focus()
    setSelectionRange(element, 0, 3)

    expect(other).toBe(document.activeElement)
    expect(element.classList.contains('node-input-text-selected')).toBe(false)
  })

  // @requirement PRODUCT.md §20.5
  it.each([
    ['a Normal block', (element: HTMLElement) => setNormalCaret(element, 2)],
    ['a caret', (element: HTMLElement) => setCaret(element, 2)],
    ['a shorter selection', (element: HTMLElement) => setSelectionRange(element, 0, 3)],
  ])('marks a link that a written selection covers and clears the mark for %s at once', (_, write) => {
    const element = document.createElement('div')
    element.tabIndex = 0
    element.innerHTML = 'a<a href="https://example.test">link</a>z'
    document.body.append(element)
    element.focus()
    const link = element.querySelector('a')!

    // No selection event is dispatched: the mark must fit the first frame that paints the text.
    setSelectionRange(element, 0, 6)

    expect(link.classList.contains('link-selected')).toBe(true)

    write(element)

    expect(link.classList.contains('link-selected')).toBe(false)
  })

  it('marks fully selected links and clears the mark when selection collapses', () => {
    const element = document.createElement('div')
    element.innerHTML = 'a<a href="https://example.test">link</a>z'
    document.body.append(element)
    const link = element.querySelector('a')
    if (link === null) throw new Error('The link was not created.')

    setDomSelection(element.firstChild!, 0, element.lastChild!, 1)
    updateSelectedLinks(element)

    expect(link.classList.contains('link-selected')).toBe(true)

    setDomSelection(element.firstChild!, 0)
    updateSelectedLinks(element)

    expect(link.classList.contains('link-selected')).toBe(false)
  })

  it('does not mark a link that the selection does not cover', () => {
    const element = document.createElement('div')
    element.innerHTML = 'a<a href="https://example.test">link</a>z'
    document.body.append(element)
    const link = element.querySelector('a')
    if (link === null) throw new Error('The link was not created.')

    setDomSelection(element.firstChild!, 0, element.firstChild!, 1)
    updateSelectedLinks(element)

    expect(link.classList.contains('link-selected')).toBe(false)

    setDomSelection(link.firstChild!, 1, link.firstChild!, 2)
    updateSelectedLinks(element)

    expect(link.classList.contains('link-selected')).toBe(false)
  })

  // @requirement PRODUCT.md §13
  // @requirement PRODUCT.md §22.2
  it('clears an old mark without comparing every link for a selection inside one text node', () => {
    const element = document.createElement('div')
    element.innerHTML = 'a<a class="link-selected" href="https://example.test">link</a>z'
    document.body.append(element)
    const link = element.querySelector('a')!
    setDomSelection(link.firstChild!, 0, link.firstChild!, 4)
    const createRange = vi.spyOn(document, 'createRange')

    try {
      updateSelectedLinks(element)

      expect(link.classList.contains('link-selected')).toBe(false)
      expect(createRange).not.toHaveBeenCalled()
    } finally {
      createRange.mockRestore()
    }
  })

  it('does not mark a link missing its final character from the selection', () => {
    const element = document.createElement('div')
    element.innerHTML = 'a<a href="https://example.test">link</a>z'
    document.body.append(element)
    const link = element.querySelector('a')
    if (link === null) throw new Error('The link was not created.')

    setDomSelection(element.firstChild!, 0, link.firstChild!, 3)
    updateSelectedLinks(element)

    expect(link.classList.contains('link-selected')).toBe(false)
  })

  it('marks a link only when the selection boundary passes the anchor element, not merely its text', () => {
    const element = document.createElement('div')
    element.innerHTML = 'see <a href="https://example.test">link</a>'
    document.body.append(element)
    const link = element.querySelector('a')
    const label = link?.firstChild
    if (link === null || label === undefined || label === null) throw new Error('The link was not created.')

    // A mouse selection can end inside the anchor at its final text offset while the rendered
    // selection appears to include the whole label; the boundary-point rule does not count that
    // as covering the anchor. See e2e/electron/clipboard.spec.ts "selects linked characters with the mouse".
    setDomSelection(element.firstChild!, 0, label, label.textContent?.length ?? 0)
    updateSelectedLinks(element)

    expect(link.classList.contains('link-selected')).toBe(false)

    setDomSelection(element.firstChild!, 0, element, element.childNodes.length)
    updateSelectedLinks(element)

    expect(link.classList.contains('link-selected')).toBe(true)
  })

  // Every selection change runs this for every mounted input, and each Range stays attached to the
  // document until garbage collection, which makes every later DOM removal slower (PRODUCT.md §22.2).
  it('creates no Range for an input without links or without a ranged selection', () => {
    const plain = document.createElement('div')
    plain.textContent = 'plain text'
    const linked = document.createElement('div')
    linked.innerHTML = 'a<a href="https://example.test">link</a>z'
    document.body.append(plain, linked)
    const link = linked.querySelector('a')!

    setDomSelection(linked.firstChild!, 0, linked.lastChild!, 1)
    updateSelectedLinks(linked)

    expect(link.classList.contains('link-selected')).toBe(true)

    const createRange = vi.spyOn(document, 'createRange')
    const getRangeAt = vi.spyOn(Selection.prototype, 'getRangeAt')
    try {
      updateSelectedLinks(plain)

      expect(createRange).not.toHaveBeenCalled()
      expect(getRangeAt).not.toHaveBeenCalled()

      setDomSelection(linked.firstChild!, 0)
      createRange.mockClear()
      getRangeAt.mockClear()

      updateSelectedLinks(linked)

      expect(link.classList.contains('link-selected')).toBe(false)
      expect(createRange).not.toHaveBeenCalled()
      expect(getRangeAt).not.toHaveBeenCalled()
    } finally {
      createRange.mockRestore()
      getRangeAt.mockRestore()
    }
  })

  it('clears a selected link without creating a Range when the selection moves to another input', () => {
    const linked = document.createElement('div')
    linked.innerHTML = 'a<a href="https://example.test">link</a>z'
    const other = document.createElement('div')
    other.textContent = 'elsewhere'
    document.body.append(linked, other)
    const link = linked.querySelector('a')!

    setDomSelection(linked.firstChild!, 0, linked.lastChild!, 1)
    updateSelectedLinks(linked)

    expect(link.classList.contains('link-selected')).toBe(true)

    setDomSelection(other.firstChild!, 0, other.firstChild!, 3)
    const createRange = vi.spyOn(document, 'createRange')
    try {
      updateSelectedLinks(linked)

      expect(link.classList.contains('link-selected')).toBe(false)
      expect(createRange).not.toHaveBeenCalled()
    } finally {
      createRange.mockRestore()
    }
  })

  it('reads text nested inside inline elements and anchors without an href attribute', () => {
    const element = document.createElement('div')
    element.innerHTML = 'before<span>inner <em>deep</em></span><a>linked</a>'

    expect(readEditableContent(element)).toEqual({
      text: 'beforeinner deeplinked',
      links: [{ start: 16, end: 22, url: '' }],
    })
  })

  // @requirement PRODUCT.md §22.2
  it('reads both endpoints of a rich selection without attaching temporary ranges to the document', () => {
    const element = document.createElement('div')
    element.innerHTML = '🌳 <a href="https://example.test">a<b>bc</b></a>def'
    document.body.append(element)
    setDomSelection(element.querySelector('b')!.firstChild!, 1, element.lastChild!, 2)
    const createRange = vi.spyOn(document, 'createRange')

    try {
      expect(getCaret(element)).toBe(5)
      expect(getSelectionRange(element)).toEqual({ start: 5, end: 8 })
      expect(createRange).not.toHaveBeenCalled()
    } finally {
      createRange.mockRestore()
    }
  })

  // @requirement PRODUCT.md §22.2
  it('bounds sibling reads near the end of a note with many links', () => {
    const element = document.createElement('div')
    const count = 200
    element.innerHTML = '<a>🌳</a> '.repeat(count) + 'end'
    document.body.append(element)
    setDomSelection(element.lastChild!, 2, element, element.childNodes.length)
    const previous = vi.spyOn(Node.prototype, 'previousSibling', 'get')

    try {
      expect(getSelectionRange(element)).toEqual({ start: count * 3 + 1, end: count * 3 + 3 })
      expect(previous.mock.calls.length).toBeLessThan(20)
    } finally {
      previous.mockRestore()
    }
  })

  it('computes caret offsets through nested inline elements and first-level children', () => {
    const element = document.createElement('div')
    element.innerHTML = '<span>a</span><span>x<b>two</b></span>'
    document.body.append(element)
    const bold = element.querySelector('b')
    if (bold === null) throw new Error('The nested element was not created.')

    setDomSelection(bold, 0)

    expect(getCaret(element)).toBe(2)

    const firstSpan = element.querySelector('span')
    if (firstSpan === null) throw new Error('The first span was not created.')

    setDomSelection(firstSpan, 0)

    expect(getCaret(element)).toBe(0)
  })

  it('leaves the caret and selection untouched when no DOM selection is available', () => {
    const element = document.createElement('div')
    element.textContent = 'hello'
    document.body.append(element)
    const getSelection = vi.spyOn(globalThis, 'getSelection').mockReturnValue(null)

    expect(() => setCaret(element, 2)).not.toThrow()
    expect(() => selectAll(element)).not.toThrow()

    getSelection.mockRestore()
  })
})

// @requirement PRODUCT.md §20.2.6
describe('pointer selection endpoints', () => {
  const textArea = (direction: 'none' | 'backward' = 'none') => {
    const input = document.createElement('textarea')
    input.value = 'alpha beta'
    document.body.append(input)
    input.setSelectionRange(2, 6, direction)
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 100, y: 50, width: 200, height: 20 }),
    )
    return input
  }
  const pointAt = (offsetNode: Node, offset: number) =>
    Object.defineProperty(document, 'caretPositionFromPoint', {
      configurable: true,
      value: () => ({ offsetNode, offset }),
    })

  afterEach(() => {
    Reflect.deleteProperty(document, 'caretPositionFromPoint')
    document.body.replaceChildren()
  })

  it.each([
    ['before the press, inside the first selected word', 3, 5, { anchor: 6, focus: 2 }],
    ['after the press', 5, 3, { anchor: 2, focus: 6 }],
    ['on the press of a multi-click at the word start', 2, 2, { anchor: 2, focus: 6 }],
  ])('directs an undirected text area selection by a release %s', (_case, released, pressed, expected) => {
    const input = textArea()
    pointAt(input, released)

    expect(getPointerSelectionEndpoints(input, { x: 150, y: 60, pressOffset: pressed, extending: false })).toEqual(
      expected,
    )
  })

  it.each([
    ['the start', 2, { anchor: 6, focus: 2 }],
    ['the end', 6, { anchor: 2, focus: 6 }],
  ])('takes the focus of a Shift press from a release over %s', (_end, offset, expected) => {
    const input = textArea()
    pointAt(input, offset)

    expect(getPointerSelectionEndpoints(input, { x: 150, y: 60, pressOffset: offset, extending: true })).toEqual(
      expected,
    )
  })

  it.each([
    ['above, over the anchor', 40, [0, 6], 6, { anchor: 6, focus: 0 }],
    ['below, over the anchor', 80, [2, 10], 2, { anchor: 2, focus: 10 }],
    ['above, short of the start', 40, [2, 6], 6, { anchor: 2, focus: 6 }],
    ['below, short of the end', 80, [2, 6], 2, { anchor: 6, focus: 2 }],
    ['level with the text', 60, [2, 10], 2, { anchor: 10, focus: 2 }],
  ] as const)('directs a Shift press %s', (_case, y, [start, end], released, expected) => {
    const input = textArea()
    input.setSelectionRange(start, end, 'none')
    pointAt(input, released)

    expect(getPointerSelectionEndpoints(input, { x: 150, y, pressOffset: undefined, extending: true })).toEqual(
      expected,
    )
  })

  it.each([
    ['above', { x: 150, y: 40 }, { anchor: 6, focus: 2 }],
    ['left of', { x: 90, y: 60 }, { anchor: 6, focus: 2 }],
    ['below', { x: 90, y: 80 }, { anchor: 2, focus: 6 }],
    ['right of', { x: 320, y: 60 }, { anchor: 2, focus: 6 }],
  ])('takes the focus from the side of a release %s the text area', (_side, point, expected) => {
    const input = textArea()
    pointAt(document.body, 0)

    expect(getPointerSelectionEndpoints(input, { ...point, pressOffset: 4, extending: false })).toEqual(expected)
  })

  it('keeps a reported direction and a collapsed caret', () => {
    const input = textArea('backward')
    const release = { x: 0, y: 0, pressOffset: 2, extending: false }

    expect(getPointerSelectionEndpoints(input, release)).toEqual({ anchor: 6, focus: 2 })

    input.setSelectionRange(3, 3)

    expect(getPointerSelectionEndpoints(input, release)).toEqual({ anchor: 3, focus: 3 })
  })

  it('measures a release beside a text area at its nearest point inside it', () => {
    const input = textArea()
    const points: number[][] = []
    Object.defineProperty(document, 'caretPositionFromPoint', {
      configurable: true,
      value: (x: number, y: number) => {
        points.push([x, y])
        return x > 100 && x < 300 && y > 50 && y < 70 ? { offsetNode: input, offset: 2 } : { offsetNode: document.body }
      },
    })

    // Pressed at the end of the selection and released to the right of its earlier line.
    expect(getPointerSelectionEndpoints(input, { x: 340, y: 60, pressOffset: 6, extending: false })).toEqual({
      anchor: 6,
      focus: 2,
    })
    expect(points).toEqual([[299, 60]])
  })

  it.each([
    ['into the next node', 'next', { anchor: 6, focus: 10 }],
    ['into the previous node', 'previous', { anchor: 6, focus: 0 }],
  ])('keeps a rich selection dragged %s within the pressed editor', (_case, side, expected) => {
    const previous = document.createElement('div')
    previous.textContent = 'before'
    const editor = document.createElement('div')
    editor.innerHTML = 'alpha <a href="https://example.test">beta</a>'
    const next = document.createElement('div')
    next.textContent = 'after'
    document.body.append(previous, editor, next)
    const outside = side === 'next' ? next.firstChild! : previous.firstChild!
    const release = { x: 0, y: 0, pressOffset: undefined, extending: false }

    getSelection()!.setBaseAndExtent(editor.firstChild!, 6, outside, 2)

    expect(isSelectionWithin(editor)).toBe(false)
    expect(getPointerSelectionEndpoints(editor, release)).toEqual(expected)

    getSelection()!.setBaseAndExtent(editor.firstChild!, 6, editor.querySelector('a')!.firstChild!, 2)

    expect(isSelectionWithin(editor)).toBe(true)
    expect(getPointerSelectionEndpoints(editor, release)).toEqual({ anchor: 6, focus: 8 })
  })

  it('reads the text area offset under a point only when the point hits that text area', () => {
    const input = textArea()
    pointAt(input, 4)

    expect(textAreaOffsetAtPoint(input, 150, 60)).toBe(4)

    pointAt(document.body, 4)

    expect(textAreaOffsetAtPoint(input, 150, 60)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.8
  describe('caret line between two heights', () => {
    /** A text area with the caret at offset 6 and 20 px lines, laid out from `top` to `top + height`. */
    const editor = (top: number, height: number) => {
      const input = textArea()
      input.style.lineHeight = '20px'
      vi.mocked(input.getBoundingClientRect).mockReturnValue(DOMRect.fromRect({ x: 100, y: top, width: 200, height }))
      return input
    }
    const hits = (position: (y: number, x: number) => { offsetNode: Node; offset: number } | null) => {
      const points: number[][] = []
      Object.defineProperty(document, 'caretPositionFromPoint', {
        configurable: true,
        value: (x: number, y: number) => {
          points.push([x, y])
          return position(y, x)
        },
      })
      return points
    }

    it('needs no hit test for an editor between the heights or wholly outside them', () => {
      const points = hits(() => null)

      expect(caretLineIsBetween(editor(100, 200), 100, 300)).toBe(true)
      expect(caretLineIsBetween(editor(300, 60), 100, 300)).toBe(false)
      expect(caretLineIsBetween(editor(40, 60), 100, 300)).toBe(false)
      expect(points).toEqual([])
    })

    it.each([
      { lineStart: 8, clear: true },
      { lineStart: 6, clear: false },
      { lineStart: 4, clear: false },
    ])(
      'places the caret before the line that crosses the lower height: line start $lineStart',
      ({ lineStart, clear }) => {
        const input = editor(150, 250)
        // The line ends four characters after its start, at the right edge.
        const points = hits((_y, x) => ({ offsetNode: input, offset: x < 200 ? lineStart : lineStart + 4 }))

        expect(caretLineIsBetween(input, 100, 300)).toBe(clear)
        expect(points).toEqual([
          [101, 300.5],
          [299, 300.5],
        ])
      },
    )

    it('takes the right edge for the start of a right-to-left line', () => {
      const input = editor(150, 250)
      // The caret at offset 6 is on the line whose text runs from offset 4 at the right to 9 at the left.
      hits((_y, x) => ({ offsetNode: input, offset: x < 200 ? 9 : 4 }))

      expect(caretLineIsBetween(input, 100, 300)).toBe(false)

      // The line after the one that crosses the upper height starts at offset 7, after the caret.
      const upper = editor(0, 250)
      hits((_y, x) => ({ offsetNode: upper, offset: x < 200 ? 9 : 7 }))

      expect(caretLineIsBetween(upper, 100, 300)).toBe(false)
    })

    it.each([
      { lineStart: 4, clear: true },
      { lineStart: 6, clear: true },
      { lineStart: 8, clear: false },
    ])(
      'places the caret after the line that crosses the upper height: next line start $lineStart',
      ({ lineStart, clear }) => {
        const input = editor(0, 250)
        const points = hits((_y, x) => ({ offsetNode: input, offset: x < 200 ? lineStart : lineStart + 4 }))

        expect(caretLineIsBetween(input, 100, 300)).toBe(clear)
        expect(points).toEqual([
          [101, 119.5],
          [299, 119.5],
        ])
      },
    )

    it('keeps a caret that ends its line on that line, although the next line starts at the same offset', () => {
      const input = editor(150, 250)
      // The line that crosses the lower height starts at the caret offset 6.
      hits((_y, x) => ({ offsetNode: input, offset: x < 200 ? 6 : 10 }))

      expect(caretLineIsBetween(input, 100, 300, true)).toBe(true)
      expect(caretLineIsBetween(input, 100, 300)).toBe(false)

      // A caret past the start of that line is on it, whatever moved it there.
      hits((_y, x) => ({ offsetNode: input, offset: x < 200 ? 4 : 8 }))

      expect(caretLineIsBetween(input, 100, 300, true)).toBe(false)
    })

    it('places a caret that ends the line crossing the upper height on that line', () => {
      const input = editor(0, 250)
      // The line after the one that crosses the upper height starts at the caret offset 6.
      hits((_y, x) => ({ offsetNode: input, offset: x < 200 ? 6 : 10 }))

      expect(caretLineIsBetween(input, 100, 300, true)).toBe(false)
      expect(caretLineIsBetween(input, 100, 300)).toBe(true)
    })

    it('leaves a caret alone on a blank line where the browser draws it', () => {
      const input = editor(150, 250)
      input.value = 'alpha\n\nbeta'
      input.setSelectionRange(6, 6)
      // The blank line at offset 6 crosses the lower height.
      hits(() => ({ offsetNode: input, offset: 6 }))

      expect(caretLineIsBetween(input, 100, 300, true)).toBe(false)
    })

    it.each([
      { text: 'alpha beta', anchor: 6, focus: 6, atLineEnd: true, offset: 5 },
      { text: 'alpha beta', anchor: 6, focus: 6, atLineEnd: false, offset: 6 },
      { text: 'alpha\nbeta', anchor: 6, focus: 6, atLineEnd: true, offset: 6 },
      { text: 'alpha beta', anchor: 0, focus: 0, atLineEnd: true, offset: 0 },
      // A forward selection ends at the caret that moved.
      { text: 'alpha beta', anchor: 2, focus: 6, atLineEnd: true, offset: 5 },
      // A backward selection grew at its anchor, and its focus stayed at the start of its line.
      { text: 'alpha beta', anchor: 9, focus: 6, atLineEnd: true, offset: 6 },
    ])(
      'tells the caret line by offset $offset for a selection from $anchor to $focus, at the line end: $atLineEnd',
      ({ text, anchor, focus, atLineEnd, offset }) => {
        const input = editor(150, 250)
        input.value = text
        input.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? 'backward' : 'none')

        expect(caretLineOffset(input, atLineEnd)).toBe(offset)
      },
    )

    it('marks the focus of a text area by the end that moves', () => {
      const input = editor(150, 250)

      input.setSelectionRange(2, 6, 'forward')
      expect(caretFocusMark(input)).toEqual({ node: input, offset: 6, collapsed: false })

      input.setSelectionRange(2, 6, 'backward')
      expect(caretFocusMark(input)).toEqual({ node: input, offset: 2, collapsed: false })

      // A key that collapses the selection onto its focus leaves the offset and makes it a caret.
      input.setSelectionRange(6, 6)
      expect(caretFocusMark(input)).toEqual({ node: input, offset: 6, collapsed: true })
    })

    it('marks the focus of a rich editor by the node and offset of the selection', () => {
      const rich = document.createElement('div')
      rich.contentEditable = 'true'
      rich.textContent = 'alpha beta'
      document.body.append(rich)
      const text = rich.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 6, text, 2)

      expect(caretFocusMark(rich)).toEqual({ node: text, offset: 2, collapsed: false })

      document.getSelection()!.collapse(text, 2)

      expect(caretFocusMark(rich)).toEqual({ node: text, offset: 2, collapsed: true })

      document.getSelection()!.removeAllRanges()

      expect(caretFocusMark(rich)).toEqual({ node: null, offset: 0, collapsed: true })
    })

    it('tests both heights for an editor that crosses both', () => {
      const input = editor(0, 600)
      const points = hits((y) => ({ offsetNode: input, offset: y > 200 ? 9 : 3 }))

      expect(caretLineIsBetween(input, 100, 300)).toBe(true)
      expect(points).toEqual([
        [101, 300.5],
        [299, 300.5],
        [101, 119.5],
        [299, 119.5],
      ])
    })

    it('has no clear line when the line that crosses the upper height is the last one', () => {
      const points = hits(() => null)

      expect(caretLineIsBetween(editor(0, 110), 100, 300)).toBe(false)
      expect(points).toEqual([])
    })

    it('compares the caret of a rich editor by its position in the document', () => {
      const rich = document.createElement('div')
      rich.innerHTML = 'alpha <a href="https://example.test">beta</a> gamma'
      rich.style.lineHeight = '20px'
      document.body.append(rich)
      vi.spyOn(rich, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 0, y: 150, width: 200, height: 250 }),
      )
      const link = rich.querySelector('a')!.firstChild!
      hits(() => ({ offsetNode: link, offset: 2 }))

      getSelection()!.collapse(rich.firstChild!, 3)
      expect(caretLineIsBetween(rich, 100, 300)).toBe(true)

      getSelection()!.collapse(link, 2)
      expect(caretLineIsBetween(rich, 100, 300)).toBe(false)

      getSelection()!.collapse(rich.lastChild!, 1)
      expect(caretLineIsBetween(rich, 100, 300)).toBe(false)
    })

    it.each(['no hit testing', 'no line height', 'no position', 'another element', 'a caret outside the editor'])(
      'cannot tell with %s',
      (missing) => {
        const input = editor(150, 250)
        const rich = document.createElement('div')
        rich.textContent = 'alpha beta'
        rich.style.lineHeight = '20px'
        document.body.append(rich)
        vi.spyOn(rich, 'getBoundingClientRect').mockReturnValue(input.getBoundingClientRect())
        if (missing === 'no line height') {
          input.style.lineHeight = ''
          // With a line height this caret would be clear of the line at the lower height.
          hits(() => ({ offsetNode: input, offset: 8 }))
        } else if (missing === 'no position') hits(() => null)
        else if (missing === 'another element') hits(() => ({ offsetNode: document.body, offset: 0 }))
        else if (missing !== 'no hit testing') hits(() => ({ offsetNode: rich.firstChild!, offset: 2 }))
        getSelection()!.collapse(document.body, 0)

        expect(caretLineIsBetween(missing === 'a caret outside the editor' ? rich : input, 100, 300)).toBeUndefined()
      },
    )
  })
})
