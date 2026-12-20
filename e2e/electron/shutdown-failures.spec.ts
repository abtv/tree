// @editing-modes: independent
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { QUIT_WITHOUT_SAVING_PROMPT, SAVE_LOCKED_MESSAGE } from '../../src/domain/product-messages'
import { captureQuitTimer } from './quit-timer'
import {
  allowRendererError,
  blockSaves,
  clickApplicationMenuItem,
  clickApplicationMenuQuit,
  closeMainWindow,
  configureHiddenParallelTests,
  documentPath,
  exactMessage,
  expect,
  fireIdleSave,
  idleSavePoll,
  launchTree,
  node,
  readPersisted,
  readSaveAttempts,
  restoreSaves,
  seedDocument,
  setCursor,
  setMainWindowBounds,
  test,
  tryReadPersisted,
  typeInto,
} from './fixtures'

test.describe('shutdown failure handling', { tag: '@boundary' }, () => {
  configureHiddenParallelTests()

  test(
    'seals editing between the final save and the main-process quit acknowledgement',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await typeInto(editor, 'before')
      const gate = await app.evaluateHandle(() => {
        const control = { started: false, release() {} }
        const pending = new Promise<void>((resolve) => {
          control.release = resolve
        })
        globalThis.__treeIpc.wrap('tree:quit', async (original, ...args) => {
          if (typeof args[1] === 'string') {
            control.started = true
            await pending
          }
          return original(...args)
        })
        return control
      })

      await clickApplicationMenuQuit(app)
      await expect.poll(() => gate.evaluate((control) => control.started)).toBe(true)
      await window.keyboard.type('!')

      await expect(editor).toHaveValue('before')
      const closed = app.waitForEvent('close')
      await gate.evaluate((control) => control.release())
      await closed
      const reopened = await launchTree(userDataDir)
      await expect(node(reopened.window, 1)).toHaveValue('before')
    },
  )

  for (const surface of ['About', 'Search'] as const) {
    // @requirement PRODUCT.md §16.2
    // @requirement PRODUCT.md §20.3
    // @requirement PRODUCT.md §20.5
    test(`keeps the failed-save alert above ${surface} and returns focus on Cancel`, async ({ userDataDir }) => {
      const appearance = surface === 'About' ? 'light' : 'dark'
      const { app, window } = await launchTree(userDataDir)
      await window.emulateMedia({ colorScheme: appearance })
      allowRendererError(exactMessage('Changes could not be saved: save blocked'))
      allowRendererError(exactMessage('Operation failed: save blocked'))
      allowRendererError(exactMessage(SAVE_LOCKED_MESSAGE))
      await window.clock.install()
      await blockSaves(app, { countAttempts: true })
      await typeInto(node(window, 1), 'pending')
      for (let attempt = 1; attempt <= 3; attempt++) {
        await fireIdleSave(window)
        await expect.poll(() => readSaveAttempts(app), idleSavePoll).toBe(attempt)
      }
      await expect(window.getByText(SAVE_LOCKED_MESSAGE, { exact: true })).toBeVisible()
      const previous = surface === 'About' ? window.locator('#about-close') : window.getByRole('searchbox')
      if (surface === 'About') await clickApplicationMenuItem(app, 'Tree', 'About Tree')
      else {
        await window.keyboard.press('Meta+f')
        await previous.fill('unfinished')
      }
      await expect(previous).toBeFocused()
      const background = await previous.evaluate(
        (input) => getComputedStyle(input.closest('dialog, .global-search-popup')!).backgroundColor,
      )

      await clickApplicationMenuQuit(app)

      const alert = window.getByRole('alertdialog')
      const cancel = alert.getByRole('button', { name: 'Cancel' })
      await expect(cancel).toBeFocused()
      const panel = alert.locator('.quit-without-saving')
      await expect(panel).toHaveCSS('background-color', background)
      await expect(panel).toHaveScreenshot(`quit-confirmation-${appearance}.png`)
      await expect
        .poll(() =>
          cancel.evaluate((button) => {
            const box = button.getBoundingClientRect()
            return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === button
          }),
        )
        .toBe(true)
      await window.keyboard.press('Tab')
      const quit = alert.getByRole('button', { name: 'Quit without saving' })
      await expect(quit).toBeFocused()
      await expect(quit).toHaveCSS('outline-style', 'solid')
      await expect(cancel).toHaveCSS('outline-style', 'none')

      if (surface === 'About') await setMainWindowBounds(app, { width: 320, height: 320 })
      for (let i = 0; i < 9; i++) await window.keyboard.press('Meta+=')

      await expect(quit).toBeFocused()
      await expect(quit).toHaveCSS('font-size', '21px')
      expect(await panel.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
      await expect(alert.getByRole('paragraph')).toBeInViewport({ ratio: 1 })
      await expect(quit).toBeInViewport({ ratio: 1 })

      if (surface === 'Search') {
        for (let i = 0; i < 9; i++) await window.keyboard.press('Meta+-')

        await expect(quit).toHaveCSS('font-size', '13px')
      }
      await window.keyboard.press('Shift+Tab')
      await expect(cancel).toBeFocused()
      await window.keyboard.press('Meta+f')
      await window.keyboard.press('Meta+Shift+p')
      if (surface === 'Search') {
        await expect
          .poll(() =>
            app.evaluate(
              ({ Menu }) =>
                Menu.getApplicationMenu()
                  ?.items.find((item) => item.label === 'Edit')
                  ?.submenu?.items.find((item) => item.label === 'Search…')?.enabled,
            ),
          )
          .toBe(false)
        await clickApplicationMenuItem(app, 'Tree', 'About Tree')
        await expect(window.locator('#app-about-dialog[open]')).toHaveCount(0)
      }
      await expect(cancel).toBeFocused()
      if (surface === 'Search') await window.keyboard.press('Escape')
      else await cancel.click()

      await expect(alert).toHaveCount(0)
      await expect(previous).toBeFocused()
      await expect(previous).toBeInViewport({ ratio: 1 })
      if (surface !== 'About') await expect(previous).toHaveValue('unfinished')
      await restoreSaves(app)
    })
  }

  test('keeps the app open after a save failure and quits after a successful retry', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)

    allowRendererError(/^Changes could not be saved: (?:EEXIST|EISDIR|ENOTDIR): /)
    allowRendererError(/^Operation failed: (?:EEXIST|EISDIR|ENOTDIR): /)

    const dataDirectory = join(userDataDir, 'data')
    const temporaryDocumentPath = join(dataDirectory, 'document.json.tmp')

    mkdirSync(temporaryDocumentPath)

    // Control renderer save timers independently of the captured main-process quit timer.
    await window.clock.install()
    const initialText = 'unsaved one two three four five six seven eight nine'
    const recoveryText = ' recovered ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen'

    await typeInto(node(window, 1), initialText)

    await expect(window.getByText(/Changes could not be saved:/)).toBeVisible()

    await node(window, 1).press('Meta+q')

    await expect(window.getByText(/Operation failed:/)).toBeVisible()
    expect(app.process().exitCode).toBeNull()
    await expect(
      window.getByText('Operation failed: The application could not finish saving before quit.'),
    ).toHaveCount(0)

    rmSync(temporaryDocumentPath, { recursive: true, force: true })
    await typeInto(node(window, 1), recoveryText)

    await expect(window.getByText(/Changes could not be saved:/)).toHaveCount(0)

    await fireIdleSave(window)

    await expect
      .poll(() => tryReadPersisted(userDataDir)?.document.roots[0]?.text ?? '', idleSavePoll)
      .toBe(`${initialText}${recoveryText}`)

    const closed = new Promise<void>((resolve) => app.once('close', resolve))
    await clickApplicationMenuQuit(app)
    await closed
  })

  test(
    'suppresses duplicate quit requests, reports timeout, and permits retry',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)

      await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)

      allowRendererError(/Operation failed: The application could not finish saving before quit\./)
      const save = await app.evaluateHandle(() => {
        const control = { started: false, release: () => {} }
        const gate = new Promise<void>((resolve) => {
          control.release = resolve
        })
        globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
          if (!control.started) {
            control.started = true
            await gate
          }
          return original(...args)
        })
        return control
      })
      await window.evaluate(() => {
        const state = globalThis as typeof globalThis & {
          __quitRequestCount?: number
          treeApi: { onQuitRequested(listener: () => void): () => void }
        }
        state.__quitRequestCount = 0
        state.treeApi.onQuitRequested(() => {
          state.__quitRequestCount = (state.__quitRequestCount ?? 0) + 1
        })
      })

      await typeInto(node(window, 1), 'delayed save')
      const expireQuitTimer = await captureQuitTimer(app, 'native')

      await clickApplicationMenuQuit(app)
      await clickApplicationMenuQuit(app)

      await expect
        .poll(() =>
          window.evaluate(() => (globalThis as typeof globalThis & { __quitRequestCount?: number }).__quitRequestCount),
        )
        .toBe(1)
      await expect.poll(() => save.evaluate((control) => control.started)).toBe(true)
      await expect(
        window.getByText('Operation failed: The application could not finish saving before quit.'),
      ).toHaveCount(0)

      await expireQuitTimer()

      await expect(
        window.getByText('Operation failed: The application could not finish saving before quit.'),
      ).toBeVisible({ timeout: 7_000 })
      expect(app.process().exitCode).toBeNull()

      await save.evaluate((control) => control.release())

      await expect.poll(() => readPersisted(userDataDir).document.roots[0]?.text).toBe('delayed save')
      await expect(
        window.getByText('Operation failed: The application could not finish saving before quit.'),
      ).toBeVisible()

      await save.dispose()
      const closed = new Promise<void>((resolve) => app.once('close', resolve))
      await clickApplicationMenuQuit(app)
      await closed
    },
  )

  // @requirement PRODUCT.md §9.2
  test('flushes pending changes and quits when the window is closed', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)

    const text = 'window close flush pending'

    await typeInto(node(window, 1), text)

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('')

    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await closeMainWindow(app)
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(text)
  })

  test('flushes pending changes and quits when the window is closed while the application is not frontmost', async ({
    userDataDir,
  }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)

    const text = 'hidden window close flush pending'

    await typeInto(node(window, 1), text)

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('')

    // The application is inactive from here on, so the focused-window selector returns null.
    await app.evaluate(({ app: electronApp }) => electronApp.hide())

    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow() === null)).toBe(true)

    const closed = app.waitForEvent('close', { timeout: 10_000 })

    await closeMainWindow(app)
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(text)
  })

  test('flushes text typed while the quit save is in flight', { tag: '@linux' }, async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)

    await app.evaluate(() => {
      const control = globalThis as typeof globalThis & {
        saveCalls?: number
        firstSaveStarted?: boolean
        releaseFirstSave?: () => void
      }
      control.saveCalls = 0
      const gate = new Promise<void>((resolve) => {
        control.releaseFirstSave = resolve
      })
      globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
        control.saveCalls = (control.saveCalls ?? 0) + 1
        if (control.saveCalls === 1) {
          control.firstSaveStarted = true
          await gate
        }
        return original(...args)
      })
    })

    const beforeQuit = 'before quit'
    const typedWhilePending = ' typed while quit save pending'

    await typeInto(node(window, 1), beforeQuit)
    await clickApplicationMenuQuit(app)

    await expect
      .poll(() =>
        app.evaluate(() => (globalThis as typeof globalThis & { firstSaveStarted?: boolean }).firstSaveStarted),
      )
      .toBe(true)

    await typeInto(node(window, 1), typedWhilePending)
    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await app.evaluate(() => (globalThis as typeof globalThis & { releaseFirstSave?: () => void }).releaseFirstSave?.())
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(`${beforeQuit}${typedWhilePending}`)
  })

  // The pending-edit finisher's ordering, failed-flush retry and in-flight capture are covered by
  // `editor-store.test.ts`, `use-node-input-bindings.editing-sessions.test.tsx` and `App.test.tsx`. The menu quit, the
  // window-close failure and retry, and the in-flight quit save keep their real paths above and below
  // with ordinary pending text; native Cmd+Q in the editor keeps the pending Replace session.
  // @requirement PRODUCT.md §20.2.5
  test('persists a pending Replace edit when Cmd+Q is pressed in the editor', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)

    const editor = node(window, 1)

    await typeInto(editor, 'abcd')
    await setCursor(editor, 2)
    await window.keyboard.press('Escape')
    await window.keyboard.press('R')
    await window.keyboard.type('XY')

    await expect(editor).toHaveValue('aXYd')

    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await editor.press('Meta+q').catch(() => undefined)
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('aXYd')
  })

  // @requirement PRODUCT.md §16.2
  // @requirement PRODUCT.md §20.2.5
  test(
    'saves a Replace draft on retry after a background save lock',
    { tag: '@linux' },
    async ({ userDataDir }, testInfo) => {
      const url = 'https://example.test'
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'draft', text: '', children: [] },
            { id: 'peer', text: url, links: [{ start: 0, end: url.length, url }], children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'draft' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)
      allowRendererError(exactMessage('Changes could not be saved: save blocked'))
      allowRendererError(exactMessage('Operation failed: save blocked'))
      allowRendererError(exactMessage(SAVE_LOCKED_MESSAGE))
      await window.clock.install()
      await blockSaves(app, { countAttempts: true })
      const editor = node(window, 1)
      const mode = window.getByLabel('Vim mode')
      await typeInto(editor, 'abcd')
      await window.keyboard.press('Escape')

      for (let attempt = 1; attempt <= 2; attempt++) {
        await fireIdleSave(window)
        await expect.poll(() => readSaveAttempts(app), idleSavePoll).toBe(attempt)
      }
      await window.keyboard.press('0')
      await window.keyboard.press('l')
      await window.keyboard.press('R')
      await window.keyboard.type('XY')
      await expect(editor).toHaveValue('aXYd')

      await fireIdleSave(window)

      await expect.poll(() => readSaveAttempts(app), idleSavePoll).toBe(3)
      await expect(window.getByText(SAVE_LOCKED_MESSAGE, { exact: true })).toBeVisible()
      await expect(editor).not.toBeEditable()
      await expect(editor).toHaveValue('aXYd')
      await window.screenshot({ path: testInfo.outputPath('locked-vim-replace-draft.png') })

      await window.keyboard.press('Escape')
      await window.keyboard.press('0')
      await window.keyboard.press('l')

      await expect(mode).toHaveText('NORMAL')
      await expect(editor).toBeFocused()
      await expect(editor).toHaveJSProperty('selectionStart', 1)
      await window.keyboard.press('j')
      const peer = node(window, 2)
      await expect(peer).toBeFocused()

      await clickApplicationMenuQuit(app)
      await expect(window.getByText(QUIT_WITHOUT_SAVING_PROMPT)).toBeVisible()
      await window.getByRole('button', { name: 'Cancel' }).click()
      await expect(window.getByText(QUIT_WITHOUT_SAVING_PROMPT)).toHaveCount(0)
      await expect(peer).toBeFocused()
      await expect(editor).toHaveValue('aXYd')
      expect(app.process().exitCode).toBeNull()

      await restoreSaves(app)
      const closed = new Promise<void>((resolve) => app.once('close', resolve))

      await clickApplicationMenuQuit(app)
      await closed

      expect(readPersisted(userDataDir).document.roots.map((root) => root.text)).toEqual(['aXYd', url])
    },
  )

  test('keeps the app open after a window-close save failure and quits on an immediate retry', async ({
    userDataDir,
  }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)

    allowRendererError(exactMessage('Changes could not be saved: save blocked'))
    allowRendererError(exactMessage('Operation failed: save blocked'))
    await blockSaves(app)

    // Exactly ten words trigger one volume save attempt before the window close.
    const initialText = 'window close failure alpha beta gamma delta epsilon zeta eta'

    await typeInto(node(window, 1), initialText)

    await expect(window.getByText(/Changes could not be saved:/)).toBeVisible()

    await closeMainWindow(app)

    expect(app.process().exitCode).toBeNull()
    await expect(window.getByText(/Operation failed:.*save blocked/)).toBeVisible()
    await expect(
      window.getByText('Operation failed: The application could not finish saving before quit.'),
    ).toHaveCount(0)

    await restoreSaves(app)
    const recoveryText = ' recovered one two three four five six seven eight nine ten'

    await typeInto(node(window, 1), recoveryText)
    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await closeMainWindow(app)
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(`${initialText}${recoveryText}`)
  })

  test('cancels a window-close quit while locked and confirms without saving on the next close', async ({
    userDataDir,
  }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)

    allowRendererError(exactMessage('Changes could not be saved: save blocked'))
    allowRendererError(exactMessage('Operation failed: save blocked'))
    allowRendererError(exactMessage(SAVE_LOCKED_MESSAGE))
    await blockSaves(app)

    const text = 'locked window close alpha beta gamma delta epsilon zeta eta theta iota kappa lambda'

    await typeInto(node(window, 1), text)

    await expect(window.getByText(SAVE_LOCKED_MESSAGE)).toBeVisible({ timeout: 15_000 })

    await closeMainWindow(app)

    await expect(window.getByText(QUIT_WITHOUT_SAVING_PROMPT)).toBeVisible({ timeout: 8_000 })

    await window.getByRole('button', { name: 'Cancel' }).click()

    await expect(window.getByText(QUIT_WITHOUT_SAVING_PROMPT)).toHaveCount(0)
    expect(app.process().exitCode).toBeNull()
    await expect(window.getByText(SAVE_LOCKED_MESSAGE)).toBeVisible()

    await expect(
      window.getByText('Operation failed: The application could not finish saving before quit.'),
    ).toHaveCount(0)

    await closeMainWindow(app)

    await expect(window.getByText(QUIT_WITHOUT_SAVING_PROMPT)).toBeVisible({ timeout: 8_000 })

    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await window.getByRole('button', { name: 'Quit without saving' }).click()
    await closed

    const relaunched = await launchTree(userDataDir)

    await expect(relaunched.window.locator('main.tree-app')).toBeVisible()
    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('')
    await expect(node(relaunched.window, 1)).toBeEditable()
    await expect(relaunched.window.getByText(SAVE_LOCKED_MESSAGE)).toHaveCount(0)
  })
})
