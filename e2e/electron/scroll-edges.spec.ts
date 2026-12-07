// @editing-modes: independent
import type { Page } from '@playwright/test'
import {
  expect,
  launchTree,
  screenshotContentSize,
  seedDocument,
  setMainWindowContentSize,
  test,
  titleStripHeight,
} from './fixtures'

function seedRoots(userDataDir: string, count: number): void {
  seedDocument(userDataDir, {
    document: {
      roots: Array.from({ length: count }, (_, index) => ({ id: `r${index}`, text: `Root ${index}`, children: [] })),
    },
    location: { currentParentId: null, selectedNodeId: 'r0' },
  })
}

async function scrollContentTo(page: Page, position: number): Promise<void> {
  await page.evaluate((target) => {
    document.querySelector('.scroll-viewport')!.scrollTo(0, target)
  }, position)
}

function fadeOpacities(page: Page): Promise<{ top: number; bottom: number }> {
  return page.evaluate(() => {
    const app = document.querySelector('.tree-app')!
    return {
      top: Number(getComputedStyle(app, '::before').opacity),
      bottom: Number(getComputedStyle(app, '::after').opacity),
    }
  })
}

// src/renderer/scroll-edges.browser.test.tsx owns the fade strength at each scroll position, the absence of fades
// when the content fits, and the fade geometry with a click through the top fade. This spec keeps the committed
// light and dark baselines of the cut rows.
test.describe('scroll edges', { tag: '@render' }, () => {
  for (const appearance of ['light', 'dark'] as const) {
    // @requirement PRODUCT.md §20.6
    test(`renders the cut rows fading into the ${appearance} background`, async ({ userDataDir }) => {
      seedRoots(userDataDir, 200)
      const { window: page, app } = await launchTree(userDataDir, { appearance })

      await setMainWindowContentSize(app, screenshotContentSize)
      // Playwright's browser context defaults to light media independently of nativeTheme.
      await page.emulateMedia({ colorScheme: appearance })

      await expect(page.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveValue('Root 0')
      // The window resize reaches the renderer asynchronously and re-applies the initial selection
      // reveal (PRODUCT.md §20.8) until the scroll below relinquishes it, so settle the geometry first.
      await expect
        .poll(() => page.evaluate(() => ({ width: innerWidth, height: innerHeight })))
        .toEqual({ width: screenshotContentSize.width, height: screenshotContentSize.height + titleStripHeight })

      await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      // Both edges cut through a row, so the screenshots show the fade over partial text.
      await scrollContentTo(page, 512)

      await expect.poll(() => fadeOpacities(page)).toEqual({ top: 1, bottom: 1 })

      const size = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })))

      await expect(page).toHaveScreenshot(`scroll-edge-top-${appearance}.png`, {
        clip: { x: 0, y: (await page.locator('.scroll-viewport').boundingBox())!.y - 8, width: 320, height: 80 },
      })
      await expect(page).toHaveScreenshot(`scroll-edge-bottom-${appearance}.png`, {
        clip: { x: 0, y: size.height - 80, width: 320, height: 80 },
      })
    })
  }
})
