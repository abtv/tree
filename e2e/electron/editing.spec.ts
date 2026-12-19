// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  firePaste,
  launchTree,
  node,
  test,
  typeInto,
  unlockSystemClipboard,
  writeClipboardText,
} from './fixtures'

// Cmd+A/C/X/V reach the system clipboard without the browser's own commands. Vim resolves its pending session before
// each of them, so these keep both editing modes. Copy, typing and paste sequences over the selection live in
// src/renderer/editing.browser.test.tsx, and the handler rules in src/renderer/editor-input-handlers.test.ts.
describeForEachEditingMode('system clipboard commands', () => {
  test(
    'Cmd+A and Cmd+C copy all text without the browser copy command',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const source = node(window, 1)

      await typeInto(source, 'Plain text')
      await writeClipboardText(app, 'sentinel')
      await window.evaluate(() => {
        document.addEventListener('copy', (event) => event.preventDefault(), true)
      })
      await window.keyboard.press('Meta+a')
      await window.keyboard.press('Meta+c')

      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Plain text')
      // The copied text stays selected after the asynchronous clipboard write.
      expect(
        await source.evaluate((element) => [
          (element as HTMLTextAreaElement).selectionStart,
          (element as HTMLTextAreaElement).selectionEnd,
        ]),
      ).toEqual([0, 10])
    },
  )

  test(
    'Cmd+A and Cmd+X cut all text without the browser cut command',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const editor = node(window, 1)

      await typeInto(editor, 'Plain text')
      await writeClipboardText(app, 'sentinel')
      await window.evaluate(() => {
        document.addEventListener(
          'cut',
          (event) => {
            event.preventDefault()
            event.stopImmediatePropagation()
          },
          true,
        )
      })
      await window.keyboard.press('Meta+a')
      await window.keyboard.press('Meta+x')

      await expect(editor).toHaveValue('')
      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Plain text')
    },
  )

  test(
    'Cmd+V pastes clipboard text without the browser paste command',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const editor = node(window, 1)

      await writeClipboardText(app, 'Plain text')
      await window.evaluate(() => {
        document.addEventListener(
          'paste',
          (event) => {
            event.preventDefault()
            event.stopImmediatePropagation()
          },
          true,
        )
      })
      await window.keyboard.press('Meta+v')

      await expect(editor).toHaveValue('Plain text')
    },
  )
})

// editing.browser.test.tsx covers Enter placement. Keep the system clipboard to linked editor transition here.
test.describe('creating nodes with Enter (one editing mode)', () => {
  test(
    'Enter at the end of a linked node focuses the new sibling',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)

      const source = node(window, 1)
      const url = 'https://example.com'

      await writeClipboardText(app, url)
      await firePaste(source)
      await expect(source.getByRole('link', { name: url, exact: true })).toBeVisible()
      unlockSystemClipboard()
      await expect(source).toBeFocused()

      await window.keyboard.press('End')
      await window.keyboard.press('Enter')

      await expect(source).toContainText(url)
      await expect(node(window, 2)).toHaveValue('')
      await expect(node(window, 2)).toBeFocused()
      expect(await node(window, 2).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)

      // Typing without refocusing reaches the new plain editor.
      await window.keyboard.type('Next')

      await expect(source).toContainText(url)
      await expect(node(window, 2)).toHaveValue('Next')
    },
  )
})
