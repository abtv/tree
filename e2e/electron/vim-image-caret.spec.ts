// @editing-modes: vim
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  allowRendererError,
  attachmentFiles,
  attachmentPath,
  closeApp,
  exactMessage,
  expect,
  lockSystemClipboard,
  launchTree as launchTreeBase,
  node,
  pressShifted,
  readPersisted,
  seedDocument,
  setCursor,
  test,
} from './fixtures'

const launchTree = (userDataDir: string) => launchTreeBase(userDataDir, { initialMode: 'normal' })

// Compare horizontal positions in the two actual fonts, relative to the start of each text line.
async function nearestLetter(
  from: import('@playwright/test').Locator,
  offset: number,
  to: import('@playwright/test').Locator,
  lineStart: number,
) {
  function advances(input: Element) {
    const text = (input as HTMLInputElement).value
    const metrics = getComputedStyle(input)
    const context = document.createElement('canvas').getContext('2d')!
    context.font = metrics.fontWeight + ' ' + metrics.fontSize + ' ' + metrics.fontFamily
    context.fontKerning = 'none'
    return [...text].map((char) => context.measureText(char).width)
  }
  const origin = (await from.evaluate(advances)).slice(0, offset).reduce((a, b) => a + b, 0)
  const widths = (await to.evaluate(advances)).slice(lineStart)
  let x = 0
  let nearest = 0
  let distance = Infinity
  for (const [index, width] of widths.entries()) {
    if (Math.abs(origin - x) < distance) {
      distance = Math.abs(origin - x)
      nearest = index
    }
    x += width
  }
  return lineStart + nearest
}

const attachmentImageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAMgAAACWCAYAAACb3McZAAABmklEQVR4nO3TMRHAIADAQOSgqYpxBQZ6WWH44fcsGfNbG/g3bgfAywwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAOQJHaVsxH0sYAAAAASUVORK5CYII=',
  'base64',
)

function seedAttachmentImage(userDataDir: string, attachmentId: string): void {
  const directory = join(userDataDir, 'data', 'attachments')
  mkdirSync(directory, { recursive: true })
  writeFileSync(attachmentPath(userDataDir, attachmentId), attachmentImageBytes)
}

// Every case renders real attachment files through the Electron attachment boundary; image-caret
// rules and return positions are owned by the focused suites named in docs/VIM_CONFORMANCE.md.
test.describe('Vim editing: image caret', { tag: '@boundary' }, () => {
  // @requirement PRODUCT.md §20.2.9
  test('moves from the row below to a real image and back to the final displayed text line @linux', async ({
    userDataDir,
  }) => {
    const attachment = { id: 'note-image', mimeType: 'image/png' as const }
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'note', text: 'Line one\nLine two', attachment, children: [] },
          { id: 'below', text: 'Row below the image', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'below' },
    })
    seedAttachmentImage(userDataDir, attachment.id)
    const { window } = await launchTree(userDataDir)
    const note = window.locator('[data-node-id="note"] .node-input')
    await expect(window.locator('[data-node-id="note"] img')).toHaveJSProperty('naturalWidth', 200)
    const below = window.locator('[data-node-id="below"] .node-input')
    await below.click()
    await window.keyboard.press('0')
    await window.keyboard.type('llll')
    await expect(below).toHaveJSProperty('selectionStart', 4)

    await window.keyboard.press('ArrowUp')

    await expect(note).toBeFocused()
    await expect(note).toHaveClass(/node-input-image-caret/)

    await window.keyboard.press('k')

    await expect(note).not.toHaveClass(/node-input-image-caret/)
    await expect(note).toHaveJSProperty('selectionStart', await nearestLetter(below, 4, note, 9))
  })

  // @requirement PRODUCT.md §20.2.23
  for (const boundary of ['first', 'last'] as const) {
    test(
      `preserves text and image return carets when Visual Node motion clamps at the ${boundary} sibling`,
      { tag: boundary === 'first' ? '@render' : '@linux' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              {
                id: 'first',
                text: 'First text',
                attachment: { id: 'first-image', mimeType: 'image/png' },
                children: [],
              },
              { id: 'peer', text: 'Middle text', children: [] },
              { id: 'last', text: 'Last text', attachment: { id: 'last-image', mimeType: 'image/png' }, children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: boundary },
        })
        seedAttachmentImage(userDataDir, 'first-image')
        seedAttachmentImage(userDataDir, 'last-image')
        const { window } = await launchTree(userDataDir)
        const editor = node(window, boundary === 'first' ? 1 : 3)
        await editor.focus()
        const motions = boundary === 'first' ? [['k'], ['K'], ['g', 'g']] : [['j'], ['J'], ['G']]
        for (const imageActive of [false, true]) {
          await setCursor(editor, 2)
          if (imageActive) {
            await editor.press('j')

            await expect(editor).toHaveClass(/node-input-image-caret/)
          }

          await window.keyboard.press('V')
          const cursor = imageActive ? (boundary === 'first' ? 'First text' : 'Last text').length : 2
          for (const keys of [...motions, ...motions]) {
            for (const key of keys) await window.keyboard.press(key)

            await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')
            await expect(editor).toBeFocused()
            await expect(editor).toHaveJSProperty('selectionStart', cursor)
            await expect(window.locator('.node-row-visual-selected')).toHaveCount(1)
            await expect(editor).not.toHaveClass(/node-input-image-caret/)
          }

          if (imageActive && boundary === 'first')
            await expect(window.locator('.node-list')).toHaveScreenshot('vim-clamped-visual-node-range.png')

          await window.keyboard.press('Escape')
          if (imageActive) {
            await expect(editor).toHaveClass(/node-input-image-caret/)
            if (boundary === 'first')
              await expect(window.locator('.node-list')).toHaveScreenshot('vim-clamped-visual-node-image.png')

            await editor.press('k')

            await expect(editor).toHaveJSProperty('selectionStart', 2)
            await expect(editor).not.toHaveClass(/node-input-image-caret/)
          }
        }
      },
    )
  }

  test('opens an image immediately after moving up from another image @linux', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'text-image', text: 'Texted', attachment: { id: 'first-image', mimeType: 'image/png' }, children: [] },
          { id: 'image-only', text: '', attachment: { id: 'second-image', mimeType: 'image/png' }, children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'image-only' },
    })
    seedAttachmentImage(userDataDir, 'first-image')
    seedAttachmentImage(userDataDir, 'second-image')
    const { window } = await launchTree(userDataDir)

    await expect(node(window, 2)).toHaveClass(/node-input-image-caret/)

    await node(window, 2).press('k')

    await expect(node(window, 1)).toBeFocused()
    await expect(node(window, 1)).toHaveClass(/node-input-image-caret/)
    await expect(node(window, 1)).toHaveJSProperty('selectionStart', 6)

    await node(window, 1).press('Enter')

    await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeVisible()

    await window.keyboard.press('Escape')

    await expect(node(window, 1)).toBeFocused()

    await node(window, 1).press('Enter')

    await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeVisible()

    await window.keyboard.press('Escape')
    await node(window, 1).press('k')

    await expect(node(window, 1)).not.toHaveClass(/node-input-image-caret/)
    await expect(node(window, 1)).toHaveJSProperty('selectionStart', 0)

    await node(window, 1).press('j')
    await node(window, 1).press('Enter')

    await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeVisible()
  })

  test(
    'clears the image caret when a text motion leaves an attached image',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'with-image', text: 'Abcd', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
            { id: 'next', text: 'Next', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'with-image' },
      })
      seedAttachmentImage(userDataDir, 'image')
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await editor.focus()

      await setCursor(editor, 1)

      await editor.press('j')

      await expect(editor).toHaveClass(/node-input-image-caret/)
      await expect(window.locator('.node-list')).toHaveScreenshot('vim-image-before-text-motion.png')

      await editor.press('0')

      await expect(editor).not.toHaveClass(/node-input-image-caret/)
      await expect(editor).toHaveJSProperty('selectionStart', 0)
      await expect(window.locator('.node-list')).toHaveScreenshot('vim-text-motion-from-image.png')

      await editor.press('h')

      await expect(editor).toHaveJSProperty('selectionStart', 0)

      await editor.press('j')
      await editor.press('$')

      await expect(editor).not.toHaveClass(/node-input-image-caret/)
      await expect(editor).toHaveJSProperty('selectionStart', 3)

      await editor.press('h')

      await expect(editor).toHaveJSProperty('selectionStart', 2)

      await editor.press('j')
      await editor.press('v')
      await editor.press('0')
      await editor.press('Escape')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(editor).not.toHaveClass(/node-input-image-caret/)
      await expect(editor).toHaveJSProperty('selectionStart', 0)

      await editor.press('j')
      await editor.press('v')
      await editor.press('0')
      await editor.press('v')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(editor).not.toHaveClass(/node-input-image-caret/)
      await expect(editor).toHaveJSProperty('selectionStart', 0)

      for (const exitKey of ['Escape', 'v']) {
        for (const [keys, endpoint] of [
          ['0ll', 2],
          ['0o0llo', 0],
          // `$` stays on the image, so `h` reaches the last letter.
          ['$h', 3],
        ] as const) {
          await editor.press('j')
          await editor.press('v')
          await window.keyboard.type(keys)
          await editor.press(exitKey)

          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
          await expect(editor).not.toHaveClass(/node-input-image-caret/)
          await expect(editor).toHaveJSProperty('selectionStart', endpoint)
          await expect(editor).toHaveJSProperty('selectionEnd', endpoint + 1)
        }
      }
    },
  )

  test(
    'keeps the image-only caret after an empty Insert session ends with Escape',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'image-only',
              text: '',
              attachment: { id: 'image-only-attachment', mimeType: 'image/png' },
              children: [],
            },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'image-only' },
      })
      seedAttachmentImage(userDataDir, 'image-only-attachment')
      const { window } = await launchTree(userDataDir)
      const imageOnly = node(window, 1)
      await imageOnly.focus()

      await expect(imageOnly).toHaveClass(/node-input-image-caret/)

      await imageOnly.press('i')

      await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

      await window.keyboard.press('Escape')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(imageOnly).toHaveClass(/node-input-image-caret/)
      await expect(window.locator('.node-row[data-node-id="image-only"]')).toHaveScreenshot(
        'vim-insert-escape-image-only-light.png',
      )

      await window.emulateMedia({ colorScheme: 'dark' })

      await expect(window.locator('.node-row[data-node-id="image-only"]')).toHaveScreenshot(
        'vim-insert-escape-image-only-dark.png',
      )

      await window.keyboard.press('i')
      await window.keyboard.type('Caption')

      await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
      await expect(imageOnly).toHaveValue('Caption')
      const caption = (await imageOnly.boundingBox())!
      const image = (await window.locator('.attachment-image').boundingBox())!
      expect(caption.height).toBe(20)
      expect(image.y - caption.y - caption.height).toBe(6)
      await expect(window.locator('.node-row[data-node-id="image-only"]')).toHaveScreenshot(
        'vim-insert-image-caption-dark.png',
      )

      await window.keyboard.press('Escape')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(imageOnly).toHaveValue('Caption')
      expect(await imageOnly.boundingBox()).toEqual(caption)
    },
  )

  // Owns the light and dark baselines of a focused image caret beside an unfocused attached peer.
  test('moves onto the image after deleting the final text character', { tag: '@render' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'root', text: 'ab', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
          { id: 'peer', text: 'a', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    seedAttachmentImage(userDataDir, 'image')
    const { window } = await launchTree(userDataDir)
    const editor = node(window, 1)
    await editor.focus()

    await setCursor(editor, 1)

    await editor.press('x')

    await expect(editor).toHaveValue('a')
    await expect(editor).toHaveJSProperty('selectionStart', 1)
    await expect(editor).toHaveJSProperty('selectionEnd', 1)
    await expect(editor).toHaveClass(/node-input-image-caret/)
    await expect(window.locator('.node-row[data-node-id="root"] .attachment-image-caret')).toHaveCount(1)

    const captureNodeList = async (name: string) => {
      const bounds = await window.locator('.node-list').boundingBox()
      if (bounds === null) throw new Error('The node list was not visible for its screenshot.')

      await expect(window).toHaveScreenshot(name, { clip: bounds })
    }

    await captureNodeList('vim-edited-image-caret-focused-light.png')
    await window.emulateMedia({ colorScheme: 'dark' })
    await captureNodeList('vim-edited-image-caret-focused-dark.png')

    await editor.press('G')

    await expect(editor).not.toHaveClass(/node-input-image-caret/)
    await expect(node(window, 2)).not.toHaveClass(/node-input-image-caret/)

    await node(window, 2).press('j')

    await expect(node(window, 2)).toHaveClass(/node-input-image-caret/)

    await captureNodeList('vim-edited-image-caret-peer-dark.png')
    await window.emulateMedia({ colorScheme: 'light' })
    await captureNodeList('vim-edited-image-caret-peer-light.png')
  })

  test(
    'returns to a text caret after putting plain text from an image',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [{ id: 'root', text: 'ab', attachment: { id: 'image', mimeType: 'image/png' }, children: [] }],
        },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      seedAttachmentImage(userDataDir, 'image')
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await editor.focus()

      await setCursor(editor, 0)
      await editor.press('v')
      await lockSystemClipboard()
      await editor.press('y')
      await editor.press('l')
      await editor.press('l')

      await expect(editor).toHaveClass(/node-input-image-caret/)

      await editor.press('P')

      await expect(editor).toHaveValue('aba')
      await expect(editor).toHaveJSProperty('selectionStart', 2)
      await expect(editor).toHaveJSProperty('selectionEnd', 3)
      await expect(editor).not.toHaveClass(/node-input-image-caret/)
      await expect(window.locator('.node-row[data-node-id="root"] .attachment-image-caret')).toHaveCount(0)
      await expect(window.locator('.node-row[data-node-id="root"]')).toHaveScreenshot('vim-put-from-image-light.png')

      await window.emulateMedia({ colorScheme: 'dark' })

      await expect(window.locator('.node-row[data-node-id="root"]')).toHaveScreenshot('vim-put-from-image-dark.png')

      await editor.press('l')

      await expect(editor).toHaveClass(/node-input-image-caret/)

      await editor.press('p')

      await expect(editor).toHaveValue('abaa')
      await expect(editor).toHaveJSProperty('selectionStart', 3)
      await expect(editor).not.toHaveClass(/node-input-image-caret/)
    },
  )

  test(
    'moves k onto an attached current-parent image from its first child',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'parent',
              text: 'Parent',
              attachment: { id: 'parent-image', mimeType: 'image/png' },
              children: [{ id: 'child', text: 'Child', children: [] }],
            },
          ],
        },
        location: { currentParentId: 'parent', selectedNodeId: 'child' },
      })
      seedAttachmentImage(userDataDir, 'parent-image')
      const { window } = await launchTree(userDataDir)

      await node(window, 1).focus()

      await window.keyboard.press('k')

      const parent = window.getByRole('textbox', { name: 'Current parent' })

      await expect(parent).toBeFocused()
      await expect(parent).toHaveClass(/node-input-image-caret/)
      await expect(window.locator('.current-parent .attachment-image-caret')).toHaveCount(1)
      await expect(window.locator('.current-parent')).toHaveScreenshot('vim-current-parent-image-caret-light.png')

      await parent.press('k')

      await expect(parent).not.toHaveClass(/node-input-image-caret/)
      await expect(parent).toHaveJSProperty('selectionStart', 0)
      await expect(parent).toHaveJSProperty('selectionEnd', 1)

      await parent.press('k')

      await expect(parent).not.toHaveClass(/node-input-image-caret/)
      await expect(parent).toHaveJSProperty('selectionStart', 0)
      await expect(parent).toHaveJSProperty('selectionEnd', 1)
    },
  )

  test('joins nodes with one image onto the retained node and rejects two images without a change @linux', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'plain', text: 'Plain', children: [] },
          { id: 'first', text: 'First', attachment: { id: 'first-image', mimeType: 'image/png' }, children: [] },
          { id: 'second', text: 'Second', attachment: { id: 'second-image', mimeType: 'image/png' }, children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'plain' },
    })
    seedAttachmentImage(userDataDir, 'first-image')
    seedAttachmentImage(userDataDir, 'second-image')
    const { app, window } = await launchTree(userDataDir)
    const imageButtons = window.getByRole('button', { name: 'Open image preview' })

    await expect(imageButtons).toHaveCount(2)

    // The image of the later node moves to the retained node, and nothing is cleaned up.
    await node(window, 1).focus()

    await window.keyboard.press('g')
    await pressShifted(window, 'J')

    await expect(node(window, 1)).toHaveValue('PlainFirst')
    await expect(node(window, 1)).toHaveJSProperty('selectionStart', 5)
    await expect(
      window.locator('.node-row[data-node-id="plain"]').getByRole('button', { name: 'Open image preview' }),
    ).toHaveCount(1)
    await expect(imageButtons).toHaveCount(2)

    // Two attached nodes cannot join: the whole join is rejected with the approved message.
    allowRendererError(exactMessage('Operation failed: Cannot join nodes that both have attachments'))
    await window.keyboard.press('g')
    await pressShifted(window, 'J')

    await expect(window.getByText('Operation failed: Cannot join nodes that both have attachments')).toBeVisible()
    await expect(node(window, 1)).toHaveValue('PlainFirst')
    await expect(node(window, 2)).toHaveValue('Second')
    await expect(imageButtons).toHaveCount(2)

    // A structural change saves on quit: the saved document holds the carried image, and both files remain.
    await closeApp(app)

    expect(readPersisted(userDataDir).document.roots.map((root) => [root.id, root.attachment?.id])).toEqual([
      ['plain', 'first-image'],
      ['second', 'second-image'],
    ])
    expect(attachmentFiles(userDataDir)).toHaveLength(2)
  })
})
