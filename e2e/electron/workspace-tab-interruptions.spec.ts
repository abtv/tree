// @editing-modes: independent
import {
  clickApplicationMenuItem,
  expect,
  firePaste,
  launchTree,
  node,
  readPersisted,
  seedDocument,
  setCursor,
  test,
} from './fixtures'

// @requirement PRODUCT.md §27.2
// @requirement PRODUCT.md §26
test(
  'discards a pending tab repeat when update installation locks input',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          { id: 'a', text: 'Alpha', children: [] },
          { id: 'b', text: 'Beta', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'a' },
      view: {
        expandedIds: [],
        workspaceTabs: { active: 0, list: [{}, { location: { currentParentId: 'b', selectedNodeId: 'b' } }] },
      },
    })
    const { app, window } = await launchTree(userDataDir, { appUpdates: true, vimPreference: false })
    const active = window.getByRole('tab', { selected: true })
    const gate = await app.evaluateHandle(() => {
      const control = { confirmed: false, release() {} }
      const wait = new Promise<void>((resolve) => {
        control.release = resolve
      })
      globalThis.__treeIpc.wrap('tree:confirm-app-update', async (original, ...args) => {
        control.confirmed = true
        await wait
        return original(...args)
      })
      ;(globalThis as unknown as { __treeUpdates: { downloaded(): void } }).__treeUpdates.downloaded()
      return control
    })
    await window.clock.install()
    await window.clock.pauseAt(Date.now() + 1000)

    await window.keyboard.down('Control')
    await window.keyboard.down('Tab')
    await window.keyboard.down('Tab')
    await expect(active).toHaveAttribute('title', 'Beta')

    await clickApplicationMenuItem(app, 'Tree', 'Restart and Install 1.2.4')
    await expect.poll(() => gate.evaluate((control) => control.confirmed)).toBe(true)
    await expect(window.locator('#root')).toHaveJSProperty('inert', true)
    await window.clock.runFor(100)
    await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', 'Beta')

    await window.keyboard.up('Tab')
    await window.keyboard.up('Control')
    const closed = app.waitForEvent('close')
    await gate.evaluate((control) => control.release())
    await closed
    expect(readPersisted(userDataDir).location.currentParentId).toBe('b')
  },
)

// @requirement PRODUCT.md §27.1
test(
  'finishes a delayed paste before switching to the tab showing the same node',
  { tag: ['@linux', '@boundary'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: { roots: [{ id: 'a', text: 'Alpha', starred: true, children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })
    const { app, window } = await launchTree(userDataDir, { vimPreference: false })
    const gate = await app.evaluateHandle(() => {
      const control = { reading: false, release() {} }
      const wait = new Promise<void>((resolve) => {
        control.release = resolve
      })
      globalThis.__treeIpc.wrap('tree:read-clipboard', async () => {
        control.reading = true
        await wait
        return { kind: 'text', text: 'X\nY' }
      })
      return control
    })
    const field = node(window, 1)
    await setCursor(field, 2)

    await firePaste(field)
    await expect.poll(() => gate.evaluate((control) => control.reading)).toBe(true)
    await window.keyboard.press('Meta+1')
    await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', 'Top level')

    await gate.evaluate((control) => control.release())
    await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', 'AlX')
  },
)

// @requirement PRODUCT.md §27.4
test(
  'ends a captured tab drag when the keyboard activates another tab',
  { tag: ['@linux', '@input'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: { roots: ['Alpha', 'Beta'].map((id) => ({ id, text: id, children: [] })) },
      location: { currentParentId: 'Alpha', selectedNodeId: 'Alpha' },
      view: {
        expandedIds: [],
        workspaceTabs: { active: 0, list: [{}, { location: { currentParentId: 'Beta', selectedNodeId: 'Beta' } }] },
      },
    })
    const { window } = await launchTree(userDataDir, { vimPreference: false })
    const first = (await window.getByRole('tab').first().boundingBox())!
    const x = first.x + first.width / 2
    const y = first.y + first.height / 2

    await window.mouse.move(x, y)
    await window.mouse.down()
    await window.keyboard.press('Meta+2')
    await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', 'Beta')

    await window.mouse.move(x, y + first.height)
    await expect(window.locator('.workspace-tab-dragging')).toHaveCount(0)
    await window.screenshot({ path: test.info().outputPath('interrupted-tab-drag.png') })
    await window.mouse.up()

    await expect(window.getByRole('tab')).toHaveText(['Alpha', 'Beta'])
    await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', 'Beta')
  },
)
