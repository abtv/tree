// @editing-modes: independent
import { test, _electron as electron, expect } from '@playwright/test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { happyPath, type SmokeDriver } from './scenario.mts'
import { assertFreshBuild } from '../../scripts/build-freshness.mts'
import { clickApplicationMenuItem, clickApplicationMenuQuit, closeApp } from '../electron/fixtures.ts'
import { imageToTextSmoke } from './image-to-text.mts'

test('edits, undoes, navigates, persists and searches notes', async () => {
  const testInfo = test.info()
  async function phase<T>(name: string, action: () => Promise<T>): Promise<T> {
    const started = performance.now()
    console.log(`Smoke: starting ${name}`)
    try {
      return await test.step(name, action)
    } finally {
      console.log(`Smoke: finished ${name} after ${Math.round(performance.now() - started)}ms`)
    }
  }
  await assertFreshBuild()

  const errors: string[] = []
  const profile = await mkdtemp(join(tmpdir(), `tree-smoke-p${process.pid}-`))
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined
  let appProcess: import('node:child_process').ChildProcess | undefined
  const stop = async () => {
    if (!app) return undefined
    const child = appProcess!

    await closeApp(app)

    expect(
      child.exitCode !== null || child.signalCode !== null,
      `Smoke process still running; retained ${profile}`,
    ).toBe(true)

    app = undefined
    appProcess = undefined
    return child
  }
  const launch = async (): Promise<SmokeDriver> => {
    app = await electron.launch({
      args: [
        ...(process.platform === 'linux' && process.env['CI'] ? ['--no-sandbox'] : []),
        '--force-device-scale-factor=1',
        `--user-data-dir=${profile}`,
        resolve('e2e/electron/electron-entry.cjs'),
      ],
      env: { ...process.env, TREE_E2E_HIDDEN: '1', TREE_E2E_SHORTCUT_STUB: '1' } as Record<string, string>,
      // Let cold CI startup use the scenario budget; the test/global deadlines still bound the run.
      timeout: testInfo.timeout,
    })
    // Own the process before waiting for renderer readiness, including failed startup.
    appProcess = app.process()
    const page = await app.firstWindow({ timeout: 5000 })

    expect(
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.isVisible())),
    ).toEqual([false])
    expect(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('CommandOrControl+0'))).toBe(false)
    expect(await page.evaluate(() => devicePixelRatio)).toBe(1)

    page.on('pageerror', (error) => errors.push(error.message))
    page.on('crash', () => errors.push('Renderer crashed'))
    const owned = app
    return {
      click: (selector) => page.locator(selector).click(),
      waitFor: async (script) => {
        await expect.poll(() => page.evaluate(`(async () => { ${script} })()`), { message: script }).toBe(true)
      },
      countRows: () => page.locator('.node-row').count(),
      fill: (selector, text) => page.locator(selector).first().fill(text),
      // Electron injects the Apple shortcut profile even in the Linux smoke container.
      press: (selector, key) => page.locator(selector).press(key.replace('Primary', 'Meta')),
      type: (selector, text) => page.locator(selector).pressSequentially(text),
      enableVim: () => clickApplicationMenuItem(owned, 'Edit', 'Vim Editing'),
      quitAndReopen: async () => {
        const child = owned.process()
        await clickApplicationMenuQuit(owned)
        // Observe production Quit before invoking fixture cleanup, which also requests closure.
        await expect.poll(() => child.exitCode, { timeout: 5000 }).toBe(0)
        const previous = await stop()

        // A forced teardown must not count as a successful normal quit.
        expect(previous?.exitCode).toBe(0)

        const driver = await launch()

        expect(app!.process().pid).not.toBe(previous?.pid)

        return driver
      },
    }
  }
  try {
    await mkdir(join(profile, 'data'))
    await writeFile(join(profile, 'data/vim-enabled.json'), 'false')
    const driver = await phase('Electron startup', launch)
    await phase('Notes happy path', () => happyPath(driver))
    if (process.platform === 'darwin' && process.arch === 'arm64') {
      await phase('Apple Vision OCR and persistence', async () => imageToTextSmoke(await app!.firstWindow()))
    }

    expect(errors).toEqual([])
  } finally {
    await phase('Electron cleanup', stop)
    // Playwright owns cleanup when launch rejects; otherwise closeApp confirmed process exit.
    await rm(profile, { recursive: true, force: true })
  }
})
