// @editing-modes: independent
import { expect, launchTree, test } from './fixtures'

// The native application menu's item images.
// @requirement PRODUCT.md §9.3
// @requirement PRODUCT.md §25.1
test('installs nonempty native symbols on labeled data menu items', { tag: '@boundary' }, async ({ userDataDir }) => {
  const { app } = await launchTree(userDataDir)
  const items = await app.evaluate(({ Menu, nativeImage }) => {
    const menu = Menu.getApplicationMenu()!
    return ['File', 'View'].flatMap((label) =>
      menu.items
        .find((item) => item.label === label)!
        .submenu!.items.filter((item) => item.type !== 'separator' && item.label !== 'Appearance')
        .map((item) => {
          const icon = typeof item.icon === 'string' ? nativeImage.createFromPath(item.icon) : item.icon
          // Electron reports an item without an image as null.
          return { label: item.label, hasIcon: Boolean(icon), empty: icon?.isEmpty(), size: icon?.getSize() }
        }),
    )
  })
  const symbols = items.filter((item) => item.hasIcon)

  // The sidebar item keeps the standard text presentation. Nothing is marked, so the marks pane is hidden.
  expect(items.filter((item) => !item.hasIcon).map((item) => item.label)).toEqual(['Show Sidebar'])
  expect(symbols.map((item) => item.label)).toEqual(['Export Notes…', 'Import Notes…'])
  for (const item of symbols) {
    expect(item.empty, item.label).toBe(false)
    expect(item.size!.width, item.label).toBeGreaterThan(0)
    expect(item.size!.height, item.label).toBeGreaterThan(0)
  }
})
