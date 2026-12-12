// @editing-modes: vim
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  attachmentPath,
  expect,
  firePaste,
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
import { doubleClickDragText } from './text-pointer'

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

// Vim text-command rules, counts, repeats and undo grouping are owned by the focused suites named in
// docs/VIM_CONFORMANCE.md. These cases keep the Electron representatives: the rich editor and physical
// shifted-key order of Normal commands, native text-editing keys, application shortcuts, pointer and blur
// interruptions, the system clipboard and committed Replace baselines.
test.describe('Vim editing: text editing', () => {
  // @requirement PRODUCT.md §20.2.6
  test('keeps a native word drag distinct from a Replace click', { tag: '@input' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'root', text: 'alpha beta gamma', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const { window } = await launchTree(userDataDir)
    const editor = node(window, 1)
    await pressShifted(window, 'R')

    await doubleClickDragText(window, editor, 13, 2)

    await expect(editor).toHaveJSProperty('selectionStart', 0)
    await expect(editor).toHaveJSProperty('selectionEnd', 16)
    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

    await window.keyboard.type('X')
    await window.keyboard.press('Escape')

    expect(await editor.inputValue()).toBe('Xlpha beta gamma')
  })

  // @requirement PRODUCT.md §20.2.16
  test(
    'restores the Normal caret after a counted change across an empty line',
    { tag: '@render' },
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

      await window.keyboard.press('c')
      await window.keyboard.press('2')
      await pressShifted(window, 'W')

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
      await editor.screenshot({ path: testInfo.outputPath('counted-change-after-empty-line.png') })

      await window.keyboard.press('u')

      await expect(editor).toHaveValue(text)
    },
  )

  // @requirement PRODUCT.md §4.3
  test(
    'deletes, replaces, puts after and overwrites a joined emoji whole (rich)',
    { tag: '@input' },
    async ({ userDataDir }) => {
      const prefix = '2026-10-09'
      const emoji = '👩🏽‍🚀'
      // A date as the first word renders the rich editor without shifting any character offset.
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'first', text: `${prefix} ${emoji}z`, children: [] }] },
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

      await window.keyboard.press('u')
      await expect.poll(value).toBe(`${prefix} ${emoji}z`)
      await setCursor(editor, onEmoji)

      // Replace mode overwrites the whole emoji with one typed character.
      await window.keyboard.press('R')
      await window.keyboard.type('Q')
      await window.keyboard.press('Escape')

      await expect.poll(value).toBe(`${prefix} Qz`)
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

    test(
      'does not repeat an Insert session interrupted by pointer focus',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'a', text: 'a', children: [] },
              { id: 'b', text: 'b', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'a' },
        })
        const { window } = await launchTree(userDataDir)
        const first = node(window, 1)
        await first.focus()

        await setCursor(first, 0)
        await first.press('i')
        await typeInto(first, 'X')
        const second = node(window, 2)

        await second.click()
        await window.keyboard.press('Escape')
        await window.keyboard.press('.')

        // The pointer focus interrupted the session, so `.` records nothing and both nodes are unchanged.
        await expect(second).toHaveValue('b')
        await expect(first).toHaveValue('Xa')
      },
    )

    // @requirement PRODUCT.md §20.2.4
    test(
      'shows an underline caret only in Replace in plain and linked editors',
      { tag: ['@linux', '@render'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'plain', text: 'abcdef', children: [] },
              {
                id: 'linked',
                text: 'abcdef',
                links: [{ start: 1, end: 4, url: 'https://example.org' }],
                children: [],
              },
              { id: 'empty', text: '', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'plain' },
        })
        const { window } = await launchTree(userDataDir)
        const plain = node(window, 1)
        const linked = node(window, 2)
        const empty = node(window, 3)

        await window.keyboard.press('l')
        await window.keyboard.press('R')

        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
        await expect(plain).toBeFocused()
        await expect(plain).toHaveCSS('caret-shape', 'underscore')

        await linked.click({ position: { x: 18, y: 8 } })

        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
        await expect(linked).toBeFocused()
        await expect(linked).toHaveCSS('caret-shape', 'underscore')

        await empty.click({ position: { x: 8, y: 8 } })

        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
        await expect(empty).toBeFocused()
        await expect(empty).toHaveCSS('caret-shape', 'underscore')

        await window.keyboard.press('Escape')
        await window.keyboard.press('i')

        await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
        await expect(empty).toBeFocused()
        await expect(empty).toHaveCSS('caret-shape', 'auto')
      },
    )

    // Pending and empty buffers, the plain editor and the same node remain in the focused hook matrix, and
    // src/renderer/vim-text-editing.browser.test.tsx double-clicks the other combinations with trusted input.
    test(
      'continues Replace after double-click word selection (rich, pending true)',
      { tag: ['@input', '@render'] },
      async ({ userDataDir }) => {
        const suffix = ' https://example.com'
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: `one word tail${suffix}`, children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 0)
        await window.keyboard.press('R')
        await window.keyboard.type('X')

        await editor.dblclick({ position: { x: 55, y: 8 } })
        const selectedWord = () =>
          editor.evaluate((element) =>
            element instanceof HTMLTextAreaElement
              ? element.value.slice(element.selectionStart, element.selectionEnd)
              : document.getSelection()?.toString(),
          )

        await expect.poll(selectedWord).toBe('word')
        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
        await expect(window.locator('.node-list')).toHaveScreenshot('vim-replace-word-selection.png')

        await window.keyboard.type('Y')
        const text = () =>
          editor.evaluate((element) => (element instanceof HTMLTextAreaElement ? element.value : element.textContent))

        await expect.poll(text).toBe(`Xne Y tail${suffix}`)

        await window.keyboard.type('Z')

        await expect.poll(text).toBe(`Xne YZtail${suffix}`)

        await window.keyboard.press('Escape')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

        await window.keyboard.press('Meta+z')

        await expect.poll(text).toBe(`Xne word tail${suffix}`)

        await window.keyboard.press('Meta+z')

        await expect.poll(text).toBe(`one word tail${suffix}`)
      },
    )

    test(
      "continues Replace after double-clicking another node's word (plain)",
      { tag: '@input' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'root', text: 'start', children: [] },
              { id: 'peer', text: 'one word tail', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const source = node(window, 1)
        await source.focus()

        await setCursor(source, 0)
        await window.keyboard.press('R')
        await window.keyboard.type('X')
        const destination = node(window, 2)

        await destination.dblclick({ position: { x: 55, y: 8 } })

        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
        await expect(source).toHaveValue('Xtart')

        await window.keyboard.type('YZ')

        await expect(destination).toHaveValue('one YZtail')

        await window.keyboard.press('Escape')
        await window.keyboard.press('Meta+z')

        await expect(destination).toHaveValue('one word tail')

        await window.keyboard.press('Meta+z')

        await expect(source).toHaveValue('start')
      },
    )

    test(
      'moves buffered Replace from a linked editor to the clicked text in another node',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        const url = 'https://example.org'
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'one', text: 'alpha ' + url, links: [{ start: 6, end: 6 + url.length, url }], children: [] },
              { id: 'two', text: 'needle', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'one' },
        })
        const { window } = await launchTree(userDataDir)
        await window.keyboard.type('0lRZ')
        const next = node(window, 2)

        await next.click({ position: { x: 12, y: 8 } })

        await expect(next).toBeFocused()
        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
        const caret = await next.evaluate((element) => (element as HTMLTextAreaElement).selectionStart)
        await window.keyboard.type('Q')
        await window.keyboard.press('Escape')
        await expect(next).toHaveValue('needle'.slice(0, caret) + 'Q' + 'needle'.slice(caret + 1))
        await window.keyboard.press('Meta+z')
        await expect(next).toHaveValue('needle')
        await expect(node(window, 1)).toHaveText('aZpha ' + url)
      },
    )

    // @requirement PRODUCT.md §20.2.6
    test(
      'continues Replace at the clicked caret of the same node and undoes each click-separated edit',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: 'abcdef', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 2)
        await window.keyboard.press('R')
        await window.keyboard.type('X')
        await editor.click({ position: { x: 1, y: 8 } })

        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

        await window.keyboard.type('Y')

        await expect(editor).toHaveValue('YbXdef')

        await window.keyboard.press('Escape')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

        await window.keyboard.press('Meta+z')

        await expect(editor).toHaveValue('abXdef')

        await window.keyboard.press('Meta+z')

        await expect(editor).toHaveValue('abcdef')
      },
    )

    // @requirement PRODUCT.md §20.2.6
    test(
      'continues Replace in another node after committing the pending replacement',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'root', text: 'abcd', children: [] },
              { id: 'peer', text: 'peer', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 0)
        await window.keyboard.press('R')
        await window.keyboard.type('X')
        await node(window, 2).click({ position: { x: 1, y: 8 } })

        await expect(node(window, 2)).toBeFocused()
        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

        await window.keyboard.type('Y')

        await expect(editor).toHaveValue('Xbcd')
        await expect(node(window, 2)).toHaveValue('Yeer')

        await window.keyboard.press('Escape')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(node(window, 2)).toHaveValue('Yeer')
      },
    )

    // @requirement PRODUCT.md §20.2.6
    test(
      'continues Replace in another node when nothing was typed yet',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'root', text: 'abcd', children: [] },
              { id: 'peer', text: 'peer', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 0)
        await window.keyboard.press('R')
        await node(window, 2).click({ position: { x: 1, y: 8 } })
        await window.keyboard.type('Y')

        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
        await expect(editor).toHaveValue('abcd')
        await expect(node(window, 2)).toHaveValue('Yeer')
      },
    )

    // @requirement PRODUCT.md §20.2.6
    test(
      'ends Replace when a press in another node drags a text selection',
      { tag: '@input' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'root', text: 'abcd', children: [] },
              { id: 'peer', text: 'peer text here', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 0)
        await window.keyboard.press('R')
        await window.keyboard.type('X')
        const source = await editor.boundingBox()
        if (source === null) throw new Error('The source node was not rendered.')

        await window.mouse.move(source.x + 2, source.y + source.height / 2)
        await window.mouse.down()
        await window.mouse.move(source.x + 32, source.y + source.height / 2, { steps: 5 })
        await window.mouse.up()

        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
        await expect(editor).toHaveJSProperty('selectionStart', 0)
        expect(await editor.evaluate((el: HTMLTextAreaElement) => el.selectionEnd)).toBeGreaterThan(1)

        await window.keyboard.type('Y')

        await expect(editor).toHaveValue('Ybcd')

        const box = await node(window, 2).boundingBox()
        if (box === null) throw new Error('The peer node was not rendered.')

        await window.mouse.move(box.x + 2, box.y + box.height / 2)
        await window.mouse.down()
        await window.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 5 })
        await window.mouse.up()

        await expect(editor).toHaveValue('Ybcd')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      },
    )

    test(
      'clears the image caret when a pending Replace session commits on blur',
      { tag: '@input' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'root', text: 'abcd', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
              { id: 'peer', text: 'peer', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        seedAttachmentImage(userDataDir, 'image')
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 1)
        await editor.press('j')
        await window.keyboard.press('R')
        await window.keyboard.type('X')
        await node(window, 2).click()

        await expect(editor).toHaveValue('abcdX')
        await expect(editor).not.toHaveClass(/node-input-image-caret/)
        await expect(node(window, 2)).toBeFocused()
        await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
      },
    )

    // The only Electron case for leaving an entered image caret through Replace and Escape (DEVELOPMENT.md §8
    // image-caret invariant); the attachment renders from a real file.
    test(
      'leaves an image caret on replacement text after Escape',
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

        await window.keyboard.press('R')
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

  // Fresh applications: Playwright media emulation survives renderer reload.
  test.describe(() => {
    test.use({ sharedApplicationReset: 'off' })

    test(
      'activates the image caret when a same-node pointer click commits a Replace session',
      { tag: ['@input', '@render'] },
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

        await window.keyboard.press('R')
        await window.keyboard.type('X')
        await editor.click()
        await window.keyboard.press('Escape')

        await expect(editor).toHaveValue('abcdX')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(editor).toHaveClass(/node-input-image-caret/)

        const nodeList = window.locator('.node-list')
        const nodeListBounds = await nodeList.boundingBox()

        expect(nodeListBounds).not.toBeNull()
        await expect(window).toHaveScreenshot('vim-replace-click-image-caret-light.png', { clip: nodeListBounds! })

        await window.emulateMedia({ colorScheme: 'dark' })
        const darkNodeListBounds = await nodeList.boundingBox()

        expect(darkNodeListBounds).not.toBeNull()
        await expect(window).toHaveScreenshot('vim-replace-click-image-caret-dark.png', { clip: darkNodeListBounds! })
      },
    )

    test(
      'undoes a pending Replace-mode edit and focuses the restored text',
      { tag: ['@input', '@render'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'root', text: 'abcd', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
              { id: 'peer', text: 'peer', children: [] },
            ],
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

        await window.keyboard.press('R')
        await window.keyboard.type('XY')

        await expect(editor).toHaveValue('abcdXY')

        await window.keyboard.press('Meta+z')

        await expect(editor).toHaveValue('abcd')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        // The undone replacement started at offset 4, which is this node's image character, so the
        // caret lands back on the image the replacement was typed from.
        await expect(editor).toHaveClass(/node-input-image-caret/)

        const restoredList = window.locator('.node-list')
        const lightBounds = await restoredList.boundingBox()

        expect(lightBounds).not.toBeNull()
        await expect(window).toHaveScreenshot('vim-replace-undo-light.png', { clip: lightBounds! })

        await window.emulateMedia({ colorScheme: 'dark' })
        const darkBounds = await restoredList.boundingBox()

        expect(darkBounds).not.toBeNull()
        await expect(window).toHaveScreenshot('vim-replace-undo-dark.png', { clip: darkBounds! })
      },
    )
  })

  test.describe(() => {
    test.use({ sharedApplicationReset: sharedApplicationAdopted() })

    test(
      'ends a pending Replace session on Cmd+Shift+Z with a valid Normal caret',
      { tag: ['@linux', '@input'] },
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

        await window.keyboard.press('R')
        await window.keyboard.type('XY')

        await window.keyboard.press('Meta+Shift+z')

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

    test(
      'commits a pending Replace session before entering the node with its enter control',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [{ id: 'root', text: 'ab', children: [{ id: 'child', text: 'child', children: [] }] }],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 0)
        await window.keyboard.press('R')
        await window.keyboard.type('X')

        await window.getByRole('button', { name: 'Enter node 1' }).click()

        const parent = window.getByRole('textbox', { name: 'Current parent' })

        await expect(parent).toHaveValue('Xb')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      },
    )

    test(
      'commits a pending Replace session before Cmd+Backspace deletes the node',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'root', text: 'ab', children: [] },
              { id: 'peer', text: 'peer', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 0)
        await window.keyboard.press('R')
        await window.keyboard.type('X')

        await window.keyboard.press('Meta+Backspace')

        await expect(node(window, 1)).toHaveValue('peer')

        await window.keyboard.press('Meta+z')

        await expect(node(window, 1)).toHaveValue('Xb')
      },
    )

    test(
      'commits a pending Replace session before Cmd+V pastes at the typed end',
      { tag: '@boundary' },
      async ({ userDataDir }) => {
        await lockSystemClipboard()
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: 'abcd', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { app, window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 2)
        await window.keyboard.press('R')
        await window.keyboard.type('X')

        await expect(editor).toHaveValue('abXd')

        await writeClipboardText(app, 'PASTED')
        // Suppress Chromium's native paste so only the application's command can change the text.
        await window.evaluate(() => {
          document.addEventListener('paste', (event) => event.preventDefault(), true)
        })

        await window.keyboard.press('Meta+v')

        await expect(editor).toHaveValue('abXPASTEDd')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      },
    )

    test(
      'commits a pending Replace session before the native paste fallback',
      { tag: '@boundary' },
      async ({ userDataDir }) => {
        await lockSystemClipboard()
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: 'abcd', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { app, window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 2)
        await window.keyboard.press('R')
        await window.keyboard.type('X')

        await expect(editor).toHaveValue('abXd')

        await writeClipboardText(app, 'PASTED')

        await firePaste(editor)

        await expect(editor).toHaveValue('abXPASTEDd')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      },
    )

    test(
      'commits a pending Replace session before Cmd+A selects all',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: 'abcd', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 2)
        await window.keyboard.press('R')
        await window.keyboard.type('X')

        await expect(editor).toHaveValue('abXd')

        await window.keyboard.press('Meta+a')

        // The select-all feedback render must not rewind the committed replacement to the stored text.
        await expect(editor).toHaveValue('abXd')
        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        await expect(editor).toHaveJSProperty('selectionStart', 0)
        await expect(editor).toHaveJSProperty('selectionEnd', 4)
      },
    )

    test(
      'commits a pending Replace session before Cmd+A and Cmd+X cut the visible selection',
      { tag: '@boundary' },
      async ({ userDataDir }) => {
        await lockSystemClipboard()
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: 'abcd', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { app, window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 2)
        await window.keyboard.press('R')
        await window.keyboard.type('X')

        await expect(editor).toHaveValue('abXd')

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

    test(
      'does not record a plain Insert session as repeatable after entering the node with its enter control',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [{ id: 'root', text: 'ab', children: [{ id: 'child', text: 'child', children: [] }] }],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await setCursor(editor, 0)
        await editor.press('i')
        await window.keyboard.type('X')

        await window.getByRole('button', { name: 'Enter node 1' }).click()

        const childEditor = node(window, 1)

        await expect(childEditor).toHaveValue('child')

        await window.keyboard.press('Escape')
        await window.keyboard.press('.')

        await expect(childEditor).toHaveValue('child')

        const parent = window.getByRole('textbox', { name: 'Current parent' })

        await expect(parent).toHaveValue('Xab')
      },
    )

    // @requirement PRODUCT.md §20.2.10
    // @requirement PRODUCT.md §20.2.27
    test(
      'keeps shifted S as a Normal substitute but leaves the Visual selection unchanged',
      { tag: '@input' },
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

  // Fresh application: this seed starts inside a nested location.
  test(
    'does not record a plain Insert session as repeatable after a breadcrumb navigates to an ancestor',
    { tag: ['@linux', '@input'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'ab', children: [] }] }],
        },
        location: { currentParentId: 'root', selectedNodeId: 'child' },
      })
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await editor.focus()

      await setCursor(editor, 0)
      await editor.press('i')
      await window.keyboard.type('X')

      await window.getByRole('button', { name: 'Top level' }).click()

      const rootEditor = node(window, 1)

      await expect(rootEditor).toHaveValue('Root')

      await window.keyboard.press('Escape')
      await window.keyboard.press('.')

      await expect(rootEditor).toHaveValue('Root')
    },
  )

  test.describe('shared text-editing reset', { tag: '@boundary' }, () => {
    test.use({ sharedApplicationReset: sharedApplicationAdopted() })

    for (const mode of ['Visual', 'Replace'] as const) {
      test(`poisons ${mode} state and the text register before reset`, async ({ userDataDir }) => {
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

        await editor.press(mode === 'Visual' ? 'v' : 'R')
        if (mode === 'Replace') await window.keyboard.type('X')

        await expect(window.getByLabel('Vim mode')).toHaveText(mode.toUpperCase())
      })

      test(`starts clean after ${mode} register and clipboard poison`, async ({ userDataDir }) => {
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
