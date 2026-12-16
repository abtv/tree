// @editing-modes: explicit
import {
  applicationMenuItemChecked,
  clickApplicationMenuItem,
  closeApp,
  expect,
  launchTree,
  node,
  readPersisted,
  readVimPreference,
  seedDocument,
  setCursor,
  test,
} from './fixtures'

const seed = {
  document: { roots: [{ id: 'root', text: 'abc', children: [] }] },
  location: { currentParentId: null, selectedNodeId: 'root' },
}

test.describe('Vim editing toggle', () => {
  for (const preference of ['Vim Editing', 'Float on Top'] as const) {
    test(
      `keeps a newer native ${preference} choice after a delayed startup reply`,
      { tag: '@boundary' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, seed)
        const { app, window } = await launchTree(userDataDir, { vimPreference: false })
        const vim = preference === 'Vim Editing'
        const menu = vim ? 'Edit' : 'Window'
        const channel = vim ? 'tree:get-vim-enabled' : 'tree:get-always-on-top'
        const gate = await app.evaluateHandle((_electron, name) => {
          const control = { waiting: false, release() {} }
          const pending = new Promise<void>((resolve) => {
            control.release = resolve
          })
          globalThis.__treeIpc.wrap(name, async (read, ...args) => {
            const captured = await read(...args)
            control.waiting = true
            await pending
            return captured
          })
          return control
        }, channel)
        await window.reload({ waitUntil: 'domcontentloaded' })
        await expect.poll(() => gate.evaluate((c) => c.waiting)).toBe(true)

        await clickApplicationMenuItem(app, menu, preference)
        await gate.evaluate((c) => c.release())

        const editor = node(window, 1)
        await expect(editor).toBeFocused()
        expect(await applicationMenuItemChecked(app, menu, preference)).toBe(true)
        if (vim) {
          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
          await window.keyboard.press('0')
          await window.keyboard.press('x')
          await expect(editor).toHaveValue('bc')
        } else {
          await expect(window.getByRole('button', { name: 'Unpin window from top' })).toBeVisible()
          expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isAlwaysOnTop())).toBe(
            true,
          )
          await window.keyboard.type('x')
          await expect(editor).toHaveValue('xabc')
        }
      },
    )
  }

  // @requirement PRODUCT.md §20.2.1
  // @requirement PRODUCT.md §20.2.2
  test(
    'starts a first run with standard editing and no Vim mode indicator',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      const { window } = await launchTree(userDataDir, { vimPreference: 'saved' })
      const editor = node(window, 1)

      await expect(window.locator('.vim-toggle')).toHaveCount(0)
      await expect(window.getByLabel('Vim mode')).toHaveCount(0)
      await expect(editor).toBeFocused()

      await window.keyboard.type('ijk')
      await window.keyboard.press('Escape')
      await window.keyboard.type('x')

      await expect(editor).toHaveValue('ijkx')
      await expect(window.getByLabel('Vim mode')).toHaveCount(0)
      expect(readVimPreference(userDataDir)).toBeUndefined()

      await expect(window.locator('.status-bar')).toBeHidden()
      const toolbar = (await window.locator('.location-bar').boundingBox())!
      const pinBox = (await window.getByRole('button', { name: 'Pin window on top' }).boundingBox())!

      expect(pinBox.y + pinBox.height).toBeLessThanOrEqual(toolbar.y + toolbar.height)
      expect(toolbar.x + toolbar.width - (pinBox.x + pinBox.width)).toBeLessThanOrEqual(13)
    },
  )

  // @requirement PRODUCT.md §9.3
  test(
    'switches Vim editing from the Edit menu and keeps the menu and status bar in step',
    {
      tag: '@boundary',
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, seed)
      const first = await launchTree(userDataDir, { vimPreference: 'saved' })
      const editor = node(first.window, 1)

      await setCursor(editor, 1)

      expect(await applicationMenuItemChecked(first.app, 'Edit', 'Vim Editing')).toBe(false)

      await clickApplicationMenuItem(first.app, 'Edit', 'Vim Editing')

      await expect(first.window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(first.window.locator('.vim-toggle')).toHaveCount(0)
      await expect(editor).toBeFocused()

      await first.window.keyboard.press('x')

      await expect(editor).toHaveValue('ac')
      await expect.poll(() => readVimPreference(userDataDir)).toBe(true)

      await clickApplicationMenuItem(first.app, 'Edit', 'Vim Editing')

      await expect(first.window.getByLabel('Vim mode')).toHaveCount(0)
      await expect.poll(() => applicationMenuItemChecked(first.app, 'Edit', 'Vim Editing')).toBe(false)

      await clickApplicationMenuItem(first.app, 'Edit', 'Vim Editing')

      await expect.poll(() => applicationMenuItemChecked(first.app, 'Edit', 'Vim Editing')).toBe(true)

      await closeApp(first.app)

      const second = await launchTree(userDataDir, { vimPreference: 'saved', initialMode: 'normal' })

      expect(await applicationMenuItemChecked(second.app, 'Edit', 'Vim Editing')).toBe(true)

      await clickApplicationMenuItem(second.app, 'Edit', 'Vim Editing')

      await expect(second.window.getByLabel('Vim mode')).toHaveCount(0)
      await expect.poll(() => readVimPreference(userDataDir)).toBe(false)
    },
  )

  // @requirement PRODUCT.md §20.2.1
  // @requirement PRODUCT.md §20.2.3
  test(
    'switches Vim editing on and off, keeps the caret, and restores the choice after restart',
    {
      tag: ['@linux', '@boundary'],
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, seed)
      const first = await launchTree(userDataDir, { vimPreference: 'saved' })
      const editor = node(first.window, 1)

      await setCursor(editor, 1)

      await clickApplicationMenuItem(first.app, 'Edit', 'Vim Editing')

      await expect(first.window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(editor).toBeFocused()

      await first.window.keyboard.press('x')

      await expect(editor).toHaveValue('ac')
      await expect.poll(() => readVimPreference(userDataDir)).toBe(true)

      await closeApp(first.app)

      const second = await launchTree(userDataDir, { vimPreference: 'saved', initialMode: 'normal' })

      await expect(second.window.getByLabel('Vim mode')).toHaveText('NORMAL')

      await clickApplicationMenuItem(second.app, 'Edit', 'Vim Editing')

      await expect(second.window.getByLabel('Vim mode')).toHaveCount(0)
      await expect(node(second.window, 1)).toBeFocused()

      await second.window.keyboard.type('j')

      await expect(node(second.window, 1)).toHaveValue('jac')
      await expect.poll(() => readVimPreference(userDataDir)).toBe(false)

      await closeApp(second.app)

      const third = await launchTree(userDataDir, { vimPreference: 'saved' })

      expect(await applicationMenuItemChecked(third.app, 'Edit', 'Vim Editing')).toBe(false)
      await expect(third.window.getByLabel('Vim mode')).toHaveCount(0)
    },
  )

  // @requirement PRODUCT.md §20.2.3
  test(
    'commits a pending replacement when Vim editing is switched off',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, seed)
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const editor = node(window, 1)
      await editor.focus()

      await setCursor(editor, 0)
      await window.keyboard.press('Shift+R')

      await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

      await window.keyboard.type('X')

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(editor).toHaveValue('Xbc')
      await expect(window.getByLabel('Vim mode')).toHaveCount(0)

      await window.keyboard.press('Meta+z')

      await expect(editor).toHaveValue('abc')

      await window.keyboard.press('Meta+Shift+z')

      await expect(editor).toHaveValue('Xbc')

      await closeApp(app)

      expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('Xbc')
    },
  )

  // @requirement PRODUCT.md §20.5
  test('uses the Zenburn palette for every dark Vim mode indicator', { tag: '@render' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, seed)
    const { window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })
    await window.emulateMedia({ colorScheme: 'dark' })
    await window.mouse.move(5, 5)
    const indicator = window.getByLabel('Vim mode')
    const states = [
      { label: 'NORMAL', keys: [], color: 'rgb(143, 178, 143)' },
      { label: 'INSERT', keys: ['i'], color: 'rgb(140, 208, 211)' },
      { label: 'VISUAL', keys: ['Escape', 'v'], color: 'rgb(240, 223, 175)' },
      { label: 'VISUAL NODE', keys: ['Escape', 'V'], color: 'rgb(240, 223, 175)' },
      { label: 'REPLACE', keys: ['Escape', 'R'], color: 'rgb(204, 147, 147)' },
    ]
    for (const { label, keys, color } of states) {
      for (const key of keys) await window.keyboard.press(key)

      await expect(indicator).toHaveText(label)
      await expect(indicator).toHaveCSS('background-color', 'rgb(43, 43, 43)')
      await expect(indicator).toHaveCSS('color', color)
      await expect(indicator).toHaveScreenshot(`vim-mode-${label.toLowerCase().replaceAll(' ', '-')}-dark.png`)
    }
  })

  // @requirement PRODUCT.md §2.2
  // @requirement PRODUCT.md §20.5
  // The toggle reflects the native window pin that its click sets through IPC.
  test(
    'matches the pinned button to the Normal badge across appearances',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, seed)
      const { window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })
      const toggle = window.locator('.always-on-top-toggle')
      const badge = window.getByLabel('Vim mode')
      await expect(badge).toHaveText('NORMAL')

      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-pressed', 'true')

      for (const [appearance, colorScheme, icon] of [
        ['system', 'light', 'rgb(255, 255, 255)'],
        ['system', 'dark', 'rgb(220, 220, 204)'],
        ['light', 'light', 'rgb(255, 255, 255)'],
        ['dark', 'dark', 'rgb(220, 220, 204)'],
        ['gray', 'light', 'rgb(61, 43, 90)'],
        ['white', 'light', 'rgb(61, 43, 90)'],
      ] as const) {
        if (appearance !== 'system') {
          await window.evaluate((value) => globalThis.window.treeApi.setAppearance(value), appearance)
        }
        await window.emulateMedia({ colorScheme })
        await expect(window.locator('html')).toHaveAttribute('data-appearance', appearance)
        const background = await badge.evaluate((el) => getComputedStyle(el).backgroundColor)

        await toggle.hover()
        await expect(toggle).toHaveCSS('background-color', background)
        await expect(toggle).toHaveCSS('color', icon)
        await window.mouse.move(5, 5)
        await expect(toggle).toHaveCSS('color', icon)
        await expect(toggle).toHaveCSS('background-color', background)

        if (appearance === 'light') {
          await window.keyboard.press('i')
          await expect(badge).toHaveText('INSERT')
          await expect(toggle).toHaveCSS('background-color', background)
          await window.keyboard.press('Escape')
          await expect(badge).toHaveText('NORMAL')
        }
      }

      await toggle.click()
      await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    },
  )

  test(
    'shows the status bar only in Vim when idle in both appearances',
    {
      tag: ['@boundary', '@render'],
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, seed)
      const { app, window } = await launchTree(userDataDir, { vimPreference: false })
      const statusBar = window.locator('.status-bar')

      await window.mouse.move(5, 5)

      const clip = await window.evaluate(() => ({ x: 0, y: innerHeight - 27, width: innerWidth, height: 27 }))
      await expect(statusBar).toBeHidden()
      await expect(window).toHaveScreenshot('vim-toggle-off-light.png', { clip })

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')
      await window.mouse.move(5, 5)

      await expect(statusBar).toHaveScreenshot('vim-toggle-on-light.png')

      await window.emulateMedia({ colorScheme: 'dark' })

      await expect(statusBar).toHaveScreenshot('vim-toggle-on-dark.png')

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')
      await window.mouse.move(5, 5)

      await expect(statusBar).toBeHidden()
      await expect(window).toHaveScreenshot('vim-toggle-off-dark.png', { clip })
    },
  )
})
