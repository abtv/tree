// @vitest-environment jsdom

import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { LinkRange } from '../domain/document'
import { createAppHarness, settleApp } from './test/app-harness'

async function fixture(vimEnabled: boolean, prefix = 'Plan ', suffix = '', links?: LinkRange[]) {
  const notes = [
    { id: 'n', text: prefix + suffix, ...(links === undefined ? {} : { links }), children: [] },
    { id: 'other', text: 'Other', children: [] },
  ]
  const f = await createAppHarness({ vimEnabled, document: { roots: notes } })
  const editor = () => screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(editor())
  if (vimEnabled) await f.press(editor(), 'i')
  await f.focus(editor(), prefix.length)

  const edit = async (expression: string) =>
    f.input(editor(), prefix + expression + suffix, prefix.length + expression.length)
  const press = async (key: string, modifiers: KeyboardEventInit = {}) => f.press(editor(), key, modifiers)
  const popup = () => screen.queryByRole('listbox', { name: 'Emoji suggestions' })
  const assertText = (text: string) => {
    expect(f.node('n').text).toBe(text)
    const field = editor()
    expect(field instanceof HTMLTextAreaElement ? field.value : field.textContent).toBe(text)
    expect(field).toHaveFocus()
    expect(f.snapshot().document.roots.map((node) => node.id)).toEqual(['n', 'other'])
  }
  const acceptAndUndo = async (expression: string, replacement: string, key = 'Enter') => {
    await press(key)

    assertText(prefix + replacement + suffix)
    expect(f.selection(editor())).toEqual({
      start: prefix.length + replacement.length,
      end: prefix.length + replacement.length,
    })
    expect(popup()).toBeNull()
    if (vimEnabled) expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')

    await press('z', { metaKey: true })

    assertText(prefix + expression + suffix)
    expect(popup()).toBeNull()
  }
  return { ...f, editor, edit, press, popup, assertText, acceptAndUndo }
}

describe.each([false, true])('App completion (Vim %s)', (vimEnabled) => {
  // @requirement PRODUCT.md §20.12
  it('accepts an emoji and restores the literal expression', async () => {
    const f = await fixture(vimEnabled)

    await f.edit(':cat')

    expect(f.popup()).toHaveTextContent(':cat:')
    await f.acceptAndUndo(':cat', '🐱', 'Tab')
    expect(f.editor()).toBeInstanceOf(HTMLTextAreaElement)
  })

  // @requirement PRODUCT.md §20
  // @requirement PRODUCT.md §20.12
  it('dismisses on a blank press that keeps editor focus, but not on a press in the popup', async () => {
    const f = await fixture(vimEnabled)
    await f.edit(':cat')

    fireEvent.pointerDown(f.container.querySelector('.emoji-popup-footer')!, { button: 0 })

    expect(f.popup()).not.toBeNull()

    const blank = f.container.querySelector('.editor-shell')!
    fireEvent.pointerDown(blank, { button: 0 })
    const pressDefault = fireEvent.mouseDown(blank, { button: 0 })
    await settleApp()

    expect(f.popup()).toBeNull()
    expect(pressDefault).toBe(false)
    expect(f.editor()).toHaveFocus()
    if (vimEnabled) expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')
  })

  // @requirement PRODUCT.md §20.12
  it('completes after a link without disturbing the link or trailing text', async () => {
    const url = 'https://example.org'
    const f = await fixture(vimEnabled, url + ' ', ' end', [{ start: 0, end: url.length, url }])

    await f.edit(':rocket')

    expect(f.popup()).toHaveTextContent(':rocket:')
    await f.acceptAndUndo(':rocket', '🚀')
    expect(f.editor().querySelector('a')).toHaveTextContent(url)
  })
})
