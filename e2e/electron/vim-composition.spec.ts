// @editing-modes: vim
import type { Page } from '@playwright/test'
import { clickApplicationSubmenuItem, expect, launchTree, node, seedDocument, test } from './fixtures'

async function keys(window: Page, ...sequence: string[]): Promise<void> {
  for (const key of sequence) await window.keyboard.press(key)
}

// Synthetic composition events cover the guards in App.input-guards.test.tsx. These cases keep the real input
// method of Chromium (through CDP) on the Search field and on a Vim node editor.

// @requirement PRODUCT.md §20.14
test(
  'keeps Search safe through composition keys and the native clear button',
  { tag: '@input' },
  async ({ userDataDir }) => {
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = node(window, 1)
    const search = window.getByRole('searchbox', { name: 'Search query' })
    await expect(editor).toBeFocused()
    await keys(window, 'Meta+;')
    await expect(search).toBeFocused()
    const ime = await window.context().newCDPSession(window)
    await ime.send('Input.imeSetComposition', { text: '日', selectionStart: 1, selectionEnd: 1 })
    await expect(search).toHaveValue('日')

    await keys(window, 'Tab', 'Escape')

    await expect(search).toBeFocused()
    await expect(search).toHaveValue('日')
    await ime.send('Input.insertText', { text: '日本' })
    await expect(search).toHaveValue('日本')
    await ime.send('Input.imeSetComposition', { text: '語', selectionStart: 1, selectionEnd: 1 })
    await expect(search).toHaveValue('日本語')
    const field = (await search.boundingBox())!
    await window.mouse.click(field.x + field.width - 22, field.y + field.height / 2)
    await expect(search).toHaveValue('')
    await search.fill('#work')
    await expect(search).toHaveValue('#work')
    await keys(window, 'Escape')
    await expect(editor).toBeFocused()
    await ime.detach()
  },
)

// @requirement PRODUCT.md §20.2.27
test(
  'keeps the IME editor through a new Find match and restores focus on commit',
  { tag: ['@linux', '@input'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'first', text: 'begin 日本 end', children: [] },
          { id: 'second', text: 'alpha beta', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'first' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const find = window.getByRole('textbox', { name: 'Search', exact: true })
    const editor = node(window, 2)
    await keys(window, 'Meta+f')
    await find.fill('日本')
    await find.press('Enter')
    await expect(node(window, 1).locator('.search-match')).toHaveText('日本')
    await keys(window, 'j', '0', 'l', 'l')
    await expect(editor).toBeFocused()
    await expect(editor).toHaveJSProperty('selectionStart', 2)
    await expect(editor).toHaveJSProperty('selectionEnd', 3)
    const ime = await window.context().newCDPSession(window)

    await ime.send('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 })
    await expect(editor).toHaveJSProperty('tagName', 'TEXTAREA')
    await expect(editor).toHaveValue('al日本ha beta')
    await expect(editor).toBeFocused()
    await ime.send('Input.imeSetComposition', { text: '日本語', selectionStart: 3, selectionEnd: 3 })
    await ime.send('Input.insertText', { text: '日本語' })

    await expect(editor).toHaveText('al日本語ha beta')
    await expect(editor.locator('.search-match')).toHaveText('日本')
    await expect(editor).toBeFocused()
    // After the commit the decorated editor takes Normal keys again.
    await keys(window, 'Escape', '0', 'x')
    await expect(editor).toHaveText('l日本語ha beta')
    await keys(window, 'Meta+;')
    await expect(window.getByRole('searchbox', { name: 'Search query' })).toBeFocused()
    await ime.detach()
  },
)

// @requirement PRODUCT.md §20.2.27
test(
  'keeps a newer rich-editor caret after a composition and an unrelated renderer update',
  { tag: '@input' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: '2026-10-08 alpha', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = window.locator('[data-node-id="one"] .node-input')
    await expect(editor).toBeFocused()
    await keys(window, 'A')
    const ime = await window.context().newCDPSession(window)
    await ime.send('Input.imeSetComposition', { text: '日本語', selectionStart: 3, selectionEnd: 3 })
    await expect(editor).toHaveText('2026-10-08 alpha日本語')
    await ime.send('Input.insertText', { text: '日本語' })

    await keys(window, 'ArrowLeft', 'ArrowLeft')
    await clickApplicationSubmenuItem(app, { menu: 'View', submenu: 'Appearance', label: 'White' })
    await expect(window.locator('html')).toHaveAttribute('data-appearance', 'white')
    await window.keyboard.insertText('X')

    await expect(editor).toHaveText('2026-10-08 alpha日X本語')
    await keys(window, 'Escape', 'Meta+;')
    await expect(window.getByRole('searchbox', { name: 'Search query' })).toBeFocused()
    await ime.detach()
  },
)
