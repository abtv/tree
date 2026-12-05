// @editing-modes: vim
import {
  agendaDay,
  clickApplicationMenuItem,
  expect,
  launchTree,
  node,
  seedDocument,
  setAgendaToday,
  setCursor,
  test,
} from './fixtures'

// macOS text fields bind Ctrl+A and Ctrl+X natively, so the counters must keep that default out in the plain and
// the rich editor. Both variants share one launch; src/domain/vim-number.test.ts and editor-input-handlers.test.ts
// own the number formats, counts, repeat and history rules.
// @requirement PRODUCT.md §20.2.10
// @requirement PRODUCT.md §23.10
test(
  'changes numbers through real keys in plain and rich editors and leaves read-only Agenda day text unchanged',
  {
    tag: '@input',
  },
  async ({ userDataDir }) => {
    const url = 'https://example.com'
    const text = `2026-10-09 ${url} Count 9`
    seedDocument(userDataDir, {
      version: 8,
      document: {
        roots: [
          { id: 'tree', text: 'Tree origin', children: [] },
          { id: 'plain', text: 'Count 009', children: [] },
        ],
        agendaDays: [
          agendaDay('2026-10-09', [
            { id: 'counter', text, children: [], links: [{ start: 11, end: 11 + url.length, url }] },
          ]),
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'plain' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setAgendaToday(window)
    const plain = node(window, 2)
    await plain.focus()
    await setCursor(plain, 0)

    await window.keyboard.press('5')
    await window.keyboard.press('Control+a')

    await expect(plain).toHaveValue('Count 014')
    await expect(plain).toHaveJSProperty('selectionStart', 8)
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await window.keyboard.press('.')
    await expect(plain).toHaveValue('Count 019')
    await window.keyboard.press('Control+x')
    await expect(plain).toHaveValue('Count 018')
    await window.keyboard.press('u')
    await expect(plain).toHaveValue('Count 019')
    await window.keyboard.press('u')
    await expect(plain).toHaveValue('Count 014')
    await window.keyboard.press('Control+r')
    await expect(plain).toHaveValue('Count 019')

    await window.keyboard.press('$')
    await window.keyboard.press('l')
    await window.keyboard.press('Control+a')
    await expect(plain).toHaveValue('Count 020')

    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const rich = window.locator('[data-node-id="counter"] .node-input')
    await rich.click()
    await setCursor(rich, text.length - 1)

    await window.keyboard.press('Control+a')

    await expect(rich).toHaveText(text.slice(0, -1) + '10')
    await expect(rich.locator('a')).toHaveAttribute('href', url)
    await expect(rich).toBeFocused()

    await window.keyboard.press('Control+x')
    await expect(rich).toHaveText(text)
    await window.keyboard.press('k')
    const day = window.getByRole('textbox', { name: 'Fri Oct 9', exact: true })
    await expect(day).toBeFocused()
    const before = await day.textContent()
    await window.keyboard.press('Control+a')
    await expect(day).toHaveText(before!)
    await expect(rich).toHaveText(text)
  },
)
