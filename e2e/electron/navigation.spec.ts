// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  node,
  parent,
  seedDocument,
  setMainWindowBounds,
  sharedApplicationAdopted,
  test,
  typeInto,
} from './fixtures'

test.use({ sharedApplicationReset: sharedApplicationAdopted() })

// Deliberately leave native and renderer state behind; the next launch's fixture checks
// must reject it unless the shared reset restored the initial state.
test(
  'shared prototype poisons state before the following navigation case',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)
    await typeInto(node(window, 1), 'Previous test')
    await window.keyboard.press('Meta+.')
    await window.keyboard.press('Enter')
    await typeInto(node(window, 1), 'Previous child')
    await window.getByRole('button', { name: 'Pin window on top' }).click()
    await setMainWindowBounds(app, { width: 800, height: 550 })
    await app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'dark'
    })
    await window.keyboard.press('Escape')
    await window.keyboard.press('v')
    await window.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { treeApi: { save(state: unknown): Promise<void> } }).treeApi
      await api.save({
        version: 4,
        document: { roots: [{ id: 'previous-test', text: 'Previous persisted test', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'previous-test' },
        view: { expandedIds: [] },
      })
    })
  },
)

// Arrow-key and location-path navigation rules live in src/renderer/navigation.browser.test.tsx and the store tests.
// Both modes keep Cmd+. and Cmd+, here because Vim resolves its pending Insert session before these commands.
describeForEachEditingMode('navigation', () => {
  // @requirement PRODUCT.md §2
  // @requirement PRODUCT.md §6.1
  // @requirement PRODUCT.md §20
  test(
    'entering a childless node keeps the cursor in the current parent and Enter creates a first child',
    { tag: '@input' },
    async ({ userDataDir }) => {
      const { window } = await launchTree(userDataDir)

      await typeInto(node(window, 1), 'Projects')
      await window.keyboard.press('Meta+.')

      await expect(parent(window)).toHaveValue('Projects')
      await expect(parent(window)).toBeFocused()
      await expect(window.locator('[aria-label^="Node "]')).toHaveCount(0)

      await window.keyboard.press('Enter')

      await expect(node(window, 1)).toBeFocused()
      expect(await node(window, 1).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)

      await typeInto(node(window, 1), 'Work')

      await expect(node(window, 1)).toHaveValue('Work')
    },
  )

  // @requirement PRODUCT.md §7.1
  test(
    'leaving a node restores the parent level and selects the node that was entered',
    { tag: '@input' },
    async ({ userDataDir }) => {
      const { window } = await launchTree(userDataDir)

      await typeInto(node(window, 1), 'Projects')
      await window.keyboard.press('Meta+.')
      await window.keyboard.press('Enter')
      await typeInto(node(window, 1), 'Work')

      await window.keyboard.press('Meta+,')

      await expect(node(window, 1)).toHaveValue('Projects')
      await expect(node(window, 1)).toBeFocused()
    },
  )
})

test.describe('navigation (one editing mode)', () => {
  test(
    'clicks the circular indicator to enter a node with children and a childless node',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }],
        },
        location: { currentParentId: null, selectedNodeId: 'parent' },
      })
      const { window } = await launchTree(userDataDir)

      const parentIndicator = window.getByRole('button', { name: 'Enter node 1' })
      const indicatorAppearance = await parentIndicator.evaluate((element) => {
        const button = getComputedStyle(element)
        const bullet = getComputedStyle(element, '::before')
        return { background: button.backgroundColor, bulletWidth: bullet.width, bulletHeight: bullet.height }
      })

      expect(indicatorAppearance.background).not.toBe('rgba(0, 0, 0, 0)')
      expect(indicatorAppearance.bulletWidth).toBe('7px')
      expect(indicatorAppearance.bulletHeight).toBe('7px')

      await parentIndicator.click()

      await expect(parent(window)).toHaveValue('Parent')
      await expect(node(window, 1)).toHaveValue('Child')
      await expect(node(window, 1)).toBeFocused()

      const leafIndicator = window.getByRole('button', { name: 'Enter node 1' })
      const leafAppearance = await leafIndicator.evaluate((element) => {
        const button = getComputedStyle(element)
        const bullet = getComputedStyle(element, '::before')
        return { background: button.backgroundColor, bulletWidth: bullet.width, bulletHeight: bullet.height }
      })

      expect(leafAppearance.background).toBe('rgba(0, 0, 0, 0)')
      expect(leafAppearance.bulletWidth).toBe('7px')
      expect(leafAppearance.bulletHeight).toBe('7px')

      await leafIndicator.click()

      await expect(parent(window)).toHaveValue('Child')
      await expect(window.locator('[aria-label^="Node "]')).toHaveCount(0)
      await expect(parent(window)).toBeFocused()
    },
  )
})
