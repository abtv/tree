// @editing-modes: vim
import type { ElectronApplication } from '@playwright/test'
import { SAVE_LOCKED_MESSAGE } from '../../src/domain/product-messages'
import {
  allowRendererError,
  blockSaves,
  clickApplicationMenuQuit,
  exactMessage,
  expect,
  fireIdleSave,
  idleSavePoll,
  launchTree,
  node,
  readSaveAttempts,
  restoreSaves,
  seedDocument,
  setCursor,
  test,
} from './fixtures'

test.use({ editingMode: 'vim' })

async function createNativeFocusSwitch(app: ElectronApplication): Promise<() => Promise<void>> {
  // Both windows belong to the fixture's Electron process. Let its normal quit close them:
  // closing the companion mid-test has stalled renderer calls after focus already returned.
  const other = await app.evaluateHandle(
    ({ BrowserWindow }) => new BrowserWindow({ width: 200, height: 100, show: false }),
  )
  return () =>
    other.evaluate((browserWindow) => {
      browserWindow.show()
      browserWindow.focus()
    })
}

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.2.20
test(
  'continues a rich Visual selection after native window blur',
  { tag: ['@native-focus', '@input'] },
  async ({ userDataDir }) => {
    const text = 'alpha\nbeta https://example.com'
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'one', text, children: [] },
          { id: 'neighbor', text: 'Unaffected neighbor', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    // A visible native window is required; Playwright otherwise emulates an always-focused document.
    // The test therefore needs exclusive macOS activation. Copies that run in parallel compete for
    // it and fail a focus poll, so repeat this test with `--workers=1`. An ordinary run starts one copy.
    const { app, window } = await launchTree(userDataDir, {
      initialMode: 'normal',
      windows: 'visible',
      shortcut: 'stub',
    })
    const nativeFocus = await window.context().newCDPSession(window)
    await nativeFocus.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    const main = await app.browserWindow(window)
    await main.evaluate((browserWindow) => browserWindow.focus())
    await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(true)
    const editor = node(window, 1)
    const row = window.locator('.node-row[data-node-id="one"]')
    const neighbor = window.locator('.node-row[data-node-id="neighbor"]')
    const band = (target: typeof row) =>
      target.evaluate((element) => {
        const style = getComputedStyle(element, '::after')
        return { content: style.content, top: style.top, height: style.height }
      })
    // Move with keys: Normal mode redraws its own caret on a focus return, not one placed by script.
    await expect(editor).toBeFocused()
    await window.keyboard.press('w')
    await window.keyboard.press('e')
    const activeBand = { content: '""', top: '20px', height: '20px' }
    await expect.poll(() => band(row)).toEqual(activeBand)

    // Focusing another native window preserves Chromium's active editor on return. Calling
    // BrowserWindow.blur() directly instead resets native focus to the first focusable control.
    const focusOtherWindow = await createNativeFocusSwitch(app)

    const expectInactiveBand = async (mode: string): Promise<void> => {
      await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(false)
      await expect.poll(() => band(row)).toEqual(activeBand)
      expect((await band(neighbor)).content).toBe('none')
      await window.screenshot({ path: test.info().outputPath(`inactive-${mode}-line.png`) })
    }
    const refocus = async (): Promise<void> => {
      await main.evaluate((browserWindow) => browserWindow.focus())
      await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(true)
      await expect(editor).toBeFocused()
    }
    await focusOtherWindow()
    await expectInactiveBand('normal')
    await refocus()
    await window.keyboard.press('v')
    await window.keyboard.press('h')
    await expect.poll(() => band(row)).toEqual(activeBand)
    await focusOtherWindow()
    await expectInactiveBand('visual')
    await refocus()

    await window.keyboard.press('h')

    expect(await window.evaluate(() => getSelection()?.toString())).toBe('eta')

    await window.keyboard.press('d')

    await expect(editor).toHaveText('alpha\nb https://example.com')

    await window.keyboard.press('u')

    await expect(editor).toHaveText(text)
    await expect(editor.locator('a')).toHaveAttribute('href', 'https://example.com')
  },
)

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.2.28
test(
  'keeps Search and the command panel open while another application is active',
  { tag: ['@native-focus', '@input'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'one', text: 'alpha', children: [] },
          { id: 'two', text: 'beta', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    // As above, only a visible native window loses real focus to another window.
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', windows: 'visible' })
    const nativeFocus = await window.context().newCDPSession(window)
    await nativeFocus.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    const main = await app.browserWindow(window)
    await main.evaluate((browserWindow) => browserWindow.focus())
    await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(true)
    const editor = node(window, 1)
    await editor.focus()
    const focusOtherWindow = await createNativeFocusSwitch(app)
    const leaveAndReturn = async (): Promise<void> => {
      await focusOtherWindow()
      await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(false)
      await expect(window.locator('.global-search-popup, .command-panel')).toHaveCount(1)
      await main.evaluate((browserWindow) => browserWindow.focus())
      await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(true)
    }

    await window.keyboard.press('Meta+f')
    const query = window.getByRole('searchbox', { name: 'Search query' })
    await query.fill('alp')
    await expect(window.getByLabel('Result position')).toHaveText('1 / 1')
    await leaveAndReturn()

    await expect(query).toBeFocused()
    await expect(query).toHaveValue('alp')
    await window.keyboard.type('ha')
    await expect(query).toHaveValue('alpha')
    await window.keyboard.press('Escape')
    await expect(window.locator('.global-search-popup')).toHaveCount(0)
    await expect(editor).toBeFocused()

    await window.keyboard.press('Meta+Shift+p')
    const command = window.getByRole('combobox', { name: 'Command' })
    await command.fill('toggle')
    await leaveAndReturn()

    await expect(command).toBeFocused()
    await expect(command).toHaveValue('toggle')
    await window.keyboard.press('Escape')
    await expect(window.locator('.command-panel')).toHaveCount(0)
    await expect(editor).toBeFocused()
  },
)

// @requirement PRODUCT.md §9
// @requirement PRODUCT.md §20.2.20
// @requirement PRODUCT.md §20.14.7
test(
  'returns Normal-mode focus after the application is hidden or the window is blurred',
  { tag: ['@native-focus', '@input'] },
  async ({ userDataDir }) => {
    const text = 'alpha\nbeta https://example.com'
    seedDocument(userDataDir, {
      document: {
        roots: [
          {
            id: 'branch',
            text: 'Branch',
            children: [
              { id: 'plain', text: 'alpha beta', children: [] },
              { id: 'rich', text, children: [] },
            ],
          },
          ...Array.from({ length: 200 }, (_, i) => ({ id: `task${i}`, text: `Review plans ${i}`, children: [] })),
        ],
      },
      location: { currentParentId: 'branch', selectedNodeId: 'plain' },
    })
    // As above, only a visible native window loses real focus.
    const { app, window } = await launchTree(userDataDir, {
      initialMode: 'normal',
      windows: 'visible',
      shortcut: 'stub',
    })
    const nativeFocus = await window.context().newCDPSession(window)
    await nativeFocus.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    const main = await app.browserWindow(window)
    await main.evaluate((browserWindow) => browserWindow.focus())
    await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(true)
    const plain = node(window, 1)
    const rich = node(window, 2)
    // Unlike another focused window, these deactivations make Chromium focus the first control on return.
    const leaveAndReturn = async (leave: 'hide' | 'blur', whileAway?: () => Promise<void>): Promise<void> => {
      if (leave === 'hide') await app.evaluate(({ app }) => app.hide())
      else await main.evaluate((browserWindow) => browserWindow.blur())
      await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(false)
      if (whileAway) {
        // Observe the inactive window after Chromium has applied initial focus and painted.
        await window.evaluate(
          () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        )
        expect(await window.evaluate(() => document.hasFocus())).toBe(false)
        await whileAway()
      }
      // Cmd+0 surfaces the window with the same show and focus calls.
      await main.evaluate((browserWindow) => {
        browserWindow.show()
        browserWindow.focus()
      })
      await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(true)
    }
    // Every caret that must survive a return is moved with keys, as in the test above.
    await expect(plain).toBeFocused()
    await window.keyboard.press('w')
    await expect(plain).toHaveJSProperty('selectionStart', 6)
    // The substituted control must not run focus handlers before the editor gets focus back.
    await window.getByRole('button', { name: 'Top level' }).evaluate((button) => {
      const probe = globalThis as typeof globalThis & { topLevelFocusEvents?: number }
      probe.topLevelFocusEvents = 0
      button.addEventListener('focus', () => (probe.topLevelFocusEvents = (probe.topLevelFocusEvents ?? 0) + 1))
    })

    await leaveAndReturn('hide')

    await expect(plain).toBeFocused()
    expect(
      await window.evaluate(
        () => (globalThis as typeof globalThis & { topLevelFocusEvents?: number }).topLevelFocusEvents,
      ),
    ).toBe(0)

    await window.keyboard.press('x')

    await expect(plain).toHaveValue('alpha eta')

    await window.keyboard.press('u')
    await window.keyboard.press('j')
    await expect(rich).toBeFocused()
    await window.keyboard.press('0')
    await window.keyboard.press('w')
    await window.keyboard.press('e')
    await window.keyboard.press('v')
    await window.keyboard.press('h')

    await leaveAndReturn('blur')

    await expect(rich).toBeFocused()

    await window.keyboard.press('h')

    expect(await window.evaluate(() => getSelection()?.toString())).toBe('eta')

    await window.keyboard.press('d')

    await expect(rich).toHaveText('alpha\nb https://example.com')
    await expect(plain).toHaveValue('alpha beta')

    await window.keyboard.press('k')
    await window.keyboard.press('0')
    await window.keyboard.press('/')
    const query = window.getByRole('searchbox', { name: 'Search query' })
    await expect(query).toBeFocused()
    await query.pressSequentially('alp')

    // Search opened with `/` stays open with its query, and Escape returns to the Normal caret.
    await leaveAndReturn('hide')

    await expect(query).toBeFocused()
    await expect(query).toHaveValue('alp')

    await window.keyboard.press('Escape')

    await expect(query).toHaveCount(0)
    await expect(rich).toBeFocused()

    await window.keyboard.press('x')

    await expect(rich).toHaveText('lpha\nb https://example.com')

    await window.keyboard.press('Meta+Shift+p')
    const command = window.getByRole('combobox', { name: 'Command' })
    await command.fill('toggle')

    await leaveAndReturn('hide')

    await expect(command).toBeFocused()
    await expect(command).toHaveValue('toggle')

    await window.keyboard.press('Escape')

    await expect(window.locator('.command-panel')).toHaveCount(0)
    await expect(rich).toBeFocused()

    // At Top level the initial tab stop is in the list. Native focus can scroll it
    // into view and mount earlier rows while the application is inactive.
    await window.getByRole('button', { name: 'Top level', exact: true }).click()
    await window.keyboard.press('G')
    const last = window.locator('[data-node-id="task199"] .node-input')
    await expect(last).toBeFocused()
    await window.keyboard.press('0')
    await window.keyboard.press('w')
    await expect(last).toHaveJSProperty('selectionStart', 7)
    await expect(last).toBeInViewport({ ratio: 1 })
    await expect(window.locator('[data-node-id="branch"]')).toHaveCount(0)
    const viewport = window.locator('.scroll-viewport')
    const top = await viewport.evaluate((element) => element.scrollTop)
    expect(top).toBeGreaterThan(0)

    await leaveAndReturn('blur', async () => {
      expect(await viewport.evaluate((element) => element.scrollTop)).toBe(top)
      const selected = window.locator('[data-node-id="task199"]')
      await window.screenshot({ path: test.info().outputPath('inactive-scrolled-list.png') })
      expect(await selected.evaluate((row) => getComputedStyle(row, '::after').content)).toBe('""')
    })

    await expect(last).toBeFocused()
    await expect(last).toHaveJSProperty('selectionStart', 7)
    await expect(last).toHaveJSProperty('selectionEnd', 8)
    expect(await viewport.evaluate((element) => element.scrollTop)).toBe(top)

    await window.keyboard.press('Meta+Shift+p')
    await command.fill('toggle')
    const panelTop = await viewport.evaluate((element) => element.scrollTop)

    await leaveAndReturn('hide')

    await expect(command).toBeFocused()
    await expect(command).toHaveValue('toggle')
    expect(await viewport.evaluate((element) => element.scrollTop)).toBe(panelTop)

    await window.keyboard.press('Escape')
    await expect(last).toBeFocused()

    // At Top level Search itself can be the first tab stop. Chromium can then
    // select the entire query without changing the focused element.
    await window.keyboard.press('Meta+f')
    const prefix = 'Review long-term plans for the next meeting. '.repeat(4)
    await query.fill(prefix + 'plant')
    await window.keyboard.press('Meta+ArrowLeft')
    await window.keyboard.press('Meta+ArrowRight')
    await window.keyboard.press('Shift+ArrowLeft')
    const left = await query.evaluate((field) => field.scrollLeft)
    expect(left).toBeGreaterThan(0)
    await expect(query).toHaveJSProperty('selectionStart', prefix.length + 4)

    await leaveAndReturn('blur', async () => {
      expect(await query.evaluate((field) => field.scrollLeft)).toBe(left)
      await expect(query).toHaveJSProperty('selectionStart', prefix.length + 4)

      // Hiding an already inactive window can apply initial focus a second time on show.
      await app.evaluate(({ app }) => app.hide())
      await expect.poll(() => app.evaluate(({ app }) => app.isHidden())).toBe(true)
    })

    await expect(query).toBeFocused()
    expect(await query.evaluate((field) => field.scrollLeft)).toBe(left)
    await expect(query).toHaveJSProperty('selectionDirection', 'backward')
    await window.keyboard.press('s')
    await expect(query).toHaveValue(prefix + 'plans')

    await window.keyboard.press('Escape')
    await expect(last).toBeFocused()
    await window.keyboard.press('k')

    const previous = window.locator('[data-node-id="task198"] .node-input')
    await expect(previous).toBeFocused()
    await expect(previous).toHaveJSProperty('selectionStart', 7)
    await expect(previous).toHaveJSProperty('selectionEnd', 8)
  },
)

// src/renderer/selection-interruptions.browser.test.tsx owns the keyboard and pointer image preview round trips.
// @requirement PRODUCT.md §16.2
// @requirement PRODUCT.md §20.2.19
// @requirement PRODUCT.md §20.2.20
test(
  'continues Visual motions after canceling quit confirmation @linux',
  { tag: '@boundary' },
  async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'alpha beta', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    allowRendererError(/^Changes could not be saved: save blocked$/)
    allowRendererError(/^Operation failed: save blocked$/)
    allowRendererError(exactMessage(SAVE_LOCKED_MESSAGE))
    await window.clock.install()
    await blockSaves(app, { countAttempts: true })
    const editor = node(window, 1)
    await window.keyboard.press('A')
    await window.keyboard.type('!')
    await window.keyboard.press('Escape')
    for (let attempt = 1; attempt <= 3; attempt++) {
      await fireIdleSave(window)
      await expect.poll(() => readSaveAttempts(app), idleSavePoll).toBe(attempt)
    }
    await expect(window.getByText(SAVE_LOCKED_MESSAGE, { exact: true })).toBeVisible()
    await expect(editor).not.toBeEditable()
    const mode = window.getByLabel('Vim mode')
    const textSelection = () =>
      editor.evaluate((element) => {
        const input = element as HTMLTextAreaElement
        return { start: input.selectionStart, end: input.selectionEnd, text: input.value }
      })
    await window.keyboard.press('0')
    await window.keyboard.press('l')
    const normal = await textSelection()
    expect(normal.start).toBe(1)

    await window.keyboard.press('c')
    await window.keyboard.press('w')

    await expect(mode).toHaveText('NORMAL')
    await expect(editor).toBeFocused()
    expect(await textSelection()).toEqual(normal)
    await window.screenshot({ path: testInfo.outputPath('locked-vim-normal.png') })

    await window.keyboard.press('v')
    await window.keyboard.press('l')

    await expect(mode).toHaveText('VISUAL')
    expect(await textSelection()).toEqual({ start: 1, end: 3, text: normal.text })

    await window.keyboard.press('U')
    await window.keyboard.press('d')

    await expect(mode).toHaveText('VISUAL')
    await expect(editor).toBeFocused()
    expect(await textSelection()).toEqual({ start: 1, end: 3, text: normal.text })
    expect(await readSaveAttempts(app)).toBe(3)
    await window.screenshot({ path: testInfo.outputPath('locked-vim-visual.png') })
    await window.keyboard.press('Escape')

    for (const escape of [false, true]) {
      await setCursor(editor, 1)
      await window.keyboard.press('v')
      await window.keyboard.press('l')
      await clickApplicationMenuQuit(app)

      await expect(window.getByRole('alertdialog', { name: 'Quit without saving' })).toBeVisible()

      if (escape) await window.keyboard.press('Escape')
      else await window.getByRole('button', { name: 'Cancel', exact: true }).click()
      await window.keyboard.press('l')

      await expect(editor).toBeFocused()
      expect(
        await editor.evaluate((element) => {
          const input = element as HTMLTextAreaElement
          return input.value.slice(input.selectionStart, input.selectionEnd)
        }),
      ).toBe('lph')

      await window.keyboard.press('Escape')
    }

    await restoreSaves(app)
  },
)
