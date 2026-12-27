// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import './test/setup'
import { createActiveLineHighlight } from './active-line-highlight'
import * as editorDom from './editor-dom'

const rect = (top: number, height = 16): DOMRect => new DOMRect(100, top, 200, height)
let dispose: (() => void) | undefined
let rangeRects: DOMRect[]
let observed: HTMLElement[]
let disconnected: number
let frameCallback: FrameRequestCallback | undefined

beforeEach(() => {
  observed = []
  disconnected = 0
  rangeRects = [rect(122)]
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value: () => rangeRects,
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(element: HTMLElement) {
        observed.push(element)
      }
      disconnect() {
        disconnected++
      }
    },
  )
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      frameCallback = callback
      return 1
    }),
  )
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  dispose?.()
  dispose = undefined
  frameCallback = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A node row with its editor, or with `synthetic`, a read-only Archive heading, which has no caret. */
function fixture(synthetic = false) {
  const root = document.createElement('main')
  root.className = 'tree-app vim-state-normal'
  const row = document.createElement('div')
  row.className = synthetic ? 'current-parent' : 'node-row'
  const input = document.createElement('div')
  input.className = synthetic ? 'node-text read-only-node current-parent-input' : 'node-input'
  input.tabIndex = 0
  input.textContent = 'First line second line third line'
  input.style.lineHeight = '20px'
  vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(rect(100, 60))
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(rect(100, 65))
  row.append(input)
  root.append(row)
  document.body.append(root)
  const range = document.createRange()
  range.setStart(input.firstChild!, 6)
  range.setEnd(input.firstChild!, 7)
  document.getSelection()!.removeAllRanges()
  document.getSelection()!.addRange(range)
  input.focus()
  const owner = createActiveLineHighlight()
  dispose = owner.mount(() => root)
  return { root, row, input, owner }
}

it('projects one text line without moving native focus or selection and observes only the current input', () => {
  const { row, input, owner } = fixture()
  const before = document.getSelection()!.toString()

  expect(row.style.getPropertyValue('--active-line-top')).toBe('20px')
  expect(row.style.getPropertyValue('--active-line-height')).toBe('20px')
  expect(input).toHaveFocus()
  expect(document.getSelection()!.toString()).toBe(before)

  for (let index = 0; index < 100; index++) owner.update()

  expect(observed).toEqual([input])
  expect(disconnected).toBe(1)

  const button = document.createElement('button')
  document.body.append(button)
  button.focus()

  expect(row).not.toHaveAttribute('data-active-line')
  expect(row.style.getPropertyValue('--active-line-top')).toBe('')
  expect(disconnected).toBe(2)
})

it('removes the active line when a button in that row receives focus', () => {
  const { row, input } = fixture()
  const button = document.createElement('button')
  row.append(button)

  button.focus()

  expect(row).not.toHaveAttribute('data-active-line')

  input.focus()

  expect(row).toHaveAttribute('data-active-line')
})

// @requirement PRODUCT.md §27.6.1
it('follows the display line that an Archive row names, without a selection, and releases image feedback', () => {
  const { row, input, owner } = fixture(true)
  document.getSelection()!.removeAllRanges()
  const line = vi.spyOn(editorDom, 'caretLineRect').mockReturnValue(rect(142))
  input.dataset.readOnlyLine = '25'

  owner.update()

  expect(line).toHaveBeenLastCalledWith(input, 25)
  expect(row.style.getPropertyValue('--active-line-top')).toBe('40px')

  line.mockReturnValue(rect(102))
  input.dataset.readOnlyLine = '3'
  owner.update()

  expect(line).toHaveBeenLastCalledWith(input, 3)
  expect(row.style.getPropertyValue('--active-line-top')).toBe('0px')

  input.classList.add('node-input-image-caret')
  owner.update()

  expect(row).not.toHaveAttribute('data-active-line')
  expect(row.style.getPropertyValue('--active-line-height')).toBe('')
})

it('coalesces pending layout work and removes listeners, observers and decoration on cleanup', () => {
  const { row } = fixture()

  window.dispatchEvent(new Event('resize'))
  window.dispatchEvent(new Event('resize'))

  expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
  expect(frameCallback).toBeDefined()

  dispose!()
  dispose = undefined
  window.dispatchEvent(new Event('resize'))

  expect(cancelAnimationFrame).toHaveBeenCalledWith(1)
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
  expect(row).not.toHaveAttribute('data-active-line')
  expect(disconnected).toBe(2)
})

// @requirement PRODUCT.md §2.1
it.each([
  ['an arrow key', 'insert', { key: 'ArrowLeft' }],
  ['Ctrl+N', 'insert', { key: 'n', ctrlKey: true }],
  ['a Vim motion', 'normal', { key: '$' }],
  ['a Visual motion', 'visual', { key: 'j' }],
])('measures the line again before the frame that paints the caret moved by %s', (_, mode, init) => {
  const { root, row, input } = fixture()
  root.className = `tree-app vim-state-${mode}`
  expect(row.style.getPropertyValue('--active-line-top')).toBe('20px')

  input.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true }))
  // The browser moves the caret after the key event, and no selection event has arrived yet.
  rangeRects = [rect(142)]
  frameCallback!(0)

  expect(row.style.getPropertyValue('--active-line-top')).toBe('40px')
})

// A command writes the native selection forward and a drag can leave it backward, whichever end is active.
// @requirement PRODUCT.md §2.1
it.each([
  ['first', 'forward', 1, '0px'],
  ['last', 'forward', 6, '40px'],
  ['first', 'backward', 1, '0px'],
  ['last', 'backward', 6, '40px'],
] as const)('marks the line of the %s Visual character in a %s native selection', (_, direction, end, top) => {
  const { root, row, input, owner } = fixture()
  root.className = 'tree-app vim-state-visual'
  const text = input.firstChild!
  const [anchor, focus] = direction === 'forward' ? [1, 7] : [7, 1]
  document.getSelection()!.setBaseAndExtent(text, anchor, text, focus)
  rangeRects = [rect(102), rect(122), rect(142)]
  dispose!()

  dispose = owner.mount(
    () => root,
    () => end,
  )

  expect(row.style.getPropertyValue('--active-line-top')).toBe(top)
})

// @requirement PRODUCT.md §2.1
it('measures the line again before the frame that paints a caret placed by a primary press', () => {
  const { row, input } = fixture()

  input.dispatchEvent(new MouseEvent('pointerdown', { button: 2, bubbles: true }))
  expect(requestAnimationFrame).not.toHaveBeenCalled()

  input.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true }))
  rangeRects = [rect(142)]
  frameCallback!(0)

  expect(row.style.getPropertyValue('--active-line-top')).toBe('40px')
})

// On macOS the last four keys scroll and leave the caret in place.
it.each(['Shift', 'a', 'Home', 'End', 'PageUp', 'PageDown'])('requests no frame for %s in Insert', (key) => {
  const { root, input } = fixture()
  root.className = 'tree-app vim-state-insert'

  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))

  expect(requestAnimationFrame).not.toHaveBeenCalled()
})

it('keeps a text-height band when multiline text becomes single-line and clears missing geometry', () => {
  const { row, input, owner } = fixture()
  vi.mocked(input.getBoundingClientRect).mockReturnValue(rect(100, 20))

  owner.update()

  expect(row.style.getPropertyValue('--active-line-top')).toBe('0px')
  expect(row.style.getPropertyValue('--active-line-height')).toBe('20px')

  input.style.paddingBottom = '2px'
  vi.mocked(input.getBoundingClientRect).mockReturnValue(rect(100, 22))
  owner.update()

  expect(row.style.getPropertyValue('--active-line-height')).toBe('20px')

  vi.mocked(input.getBoundingClientRect).mockReturnValue(rect(100, 0))
  owner.update()

  expect(row).not.toHaveAttribute('data-active-line')

  input.style.paddingBottom = '0px'
  vi.mocked(input.getBoundingClientRect).mockReturnValue(rect(100, 60))
  rangeRects = []
  owner.update()

  expect(row.style.getPropertyValue('--active-line-height')).toBe('')
})

// @requirement PRODUCT.md §2.1
it('follows a delayed image, its outer frame and resize without retaining the image band on text', async () => {
  const { row, input, owner } = fixture()
  input.classList.add('node-input-image-caret')

  owner.update()

  expect(row).not.toHaveAttribute('data-active-line')
  expect(observed.at(-1)).toBe(row)

  const placeholder = document.createElement('span')
  placeholder.className = 'attachment-placeholder'
  vi.spyOn(placeholder, 'getBoundingClientRect').mockReturnValue(rect(136, 24))

  row.append(placeholder)
  await Promise.resolve()

  expect(row.style.getPropertyValue('--active-line-top')).toBe('36px')
  expect(row.style.getPropertyValue('--active-line-height')).toBe('24px')

  const button = document.createElement('button')
  button.className = 'attachment-button attachment-image-caret'
  button.style.outlineStyle = 'solid'
  button.style.outlineWidth = '2px'
  button.style.outlineOffset = '2px'
  const image = document.createElement('img')
  image.className = 'attachment-image'
  const imageBounds = vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(rect(136, 80))
  const buttonBounds = vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(rect(136, 80))
  button.append(image)

  // The image can finish loading without an App render. Its first frame must already include the outline.
  placeholder.replaceWith(button)
  await Promise.resolve()

  expect(row.style.getPropertyValue('--active-line-top')).toBe('32px')
  expect(row.style.getPropertyValue('--active-line-height')).toBe('88px')
  expect(observed.at(-1)).toBe(image)
  expect(input).toHaveFocus()

  imageBounds.mockReturnValue(rect(136, 120))
  buttonBounds.mockReturnValue(rect(136, 120))
  window.dispatchEvent(new Event('resize'))
  frameCallback!(0)

  expect(row.style.getPropertyValue('--active-line-height')).toBe('128px')

  button.replaceWith(document.createElement('p'))
  await Promise.resolve()

  expect(row).not.toHaveAttribute('data-active-line')

  row.append(button)
  await Promise.resolve()

  expect(row.style.getPropertyValue('--active-line-height')).toBe('128px')

  input.classList.remove('node-input-image-caret')
  owner.update()

  expect(row.style.getPropertyValue('--active-line-top')).toBe('20px')
  expect(row.style.getPropertyValue('--active-line-height')).toBe('20px')
  expect(observed.at(-1)).toBe(input)

  vi.mocked(input.getBoundingClientRect).mockClear()
  button.remove()
  await Promise.resolve()

  expect(input.getBoundingClientRect).not.toHaveBeenCalled()
})

it('projects a rich editor insertion point after the trailing BR without inserting DOM markers', () => {
  const { root, row, input, owner } = fixture()
  root.className = 'tree-app vim-state-insert'
  input.textContent = 'First\nSecond\n'
  const trailing = document.createElement('br')
  trailing.dataset.trailingLine = ''
  input.append(trailing)
  const range = document.createRange()
  range.selectNodeContents(input)
  range.collapse(false)
  document.getSelection()!.removeAllRanges()
  document.getSelection()!.addRange(range)
  rangeRects = []
  const before = input.innerHTML

  owner.update()

  expect(row.style.getPropertyValue('--active-line-top')).toBe('40px')
  expect(row.style.getPropertyValue('--active-line-height')).toBe('20px')
  expect(input.innerHTML).toBe(before)
  expect(document.getSelection()!.focusNode).toBe(input)
  expect(document.getSelection()!.focusOffset).toBe(2)
})

// @requirement PRODUCT.md §2.1
it('puts a rich-text caret at a wrap on the lower line unless a press or a line key left it on the upper one', () => {
  const { root, row, input, owner } = fixture()
  root.className = 'tree-app vim-state-insert'
  const text = input.firstChild!
  const selection = document.getSelection()!
  selection.collapse(text, 3)
  const before = selection.focusOffset
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value(this: Range) {
      return this.collapsed ? [new DOMRect(291, 102, 0, 16)] : [new DOMRect(100, 122, 9, 16)]
    },
  })

  const topAfter = (event: Event): string => {
    input.dispatchEvent(event)
    owner.update()
    return row.style.getPropertyValue('--active-line-top')
  }
  const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { ...init, bubbles: true })
  const press = (clientY: number, button = 0) => new MouseEvent('pointerdown', { button, clientY, bubbles: true })

  expect(topAfter(new InputEvent('input', { inputType: 'insertText' }))).toBe('20px')
  expect(selection.focusNode).toBe(text)
  expect(selection.focusOffset).toBe(before)

  expect(topAfter(press(110))).toBe('0px')
  expect(topAfter(press(130, 2))).toBe('0px')
  expect(topAfter(key({ key: 'Shift' }))).toBe('0px')
  expect(topAfter(key({ key: 'ArrowLeft' }))).toBe('20px')
  // `Cmd+Right` from the lower line would end on that line, so it cannot mean the upper one.
  expect(topAfter(key({ key: 'ArrowRight', metaKey: true }))).toBe('20px')
  expect(topAfter(key({ key: 'p', ctrlKey: true }))).toBe('0px')
  expect(topAfter(key({ key: 'ArrowRight', metaKey: true }))).toBe('0px')
  expect(topAfter(key({ key: 'ArrowLeft', metaKey: true }))).toBe('20px')
  expect(topAfter(press(110))).toBe('0px')
  expect(topAfter(new InputEvent('input', { inputType: 'insertText', data: ' ' }))).toBe('20px')
})

it('follows line keys that repeat before the next measurement', () => {
  const { root, row, input, owner } = fixture()
  root.className = 'tree-app vim-state-insert'
  document.getSelection()!.collapse(input.firstChild!, 3)
  let upper = 102
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value(this: Range) {
      return this.collapsed ? [new DOMRect(291, upper, 0, 16)] : [new DOMRect(100, upper + 20, 9, 16)]
    },
  })
  input.dispatchEvent(new MouseEvent('pointerdown', { button: 0, clientY: 110, bubbles: true }))
  owner.update()
  expect(row.style.getPropertyValue('--active-line-top')).toBe('0px')

  for (let step = 0; step < 2; step++)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }))
  upper = 142
  owner.update()

  expect(row.style.getPropertyValue('--active-line-top')).toBe('40px')
})
