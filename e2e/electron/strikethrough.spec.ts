// @editing-modes: both
import type { Locator } from '@playwright/test'
import {
  closeApp,
  describeForEachEditingMode,
  expect,
  launchTree,
  node,
  pressShifted,
  readPersisted,
  seedDocument,
  setCursor,
  test,
} from './fixtures'

function tasksSeed(): { document: unknown; location: unknown } {
  return {
    document: {
      roots: [
        { id: 'a', text: 'Alpha', children: [{ id: 'a1', text: 'Alpha step', children: [] }] },
        { id: 'b', text: 'Bravo', children: [] },
        { id: 'c', text: 'Charlie', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'a' },
  }
}

function caret(input: Locator): Promise<number> {
  return input.evaluate((element) => (element as HTMLTextAreaElement).selectionStart)
}

// Vim pre-resolves Cmd+Enter, so the native toggle runs in both editing modes. editor-store.test.ts and App.test.tsx
// own the rules: one undoable change that keeps the caret, the editable current-parent heading, and independent
// parent and child states.
// @requirement PRODUCT.md §2.5
describeForEachEditingMode('struck-through nodes', ({ mode }) => {
  // The toggle is saved and restored across a relaunch.
  test(
    'toggles the selected node with Cmd+Enter, keeps the caret and typing, and keeps it after relaunch',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, tasksSeed())
      const first = await launchTree(userDataDir)
      const alpha = node(first.window, 1)

      await setCursor(alpha, 2)

      await first.window.keyboard.press('Meta+Enter')

      await expect(alpha).toHaveClass(/node-input-struck/)
      await expect(node(first.window, 2)).not.toHaveClass(/node-input-struck/)
      await expect(alpha).toBeFocused()
      expect(await caret(alpha)).toBe(2)
      if (mode === 'vim') await expect(first.window.getByLabel('Vim mode')).toHaveText('INSERT')

      // The text stays editable and keeps its strikethrough.
      await first.window.keyboard.type('X')

      await expect(alpha).toHaveValue('AlXpha')
      await expect(alpha).toHaveClass(/node-input-struck/)

      await closeApp(first.app)
      const persisted = readPersisted(userDataDir)

      expect(persisted.version).toBe(7)
      expect(persisted.document.roots[0]).toMatchObject({ id: 'a', text: 'AlXpha', struckThrough: true })
      expect(persisted.document.roots[0]!.children[0]).not.toHaveProperty('struckThrough')
      expect(persisted.document.roots[1]).not.toHaveProperty('struckThrough')

      const second = await launchTree(userDataDir)

      await expect(node(second.window, 1)).toHaveClass(/node-input-struck/)

      await second.window.keyboard.press('Meta+Enter')

      await expect(node(second.window, 1)).not.toHaveClass(/node-input-struck/)
    },
  )
})

// The struck-through drawing does not depend on the editing mode; the standard-editing images differed only in the
// Vim Normal block caret, which the Vim specs own. This case runs once, in Vim Normal mode, with its `-vim` baselines.
// @requirement PRODUCT.md §2.5
test.describe('struck-through nodes (one editing mode)', () => {
  // Committed light and dark baselines.
  test(
    'draws the line through muted text in the light and dark appearance',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'a', text: 'Write the report', struckThrough: true, children: [] },
            { id: 'b', text: 'Review the report', children: [] },
            {
              id: 'c',
              text: 'Read https://example.com',
              links: [{ start: 5, end: 24, url: 'https://example.com' }],
              struckThrough: true,
              children: [{ id: 'c1', text: 'A completed step', struckThrough: true, children: [] }],
            },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'b' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

      await window.getByRole('button', { name: 'Expand node 3' }).click()
      await node(window, 2).focus()

      const struck = await node(window, 1).evaluate((element) => {
        const style = getComputedStyle(element)
        const normal = getComputedStyle(element.closest('.node-list')!.querySelectorAll('.node-input')[1]!)
        return { line: style.textDecorationLine, color: style.color, normalColor: normal.color }
      })

      expect(struck.line).toBe('line-through')
      expect(struck.color).not.toBe(struck.normalColor)
      await expect(window.locator('.node-list')).toHaveScreenshot('strikethrough-light-vim.png')

      await window.emulateMedia({ colorScheme: 'dark' })

      await expect(window.locator('.node-list')).toHaveScreenshot('strikethrough-dark-vim.png')

      await window.emulateMedia({ colorScheme: 'light' })
    },
  )
})

// @requirement PRODUCT.md §2.5
test.describe('struck-through nodes: Vim editing only', () => {
  // Committed light and dark baselines.
  test(
    'draws a struck row inside the whole-node Visual highlight with the highlight colors',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'a', text: 'Write the report', struckThrough: true, children: [] },
            { id: 'b', text: 'Review the report', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'a' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

      await pressShifted(window, 'V')
      await window.keyboard.press('j')

      await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')

      const colors = await window.locator('.node-input').evaluateAll((inputs) =>
        inputs.map((input) => {
          const style = getComputedStyle(input)
          return { color: style.color, line: style.textDecorationLine }
        }),
      )

      expect(colors[0]!.color).toBe(colors[1]!.color)
      expect(colors[0]!.line).toBe('line-through')
      expect(colors[1]!.line).toBe('none')
      await expect(window.locator('.node-list')).toHaveScreenshot('strikethrough-visual-node-light.png')

      await window.emulateMedia({ colorScheme: 'dark' })

      await expect(window.locator('.node-list')).toHaveScreenshot('strikethrough-visual-node-dark.png')

      await window.emulateMedia({ colorScheme: 'light' })
    },
  )
})
