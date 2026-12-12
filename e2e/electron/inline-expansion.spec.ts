// @editing-modes: both
import {
  closeApp,
  describeForEachEditingMode,
  expect,
  launchTree,
  node,
  nodeTexts,
  parent,
  readPersisted,
  seedDocument,
  test,
} from './fixtures'

function nestedSeed(): { document: unknown; location: unknown } {
  return {
    document: {
      roots: [
        {
          id: 'a',
          text: 'Alpha',
          children: [
            {
              id: 'a1',
              text: 'Alpha child one',
              children: [{ id: 'a1a', text: 'Alpha grandchild', children: [] }],
            },
            { id: 'a2', text: 'Alpha child two', children: [] },
          ],
        },
        { id: 'b', text: 'Bravo', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'a' },
  }
}

// Chromium owns Enter, deletion, expansion and undo matrices in inline-expansion.browser.test.tsx.
// Keep application Cmd+E dispatch, persistence and per-mode disclosure screenshots in Electron.
// @requirement PRODUCT.md §2.4
describeForEachEditingMode('inline node expansion', ({ mode, screenshotName }) => {
  test(
    'toggles the selected node fold with Cmd+E without moving the caret and keeps typing',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, nestedSeed())
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await node(window, 1).focus()

      await window.keyboard.press('Meta+e')

      await expect(node(window, 2)).toHaveValue('Alpha child one')
      await expect(node(window, 1)).toBeFocused()

      await window.keyboard.press('Meta+e')

      expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])
      await expect(node(window, 1)).toBeFocused()

      // A leaf has no fold, so Cmd+E does nothing there.
      await node(window, 2).focus()

      await window.keyboard.press('Meta+e')

      expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])

      // Typing continues after the toggle; Vim editing enters Insert mode first.
      await node(window, 1).focus()
      if (mode === 'vim') await window.keyboard.press('i')

      await window.keyboard.press('Meta+e')
      await window.keyboard.type('X')

      await expect(node(window, 1)).toHaveValue('XAlpha')
      await expect(node(window, 2)).toHaveValue('Alpha child one')
    },
  )

  test(
    'matches the collapsed, expanded, nested, and focused disclosure appearance',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, nestedSeed())
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const locationBefore = await window.getByLabel('Current location').innerText()

      expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])
      await expect(window.locator('.node-list')).toHaveScreenshot(
        screenshotName('inline-expansion-collapsed-light.png'),
      )

      await window.getByRole('button', { name: 'Expand node 1' }).click()

      expect(await nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])
      await expect(window.getByLabel('Current location')).toHaveText(locationBefore)
      await expect(node(window, 1)).toBeFocused()

      await window.getByRole('button', { name: 'Expand node 2' }).click()

      await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('inline-expansion-nested-light.png'))

      await window.emulateMedia({ colorScheme: 'dark' })

      await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('inline-expansion-nested-dark.png'))

      await window.emulateMedia({ colorScheme: 'light' })
      await window.getByRole('button', { name: 'Collapse node 1' }).click()

      expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])
      await expect(window.getByLabel('Current location')).toHaveText(locationBefore)
      await expect(node(window, 1)).toBeFocused()
    },
  )
})

// These cases assert no editing-mode difference, so they run once, in Vim editing.
// @requirement PRODUCT.md §2.4
test.describe('inline node expansion (mode-independent)', () => {
  test(
    'restores expansion and the selected descendant after relaunch with no other change',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, nestedSeed())
      const first = await launchTree(userDataDir, { initialMode: 'normal' })

      // Only view changes: expansion and selection. Quit must save them without any text edit.
      await first.window.getByRole('button', { name: 'Expand node 1' }).click()
      await first.window.getByRole('button', { name: 'Expand node 2' }).click()
      await node(first.window, 3).click()

      await expect(node(first.window, 3)).toHaveValue('Alpha grandchild')

      await closeApp(first.app)
      const persisted = readPersisted(userDataDir)

      expect(persisted.version).toBe(7)
      expect(persisted.location).toEqual({ currentParentId: null, selectedNodeId: 'a1a' })
      expect(new Set(persisted.view?.expandedIds)).toEqual(new Set(['a', 'a1']))

      const second = await launchTree(userDataDir, { initialMode: 'normal' })

      await expect
        .poll(() => nodeTexts(second.window))
        .toEqual(['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo'])
      await expect(node(second.window, 3)).toHaveValue('Alpha grandchild')
      await expect(node(second.window, 3)).toBeFocused()
    },
  )

  test(
    'opens an older document collapsed, moving a hidden selection to its displayed ancestor',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      // A version 1 seed predates persisted expansion, so the selected grandchild starts hidden.
      seedDocument(userDataDir, { ...nestedSeed(), location: { currentParentId: 'a', selectedNodeId: 'a1a' } })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

      await expect(parent(window)).toHaveValue('Alpha')
      await expect.poll(() => nodeTexts(window)).toEqual(['Alpha child one', 'Alpha child two'])
      await expect(node(window, 1)).toHaveValue('Alpha child one')
      await expect(node(window, 1)).toBeFocused()
      expect(await node(window, 1).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)
    },
  )

  test(
    'restores the remembered expansion of a location entered before relaunch',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, nestedSeed())
      const first = await launchTree(userDataDir, { initialMode: 'normal' })

      await node(first.window, 1).click()
      await first.window.keyboard.press('Meta+.')

      await expect(parent(first.window)).toHaveValue('Alpha')

      await first.window.getByRole('button', { name: 'Expand node 1' }).click()
      await node(first.window, 2).click()

      await expect(node(first.window, 2)).toHaveValue('Alpha grandchild')

      await closeApp(first.app)
      const persisted = readPersisted(userDataDir)

      expect(persisted.location).toEqual({ currentParentId: 'a', selectedNodeId: 'a1a' })
      expect(persisted.view?.expandedIds).toEqual(['a1'])

      const second = await launchTree(userDataDir, { initialMode: 'normal' })

      await expect(parent(second.window)).toHaveValue('Alpha')
      await expect
        .poll(() => nodeTexts(second.window))
        .toEqual(['Alpha child one', 'Alpha grandchild', 'Alpha child two'])
      await expect(node(second.window, 2)).toBeFocused()

      // 'Alpha' itself was never expanded, so it stays collapsed at the top level.
      await second.window.getByRole('button', { name: 'Top level' }).click()

      await expect.poll(() => nodeTexts(second.window)).toEqual(['Alpha', 'Bravo'])
    },
  )

  test(
    'keeps a starred node’s own view apart from the root view across a relaunch',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      const seed = nestedSeed()
      const alpha = (seed.document as { roots: Array<Record<string, unknown>> }).roots[0]!
      const starredSeed = {
        ...seed,
        version: 5,
        document: { roots: [{ ...alpha, starred: true }, ...(seed.document as { roots: unknown[] }).roots.slice(1)] },
        view: { expandedIds: ['a', 'a1'] },
      }
      seedDocument(userDataDir, starredSeed)
      const first = await launchTree(userDataDir, { initialMode: 'normal' })
      const rootRows = ['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo']

      await expect.poll(() => nodeTexts(first.window)).toEqual(rootRows)

      await node(first.window, 1).click()
      await first.window.keyboard.press('Meta+.')

      // The starred node's first view copies the folds the root view shows below it.
      await expect(parent(first.window)).toHaveValue('Alpha')
      await expect
        .poll(() => nodeTexts(first.window))
        .toEqual(['Alpha child one', 'Alpha grandchild', 'Alpha child two'])

      await first.window.getByRole('button', { name: 'Collapse node 1' }).click()

      await expect.poll(() => nodeTexts(first.window)).toEqual(['Alpha child one', 'Alpha child two'])

      await first.window.getByRole('button', { name: 'Top level' }).click()

      await expect.poll(() => nodeTexts(first.window)).toEqual(rootRows)

      await closeApp(first.app)
      const persisted = readPersisted(userDataDir)

      expect(persisted.version).toBe(7)
      expect(new Set(persisted.view?.expandedIds)).toEqual(new Set(['a', 'a1']))
      expect(persisted.view?.starredExpandedIds).toEqual({ a: [] })

      const second = await launchTree(userDataDir, { initialMode: 'normal' })

      await expect.poll(() => nodeTexts(second.window)).toEqual(rootRows)

      await node(second.window, 1).click()
      await second.window.keyboard.press('Meta+.')

      await expect(parent(second.window)).toHaveValue('Alpha')
      await expect.poll(() => nodeTexts(second.window)).toEqual(['Alpha child one', 'Alpha child two'])
    },
  )
})

// @requirement PRODUCT.md §20.5
test.describe('appearance colors by depth', () => {
  test(
    'preserves depth colors when entering and leaving focused parents',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, nestedSeed())
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

      await window.getByRole('button', { name: 'Expand node 1' }).click()
      await window.getByRole('button', { name: 'Expand node 2' }).click()
      // Rows: Alpha(1), Alpha child one(2), Alpha grandchild(3), Alpha child two(4), Bravo(5).
      const colors = async (): Promise<string[]> =>
        Promise.all([1, 2, 3, 5].map((index) => node(window, index).evaluate((el) => getComputedStyle(el).color)))

      await window.emulateMedia({ colorScheme: 'dark' })

      expect(await colors()).toEqual([
        'rgb(223, 175, 143)',
        'rgb(240, 223, 175)',
        'rgb(140, 208, 211)',
        'rgb(223, 175, 143)',
      ])

      await node(window, 1).click()
      await window.keyboard.press('Meta+.')
      await expect(parent(window)).toHaveText('Alpha')
      await expect(parent(window)).toHaveCSS('color', 'rgb(223, 175, 143)')
      await expect(node(window, 1)).toHaveCSS('color', 'rgb(240, 223, 175)')
      await expect(node(window, 2)).toHaveCSS('color', 'rgb(140, 208, 211)')

      await node(window, 1).click()
      await window.keyboard.press('Meta+.')
      await expect(parent(window)).toHaveText('Alpha child one')
      await expect(parent(window)).toHaveCSS('color', 'rgb(240, 223, 175)')
      await expect(node(window, 1)).toHaveCSS('color', 'rgb(140, 208, 211)')
      await expect(window.locator('.editor-shell')).toHaveScreenshot('depth-colors-focused-dark.png')

      await window.keyboard.press('Meta+,')
      await window.keyboard.press('Meta+,')

      expect(await colors()).toEqual([
        'rgb(223, 175, 143)',
        'rgb(240, 223, 175)',
        'rgb(140, 208, 211)',
        'rgb(223, 175, 143)',
      ])

      await window.emulateMedia({ colorScheme: 'light' })

      expect(new Set(await colors()).size).toBe(1)
    },
  )
})
