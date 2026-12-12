// @editing-modes: vim
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { attachmentPath, expect, launchTree, seedDocument, test } from './fixtures'

// emoji-caret.browser.test.tsx covers horizontal arrows in both editors.
test.use({ editingMode: 'vim' })

// The image caret renders a real attachment file through the Electron attachment boundary.
// @requirement PRODUCT.md §4.3
test(
  'returns from an attached image to a whole final emoji and applies the remaining count',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    const text = 'A🚀👩‍💻'
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'n', text, attachment: { id: 'image', mimeType: 'image/png' }, children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'n' },
    })
    const path = attachmentPath(userDataDir, 'image')

    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(
      path,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
        'base64',
      ),
    )
    const { window } = await launchTree(userDataDir)
    const input = window.getByRole('textbox', { name: 'Node 1', exact: true })
    const selection = async () =>
      input.evaluate((element) => {
        const input = element as HTMLTextAreaElement
        return { start: input.selectionStart, end: input.selectionEnd }
      })

    await window.keyboard.press('Escape')
    await window.keyboard.press('0')
    await window.keyboard.type('99')
    await window.keyboard.press('l')

    await expect(input).toHaveClass(/node-input-image-caret/)

    await window.keyboard.press('h')

    await expect(input).not.toHaveClass(/node-input-image-caret/)
    await expect.poll(selection).toEqual({ start: 3, end: 8 })

    await window.keyboard.press('l')

    await expect(input).toHaveClass(/node-input-image-caret/)

    await window.keyboard.press('2')
    await window.keyboard.press('h')

    await expect.poll(selection).toEqual({ start: 1, end: 3 })

    await window.keyboard.press('i')
    await window.keyboard.type('!')

    await expect(input).toHaveValue('A!🚀👩‍💻')
  },
)
