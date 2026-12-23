// @editing-modes: vim
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  attachmentPath,
  expect,
  launchTree as launchTreeBase,
  lockSystemClipboard,
  node,
  pressShifted,
  seedDocument,
  setCursor,
  sharedApplicationAdopted,
  test,
  typeInto,
  writeClipboardText,
} from './fixtures'

const launchTree = (userDataDir: string) => launchTreeBase(userDataDir, { initialMode: 'normal' })

const attachmentImageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAMgAAACWCAYAAACb3McZAAABmklEQVR4nO3TMRHAIADAQOSgqYpxBQZ6WWH44fcsGfNbG/g3bgfAywwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAOQJHaVsxH0sYAAAAASUVORK5CYII=',
  'base64',
)

function seedAttachmentImage(userDataDir: string, attachmentId: string): void {
  const directory = join(userDataDir, 'data', 'attachments')
  mkdirSync(directory, { recursive: true })
  writeFileSync(attachmentPath(userDataDir, attachmentId), attachmentImageBytes)
}

// Vim text-command rules, repeats and undo grouping are owned by the focused suites named in
// docs/VIM_CONFORMANCE.md. These cases keep the Electron representatives: the rich editor and physical
// shifted-key order of Normal commands, native text-editing keys and the image caret on a real attachment.
test.describe('Vim editing: text editing', () => {
  // @requirement PRODUCT.md §20.2.16
  test(
    'restores the Normal caret after a Visual change across an empty line',
    { tag: ['@linux', '@render'] },
    async ({ userDataDir }, testInfo) => {
      const text = 'one\n\n  two three'
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'root', text, children: [] },
            { id: 'neighbor', text: 'neighbor', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await setCursor(editor, 0)

      await window.keyboard.press('v')
      await pressShifted(window, 'E')
      await pressShifted(window, 'E')
      await window.keyboard.press('c')

      await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
      await expect(editor).toHaveJSProperty('selectionStart', 0)
      await expect(editor).toHaveJSProperty('selectionEnd', 0)

      await window.keyboard.type('Z')
      await window.keyboard.press('Escape')

      await expect(editor).toHaveValue('Z three')
      await expect(editor).toBeFocused()
      await expect(editor).toHaveJSProperty('selectionStart', 0)
      await expect(editor).toHaveJSProperty('selectionEnd', 1)
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(node(window, 2)).toHaveValue('neighbor')
      await editor.screenshot({ path: testInfo.outputPath('change-after-empty-line.png') })

      await window.keyboard.press('u')

      await expect(editor).toHaveValue(text)
    },
  )

  // @requirement PRODUCT.md §4.3
  test(
    'deletes, replaces and puts after a joined emoji whole (rich)',
    { tag: ['@linux', '@input'] },
    async ({ userDataDir }) => {
      const prefix = 'https://ab'
      const emoji = '👩🏽‍🚀'
      // A link as the first word renders the rich editor without shifting any character offset.
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'first',
              text: `${prefix} ${emoji}z`,
              links: [{ start: 0, end: prefix.length, url: prefix }],
              children: [],
            },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'first' },
      })
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      const value = () =>
        editor.evaluate((element) =>
          element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? ''),
        )
      const onEmoji = prefix.length + 1
      await expect.poll(() => editor.evaluate((element) => element instanceof HTMLTextAreaElement)).toBe(false)
      await setCursor(editor, onEmoji)

      // The emoji is one character: `x` removes all of it and never leaves half of a surrogate pair.
      await window.keyboard.press('x')

      await expect.poll(value).toBe(`${prefix} z`)

      await window.keyboard.press('u')

      await expect.poll(value).toBe(`${prefix} ${emoji}z`)

      await window.keyboard.press('$')
      await window.keyboard.press('X')

      await expect.poll(value).toBe(`${prefix} z`)

      await window.keyboard.press('u')
      await expect.poll(value).toBe(`${prefix} ${emoji}z`)
      await setCursor(editor, onEmoji)

      await window.keyboard.press('r')
      await window.keyboard.press('y')

      await expect.poll(value).toBe(`${prefix} yz`)

      await window.keyboard.press('u')
      await expect.poll(value).toBe(`${prefix} ${emoji}z`)
      await setCursor(editor, onEmoji)

      // `p` puts after the whole emoji, not between its code units. The yank also writes the system
      // clipboard (PRODUCT.md §20.2.22).
      await lockSystemClipboard()
      await window.keyboard.press('y')
      await window.keyboard.press('l')
      await window.keyboard.press('p')

      await expect.poll(value).toBe(`${prefix} ${emoji}${emoji}z`)
    },
  )

  // Unnamed groups preserve conformance titles while excluding unsupported nested seeds.
  test.describe(() => {
    test.use({ sharedApplicationReset: sharedApplicationAdopted() })

    test(
      'blocks an unhandled Ctrl-modified key from reaching native text editing in Normal mode',
      { tag: '@input' },
      async ({ userDataDir }) => {
        // The node stays a genuinely editable textarea in Normal mode, and macOS Chromium binds Ctrl+H to
        // its native "delete backward" text-editing command. Only Ctrl+d/u/o/r have an explicit Normal-mode
        // meaning, so an unblocked Ctrl+H would let that native command mutate the textarea directly,
        // deleting a character the application never asked to delete.
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)

        await editor.press('i')
        await typeInto(editor, 'abc')
        await window.keyboard.press('Escape')

        await expect(editor).toHaveValue('abc')

        await window.keyboard.press('Control+h')

        await expect(editor).toHaveValue('abc')
      },
    )

    // The only Electron case for leaving an entered image caret through typed text and Escape (DEVELOPMENT.md §8
    // image-caret invariant); the attachment renders from a real file.
    test(
      'leaves an image caret on typed text after Escape',
      { tag: ['@linux', '@boundary'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [{ id: 'root', text: 'abcd', attachment: { id: 'image', mimeType: 'image/png' }, children: [] }],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        seedAttachmentImage(userDataDir, 'image')
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 1)
        await editor.press('j')

        await expect(editor).toHaveClass(/node-input-image-caret/)

        await window.keyboard.press('i')
        await window.keyboard.type('XY')
        await window.keyboard.press('Escape')

        await expect(editor).toHaveValue('abcdXY')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(editor).not.toHaveClass(/node-input-image-caret/)
        await expect(editor).toHaveJSProperty('selectionStart', 5)
        await expect(editor).toHaveJSProperty('selectionEnd', 6)

        await editor.press('l')

        await expect(editor).toHaveClass(/node-input-image-caret/)

        await editor.press('h')

        await expect(editor).not.toHaveClass(/node-input-image-caret/)
        await expect(editor).toHaveJSProperty('selectionStart', 5)
        await expect(editor).toHaveJSProperty('selectionEnd', 6)
      },
    )
  })

  test.describe(() => {
    test.use({ sharedApplicationReset: sharedApplicationAdopted() })

    test(
      'cuts the whole text that Cmd+A selects in Normal mode',
      { tag: ['@boundary', '@native-clipboard'] },
      async ({ userDataDir }) => {
        await lockSystemClipboard()
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: 'abXd', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { app, window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 2)
        await window.keyboard.press('Meta+a')
        // Suppress Chromium's native cut so the clipboard payload can only come from the application.
        await window.evaluate(() => {
          document.addEventListener('cut', (event) => event.preventDefault(), true)
        })

        await window.keyboard.press('Meta+x')

        await expect(editor).toHaveValue('')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('abXd')
      },
    )

    // @requirement PRODUCT.md §20.2.10
    // @requirement PRODUCT.md §20.2.27
    test(
      'keeps shifted S as a Normal substitute but leaves the Visual selection unchanged',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }, testInfo) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: 'one two', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await setCursor(editor, 0)
        for (const key of ['v', 'l', 'l']) await window.keyboard.press(key)

        // Shift has a physical keydown of its own before the uppercase key.
        await pressShifted(window, 'S')
        await pressShifted(window, '}')

        await expect(editor).toHaveValue('one two')
        await expect(editor).toHaveJSProperty('selectionStart', 0)
        await expect(editor).toHaveJSProperty('selectionEnd', 3)
        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        await editor.screenshot({ path: testInfo.outputPath('retained-visual-selection.png') })
        await window.keyboard.press('Escape')

        await pressShifted(window, 'S')

        await expect(editor).toHaveValue('')
        await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
      },
    )
  })

  test.describe('shared text-editing reset', { tag: '@boundary' }, () => {
    test.use({ sharedApplicationReset: sharedApplicationAdopted() })

    for (const mode of ['Visual', 'Insert'] as const) {
      test(`poisons ${mode} state and the text register before reset`, { tag: '@linux' }, async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'poison', text: 'POISON', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'poison' },
        })
        const { app, window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 0)
        await editor.press('v')
        await editor.press('l')
        await lockSystemClipboard()
        await editor.press('y')

        await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('PO')

        await editor.press('x')

        await expect(editor).toHaveValue('OISON')

        await editor.press(mode === 'Visual' ? 'v' : 'i')
        if (mode === 'Insert') await window.keyboard.type('X')

        await expect(window.getByLabel('Vim mode')).toHaveText(mode.toUpperCase())
      })

      test(`starts clean after ${mode} register and clipboard poison`, { tag: '@linux' }, async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'clean', text: 'abc', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'clean' },
        })
        const { app, window } = await launchTree(userDataDir)
        const editor = node(window, 1)

        await expect(editor).toBeFocused()
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

        await writeClipboardText(app, '')
        await editor.press('p')

        await expect(editor).toHaveValue('abc')

        await editor.press('.')

        await expect(editor).toHaveValue('abc')

        await editor.press('u')

        await expect(editor).toHaveValue('abc')
        await expect(editor).toHaveJSProperty('selectionStart', 0)
        await expect(editor).toHaveJSProperty('selectionEnd', 1)
      })
    }
  })
})
