import { expect, it } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'
import './test/block-native-history'

const node = (index = 1) => page.getByRole('textbox', { name: 'Node ' + index, exact: true })
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const popup = () => document.querySelector('.emoji-popup')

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

// @requirement PRODUCT.md §20.12
it.each([false, true])('keeps dates and natural language literal (Vim %s)', async (vimEnabled) => {
  const { container } = await renderApp({ vimEnabled, document: { roots: [{ id: 'n', text: '', children: [] }] } })
  const input = await editorAt(container, 1)
  if (vimEnabled) await userEvent.keyboard('i')

  for (const text of ['today', 'next Friday', '2026-10-14', '2026-02-31', '2026-10-1']) {
    await userEvent.keyboard(text)

    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(input).toHaveFocus()
    expect(input).toBeInstanceOf(HTMLTextAreaElement)
    expect(nodeText(input).endsWith(text)).toBe(true)
    await userEvent.keyboard(' ')
  }

  await userEvent.keyboard('tomorrow{Enter}')

  await expect.element(node(2)).toHaveFocus()
  expect(nodeText(input).endsWith('tomorrow')).toBe(true)
})
