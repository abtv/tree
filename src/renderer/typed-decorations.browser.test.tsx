import { afterEach, expect, it, vi } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'
import './test/block-native-history'

// Real Chromium editing and composition. The Electron cases keep the Find race,
// native shortcut routing, date and keyword presentation, and both editors' screenshots.
const node = (index = 1) => page.getByRole('textbox', { name: 'Node ' + index, exact: true })
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const popup = () => document.querySelector('.date-popup')

afterEach(() => {
  vi.useRealTimers()
})

// @requirement PRODUCT.md §20.2.4
it.each([false, true])(
  'keeps the typed case after #, @ and & through composition and Replace (Vim %s)',
  async (vimEnabled) => {
    const untouched = '#OldName @OldPerson &OldMeeting'
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [
          { id: 'n', text: '', children: [] },
          { id: 'old', text: untouched, children: [] },
        ],
      },
    })
    const input = await editorAt(container, 1)
    await expect.element(input).toHaveFocus()
    if (vimEnabled) await userEvent.keyboard('i{Escape}i')
    setCaret(input, 0)
    const session = cdp()
    const compose = (text: string) =>
      session.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 })
    const commit = (text: string) => session.send('Input.insertText', { text })

    await userEvent.keyboard('#Work @')
    await compose('A')

    expect(input).toHaveValue('#Work @A')

    await commit('A')
    await userEvent.keyboard('nna &Meeting #ÄÖ')

    expect(input).toHaveValue('#Work @Anna &Meeting #ÄÖ')
    expect(input).toHaveFocus()
    expect(input).toBeInstanceOf(HTMLTextAreaElement)
    expect(popup()).toBeNull()
    if (vimEnabled) expect(mode()).toBe('INSERT')

    setCaret(input, 3)
    await compose('Ü')
    await commit('Ü')
    await userEvent.keyboard('Q')

    expect(input).toHaveValue('#WoÜQrk @Anna &Meeting #ÄÖ')
    expect(popup()).toBeNull()
    expect(node(2).element()).toHaveValue(untouched)

    if (vimEnabled) {
      await userEvent.keyboard('{Escape}')
      setCaret(input, 1)
      await userEvent.keyboard('RZ{Backspace}XY{Escape}')

      expect(input).toHaveValue('#XYÜQrk @Anna &Meeting #ÄÖ')

      await userEvent.keyboard('u')

      expect(input).toHaveValue('#WoÜQrk @Anna &Meeting #ÄÖ')
    }
  },
)

// @requirement PRODUCT.md §20.9
// @requirement PRODUCT.md §20.16.5
it('offers date and keyword completion directly after # @ and &', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 8, 12))
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'n', text: 'Plan ', children: [] }], keywords: ['Tomorrow plan', 'Alex'] },
  })
  const first = await editorAt(container, 1)
  await expect.element(first).toHaveFocus()
  await userEvent.keyboard('i{Escape}i')
  setCaret(first, 5)
  const input = node()
  const text = () => nodeText(input.element() as HTMLElement)

  await userEvent.keyboard('#tomo')

  const combined = page.getByRole('listbox', { name: 'Date and keyword suggestions' })
  await expect.element(combined).toBeVisible()
  const choices = combined.getByRole('option')
  expect(choices.first().element()).toHaveTextContent('2026-10-09')
  expect(choices.last().element()).toHaveTextContent('Tomorrow plan')

  await choices.first().click()

  await expect.poll(text).toBe('Plan #2026-10-09')
  expect(input.element()).toHaveFocus()
  expect(input.element().querySelector('.date-future')).toHaveTextContent('2026-10-09')
  expect(combined.query()).toBeNull()

  await userEvent.keyboard(' @al')

  const keywords = page.getByRole('listbox', { name: 'Keyword suggestions' }).getByRole('option')
  expect(keywords.elements()).toHaveLength(1)
  expect(keywords.element()).toHaveTextContent('Alex')

  await userEvent.keyboard('{Tab}')

  expect(text()).toBe('Plan #2026-10-09 @Alex')
  expect(input.element()).toHaveFocus()
  expect(mode()).toBe('INSERT')

  await userEvent.keyboard(' &Alex')

  expect(text()).toBe('Plan #2026-10-09 @Alex &Alex')
  expect(popup()).toBeNull()
})

// @requirement PRODUCT.md §20.11
it.each([false, true])(
  'updates date styling while typing and keeps focus through undo and date removal (Vim %s)',
  async (vimEnabled) => {
    const { container } = await renderApp({
      vimEnabled,
      document: { roots: [{ id: 'n', text: 'Due ', children: [] }] },
    })
    const first = await editorAt(container, 1)
    await expect.element(first).toHaveFocus()
    if (vimEnabled) await userEvent.keyboard('i')
    await userEvent.click(first)
    if (vimEnabled) await userEvent.keyboard('{Escape}A')
    setCaret(first, 4)
    // Re-read the editor after the date turns a textarea into a rich editor.
    const editor = () => node().element() as HTMLElement
    const date = () => editor().querySelector('.date-text')

    await userEvent.keyboard('2026-10-14')

    expect(nodeText(editor())).toBe('Due 2026-10-14')
    expect(editor()).toHaveFocus()
    expect(date()).toHaveTextContent('2026-10-14')

    await userEvent.keyboard('!')

    expect(nodeText(editor())).toBe('Due 2026-10-14!')

    await userEvent.keyboard('{Backspace}{Backspace}')

    expect(nodeText(editor())).toBe('Due 2026-10-1')
    expect(date()).toBeNull()
    expect(editor()).toHaveFocus()

    await userEvent.keyboard('4')

    expect(date()).toHaveTextContent('2026-10-14')

    await userEvent.keyboard('{Meta>}a{/Meta}Plain text')

    expect(nodeText(editor())).toBe('Plain text')
    expect(editor()).toHaveFocus()
    expect(date()).toBeNull()

    await userEvent.keyboard('{Meta>}z{/Meta}')

    expect(date()).toHaveTextContent('2026-10-14')
    expect(editor()).toHaveFocus()
  },
)
