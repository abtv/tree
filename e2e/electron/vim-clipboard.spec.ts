// @editing-modes: vim
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import type { TreeApi } from '../../src/shared/ipc'
import { onePixelPng } from '../../src/electron/main/png-test-utils'
import {
  allowRendererError,
  attachmentPath,
  expect,
  launchTree,
  node,
  nodeTexts,
  parent,
  seedDocument,
  test,
  unlockSystemClipboard,
  writeClipboardText,
  writeClipboardTextAndHtml,
} from './fixtures'

const textNode = (id: string, text: string) => ({ id, text, children: [] })
const pictureNode = (id: string, text = '') => ({
  ...textNode(id, text),
  attachment: { id: 'picture', mimeType: 'image/png' },
})

function seed(userDataDir: string): void {
  seedDocument(userDataDir, {
    document: {
      roots: [
        {
          ...pictureNode('first', 'see https://example.com'),
          links: [{ start: 4, end: 23, url: 'https://example.com' }],
          children: [textNode('child', 'Excluded child')],
        },
        textNode('empty', ''),
        pictureNode('image-only'),
        textNode('last', 'Last'),
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  const path = attachmentPath(userDataDir, 'picture')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, onePixelPng)
}

async function content(app: ElectronApplication) {
  return app.evaluate(async ({ clipboard, nativeImage }) => {
    const items = await clipboard.read()
    const image = items.find((item) => item.types.includes('image/png'))
    const blob = image === undefined ? undefined : await image.getType('image/png')
    if (blob !== undefined && !(blob instanceof Blob)) throw new Error('Expected a PNG Blob')
    const png = blob === undefined ? undefined : new Uint8Array(await blob.arrayBuffer())
    return {
      text: await clipboard.readText(),
      html: items.some((item) => item.types.includes('text/html')),
      image:
        png === undefined
          ? null
          : {
              size: nativeImage.createFromBuffer(Buffer.from(png)).getSize(),
              bitmap: [...nativeImage.createFromBuffer(Buffer.from(png)).toBitmap()],
            },
    }
  })
}

// Every case reads or writes the real system clipboard. The text, image and forest export rules are owned by
// src/application/vim-clipboard-content.test.ts and src/renderer/editor-input-handlers.test.ts.

// @requirement PRODUCT.md §20.2.22
// @requirement PRODUCT.md §20.2.23
test(
  'highlights and copies through the last descendant of the final selected branch',
  {
    tag: ['@boundary', '@render', '@clipboard-pixels'],
  },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          textNode('first', 'First'),
          {
            ...textNode('parent', 'Parent'),
            children: [
              {
                ...textNode('child', 'Child'),
                children: [textNode('last-child', 'Last child')],
              },
            ],
          },
          textNode('outside', 'Outside'),
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'first' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await writeClipboardText(app, 'old')
    await node(window, 1).focus()
    await window.keyboard.press('z')
    await window.keyboard.press('R')
    await window.keyboard.press('V')
    await window.keyboard.press('j')

    await expect(window.locator('.node-row-visual-selected')).toHaveCount(4)
    await expect(window.locator('.node-list')).toHaveScreenshot('subtree-selection-light.png')
    await window.emulateMedia({ colorScheme: 'dark' })
    await expect(window.locator('.node-list')).toHaveScreenshot('subtree-selection-dark.png')

    await window.keyboard.press('y')

    await expect
      .poll(() => content(app))
      .toMatchObject({
        text: 'First\nParent\n    Child\n        Last child',
        html: false,
        image: null,
      })
    await expect(window.locator('.node-row-visual-selected')).toHaveCount(0)
  },
)

// @requirement PRODUCT.md §20.2.22
test(
  'copies dd text and images by the pre-deletion caret while preserving undo and local puts',
  {
    tag: ['@boundary', '@native-clipboard'],
  },
  async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await writeClipboardTextAndHtml(app, 'old', '<b>old</b>')
    await node(window, 1).focus()

    await window.keyboard.press('d')
    await window.keyboard.press('d')

    await expect.poll(() => content(app)).toMatchObject({ text: 'see https://example.com', html: false, image: null })
    await expect.poll(() => nodeTexts(window)).toEqual(['', '', 'Last'])

    await window.keyboard.press('u')

    await expect.poll(() => nodeTexts(window)).toEqual(['see https://example.com', '', '', 'Last'])

    await node(window, 1).focus()

    await window.keyboard.press('j')

    await expect(node(window, 1)).toHaveClass(/node-input-image-caret/)

    await window.keyboard.press('d')
    await window.keyboard.press('d')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: '', html: false, image: { size: { width: 1, height: 1 } } })

    await window.keyboard.press('p')

    await expect.poll(() => nodeTexts(window)).toEqual(['', 'see https://example.com', '', 'Last'])

    await node(window, 2).focus()

    await window.keyboard.press('g')
    await window.keyboard.press('d')

    await expect(node(window, 1)).toHaveValue('Excluded child')
  },
)

// @requirement PRODUCT.md §20.2.22
test(
  'copies operator yanks, yj and each dot repeat of dd to the system clipboard',
  {
    tag: ['@boundary', '@native-clipboard'],
  },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [textNode('a', 'one two'), textNode('b', 'Two'), pictureNode('image-only'), textNode('last', 'Last')],
      },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })
    const path = attachmentPath(userDataDir, 'picture')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, onePixelPng)
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await writeClipboardTextAndHtml(app, 'old', '<b>old</b>')
    await node(window, 1).focus()

    await window.keyboard.press('0')
    await window.keyboard.press('y')
    await window.keyboard.press('w')

    await expect.poll(() => content(app)).toMatchObject({ text: 'one ', html: false, image: null })

    await window.keyboard.press('y')
    await window.keyboard.press('j')

    await expect.poll(() => content(app)).toMatchObject({ text: 'one two\nTwo', html: false, image: null })

    await window.keyboard.press('d')
    await window.keyboard.press('d')

    await expect.poll(() => content(app)).toMatchObject({ text: 'one two', html: false, image: null })

    await window.keyboard.press('.')

    await expect.poll(() => content(app)).toMatchObject({ text: 'Two', html: false, image: null })
    await expect.poll(() => nodeTexts(window)).toEqual(['', 'Last'])

    // The repeated deletion starts on the image of the textless row, so it copies that image.
    await window.keyboard.press('.')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: '', html: false, image: { size: { width: 1, height: 1 } } })
    await expect.poll(() => nodeTexts(window)).toEqual(['Last'])
  },
)

// Yank and dd variants of one native write path share a launch. Each export first replaces the clipboard, so
// every assertion observes the new write.
// @requirement PRODUCT.md §20.2.22
test(
  'exports yanks and dd by node content, keeps the clipboard for empty and multi-node ranges and clamps counts',
  {
    tag: ['@boundary', '@native-clipboard'],
  },
  async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const drainRendererWork = () =>
      window.evaluate(() => (globalThis.window as unknown as { treeApi: TreeApi }).treeApi.getVimEnabled())

    // Empty single-node yanks keep the old clipboard; counted yy exports a forest and clamps at the boundary.
    await writeClipboardTextAndHtml(app, 'keep', '<b>keep</b>')
    await node(window, 2).focus()

    await window.keyboard.press('y')
    await window.keyboard.press('y')
    await window.keyboard.press('V')
    await window.keyboard.press('y')
    // Drain renderer-to-main work before checking that empty copies did not touch the clipboard.
    await drainRendererWork()

    expect(await content(app)).toMatchObject({ text: 'keep', html: true, image: null })

    await node(window, 1).focus()

    await window.keyboard.press('3')
    await window.keyboard.press('y')
    await window.keyboard.press('y')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: 'see https://example.com\n    Excluded child\n\n', html: false, image: null })

    await node(window, 4).focus()

    await window.keyboard.press('2')
    await window.keyboard.press('y')
    await window.keyboard.press('y')

    await expect.poll(() => content(app)).toMatchObject({ text: 'Last', html: false, image: null })

    // A reverse whole-node Visual yank keeps blank lines and indented descendants.
    await window.keyboard.press('V')
    await window.keyboard.press('3')
    await window.keyboard.press('k')
    await window.keyboard.press('y')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: 'see https://example.com\n    Excluded child\n\n\nLast', html: false, image: null })
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await node(window, 2).focus()

    await window.keyboard.press('V')
    await window.keyboard.press('j')
    await window.keyboard.press('y')

    await expect.poll(() => content(app)).toMatchObject({ text: '\n', html: false, image: null })

    // yy and character Visual y export plain text while the local register keeps the subtree for P.
    await writeClipboardTextAndHtml(app, 'old', '<b>old</b>')
    await node(window, 1).focus()

    await window.keyboard.press('y')
    await window.keyboard.press('y')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: 'see https://example.com\n    Excluded child', html: false, image: null })
    await expect(node(window, 1)).toBeFocused()

    // `p` on this node would put the copy into its own children, which is rejected; `P` puts it before.
    await window.keyboard.press('P')

    await expect
      .poll(() => nodeTexts(window))
      .toEqual(['see https://example.com', 'see https://example.com', '', '', 'Last'])

    await window.keyboard.press('g')
    await window.keyboard.press('d')

    await expect(node(window, 1)).toHaveValue('Excluded child')

    await parent(window).focus()
    await window.keyboard.press('V')

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await writeClipboardText(app, 'heading copy')
    await window.keyboard.press('y')
    await window.keyboard.press('y')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: 'see https://example.com\n    Excluded child', html: false, image: null })
    await expect(parent(window)).toBeFocused()

    await window.keyboard.press('Control+o')
    await node(window, 1).focus()

    await window.keyboard.press('0')
    await window.keyboard.press('v')
    await window.keyboard.press('l')
    await window.keyboard.press('l')
    await window.keyboard.press('y')

    await expect.poll(() => content(app)).toMatchObject({ text: 'see', html: false, image: null })
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    // yy on the image caret exports the image; a single whole-node Visual node uses text priority. P put the
    // copy before the original, so the original attached node is row 2 and the image-only node row 4.
    await writeClipboardText(app, 'old')
    await node(window, 2).focus()

    await window.keyboard.press('j')

    await expect(node(window, 2)).toHaveClass(/node-input-image-caret/)

    await window.keyboard.press('y')
    await window.keyboard.press('y')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: '', html: false, image: { size: { width: 1, height: 1 } } })

    const expectedBitmap = await app.evaluate(
      ({ nativeImage }, bytes) => [...nativeImage.createFromBuffer(Buffer.from(bytes)).toBitmap()],
      [...onePixelPng],
    )

    expect((await content(app)).image?.bitmap).toEqual(expectedBitmap)
    await expect(node(window, 2)).toHaveClass(/node-input-image-caret/)

    await window.keyboard.press('V')
    await window.keyboard.press('y')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: 'see https://example.com\n    Excluded child', html: false, image: null })

    await node(window, 4).focus()

    await window.keyboard.press('V')
    await window.keyboard.press('y')

    await expect.poll(() => content(app)).toMatchObject({ text: '', image: { size: { width: 1, height: 1 } } })

    await writeClipboardText(app, 'old')
    await window.keyboard.press('y')
    await window.keyboard.press('y')

    await expect.poll(() => content(app)).toMatchObject({ text: '', image: { size: { width: 1, height: 1 } } })

    // dd keeps the clipboard for an empty node and a counted multiple-node range and exports a clamped single node.
    await writeClipboardTextAndHtml(app, 'keep', '<b>keep</b>')
    await node(window, 3).focus()

    await window.keyboard.press('d')
    await window.keyboard.press('d')
    await node(window, 1).focus()

    await window.keyboard.press('3')
    await window.keyboard.press('d')
    await window.keyboard.press('d')
    await drainRendererWork()

    expect(await content(app)).toMatchObject({ text: 'keep', html: true, image: null })
    await expect.poll(() => nodeTexts(window)).toEqual(['Last'])

    await window.keyboard.press('2')
    await window.keyboard.press('d')
    await window.keyboard.press('d')

    await expect.poll(() => content(app)).toMatchObject({ text: 'Last', html: false, image: null })
  },
)

// @requirement PRODUCT.md §13.1
test(
  'copies the selected image with Cmd+C without moving the image caret',
  { tag: ['@boundary', '@native-clipboard'] },
  async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = node(window, 1)
    await editor.focus()
    await window.keyboard.press('j')
    await expect(editor).toHaveClass(/node-input-image-caret/)
    await window.evaluate(() => document.addEventListener('copy', (event) => event.preventDefault()))
    const expectedBitmap = await app.evaluate(
      ({ nativeImage }, bytes) => [...nativeImage.createFromBuffer(Buffer.from(bytes)).toBitmap()],
      [...onePixelPng],
    )
    await writeClipboardText(app, 'old')

    await window.keyboard.press('Meta+c')

    await expect
      .poll(() => content(app))
      .toEqual({
        text: '',
        html: false,
        image: { size: { width: 1, height: 1 }, bitmap: expectedBitmap },
      })
    await expect(editor).toBeFocused()
    await expect(editor).toHaveClass(/node-input-image-caret/)
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await window.keyboard.press('Meta+a')
    await window.keyboard.press('Meta+c')

    await expect.poll(() => content(app)).toEqual({ text: 'see https://example.com', html: true, image: null })
    unlockSystemClipboard()
  },
)

// The dd failure keeps its deletion and local put under the focused rule test "does not undo dd or lose its
// register when external copying fails"; this case owns the shared native write failure and retry.
// @requirement PRODUCT.md §20.2.26
test(
  'reports native copy failure, preserves the old clipboard and local yank, then retries',
  {
    tag: ['@boundary', '@native-clipboard'],
  },
  async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await writeClipboardText(app, 'keep')
    await app.evaluate(() => {
      let fail = true
      globalThis.__treeIpc.wrap('tree:write-clipboard-content', async (original, ...args) => {
        if (fail) {
          fail = false
          throw new Error('Synthetic native clipboard failure')
        }
        return original(...args)
      })
    })
    allowRendererError(/Operation failed:.*Synthetic native clipboard failure/)
    await node(window, 1).focus()

    await window.keyboard.press('y')
    await window.keyboard.press('y')

    await expect(window.locator('.save-error')).toContainText('Synthetic native clipboard failure')
    expect((await content(app)).text).toBe('keep')

    await window.keyboard.press('P')

    await expect
      .poll(() => nodeTexts(window))
      .toEqual(['see https://example.com', 'see https://example.com', '', '', 'Last'])

    await window.keyboard.press('y')
    await window.keyboard.press('y')

    await expect
      .poll(() => content(app))
      .toMatchObject({ text: 'see https://example.com\n    Excluded child', html: false })
  },
)
