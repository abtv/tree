// @editing-modes: independent
import type { Page } from '@playwright/test'
import {
  expect,
  firePaste,
  launchTree,
  node,
  seedDocument,
  setMainWindowBounds,
  test,
  writeClipboardImageSized,
} from './fixtures'

function seed(): { document: unknown; location: unknown } {
  return {
    document: {
      roots: [
        { id: 'solo', text: 'Solo', children: [] },
        {
          id: 'parent',
          text: 'Parent',
          children: [{ id: 'child', text: 'Child', children: [] }],
        },
        {
          id: 'wrapped',
          text: 'A much longer node text that is expected to wrap across two or three visual lines in the outline',
          children: [{ id: 'wrapped-child', text: 'Child', children: [] }],
        },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'solo' },
  }
}

interface GutterAlignment {
  rowTop: number
  imageTop: number | null
  imageCenter: number | null
  textCenter: number
  enterControlCenter: number
  triangleCenter: number | null
  focusMarkerCenter: number | null
}

// Layout relationships supplement the painted regression images below. Equal DOM centers alone
// do not establish optical alignment or correct subpixel rasterization (PRODUCT.md §2.1).
function gutterAlignment(window: Page, rowIndex: number): Promise<GutterAlignment> {
  return window
    .locator('.node-row')
    .nth(rowIndex)
    .evaluate((row) => {
      const input = row.querySelector('.node-input')
      if (!(input instanceof HTMLElement)) throw new Error('Row has no .node-input')
      const inputRect = input.getBoundingClientRect()
      const lineHeight = Number.parseFloat(getComputedStyle(input).lineHeight)
      const textCenter = inputRect.top + lineHeight / 2

      const enterControl = row.querySelector('.node-enter-control')
      if (!(enterControl instanceof HTMLElement)) throw new Error('Row has no .node-enter-control')
      const enterRect = enterControl.getBoundingClientRect()
      const enterControlCenter = enterRect.top + enterRect.height / 2

      const triangle = row.querySelector('.node-disclosure-triangle')
      const triangleRect = triangle instanceof HTMLElement ? triangle.getBoundingClientRect() : null
      const triangleCenter = triangleRect === null ? null : triangleRect.top + triangleRect.height / 2

      const focusMarker = row.querySelector('.node-focus-marker')
      const focusMarkerRect = focusMarker instanceof HTMLElement ? focusMarker.getBoundingClientRect() : null
      const focusMarkerCenter = focusMarkerRect === null ? null : focusMarkerRect.top + focusMarkerRect.height / 2

      const image = row.querySelector('img')
      const imageRect = image instanceof HTMLElement ? image.getBoundingClientRect() : null

      return {
        rowTop: row.getBoundingClientRect().top,
        imageTop: imageRect === null ? null : imageRect.top,
        imageCenter: imageRect === null ? null : imageRect.top + imageRect.height / 2,
        textCenter,
        enterControlCenter,
        triangleCenter,
        focusMarkerCenter,
      }
    })
}

// The gutter, its markers and their geometry do not depend on the editing mode. The editing mode changes only the
// focused editor's caret: the Vim specs keep the Normal block, the visible Insert caret keeps the `caret: 'initial'`
// baselines of attachment-validation.spec.ts (`image-only-insert-empty`, `image-only-standard-blank-row`), and
// active-row.spec.ts keeps the standard-editing focus and active-row baselines. These cases run once, in Vim Normal
// mode, and keep their `-vim` baselines.
test.describe('node gutter alignment', { tag: '@render' }, () => {
  // @requirement PRODUCT.md §2.1
  // @requirement PRODUCT.md §2.1.1
  // @requirement PRODUCT.md §20.3
  test('keeps scaled circles concentric and clear of nested chevrons', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          {
            id: 'projects',
            text: 'Projects',
            children: [
              { id: 'trip', text: 'Trip', children: [{ id: 'route', text: 'Route', children: [] }] },
              { id: 'garden', text: 'Garden', starred: true, children: [{ id: 'plan', text: 'Plan', children: [] }] },
            ],
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'projects' },
      view: { expandedIds: ['projects'] },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'light' })
    await setMainWindowBounds(app, { width: 320, height: 520 })
    await window.mouse.move(290, 30)
    await window.keyboard.press('Control+l')
    const parent = window.locator('[data-node-id="projects"]')
    const child = window.locator('[data-node-id="trip"]')
    const button = child.locator('.node-enter-control')
    const arrow = child.locator('.node-disclosure-triangle')
    const indent = async () => (await child.boundingBox())!.x - (await parent.boundingBox())!.x

    // A six-pixel point in a fifteen-pixel circle needs a half-pixel offset on both axes.
    await window.keyboard.press('Meta+-')
    await window.keyboard.press('Meta+-')

    await expect(button).toHaveCSS('width', '15px')
    const list = (await window.locator('.node-list').boundingBox())!
    await expect(window).toHaveScreenshot('small-gutter.png', {
      clip: { x: list.x, y: list.y, width: 60, height: list.height },
      threshold: 0.02,
      maxDiffPixels: 0,
    })

    for (let i = 0; i < 3; i++) await window.keyboard.press('Meta+-')

    await expect(parent.locator('.line-number')).toHaveCSS('font-size', '10px')
    expect(await indent()).toBe(12)
    expect((await parent.boundingBox())!.height).toBe(17)
    const small = (await button.boundingBox())!
    expect(small.width).toBe(12)
    const hitsOutsideRing = await button.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return document.elementFromPoint(box.left - 1, box.top + box.height / 2) === el
    })
    expect(hitsOutsideRing).toBe(true)

    for (let i = 0; i < 22; i++) await window.keyboard.press('Meta+=')

    await expect(parent.locator('.line-number')).toHaveCSS('font-size', '23px')
    expect(await indent()).toBe(14)
    const ring = (await button.boundingBox())!
    const chevron = (await arrow.boundingBox())!
    expect(ring.width).toBe(22)
    expect(ring.x - chevron.x - chevron.width).toBeGreaterThanOrEqual(3)
    expect(chevron.y + chevron.height / 2).toBeCloseTo(ring.y + ring.height / 2, 0)

    await arrow.click()
    await expect(window.locator('[data-node-id="route"]')).toBeVisible()
  })

  // Committed baselines at both pixel densities, painted by the Electron renderer at the canonical scale.
  // @requirement PRODUCT.md §2.1
  // @requirement PRODUCT.md §2.1.1
  test('preserves painted markers with emoji, nesting and focus at both pixel densities', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'parent', text: 'Feature Ideas', children: [{ id: 'child', text: 'Search', children: [] }] },
          { id: 'emoji', text: '📥 Inbox — Meetings', children: [{ id: 'nested', text: 'Roadmap', children: [] }] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'parent' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await window.locator('[data-node-id="parent"] .node-disclosure-triangle').click()
    await window.keyboard.press('Control+l')
    await window.locator('.node-input').evaluateAll((inputs) => {
      for (const input of inputs) (input as HTMLElement).style.setProperty('caret-animation', 'manual')
    })
    const session = await window.context().newCDPSession(window)
    const size = await window.evaluate(() => ({ width: innerWidth, height: innerHeight }))

    try {
      for (const scale of [1, 2]) {
        await session.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: scale, mobile: false })
        await expect.poll(() => window.evaluate(() => devicePixelRatio)).toBe(scale)
        for (const appearance of ['light', 'dark'] as const) {
          await window.emulateMedia({ colorScheme: appearance })
          // Capture idle markers in both hidden and visible windows, independent of the setup click.
          await window.mouse.move(600, 20)
          for (const selected of ['parent', 'child']) {
            await window.locator(`[data-node-id="${selected}"] .node-input`).focus()
            await expect(window.locator('.node-disclosure-triangle:hover')).toHaveCount(0)
            await window.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))

            if (selected === 'parent') {
              const region = await window.locator('[data-node-id="parent"]').evaluate((row) => {
                const circle = row.querySelector('.node-enter-control')!
                const bounds = circle.getBoundingClientRect()
                return {
                  clip: { x: bounds.left - 1, y: row.getBoundingClientRect().top, width: 19, height: 20 },
                  color: getComputedStyle(circle)
                    .backgroundColor.match(/[\d.]+/g)!
                    .slice(0, 3)
                    .map(Number),
                  pointColor: getComputedStyle(row.querySelector('.node-focus-marker')!)
                    .backgroundColor.match(/[\d.]+/g)!
                    .slice(0, 3)
                    .map(Number),
                }
              })
              const pixels = await session.send('Page.captureScreenshot', {
                format: 'png',
                clip: { ...region.clip, scale: 1 },
                fromSurface: true,
                captureBeyondViewport: true,
              })
              const painted = await app.evaluate(
                ({ nativeImage }, { encoded, color, pointColor }) => {
                  const image = nativeImage.createFromBuffer(Buffer.from(encoded, 'base64'))
                  const { width, height } = image.getSize()
                  const bitmap = image.toBitmap()
                  const background = [bitmap[2]!, bitmap[1]!, bitmap[0]!]
                  const center = (foreground: number[], background: number[]) => {
                    const direction = foreground.map((value, index) => value - background[index]!)
                    const norm = direction.reduce((sum, value) => sum + value * value, 0)
                    let mass = 0
                    let moment = 0
                    // Sample the circle's vertical axis, excluding the pixels near its sides.
                    const radius = width / 19
                    for (let y = 0; y < height; y++)
                      for (let x = Math.floor(width / 2 - radius); x <= Math.floor(width / 2 + radius); x++) {
                        const offset = (y * width + x) * 4
                        const rgb = [bitmap[offset + 2]!, bitmap[offset + 1]!, bitmap[offset]!]
                        const alpha = Math.max(
                          0,
                          Math.min(
                            1,
                            rgb.reduce(
                              (sum, value, index) => sum + (value - background[index]!) * direction[index]!,
                              0,
                            ) / norm,
                          ),
                        )
                        mass += alpha
                        moment += alpha * (y + 0.5)
                      }
                    return moment / mass
                  }
                  return { center: center(color, background), pointCenter: center(pointColor, color), height, width }
                },
                { encoded: pixels.data, color: region.color, pointColor: region.pointColor },
              )

              expect(painted.width).toBe(19 * scale)
              expect(painted.height).toBe(20 * scale)
              expect(Math.abs(painted.center - painted.height / 2)).toBeLessThan(0.12 * scale)
              expect(Math.abs(painted.pointCenter - painted.height / 2)).toBeLessThan(0.12 * scale)
            }

            const bounds = await window.locator('.node-list').boundingBox()
            const screenshot = await session.send('Page.captureScreenshot', {
              format: 'png',
              clip: { ...bounds!, scale: 1 },
              fromSurface: true,
              captureBeyondViewport: true,
            })
            expect(Buffer.from(screenshot.data, 'base64')).toMatchSnapshot(
              `painted-gutter-${scale}x-${appearance}-${selected}-vim.png`,
              { threshold: 0.02, maxDiffPixels: 0 },
            )
          }
        }
      }
    } finally {
      await session.send('Emulation.clearDeviceMetricsOverride')
      await session.detach()
    }
  })

  // A committed baseline of the focus marker, with its geometry and colors checked first in the same window.
  // @requirement PRODUCT.md §2.1
  test('draws the selected-node bullet in the text color and centers the gutter on the first line of node text', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, seed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    // The selected-node bullet is drawn in the text color on top of the muted bullet.
    const selected = await window
      .locator('.node-row')
      .nth(0)
      .evaluate((row) => {
        const marker = row.querySelector('.node-focus-marker')
        const control = row.querySelector('.node-enter-control')
        if (!marker || !control) throw new Error('Expected the focus marker and enter control')
        const markerRect = marker.getBoundingClientRect()
        const controlRect = control.getBoundingClientRect()
        return {
          color: getComputedStyle(marker).backgroundColor,
          width: markerRect.width,
          dx: markerRect.left + markerRect.width / 2 - (controlRect.left + controlRect.width / 2),
          dy: markerRect.top + markerRect.height / 2 - (controlRect.top + controlRect.height / 2),
          bulletColor: getComputedStyle(control, '::before').backgroundColor,
          textColor: getComputedStyle(row.querySelector('.node-input') as Element).color,
        }
      })

    expect(selected.color).toBe(selected.textColor)
    expect(selected.color).not.toBe(selected.bulletColor)
    expect(selected.width).toBe(7)
    expect(Math.abs(selected.dx)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(selected.dy)).toBeLessThanOrEqual(0.5)

    // The bullet and the disclosure triangle are centered on the first line of node text.
    const leaf = await gutterAlignment(window, 0)

    expect(leaf.triangleCenter).toBeNull()
    expect(Math.abs(leaf.enterControlCenter - leaf.textCenter)).toBeLessThanOrEqual(1)
    expect(leaf.focusMarkerCenter).not.toBeNull()
    expect(Math.abs((leaf.focusMarkerCenter as number) - leaf.enterControlCenter)).toBeLessThanOrEqual(1)
    await expect(window.locator('.node-list')).toHaveScreenshot('node-focus-marker-alignment-vim.png')

    await window.locator('.node-row').nth(1).click()
    const unfocused = await gutterAlignment(window, 0)

    expect(unfocused.focusMarkerCenter).toBeNull()

    const newlyFocused = await gutterAlignment(window, 1)

    expect(newlyFocused.focusMarkerCenter).not.toBeNull()
    expect(Math.abs((newlyFocused.focusMarkerCenter as number) - newlyFocused.enterControlCenter)).toBeLessThanOrEqual(
      1,
    )

    const parent = await gutterAlignment(window, 1)

    expect(parent.triangleCenter).not.toBeNull()
    expect(Math.abs(parent.enterControlCenter - parent.textCenter)).toBeLessThanOrEqual(1)
    expect(Math.abs((parent.triangleCenter as number) - parent.textCenter)).toBeLessThanOrEqual(1)

    // The wrapped node's row grows taller than its first line, so this also proves the gutter
    // tracks the first line rather than centering on the whole multi-line text block.
    const wrapped = await gutterAlignment(window, 2)

    expect(Math.abs(wrapped.enterControlCenter - wrapped.textCenter)).toBeLessThanOrEqual(1)
    expect(Math.abs((wrapped.triangleCenter as number) - wrapped.textCenter)).toBeLessThanOrEqual(1)

    // An inline-expanded child row is indented by depth; its gutter and focus marker must stay on
    // the first text line there too.
    await window.locator('.node-row').nth(1).locator('.node-disclosure-triangle').click()

    await expect(window.locator('.node-row').nth(2).locator('.node-input')).toHaveText('Child')

    const child = await gutterAlignment(window, 2)

    expect(child.triangleCenter).toBeNull()
    expect(child.focusMarkerCenter).toBeNull()
    expect(Math.abs(child.enterControlCenter - child.textCenter)).toBeLessThanOrEqual(1)

    await window.locator('.node-row').nth(2).click()
    const focusedChild = await gutterAlignment(window, 2)

    expect(focusedChild.focusMarkerCenter).not.toBeNull()
    expect(Math.abs((focusedChild.focusMarkerCenter as number) - focusedChild.enterControlCenter)).toBeLessThanOrEqual(
      1,
    )
    expect((await gutterAlignment(window, 1)).focusMarkerCenter).toBeNull()
  })
})

test.describe('node gutter alignment (Vim editing only)', () => {
  // The image arrives through the system clipboard.
  // @requirement PRODUCT.md §2.1
  test(
    'keeps the gutter of an image-only row at the single-line text position',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'text', text: 'Text', children: [] },
            { id: 'image', text: '', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'text' },
      })
      // Normal mode collapses the focused image-only editor to its single line, which is the state
      // whose gutter must sit beside the image's top edge. In Insert mode or standard editing the
      // focused empty editor shows a normal-height insertion line above the image (PRODUCT.md §2.1),
      // so that relationship does not apply there.
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })
      const editor = node(window, 2)
      await editor.focus()

      await writeClipboardImageSized(app, 80, 80)
      await firePaste(editor)

      await expect(window.locator('.node-row').nth(1)).toHaveClass(/node-row-image-only/)

      await editor.focus()
      const text = await gutterAlignment(window, 0)
      const imageOnly = await gutterAlignment(window, 1)

      expect(text.focusMarkerCenter).toBeNull()
      expect(imageOnly.focusMarkerCenter).not.toBeNull()

      // Same offset from the row top as a single-line text row, for the bullet and the focus marker.
      const textOffset = text.enterControlCenter - text.rowTop

      expect(Math.abs(imageOnly.enterControlCenter - imageOnly.rowTop - textOffset)).toBeLessThanOrEqual(1)
      expect(Math.abs((imageOnly.focusMarkerCenter as number) - imageOnly.enterControlCenter)).toBeLessThanOrEqual(1)

      // That position sits beside the image's top edge: within the image, above its middle.
      const imageTop = imageOnly.imageTop as number

      expect(imageOnly.enterControlCenter).toBeGreaterThanOrEqual(imageTop)
      expect(imageOnly.enterControlCenter).toBeLessThan(imageOnly.imageCenter as number)
    },
  )
})
