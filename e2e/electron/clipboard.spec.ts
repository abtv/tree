// @editing-modes: both
import type { ElectronApplication, Locator } from '@playwright/test'
import {
  allowRendererError,
  attachmentFiles,
  clickApplicationMenuQuit,
  describeForEachEditingMode,
  exactMessage,
  expect,
  fireIdleSave,
  firePaste,
  idleSavePoll,
  launchTree,
  lockSystemClipboard,
  node,
  nodeTexts,
  parent,
  readPersisted,
  seedDocument,
  setCursor,
  test,
  tryReadPersisted,
  typeInto,
  unlockSystemClipboard,
  writeClipboardImage,
  writeClipboardImageAndText,
  writeClipboardTextAndHtml,
  writeClipboardText,
} from './fixtures'

// Wrap the registered handler so a delayed operation still exercises the real
// validation and native clipboard path. Injection is confined to the owned test app.
type ClipboardGate = typeof globalThis & { clipboardStarted?: boolean; releaseClipboard?: () => void }

async function selectForCut(field: Locator, start: number, end: number) {
  await field.evaluate(
    (element, range) => {
      const input = element as HTMLTextAreaElement
      input.focus()
      input.setSelectionRange(range.start, range.end)
      document.addEventListener(
        'cut',
        (event) => {
          event.preventDefault()
          event.stopImmediatePropagation()
        },
        true,
      )
    },
    { start, end },
  )
}

async function holdClipboard(app: ElectronApplication, channel: 'tree:read-clipboard' | 'tree:write-clipboard') {
  await app.evaluate((_, name) => {
    const control = globalThis as ClipboardGate
    const gate = new Promise<void>((resolve) => {
      control.releaseClipboard = resolve
    })
    globalThis.__treeIpc.wrap(name, async (original, ...args) => {
      control.clipboardStarted = true
      await gate
      return original(...args)
    })
  }, channel)
  return {
    waitForStart: () =>
      expect.poll(() => app.evaluate(() => (globalThis as ClipboardGate).clipboardStarted)).toBe(true),
    release: () => app.evaluate(() => (globalThis as ClipboardGate).releaseClipboard?.()),
  }
}

describeForEachEditingMode('clipboard (paste at the cursor)', () => {
  // @requirement PRODUCT.md §12
  test(
    'keeps typing and its undo step when a delayed paste is canceled',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const field = node(window, 1)
      const error = 'Operation failed: The paste could not finish because editing continued.'
      allowRendererError(exactMessage(error))
      await typeInto(field, 'abc')
      await setCursor(field, 3)
      const gate = await holdClipboard(app, 'tree:read-clipboard')
      await writeClipboardText(app, 'P')

      await firePaste(field)
      await gate.waitForStart()
      await setCursor(field, 0)
      await window.keyboard.type('X')
      await gate.release()

      await expect(window.getByText(error)).toBeVisible()
      unlockSystemClipboard()
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('Xabc')
      await window.keyboard.type('Y')
      await expect(field).toHaveValue('XYabc')
      await window.keyboard.press('Meta+z')
      await expect(field).toHaveValue('abc')
    },
  )

  // @requirement PRODUCT.md §14
  for (const count of [3, 160]) {
    test(
      `keeps native paste focus on the final decorated node (${count} lines)`,
      { tag: ['@boundary', '@native-clipboard'] },
      async ({ userDataDir }) => {
        const { app, window } = await launchTree(userDataDir)
        await typeInto(node(window, 1), 'left right')
        await setCursor(node(window, 1), 5)
        const lines = Array.from({ length: count }, (_, index) => `https://ab Pasted ${index + 1}`)
        await writeClipboardText(app, lines.join('\n'))

        await window.keyboard.press('Meta+v')

        const last = window.getByRole('textbox', { name: `Node ${count}`, exact: true })
        await expect(last).toHaveText(`${lines.at(-1)}right`)
        await expect(last).toBeFocused()
        await expect(last).toBeInViewport()
        unlockSystemClipboard()

        await window.keyboard.type('!')

        await expect(last).toHaveText(`${lines.at(-1)}!right`)
      },
    )
  }

  // @requirement PRODUCT.md §13
  test(
    'inserts plain clipboard text at the caret',
    { tag: ['@shared-clipboard-text', '@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)

      await typeInto(node(window, 1), 'abcdef')
      await setCursor(node(window, 1), 3)
      await writeClipboardText(app, 'XYZ')
      await firePaste(node(window, 1))

      await expect(node(window, 1)).toHaveValue('abcXYZdef')

      // Both native paste paths leave a qualifying shortcode literal (§20.12).
      await setCursor(node(window, 1), 9)
      await writeClipboardText(app, ' :cat')
      await window.keyboard.press('Meta+v')

      await expect(node(window, 1)).toHaveValue('abcXYZdef :cat')
      await expect(window.getByRole('listbox')).toHaveCount(0)

      await writeClipboardText(app, ' :rocket')
      await firePaste(node(window, 1))

      await expect(node(window, 1)).toHaveValue('abcXYZdef :cat :rocket')
      await expect(window.getByRole('listbox')).toHaveCount(0)
      unlockSystemClipboard()
    },
  )
})

// The tests below do not pass through an editing-mode divergence, so they run once. Representation
// choice, size bounds and HTML link parsing are covered by `clipboard.test.ts` and `clipboard-links.test.ts`.
test.describe('clipboard (mode-independent)', () => {
  // @requirement PRODUCT.md §13.1
  // @requirement PRODUCT.md §14
  test(
    'preserves later rich clipboard links when native text uses CRLF',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const first = 'https://one.example'
      const second = 'https://two.example'
      await window.clock.install()
      await writeClipboardTextAndHtml(
        app,
        `First\r\nSee ${first} now\r\n${second}`,
        `First<br>See <a href="${first}">${first}</a> now<br><a href="${second}">${second}</a>`,
      )

      await window.keyboard.press('Meta+v')

      await expect.poll(() => nodeTexts(window)).toEqual(['First', `See ${first} now`, second])
      await expect(window.getByRole('link', { name: first, exact: true })).toHaveAttribute('href', first)
      await expect(window.getByRole('link', { name: second, exact: true })).toHaveAttribute('href', second)
      await expect(node(window, 3)).toBeFocused()
      unlockSystemClipboard()

      await fireIdleSave(window)

      await expect
        .poll(() => readPersisted(userDataDir).document.roots.map((root) => root.links), idleSavePoll)
        .toEqual([
          undefined,
          [{ start: 4, end: 4 + first.length, url: first }],
          [{ start: 0, end: second.length, url: second }],
        ])
    },
  )

  // @requirement PRODUCT.md §12
  test(
    'rejects an oversized clipboard image before reading bytes and allows a later paste',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const editor = node(window, 1)

      await typeInto(editor, 'original')
      await writeClipboardImageAndText(app)
      allowRendererError(/^Operation failed: Clipboard image is too large \(maximum 25 MiB\)\.$/)
      // Keep the native clipboard read and production IPC handler. Override only the returned
      // image's metadata so the regression does not allocate an oversized image on the host.
      await app.evaluate(({ clipboard }) => {
        const originalRead = clipboard.read.bind(clipboard)
        const control = globalThis as typeof globalThis & { clipboardImageBytesRead?: boolean }
        control.clipboardImageBytesRead = false
        clipboard.read = async () => {
          clipboard.read = originalRead
          const items = await originalRead()
          return items.map((item) => ({
            types: item.types,
            getType: async (type: string) => {
              const blob = await item.getType(type)
              if (type !== 'image/png' || !(blob instanceof Blob)) return blob
              Object.defineProperty(blob, 'size', { value: 25 * 1024 * 1024 + 1 })
              const originalArrayBuffer = blob.arrayBuffer.bind(blob)
              blob.arrayBuffer = () => {
                control.clipboardImageBytesRead = true
                return originalArrayBuffer()
              }
              return blob
            },
          })) as Awaited<ReturnType<typeof clipboard.read>>
        }
      })
      await firePaste(editor)

      await expect(window.getByRole('alert')).toContainText('Clipboard image is too large (maximum 25 MiB).')
      await expect(editor).toHaveValue('original')
      await expect(window.getByAltText('Attached image')).toHaveCount(0)
      expect(attachmentFiles(userDataDir)).toEqual([])
      expect(
        await app.evaluate(
          () => (globalThis as typeof globalThis & { clipboardImageBytesRead?: boolean }).clipboardImageBytesRead,
        ),
      ).toBe(false)

      await writeClipboardImage(app)
      await firePaste(editor)

      await expect(window.getByAltText('Attached image')).toBeVisible()
      await expect(editor).toHaveValue('original')
    },
  )
})

describeForEachEditingMode('clipboard (selection, links, and cut)', () => {
  // @requirement PRODUCT.md §13.1
  test(
    'preserves a hyperlink through cut and paste between nodes',
    { tag: ['@shared-clipboard-link', '@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const first = node(window, 1)

      await first.pressSequentially('See ')
      await writeClipboardText(app, 'https://example.com')
      await firePaste(first)

      await expect(window.getByRole('link', { name: 'https://example.com' })).toHaveCount(1)

      await first.focus()

      await first.press('End')
      await first.pressSequentially(' now')

      await expect(first).toContainText('See https://example.com now')

      await window.keyboard.press('Meta+a')

      await expect(first).toHaveClass(/select-all/)

      await window.keyboard.press('Meta+x')

      await expect(window.getByRole('link')).toHaveCount(0)

      await node(window, 1).focus()

      await window.keyboard.press('Enter')
      await firePaste(node(window, 2))

      await expect(node(window, 2)).toContainText('See https://example.com now')
      await expect(window.getByRole('link', { name: 'https://example.com' })).toHaveCount(1)
    },
  )

  test(
    'copies a hyperlink and pastes it into another node with its link preserved',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const first = node(window, 1)
      const urls = ['https://example.com', ...Array.from({ length: 100 }, (_, i) => `https://example.test/${i}`)]
      // The first link touches a letter, so plain-text URL detection cannot recreate it.
      const text = `See X${urls.join(' ')} now`

      await first.pressSequentially('See ')
      await writeClipboardTextAndHtml(
        app,
        `X${urls.join(' ')}`,
        `X${urls.map((url) => `<a href="${url}">${url}</a>`).join(' ')}`,
      )
      await firePaste(first)
      await expect(first.locator('a')).toHaveCount(urls.length)
      await setCursor(first, text.length - 4)
      await window.keyboard.type(' now')
      await expect(first).toHaveText(text)

      await window.keyboard.press('Meta+a')
      await expect(first).toHaveClass(/select-all/)
      await window.keyboard.press('Meta+c')
      await setCursor(first, text.length)
      await window.keyboard.press('Enter')
      await firePaste(node(window, 2))

      await expect(first).toHaveText(text)
      await expect(node(window, 2)).toHaveText(text)
      await expect(window.getByRole('link', { name: 'https://example.com' })).toHaveCount(2)
      await expect(node(window, 2).locator('a')).toHaveCount(urls.length)
      await expect(node(window, 2).locator('a').last()).toHaveAttribute('href', urls.at(-1)!)
    },
  )
})

// Multiline splitting, image-over-text preference and an image pasted onto an image node are rules of
// `editor-clipboard-transitions.test.ts` and `clipboard.test.ts`; the native multiline paste above and the
// oversized image with text keep their real clipboard reads.
test.describe('clipboard (mode-independent, second part)', { tag: ['@boundary', '@native-clipboard'] }, () => {
  // @requirement PRODUCT.md §15
  test('pastes an image as an attachment', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect(window.getByAltText('Attached image')).toBeVisible()
    await expect(node(window, 1)).toHaveValue('')
    await expect.poll(() => attachmentFiles(userDataDir)).toHaveLength(1)
  })

  test('cancels a cut when the node changes during the clipboard write', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await lockSystemClipboard()
    allowRendererError(/^Operation failed: The cut could not finish because the text changed\.$/)
    const editor = node(window, 1)

    await typeInto(editor, 'abc')
    await selectForCut(editor, 1, 2)
    const gate = await holdClipboard(app, 'tree:write-clipboard')
    await window.keyboard.press('Meta+x')
    await gate.waitForStart()

    await setCursor(editor, 0)
    await editor.pressSequentially('X')

    await expect(editor).toHaveValue('Xabc')

    await gate.release()

    await expect(editor).toHaveValue('Xabc')
    await expect(window.getByText('Operation failed: The cut could not finish because the text changed.')).toBeVisible()
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('b')

    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await clickApplicationMenuQuit(app)
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('Xabc')
  })
})

test.describe('clipboard in Vim Replace', { tag: ['@boundary', '@native-clipboard'] }, () => {
  // @requirement PRODUCT.md §13.1
  test('preserves a new Replace session when a delayed cut finishes', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'target', text: 'abcdef', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'target' },
    })
    const { app, window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })
    await window.clock.install()
    const field = node(window, 1)
    const error = 'Operation failed: The cut could not finish because the text changed.'
    allowRendererError(exactMessage(error))
    const gate = await holdClipboard(app, 'tree:write-clipboard')
    await selectForCut(field, 0, 2)
    await lockSystemClipboard()

    await field.press('Meta+x')
    await gate.waitForStart()
    await setCursor(field, 3)
    await field.press('R')
    await window.keyboard.type('X')
    await expect(field).toHaveValue('abcXef')
    await gate.release()

    await expect(window.getByText(error)).toBeVisible()
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('ab')
    unlockSystemClipboard()
    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
    await expect(field).toBeFocused()
    await expect(field).toHaveJSProperty('selectionStart', 4)

    await field.press('Escape')
    await fireIdleSave(window)
    await expect.poll(() => tryReadPersisted(userDataDir)?.document.roots[0]?.text, idleSavePoll).toBe('abcXef')

    await field.press('u')
    await expect(field).toHaveValue('abcdef')
  })

  for (const editor of ['plain row', 'decorated parent'] as const) {
    // @requirement PRODUCT.md §12
    test(`preserves a new Replace session when a delayed paste returns to a ${editor}`, async ({ userDataDir }) => {
      const heading = editor === 'decorated parent'
      const original = heading ? 'abc https://ab' : 'abc'
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'target',
              text: original,
              ...(heading ? { links: [{ start: 4, end: 14, url: 'https://ab' }] } : {}),
              children: [{ id: 'child', text: 'Child', children: [] }],
            },
          ],
        },
        location: { currentParentId: heading ? 'target' : null, selectedNodeId: 'target' },
      })
      const { app, window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })
      await window.clock.install()
      const field = heading ? parent(window) : node(window, 1)
      const textProperty = heading ? 'textContent' : 'value'
      await setCursor(field, 0)
      const error = 'Operation failed: The paste could not finish because editing continued.'
      allowRendererError(exactMessage(error))
      const gate = await holdClipboard(app, 'tree:read-clipboard')
      await writeClipboardText(app, 'P')

      await firePaste(field)
      await gate.waitForStart()
      await field.press('R')
      await window.keyboard.type('X')
      const draft = 'X' + original.slice(1)
      await expect(field).toHaveJSProperty(textProperty, draft)
      await gate.release()

      await expect(window.getByText(error)).toBeVisible()
      unlockSystemClipboard()
      await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
      await expect(field).toHaveJSProperty(textProperty, draft)
      await window.keyboard.type('Y')
      await field.press('Escape')
      const committed = 'XY' + original.slice(2)
      await expect(field).toHaveJSProperty(textProperty, committed)
      await fireIdleSave(window)
      await expect.poll(() => tryReadPersisted(userDataDir)?.document.roots[0]?.text, idleSavePoll).toBe(committed)

      await field.press('u')
      await expect(field).toHaveJSProperty(textProperty, original)
    })
  }
})
