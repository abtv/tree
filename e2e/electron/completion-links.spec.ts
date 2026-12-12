// @editing-modes: both
import type { Page } from '@playwright/test'
import { describeForEachEditingMode, expect, launchTree, seedDocument, setCursor, test } from './fixtures'

async function setAppearance(window: Page, appearance: 'light' | 'dark' | 'gray' | 'white'): Promise<void> {
  await window.evaluate((value) => globalThis.window.treeApi.setAppearance(value), appearance)
  await window.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
  await expect(window.locator('html')).toHaveAttribute('data-appearance', appearance)
  await expect(window.locator('html')).toHaveCSS(
    'background-color',
    {
      light: 'rgb(251, 248, 241)',
      dark: 'rgb(63, 63, 63)',
      gray: 'rgb(221, 221, 221)',
      white: 'rgb(255, 255, 255)',
    }[appearance],
  )
}

// completion-links.browser.test.tsx checks the title, breadcrumb, heading and whole-node
// palettes. Keep the preference round trip, panel focus and selected-link baselines here.
describeForEachEditingMode('Completed rich text', ({ mode }) => {
  // Selected hyperlinks follow the selection colors in every editing mode (PRODUCT.md §20.5), and Vim pre-resolves
  // Cmd+A; Standard owns the selected-link baselines.
  // @requirement PRODUCT.md §20.5
  test(
    'keeps selected hyperlinks on the palette when command-panel focus changes',
    { tag: '@render' },
    async ({ userDataDir }) => {
      const url = 'https://example.com'
      const text = `before ${url} after`
      const links = [{ start: 7, end: 7 + url.length, url }]
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'one', text, links, children: [] },
            { id: 'two', text, links, children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'one' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
      const link = editor.locator('a')
      const neighbor = window.getByRole('textbox', { name: 'Node 2', exact: true }).locator('a')

      for (const appearance of ['light', 'dark', 'gray', 'white'] as const) {
        await setAppearance(window, appearance)
        await editor.focus()
        // Opening the panel ends Insert, so each appearance needs a fresh native selection.
        if (mode === 'vim') await window.keyboard.press('i')
        await window.keyboard.press('Meta+a')
        await expect(editor).toHaveClass(/select-all/)
        const highlight = await link.evaluate((element) => {
          const style = getComputedStyle(element, '::selection')
          return { color: style.color, background: style.backgroundColor }
        })

        await expect(link).toHaveCSS('color', highlight.color)
        await expect(link).toHaveCSS('background-color', highlight.background)
        await expect(neighbor).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        if (mode === 'standard' && appearance !== 'white') {
          await expect(editor).toHaveScreenshot(`selected-link-${appearance}.png`)
        }

        await window.keyboard.press('Meta+Shift+p')
        await expect(window.getByRole('combobox', { name: 'Command', exact: true })).toBeFocused()
        // Focus transfer may clear the native selection. Any retained link highlight
        // must use the same pair; a cleared selection must leave the link unpainted.
        await expect
          .poll(() =>
            link.evaluate((element) => {
              const style = getComputedStyle(element)
              const selection = getComputedStyle(element, '::selection')
              return (
                style.backgroundColor === 'rgba(0, 0, 0, 0)' ||
                (style.backgroundColor === selection.backgroundColor && style.color === selection.color)
              )
            }),
          )
          .toBe(true)

        await window.keyboard.press('Escape')
        await expect(editor).toBeFocused()
        if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await setCursor(editor, 0)
        await expect(link).not.toHaveClass(/link-selected/)
        await expect(link).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(link).toHaveCSS('color', await neighbor.evaluate((element) => getComputedStyle(element).color))
      }
    },
  )
})
