// @editing-modes: both
import { existsSync } from 'node:fs'
import {
  attachmentPath,
  describeForEachEditingMode,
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

// Vim resolves its pending Insert session before Cmd+Z and Cmd+Shift+Z, so the native text, creation and split
// history keeps both modes. App.history-identity.test.tsx checks complete split documents and restored identities
// through the real App and store.
describeForEachEditingMode('undo and redo', ({ mode }) => {
  test('undoes and redoes a text edit, a node creation and a split', { tag: '@input' }, async ({ userDataDir }) => {
    const { window } = await launchTree(userDataDir)
    const rows = window.locator('[aria-label^="Node "]')

    await typeInto(node(window, 1), 'Current')

    await expect(node(window, 1)).toHaveValue('Current')

    await window.keyboard.press('Meta+z')

    await expect(node(window, 1)).toHaveValue('')

    await window.keyboard.press('Meta+Shift+z')

    await expect(node(window, 1)).toHaveValue('Current')

    // A node created right after typing is a step of its own, so its Undo keeps the typed text.
    await setCursor(node(window, 1), 'Current'.length)
    await typeInto(node(window, 1), '!')
    await window.keyboard.press('Enter')

    await expect(rows).toHaveCount(2)

    await window.keyboard.press('Meta+z')

    await expect(rows).toHaveCount(1)
    await expect(node(window, 1)).toHaveValue('Current!')

    await setCursor(node(window, 1), 3)
    await window.keyboard.press('Enter')

    await expect(node(window, 1)).toHaveValue('Cur')
    await expect(node(window, 2)).toHaveValue('rent!')

    await window.keyboard.press('Meta+z')

    await expect(rows).toHaveCount(1)
    await expect(node(window, 1)).toHaveValue('Current!')

    await window.keyboard.press('Meta+Shift+z')

    await expect(node(window, 1)).toHaveValue('Cur')
    await expect(node(window, 2)).toHaveValue('rent!')
  })

  // @requirement PRODUCT.md §10
  test(
    'reveals the changed line after leaving its parent and after scrolling away',
    { tag: ['@input', '@render'] },
    async ({ userDataDir }, testInfo) => {
      const lines = 70
      const prefix = 'Before the change\n'.repeat(lines)
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'branch',
              text: 'Edited branch',
              children: [{ id: 'edited', text: `${prefix}Target`, children: [] }],
            },
            { id: 'elsewhere', text: 'Another node', children: [] },
          ],
        },
        location: { currentParentId: 'branch', selectedNodeId: 'edited' },
      })
      const { window } = await launchTree(userDataDir)
      const edited = window.locator('[data-node-id="edited"] .node-input')
      await setCursor(edited, prefix.length)
      await typeInto(edited, 'New ')
      await expect(edited).toHaveValue(`${prefix}New Target`)
      if (mode === 'vim') await window.keyboard.press('Escape')

      await window.keyboard.press('Meta+,')
      await window.keyboard.press(mode === 'vim' ? 'j' : 'ArrowDown')
      await expect(node(window, 2)).toBeFocused()
      await expect(edited).toHaveCount(0)

      const changedLineVisible = () =>
        edited.evaluate((field, line) => {
          const area = field.closest('.scroll-viewport')!.getBoundingClientRect()
          const bounds = field.getBoundingClientRect()
          const style = getComputedStyle(field)
          const height = Number.parseFloat(style.lineHeight)
          const top = bounds.top + Number.parseFloat(style.paddingTop) + line * height - field.scrollTop
          return top >= area.top - 1 && top + height <= area.bottom + 1
        }, lines)

      await window.keyboard.press(mode === 'vim' ? 'u' : 'Meta+z')

      await expect(edited).toBeFocused()
      await expect(edited).toHaveValue(`${prefix}Target`)
      await expect.poll(changedLineVisible).toBe(true)
      await window.screenshot({ path: testInfo.outputPath('history-undo-revealed.png') })

      await window.locator('.scroll-viewport').evaluate((viewport) => {
        viewport.scrollTop = 0
      })
      await expect.poll(changedLineVisible).toBe(false)
      await window.keyboard.press(mode === 'vim' ? 'Control+r' : 'Meta+Shift+z')

      await expect(edited).toBeFocused()
      await expect(edited).toHaveValue(`${prefix}New Target`)
      await expect.poll(changedLineVisible).toBe(true)
      await window.screenshot({ path: testInfo.outputPath('history-redo-revealed.png') })
    },
  )
})

// The tests below do not pass through an editing-mode divergence, so they run once.
test.describe('undo and redo (mode-independent)', () => {
  // @requirement PRODUCT.md §10
  // @requirement PRODUCT.md §18
  test('undoes and redoes node and subtree deletion with stable IDs', { tag: '@input' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'a', text: 'A', children: [] },
          { id: 'b', text: 'B', children: [] },
          { id: 'c', text: 'C', children: [{ id: 'work', text: 'Work', children: [] }] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    const { window } = await launchTree(userDataDir)
    const rowId = (index: number) => window.locator('.node-row').nth(index).getAttribute('data-node-id')

    await expect(node(window, 2)).toBeFocused()

    await window.keyboard.press('Meta+Backspace')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'C'])

    await window.keyboard.press('Meta+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'B', 'C'])
    expect(await rowId(1)).toBe('b')

    await window.keyboard.press('Meta+Shift+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'C'])

    await window.keyboard.press('Meta+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'B', 'C'])

    // Deleting C removes its child too; Undo restores both identities.
    await node(window, 3).focus()

    await window.keyboard.press('Meta+Backspace')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'B'])

    await window.keyboard.press('Meta+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'B', 'C'])
    expect(await rowId(2)).toBe('c')

    await node(window, 3).focus()

    await window.keyboard.press('Meta+.')

    await expect(node(window, 1)).toHaveValue('Work')
    expect(await rowId(0)).toBe('work')

    await window.keyboard.press('Meta+,')

    await window.keyboard.press('Meta+Shift+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['A', 'B'])
  })

  test('undoes and redoes sibling reordering', { tag: '@input' }, async ({ userDataDir }) => {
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

  test('undoes and redoes text and multiline paste', { tag: '@boundary' }, async ({ userDataDir }) => {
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
