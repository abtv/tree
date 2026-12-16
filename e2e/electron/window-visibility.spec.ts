// @editing-modes: independent
import {
  closeMainWindow,
  expect,
  launchTree,
  node,
  readMainWindowBounds,
  readPersisted,
  setMainWindowBounds,
  test,
  typeInto,
} from './fixtures'

// The test-owned hidden-window entry, the native popup guard, window bounds and the close-to-quit path need Electron.
test.describe('hidden window mode', { tag: '@boundary' }, () => {
  // Only the real desktop entry joins native readiness with the first editor or error frame.
  // @requirement PRODUCT.md §20.5
  test('presents the editor once and waits for a delayed load error in a new window', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir, { windows: 'hidden' })
    const presentation = () =>
      app.evaluate(({ BrowserWindow }) => globalThis.__treePresentation(BrowserWindow.getAllWindows()[0]!))
    await expect(node(window, 1)).toBeFocused()
    await expect.poll(presentation).toEqual({ initiallyHidden: true, shows: 1 })

    const opened = app.waitForEvent('window')
    const release = await app.evaluateHandle(({ app, BrowserWindow }) => {
      let fail!: (error: Error) => void
      globalThis.__treeIpc.wrap(
        'tree:load',
        () =>
          new Promise((_resolve, reject) => {
            fail = reject
          }),
      )
      BrowserWindow.getAllWindows()[0]!.destroy()
      app.emit('activate')
      return () => fail(new Error('Delayed load failure'))
    })
    const next = await opened
    await expect(next.getByText('Loading document…')).toBeVisible()
    await app.evaluate(({ app }) => app.emit('second-instance', {}, [], ''))
    await next.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    )

    expect(await presentation()).toEqual({ initiallyHidden: true, shows: 0 })

    await release.evaluate((fail) => fail())
    await expect(next.getByRole('alert')).toContainText('Tree could not open this document')
    await expect.poll(presentation).toEqual({ initiallyHidden: true, shows: 1 })
  })

  test('rejects native popup menus before they can reach the desktop', async ({ userDataDir }) => {
    const { app } = await launchTree(userDataDir, { windows: 'hidden' })
    const message = await app.evaluate(({ Menu }) => {
      try {
        // An invalid receiver keeps this regression safe even when the guard is absent.
        Menu.prototype.popup.call({} as typeof Menu.prototype)
        return ''
      } catch (error) {
        return String(error)
      }
    })

    expect(message).toContain('Native popup menus are disabled in hidden E2E runs')
    await expect(
      app.evaluate(({ Menu }) => Menu.buildFromTemplate([{ label: 'Must stay off the desktop' }]).popup()),
    ).rejects.toThrow('Native popup menus are disabled in hidden E2E runs')
  })

  // The default e2e mode hides the application window so the suite does not steal desktop focus.
  // `TREE_E2E_VISIBLE=1` keeps windows visible for observation, so this spec forces hidden mode and
  // passes in both ambient modes. `launchTree` asserts the requested mode on every launch; this spec
  // additionally proves the hidden window stays fully interactive and quits through the real path.
  test('launches without a visible window and stays interactive', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir, { windows: 'hidden' })

    // Test references before calling any clipboard method. A broken override must
    // never turn the isolation check itself into a write to the developer's clipboard.
    if (test.info().project.metadata['nativeDesktop'] !== true && process.env['TREE_E2E_VISIBLE'] !== '1') {
      const protectedMethods = await app.evaluate(({ clipboard }) => {
        const local = globalThis.__treeLocalClipboard
        return (
          local !== undefined &&
          (['clear', 'read', 'write', 'readText', 'writeText', 'has'] as const).every(
            (method) => clipboard[method] === local[method],
          )
        )
      })

      expect(protectedMethods).toBe(true)
      await expect(launchTree(userDataDir, { shortcut: 'real' })).rejects.toThrow('Real shortcuts require')
      await expect(launchTree(userDataDir, { windows: 'visible' })).rejects.toThrow('Visible windows require')

      // CDP input can skip Electron's before-input-event. Catch any missed key
      // before Chromium or Tree could copy or paste anything, even if the guard regresses.
      await window.evaluate(() => {
        const controller = new AbortController()
        document.addEventListener('guard-check-done', () => controller.abort(), { once: true })
        globalThis.addEventListener(
          'keydown',
          (event) => {
            if (!['KeyC', 'KeyX', 'KeyV'].includes(event.code)) return
            event.preventDefault()
            event.stopImmediatePropagation()
            document.body.dataset['escapedKey'] = event.code
          },
          { capture: true, signal: controller.signal },
        )
      })

      const primary = process.platform === 'darwin' ? 'Meta' : 'Control'
      for (const key of ['c', 'v', 'x']) await window.keyboard.press(`${primary}+${key}`)

      expect(
        await window.evaluate(() => {
          document.dispatchEvent(new Event('guard-check-done'))
          return document.body.dataset['escapedKey']
        }),
      ).toBeUndefined()
    }

    const visibility = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((entry) => entry.isVisible()),
    )

    expect(visibility).toEqual([false])

    // Trap native calls below the hidden instance so a regression cannot steal desktop focus.
    const attempts = await app.evaluate(({ BrowserWindow, app }) => {
      const calls: string[] = []
      const prototype = BrowserWindow.prototype
      const show = prototype.show
      const showInactive = prototype.showInactive
      const focus = prototype.focus
      try {
        prototype.show = () => calls.push('show')
        prototype.showInactive = () => calls.push('showInactive')
        prototype.focus = () => calls.push('focus')
        app.emit('second-instance', {}, [], '')
        BrowserWindow.getAllWindows()[0]!.showInactive()
        return calls
      } finally {
        prototype.show = show
        prototype.showInactive = showInactive
        prototype.focus = focus
      }
    })

    expect(attempts).toEqual([])

    await typeInto(node(window, 1), 'Hidden window')

    await expect(node(window, 1)).toBeFocused()
    await expect(node(window, 1)).toHaveValue('Hidden window')

    await setMainWindowBounds(app, { width: 900, height: 640 })
    const bounds = await readMainWindowBounds(app)

    expect(bounds.width).toBe(900)
    expect(bounds.height).toBe(640)

    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await closeMainWindow(app)
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('Hidden window')
  })
})
