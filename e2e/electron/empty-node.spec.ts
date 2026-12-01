// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  node,
  nodeTexts,
  seedDocument,
  setCursor,
  test,
} from './fixtures'

// Empty-node deletion destinations and their undo live in src/renderer/App.structure.test.tsx and the store tests;
// inline-expansion.spec.ts keeps native Backspace on an empty row with Cmd+Z in both modes.
test.describe('Backspace on empty nodes (one editing mode)', () => {
  test('joins a linked row into a plain row and places the caret in the replacement rich editor', async ({
    userDataDir,
  }) => {
    const url = 'https://example.com'
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'plain', text: 'See ', children: [] },
          { id: 'linked', text: url, links: [{ start: 0, end: url.length, url }], children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'linked' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'insert' })
    await node(window, 2).focus()
    await setCursor(node(window, 2), 0)

    await window.keyboard.press('Backspace')

    await expect.poll(() => nodeTexts(window)).toEqual([`See ${url}`])
    const editor = node(window, 1)
    await expect(editor).toHaveAttribute('contenteditable', 'true')
    await expect(editor).toBeFocused()
    await expect(editor.getByRole('link')).toHaveAttribute('href', url)
    await expect
      .poll(() =>
        editor.evaluate((element) => {
          const selection = element.ownerDocument.getSelection()
          if (!selection?.isCollapsed || selection.rangeCount === 0) return -1
          const range = selection.getRangeAt(0).cloneRange()
          range.selectNodeContents(element)
          range.setEnd(selection.anchorNode!, selection.anchorOffset)
          return range.toString().length
        }),
      )
      .toBe(4)

    await window.keyboard.type('more ')

    await expect(editor).toHaveText(`See more ${url}`)
    await expect(editor.getByRole('link')).toHaveAttribute('href', url)
  })
})

// Both modes assert Cmd+Z and Cmd+Shift+Z after a native Backspace, where Vim Insert groups its undo differently.
describeForEachEditingMode('Backspace on empty nodes', () => {
  // @requirement PRODUCT.md §8.3
  test(
    'removes the preceding blank at a nonempty row’s start without moving its caret',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'blank', text: '', children: [] },
            { id: 'current', text: 'Bugfixes', children: [{ id: 'child', text: 'Child', children: [] }] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'current' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'insert' })

      await window.getByRole('button', { name: 'Expand node 2' }).click()
      await node(window, 2).focus()

      await setCursor(node(window, 2), 0)
      await window.keyboard.press('Backspace')

      await expect.poll(() => nodeTexts(window)).toEqual(['Bugfixes', 'Child'])
      await expect(node(window, 1)).toBeFocused()
      await expect(node(window, 1)).toHaveJSProperty('selectionStart', 0)
      await expect(node(window, 1)).toHaveJSProperty('selectionEnd', 0)

      await window.keyboard.press('Meta+z')

      await expect.poll(() => nodeTexts(window)).toEqual(['', 'Bugfixes', 'Child'])

      await window.keyboard.press('Meta+Shift+z')

      await expect.poll(() => nodeTexts(window)).toEqual(['Bugfixes', 'Child'])
      await expect(node(window, 1)).toBeFocused()

      await window.keyboard.type('X')

      await expect(node(window, 1)).toHaveValue('XBugfixes')
    },
  )

  test(
    'joins sibling text at its start after removing a blank, but keeps native text selection deletion',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'previous', text: 'Previous', children: [] },
            { id: 'blank', text: '', children: [] },
            { id: 'current', text: 'Current', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'current' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'insert' })
      await node(window, 1).focus()

      await setCursor(node(window, 1), 0)
      await window.keyboard.press('Backspace')

      await expect.poll(() => nodeTexts(window)).toEqual(['Previous', '', 'Current'])

      await node(window, 3).focus()

      await setCursor(node(window, 3), 0)
      await window.keyboard.press('Shift+ArrowRight')
      await window.keyboard.press('Backspace')

      await expect.poll(() => nodeTexts(window)).toEqual(['Previous', '', 'urrent'])

      await setCursor(node(window, 3), 0)
      await window.keyboard.press('Backspace')

      await expect.poll(() => nodeTexts(window)).toEqual(['Previous', 'urrent'])

      await window.keyboard.press('Backspace')

      await expect.poll(() => nodeTexts(window)).toEqual(['Previousurrent'])
      await expect(node(window, 1)).toBeFocused()
      await expect(node(window, 1)).toHaveJSProperty('selectionStart', 8)
      await expect(node(window, 1)).toHaveJSProperty('selectionEnd', 8)

      await window.keyboard.press('Meta+z')

      await expect.poll(() => nodeTexts(window)).toEqual(['Previous', 'urrent'])
      await expect(node(window, 1)).toBeFocused()
      await expect(node(window, 1)).toHaveJSProperty('selectionStart', 8)

      await window.keyboard.press('Meta+Shift+z')

      await expect.poll(() => nodeTexts(window)).toEqual(['Previousurrent'])
      await expect(node(window, 1)).toHaveJSProperty('selectionStart', 8)

      await window.keyboard.type('X')

      await expect(node(window, 1)).toHaveValue('PreviousXurrent')

      await window.keyboard.press('Meta+z')

      await expect(node(window, 1)).toHaveValue('Previousurrent')
    },
  )
})
