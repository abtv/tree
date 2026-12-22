// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePopupNavigation } from './use-popup-navigation'

function Fixture({ enabled = true }: { enabled?: boolean }): React.JSX.Element {
  usePopupNavigation(enabled)
  return (
    <>
      <textarea aria-label="Editor" />
      <section data-popup-navigation="horizontal">
        <button>First</button>
        <button disabled>Disabled</button>
        <div hidden>
          <button>Hidden</button>
        </div>
        <button>Last</button>
        <input aria-label="Query" />
        <div contentEditable suppressContentEditableWarning aria-label="Rich input">
          Text
        </div>
      </section>
    </>
  )
}

beforeEach(() => {
  // jsdom has no layout. Model visibility, including a hidden ancestor.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.closest('[hidden]') === null ? [{}] : []) as unknown as DOMRectList
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// @requirement PRODUCT.md §20.2.29
it('moves between visible enabled actions without wrapping or activating them', () => {
  render(<Fixture />)
  const first = screen.getByText('First')
  const last = screen.getByText('Last')
  const activate = vi.fn()
  last.addEventListener('click', activate)
  first.focus()

  fireEvent.keyDown(first, { key: 'h' })

  expect(document.activeElement).toBe(first)

  fireEvent.keyDown(first, { key: 'l' })

  expect(document.activeElement).toBe(last)

  fireEvent.keyDown(last, { key: 'l' })

  expect(document.activeElement).toBe(last)

  fireEvent.keyDown(last, { key: 'h' })

  expect(document.activeElement).toBe(first)
  expect(activate).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §20.2.29
it('moves one action at a time from the middle of three and keeps the key from other shortcuts', () => {
  const heard = vi.fn()
  function Actions(): React.JSX.Element {
    usePopupNavigation(true)
    return (
      <section data-popup-navigation="horizontal" onKeyDown={heard}>
        <button>First</button>
        <button>Middle</button>
        <button>Last</button>
      </section>
    )
  }
  render(<Actions />)
  const middle = screen.getByText('Middle')
  middle.focus()

  fireEvent.keyDown(middle, { key: 'h' })

  expect(document.activeElement).toBe(screen.getByText('First'))

  middle.focus()
  fireEvent.keyDown(middle, { key: 'l' })

  expect(document.activeElement).toBe(screen.getByText('Last'))
  expect(heard).not.toHaveBeenCalled()
})

it('respects the current preference and removes handlers on unmount', () => {
  const { rerender, unmount } = render(<Fixture enabled={false} />)
  const first = screen.getByText('First')
  first.focus()

  expect(fireEvent.keyDown(first, { key: 'l' })).toBe(true)

  rerender(<Fixture />)

  expect(fireEvent.keyDown(first, { key: 'l' })).toBe(false)

  rerender(<Fixture enabled={false} />)

  expect(fireEvent.keyDown(screen.getByText('Last'), { key: 'h' })).toBe(true)

  rerender(<Fixture />)
  unmount()

  expect(fireEvent.keyDown(document, { key: 'h' })).toBe(true)
})

it.each([true, false])('leaves Escape in a dialog to its owner (Vim editing: %s)', (enabled) => {
  render(<Fixture enabled={enabled} />)
  const first = screen.getByText('First')
  first.focus()

  expect(fireEvent.keyDown(first, { key: 'Escape' })).toBe(true)
  expect(document.activeElement).toBe(first)
})

it('leaves text, composition, modified keys and existing keyboard controls alone', () => {
  render(<Fixture />)
  for (const target of [
    screen.getByLabelText('Editor'),
    screen.getByLabelText('Query'),
    screen.getByLabelText('Rich input'),
  ]) {
    target.focus()

    expect(fireEvent.keyDown(target, { key: 'h' })).toBe(true)
    expect(document.activeElement).toBe(target)
  }
  const first = screen.getByText('First')
  first.focus()

  for (const options of [
    { isComposing: true },
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { shiftKey: true },
  ]) {
    expect(fireEvent.keyDown(first, { key: 'l', ...options })).toBe(true)
  }
  for (const key of ['Enter', 'Tab', 'Escape', 'j', 'k', 'x']) expect(fireEvent.keyDown(first, { key })).toBe(true)
  expect(document.activeElement).toBe(first)
})

// @requirement PRODUCT.md §20.2.29
describe('activity message', () => {
  function Activity(props: {
    vimEnabled: boolean
    dismiss: () => void
    heard?: () => void
    above?: 'menu' | 'dialog' | undefined
  }): React.JSX.Element {
    usePopupNavigation(props.vimEnabled)
    return (
      <>
        <aside data-popup-navigation="horizontal" onKeyDown={props.heard}>
          <button data-popup-dismiss onClick={props.dismiss}>
            OK
          </button>
        </aside>
        {props.above === undefined ? null : (
          <div role={props.above} aria-modal={props.above === 'dialog' ? true : undefined} />
        )}
      </>
    )
  }

  // @requirement PRODUCT.md §20.2.29
  it.each([true, false])('dismisses only the focused activity with Escape (Vim editing: %s)', (vimEnabled) => {
    const dismiss = vi.fn()
    const heard = vi.fn()
    render(<Activity vimEnabled={vimEnabled} dismiss={dismiss} heard={heard} />)
    const ok = screen.getByText('OK')
    ok.focus()

    expect(fireEvent.keyDown(ok, { key: 'Escape' })).toBe(false)
    expect(dismiss).toHaveBeenCalledTimes(1)
    // The same key must not also reach another shortcut.
    expect(heard).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(document, { key: 'Escape' })).toBe(true)
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  // @requirement PRODUCT.md §20.2.29
  it.each(['menu', 'dialog'] as const)('leaves Escape to an open %s and dismisses after it closes', (above) => {
    const dismiss = vi.fn()
    const { rerender } = render(<Activity vimEnabled={false} dismiss={dismiss} above={above} />)
    const ok = screen.getByText('OK')
    ok.focus()

    expect(fireEvent.keyDown(ok, { key: 'Escape' })).toBe(true)
    expect(dismiss).not.toHaveBeenCalled()

    rerender(<Activity vimEnabled={false} dismiss={dismiss} />)
    fireEvent.keyDown(ok, { key: 'Escape' })

    expect(dismiss).toHaveBeenCalledOnce()
  })
})
