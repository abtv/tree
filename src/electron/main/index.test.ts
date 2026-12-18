import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApplicationBootstrapDependencies } from './bootstrap'
import type { registerIpcHandlers } from './ipc-handlers'
import type { ApplicationMenuActions, ApplicationMenuState } from './application-menu'
import { ipcEvents } from '../../shared/ipc'
import type { AppUpdates } from './app-updates'
import type { NotesArchiveControllerDependencies } from './notes-archive-controller'
import type { WindowBounds } from '../../infrastructure/main/window-state'

const mocks = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  ipc: vi.fn(),
  menu: vi.fn(),
  fileServices: {},
  archive: {
    cancel: vi.fn(async () => undefined),
    shutdown: vi.fn((): Promise<void> | null => null),
    isIdle: vi.fn(() => true),
  },
  createArchive: vi.fn(),
  createOcr: vi.fn(),
  ocr: { recognize: vi.fn(), cancel: vi.fn() },
  createAgent: vi.fn(),
  agent: {
    ask: vi.fn(async () => ({ text: 'Answer' })),
    cancelAll: vi.fn(),
    toolPolicy: vi.fn(async () => ({
      allowed: ['ToolSearch', 'mcp__claude_ai_Example__read_item'],
      notOffered: ['mcp__claude_ai_Example__search_items'],
    })),
  },
  createFiles: vi.fn(),
  booleanStore: { load: vi.fn(() => false), save: vi.fn() },
  noteSizeStore: { load: vi.fn(() => 21), save: vi.fn() },
  appearanceStore: { load: vi.fn(() => 'system'), save: vi.fn() },
  boundsStore: { load: vi.fn<() => WindowBounds | null>(() => null), save: vi.fn() },
  boundsSaver: { save: vi.fn(), flush: vi.fn() },
  history: { load: vi.fn(() => []), save: vi.fn() },
  security: vi.fn(),
  sessionSecurity: vi.fn(),
  scheme: vi.fn(),
  protocol: vi.fn(),
  preferencePath: vi.fn(),
  contextMenu: vi.fn(async () => 'copy'),
  archiveWorker: vi.fn(function () {}),
  singleInstance: vi.fn(() => true),
  surface: vi.fn(),
  appearance: vi.fn(),
  report: vi.fn(),
  resolveRenderer: vi.fn(() => ({ url: 'app://tree/index.html' })),
  readFile: vi.fn(),
  themeSourceSet: vi.fn(),
  loadURL: vi.fn(async () => undefined),
}))

vi.mock('./bootstrap', () => ({ bootstrapApplication: mocks.bootstrap }))
vi.mock('./ipc-handlers', () => ({ registerIpcHandlers: mocks.ipc }))
vi.mock('./application-menu', () => ({ applicationMenuTemplate: mocks.menu }))
vi.mock('./notes-archive-controller', () => ({ createNotesArchiveController: mocks.createArchive }))
vi.mock('./image-to-text', () => ({ createImageToText: mocks.createOcr }))
vi.mock('./agent-runner', () => ({ createAgentRunner: mocks.createAgent }))
vi.mock('./editor-context-menu', () => ({ showEditorContextMenu: mocks.contextMenu }))
vi.mock('node:worker_threads', () => ({ Worker: mocks.archiveWorker }))
vi.mock('node:fs/promises', () => ({ readFile: mocks.readFile }))
vi.mock('../../infrastructure/main/file-services', () => ({ createFileServices: mocks.createFiles }))
vi.mock('../../infrastructure/main/command-history', () => ({
  createCommandHistoryStore: (path: string) => {
    mocks.preferencePath('commands', path)
    return mocks.history
  },
}))
vi.mock('../../infrastructure/main/emoji-history', () => ({
  createEmojiHistoryStore: (path: string) => {
    mocks.preferencePath('emoji', path)
    return mocks.history
  },
}))
vi.mock('../../infrastructure/main/window-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../infrastructure/main/window-state')>()),
  createBooleanPreferenceStore: (path: string) => {
    mocks.preferencePath('boolean', path)
    return mocks.booleanStore
  },
  createNoteSizePreferenceStore: (path: string) => {
    mocks.preferencePath('note-size', path)
    return mocks.noteSizeStore
  },
  createAppearancePreferenceStore: (path: string) => {
    mocks.preferencePath('appearance', path)
    return mocks.appearanceStore
  },
  createWindowBoundsStore: (path: string) => {
    mocks.preferencePath('bounds', path)
    return mocks.boundsStore
  },
  createDebouncedWindowBoundsSaver: () => mocks.boundsSaver,
}))
vi.mock('./renderer-protocol', () => ({
  registerRendererScheme: mocks.scheme,
  handleRendererProtocol: mocks.protocol,
  packagedRendererUrl: 'app://tree/index.html',
}))
vi.mock('./window', () => ({
  configureSingleInstance: mocks.singleInstance,
  configureRendererSessionSecurity: mocks.sessionSecurity,
  configureWebContentsSecurity: mocks.security,
  createWindowWebPreferences: (preload: string) => ({ preload, sandbox: true }),
  followWindowAppearance: mocks.appearance,
  reportMainProcessError: mocks.report,
  resolveRendererUrl: mocks.resolveRenderer,
  surfaceWindow: mocks.surface,
  windowBackgroundColor: () => '#fff',
}))
vi.mock('electron-updater', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    autoUpdater: Object.assign(new EventEmitter(), {
      checkForUpdates: vi.fn(async () => null),
      downloadUpdate: vi.fn(async () => []),
    }),
  }
})
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  let themeSource = 'system'
  class Window extends EventEmitter {
    static fromWebContents = vi.fn((): Window | null => null)
    static windows: Window[] = []
    static getAllWindows() {
      return this.windows
    }
    webContents = Object.assign(new EventEmitter(), { send: vi.fn(), isLoadingMainFrame: vi.fn(() => false) })
    isDestroyed = vi.fn(() => false)
    destroy = vi.fn(() => {
      this.emit('closed')
    })
    isAlwaysOnTop = vi.fn(() => false)
    setAlwaysOnTop = vi.fn()
    show = vi.fn()
    setBackgroundColor = vi.fn()
    getBounds = vi.fn(() => ({ x: 10, y: 20, width: 800, height: 600 }))
    loadURL = mocks.loadURL
    constructor(readonly options: unknown) {
      super()
      Window.windows.push(this)
    }
  }
  return {
    app: Object.assign(new EventEmitter(), {
      setName: vi.fn(),
      getPath: vi.fn((name: string) => `/profile/${name}`),
      isPackaged: false,
      getVersion: vi.fn(() => '1.2.3'),
      quit: vi.fn(),
    }),
    autoUpdater: Object.assign(new EventEmitter(), { checkForUpdates: vi.fn(), quitAndInstall: vi.fn() }),
    BrowserWindow: Window,
    ClipboardItem: class {
      constructor(readonly values: unknown) {}
    },
    clipboard: { read: vi.fn(async () => []), readText: vi.fn(), write: vi.fn() },
    dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn(), showMessageBox: vi.fn(async () => ({ response: 0 })) },
    globalShortcut: { register: vi.fn(() => true), unregister: vi.fn() },
    ipcMain: {},
    Menu: { getApplicationMenu: vi.fn(() => null), buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
    nativeImage: { createMenuSymbol: vi.fn(() => ({})), createFromBuffer: vi.fn() },
    nativeTheme: {
      get themeSource() {
        return themeSource
      },
      set themeSource(value: string) {
        mocks.themeSourceSet(value)
        themeSource = value
      },
      shouldUseDarkColors: false,
    },
    protocol: {},
    session: { defaultSession: {} },
    shell: { openExternal: vi.fn(async () => undefined), showItemInFolder: vi.fn() },
  }
})

async function setup(packaged = false) {
  const electron = await import('electron')
  Object.assign(electron.app, { isPackaged: packaged })
  await import('./index')
  const lifecycle = mocks.bootstrap.mock.lastCall![0] as ApplicationBootstrapDependencies
  // Stands in for the bootstrap-owned quit phase that index.ts reads and drives.
  let quitting = false
  const setQuitting = (value: boolean): void => {
    quitting = value
  }
  const quitControl = {
    isQuitting: () => quitting,
    quitWithoutSave: vi.fn(() => {
      quitting = true
      electron.app.quit()
    }),
    prepareUpdateQuit: vi.fn<() => () => void>(() => {
      quitting = true
      return () => {
        quitting = false
      }
    }),
    closeForUpdate: vi.fn((install: () => void) => install()),
    restoreMainWindow: vi.fn(),
    rendererGone: vi.fn<(window: unknown) => void>(),
    rendererReplaced: vi.fn<(window: unknown) => void>(),
    rendererLoaded: vi.fn<(window: unknown) => void>(),
  }
  lifecycle.registerQuitControl!(quitControl)
  const confirmed = vi.fn(() => {
    quitting = true
  })
  lifecycle.registerReadyServices({} as Parameters<typeof lifecycle.registerReadyServices>[0], confirmed)
  const quit = vi.fn()
  lifecycle.setApplicationMenu(quit)
  const quitWithoutSave = quitControl.quitWithoutSave
  lifecycle.createMainWindow(quitWithoutSave)
  const ipc = mocks.ipc.mock.lastCall![0] as Parameters<typeof registerIpcHandlers>[0]
  const window = electron.BrowserWindow.getAllWindows().at(-1)!
  const actions = () => mocks.menu.mock.lastCall![1] as ApplicationMenuActions
  const state = () => mocks.menu.mock.lastCall![0] as ApplicationMenuState
  return {
    lifecycle,
    ipc,
    window,
    actions,
    state,
    quit,
    confirmed,
    electron,
    quitWithoutSave,
    quitControl,
    setQuitting,
  }
}

beforeEach(async () => {
  vi.stubGlobal('__TREE_DEVELOPMENT__', true)
  vi.stubGlobal('process', { ...process, resourcesPath: '/Tree.app/Contents/Resources' })
  vi.resetModules()
  vi.clearAllMocks()
  const electron = await import('electron')
  const { autoUpdater } = await import('electron-updater')
  electron.app.removeAllListeners()
  electron.autoUpdater.removeAllListeners()
  autoUpdater.removeAllListeners()
  electron.autoUpdater.on('error', (error) => autoUpdater.emit('error', error))
  vi.mocked(autoUpdater.checkForUpdates).mockReset().mockResolvedValue(null)
  vi.mocked(electron.autoUpdater.quitAndInstall).mockReset()
  vi.mocked(electron.Menu.getApplicationMenu).mockReturnValue(null)
  vi.mocked(electron.BrowserWindow.fromWebContents).mockReturnValue(null)
  mocks.createFiles.mockReturnValue(mocks.fileServices)
  mocks.createArchive.mockReturnValue(mocks.archive)
  mocks.createOcr.mockReturnValue(mocks.ocr)
  mocks.createAgent.mockReturnValue(mocks.agent)
  mocks.menu.mockReturnValue([])
  mocks.loadURL.mockReset().mockResolvedValue(undefined)
  mocks.booleanStore.load.mockReturnValue(false)
  mocks.appearanceStore.load.mockReturnValue('system')
  electron.nativeTheme.themeSource = 'system'
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each([false, true])('wires the correct OCR executable and quit cancellation (packaged=%s)', async (packaged) => {
  vi.stubGlobal('process', { ...process, platform: 'darwin', arch: 'arm64' })

  const f = await setup(packaged)

  expect(mocks.createOcr).toHaveBeenCalledWith(
    packaged ? '/Tree.app/Contents/Helpers/tree-image-to-text' : expect.stringContaining('/native/tree-image-to-text'),
  )
  expect(f.ipc.imageToText).toBe(mocks.ocr)
  f.electron.app.emit('will-quit', { preventDefault: vi.fn() })
  expect(mocks.ocr.cancel).toHaveBeenCalledOnce()
})

it.each([
  ['darwin', 'x64'],
  ['linux', 'arm64'],
  ['linux', 'x64'],
  ['win32', 'arm64'],
])('does not create an OCR worker on %s/%s and still shuts down normally', async (platform, arch) => {
  vi.stubGlobal('process', { ...process, platform, arch })

  const f = await setup()

  expect(mocks.createOcr).not.toHaveBeenCalled()
  expect(f.ipc.imageToText).toBeUndefined()
  expect(() => f.electron.app.emit('will-quit', { preventDefault: vi.fn() })).not.toThrow()
  expect(mocks.ocr.cancel).not.toHaveBeenCalled()
})

async function packagedSetup() {
  vi.useFakeTimers()
  vi.stubGlobal('process', { ...process, platform: 'darwin' })
  const f = await setup(true)
  const { autoUpdater } = await import('electron-updater')
  await vi.advanceTimersByTimeAsync(0)
  f.ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: true })
  const release = vi.fn()
  const prepare = f.quitControl.prepareUpdateQuit.mockImplementation(() => {
    f.setQuitting(true)
    return () => {
      f.setQuitting(false)
      release()
    }
  })
  const updates = f.ipc.appUpdates as AppUpdates
  const downloaded = (version = '1.2.4') =>
    autoUpdater.emit('update-downloaded', {
      version,
      files: [],
      releaseDate: '2026-11-05',
      downloadedFile: '/update.zip',
      path: '/update.zip',
      sha512: 'test-digest',
    })
  return { ...f, updater: autoUpdater, updates, downloaded, prepare, release }
}

it.each(['update-downloaded', 'update-not-available', 'error'])(
  'stages the newer package after a late %s',
  async (event) => {
    const f = await packagedSetup()
    f.downloaded()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    await vi.advanceTimersByTimeAsync(60_000)

    f.updater.emit('update-available', {
      version: '1.2.5',
      files: [],
      path: '/update.zip',
      sha512: 'test-digest',
      releaseDate: '2026-11-05',
    })
    f.downloaded('1.2.5')
    vi.mocked(f.window.webContents.send).mockClear()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)

    f.electron.autoUpdater.emit(event, new Error('old staging failed'))
    expect(f.electron.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    f.electron.autoUpdater.emit('update-downloaded')
    expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledOnce()
    f.updates.fail(null)
  },
)

function requestedUpdateId(window: Awaited<ReturnType<typeof setup>>['window']): string {
  const call = vi
    .mocked(window.webContents.send)
    .mock.calls.find(([channel]) => channel === ipcEvents.appUpdateRequested)
  expect(call).toBeDefined()
  return call![1] as string
}

function testUpdateInfo(version: string) {
  return { version, files: [], path: '/update.zip', sha512: 'test-digest', releaseDate: '2026-11-05' }
}

describe('packaged desktop update wiring', () => {
  it('prepares the downloaded package again if native installation invalidates staging', async () => {
    const f = await packagedSetup()
    const native = f.electron.autoUpdater
    f.downloaded()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    vi.mocked(native.quitAndInstall).mockImplementationOnce(() => {
      native.emit('error', new Error('The prepared update is no longer available'))
    })
    native.emit('update-downloaded')
    expect(f.updates.canRequest()).toBe(true)
    vi.mocked(f.window.webContents.send).mockClear()

    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)

    expect(native.checkForUpdates).toHaveBeenCalledTimes(2)
    expect(native.quitAndInstall).toHaveBeenCalledOnce()
    native.emit('update-downloaded')
    expect(native.quitAndInstall).toHaveBeenCalledTimes(2)
    expect(f.updater.downloadUpdate).not.toHaveBeenCalled()
    f.updates.fail(null)
  })

  it('offers the package after the previous renderer releases its archive operation', async () => {
    const f = await packagedSetup()
    let finishCancellation!: () => void
    const cancellation = new Promise<undefined>((resolve) => {
      finishCancellation = () => resolve(undefined)
    })
    mocks.archive.cancel.mockReturnValueOnce(cancellation)
    mocks.archive.isIdle.mockReturnValue(false)
    f.downloaded()
    f.window.webContents.emit('did-start-navigation', {}, 'url', false, true)
    f.ipc.setNotesMenuState!({ canImport: true, canExport: false, canInstallUpdate: true })
    f.window.webContents.emit('did-stop-loading')
    expect(f.state().updateReady).toBe(false)

    mocks.archive.isIdle.mockReturnValue(true)
    finishCancellation()
    await cancellation

    expect(f.state().updateReady).toBe(true)
  })

  // @requirement PRODUCT.md §25.1
  it.each(['downloaded', 'offered'] as const)(
    'updates the menu when an abandoned panel closes (%s)',
    async (status) => {
      const f = await packagedSetup()
      const archive = mocks.createArchive.mock.lastCall![0] as NotesArchiveControllerDependencies
      mocks.archive.isIdle.mockReturnValue(false)
      if (status === 'downloaded') f.downloaded()
      else f.updater.emit('update-available', testUpdateInfo('1.2.4'))
      f.window.webContents.emit('did-start-navigation', {}, 'url', false, true)
      f.ipc.setNotesMenuState!({ canImport: true, canExport: true, canInstallUpdate: true })
      f.window.webContents.emit('did-stop-loading')
      await Promise.resolve()
      expect(f.state().updateReady).toBe(false)
      mocks.menu.mockClear()

      mocks.archive.isIdle.mockReturnValue(true)
      archive.onCanceledChoiceSettled!()

      if (status === 'downloaded') expect(f.state().updateReady).toBe(true)
      else expect(mocks.menu).not.toHaveBeenCalled()
    },
  )

  it('accepts a panel closing without an updater in an unpackaged build', async () => {
    await setup()
    const archive = mocks.createArchive.mock.lastCall![0] as NotesArchiveControllerDependencies
    mocks.menu.mockClear()

    archive.onCanceledChoiceSettled!()

    expect(mocks.menu).not.toHaveBeenCalled()
  })

  it('does not republish update actions when loading finishes with an undownloaded offer', async () => {
    const f = await packagedSetup()
    f.updater.emit('update-available', testUpdateInfo('1.2.4'))
    expect(f.state().updateDownloadVersion).toBe('1.2.4')
    vi.mocked(f.window.webContents.send).mockClear()

    f.window.webContents.emit('did-stop-loading')

    expect(f.window.webContents.send).not.toHaveBeenCalledWith(ipcEvents.updateCommandsChanged, expect.anything())
  })

  it('does not publish update actions to a replacement window when the old cancellation finishes', async () => {
    const f = await packagedSetup()
    let finishCancellation!: () => void
    const cancellation = new Promise<undefined>((resolve) => {
      finishCancellation = () => resolve(undefined)
    })
    mocks.archive.cancel.mockReturnValueOnce(cancellation)
    f.downloaded()
    f.window.webContents.emit('did-start-navigation', {}, 'url', false, true)
    f.window.emit('closed')
    f.lifecycle.createMainWindow(vi.fn())
    const replacement = f.lifecycle.getMainWindow()!
    f.ipc.setNotesMenuState!({ canImport: true, canExport: true, canInstallUpdate: true })
    expect(f.state().updateReady).toBe(true)
    vi.mocked(replacement.webContents.send).mockClear()

    finishCancellation()
    await cancellation

    expect(replacement.webContents.send).not.toHaveBeenCalledWith(ipcEvents.updateCommandsChanged, expect.anything())
  })

  it('withdraws the install command when the last editor window closes', async () => {
    const f = await packagedSetup()
    f.downloaded()
    expect(f.state().updateReady).toBe(true)

    f.window.emit('closed')

    expect(f.state().updateReady).toBe(false)
  })

  it('flushes the saved editor window bounds before destroying it for native installation', async () => {
    const f = await packagedSetup()

    f.lifecycle.closeSavedMainWindow()
    f.lifecycle.closeSavedMainWindow()

    expect(mocks.boundsSaver.save).toHaveBeenCalledExactlyOnceWith({ x: 10, y: 20, width: 800, height: 600 })
    expect(mocks.boundsSaver.flush).toHaveBeenCalledBefore(vi.mocked(f.window.destroy))
    expect(f.window.destroy).toHaveBeenCalledOnce()
    expect(f.lifecycle.getMainWindow()).toBeNull()
  })

  it('delivers a failed installation to the reopened editor once its notes load settles', async () => {
    const f = await packagedSetup()
    const native = f.electron.autoUpdater
    f.quitControl.closeForUpdate.mockImplementationOnce((install) => {
      f.lifecycle.closeSavedMainWindow()
      install()
    })
    f.quitControl.restoreMainWindow.mockImplementationOnce(() => f.lifecycle.createMainWindow(f.quitWithoutSave))
    f.downloaded()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    native.emit('update-downloaded')
    expect(f.lifecycle.getMainWindow()).toBeNull()
    vi.mocked(f.window.webContents.send).mockClear()

    native.emit('error', new Error('native installation failed'))

    expect(f.quitControl.restoreMainWindow).toHaveBeenCalledOnce()
    const recovered = f.electron.BrowserWindow.getAllWindows().at(-1)!
    expect(recovered).not.toBe(f.window)
    const messages = () =>
      vi.mocked(recovered.webContents.send).mock.calls.filter(([channel]) => channel === ipcEvents.appUpdateFinished)
    f.ipc.setNotesMenuState!({ canExport: false, canImport: false, canInstallUpdate: false })
    expect(messages()).toEqual([])

    const settled = { canExport: true, canImport: true, canInstallUpdate: true }
    f.ipc.setNotesMenuState!(settled)
    f.ipc.setNotesMenuState!(settled)

    expect(messages()).toEqual([[ipcEvents.appUpdateFinished, 'Update failed. Try Restart and Install again.']])
    expect(f.window.webContents.send).not.toHaveBeenCalled()
  })

  it.each([
    ['an ordinary load error', true],
    ['a pending notes recovery', false],
  ] as const)('offers the downloaded package when the error screen opens for %s', async (_reason, canImport) => {
    const f = await packagedSetup()
    vi.mocked(f.window.webContents.isLoadingMainFrame).mockReturnValue(true)
    f.ipc.setNotesMenuState!({ canImport: false, canExport: false, canInstallUpdate: false })
    f.downloaded()

    f.ipc.setNotesMenuState!({ canImport, canExport: false, canInstallUpdate: true })

    expect(f.state().notes).toEqual({ canImport, canExport: false, canInstallUpdate: true })
    expect(f.state().updateReady).toBe(false)
    expect(f.updates.getVersion()).toBe('1.2.4')
    vi.mocked(f.window.webContents.isLoadingMainFrame).mockReturnValue(false)
    f.window.webContents.emit('did-stop-loading')

    expect(f.state().updateReady).toBe(true)
    f.actions().updateApp!()
    expect(requestedUpdateId(f.window)).toBeTruthy()
    f.updates.cancelBeforeNativeQuit()
  })

  it('starts fresh native staging after a late failure for the same version', async () => {
    const f = await packagedSetup()
    f.downloaded()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    await vi.advanceTimersByTimeAsync(60_000)
    vi.mocked(f.window.webContents.send).mockClear()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)

    f.electron.autoUpdater.emit('update-not-available')

    expect(f.updates.isInstalling()).toBe(true)
    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    f.electron.autoUpdater.emit('update-downloaded')
    expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledOnce()
    f.updates.fail(null)
  })

  it.each(['staging', 'handed off'])('keeps a retry saving after a late native error (%s)', async (phase) => {
    const f = await packagedSetup()
    f.downloaded()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    if (phase === 'handed off') f.electron.autoUpdater.emit('update-downloaded')
    await vi.advanceTimersByTimeAsync(60_000)
    vi.mocked(f.window.webContents.send).mockClear()
    f.updates.request()
    const retry = requestedUpdateId(f.window)

    f.electron.autoUpdater.emit('error', new Error('old staging failed'))

    expect(f.updates.isApplying()).toBe(true)
    f.updates.confirm(retry, true)
    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    f.electron.autoUpdater.emit('update-downloaded')
    expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(phase === 'staging' ? 1 : 2)
    f.updates.fail(null)
  })

  it.each(['1.2.4', '1.2.5'])(
    'waits for the previous native handoff before installing %s on retry',
    async (version) => {
      const f = await packagedSetup()
      f.downloaded()
      f.actions().updateApp!()
      f.updates.confirm(requestedUpdateId(f.window), true)
      f.electron.autoUpdater.emit('update-downloaded')
      await vi.advanceTimersByTimeAsync(60_000)

      f.downloaded(version)
      vi.mocked(f.window.webContents.send).mockClear()
      f.actions().updateApp!()
      f.updates.confirm(requestedUpdateId(f.window), true)
      const startsBeforeError = vi.mocked(f.electron.autoUpdater.quitAndInstall).mock.calls.length
      f.electron.autoUpdater.emit('error', new Error('Previous native installation failed'))

      expect(f.updates.isInstalling()).toBe(true)
      expect(startsBeforeError).toBe(1)
      expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
      f.electron.autoUpdater.emit('update-downloaded')
      expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(2)
      f.electron.autoUpdater.emit('error', new Error('Current native installation failed'))
      expect(f.updates.canRequest()).toBe(true)
    },
  )

  it('releases editing and retries when native staging reports no update', async () => {
    const f = await packagedSetup()
    f.downloaded()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)

    f.electron.autoUpdater.emit('update-not-available')

    expect(f.release).not.toHaveBeenCalled()
    expect(f.updates.isApplying()).toBe(false)
    expect(f.electron.autoUpdater.quitAndInstall).not.toHaveBeenCalled()

    vi.mocked(f.window.webContents.send).mockClear()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    f.electron.autoUpdater.emit('update-downloaded')
    expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledOnce()
    f.updates.fail(null)
  })

  it('cancels an update save safely after its window has closed', async () => {
    const f = await packagedSetup()
    f.downloaded()
    f.updates.request()
    f.lifecycle.setMainWindow(null)
    vi.mocked(f.window.webContents.send).mockClear()

    f.electron.app.emit('before-quit')

    expect(f.updates.isApplying()).toBe(false)
    expect(f.window.webContents.send).not.toHaveBeenCalled()
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.quitControl.restoreMainWindow).not.toHaveBeenCalled()
  })

  it('keeps an installation in progress when a late staging result reports no update', async () => {
    const f = await packagedSetup()
    f.downloaded()
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    f.electron.autoUpdater.emit('update-downloaded')

    f.electron.autoUpdater.emit('update-not-available')

    expect(f.updates.isInstalling()).toBe(true)
    expect(f.release).not.toHaveBeenCalled()
    expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledOnce()
  })

  it('keeps packaged update checks disabled outside macOS', async () => {
    vi.stubGlobal('process', { ...process, platform: 'win32' })
    const f = await setup(true)
    const { autoUpdater } = await import('electron-updater')

    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    expect(f.ipc.appUpdates).toBeUndefined()
    expect(f.state().updatesSupported).toBe(false)
  })

  it('publishes download progress and replaces the previous installable package', async () => {
    const f = await packagedSetup()
    f.downloaded()
    expect(f.ipc.getUpdateCommands!()).toEqual({
      'check-for-updates': false,
      'update-app': false,
      status: 'ready',
      version: '1.2.4',
    })

    let complete!: (paths: string[]) => void
    vi.mocked(f.updater.downloadUpdate).mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          complete = resolve
        }),
    )
    f.updater.emit('update-available', {
      version: '1.2.5',
      files: [],
      path: '/update.zip',
      sha512: 'test-digest',
      releaseDate: '2026-11-05',
    })
    f.actions().downloadUpdate!()
    expect(f.state().updateDownloading).toBe(true)
    const progress = (percent: number) =>
      f.updater.emit('download-progress', { percent, total: 100, transferred: percent, bytesPerSecond: 10, delta: 1 })
    vi.mocked(f.window.webContents.send).mockClear()
    const rebuilds = mocks.menu.mock.calls.length
    progress(42.9)

    expect(f.updates.isReady()).toBe(false)
    expect(f.ipc.getUpdateCommands!()).toEqual({
      'check-for-updates': false,
      'update-app': false,
      status: 42,
      version: '1.2.5',
    })
    expect(f.window.webContents.send).toHaveBeenCalledExactlyOnceWith(
      ipcEvents.updateCommandsChanged,
      f.ipc.getUpdateCommands!(),
    )
    expect(mocks.menu).toHaveBeenCalledTimes(rebuilds)

    vi.mocked(f.window.isDestroyed).mockReturnValue(true)
    vi.mocked(f.window.webContents.send).mockClear()
    progress(43)
    f.lifecycle.setMainWindow(null)
    progress(44)
    expect(f.window.webContents.send).not.toHaveBeenCalled()
    complete(['/update.zip'])
    await vi.advanceTimersByTimeAsync(0)
    expect(f.state().updateDownloading).toBe(false)
  })

  it('publishes and withdraws the native download command through the current menu', async () => {
    const f = await packagedSetup()
    const updateInfo = testUpdateInfo('1.2.4')
    const getMenuItemById = (id: string) => {
      const state = f.state()
      if (id === 'download-update' && state.updateDownloadVersion) return { enabled: !state.updateDownloading }
      return undefined
    }
    vi.mocked(f.electron.Menu.getApplicationMenu).mockReturnValue({ getMenuItemById } as never)

    f.updater.emit('update-available', updateInfo)

    expect(f.ipc.getUpdateCommands!()).toMatchObject({ 'download-update': true, status: 'available', version: '1.2.4' })
    expect(f.window.webContents.send).toHaveBeenLastCalledWith(
      ipcEvents.updateCommandsChanged,
      f.ipc.getUpdateCommands!(),
    )

    f.updater.emit('update-not-available', updateInfo)

    expect(f.ipc.getUpdateCommands!()).toEqual({ 'check-for-updates': false, 'update-app': false, status: null })
    expect(f.window.webContents.send).toHaveBeenLastCalledWith(
      ipcEvents.updateCommandsChanged,
      f.ipc.getUpdateCommands!(),
    )
    expect(f.updater.downloadUpdate).not.toHaveBeenCalled()
  })

  it('does not dispatch a native action for a replaced version', async () => {
    const f = await packagedSetup()
    const offer = (version: string) => f.updater.emit('update-available', testUpdateInfo(version))
    offer('1.2.4')
    const firstDownload = f.actions().downloadUpdate!
    offer('1.2.5')

    firstDownload('1.2.4')
    expect(f.updater.downloadUpdate).not.toHaveBeenCalled()
    f.actions().downloadUpdate!('1.2.5')
    await vi.advanceTimersByTimeAsync(0)

    expect(f.updater.downloadUpdate).toHaveBeenCalledOnce()
    const firstInstall = f.actions().updateApp!
    f.downloaded('1.2.6')

    firstInstall('1.2.5')
    expect(f.updates.isApplying()).toBe(false)
    f.actions().updateApp!('1.2.6')

    expect(f.updates.isApplying()).toBe(true)
    expect(requestedUpdateId(f.window)).toEqual(expect.any(String))
    f.updates.cancelBeforeNativeQuit()
  })

  it('reports an available update from a manual check without downloading it', async () => {
    const f = await packagedSetup()
    const updateInfo = {
      version: '1.2.4',
      files: [{ url: '/update.zip', sha512: 'test-digest', size: 1 }],
      path: '/update.zip',
      sha512: 'test-digest',
      releaseDate: '2026-11-05',
    }
    vi.mocked(f.updater.checkForUpdates).mockImplementationOnce(async () => {
      f.updater.emit('update-available', updateInfo)
      return { isUpdateAvailable: true, updateInfo, versionInfo: updateInfo, downloadPromise: null }
    })

    await f.updates.checkManually()

    expect(f.updater.downloadUpdate).not.toHaveBeenCalled()
    expect(f.electron.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(f.ipc.getUpdateCommands!()).toMatchObject({ status: 'available', version: '1.2.4' })
  })

  it('allows retry after native staging fails and restores window creation after rollback', async () => {
    const f = await packagedSetup()
    f.downloaded()
    vi.mocked(f.electron.autoUpdater.checkForUpdates).mockImplementationOnce(() => {
      throw new Error('staging unavailable')
    })
    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    expect(f.prepare).not.toHaveBeenCalled()
    vi.mocked(f.window.webContents.send).mockClear()

    f.updates.request()
    f.updates.confirm(requestedUpdateId(f.window), true)
    const count = f.lifecycle.getWindowCount()
    f.electron.autoUpdater.emit('update-downloaded')
    f.lifecycle.createMainWindow(vi.fn())
    expect(f.lifecycle.getWindowCount()).toBe(count)
    f.electron.autoUpdater.emit('error', new Error('native installation failed'))
    f.updates.fail(null)
    f.lifecycle.createMainWindow(vi.fn())
    expect(f.lifecycle.getWindowCount()).toBe(count + 1)
    vi.mocked(f.window.webContents.send).mockClear()
    f.updates.request()
    const current = f.lifecycle.getMainWindow()!
    f.updates.confirm(requestedUpdateId(current as typeof f.window), true)

    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(3)
    f.electron.autoUpdater.emit('update-downloaded')
    expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(2)
    f.updates.fail(null)
  })

  it('does not install after an unsolicited native staging event without a saved update request', async () => {
    const f = await packagedSetup()

    f.electron.autoUpdater.emit('update-downloaded')

    expect(f.electron.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.updates.getStatus()).toBeNull()
    f.downloaded()
    f.actions().updateApp!()
    f.ipc.appUpdates!.confirm(requestedUpdateId(f.window), true)
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.electron.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledOnce()
    f.updates.fail(null)
  })

  it.each(['missing', 'destroyed', 'quitting'] as const)(
    'does not open a delayed update result dialog when the window is %s',
    async (state) => {
      const f = await packagedSetup()
      let finish!: () => void
      vi.mocked(f.updater.checkForUpdates).mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return null
      })
      const check = f.updates.checkManually()
      await vi.advanceTimersByTimeAsync(0)
      if (state === 'missing') f.lifecycle.setMainWindow(null)
      if (state === 'destroyed') vi.mocked(f.window.isDestroyed).mockReturnValue(true)
      if (state === 'quitting') f.ipc.onQuitConfirmed!()

      finish()
      await check

      expect(f.electron.dialog.showMessageBox).not.toHaveBeenCalled()
      expect(f.updates.isChecking()).toBe(false)
      expect(f.updates.isNotifying()).toBe(false)
    },
  )

  it('marks the native menu modal only while the update result dialog is open', async () => {
    const f = await packagedSetup()
    let dismiss!: () => void
    vi.mocked(f.electron.dialog.showMessageBox).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        dismiss = resolve
      })
      return { response: 0, checkboxChecked: false }
    })
    const check = f.updates.checkManually()
    await vi.advanceTimersByTimeAsync(0)

    expect(f.state().modalOpen).toBe(true)
    expect(f.state().updateChecking).toBe(true)
    dismiss()
    await check

    expect(f.state().modalOpen).toBe(false)
    expect(f.state().updateChecking).toBe(false)
  })

  it.each(['before-quit', 'render-process-gone', 'error'] as const)(
    'cancels a pending update save after %s',
    async (event) => {
      const f = await packagedSetup()
      f.downloaded()
      f.actions().updateApp!()
      expect(f.updates.isApplying()).toBe(true)

      if (event === 'before-quit') f.electron.app.emit('before-quit', {} as never)
      else if (event === 'error') f.updater.emit('error', new Error('download failed'))
      else f.window.webContents.emit('render-process-gone')

      expect(f.updates.isApplying()).toBe(false)
      expect(f.window.webContents.send).toHaveBeenCalledWith(
        ipcEvents.appUpdateFinished,
        event === 'error' ? 'Update failed. Try Restart and Install again.' : null,
      )
      expect(f.prepare).not.toHaveBeenCalled()
      expect(f.electron.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    },
  )

  it.each(['about', 'data'] as const)('blocks the manual update action while %s is active', async (reason) => {
    const f = await packagedSetup()
    f.updater.emit('update-available', testUpdateInfo('1.2.4'))
    const oldActions = f.actions()
    if (reason === 'about') f.ipc.setRendererModalOpen!(true)
    else f.ipc.setAppUpdateBlocked!(true)

    oldActions.checkForUpdates!()
    oldActions.downloadUpdate!('1.2.4')
    await vi.advanceTimersByTimeAsync(0)

    expect(f.updater.checkForUpdates).toHaveBeenCalledOnce()
    expect(f.updater.downloadUpdate).not.toHaveBeenCalled()
    expect(f.state().updatesSupported).toBe(true)
    expect(f.electron.dialog.showMessageBox).not.toHaveBeenCalled()
  })

  it('reports a failed status dialog and restores the menu after a manual check', async () => {
    const f = await packagedSetup()
    const error = new Error('dialog failed')
    vi.mocked(f.electron.dialog.showMessageBox).mockRejectedValueOnce(error)

    f.actions().checkForUpdates!()
    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.report).toHaveBeenCalledWith('Could not show update status', error)
    expect(f.state()).toMatchObject({ modalOpen: false, updateChecking: false, updateApplying: false })
  })

  it('downloads without installing, saves before native staging, and installs only after staging completes', async () => {
    const f = await packagedSetup()

    expect(f.updater.checkForUpdates).toHaveBeenCalledOnce()
    expect(f.updater).toMatchObject({
      autoInstallOnAppQuit: false,
      autoDownload: false,
      allowPrerelease: false,
      allowDowngrade: false,
      disableDifferentialDownload: true,
    })
    f.updater.emit('update-available', {
      version: '1.2.4',
      files: [],
      path: '/update.zip',
      sha512: 'test-digest',
      releaseDate: '2026-11-05',
    })
    expect(f.state().updateDownloadVersion).toBe('1.2.4')
    expect(f.updater.downloadUpdate).not.toHaveBeenCalled()
    f.actions().downloadUpdate!()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.updater.downloadUpdate).toHaveBeenCalledOnce()
    expect(f.state().updateReady).toBe(true)
    expect(f.electron.autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    f.actions().updateApp!()
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.state()).toMatchObject({ modalOpen: true, updateApplying: true })

    f.ipc.appUpdates!.confirm(requestedUpdateId(f.window), true)

    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledOnce()
    expect(f.electron.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    f.electron.autoUpdater.emit('update-downloaded')
    expect(f.prepare).toHaveBeenCalledOnce()
    expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledOnce()
    f.updates.fail(null)
  })

  it('ordinary quit during native staging retires the update before its late download arrives', async () => {
    const f = await packagedSetup()
    f.downloaded()
    f.actions().updateApp!()
    f.updates.confirm(requestedUpdateId(f.window), true)

    f.electron.app.emit('before-quit', {} as never)
    f.electron.autoUpdater.emit('update-downloaded')

    expect(f.updates.isApplying()).toBe(false)
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.electron.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(f.window.webContents.send).toHaveBeenCalledWith(ipcEvents.appUpdateFinished, null)
  })

  it.each(['about', 'data', 'archive', 'import', 'loading', 'destroyed', 'missing'] as const)(
    'does not start update saving while blocked by %s',
    async (reason) => {
      const f = await packagedSetup()
      f.downloaded()
      if (reason === 'about') f.ipc.setRendererModalOpen!(true)
      if (reason === 'data') f.ipc.setAppUpdateBlocked!(true)
      if (reason === 'archive') mocks.archive.isIdle.mockReturnValueOnce(false)
      if (reason === 'import') f.ipc.setNotesMenuState!({ canExport: true, canImport: false, canInstallUpdate: false })
      if (reason === 'loading') vi.mocked(f.window.webContents.isLoadingMainFrame).mockReturnValue(true)
      if (reason === 'destroyed') vi.mocked(f.window.isDestroyed).mockReturnValue(true)
      if (reason === 'missing') f.lifecycle.setMainWindow(null)
      vi.mocked(f.window.webContents.send).mockClear()

      f.actions().updateApp!()

      expect(f.window.webContents.send).not.toHaveBeenCalledWith(ipcEvents.appUpdateRequested, expect.anything())
      expect(f.prepare).not.toHaveBeenCalled()
      expect(f.electron.autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    },
  )

  it('releases quit permission after a native exception and stages the downloaded update again', async () => {
    const f = await packagedSetup()
    f.downloaded()
    f.actions().updateApp!()
    f.ipc.appUpdates!.confirm(requestedUpdateId(f.window), true)
    vi.mocked(f.electron.autoUpdater.quitAndInstall).mockImplementationOnce(() => {
      throw new Error('native failure')
    })

    f.electron.autoUpdater.emit('update-downloaded')

    expect(f.release).toHaveBeenCalledOnce()
    expect(f.window.webContents.send).toHaveBeenCalledWith(
      ipcEvents.appUpdateFinished,
      'Update failed. Try Restart and Install again.',
    )
    expect(f.updates.isApplying()).toBe(false)
    vi.mocked(f.window.webContents.send).mockClear()
    f.actions().updateApp!()
    f.ipc.appUpdates!.confirm(requestedUpdateId(f.window), true)
    expect(f.electron.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
    f.electron.autoUpdater.emit('update-downloaded')
    expect(f.electron.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(2)
    f.updates.fail(null)
  })

  it.each(['ready', 'current', 'failed'] as const)('shows the %s result of a manual update check', async (result) => {
    const f = await packagedSetup()
    if (result === 'ready') f.downloaded()
    if (result === 'failed') vi.mocked(f.updater.checkForUpdates).mockRejectedValueOnce(new Error('offline'))

    await f.updates.checkManually()

    if (result === 'ready') {
      expect(f.electron.dialog.showMessageBox).not.toHaveBeenCalled()
      expect(f.ipc.getUpdateCommands!()).toMatchObject({ status: 'ready', version: '1.2.4' })
      return
    }
    expect(f.electron.dialog.showMessageBox).toHaveBeenCalledExactlyOnceWith(f.window, {
      type: result === 'failed' ? 'warning' : 'info',
      message: result === 'failed' ? 'Could not check for updates.' : 'Tree is up to date.',
      detail: result === 'failed' ? 'Check your Internet connection and try again.' : 'You are using Tree 1.2.3.',
      buttons: ['OK'],
      defaultId: 0,
      cancelId: 0,
    })
  })
})

describe('desktop entry wiring', () => {
  it('leaves the native theme source untouched when restoring Automatic appearance', async () => {
    mocks.themeSourceSet.mockClear()

    await setup()

    expect(mocks.themeSourceSet).not.toHaveBeenCalled()
  })

  it('permits shutdown before ready services have been registered', async () => {
    await import('./index')
    const lifecycle = mocks.bootstrap.mock.lastCall![0] as ApplicationBootstrapDependencies

    expect(lifecycle.getMainWindow()).toBeNull()
    expect(lifecycle.settleBeforeQuit()).toBeNull()
    expect(mocks.archive.shutdown).not.toHaveBeenCalled()
  })

  it('restores saved window geometry and keeps native symbols available across menu rebuilds', async () => {
    const bounds = { x: 12, y: 34, width: 850, height: 650 }
    const saved = { ...bounds, show: true, paintWhenInitiallyHidden: false }
    mocks.boundsStore.load.mockReturnValueOnce(saved)
    const f = await setup()

    expect((f.window as unknown as { options: unknown }).options).toMatchObject(bounds)
    expect(f.window).toHaveProperty('options.show', false)
    expect(f.window).not.toHaveProperty('options.paintWhenInitiallyHidden')
    expect(f.state().notes).toEqual({ canExport: false, canImport: false, canInstallUpdate: false })
    f.ipc.setVimEnabled!(true)

    expect(vi.mocked(f.electron.nativeImage.createMenuSymbol).mock.calls).toEqual([
      ['square.and.arrow.up'],
      ['square.and.arrow.down'],
    ])
    expect(mocks.menu.mock.lastCall![2]).toEqual({ export: {}, import: {} })
  })

  it('forwards packaged renderer resolution and protocol reads without changing bytes or errors', async () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    const f = await setup()
    expect(mocks.resolveRenderer).toHaveBeenCalledExactlyOnceWith(
      false,
      process.env['ELECTRON_RENDERER_URL'],
      'app://tree/index.html',
    )
    const [protocol, directory, read] = mocks.protocol.mock.lastCall as unknown as [
      unknown,
      string,
      (path: string) => Promise<Uint8Array>,
    ]
    expect(protocol).toBe(f.electron.protocol)
    expect(directory).toMatch(/\/renderer$/)
    const bytes = new Uint8Array([1, 2, 3])
    mocks.readFile.mockResolvedValueOnce(bytes)

    await expect(read('/renderer/index.html')).resolves.toBe(bytes)
    expect(mocks.readFile).toHaveBeenCalledExactlyOnceWith('/renderer/index.html')
    const failure = new Error('renderer unreadable')
    mocks.readFile.mockRejectedValueOnce(failure)
    await expect(read('/renderer/index.html')).rejects.toBe(failure)
  })

  it('loads and saves line-number preferences through the profile store', async () => {
    const f = await setup()
    mocks.booleanStore.load.mockReturnValueOnce(true)

    expect(f.ipc.getLineNumbers!()).toBe(true)
    f.ipc.setLineNumbers!(true)

    expect(mocks.booleanStore.save).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('loads and saves the desktop note size through the profile store', async () => {
    const f = await setup()

    expect(f.ipc.getNoteSize()).toBe(21)
    f.ipc.setNoteSize(22)

    expect(mocks.noteSizeStore.save).toHaveBeenCalledExactlyOnceWith(22)
  })

  it('avoids rebuilding native commands for unchanged notes availability', async () => {
    const f = await setup()
    mocks.menu.mockClear()

    f.ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: true })
    f.ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: true })

    expect(mocks.menu).toHaveBeenCalledOnce()
  })

  it('keeps each persisted preference in its established file under the profile data directory', async () => {
    await setup()

    expect(mocks.preferencePath.mock.calls).toEqual([
      ['commands', '/profile/userData/data/command-history.json'],
      ['emoji', '/profile/userData/data/emoji-history.json'],
      ['boolean', '/profile/userData/data/window-always-on-top.json'],
      ['boolean', '/profile/userData/data/vim-enabled.json'],
      ['boolean', '/profile/userData/data/agent-enabled.json'],
      ['boolean', '/profile/userData/data/line-numbers.json'],
      ['note-size', '/profile/userData/data/note-size.json'],
      ['appearance', '/profile/userData/data/appearance.json'],
      ['bounds', '/profile/userData/data/window-bounds.json'],
    ])
  })

  it('forwards native clipboard reads and preserves native failures', async () => {
    const { ipc, electron } = await setup()
    const items = [{ types: ['text/plain'], getType: vi.fn(async () => 'text') }]
    vi.mocked(electron.clipboard.read).mockResolvedValueOnce(items as never)
    vi.mocked(electron.clipboard.readText).mockResolvedValueOnce('plain text')

    expect(await ipc.nativeClipboard.read()).toBe(items)
    expect(await ipc.nativeClipboard.readText()).toBe('plain text')

    const failure = new Error('Clipboard unavailable')
    vi.mocked(electron.clipboard.read).mockRejectedValueOnce(failure)
    await expect(ipc.nativeClipboard.read()).rejects.toBe(failure)
  })

  it('keeps the archive shutdown promise so bootstrap can await cleanup', async () => {
    const f = await setup()
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    mocks.archive.shutdown.mockReturnValueOnce(pending)

    const settled = f.lifecycle.settleBeforeQuit()

    expect(settled).toBe(pending)
    finish()
    await settled
  })

  it.each(['check-for-updates', 'update-app'] as const)(
    'publishes the current availability of %s to the command panel',
    async (command) => {
      const f = await setup()
      const getMenuItemById = vi.fn((id: string) => (id === command ? { enabled: true } : undefined))
      vi.mocked(f.electron.Menu.getApplicationMenu).mockReturnValue({ getMenuItemById } as never)
      vi.mocked(f.window.webContents.send).mockClear()

      f.ipc.setVimEnabled!(true)

      const expected = {
        'check-for-updates': command === 'check-for-updates',
        'update-app': command === 'update-app',
        status: null,
      }
      expect(f.ipc.getUpdateCommands!()).toEqual(expected)
      expect(f.window.webContents.send).toHaveBeenCalledExactlyOnceWith(ipcEvents.updateCommandsChanged, expected)
    },
  )

  it('starts the desktop archive worker with the selected task as worker data', async () => {
    await setup()
    const archive = mocks.createArchive.mock.lastCall![0] as NotesArchiveControllerDependencies
    const task = { type: 'import' as const, archivePath: '/chosen.zip', stagingDirectory: '/staging' }

    const worker = archive.startWorker(task)

    expect(mocks.archiveWorker).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/notes-archive-worker\.js$/), {
      workerData: task,
    })
    expect(worker).toBe(mocks.archiveWorker.mock.instances[0])
  })

  it('routes a context menu through the sender window and preserves its result', async () => {
    const f = await setup()
    const request = {
      x: 10,
      y: 20,
      canCut: false,
      canCopy: true,
      canPaste: false,
      canSelectAll: true,
    }

    await expect(f.ipc.showEditorContextMenu!(f.window.webContents, request)).resolves.toBeNull()
    expect(mocks.contextMenu).not.toHaveBeenCalled()

    vi.mocked(f.electron.BrowserWindow.fromWebContents).mockReturnValue(f.window)

    await expect(f.ipc.showEditorContextMenu!(f.window.webContents, request)).resolves.toBe('copy')
    expect(mocks.contextMenu).toHaveBeenCalledExactlyOnceWith(f.electron.Menu, f.window, request)
  })

  it('reports archive cancellation failure when the renderer goes away', async () => {
    const f = await setup()
    const failure = new Error('worker would not stop')
    mocks.archive.cancel.mockRejectedValueOnce(failure)

    f.window.webContents.emit('render-process-gone')
    await vi.waitFor(() =>
      expect(mocks.report).toHaveBeenCalledExactlyOnceWith('Could not cancel notes operation', failure),
    )

    expect(f.state().notes).toEqual({ canExport: false, canImport: false, canInstallUpdate: false })
  })

  it('rebuilds the native menu after preference changes without sending to a destroyed window', async () => {
    const f = await setup()
    vi.mocked(f.window.isDestroyed).mockReturnValue(true)
    vi.mocked(f.window.webContents.send).mockClear()
    mocks.menu.mockClear()

    f.ipc.setVimEnabled!(true)
    f.ipc.setAlwaysOnTop!(true)

    expect(mocks.menu).toHaveBeenCalledTimes(2)
    expect(f.window.webContents.send).not.toHaveBeenCalled()
    expect(f.window.setAlwaysOnTop).toHaveBeenLastCalledWith(true)
  })

  it('sends no menu preference change or notes command to a destroyed window, which would throw', async () => {
    const f = await setup()
    f.ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: false })
    vi.mocked(f.window.isDestroyed).mockReturnValue(true)
    vi.mocked(f.window.webContents.send).mockClear()

    f.actions().setVimEnabled(true)
    f.actions().setAlwaysOnTop(true)
    f.actions().setAgentEnabled!(true)
    f.actions().setAppearance('dark')
    f.actions().notesCommand('export')

    expect(f.window.webContents.send).not.toHaveBeenCalled()
  })

  it('keeps menu commands safe when no main window exists and restores appearance through IPC', async () => {
    const f = await setup()
    const actions = f.actions()
    f.ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: true })
    f.lifecycle.setMainWindow(null)
    vi.mocked(f.window.webContents.send).mockClear()
    mocks.menu.mockClear()

    actions.search()
    actions.workspaceMenuCommand('toggle-sidebar')
    actions.showAbout()
    actions.notesCommand('export')
    actions.notesCommand('import')
    actions.setVimEnabled(true)
    actions.setAlwaysOnTop(true)
    f.ipc.setAlwaysOnTop!(false)
    f.ipc.setAppearance('light')

    expect(f.window.webContents.send).not.toHaveBeenCalled()
    expect(mocks.appearanceStore.save).toHaveBeenCalledExactlyOnceWith('light')
    expect(f.electron.nativeTheme.themeSource).toBe('light')
    expect(mocks.menu).toHaveBeenCalledTimes(2)
  })

  it('starts an unpackaged window with secure dimensions and updates unavailable', async () => {
    const f = await setup()
    const options = (f.window as unknown as { options: unknown }).options

    f.window.webContents.emit('did-stop-loading')

    expect(options).toEqual({
      show: false,
      width: 1000,
      height: 700,
      minWidth: 320,
      minHeight: 320,
      title: 'Tree',
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 16, y: 12 },
      disableAutoHideCursor: true,
      backgroundColor: '#fff',
      webPreferences: { preload: expect.stringMatching(/preload\/index\.js$/), sandbox: true },
    })
    expect(f.state()).toMatchObject({
      vimEnabled: false,
      alwaysOnTop: false,
      appearance: 'system',
      updatesSupported: false,
      updateChecking: false,
      updateReady: false,
      updateBlocked: false,
      updateDownloading: false,
      updateApplying: false,
      modalOpen: false,
    })
    expect(f.ipc.appUpdates).toBeUndefined()
    expect(() => f.ipc.runUpdateCommand!('check-for-updates')).not.toThrow()
  })

  it('restores saved appearance and editing preferences before exposing the window', async () => {
    mocks.booleanStore.load.mockReturnValue(true)
    mocks.appearanceStore.load.mockReturnValue('dark')
    const f = await setup()

    expect(f.electron.nativeTheme.themeSource).toBe('dark')
    expect(f.window.setAlwaysOnTop).toHaveBeenCalledExactlyOnceWith(true)
    expect(f.ipc.getVimEnabled!()).toBe(true)
    expect(f.ipc.getAgentEnabled!()).toBe(true)
    expect(f.ipc.getAppearance!()).toBe('dark')
    expect(f.state()).toMatchObject({ vimEnabled: true, agentEnabled: true, alwaysOnTop: true, appearance: 'dark' })
  })

  it('restores Gray as a light native scheme and caches subsequent choices without rereading disk', async () => {
    mocks.appearanceStore.load.mockReturnValue('gray')
    const f = await setup()

    expect(f.electron.nativeTheme.themeSource).toBe('light')
    expect(f.ipc.getAppearance!()).toBe('gray')
    expect(f.state().appearance).toBe('gray')
    expect(mocks.appearanceStore.load).toHaveBeenCalledOnce()

    f.ipc.setAppearance('light')

    expect(f.ipc.getAppearance!()).toBe('light')
    expect(f.state().appearance).toBe('light')
    expect(mocks.appearanceStore.load).toHaveBeenCalledOnce()
    expect(f.window.setBackgroundColor).toHaveBeenCalled()

    f.ipc.setAppearance('system')

    expect(f.electron.nativeTheme.themeSource).toBe('system')
    expect(f.state().appearance).toBe('system')
  })

  it('reports a renderer load failure, quits without a save and prevents window recreation', async () => {
    const failure = new Error('renderer missing')
    mocks.loadURL.mockRejectedValueOnce(failure)
    const f = await setup()
    await Promise.resolve()
    const count = f.lifecycle.getWindowCount()

    f.lifecycle.createMainWindow(vi.fn())

    expect(mocks.report).toHaveBeenCalledExactlyOnceWith('Could not load the renderer', failure)
    expect(f.quitWithoutSave).toHaveBeenCalledOnce()
    expect(f.lifecycle.getWindowCount()).toBe(count)
  })

  it('quits if the desktop bridge cannot load before the first presentation', async () => {
    const f = await setup()
    const error = new Error('bridge unavailable')
    const { webPreferences } = (f.window as unknown as { options: { webPreferences: { preload: string } } }).options

    f.window.webContents.emit('preload-error', {}, 'other.js', error)
    expect(f.quitWithoutSave).not.toHaveBeenCalled()

    f.window.webContents.emit('preload-error', {}, webPreferences.preload, error)
    f.window.emit('ready-to-show')

    expect(mocks.report).toHaveBeenCalledExactlyOnceWith('Could not load the renderer', error)
    expect(f.quitWithoutSave).toHaveBeenCalledOnce()
    expect(f.window.show).not.toHaveBeenCalled()
  })

  it('reports failures opening an external link from the web-contents guard', async () => {
    const f = await setup()
    const failure = new Error('shell unavailable')
    vi.mocked(f.electron.shell.openExternal).mockRejectedValueOnce(failure)
    const open = mocks.security.mock.lastCall![2] as (url: string) => void

    open('https://example.com')
    await Promise.resolve()

    expect(f.electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com')
    expect(mocks.report).toHaveBeenCalledExactlyOnceWith('Could not open external link', failure)
  })

  it('attaches archive dialogs to the current window and forwards progress and reveal requests', async () => {
    const f = await setup()
    const ports = mocks.createArchive.mock.lastCall![0] as NotesArchiveControllerDependencies
    const save = { defaultPath: 'notes.zip', filters: [] }
    const open = { properties: ['openFile'] as Array<'openFile'>, filters: [] }

    await ports.dialogs.showSaveDialog(save)
    await ports.dialogs.showOpenDialog(open)
    ports.sendProgress({ imagesDone: 2, imageCount: 3 })
    ports.showItemInFolder('/profile/replaced')

    expect(f.electron.dialog.showSaveDialog).toHaveBeenCalledWith(f.window, save)
    expect(f.electron.dialog.showOpenDialog).toHaveBeenCalledWith(f.window, open)
    expect(f.window.webContents.send).toHaveBeenCalledWith(ipcEvents.notesProgress, { imagesDone: 2, imageCount: 3 })
    expect(f.electron.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith('/profile/replaced')
    expect(ports.homeDirectory).toBe('/profile/home')
    expect(ports.attachmentsDirectory).toBe('/profile/userData/data/attachments')
    f.lifecycle.setMainWindow(null)
    vi.mocked(f.window.webContents.send).mockClear()
    ports.sendProgress({ imagesDone: 3, imageCount: 3 })
    expect(f.window.webContents.send).not.toHaveBeenCalled()
    await ports.dialogs.showSaveDialog(save)
    await ports.dialogs.showOpenDialog(open)
    expect(f.electron.dialog.showSaveDialog).toHaveBeenLastCalledWith(save)
    expect(f.electron.dialog.showOpenDialog).toHaveBeenLastCalledWith(open)
  })

  it.each([false, true])('dispatches only enabled update menu commands (enabled=%s)', async (enabled) => {
    const f = await setup()
    const item = { enabled, click: vi.fn() }
    const getMenuItemById = vi.fn((id: string) => (id === 'update-app' ? item : undefined))
    vi.mocked(f.electron.Menu.getApplicationMenu).mockReturnValue({ getMenuItemById } as never)

    expect(f.ipc.getUpdateCommands!()).toEqual({ 'check-for-updates': false, 'update-app': enabled, status: null })
    f.ipc.runUpdateCommand!('update-app')
    f.ipc.runUpdateCommand!('check-for-updates')

    if (enabled) expect(item.click).toHaveBeenCalledExactlyOnceWith(item, f.window, { triggeredByAccelerator: false })
    else expect(item.click).not.toHaveBeenCalled()
  })

  it.each(['export', 'import'] as const)('checks the independent availability of %s', async (command) => {
    const f = await setup()
    f.ipc.setNotesMenuState!({
      canExport: command === 'export',
      canImport: command === 'import',
      canInstallUpdate: false,
    })
    vi.mocked(f.window.webContents.send).mockClear()

    f.actions().notesCommand('export')
    f.actions().notesCommand('import')

    expect(f.window.webContents.send).toHaveBeenCalledExactlyOnceWith(ipcEvents.notesMenuCommand, command)
  })

  it('preserves a replacement window when the previous window finishes closing', async () => {
    const f = await setup()
    f.lifecycle.createMainWindow(vi.fn())
    const replacement = f.lifecycle.getMainWindow()

    f.window.emit('closed')

    expect(replacement).not.toBe(f.window)
    expect(f.lifecycle.getMainWindow()).toBe(replacement)
  })

  it('leaves the native menu unchanged when a window closes without an update to withdraw', async () => {
    const f = await setup()
    mocks.menu.mockClear()

    f.window.emit('closed')

    expect(f.lifecycle.getMainWindow()).toBeNull()
    expect(mocks.menu).not.toHaveBeenCalled()
  })

  it('does not save the bounds of or destroy a window that is already destroyed', async () => {
    const f = await setup()
    vi.mocked(f.window.isDestroyed).mockReturnValue(true)

    f.lifecycle.closeSavedMainWindow()

    expect(f.window.getBounds).not.toHaveBeenCalled()
    expect(mocks.boundsSaver.flush).not.toHaveBeenCalled()
    expect(f.window.destroy).not.toHaveBeenCalled()
  })

  it('keeps update menu commands safe in an unpackaged build, which has no updater', async () => {
    const f = await setup()
    const actions = f.actions()

    expect(() => {
      actions.updateApp!()
      actions.updateApp!('1.2.4')
      actions.downloadUpdate!()
      actions.downloadUpdate!('1.2.4')
      actions.checkForUpdates!()
      actions.requestQuit()
    }).not.toThrow()

    expect(f.quit).toHaveBeenCalledOnce()
    expect(mocks.report).not.toHaveBeenCalled()
  })

  it('keeps the window hidden through native readiness and activation until the editor can be shown', async () => {
    const { window, lifecycle, ipc } = await setup()
    const [, secondInstance] = mocks.singleInstance.mock.lastCall as unknown as [unknown, () => void]

    window.emit('ready-to-show')
    lifecycle.surfaceWindow()
    secondInstance()

    expect(window).toHaveProperty('options.show', false)
    expect(window.show).not.toHaveBeenCalled()
    expect(mocks.surface).not.toHaveBeenCalled()

    ipc.firstContentReady(window.webContents)
    ipc.firstContentReady(window.webContents)
    window.webContents.emit('did-start-navigation', {}, 'url', false, true)
    ipc.firstContentReady(window.webContents)

    expect(window.show).toHaveBeenCalledOnce()
  })

  it('waits for native readiness and discards first content from a replaced document', async () => {
    const { window, ipc } = await setup()
    ipc.firstContentReady(window.webContents)
    expect(window.show).not.toHaveBeenCalled()

    window.webContents.emit('did-start-navigation', {}, 'url', false, true)
    ipc.firstContentReady(window.webContents)
    window.emit('ready-to-show')
    window.webContents.emit('did-navigate')
    expect(window.show).not.toHaveBeenCalled()

    ipc.firstContentReady(window.webContents)
    expect(window.show).toHaveBeenCalledOnce()
  })

  it('does not present a window after quit confirmation or close', async () => {
    const { window, ipc, confirmed } = await setup()
    window.emit('ready-to-show')

    confirmed()
    ipc.firstContentReady(window.webContents)
    window.emit('closed')
    ipc.firstContentReady(window.webContents)

    expect(window.show).not.toHaveBeenCalled()
  })

  it('exits if the renderer dies before presentation instead of leaving a hidden application', async () => {
    const { window, electron, quitControl } = await setup()

    window.webContents.emit('render-process-gone')

    expect(quitControl.rendererGone).toHaveBeenCalledWith(window)
    expect(electron.app.quit).toHaveBeenCalledOnce()
    expect(window.show).not.toHaveBeenCalled()
  })

  it('presents the window at native readiness when the editor content was ready first', async () => {
    const { window, ipc } = await setup()

    ipc.firstContentReady(window.webContents)
    window.emit('ready-to-show')

    expect(window.show).toHaveBeenCalledOnce()
  })

  it('keeps a presented application open when its renderer dies or its bridge fails on reload', async () => {
    const { window, ipc, electron, quitWithoutSave } = await setup()
    const { webPreferences } = (window as unknown as { options: { webPreferences: { preload: string } } }).options
    window.emit('ready-to-show')
    ipc.firstContentReady(window.webContents)

    window.webContents.emit('preload-error', {}, webPreferences.preload, new Error('bridge unavailable'))
    window.webContents.emit('render-process-gone')

    expect(window.show).toHaveBeenCalledOnce()
    expect(electron.app.quit).not.toHaveBeenCalled()
    expect(quitWithoutSave).not.toHaveBeenCalled()
    expect(mocks.report).not.toHaveBeenCalled()
  })

  it('does not report or force a quit when the renderer load fails after quit was confirmed', async () => {
    let failLoad: (error: Error) => void = () => undefined
    mocks.loadURL.mockReturnValueOnce(
      new Promise<undefined>((_resolve, reject) => {
        failLoad = reject
      }),
    )
    const { window, electron, confirmed, quitWithoutSave } = await setup()

    confirmed()
    failLoad(new Error('load interrupted'))
    await Promise.resolve()
    window.webContents.emit('render-process-gone')

    expect(mocks.report).not.toHaveBeenCalled()
    expect(quitWithoutSave).not.toHaveBeenCalled()
    expect(electron.app.quit).not.toHaveBeenCalled()
  })

  it('ignores a late load failure of a window that a replacement has superseded', async () => {
    let failLoad: (error: Error) => void = () => undefined
    mocks.loadURL.mockReturnValueOnce(
      new Promise<undefined>((_resolve, reject) => {
        failLoad = reject
      }),
    )
    const { window, lifecycle, quitWithoutSave } = await setup()

    window.emit('closed')
    lifecycle.createMainWindow(quitWithoutSave)
    failLoad(new Error('ERR_ABORTED'))
    await Promise.resolve()

    expect(mocks.report).not.toHaveBeenCalled()
    expect(quitWithoutSave).not.toHaveBeenCalled()
  })

  it('surfaces the current window when a second instance is launched', async () => {
    const f = await setup()
    const [, surfaceCurrent] = mocks.singleInstance.mock.lastCall as unknown as [unknown, () => void]
    f.lifecycle.createMainWindow(vi.fn())
    const current = f.electron.BrowserWindow.getAllWindows().at(-1)!
    current.emit('ready-to-show')
    f.ipc.firstContentReady(f.window.webContents)
    expect(current.show).not.toHaveBeenCalled()
    f.ipc.firstContentReady(current.webContents)

    surfaceCurrent()

    expect(current).not.toBe(f.window)
    expect(mocks.surface).toHaveBeenCalledExactlyOnceWith(current)
  })

  it('reads rich clipboard flavors and preserves text, HTML and PNG on writes', async () => {
    const { ipc, electron } = await setup()
    const clipboard = ipc.nativeClipboard
    const read = vi.mocked(electron.clipboard.read)
    const item = (value: unknown) => ({ types: ['text/html'], getType: vi.fn(async () => value) })
    read.mockResolvedValueOnce([])
    expect(await clipboard.readHTML!()).toBe('')
    const htmlItem = item('<b>text</b>')
    read.mockResolvedValueOnce([htmlItem] as never)
    expect(await clipboard.readHTML!()).toBe('<b>text</b>')
    expect(htmlItem.getType).toHaveBeenCalledExactlyOnceWith('text/html')
    read.mockResolvedValueOnce([item(new Blob(['<i>blob</i>']))] as never)
    expect(await clipboard.readHTML!()).toBe('<i>blob</i>')
    read.mockResolvedValueOnce([item(42)] as never)
    expect(await clipboard.readHTML!()).toBe('')

    clipboard.writeRichText!('plain', '<b>plain</b>')
    clipboard.writePlainText!('plain')
    clipboard.writeImage!(new Uint8Array([1, 2, 3]))

    const calls = vi.mocked(electron.clipboard.write).mock.calls as unknown as Array<
      [{ values: Record<string, unknown> }[]]
    >
    expect(calls[0]![0][0]!.values).toEqual({ 'text/plain': 'plain', 'text/html': '<b>plain</b>' })
    expect(calls[1]![0][0]!.values).toEqual({ 'text/plain': 'plain' })
    const image = calls[2]![0][0]!.values['image/png'] as Blob
    expect(image.type).toBe('image/png')
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  })

  it.each(['destroyed', 'loading'] as const)('suppresses commands when the renderer is %s', async (reason) => {
    const { window, actions, ipc } = await setup()
    ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: false })
    if (reason === 'destroyed') vi.mocked(window.isDestroyed).mockReturnValue(true)
    else vi.mocked(window.webContents.isLoadingMainFrame).mockReturnValue(true)
    vi.mocked(window.webContents.send).mockClear()

    actions().search()
    actions().workspaceMenuCommand('toggle-sidebar')
    actions().showAbout()
    actions().notesCommand('export')
    actions().notesCommand('import')

    // A notes command needs only a live window: the renderer that reported it can run it reaches the
    // main process before its main frame finishes loading (docs/architecture/electron.md §16.4).
    expect(vi.mocked(window.webContents.send).mock.calls).toEqual(
      reason === 'loading'
        ? [
            [ipcEvents.notesMenuCommand, 'export'],
            [ipcEvents.notesMenuCommand, 'import'],
          ]
        : [],
    )
  })

  it('reports startup failure and prevents any later window creation', async () => {
    const { lifecycle, electron } = await setup()
    const error = new Error('startup failed')
    const count = lifecycle.getWindowCount()

    lifecycle.onStartupError(error)
    lifecycle.createMainWindow(vi.fn())

    expect(mocks.report).toHaveBeenCalledExactlyOnceWith('Could not start the application', error)
    expect(electron.app.quit).toHaveBeenCalledOnce()
    expect(lifecycle.getWindowCount()).toBe(count)
  })

  it('registers the isolated renderer, data services and application shortcut', async () => {
    const { lifecycle, electron, window, ipc } = await setup()
    window.emit('ready-to-show')
    ipc.firstContentReady(window.webContents)
    expect(electron.app.setName).toHaveBeenCalledExactlyOnceWith('Tree')
    expect(mocks.scheme).toHaveBeenCalledExactlyOnceWith(electron.protocol)
    expect(mocks.createFiles).toHaveBeenCalledExactlyOnceWith('/profile/userData/data', undefined, {
      userDataDirectory: '/profile/userData',
    })
    expect(mocks.sessionSecurity).toHaveBeenCalledWith(electron.session.defaultSession, {
      url: 'app://tree/index.html',
    })
    expect(window.loadURL).toHaveBeenCalledExactlyOnceWith('app://tree/index.html')
    expect(mocks.appearance).toHaveBeenCalledWith(window, electron.nativeTheme, expect.any(Function))
    const surface = vi.fn()

    expect(lifecycle.registerShortcut(surface)).toBe(true)
    lifecycle.unregisterShortcut()
    lifecycle.surfaceWindow()

    expect(electron.globalShortcut.register).toHaveBeenCalledWith('CommandOrControl+0', surface)
    expect(electron.globalShortcut.unregister).toHaveBeenCalledWith('CommandOrControl+0')
    expect(mocks.surface).toHaveBeenCalledWith(window)
  })

  it('dispatches Search, notes and About to the ready renderer', async () => {
    const { ipc, window, actions } = await setup()
    ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: true })

    actions().search()
    actions().notesCommand('export')
    actions().notesCommand('import')
    actions().showAbout()

    expect(window.webContents.send).toHaveBeenCalledWith(ipcEvents.searchMenuCommand)
    expect(window.webContents.send).toHaveBeenCalledWith(ipcEvents.notesMenuCommand, 'export')
    expect(window.webContents.send).toHaveBeenCalledWith(ipcEvents.notesMenuCommand, 'import')
    expect(window.webContents.send).toHaveBeenCalledWith(ipcEvents.aboutRequested)
  })

  // @requirement PRODUCT.md §9.3
  it('forwards only currently available outline actions and forgets availability on reload', async () => {
    const { ipc, window, state, actions } = await setup()
    ipc.setVimEnabled!(false)
    expect(state().outline).toEqual([])
    ipc.setOutlineMenuState!(['child'])
    const rebuilds = mocks.menu.mock.calls.length

    ipc.setOutlineMenuState!(['child'])

    expect(mocks.menu).toHaveBeenCalledTimes(rebuilds)
    expect(state().outline).toEqual(['child'])
    vi.mocked(window.webContents.send).mockClear()
    actions().outlineCommand('delete')
    actions().outlineCommand('child')

    expect(window.webContents.send).toHaveBeenCalledExactlyOnceWith(ipcEvents.outlineCommand, 'child')

    ipc.setRendererModalOpen!(true)
    actions().outlineCommand('child')
    ipc.setRendererModalOpen!(false)
    mocks.booleanStore.load.mockReturnValue(true)
    ipc.setVimEnabled!(true)
    actions().outlineCommand('child')
    expect(
      vi.mocked(window.webContents.send).mock.calls.filter(([channel]) => channel === ipcEvents.outlineCommand),
    ).toHaveLength(1)

    window.webContents.emit('did-start-navigation', {}, 'url', false, true)

    expect(state().outline).toEqual([])
  })

  // @requirement PRODUCT.md §27.4
  it('publishes workspace menu availability and resets it when the renderer reloads', async () => {
    const { ipc, window, state, actions } = await setup()
    const unavailable = { available: false, hasSidebar: false, sidebarHidden: false, paneFocusable: false }
    const shown = { available: true, hasSidebar: true, sidebarHidden: false, paneFocusable: true }
    expect(state().workspace).toEqual(unavailable)

    ipc.setWorkspaceMenuState!(shown)

    expect(state().workspace).toEqual(shown)
    const rebuilds = mocks.menu.mock.calls.length
    // An equal state in a new object, as every IPC message delivers, does not rebuild the menu.
    ipc.setWorkspaceMenuState!({ ...shown })
    expect(mocks.menu).toHaveBeenCalledTimes(rebuilds)
    ipc.setWorkspaceMenuState!({ ...shown, sidebarHidden: true })
    expect(mocks.menu).toHaveBeenCalledTimes(rebuilds + 1)
    ipc.setWorkspaceMenuState!({ ...shown, hasSidebar: false, sidebarHidden: true })
    expect(mocks.menu).toHaveBeenCalledTimes(rebuilds + 2)
    ipc.setWorkspaceMenuState!({ ...shown, hasSidebar: false, sidebarHidden: true, paneFocusable: false })
    expect(mocks.menu).toHaveBeenCalledTimes(rebuilds + 3)
    vi.mocked(window.webContents.send).mockClear()

    actions().workspaceMenuCommand('toggle-sidebar')
    actions().workspaceMenuCommand('focus-next-pane')

    expect(vi.mocked(window.webContents.send).mock.calls).toEqual([
      [ipcEvents.workspaceMenuCommand, 'toggle-sidebar'],
      [ipcEvents.workspaceMenuCommand, 'focus-next-pane'],
    ])

    window.webContents.emit('did-start-navigation', {}, 'url', false, true)

    expect(state().workspace).toEqual(unavailable)
  })

  it('blocks main-window actions while About is modal and still permits appearance and quit', async () => {
    const { ipc, window, actions, quit, electron } = await setup()
    ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: true })
    ipc.setWorkspaceMenuState!({ available: true, hasSidebar: true, sidebarHidden: false, paneFocusable: true })
    ipc.setRendererModalOpen!(true)
    expect((mocks.menu.mock.lastCall![0] as ApplicationMenuState).modalOpen).toBe(true)
    vi.mocked(window.webContents.send).mockClear()
    const rebuilds = mocks.menu.mock.calls.length

    actions().search()
    actions().workspaceMenuCommand('toggle-sidebar')
    actions().notesCommand('export')
    actions().setVimEnabled(true)
    actions().setAlwaysOnTop(true)

    expect(mocks.menu).toHaveBeenCalledTimes(rebuilds + 2)
    expect(mocks.booleanStore.save).not.toHaveBeenCalled()
    expect(
      vi.mocked(window.webContents.send).mock.calls.every(([channel]) => channel === ipcEvents.updateCommandsChanged),
    ).toBe(true)
    actions().setAppearance('dark')
    actions().requestQuit()
    expect(mocks.appearanceStore.save).toHaveBeenCalledWith('dark')
    expect(electron.nativeTheme.themeSource).toBe('dark')
    expect(window.webContents.send).toHaveBeenCalledWith(ipcEvents.appearanceChanged, 'dark')
    expect(quit).toHaveBeenCalledOnce()
  })

  it('persists preferences through IPC services', async () => {
    const { ipc, actions, window } = await setup()
    actions().setVimEnabled(true)
    actions().setAlwaysOnTop(true)
    ipc.setVimEnabled!(false)
    ipc.setAlwaysOnTop!(false)

    expect(mocks.booleanStore.save.mock.calls).toEqual([[true], [true], [false], [false]])
    expect(window.setAlwaysOnTop).toHaveBeenLastCalledWith(false)
    expect(window.webContents.send).toHaveBeenCalledWith(ipcEvents.vimEnabledChanged, true)
    expect(window.webContents.send).toHaveBeenCalledWith(ipcEvents.alwaysOnTopChanged, true)
  })

  it('resets operation availability and the pending quit only for main-frame navigation and renderer loss', async () => {
    const { ipc, window, state, quitControl } = await setup()
    ipc.setNotesMenuState!({ canExport: true, canImport: true, canInstallUpdate: true })
    window.webContents.emit('did-start-navigation', {}, 'url', true, true)
    window.webContents.emit('did-start-navigation', {}, 'url', false, false)
    expect(state().notes).toEqual({ canExport: true, canImport: true, canInstallUpdate: true })
    expect(mocks.archive.cancel).not.toHaveBeenCalled()
    expect(quitControl.rendererReplaced).not.toHaveBeenCalled()

    window.webContents.emit('did-start-navigation', {}, 'url', false, true)

    expect(state().notes).toEqual({ canExport: false, canImport: false, canInstallUpdate: false })
    expect(mocks.archive.cancel).toHaveBeenCalledOnce()
    expect(quitControl.rendererReplaced).toHaveBeenCalledExactlyOnceWith(window)
    expect(quitControl.rendererGone).not.toHaveBeenCalled()
    window.webContents.emit('render-process-gone')
    expect(mocks.archive.cancel).toHaveBeenCalledTimes(2)
    expect(quitControl.rendererGone).toHaveBeenCalledExactlyOnceWith(window)
    expect(quitControl.rendererReplaced).toHaveBeenCalledOnce()
    expect(quitControl.rendererLoaded).not.toHaveBeenCalled()
    window.webContents.emit('did-navigate')
    expect(quitControl.rendererLoaded).toHaveBeenCalledExactlyOnceWith(window)
  })

  it('cancels a pending update save before a lost renderer completes a waiting quit', async () => {
    const f = await packagedSetup()
    f.downloaded()
    f.actions().updateApp!()
    let applyingWhenGone: boolean | undefined
    f.quitControl.rendererGone.mockImplementation(() => {
      applyingWhenGone = f.updates.isApplying()
    })

    f.window.webContents.emit('render-process-gone')

    expect(applyingWhenGone).toBe(false)
  })

  it.each(['navigation', 'crash'] as const)(
    'clears stale modal and update blocking state after a renderer %s',
    async (event) => {
      const f = await setup()
      f.ipc.setRendererModalOpen!(true)
      f.ipc.setAppUpdateBlocked!(true)
      expect(f.state()).toMatchObject({ modalOpen: true, updateBlocked: true })

      if (event === 'navigation') f.window.webContents.emit('did-start-navigation', {}, 'url', false, true)
      else f.window.webContents.emit('render-process-gone')

      expect(f.state()).toMatchObject({ modalOpen: false, updateBlocked: false })
      vi.mocked(f.window.webContents.send).mockClear()
      f.actions().search()
      expect(f.window.webContents.send).toHaveBeenCalledExactlyOnceWith(ipcEvents.searchMenuCommand)
    },
  )

  it('saves bounds on move, resize and close and releases the closed window', async () => {
    const { lifecycle, window, ipc, state } = await setup()
    ipc.setRendererModalOpen!(true)
    window.emit('move')
    window.emit('resize')
    window.emit('close')

    expect(mocks.boundsSaver.save.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [{ x: 10, y: 20, width: 800, height: 600 }]),
    )
    expect(mocks.boundsSaver.flush).toHaveBeenCalledOnce()
    expect(lifecycle.getMainWindow()).toBe(window)
    window.emit('closed')
    expect(lifecycle.getMainWindow()).toBeNull()
    ipc.setVimEnabled!(false)
    expect(state().modalOpen).toBe(false)
  })

  it('waits for archive shutdown and prevents window creation after confirmed quit', async () => {
    const { ipc, lifecycle, confirmed, electron } = await setup()
    expect(lifecycle.settleBeforeQuit()).toBeNull()
    expect(mocks.archive.shutdown).toHaveBeenCalledOnce()
    ipc.onQuitConfirmed!()
    const count = lifecycle.getWindowCount()

    lifecycle.createMainWindow(vi.fn())

    expect(confirmed).toHaveBeenCalledOnce()
    expect(electron.BrowserWindow.getAllWindows()).toHaveLength(count)
  })

  // @requirement PRODUCT.md §28
  it('saves the Claude answers setting from the menu and notifies the renderer unless a modal is open', async () => {
    const { ipc, window, actions } = await setup()

    actions().setAgentEnabled!(true)

    expect(mocks.booleanStore.save).toHaveBeenCalledExactlyOnceWith(true)
    expect(window.webContents.send).toHaveBeenCalledWith(ipcEvents.agentEnabledChanged, true)
    ipc.setRendererModalOpen!(true)
    vi.mocked(window.webContents.send).mockClear()
    const rebuilds = mocks.menu.mock.calls.length

    actions().setAgentEnabled!(false)

    expect(mocks.booleanStore.save).toHaveBeenCalledOnce()
    expect(window.webContents.send).not.toHaveBeenCalledWith(ipcEvents.agentEnabledChanged, false)
    expect(mocks.menu).toHaveBeenCalledTimes(rebuilds + 1)
  })

  // @requirement PRODUCT.md §28.3
  it('creates the Claude runner in the application data folder, forwards requests and stops it on quit', async () => {
    const { ipc, electron } = await setup()
    const signal = new AbortController().signal
    const onProgress = vi.fn()

    await expect(ipc.askAgent!('Question', 'parent-1', signal, onProgress)).resolves.toEqual({ text: 'Answer' })
    electron.app.emit('will-quit', { preventDefault: vi.fn() })

    expect(mocks.createAgent).toHaveBeenCalledExactlyOnceWith({
      homeDirectory: '/profile/home',
      workingDirectory: '/profile/userData/agent',
      binaryOverride: undefined,
    })
    expect(mocks.agent.ask).toHaveBeenCalledExactlyOnceWith('Question', 'parent-1', signal, onProgress)
    expect(mocks.agent.cancelAll).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §28.1
  it('passes the E2E Claude binary to the development runner', async () => {
    vi.stubEnv('TREE_CLAUDE_PATH', '/example/fake-claude')

    await setup()

    expect(mocks.createAgent.mock.lastCall?.[0]).toEqual({
      homeDirectory: '/profile/home',
      workingDirectory: '/profile/userData/agent',
      binaryOverride: '/example/fake-claude',
    })
  })

  // @requirement PRODUCT.md §28
  it.each([
    { development: false, packaged: true },
    { development: false, packaged: false },
    { development: true, packaged: true },
  ])('omits Claude outside local development ($development, $packaged)', async ({ development, packaged }) => {
    vi.stubGlobal('__TREE_DEVELOPMENT__', development)
    vi.stubEnv('TREE_CLAUDE_PATH', '/example/fake-claude')
    mocks.booleanStore.load.mockReturnValue(true)

    const { ipc, actions, state } = await setup(packaged)

    expect(mocks.createAgent).not.toHaveBeenCalled()
    expect(mocks.preferencePath).not.toHaveBeenCalledWith('boolean', '/profile/userData/data/agent-enabled.json')
    expect(ipc.askAgent).toBeUndefined()
    expect(ipc.getAgentEnabled).toBeUndefined()
    expect(state().agentEnabled).toBe(false)
    expect(actions().setAgentEnabled).toBeUndefined()
    expect(actions().showAgentTools).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.4
  it('sends the Claude tool policy, or why it is unavailable, to the renderer instead of a native message', async () => {
    const { actions, window, electron } = await setup()
    const send = vi.mocked(window.webContents.send)
    const toolNotices = () => send.mock.calls.filter(([channel]) => channel === ipcEvents.agentToolsRequested)
    send.mockClear()

    actions().showAgentTools!()
    await vi.waitFor(() => expect(toolNotices()).toHaveLength(1))
    mocks.agent.toolPolicy.mockRejectedValueOnce(new Error('Claude Code was not found.'))
    actions().showAgentTools!()
    await vi.waitFor(() => expect(toolNotices()).toHaveLength(2))
    mocks.agent.toolPolicy.mockRejectedValueOnce('discovery stopped')
    actions().showAgentTools!()
    await vi.waitFor(() => expect(toolNotices()).toHaveLength(3))

    expect(toolNotices()).toEqual([
      [
        ipcEvents.agentToolsRequested,
        {
          allowed: ['ToolSearch', 'mcp__claude_ai_Example__read_item'],
          notOffered: ['mcp__claude_ai_Example__search_items'],
        },
      ],
      [ipcEvents.agentToolsRequested, { error: 'Claude Code was not found.' }],
      [ipcEvents.agentToolsRequested, { error: 'discovery stopped' }],
    ])
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §28.4
  it.each(['destroyed', 'loading'] as const)(
    'drops the Claude tool policy when the renderer is %s by the time it is read',
    async (reason) => {
      const { actions, window } = await setup()
      let resolve: (policy: { allowed: string[]; notOffered: string[] }) => void = () => undefined
      mocks.agent.toolPolicy.mockReturnValueOnce(new Promise((done) => (resolve = done)))
      vi.mocked(window.webContents.send).mockClear()

      actions().showAgentTools!()
      if (reason === 'destroyed') vi.mocked(window.isDestroyed).mockReturnValue(true)
      else vi.mocked(window.webContents.isLoadingMainFrame).mockReturnValue(true)
      resolve({ allowed: ['ToolSearch'], notOffered: [] })
      await new Promise((done) => setTimeout(done, 0))

      expect(window.webContents.send).not.toHaveBeenCalled()
    },
  )
})
