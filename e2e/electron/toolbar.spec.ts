// @editing-modes: independent
import { expect, launchTree, seedDocument, setMainWindowBounds, test } from './fixtures'

// @requirement PRODUCT.md §20.5
// Chromium clicks via Playwright bypass the window's native drag region. Use Electron's
// own region comparisons to check whether a control's rectangle intercepts actual clicks.
test(
  'starts the path after the window controls and keeps the home button and pin outside the window drag region',
  { tag: ['@input', '@render'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          { id: 'item', text: 'Ideas', starred: true, children: [] },
          { id: 'draft', text: 'Draft', children: [{ id: 'child', text: 'Task', children: [] }] },
        ],
      },
      location: { currentParentId: 'draft', selectedNodeId: 'child' },
      view: { expandedIds: [] },
    })
    const launch = async () => {
      const previous = process.env
      try {
        process.env = { ...previous, ELECTRON_DEBUG_DRAGGABLE_REGIONS: '1', ELECTRON_ENABLE_LOGGING: '1' }
        return await launchTree(userDataDir)
      } finally {
        process.env = previous
      }
    }
    const { app, window } = await launch()
    let logs = ''
    const collect = (chunk: Buffer) => {
      logs += chunk.toString()
    }
    app.process().stderr!.on('data', collect)
    app.process().stdout!.on('data', collect)
    await setMainWindowBounds(app, { width: 520, height: 480 })
    const frames = () =>
      window.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
    const updates = () =>
      logs
        .split('\n')
        .filter((line) => line.includes('[draggable-regions]') && line.includes('hit-test region computed'))
    // Excluding a rectangle already outside the native drag region must change nothing.
    const excludes = async (x: number, y: number, width: number, height: number) => {
      await frames()
      const count = updates().length
      await window.evaluate(
        ({ x, y, width, height }) => {
          const probe = document.createElement('div')
          probe.id = 'check-region'
          probe.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${width}px;height:${height}px;pointer-events:none;-webkit-app-region:no-drag;`
          document.body.appendChild(probe)
        },
        { x, y, width, height },
      )
      await expect.poll(() => updates().length, { timeout: 2500 }).toBeGreaterThan(count)
      await frames()
      const added = updates().at(-1)!
      await window.locator('#check-region').evaluate((el) => el.remove())
      await expect.poll(() => updates().length, { timeout: 2500 }).toBeGreaterThan(count + 1)
      await frames()
      const removed = updates().at(-1)!
      return [added, removed].map((line) => line.includes('identical to previous region'))
    }

    const controls = (await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.getWindowButtonPosition(),
    ))!
    const controlSize = 14
    expect(controls).toEqual({ x: 16, y: 12 })
    const home = (await window.locator('.location-root').boundingBox())!
    const icon = (await window.locator('.location-root svg').boundingBox())!
    const pin = (await window.locator('.always-on-top-toggle').boundingBox())!

    // The path starts after the window controls, which current macOS draws 60 points wide, with half a control inset
    // more of space than the controls keep from the window edge; the home icon and the pin sit level with them.
    expect((await window.locator('.location-bar').boundingBox())!.x).toBe(0)
    expect(home.x).toBe(controls.x + 60 + controls.x / 2)
    expect(Math.abs(icon.y + icon.height / 2 - (controls.y + controlSize / 2))).toBeLessThanOrEqual(1)
    expect(pin.y + pin.height / 2).toBe(controls.y + controlSize / 2)
    expect(await excludes(pin.x, pin.y, pin.width, pin.height), 'whole pin target').toEqual([true, true])
    expect(await excludes(home.x, home.y, home.width, home.height), 'whole home target').toEqual([true, true])
    expect(await excludes(home.x - 6, 14, 1, 18), 'gap before home drags the window').toEqual([false, false])
    expect(await excludes(450, 16, 6, 6), 'control: title strip accepts window drags').toEqual([false, false])
    expect(await excludes(420, 140, 6, 6), 'control: editor receives clicks').toEqual([true, true])
    await window.mouse.move(700, 350)
    await expect(window).toHaveScreenshot('location-start.png', { clip: { x: 0, y: 0, width: 300, height: 78 } })
  },
)
