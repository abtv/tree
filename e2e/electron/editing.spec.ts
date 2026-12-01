// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  firePaste,
  launchTree,
  node,
  setCursor,
  test,
  typeInto,
  writeClipboardText,
} from './fixtures'

// Cmd+A/C/X/V reach the system clipboard without the browser's own commands. Vim resolves its pending session before
// each of them, so these keep both editing modes. Copy, typing and paste sequences over the selection live in
// src/renderer/editing.browser.test.tsx, and the handler rules in src/renderer/editor-input-handlers.test.ts.
describeForEachEditingMode('system clipboard commands', () => {
  test(
    'Cmd+A and Cmd+C copy all text without the browser copy command',
    { tag: '@boundary' },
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
    { tag: '@boundary' },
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
    { tag: '@boundary' },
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

// Enter is not an editing-mode difference, so these run once, in Vim Insert. The application transition tests own the
// placement rules and App.test.tsx the Enter-at-start subtree variants; these keep native Enter with real typing,
// focus and caret in the plain and the rich editor.
test.describe('creating nodes with Enter (one editing mode)', () => {
  test('Enter at the end creates an empty sibling, and pressing it again creates the next one', async ({
    userDataDir,
  }) => {
    const { window } = await launchTree(userDataDir)

    await typeInto(node(window, 1), 'Current')
    await window.keyboard.press('Enter')

    await expect(node(window, 1)).toHaveValue('Current')
    await expect(node(window, 2)).toHaveValue('')
    await expect(node(window, 2)).toBeFocused()
    expect(await node(window, 2).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)

    await window.keyboard.press('Enter')

    await expect(window.locator('[aria-label^="Node "]')).toHaveCount(3)
    await expect(node(window, 1)).toHaveValue('Current')
    await expect(node(window, 2)).toHaveValue('')
    await expect(node(window, 3)).toHaveValue('')
    await expect(node(window, 3)).toBeFocused()
    expect(await node(window, 3).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)

    await window.keyboard.type('Next')

    await expect(node(window, 3)).toHaveValue('Next')
    await expect(node(window, 1)).toHaveValue('Current')
  })

  test('Enter at the end of a linked node focuses the new sibling', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await writeClipboardText(app, 'https://example.com')
    await firePaste(node(window, 1))
    await window.keyboard.press('End')
    await window.keyboard.press('Enter')

    await expect(node(window, 1)).toContainText('https://example.com')
    await expect(node(window, 2)).toHaveValue('')
    await expect(node(window, 2)).toBeFocused()
    expect(await node(window, 2).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)

    // Typing without refocusing reaches the new plain editor.
    await window.keyboard.type('Next')

    await expect(node(window, 1)).toContainText('https://example.com')
    await expect(node(window, 2)).toHaveValue('Next')
  })

  // @requirement PRODUCT.md §5.1
  test('repeated Enter after a split keeps the caret before the suffix', async ({ userDataDir }) => {
    const { window } = await launchTree(userDataDir)

    await typeInto(node(window, 1), 'one linepress backspace in the beginning of the string')
    await setCursor(node(window, 1), 8)
    await window.keyboard.press('Enter')

    await expect(node(window, 1)).toHaveValue('one line')
    await expect(node(window, 2)).toHaveValue('press backspace in the beginning of the string')
    await expect(node(window, 2)).toBeFocused()
    expect(await node(window, 2).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)

    await window.keyboard.press('Enter')

    await expect(node(window, 1)).toHaveValue('one line')
    await expect(node(window, 2)).toHaveValue('')
    await expect(node(window, 3)).toHaveValue('press backspace in the beginning of the string')
    await expect(node(window, 3)).toBeFocused()
    expect(await node(window, 3).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)

    await window.keyboard.press('Enter')
    await window.keyboard.type('Here: ')

    await expect(node(window, 2)).toHaveValue('')
    await expect(node(window, 3)).toHaveValue('')
    await expect(node(window, 4)).toHaveValue('Here: press backspace in the beginning of the string')
    await expect(node(window, 4)).toBeFocused()
  })

  // @requirement PRODUCT.md §5.1
  test('Enter at the beginning of linked text retains its rich editor caret', async ({ userDataDir }) => {
    const { window } = await launchTree(userDataDir)
    const text = 'https://example.com'

    await typeInto(node(window, 1), text)
    await setCursor(node(window, 1), 0)
    await window.keyboard.press('Enter')
    await window.keyboard.press('Enter')

    await expect(node(window, 1)).toHaveValue('')
    await expect(node(window, 2)).toHaveValue('')
    await expect(node(window, 3)).toHaveText(text)
    await expect(node(window, 3)).toBeFocused()
    await expect(node(window, 3).locator('a')).toHaveAttribute('href', text)
    expect(
      await node(window, 3).evaluate((element) => {
        const selection = element.ownerDocument.defaultView!.getSelection()!
        const before = element.ownerDocument.createRange()
        before.selectNodeContents(element)
        before.setEnd(selection.anchorNode!, selection.anchorOffset)
        return { collapsed: selection.isCollapsed, offset: before.toString().length }
      }),
    ).toEqual({ collapsed: true, offset: 0 })

    await window.keyboard.type('Here: ')

    await expect(node(window, 3)).toHaveText(`Here: ${text}`)
  })
})
