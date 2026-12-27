import { nodeLinks, type LinkRange, type TreeNode } from '../domain/document'
import {
  characterBoundaries,
  characterIndexAtOffset,
  characterStart,
  moveCharacterOffset,
} from '../domain/text-characters'
import { cellAtPoint, type CellBox } from './text-cell-hit'

/** Measure a windowed-out Tree row with the same row styles and indentation as a mounted row. */
export function unmountedNodeGeometry(
  node: TreeNode,
  depth: number,
): ReturnType<typeof visualTextGeometry> | undefined {
  const content = document.querySelector<HTMLElement>('.node-list > .outline-content > div')
  if (content === null) return undefined
  const row = document.createElement('div')
  row.className = 'node-row'
  row.style.setProperty('--row-depth', String(depth))
  Object.assign(row.style, {
    position: 'absolute',
    left: '0',
    right: '0',
    top: '0',
    visibility: 'hidden',
    pointerEvents: 'none',
  })
  row.setAttribute('aria-hidden', 'true')
  const input = document.createElement('div')
  input.className = 'node-input'
  input.innerHTML = richTextHtml(node)
  if (node.children.length > 0) {
    // The desktop stylesheet uses this sibling to set the branch's font weight and wrapping.
    const marker = document.createElement('span')
    marker.className = 'node-enter-control-has-children'
    marker.hidden = true
    row.append(marker)
  }
  row.append(input)
  content.append(row)
  try {
    const geometry = visualTextGeometry(input)
    return {
      ...geometry,
      dispose: () => {
        geometry.dispose()
        row.remove()
      },
    }
  } catch (error) {
    row.remove()
    throw error
  }
}

/**
 * The character under a viewport point in an editor, by Vim's cell rule (`cellAtPoint`): the
 * character whose box holds the point, else the nearest one on that visual line. A point beside the
 * editor uses the visual line at its height. A point above or below the editor, where a drag has
 * left the node, is its first or last character, as a native text field selects to its start or end.
 */
export function textCellAtPoint(element: HTMLElement, x: number, y: number): number {
  const bounds = element.getBoundingClientRect()
  const text = nodeText(element)
  if (text.length === 0 || y < bounds.top) return 0
  if (y >= bounds.bottom) return characterStart(text, text.length - 1)
  const geometry = measureTextGeometry(element)
  try {
    // A text area is measured on a mirror that does not scroll; a rich field's boxes already do.
    const scroll = element instanceof HTMLTextAreaElement ? element.scrollTop : 0
    return cellAtPoint(text, geometry.box, { x: x - bounds.left, y: y - bounds.top + scroll })
  } finally {
    geometry.dispose()
  }
}

interface LineGeometry {
  position: (offset: number) => { top: number; left: number }
  /** Only this exact text has nondecreasing columns within each line. */
  orderedText?: string | undefined
  /** A single line can have unordered columns. Its first position is known only for simple text. */
  singleLine?: { text: string; firstLeft: number | undefined } | undefined
}

function isSingleLineEditor(element: HTMLElement, bounds: DOMRect, lineHeight: number): boolean {
  return (
    bounds.height === lineHeight &&
    element.classList.contains('node-input') &&
    element.scrollHeight <= element.clientHeight
  )
}

function editorLines(input: HTMLElement): Pick<LineGeometry, 'orderedText' | 'singleLine'> | undefined {
  if (!(input instanceof HTMLTextAreaElement) && !input.classList.contains('node-input')) return undefined
  const style = getComputedStyle(input)
  const text = nodeText(input)
  // Tree's links preserve direction. Restrict binary search to known left-to-right runs.
  // All offsets of a joined emoji share one box, and ties return its first offset.
  const unordered = /[^\ufe0f\t\n -~\u00a0«»\u00c0-\u024f\u0400-\u045f\u2010-\u2015\u2018-\u201f•…\p{Emoji}\u200d]/u
  const orderedText = style.direction === 'ltr' && !unordered.test(text) ? text : undefined
  if (!isSingleLineEditor(input, input.getBoundingClientRect(), Number.parseFloat(style.lineHeight))) {
    return { orderedText }
  }

  let firstLeft: number | undefined
  if (
    orderedText !== undefined &&
    (style.textAlign === 'start' || style.textAlign === 'left') &&
    style.textIndent === '0px'
  ) {
    // An empty field has no character box, so its measured position is zero.
    firstLeft = text.length === 0 ? 0 : Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft)
  }
  return { orderedText, singleLine: { text, firstLeft } }
}

/** Measure wrapped text without changing the live selection. Dispose after a vertical command. */
export function visualTextGeometry(
  element: HTMLElement,
  batch?: TextareaMirrorBatch,
): LineGeometry & { dispose: (next?: 'focus') => void } {
  const lines = editorLines(element)
  // Leaving a single line or entering it at the first column may need no measured positions.
  let measured = lines?.singleLine === undefined ? measureTextGeometry(element) : undefined
  // The ten steps of J/K probe many of the same offsets. Bound even a line of zero-width glyphs.
  let positions: Map<number, ReturnType<LineGeometry['position']>> | undefined
  return {
    ...lines,
    position: (offset) => {
      const known = positions?.get(offset)
      if (known !== undefined) return known
      measured ??= measureTextGeometry(element, batch)
      const point = measured.position(offset)
      positions ??= new Map()
      if (positions.size < 256) positions.set(offset, point)
      return point
    },
    dispose: (next) => measured?.dispose(lines?.singleLine === undefined ? next : undefined),
  }
}

function copyEditorMetrics(style: CSSStyleDeclaration, mirror: HTMLElement): void {
  // A computed font shorthand can be empty when the editor disables ligatures.
  // Copy the longhands so the mirror never falls back to the body's text metrics.
  for (const property of [
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'font-variant',
    'font-stretch',
    'font-kerning',
    'font-feature-settings',
    'line-height',
    'letter-spacing',
    'word-spacing',
    'padding',
    'border',
    'box-sizing',
    'word-break',
    'overflow-wrap',
    'tab-size',
    'text-indent',
    'direction',
    'unicode-bidi',
    'text-align',
  ])
    mirror.style.setProperty(property, style.getPropertyValue(property))
}

// The active line owns the only long-lived mirror. A vertical move can also lend the
// measured destination to the immediate reveal and the focus commit that follows it.
const activeMirrors = new WeakMap<HTMLTextAreaElement, HTMLDivElement>()
const pendingMirrors = new WeakMap<HTMLTextAreaElement, HTMLDivElement>()

function offerTextareaMirror(input: HTMLTextAreaElement, mirror: HTMLDivElement): void {
  pendingMirrors.get(input)?.remove()
  pendingMirrors.set(input, mirror)
  // A canceled, superseded or unmounted destination might never receive focus.
  queueMicrotask(() => {
    if (pendingMirrors.get(input) !== mirror) return
    pendingMirrors.delete(input)
    mirror.remove()
  })
}

function createTextareaMirror(input: HTMLTextAreaElement): HTMLDivElement {
  const mirror = input.ownerDocument.createElement('div')
  mirror.inert = true
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    pointerEvents: 'none',
    whiteSpace: 'pre-wrap',
    left: '0',
    top: '0',
  })
  return mirror
}

function configureTextareaMirror(
  input: HTMLTextAreaElement,
  mirror: HTMLDivElement,
  style = getComputedStyle(input),
  width = input.getBoundingClientRect().width,
): void {
  // Keep live layout, not cached coordinates. Text, width and typography can
  // all change without a focus change, including between two geometry reads.
  copyEditorMetrics(style, mirror)
  mirror.style.width = `${width}px`
  if (mirror.textContent !== input.value) mirror.textContent = input.value
}

function syncTextareaMirror(input: HTMLTextAreaElement, mirror: HTMLDivElement): void {
  configureTextareaMirror(input, mirror)
  if (!mirror.isConnected) input.ownerDocument.body.append(mirror)
}

// J/K often cross a run of single-line notes. Read their styles before inserting any mirrors
// so the first glyph read can lay them all out together. The actual motion still visits each row.
export function createTextareaMirrorBatch(direction: 'up' | 'down', remainingSteps: number) {
  const mirrors = new Map<HTMLTextAreaElement, HTMLDivElement>()
  return {
    finishStep(): void {
      // Empty notes, images and wrapped lines can consume steps before the first glyph read.
      remainingSteps -= 1
    },
    get(input: HTMLTextAreaElement): HTMLDivElement | undefined {
      if (mirrors.size > 0) return mirrors.get(input)
      let row = input.closest('.node-row')
      for (let i = 0; i < remainingSteps && row !== null; i += 1) {
        if (row.matches('.node-row-pinned, [data-has-attachment="true"]')) break
        const field = row.querySelector('.node-input')
        if (!(field instanceof HTMLTextAreaElement) || activeMirrors.has(field)) break
        const bounds = field.getBoundingClientRect()
        const style = getComputedStyle(field)
        if (!isSingleLineEditor(field, bounds, Number.parseFloat(style.lineHeight))) break
        if (field.value.length > 0) {
          const mirror = createTextareaMirror(field)
          configureTextareaMirror(field, mirror, style, bounds.width)
          mirrors.set(field, mirror)
        }
        row = direction === 'down' ? row.nextElementSibling : row.previousElementSibling
      }
      if (mirrors.size > 0) input.ownerDocument.body.append(...mirrors.values())
      return mirrors.get(input)
    },
    dispose(): void {
      for (const mirror of mirrors.values()) mirror.remove()
      mirrors.clear()
    },
  }
}

type TextareaMirrorBatch = ReturnType<typeof createTextareaMirrorBatch>

/**
 * Two hits on the same display line bracket only text on that line, in either direction.
 * Keep wrap boundaries, obscured lines and offscreen positions on the full measurement path.
 */
function insideTextareaLine(input: HTMLTextAreaElement, bounds: DOMRect, cursor: number, y: number): boolean {
  const document = input.ownerDocument
  if (y <= bounds.top || y >= bounds.bottom || !('caretPositionFromPoint' in document)) return false
  const left = document.caretPositionFromPoint(bounds.left + 1, y)
  const right = document.caretPositionFromPoint(bounds.right - 1, y)
  if (left?.offsetNode !== input || right?.offsetNode !== input) return false
  return Math.min(left.offset, right.offset) < cursor && cursor < Math.max(left.offset, right.offset)
}

export function retainTextareaLayout(input: HTMLTextAreaElement) {
  const mirror = pendingMirrors.get(input) ?? createTextareaMirror(input)
  pendingMirrors.delete(input)
  activeMirrors.set(input, mirror)
  let lastLine: number | undefined
  return {
    highlightTop(cursor: number, bounds: DOMRect, height: number): number {
      // A keystroke usually stays on the same line. Verify that in the live field before
      // laying out the entire edited note again just to paint its highlight.
      if (
        lastLine !== undefined &&
        input.selectionStart === input.selectionEnd &&
        input.scrollTop === 0 &&
        mirror.textContent !== input.value &&
        insideTextareaLine(input, bounds, cursor, bounds.top + (lastLine + 0.5) * height)
      ) {
        // Release the old text. Navigation and other readers synchronize the copy on demand.
        if (mirror.isConnected) {
          mirror.remove()
          mirror.replaceChildren()
        }
        return lastLine * height
      }
      syncTextareaMirror(input, mirror)
      const text = mirror.firstChild!
      const range = input.ownerDocument.createRange()
      range.setStart(text, cursor)
      range.setEnd(text, cursor + (input.value.codePointAt(cursor)! > 0xffff ? 2 : 1))
      const top = range.getBoundingClientRect().top - mirror.getBoundingClientRect().top
      lastLine = Math.round(top / height)
      return top
    },
    dispose(): void {
      activeMirrors.delete(input)
      mirror.remove()
    },
  }
}

// Each live DOM range adds work to later text mutations until collection, even after detach().
// Each read sets both endpoints synchronously. Release the text when the measurement ends.
const measurementRanges = new WeakMap<Node, Range>()

function measurementRange(element: HTMLElement): Range {
  const root = element.getRootNode()
  const cached = measurementRanges.get(root)
  if (cached !== undefined) return cached
  const range = element.ownerDocument.createRange()
  measurementRanges.set(root, range)
  return range
}

function measureTextGeometry(
  element: HTMLElement,
  batch?: TextareaMirrorBatch,
): {
  position: (offset: number) => { top: number; left: number }
  /** The box of the character that starts at a grapheme offset, relative to the editor's border box. */
  box: (offset: number) => CellBox
  dispose: (next?: 'focus') => void
} {
  let measured = element
  let temporary: HTMLDivElement | undefined
  if (element instanceof HTMLTextAreaElement) {
    const retained = activeMirrors.get(element) ?? pendingMirrors.get(element)
    const prepared = retained === undefined ? batch?.get(element) : undefined
    if (prepared !== undefined && prepared.textContent === element.value) measured = prepared
    else {
      const mirror = retained ?? createTextareaMirror(element)
      if (retained === undefined) temporary = mirror
      syncTextareaMirror(element, mirror)
      measured = mirror
    }
  }
  const text = nodeText(element)
  // Resolve the index once for this DOM snapshot. A large textarea value can be a different
  // string from the document text, so even checking a shared cache on every probe can be costly.
  const boundaries = characterBoundaries(text)
  const textNodes: { node: Node; start: number; end: number }[] = []
  const walker = document.createTreeWalker(measured, NodeFilter.SHOW_TEXT)
  let child = walker.nextNode()
  let start = 0
  while (child !== null) {
    const end = start + (child.textContent?.length ?? 0)
    textNodes.push({ node: child, start, end })
    start = end
    child = walker.nextNode()
  }
  const range = measurementRange(element)
  let mirrorOrigin: DOMRect | undefined
  const characterBox = (index: number): CellBox => {
    const cursor = boundaries[index]!
    const part = textNodes.find((part) => cursor >= part.start && cursor < part.end)
    if (part === undefined) return { top: 0, bottom: 0, left: 0, right: 0 }
    range.setStart(part.node, cursor - part.start)
    const end = boundaries[index + 1] ?? text.length
    const last = textNodes.find((part) => end > part.start && end <= part.end) ?? part
    range.setEnd(last.node, end - last.start)
    const rect = range.getBoundingClientRect()
    // A fixed mirror cannot move between character reads in a single synchronous measurement.
    const origin =
      measured === element ? measured.getBoundingClientRect() : (mirrorOrigin ??= measured.getBoundingClientRect())
    return {
      top: rect.top - origin.top,
      bottom: rect.bottom - origin.top,
      left: rect.left - origin.left,
      right: rect.right - origin.left,
    }
  }
  return {
    position: (offset) => {
      const index = characterIndexAtOffset(boundaries, Math.min(offset, text.length - 1))
      const { top, left } = characterBox(index)
      return { top, left }
    },
    box: (offset) => characterBox(characterIndexAtOffset(boundaries, offset)),
    dispose: (next) => {
      range.setStart(element.ownerDocument, 0)
      range.collapse(true)
      if (temporary === undefined) return
      if (next === 'focus' && element instanceof HTMLTextAreaElement) offerTextareaMirror(element, temporary)
      else temporary.remove()
    },
  }
}

/** Current text-line bounds, including textarea wrapping, without changing the live selection. */
export function caretLineRect(element: HTMLElement, cursor: number): DOMRect {
  const bounds = element.getBoundingClientRect()
  // Hidden or not-yet-laid-out inputs have no text line to reveal.
  if (bounds.width === 0 && bounds.height === 0) return bounds
  const style = getComputedStyle(element)
  const lineHeight = Number.parseFloat(style.lineHeight)
  // A one-line editor is its own line box, just as it is for the active-line highlight.
  // Measuring a glyph instead shifts the scroll stop when the next line is empty.
  if (isSingleLineEditor(element, bounds, lineHeight)) return bounds
  const height = lineHeight || bounds.height
  const text = nodeText(element)
  const geometry = measureTextGeometry(element)
  try {
    const position = geometry.position(cursor)
    const offsetTop = text.length === 0 ? Number.parseFloat(style.paddingTop) || 0 : position.top
    // The text area's final newline is measured on the line it ends, not the empty line after it.
    const trailingLine = element instanceof HTMLTextAreaElement && cursor === text.length && text.endsWith('\n')
    const top = bounds.top + offsetTop + (trailingLine ? height : 0) - element.scrollTop
    return new DOMRect(bounds.left, top, bounds.width, height)
  } finally {
    geometry.dispose()
  }
}

/**
 * Where the focus of the selection of an editor is and whether it is a caret, read without measuring
 * the text. A key that collapses a selection onto its focus places a caret there, so it counts as a move.
 */
export function caretFocusMark(element: HTMLElement): { node: Node | null; offset: number; collapsed: boolean } {
  if (element instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd } = element
    const offset = element.selectionDirection === 'backward' ? selectionStart : selectionEnd
    return { node: element, offset, collapsed: selectionStart === selectionEnd }
  }
  const selection = element.ownerDocument.getSelection()
  return {
    node: selection?.focusNode ?? null,
    offset: selection?.focusOffset ?? 0,
    collapsed: selection?.isCollapsed ?? true,
  }
}

/**
 * The offset that tells the line where the browser draws the caret. A caret that a key has just moved
 * to the end of a wrapped line shares its offset with the start of the next line, so the character
 * before it tells the line. A line break before the caret means it is alone at the start of its line.
 * A selection that runs backward grows at its other end instead, so its focus stays where it was.
 */
export function caretLineOffset(element: HTMLElement, atLineEnd: boolean): number {
  const { anchor, focus } = getSelectionEndpoints(element)
  if (!atLineEnd || focus === 0 || focus < anchor) return focus
  return nodeText(element)[focus - 1] === '\n' ? focus : focus - 1
}

/**
 * Whether the caret of an editor is on a text line that lies wholly between two viewport heights.
 * Hit tests at the two heights find the lines there, so the cost does not grow with the text, unlike
 * `caretLineRect`. Undefined when a line cannot be found, for example under a popup.
 *
 * `atLineEnd` says that a key has just moved the caret to the end of its line (`caretLineOffset`). A
 * text area follows it. A rich editor compares the position of the caret itself, so at the end of a
 * wrapped line it reports the next line.
 */
export function caretLineIsBetween(
  element: HTMLElement,
  top: number,
  bottom: number,
  atLineEnd = false,
): boolean | undefined {
  const document = element.ownerDocument
  if (!('caretPositionFromPoint' in document)) return undefined
  const bounds = element.getBoundingClientRect()
  const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
  if (!(lineHeight > 0)) return undefined
  /** The caret against a position in the text: negative before it, zero at it, positive after it. */
  const caretFrom = (position: CaretPosition | null): number | undefined => {
    if (position === null) return undefined
    if (element instanceof HTMLTextAreaElement)
      return position.offsetNode === element ? caretLineOffset(element, atLineEnd) - position.offset : undefined
    const focus = document.getSelection()
    if (!focus?.focusNode || !element.contains(focus.focusNode) || !element.contains(position.offsetNode))
      return undefined
    const boundary = document.createRange()
    boundary.setStart(position.offsetNode, position.offset)
    return boundary.comparePoint(focus.focusNode, focus.focusOffset)
  }
  /**
   * The caret against the line at a height, by the earlier of the positions at its two edges. That is
   * the line start in left-to-right text and in a line that is right-to-left throughout. A line of
   * mixed direction can start elsewhere, which these two hits do not show.
   */
  const caretFromLineAt = (y: number): number | undefined => {
    const left = caretFrom(document.caretPositionFromPoint(bounds.left + 1, y))
    const right = caretFrom(document.caretPositionFromPoint(bounds.right - 1, y))
    return left === undefined || right === undefined ? undefined : Math.max(left, right)
  }
  if (bounds.top >= bottom || bounds.bottom <= top) return false
  if (bounds.bottom > bottom + 1) {
    // The caret must come before the line that crosses the lower height.
    const order = caretFromLineAt(bottom + 0.5)
    if (order === undefined) return undefined
    if (order >= 0) return false
  }
  if (bounds.top < top - 1) {
    // The caret must be on a line after the one that crosses the upper height.
    const next = top - 0.5 + lineHeight
    if (next >= bounds.bottom) return false
    const order = caretFromLineAt(next)
    if (order === undefined) return undefined
    if (order < 0) return false
  }
  return true
}

/** Find a character on the adjacent visual line, or on the entry line of another node. */
export function visualLineCursor(
  text: string,
  { position, orderedText, singleLine }: LineGeometry,
  cursor: number,
  direction: 'up' | 'down',
  preferredLeft: number,
  entering = false,
): number | undefined {
  if (text.length === 0) return undefined
  // Find the first character satisfying a monotonic condition, in UTF-16 offsets. Normalize the
  // final result to a grapheme boundary, so emoji are never split by a motion.
  const lowerBound = (predicate: (offset: number) => boolean, low = 0, high = text.length): number => {
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (predicate(middle)) high = middle
      else low = middle + 1
    }
    return low
  }
  let lineStart = 0
  let lineEnd = text.length
  if (singleLine?.text === text) {
    if (!entering) return undefined
    if (singleLine.firstLeft !== undefined && preferredLeft <= singleLine.firstLeft) return 0
    // Matching columns often have the same offset. Verify it and the preceding offset:
    // the earliest tie is always the start of a whole character, even with zero-width glyphs.
    if (
      orderedText === text &&
      cursor > 0 &&
      cursor < text.length &&
      position(cursor).left === preferredLeft &&
      position(cursor - 1).left < preferredLeft
    ) {
      return cursor
    }
  } else {
    let target: number
    if (entering) target = direction === 'down' ? 0 : characterStart(text, text.length - 1)
    else {
      const currentTop = position(cursor).top
      if (direction === 'down') {
        target = lowerBound((offset) => position(offset).top > currentTop + 1)
        if (target === text.length) return undefined
      } else {
        const start = lowerBound((offset) => position(offset).top >= currentTop - 1)
        if (start === 0) return undefined
        target = characterStart(text, start - 1)
      }
    }
    const targetTop = position(target).top
    lineStart = lowerBound((offset) => position(offset).top >= targetTop - 1)
    lineEnd = lowerBound((offset) => position(offset).top > targetTop + 1)
  }
  if (orderedText === text && lineStart < lineEnd) {
    // Compare the two neighbors of the goal, preferring the earliest offset on ties.
    if (position(lineStart).left >= preferredLeft) return lineStart
    const right = lowerBound((offset) => position(offset).left >= preferredLeft, lineStart + 1, lineEnd)
    const left = position(right - 1).left
    if (right < lineEnd && position(right).left - preferredLeft < preferredLeft - left) return right
    return lowerBound((offset) => position(offset).left >= left, lineStart, right - 1)
  }

  // Logical offsets remain ordered by line, but bidi runs can reverse their x coordinates.
  // Inspect only the destination line to choose the nearest whole character in either direction.
  let nearest = lineStart
  let distance = Infinity
  const boundaries = characterBoundaries(text)
  for (let index = characterIndexAtOffset(boundaries, lineStart); index < boundaries.length; index += 1) {
    const offset = boundaries[index]!
    if (offset < lineStart) continue
    if (offset >= lineEnd) break
    const candidateDistance = Math.abs(position(offset).left - preferredLeft)
    if (candidateDistance === 0) return offset
    if (candidateDistance < distance) {
      nearest = offset
      distance = candidateDistance
    }
  }
  return nearest
}

/** Measure a UTF-16 text offset without disturbing the live selection. */
export function expressionPosition(
  element: HTMLElement,
  offset: number,
): { left: number; top: number; rowTop: number } {
  const rect = element.getBoundingClientRect()
  const row = element.closest('.node-row') ?? element
  const { top: rowTop, bottom: top } = row.getBoundingClientRect()
  if (element instanceof HTMLTextAreaElement) {
    const mirror = document.createElement('div')
    const style = getComputedStyle(element)
    copyEditorMetrics(style, mirror)
    Object.assign(mirror.style, {
      position: 'fixed',
      visibility: 'hidden',
      whiteSpace: 'pre-wrap',
      width: `${rect.width}px`,
      left: `${rect.left}px`,
      top: `${rect.top}px`,
    })
    mirror.textContent = element.value.slice(0, offset)
    const marker = document.createElement('span')
    marker.textContent = '\u200b'
    mirror.append(marker, element.value.slice(offset))
    document.body.append(mirror)
    const left = marker.getBoundingClientRect().left - element.scrollLeft
    mirror.remove()
    return { left, top, rowTop }
  }
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let remaining = offset
  let text = walker.nextNode()
  while (text !== null) {
    const length = text.textContent?.length ?? 0
    if (remaining <= length) {
      const range = document.createRange()
      range.setStart(text, remaining)
      range.collapse(true)
      return { left: range.getBoundingClientRect().left, top, rowTop }
    }
    remaining -= length
    text = walker.nextNode()
  }
  return { left: rect.left, top, rowTop }
}
import { normalCaretTarget } from './link-caret'

export function nodeTextLength(input: HTMLElement): number {
  return nodeText(input).length
}

export function nodeText(input: HTMLElement): string {
  return input instanceof HTMLTextAreaElement ? input.value : (input.textContent ?? '')
}

/**
 * The Normal caret is a collapsed position or a one-character block; anything wider is a deliberate
 * selection (Cmd+A or a pointer drag) that caret normalization must not overwrite.
 */
export function hasMultiCharacterSelection(input: HTMLElement): boolean {
  const selection = getSelectionRange(input)
  if (selection.start === selection.end) return false
  const text = nodeText(input)
  return (
    selection.start !== characterStart(text, selection.start) ||
    selection.end !== moveCharacterOffset(text, selection.start, 1)
  )
}

export function richTextHtml(node: TreeNode): string {
  const { text } = node
  const parts: string[] = []
  let position = 0
  for (const link of nodeLinks(node)) {
    if (link.start > position) parts.push(escapeHtml(text.slice(position, link.start)))
    parts.push(
      `<a href="${escapeHtml(link.url)}" rel="noreferrer" target="_blank">${escapeHtml(text.slice(link.start, link.end))}</a>`,
    )
    position = link.end
  }
  parts.push(escapeHtml(text.slice(position)))
  return parts.join('')
}

/** Preserve native edits and their live text nodes when the projection already matches. */
export function syncRichTextHtml(element: HTMLElement, html: string): void {
  if (element.innerHTML !== html) element.innerHTML = html
}

export function readEditableContent(element: HTMLElement): { text: string; links: LinkRange[] } {
  const links: LinkRange[] = []
  let text = ''
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent ?? ''
      return
    }
    if (node instanceof HTMLAnchorElement) {
      const start = text.length
      const value = node.textContent ?? ''
      text += value
      links.push({ start, end: start + value.length, url: node.getAttribute('href') ?? node.href })
      return
    }
    node.childNodes.forEach(walk)
  }
  element.childNodes.forEach(walk)
  return { text, links }
}

export function getCaret(element: HTMLElement): number {
  if (element instanceof HTMLTextAreaElement) return element.selectionStart ?? 0
  const selection = globalThis.getSelection()
  if (selection === null || selection.rangeCount === 0) return 0
  const range = selection.getRangeAt(0)
  return textOffsetAtBoundary(element, range.startContainer, range.startOffset)
}

/** Read a boundary's UTF-16 text offset without changing the live selection. */
function textOffsetAtBoundary(element: HTMLElement, container: Node, boundaryOffset: number): number {
  if (!element.contains(container)) return 0
  // A native prefix read is cheaper than walking many inline siblings in JavaScript.
  // Keep it for fragmented notes, except at the first run where there is no prefix.
  if (container !== element.firstChild && element.childNodes.length > 16) {
    const prefix = element.ownerDocument.createRange()
    prefix.selectNodeContents(element)
    prefix.setEnd(container, boundaryOffset)
    return prefix.toString().length
  }

  // Each live Range stays attached until collection, making later row removal more expensive.
  // The native offset counts UTF-16 units in text nodes and children in elements.
  let offset = container.nodeType === Node.TEXT_NODE ? boundaryOffset : 0
  if (container.nodeType === Node.ELEMENT_NODE) {
    const children = container.childNodes
    for (let index = 0; index < boundaryOffset; index += 1) offset += children[index]?.textContent?.length ?? 0
  }
  for (let current: Node | null = container; current !== null && current !== element; current = current.parentNode) {
    for (let sibling = current.previousSibling; sibling !== null; sibling = sibling.previousSibling) {
      if (sibling.nodeType !== Node.COMMENT_NODE) offset += sibling.textContent?.length ?? 0
    }
  }
  return offset
}

export function getSelectionRange(element: HTMLElement): { start: number; end: number } {
  if (element instanceof HTMLTextAreaElement) {
    return { start: element.selectionStart ?? 0, end: element.selectionEnd ?? 0 }
  }
  const selection = globalThis.getSelection()
  if (selection === null || selection.rangeCount === 0) {
    const cursor = getCaret(element)
    return { start: cursor, end: cursor }
  }
  const range = selection.getRangeAt(0)
  const start = textOffsetAtBoundary(element, range.startContainer, range.startOffset)
  if (range.collapsed) return { start, end: start }
  const end = textOffsetAtBoundary(element, range.endContainer, range.endOffset)
  return { start: Math.min(start, end), end: Math.max(start, end) }
}

export function getSelectionEndpoints(element: HTMLElement): { anchor: number; focus: number } {
  if (element instanceof HTMLTextAreaElement) {
    return element.selectionDirection === 'backward'
      ? { anchor: element.selectionEnd, focus: element.selectionStart }
      : { anchor: element.selectionStart, focus: element.selectionEnd }
  }
  const selection = globalThis.getSelection()
  if (!selection?.anchorNode || !selection.focusNode) return { anchor: 0, focus: 0 }
  return {
    anchor: textOffsetAtBoundary(element, selection.anchorNode, selection.anchorOffset),
    focus: textOffsetAtBoundary(element, selection.focusNode, selection.focusOffset),
  }
}

/** Return a new caret only for a press outside the current editor selection (§13.2). */
export function contextMenuCaret(
  element: HTMLElement,
  x: number,
  y: number,
  selection: { start: number; end: number } | undefined,
): number | undefined {
  const position = element.ownerDocument.caretPositionFromPoint?.(x, y)
  if (!position || !element.contains(position.offsetNode)) return undefined
  const offset =
    element instanceof HTMLTextAreaElement
      ? position.offset
      : textOffsetAtBoundary(element, position.offsetNode, position.offset)
  if (!selection || offset < selection.start || offset > selection.end) return offset
  if (selection.start === selection.end) return undefined

  // Both sides of a selection edge can share one insertion offset. Resolve only those
  // ambiguous hits by the character under the pointer.
  if (offset === selection.start || offset === selection.end) {
    const cell = textCellAtPoint(element, x, y)
    if (cell < selection.start || cell >= selection.end) return offset
  }
  return undefined
}

/** The text area offset nearest a viewport point, or undefined when the point hits other content. */
export function textAreaOffsetAtPoint(element: HTMLTextAreaElement, x: number, y: number): number | undefined {
  const document = element.ownerDocument
  const position = 'caretPositionFromPoint' in document ? document.caretPositionFromPoint(x, y) : null
  return position?.offsetNode === element ? position.offset : undefined
}

/** Whether the live selection lies within one editor, so commands read the range it shows. */
export function isSelectionWithin(element: HTMLElement): boolean {
  if (element instanceof HTMLTextAreaElement) return true
  const selection = element.ownerDocument.getSelection()
  const anchor = selection?.anchorNode
  const focus = selection?.focusNode
  return anchor instanceof Node && focus instanceof Node && element.contains(anchor) && element.contains(focus)
}

/** A boundary's text offset in an editor, clamped to its start or end when the boundary is outside it. */
function clampedOffsetAtBoundary(element: HTMLElement, container: Node, boundaryOffset: number): number {
  const contents = element.ownerDocument.createRange()
  contents.selectNodeContents(element)
  const side = contents.comparePoint(container, boundaryOffset)
  if (side < 0) return 0
  if (side > 0) return nodeTextLength(element)
  return textOffsetAtBoundary(element, container, boundaryOffset)
}

/**
 * The selection endpoints a released pointer gesture left, within the pressed editor. A rich field
 * that is not editable, as while a save failure locks editing, lets a drag leave it, so an end
 * outside it is clamped to its nearer edge. A macOS text area reports no selection direction, so
 * the release decides it: a press selects backward when it is released before the pressed offset,
 * which also keeps a multi-click without movement forward, as in Vim; a Shift press extends to the
 * end under the released pointer. A release beside the text area is measured at its nearest point
 * inside it.
 */
export function getPointerSelectionEndpoints(
  element: HTMLElement,
  release: { x: number; y: number; pressOffset: number | undefined; extending: boolean },
): { anchor: number; focus: number } {
  if (!(element instanceof HTMLTextAreaElement)) {
    const selection = element.ownerDocument.getSelection()
    if (!selection?.anchorNode || !selection.focusNode) return { anchor: 0, focus: 0 }
    return {
      anchor: clampedOffsetAtBoundary(element, selection.anchorNode, selection.anchorOffset),
      focus: clampedOffsetAtBoundary(element, selection.focusNode, selection.focusOffset),
    }
  }
  if (element.selectionDirection !== 'none') return getSelectionEndpoints(element)
  const { selectionStart: start, selectionEnd: end } = element
  if (start === end) return { anchor: start, focus: end }

  const bounds = element.getBoundingClientRect()
  const inside = (value: number, low: number, high: number): number => Math.min(Math.max(value, low + 1), high - 1)
  const released = textAreaOffsetAtPoint(
    element,
    inside(release.x, bounds.left, bounds.right),
    inside(release.y, bounds.top, bounds.bottom),
  )
  // A Shift press above or below the text area extends to that end of its text, wherever the pointer is horizontally.
  const extendsToStart = release.extending && release.y < bounds.top && start === 0
  const extendsToEnd = release.extending && release.y > bounds.bottom && end === element.value.length
  // When the hit test cannot reach the text area, the selection extends toward the side the pointer left by.
  const focusAtStart =
    extendsToStart ||
    (!extendsToEnd &&
      (released === undefined
        ? release.y < bounds.top || (release.y <= bounds.bottom && release.x < bounds.left)
        : !release.extending && release.pressOffset !== undefined
          ? released < release.pressOffset
          : released === start))
  return focusAtStart ? { anchor: end, focus: start } : { anchor: start, focus: end }
}

/**
 * Capture a temporary focus return without owning when it runs. Editor selections use logical
 * offsets so decoration can replace text nodes. Broader native scopes preserve each caller's
 * existing support for controls and document selections; they do not change popup dismissal rules.
 */
export function captureFocusRestoration(
  element: Element | null = document.activeElement,
  scope: 'editor' | 'native' | 'native-with-input' = 'editor',
): () => void {
  if (!(element instanceof HTMLElement)) return () => undefined
  const editorSelection = element.matches('.node-input') ? getSelectionEndpoints(element) : undefined
  const selection = scope === 'editor' ? undefined : window.getSelection()
  const endpoints =
    selection?.anchorNode && selection.focusNode
      ? {
          anchor: selection.anchorNode,
          anchorOffset: selection.anchorOffset,
          focus: selection.focusNode,
          focusOffset: selection.focusOffset,
        }
      : undefined
  const controlSelection =
    scope !== 'editor' &&
    (element instanceof HTMLTextAreaElement || (scope === 'native-with-input' && element instanceof HTMLInputElement))
      ? { start: element.selectionStart, end: element.selectionEnd, direction: element.selectionDirection }
      : undefined

  return () => {
    if (!element.isConnected) return
    element.focus({ preventScroll: true })
    if (editorSelection !== undefined) setSelectionRange(element, editorSelection.anchor, editorSelection.focus)
    else if (
      (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) &&
      controlSelection?.start != null &&
      controlSelection.end != null
    )
      element.setSelectionRange(controlSelection.start, controlSelection.end, controlSelection.direction ?? undefined)
    else if (endpoints?.anchor.isConnected && endpoints.focus.isConnected)
      selection?.setBaseAndExtent(endpoints.anchor, endpoints.anchorOffset, endpoints.focus, endpoints.focusOffset)
  }
}

export function selectAll(element: HTMLElement): void {
  if (element instanceof HTMLTextAreaElement) {
    element.select()
    return
  }
  const selection = globalThis.getSelection()
  if (selection === null) return
  const range = document.createRange()
  range.selectNodeContents(element)
  selection.removeAllRanges()
  selection.addRange(range)
}

export function collapseSelectionToAnchor(element: HTMLElement): void {
  if (element instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd, selectionDirection } = element
    if (selectionStart === selectionEnd) return
    const anchor = selectionDirection === 'backward' ? selectionEnd : selectionStart
    element.setSelectionRange(anchor, anchor)
    return
  }
  const selection = globalThis.getSelection()
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return
  if (selection.anchorNode === null) return
  selection.collapse(selection.anchorNode, selection.anchorOffset)
}

export function selectedLinkRange(): Range | undefined {
  const selection = globalThis.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return undefined
  const range = selection.getRangeAt(0)
  // Even the full label of a link lies inside its element boundaries. A selection confined
  // to one text node cannot cover an anchor by the boundary rule below.
  return range.commonAncestorContainer.nodeType === Node.TEXT_NODE ? undefined : range
}

export function updateSelectedLinks(element: HTMLElement): void {
  const links = element.querySelectorAll('a')
  if (links.length === 0) return
  const range = selectedLinkRange()
  if (!range?.intersectsNode(element)) {
    for (const link of links) if (link.classList.contains('link-selected')) link.classList.remove('link-selected')
    return
  }
  const linkRange = document.createRange()
  for (const link of links) {
    linkRange.selectNodeContents(link)
    link.classList.toggle(
      'link-selected',
      range.compareBoundaryPoints(Range.START_TO_START, linkRange) <= 0 &&
        range.compareBoundaryPoints(Range.END_TO_END, linkRange) >= 0,
    )
  }
}

let caretWrites = 0

/**
 * Counts the carets and selections that the application wrote. At a soft wrap Chromium paints a written
 * caret on the lower line, so a line that a press or a key had chosen before the write no longer holds.
 */
export function caretWriteCount(): number {
  return caretWrites
}

export function setCaret(element: HTMLElement, position: number): void {
  caretWrites += 1
  if (element instanceof HTMLTextAreaElement) {
    const clamped = Math.min(Math.max(position, 0), element.value.length)
    element.setSelectionRange(clamped, clamped)
    return
  }
  const selection = globalThis.getSelection()
  if (selection === null) return
  const range = document.createRange()
  range.setStart(...richBoundary(element, position))
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  markWrittenLinks(element)
}

/** Chromium can paint a written selection before it sends the event that otherwise updates the link marks. */
function markWrittenLinks(element: HTMLElement): void {
  if (element.ownerDocument.activeElement === element) updateSelectedLinks(element)
}

/** The DOM boundary of a UTF-16 text offset in a rich editor: the start of the text node holding it. */
function richBoundary(element: HTMLElement, position: number): [Node, number] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let remaining = position
  for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
    const length = current.textContent?.length ?? 0
    if (remaining < length) return [current, remaining]
    remaining -= length
  }
  return [element, element.childNodes.length]
}

export function setNormalCaret(element: HTMLElement, position: number): void {
  const target = normalCaretTarget(nodeText(element), position, hasAttachmentCharacter(element))
  if (target.kind === 'collapsed') {
    setCaret(element, target.position)
    return
  }
  // Focus, the commit pass and ResizeObserver can project the same block in one move.
  // Reuse only the exact forward block. A native selection can have the opposite direction.
  if (element instanceof HTMLTextAreaElement) {
    if (
      element.selectionStart === target.start &&
      element.selectionEnd === target.end &&
      element.selectionDirection === 'forward'
    )
      return
    element.setSelectionRange(target.start, target.end, 'forward')
  } else setRichRange(element, target.start, target.end, true)
}

/** Whether the element's row owns a terminal image character after its text. */
export function hasAttachmentCharacter(element: HTMLElement): boolean {
  return element.closest<HTMLElement>('.node-row, .current-parent')?.dataset.hasAttachment === 'true'
}

export function setSelectionRange(element: HTMLElement, anchor: number, focus: number): void {
  caretWrites += 1
  if (element instanceof HTMLTextAreaElement)
    element.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), anchor > focus ? 'backward' : 'forward')
  else setRichRange(element, anchor, focus, false)
  // Chromium can paint this selection before it sends the `selectionchange` event that otherwise updates the mark.
  if (element.ownerDocument.activeElement === element) markSelectedText(element)
}

/** Marks an editor whose selection is wider than the Normal block caret. The mark selects its paint rules. */
export function markSelectedText(input: HTMLElement): void {
  input.classList.toggle('node-input-text-selected', hasMultiCharacterSelection(input))
}

function setRichRange(element: HTMLElement, anchor: number, focus: number, normalBlock: boolean): void {
  const selection = globalThis.getSelection()
  if (selection === null) return
  const [anchorNode, anchorOffset] = richBoundary(element, anchor)
  const [focusNode, focusOffset] = richBoundary(element, focus)
  // Writing a shared selection can itself focus another editor. Preserve that transition.
  if (
    normalBlock &&
    element.ownerDocument.activeElement === element &&
    selection.anchorNode === anchorNode &&
    selection.anchorOffset === anchorOffset &&
    selection.focusNode === focusNode &&
    selection.focusOffset === focusOffset
  )
    return
  // One write: a native drag that is still extending must never see a collapsed caret in between,
  // because Chromium then turns the drag into a caret move.
  selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
  markWrittenLinks(element)
}

export function isCollapsedSelection(): boolean {
  const selection = globalThis.getSelection()
  return selection === null || selection.isCollapsed
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}
