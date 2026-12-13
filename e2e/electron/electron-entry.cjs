const { app, ipcMain, nativeTheme } = require('electron')
const { join } = require('node:path')
const { installAgentProcessGuard } = require('./agent-process-guard.cjs')
const { enableHiddenWindows, isolateClipboard } = require('./hidden-windows.cjs')
const { enableShortcutStub } = require('./shortcut-stub.cjs')

// Install before any per-test updater or dialog replacements. Hidden entry points
// default to private clipboard data even outside the main regression fixture.
const hidden = process.env['TREE_E2E_HIDDEN'] === '1'
const isolated = hidden && process.env['TREE_E2E_NATIVE_DESKTOP'] !== '1'
if (hidden) enableHiddenWindows()
if (isolated) {
  isolateClipboard(require('electron'))
  app.once('ready', () => {
    require('electron').session.defaultSession.registerPreloadScript({
      type: 'frame',
      filePath: join(__dirname, 'clipboard-guard.cjs'),
    })
  })
}
if (isolated || process.env['TREE_E2E_SHORTCUT_STUB'] === '1') enableShortcutStub()

// No test reaches a real agent CLI (docs/DEVELOPMENT.md §12). The guard refuses one by name, and
// Claude Code is looked up only at the fake command a test names, or at a path that does not exist.
installAgentProcessGuard()
globalThis.__treeChildProcess = require('node:child_process')
process.env['TREE_CLAUDE_PATH'] = process.env['TREE_E2E_FAKE_CLAUDE'] || '/nonexistent/tree-test-claude'

if (process.argv.includes('--tree-test-app-updates')) {
  Object.defineProperty(app, 'isPackaged', { get: () => true })
  const updater = require('electron-updater').autoUpdater
  const native = require('electron').autoUpdater
  const probe = {
    checks: 0,
    downloads: 0,
    installs: 0,
    fail: false,
    checkFails: false,
    nextVersion: null,
    messages: [],
  }
  require('electron').dialog.showMessageBox = async (_window, options) => {
    probe.messages.push(options.message)
    return { response: 0, checkboxChecked: false }
  }
  updater.checkForUpdates = async () => {
    probe.checks++
    if (probe.checkFails) {
      const error = new Error('test offline')
      updater.emit('error', error)
      throw error
    }
    const updateInfo = { version: probe.nextVersion ?? app.getVersion() }
    const result = { isUpdateAvailable: probe.nextVersion !== null, updateInfo, versionInfo: updateInfo }
    if (!result.isUpdateAvailable) {
      updater.emit('update-not-available', updateInfo)
      return result
    }
    probe.available(updateInfo.version)
    return { ...result, downloadPromise: updater.autoDownload ? updater.downloadUpdate() : null }
  }
  updater.downloadUpdate = () => {
    probe.downloads++
    const version = probe.offeredVersion
    return new Promise((resolve, reject) => {
      probe.finishDownload = (failed = false) => {
        if (failed) {
          const error = new Error('test download failure')
          updater.emit('error', error)
          reject(error)
        } else {
          updater.emit('update-downloaded', { version })
          resolve([])
        }
      }
    })
  }
  native.checkForUpdates = () => {
    probe.installs++
    if (probe.fail) native.emit('error', new Error('test install failure'))
    else native.emit('update-downloaded')
  }
  native.quitAndInstall = () => {
    for (const window of require('electron').BrowserWindow.getAllWindows()) window.close()
    app.quit()
  }
  probe.downloaded = (version = '1.2.4') => {
    probe.nextVersion = version
    updater.emit('update-downloaded', { version })
  }
  probe.available = (version = '1.2.4') => {
    probe.offeredVersion = version
    updater.emit('update-available', { version })
  }
  probe.progress = (percent) => updater.emit('download-progress', { percent })
  globalThis.__treeUpdates = probe
}

const appearance = process.argv.find((argument) => argument.startsWith('--tree-test-appearance='))?.split('=')[1]
if (appearance === 'dark' || appearance === 'light') {
  nativeTheme.themeSource = appearance
  globalThis.__treeWindowBackgrounds = []
  app.on('browser-window-created', (_event, window) => {
    // Electron emits this event inside its constructor, before applying options.
    // Sample after the synchronous constructor completes, before renderer readiness.
    queueMicrotask(() => {
      globalThis.__treeWindowBackgrounds.push({ phase: 'created', color: window.getBackgroundColor().toLowerCase() })
    })
    window.on('close', () => {
      globalThis.__treeWindowBackgrounds.push({ phase: 'close', color: window.getBackgroundColor() })
      console.log(`[tree-test-close-background] ${window.getBackgroundColor().toLowerCase()}`)
    })
  })
}

const handlers = new Map()
const originalHandle = ipcMain.handle.bind(ipcMain)
const originalRemoveHandler = ipcMain.removeHandler.bind(ipcMain)
const sharedReset = process.argv.includes('--tree-test-shared-application')
const pending = new Set()
const operationErrors = []

ipcMain.handle = (channel, listener) => {
  handlers.set(channel, listener)
  return originalHandle(
    channel,
    sharedReset
      ? (...args) => {
          const operation = Promise.resolve().then(() => listener(...args))
          pending.add(operation)
          void operation.then(
            () => pending.delete(operation),
            (error) => {
              operationErrors.push(String(error))
              pending.delete(operation)
            },
          )
          return operation
        }
      : listener,
  )
}

ipcMain.removeHandler = (channel) => {
  handlers.delete(channel)
  return originalRemoveHandler(channel)
}

globalThis.__treeIpc = {
  get(channel) {
    return handlers.get(channel)
  },
  wrap(channel, wrapper) {
    const original = handlers.get(channel)
    if (original === undefined) throw new Error(`IPC handler "${channel}" is not registered.`)
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, (...args) => wrapper(original, ...args))
  },
}

// The renderer is disposed before this drain: no old timer can enqueue another save.
// Keep all production handlers and their validation, errors and filesystem work intact.
if (sharedReset) {
  // Infrastructure regressions may fail the drain without replacing a production handler.
  globalThis.__treeSharedTest = {
    rejectDrain: false,
    stallDrain: false,
    boundsChangedAt: 0,
    pending: () => pending.size,
    errors: () => operationErrors.length,
  }
  app.on('browser-window-created', (_event, window) => {
    const changed = () => {
      globalThis.__treeSharedTest.boundsChangedAt = Date.now()
    }
    window.on('resize', changed)
    window.on('move', changed)
  })
  globalThis.__treeDrainIpc = async () => {
    if (globalThis.__treeSharedTest.rejectDrain) throw new Error('Injected shared drain rejection.')
    if (globalThis.__treeSharedTest.stallDrain) await new Promise(() => {})
    while (pending.size > 0) await Promise.allSettled([...pending])
    if (operationErrors.length > 0) throw new Error(`Shared application IPC failed: ${operationErrors.join('\n')}`)
  }
}

// Notes archive workers (ADR 0024): messages whose type is listed in `hold` are queued instead of
// delivered to the main process, so a test can cancel or quit while an export or import is in
// progress, for example after the worker finished its file but before the main process used it.
// `release()` delivers the queued messages in order.
const workerThreads = require('node:worker_threads')
const OriginalWorker = workerThreads.Worker
const archiveWorkers = { hold: [], started: 0, held: [] }
archiveWorkers.release = () => {
  archiveWorkers.hold = []
  for (const deliver of archiveWorkers.held.splice(0)) deliver()
}
globalThis.__treeArchiveWorkers = archiveWorkers
workerThreads.Worker = class extends OriginalWorker {
  constructor(...args) {
    super(...args)
    archiveWorkers.started += 1
  }

  on(event, listener) {
    if (event !== 'message') return super.on(event, listener)
    return super.on(event, (message) => {
      if (archiveWorkers.hold.includes(message?.type)) archiveWorkers.held.push(() => listener(message))
      else listener(message)
    })
  }
}

const development = process.argv.find((arg) => /^--tree-test-development-main=\d+$/.test(arg))
const main = development ? `development-main-${development.split('=')[1]}` : 'main'
require(join(__dirname, '..', '..', 'out', main, 'index.js'))
