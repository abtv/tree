// @editing-modes: both
import type { Locator } from '@playwright/test'
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setCursor,
  test,
} from './fixtures'

const textOf = (input: Locator) =>
  input.evaluate((element) => (element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? '')))

// `#`, `@` and `&` are ordinary text: no recognition, highlighting, completion catalog or case change.
// Literal Search of such text is covered by global-search.spec.ts, its filtering and input-method keys by
// GlobalSearchPopup.test.tsx, and keywords after `#` by keywords.test.ts. This spec keeps what needs the
// real editor: native typing and composition, and accepting completion with a click and Tab.
describeForEachEditingMode('Marker-like text', ({ mode }) => {
  // @requirement PRODUCT.md §20.2.4
  test('keeps the typed case after #, @ and & through composition and Replace', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'n', text: '', children: [] },
          { id: 'old', text: '#OldName @OldPerson &OldMeeting', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'n' },
    })
    const { window } = await launchTree(userDataDir)
    const input = window.getByRole('textbox', { name: 'Node 1', exact: true })
    const text = () => textOf(input)
    const popup = window.locator('.date-popup')
    if (mode === 'vim') {
      await window.keyboard.press('Escape')
      await window.keyboard.press('i')
    }
    await setCursor(input, 0)

    await window.keyboard.type('#Work @')
    const composition = await window.context().newCDPSession(window)
    await composition.send('Input.imeSetComposition', { text: 'A', selectionStart: 1, selectionEnd: 1 })
    await expect.poll(text).toBe('#Work @A')
    await composition.send('Input.insertText', { text: 'A' })
    await window.keyboard.type('nna &Meeting #ÄÖ')

    await expect.poll(text).toBe('#Work @Anna &Meeting #ÄÖ')
    await expect(input).toBeFocused()
    await expect(popup).toHaveCount(0)
    // Marker-like text adds no decoration, so an otherwise plain row keeps its plain editor.
    expect(await input.evaluate((element) => element instanceof HTMLTextAreaElement)).toBe(true)
    if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

    // Composition that ends inside marker-like text keeps its case and the caret after it.
    await setCursor(input, 3)
    await composition.send('Input.imeSetComposition', { text: 'Ü', selectionStart: 1, selectionEnd: 1 })
    await composition.send('Input.insertText', { text: 'Ü' })
    await composition.detach()
    await window.keyboard.type('Q')

    await expect.poll(text).toBe('#WoÜQrk @Anna &Meeting #ÄÖ')
    await expect(popup).toHaveCount(0)
    await expect
      .poll(() => textOf(window.getByRole('textbox', { name: 'Node 2', exact: true })))
      .toBe('#OldName @OldPerson &OldMeeting')

    if (mode === 'vim') {
      await window.keyboard.press('Escape')
      await setCursor(input, 1)
      await window.keyboard.press('R')
      await window.keyboard.type('Z')
      await window.keyboard.press('Backspace')
      await window.keyboard.type('XY')
      await window.keyboard.press('Escape')

      await expect.poll(text).toBe('#XYÜQrk @Anna &Meeting #ÄÖ')

      await window.keyboard.press('u')

      await expect.poll(text).toBe('#WoÜQrk @Anna &Meeting #ÄÖ')
    }
  })
})

// Vim Insert and standard editing share the completion bindings, and a click in the popup is not a pointer press in
// an editor. Their complementary acceptance flows run in agenda-completion.spec.ts, emoji-completion.spec.ts and
// keywords.spec.ts, so this case runs once, in Vim Insert, which also checks that the mode survives the acceptance.
test.describe('Marker-like text (one editing mode)', () => {
  // @requirement PRODUCT.md §20.9
  // @requirement PRODUCT.md §20.16.5
  test('offers date and keyword completion directly after # @ and &', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'n', text: 'Plan ', children: [] }], keywords: ['Tomorrow plan', 'Alex'] },
      location: { currentParentId: null, selectedNodeId: 'n' },
    })
    const { window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    const input = window.getByRole('textbox', { name: 'Node 1', exact: true })
    const text = () => textOf(input)
    await window.keyboard.press('Escape')
    await window.keyboard.press('i')
    await setCursor(input, 5)

    await window.keyboard.type('#tomo')
    const combined = window.getByRole('listbox', { name: 'Date and keyword suggestions' })
    await expect(combined).toBeVisible()
    await expect(combined.getByRole('option').first()).toContainText('2026-10-09')
    await expect(combined.getByRole('option').last()).toContainText('Tomorrow plan')
    await combined.getByRole('option').first().click()

    await expect.poll(text).toBe('Plan #2026-10-09')
    await expect(input).toBeFocused()
    await expect(input.locator('.date-future')).toHaveText('2026-10-09')
    await expect(combined).toHaveCount(0)

    await window.keyboard.type(' @al')
    const keywords = window.getByRole('listbox', { name: 'Keyword suggestions' })
    await expect(keywords.getByRole('option')).toHaveCount(1)
    await expect(keywords.getByRole('option')).toContainText('Alex')
    await window.keyboard.press('Tab')

    await expect.poll(text).toBe('Plan #2026-10-09 @Alex')
    await expect(input).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

    await window.keyboard.type(' &Alex')

    await expect.poll(text).toBe('Plan #2026-10-09 @Alex &Alex')
    await expect(window.locator('.date-popup')).toHaveCount(0)
    await expect(input.locator('.keyword-text')).toHaveText(['Alex', 'Alex'])
  })
})
