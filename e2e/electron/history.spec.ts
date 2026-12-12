// @editing-modes: independent
import { existsSync } from 'node:fs'
import {
  attachmentPath,
  dragRow,
  expect,
  firePaste,
  launchTree,
  node,
  nodeTexts,
  readPersisted,
  seedDocument,
  setCursor,
  test,
  tryReadPersisted,
  typeInto,
  writeClipboardImage,
  writeClipboardText,
} from './fixtures'

// Structural history, node identity and changed-line reveal run with trusted Chromium input in
// src/renderer/structure-history.browser.test.tsx. Keep real row capture and paste boundaries here.
test.describe('undo and redo (mode-independent)', () => {
  // @requirement PRODUCT.md §10
  test('undoes and redoes sibling reordering', { tag: ['@linux', '@input'] }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: ['A', 'B', 'C', 'D'].map((text) => ({ id: text, text, children: [] })) },
      location: { currentParentId: null, selectedNodeId: 'D' },
    })
    const { window } = await launchTree(userDataDir)

    await expect(node(window, 4)).toBeFocused()
    expect(await nodeTexts(window)).toEqual(['A', 'B', 'C', 'D'])

    await dragRow(window, 3, 1)

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'D', 'B', 'C'])

    await window.keyboard.press('Meta+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'B', 'C', 'D'])

    await window.keyboard.press('Meta+Shift+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'D', 'B', 'C'])
  })

  test('undoes and redoes text and multiline paste', { tag: ['@linux', '@boundary'] }, async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await typeInto(node(window, 1), 'ab')
    await setCursor(node(window, 1), 2)
    await writeClipboardText(app, 'XYZ')
    await firePaste(node(window, 1))

    await expect(node(window, 1)).toHaveValue('abXYZ')

    await window.keyboard.press('Meta+z')

    await expect(node(window, 1)).toHaveValue('ab')

    await window.keyboard.press('Meta+Shift+z')

    await expect(node(window, 1)).toHaveValue('abXYZ')

    await setCursor(node(window, 1), 0)
    await writeClipboardText(app, 'one\ntwo')
    await firePaste(node(window, 1))

    await expect(window.locator('[aria-label^="Node "]')).toHaveCount(2)
    expect(await nodeTexts(window)).toEqual(['one', 'twoabXYZ'])

    await window.keyboard.press('Meta+z')

    await expect(window.locator('[aria-label^="Node "]')).toHaveCount(1)
    await expect(node(window, 1)).toHaveValue('abXYZ')

    await window.keyboard.press('Meta+Shift+z')

    await expect(window.locator('[aria-label^="Node "]')).toHaveCount(2)
    expect(await nodeTexts(window)).toEqual(['one', 'twoabXYZ'])
  })

  test('undoes and redoes image paste and image-bearing deletion', { tag: '@boundary' }, async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect(window.getByAltText('Attached image')).toHaveCount(1)
    await expect
      .poll(() => tryReadPersisted(userDataDir)?.document.roots[0]?.attachment?.id)
      .toEqual(expect.any(String))

    const attachmentId = readPersisted(userDataDir).document.roots[0]!.attachment!.id

    await window.keyboard.press('Meta+z')

    await expect(window.getByAltText('Attached image')).toHaveCount(0)

    await window.keyboard.press('Meta+Shift+z')

    await expect(window.getByAltText('Attached image')).toHaveCount(1)
    expect(readPersisted(userDataDir).document.roots[0]?.attachment?.id).toBe(attachmentId)

    await node(window, 1).press('Meta+Backspace')

    await expect(window.getByAltText('Attached image')).toHaveCount(0)

    await window.keyboard.press('Meta+z')

    await expect(window.getByAltText('Attached image')).toHaveCount(1)
    expect(readPersisted(userDataDir).document.roots[0]?.attachment?.id).toBe(attachmentId)
    expect(existsSync(attachmentPath(userDataDir, attachmentId))).toBe(true)
  })
})
