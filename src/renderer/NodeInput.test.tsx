// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import './test/setup'
import { NodeInput, type NodeInputBindings } from './NodeInput'
import { getSelectionRange, setSelectionRange } from './editor-dom'
import { recognizeHttpLinks } from '../domain/document-links'

afterEach(cleanup)

const noop = (): void => undefined
const bindings: NodeInputBindings = {
  selectedAll: false,
  disabled: false,
  readReplaceDraft: () => undefined,
  inputRef: noop,
  onBlur: noop,
  onTextChange: noop,
  onContentInput: noop,
  onContentChange: noop,
  onCompositionStart: noop,
  onCompositionEnd: noop,
  onCut: noop,
  onContextMenu: noop,
  onClick: noop,
  onFocus: noop,
  onKeyDown: noop,
  onMouseDown: noop,
  onMouseUp: noop,
  onPaste: noop,
  onSelect: noop,
}

const node = (text: string) => ({ id: 'n', text, links: [...recognizeHttpLinks(text)], children: [] })

describe('native rich editing', () => {
  it('preserves native text nodes when the edited DOM already matches the next projection', () => {
    const { rerender } = render(view('due https://ab note'))
    const input = screen.getByLabelText('Node 1')
    input.focus()
    const link = input.querySelector('a')!
    const tail = input.lastChild!
    tail.textContent += 'x'
    setSelectionRange(input, 20, 20)

    rerender(view('due https://ab notex'))

    expect(input.querySelector('a')).toBe(link)
    expect(input.lastChild).toBe(tail)
    expect(input.textContent).toBe('due https://ab notex')

    rerender(view('due https://ab note'))

    expect(input.textContent).toBe('due https://ab note')
    expect(document.activeElement).toBe(input)
  })

  it.each(['plain text', 'due https://ab'])('projects a live Replace draft on rerender of %s', (original) => {
    const value = node(original)
    const field = (draft?: string) => (
      <NodeInput {...bindings} node={value} label="Node 1" readReplaceDraft={() => draft} />
    )
    const { rerender } = render(field())
    const input = screen.getByLabelText('Node 1')
    const text = () => (input instanceof HTMLTextAreaElement ? input.value : input.textContent)

    rerender(field('<X>' + original.slice(3)))
    expect(text()).toBe('<X>' + original.slice(3))
    expect(input.childElementCount).toBe(0)

    rerender(field())
    expect(text()).toBe(original)
  })

  it('keeps the same focused rich field, focusable and not editable, while editing is locked', () => {
    const value = node('https://ab Review the details')
    const field = (disabled: boolean) => <NodeInput {...bindings} node={value} label="Node 1" disabled={disabled} />
    const { rerender } = render(field(false))
    const input = screen.getByLabelText('Node 1')

    expect(input.getAttribute('contenteditable')).toBe('true')
    expect(input.hasAttribute('tabindex')).toBe(false)

    input.focus()

    rerender(field(true))

    expect(screen.getByLabelText('Node 1')).toBe(input)
    expect(document.activeElement).toBe(input)
    expect(input.getAttribute('contenteditable')).toBe('false')
    expect(input.tabIndex).toBe(0)
    expect(input.textContent).toBe(value.text)

    rerender(field(false))

    expect(document.activeElement).toBe(input)
    expect(input.getAttribute('contenteditable')).toBe('true')
    expect(input.hasAttribute('tabindex')).toBe(false)
  })

  it('locks a plain textarea as read-only', () => {
    const field = (disabled: boolean) => (
      <NodeInput {...bindings} node={node('Plain text')} label="Node 1" disabled={disabled} />
    )
    const { rerender } = render(field(false))
    const input = screen.getByLabelText('Node 1') as HTMLTextAreaElement

    expect(input.tagName).toBe('TEXTAREA')
    expect(input.readOnly).toBe(false)

    rerender(field(true))

    expect(input.readOnly).toBe(true)
  })

  it('disables spellcheck in both the plain and the rich field', () => {
    const { rerender } = render(view('Plain text'))
    const plain = screen.getByLabelText('Node 1')

    expect(plain.tagName).toBe('TEXTAREA')
    expect(plain).toHaveAttribute('spellcheck', 'false')

    rerender(view('due https://ab'))
    const rich = screen.getByLabelText('Node 1')

    expect(rich.tagName).not.toBe('TEXTAREA')
    expect(rich).toHaveAttribute('spellcheck', 'false')
  })

  // @requirement PRODUCT.md §20.2.6
  it('leaves an unchanged selection alone when a render re-attaches the focused field', () => {
    const { rerender } = render(view('Plain text'))
    const input = screen.getByLabelText('Node 1') as HTMLTextAreaElement
    input.focus()
    input.setSelectionRange(2, 5, 'backward')
    const write = vi.spyOn(input, 'setSelectionRange')

    rerender(view('Plain text'))

    // A native pointer drag in progress would restart from a rewritten anchor.
    expect(write).not.toHaveBeenCalled()
    expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([2, 5, 'backward'])
  })
})

function view(text: string): React.JSX.Element {
  const value = node(text)
  return <NodeInput {...bindings} node={value} label="Node 1" />
}

// @requirement PRODUCT.md §13
describe('links in a Tree input', () => {
  it('preserves rich text nodes and a backward selection on an unrelated render', () => {
    const { rerender } = render(view('abc https://ab'))
    const input = screen.getByLabelText('Node 1')
    input.focus()
    setSelectionRange(input, 3, 1)
    const text = input.firstChild

    rerender(view('abc https://ab'))

    expect(input.firstChild).toBe(text)
    expect(getSelectionRange(input)).toEqual({ start: 1, end: 3 })
    expect(window.getSelection()!.anchorOffset).toBe(3)
  })

  it('preserves a backward selection when a link changes', () => {
    const { rerender } = render(view('abc https://ab'))
    const input = screen.getByLabelText('Node 1')
    input.focus()
    setSelectionRange(input, 3, 1)

    rerender(view('abc https://cd'))

    expect(getSelectionRange(input)).toEqual({ start: 1, end: 3 })
    expect(window.getSelection()!.anchorOffset).toBe(3)
  })

  it('keeps the plain textarea for ordinary text', () => {
    render(view('ordinary plain text'))

    expect(screen.getByLabelText('Node 1').tagName).toBe('TEXTAREA')
  })
  it.each(['2026-02-31', '2026-10-14'])('keeps %s in a plain textarea', (text) => {
    render(view(text))

    expect(screen.getByLabelText('Node 1')).toHaveValue(text)
  })
  it('does not steal focus when an unfocused textarea becomes rich', () => {
    const { rerender } = render(view('abc'))

    rerender(view('abc https://a'))

    expect(document.activeElement).toBe(document.body)
  })

  it('keeps the focused textarea until the new link can be projected after composition', () => {
    const { rerender } = render(view('due '))
    const input = screen.getByLabelText('Node 1')
    input.focus()
    fireEvent.compositionStart(input)

    rerender(view('due https://ab'))

    expect(screen.getByLabelText('Node 1')).toBe(input)
    expect(input).toBe(document.activeElement)

    fireEvent.compositionEnd(input)

    expect(screen.getByLabelText('Node 1').querySelector('a')?.textContent).toBe('https://ab')
  })

  it('freezes the markup during composition in a row that stayed rich after its token was removed', () => {
    const { rerender } = render(view('https://a'))
    const input = screen.getByLabelText('Node 1')

    fireEvent.compositionStart(input)
    rerender(view('https://ab x'))

    expect(screen.getByLabelText('Node 1').textContent).toBe('https://a')

    fireEvent.compositionEnd(input)

    expect(screen.getByLabelText('Node 1').textContent).toBe('https://ab x')
  })
  it('stays rich after the last link is removed, so a focused row is never swapped back', () => {
    const { rerender } = render(view('https://a'))

    expect(screen.getByLabelText('Node 1').tagName).toBe('DIV')

    rerender(view('ordinary text'))

    expect(screen.getByLabelText('Node 1').tagName).toBe('DIV')
  })
})
