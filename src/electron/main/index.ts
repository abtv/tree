import {
  app,
  autoUpdater as nativeUpdater,
  BrowserWindow,
  ClipboardItem,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
} from 'electron'
import { autoUpdater } from 'electron-updater'
import { AppUpdates, UPDATE_FAILED_MESSAGE } from './app-updates'
import { NativeUpdateInstaller } from './native-update-installer'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { NativeClipboard } from '../../infrastructure/main/clipboard'
import { createFileServices } from '../../infrastructure/main/file-services'
import { createCommandHistoryStore } from '../../infrastructure/main/command-history'
import { createEmojiHistoryStore } from '../../infrastructure/main/emoji-history'
import {
  createDebouncedWindowBoundsSaver,
  createAppearancePreferenceStore,
  createBooleanPreferenceStore,
  createNoteSizePreferenceStore,
  createWindowBoundsStore,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  type AppearancePreferenceStore,
  type BooleanPreferenceStore,
  type WindowBounds,
} from '../../infrastructure/main/window-state'
import { ipcEvents } from '../../shared/ipc'
import { RendererState } from './renderer-state'
import { appearanceThemeSource, type AppearancePreference } from '../../shared/appearance'
import { applicationMenuTemplate } from './application-menu'
import { createMenuIcons, type MenuIcons } from './menu-icons'
import { registerIpcHandlers } from './ipc-handlers'
import { createImageToText } from './image-to-text'
import { showEditorContextMenu } from './editor-context-menu'
import { bootstrapApplication, type QuitControl } from './bootstrap'
import { createNotesArchiveController, type NotesArchiveController } from './notes-archive-controller'
import { createPngDecoder } from './png-decoder'
import { handleRendererProtocol, packagedRendererUrl, registerRendererScheme } from './renderer-protocol'
import {
  configureSingleInstance,
  configureRendererSessionSecurity,
  configureWebContentsSecurity,
  createWindowWebPreferences,
  followWindowAppearance,
  nextWindowPlacement,
  reportMainProcessError,
  resolveRendererUrl,
  surfaceWindow,
  windowBackgroundColor,
  type WindowSize,
} from './window'

app.setName('Tree')
// Privileged schemes must be registered before the app is ready.
registerRendererScheme(protocol)

interface WindowPresentation {
  nativeReady: boolean
  content: 'navigating' | 'loading' | 'ready'
}

let mainWindow: BrowserWindow | null = null
let pendingPresentation: WindowPresentation | undefined
let closeSavedMainWindow: (() => void) | undefined
// The user's window size, present only while Cmd+0 holds the window in its compact placement.
let sizeBeforeCompact: WindowSize | undefined
// Assigned synchronously by bootstrapApplication below, before any window or service exists.
let quitControl!: QuitControl
let alwaysOnTopStore: BooleanPreferenceStore | null = null
let vimEnabledStore: BooleanPreferenceStore | null = null
let lineNumbersStore: BooleanPreferenceStore | null = null
let appearanceStore: AppearancePreferenceStore | null = null
let selectedAppearance: AppearancePreference = 'system'
let requestQuitFromMenu: () => void = () => undefined
let notesArchive: NotesArchiveController | null = null
const rendererState = new RendererState(() => mainWindow)
const packagedRendererDirectory = join(__dirname, '../renderer')
let renderer: ReturnType<typeof resolveRendererUrl> | null = null
let appUpdates: AppUpdates | undefined
let updateRecovery: { window: BrowserWindow; message: string } | undefined

const nativeClipboard: NativeClipboard = {
  read: () => clipboard.read(),
  readText: () => clipboard.readText(),
  readHTML: async () => {
    const items = await clipboard.read()
    const item = items.find((entry) => entry.types.includes('text/html'))
    if (item === undefined) return ''
    const value = await item.getType('text/html')
    if (typeof value === 'string') return value
    if (value instanceof Blob) return value.text()
    return ''
  },
  writeRichText: (text, html) => clipboard.write([new ClipboardItem({ 'text/plain': text, 'text/html': html })]),
  writePlainText: (text) => clipboard.write([new ClipboardItem({ 'text/plain': text })]),
  writeImage: (png) =>
    clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]),
}

function isAlwaysOnTop(): boolean {
  return mainWindow?.isAlwaysOnTop() ?? alwaysOnTopStore?.load() ?? false
}

function isCompactWindow(): boolean {
  return sizeBeforeCompact !== undefined
}

function isVimEnabled(): boolean {
  return vimEnabledStore?.load() ?? false
}

function currentAppearance(): AppearancePreference {
  return selectedAppearance
}

function setAppearance(value: AppearancePreference): void {
  appearanceStore?.save(value)
  selectedAppearance = value
  nativeTheme.themeSource = appearanceThemeSource(value)
  mainWindow?.setBackgroundColor(windowBackgroundColor(nativeTheme.shouldUseDarkColors, value))
  rendererState.send(ipcEvents.appearanceChanged, value)
  rebuildApplicationMenu()
}

let menuIcons: MenuIcons | undefined

function getUpdateCommands() {
  const menu = Menu.getApplicationMenu()
  const update = menu?.getMenuItemById('update-app')
  const download = menu?.getMenuItemById('download-update')
  const version = appUpdates?.getDownloadVersion() ?? appUpdates?.getVersion()
  return {
    'check-for-updates': menu?.getMenuItemById('check-for-updates')?.enabled === true,
    'update-app': update?.enabled === true,
    ...(download ? { 'download-update': download.enabled } : {}),
    status: appUpdates?.getStatus() ?? null,
    ...(version ? { version } : {}),
  }
}

function rebuildApplicationMenu(): void {
  menuIcons ??= createMenuIcons((name) => nativeImage.createMenuSymbol(name))
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      applicationMenuTemplate(
        {
          vimEnabled: isVimEnabled(),
          alwaysOnTop: isAlwaysOnTop(),
          alwaysOnTopLocked: isCompactWindow(),
          appearance: currentAppearance(),
          notes: rendererState.notesMenu,
          outline: rendererState.outlineMenu,
          modalOpen:
            rendererState.modalOpen || (appUpdates?.isApplying() ?? false) || (appUpdates?.isNotifying() ?? false),
          updatesSupported: appUpdates !== undefined,
          updateChecking: appUpdates?.isChecking() ?? false,
          updateReady: appUpdates?.canRequest() ?? false,
          updateVersion: appUpdates?.getVersion(),
          updateDownloadVersion: appUpdates?.getDownloadVersion(),
          updateDownloading: appUpdates?.isDownloading() ?? false,
          updateBlocked: rendererState.appUpdateBlocked,
          updateApplying: appUpdates?.isApplying() ?? false,
        },
        {
          requestQuit: () => {
            appUpdates?.cancelBeforeNativeQuit()
            requestQuitFromMenu()
          },
          updateApp: (version) => {
            if (version === undefined || version === appUpdates?.getVersion()) appUpdates?.request()
          },
          downloadUpdate: (version) => {
            if (
              !rendererState.modalOpen &&
              !rendererState.appUpdateBlocked &&
              (version === undefined || version === appUpdates?.getDownloadVersion())
            )
              void appUpdates?.requestDownload()
          },
          checkForUpdates: () => {
            if (rendererState.modalOpen || rendererState.appUpdateBlocked) return
            void appUpdates
              ?.checkManually()
              .catch((error: unknown) => reportMainProcessError('Could not show update status', error))
          },
          outlineCommand: (command) => {
            if (!rendererState.modalOpen && !isVimEnabled() && rendererState.outlineMenu.includes(command))
              rendererState.sendToLoaded(ipcEvents.outlineCommand, command)
          },
          search: () => {
            if (!rendererState.modalOpen) rendererState.sendToLoaded(ipcEvents.searchMenuCommand)
          },
          notesCommand: (command) => {
            if (rendererState.modalOpen) return
            const notes = rendererState.notesMenu
            if (command === 'export' ? notes.canExport : notes.canImport) {
              rendererState.send(ipcEvents.notesMenuCommand, command)
            }
          },
          setAppearance,
          showAbout: () => {
            rendererState.sendToLoaded(ipcEvents.aboutRequested)
          },
          setVimEnabled: (value) => {
            if (rendererState.modalOpen) {
              rebuildApplicationMenu()
              return
            }
            vimEnabledStore?.save(value)
            rendererState.send(ipcEvents.vimEnabledChanged, value)
          },
          setAlwaysOnTop: (value) => {
            if (rendererState.modalOpen || isCompactWindow()) {
              rebuildApplicationMenu()
              return
            }
            mainWindow?.setAlwaysOnTop(value)
            alwaysOnTopStore?.save(value)
            rendererState.send(ipcEvents.alwaysOnTopChanged, value)
          },
        },
        menuIcons,
      ),
    ),
  )
  rendererState.send(ipcEvents.updateCommandsChanged, getUpdateCommands())
}

function presentWhenReady(): void {
  if (!pendingPresentation?.nativeReady || pendingPresentation.content !== 'ready') return
  if (!mainWindow || mainWindow.isDestroyed() || quitControl.isQuitting()) return
  pendingPresentation = undefined
  mainWindow.show()
}

function activateMainWindow(): void {
  // A shortcut or second launch during startup must wait for the same first frame.
  if (!pendingPresentation) surfaceWindow(mainWindow)
}

// The cursor and window positions when the current location bar drag began.
let windowDrag: { cursor: Electron.Point; window: Electron.Point } | undefined

function dragWindow(phase: 'start' | 'move'): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFullScreen()) return
  const cursor = screen.getCursorScreenPoint()
  if (phase === 'start') {
    const { x, y } = mainWindow.getBounds()
    windowDrag = { cursor, window: { x, y } }
    return
  }
  if (!windowDrag) return
  mainWindow.setPosition(
    windowDrag.window.x + cursor.x - windowDrag.cursor.x,
    windowDrag.window.y + cursor.y - windowDrag.cursor.y,
  )
}

/** Cmd+0 brings Tree forward from another application and moves an already focused window to its next placement. */
function handleWindowShortcut(): void {
  if (pendingPresentation || !mainWindow || mainWindow.isDestroyed() || !mainWindow.isFocused()) {
    activateMainWindow()
    return
  }
  if (mainWindow.isFullScreen()) return

  const current = mainWindow.getBounds()
  const userSize = sizeBeforeCompact ?? { width: current.width, height: current.height }
  const next = nextWindowPlacement(current, userSize, screen.getPrimaryDisplay().workArea)

  // Set this before moving: the resulting events must not save the compact size as the user's choice.
  sizeBeforeCompact = next.compact ? userSize : undefined
  mainWindow.setResizable(!next.compact)
  mainWindow.setBounds(next.bounds)
  rendererState.send(ipcEvents.compactWindowChanged, next.compact)

  // The automatic float is not saved, so leaving the compact placement restores the user's choice.
  const alwaysOnTop = next.compact || (alwaysOnTopStore?.load() ?? false)
  if (alwaysOnTop !== mainWindow.isAlwaysOnTop()) {
    mainWindow.setAlwaysOnTop(alwaysOnTop)
    rendererState.send(ipcEvents.alwaysOnTopChanged, alwaysOnTop)
  }
  // Even an already pinned window needs its menu item locked or unlocked.
  rebuildApplicationMenu()
}

function createMainWindow(quitWithoutSave: () => void): void {
  if (quitControl.isQuitting()) return
  const resolvedRenderer = renderer
  if (resolvedRenderer === null) throw new Error('Renderer URL was not resolved before creating the window.')
  const windowBoundsStore = createWindowBoundsStore(join(app.getPath('userData'), 'data', 'window-bounds.json'))
  const windowAlwaysOnTopStore =
    alwaysOnTopStore ?? createBooleanPreferenceStore(join(app.getPath('userData'), 'data', 'window-always-on-top.json'))
  const savedBounds = windowBoundsStore.load()
  const windowBounds = createDebouncedWindowBoundsSaver(windowBoundsStore)
  const preload = join(__dirname, '../preload/index.js')
  const window = new BrowserWindow({
    // Extra keys in the geometry file must not change how a hidden window paints.
    ...(savedBounds ? { x: savedBounds.x, y: savedBounds.y } : {}),
    width: savedBounds?.width ?? 1000,
    height: savedBounds?.height ?? 700,
    show: false,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    title: 'Tree',
    titleBarStyle: 'hidden',
    disableAutoHideCursor: true,
    backgroundColor: windowBackgroundColor(nativeTheme.shouldUseDarkColors, currentAppearance()),
    webPreferences: createWindowWebPreferences(preload),
  })
  window.setAlwaysOnTop(windowAlwaysOnTopStore.load())
  followWindowAppearance(window, nativeTheme, currentAppearance)
  mainWindow = window
  // The location bar takes the whole top strip, so the close, minimize and zoom buttons stay hidden.
  if (process.platform === 'darwin') window.setWindowButtonVisibility(false)
  const presentation: WindowPresentation = { nativeReady: false, content: 'loading' }
  pendingPresentation = presentation
  window.once('ready-to-show', () => {
    presentation.nativeReady = true
    presentWhenReady()
  })
  const refreshUpdateMenu = (): void => {
    if (window === mainWindow && appUpdates?.isReady()) rebuildApplicationMenu()
  }
  const resetRendererState = (): void => {
    rendererState.reset()
    appUpdates?.cancelBeforeNativeQuit()
    rebuildApplicationMenu()
    void notesArchive
      ?.cancel()
      .then(refreshUpdateMenu)
      .catch((error: unknown) => reportMainProcessError('Could not cancel notes operation', error))
  }
  window.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return
    // Until commit, the outgoing document can still send from the current main frame.
    presentation.content = 'navigating'
    resetRendererState()
    quitControl.rendererReplaced(window)
  })
  window.webContents.on('did-navigate', () => {
    presentation.content = 'loading'
    quitControl.rendererLoaded(window)
  })
  window.webContents.on('render-process-gone', () => {
    // Reset first: completing a waiting quit must not race the update and notes cancellation.
    resetRendererState()
    quitControl.rendererGone(window)
    if (pendingPresentation === presentation && !quitControl.isQuitting()) app.quit()
  })
  window.webContents.on('did-stop-loading', refreshUpdateMenu)
  const saveWindowBounds = (): void => {
    if (isCompactWindow()) return
    const { x, y, width, height } = window.getBounds()
    const bounds: WindowBounds = { x, y, width, height }
    windowBounds.save(bounds)
  }
  window.on('move', saveWindowBounds)
  window.on('resize', saveWindowBounds)
  const flushWindowBounds = (): void => {
    saveWindowBounds()
    windowBounds.flush()
  }
  window.on('close', flushWindowBounds)
  closeSavedMainWindow = () => {
    if (window.isDestroyed()) return
    flushWindowBounds()
    // The acknowledged renderer is sealed. Destroy it now so a timeout cannot
    // unlock the editor while a graceful close is still in flight.
    window.destroy()
  }
  window.on('closed', () => {
    rendererState.setModalOpen(false)
    if (updateRecovery?.window === window) updateRecovery = undefined
    if (mainWindow === window) {
      mainWindow = null
      pendingPresentation = undefined
      closeSavedMainWindow = undefined
      sizeBeforeCompact = undefined
      windowDrag = undefined
      if (appUpdates?.isReady()) rebuildApplicationMenu()
    }
  })
  const failStartup = (error: unknown): void => {
    if (window !== mainWindow || quitControl.isQuitting()) return
    reportMainProcessError('Could not load the renderer', error)
    quitWithoutSave()
  }
  // A failed bridge cannot load the document, signal readiness or answer a save request.
  window.webContents.on('preload-error', (_event, path, error) => {
    if (path === preload && pendingPresentation === presentation) failStartup(error)
  })
  void window.loadURL(resolvedRenderer.url).catch(failStartup)
}

const hasSingleInstanceLock = configureSingleInstance(app, activateMainWindow)

bootstrapApplication({
  app,
  hasSingleInstanceLock,
  getMainWindow: () => mainWindow,
  setMainWindow: (window) => {
    mainWindow = window as BrowserWindow | null
  },
  createMainWindow,
  closeSavedMainWindow: () => closeSavedMainWindow?.(),
  getWindowCount: () => BrowserWindow.getAllWindows().length,
  registerReadyServices: (quitHandshake, onQuitConfirmed) => {
    if (app.isPackaged && process.platform === 'darwin') {
      autoUpdater.autoInstallOnAppQuit = false
      autoUpdater.autoDownload = false
      autoUpdater.allowPrerelease = false
      autoUpdater.allowDowngrade = false
      autoUpdater.disableDifferentialDownload = true
      const updates = new AppUpdates({
        check: () => autoUpdater.checkForUpdates(),
        download: () => autoUpdater.downloadUpdate(),
        install: () => installer.install(),
        canInstall: () =>
          !!mainWindow &&
          !mainWindow.isDestroyed() &&
          !mainWindow.webContents.isLoadingMainFrame() &&
          !rendererState.modalOpen &&
          !rendererState.appUpdateBlocked &&
          notesArchive?.isIdle?.() === true &&
          rendererState.notesMenu.canInstallUpdate,
        prepareQuit: () => quitControl.prepareUpdateQuit(),
        closeForInstall: (whenClosed) => quitControl.closeForUpdate(whenClosed),
        requestSave: (id) => {
          rendererState.send(ipcEvents.appUpdateRequested, id)
        },
        finished: (message) => {
          if (rendererState.send(ipcEvents.appUpdateFinished, message) || message === null) return
          quitControl.restoreMainWindow()
          if (mainWindow) updateRecovery = { window: mainWindow, message }
        },
        changed: rebuildApplicationMenu,
        progressChanged: () => {
          rendererState.send(ipcEvents.updateCommandsChanged, getUpdateCommands())
        },
        notifyCheck: async (result) => {
          if (!mainWindow || mainWindow.isDestroyed() || quitControl.isQuitting()) return
          await dialog.showMessageBox(mainWindow, {
            type: result === 'failed' ? 'warning' : 'info',
            message: result === 'failed' ? 'Could not check for updates.' : 'Tree is up to date.',
            detail:
              result === 'failed'
                ? 'Check your Internet connection and try again.'
                : `You are using Tree ${app.getVersion()}.`,
            buttons: ['OK'],
            defaultId: 0,
            cancelId: 0,
          })
        },
      })
      // Start native staging only after explicit consent and a successful save. Keep one
      // listener rather than MacUpdater.quitAndInstall's accumulating deferred callbacks.
      const installer = new NativeUpdateInstaller(nativeUpdater, updates)
      appUpdates = updates
      autoUpdater.on('update-downloaded', (info) => appUpdates?.downloaded(info.version))
      autoUpdater.on('update-available', (info) => appUpdates?.available(info.version))
      autoUpdater.on('update-not-available', () => appUpdates?.notAvailable())
      autoUpdater.on('download-progress', (progress) => appUpdates?.downloading(progress.percent))
      nativeUpdater.on('update-downloaded', () => installer.nativeFinished('downloaded'))
      nativeUpdater.on('update-not-available', () => installer.nativeFinished('not-available'))
      // MacUpdater forwards this same Error to the provider emitter synchronously.
      const nativeErrors = new WeakSet<Error>()
      nativeUpdater.prependListener('error', (error: Error) => {
        nativeErrors.add(error)
        installer.nativeFinished('error')
      })
      autoUpdater.on('error', (error) => {
        if (!nativeErrors.delete(error) && !appUpdates?.isDownloading() && !appUpdates?.isChecking())
          appUpdates?.fail(UPDATE_FAILED_MESSAGE)
      })
      app.on('before-quit', () => appUpdates?.cancelBeforeNativeQuit())
      void appUpdates.check()
    }
    const resolvedRenderer = resolveRendererUrl(
      app.isPackaged,
      process.env['ELECTRON_RENDERER_URL'],
      packagedRendererUrl,
    )
    renderer = resolvedRenderer
    handleRendererProtocol(protocol, packagedRendererDirectory, (path) => readFile(path))
    configureRendererSessionSecurity(session.defaultSession, resolvedRenderer)
    configureWebContentsSecurity(app, resolvedRenderer.url, (url) => {
      void shell
        .openExternal(url)
        .catch((error: unknown) => reportMainProcessError('Could not open external link', error))
    })
    const dataDirectory = join(app.getPath('userData'), 'data')
    const fileServices = createFileServices(dataDirectory, undefined, {
      userDataDirectory: app.getPath('userData'),
    })
    const decodePng = createPngDecoder(nativeImage)
    const imageToText =
      process.platform === 'darwin' && process.arch === 'arm64'
        ? createImageToText(
            app.isPackaged
              ? join(process.resourcesPath, '../Helpers/tree-image-to-text')
              : join(__dirname, '../native/tree-image-to-text'),
          )
        : undefined
    app.on('will-quit', () => imageToText?.cancel())
    notesArchive = createNotesArchiveController({
      fileServices,
      attachmentsDirectory: join(dataDirectory, 'attachments'),
      // Attached to the window, the panels open as sheets.
      dialogs: {
        showSaveDialog: (options) =>
          mainWindow === null ? dialog.showSaveDialog(options) : dialog.showSaveDialog(mainWindow, options),
        showOpenDialog: (options) =>
          mainWindow === null ? dialog.showOpenDialog(options) : dialog.showOpenDialog(mainWindow, options),
      },
      startWorker: (task) => new Worker(join(__dirname, 'notes-archive-worker.js'), { workerData: task }),
      sendProgress: (progress) => {
        rendererState.send(ipcEvents.notesProgress, progress)
      },
      showItemInFolder: (path) => shell.showItemInFolder(path),
      reportError: reportMainProcessError,
      homeDirectory: app.getPath('home'),
      onCanceledChoiceSettled: () => {
        if (appUpdates?.isReady()) rebuildApplicationMenu()
      },
    })
    const commandHistory = createCommandHistoryStore(join(app.getPath('userData'), 'data', 'command-history.json'))
    const emojiHistory = createEmojiHistoryStore(join(app.getPath('userData'), 'data', 'emoji-history.json'))
    alwaysOnTopStore = createBooleanPreferenceStore(join(app.getPath('userData'), 'data', 'window-always-on-top.json'))
    vimEnabledStore = createBooleanPreferenceStore(join(app.getPath('userData'), 'data', 'vim-enabled.json'))
    lineNumbersStore = createBooleanPreferenceStore(join(app.getPath('userData'), 'data', 'line-numbers.json'))
    const noteSize = createNoteSizePreferenceStore(join(app.getPath('userData'), 'data', 'note-size.json'))
    appearanceStore = createAppearancePreferenceStore(join(app.getPath('userData'), 'data', 'appearance.json'))
    // Leave the default untouched for Automatic so the system appearance applies as Electron starts it.
    const savedAppearance = appearanceStore.load()
    selectedAppearance = savedAppearance
    if (savedAppearance !== 'system') {
      nativeTheme.themeSource = appearanceThemeSource(savedAppearance)
    }
    registerIpcHandlers({
      firstContentReady: (sender) => {
        if (pendingPresentation?.content !== 'loading' || sender !== mainWindow?.webContents) return
        pendingPresentation.content = 'ready'
        presentWhenReady()
      },
      ...(imageToText === undefined ? {} : { imageToText }),
      getUpdateCommands,
      runUpdateCommand: (command) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById(command)
        if (item?.enabled) item.click(item, mainWindow ?? undefined, { triggeredByAccelerator: false })
      },
      dragWindow,
      setRendererModalOpen: (open) => {
        rendererState.setModalOpen(open)
        rebuildApplicationMenu()
      },
      setAppUpdateBlocked: (blocked) => {
        rendererState.setAppUpdateBlocked(blocked)
        rebuildApplicationMenu()
      },
      ...(appUpdates ? { appUpdates } : {}),
      getAppearance: currentAppearance,
      setAppearance,
      getCommandHistory: commandHistory.load,
      getEmojiHistory: emojiHistory.load,
      setEmojiHistory: emojiHistory.save,
      setCommandHistory: commandHistory.save,
      ipcMain,
      rendererUrl: resolvedRenderer.url,
      fileServices,
      nativeClipboard,
      quitHandshake,
      decodePng,
      onQuitConfirmed,
      showEditorContextMenu: (sender, request) => {
        const window = BrowserWindow.fromWebContents(sender)
        if (window === null) return Promise.resolve(null)
        return showEditorContextMenu(Menu, window, request)
      },
      getAlwaysOnTop: isAlwaysOnTop,
      isCompactWindow,
      setAlwaysOnTop: (value) => {
        if (isCompactWindow()) {
          // The renderer flips its toggle before asking. Put it back: a compact window always floats.
          rendererState.send(ipcEvents.alwaysOnTopChanged, true)
          return
        }
        mainWindow?.setAlwaysOnTop(value)
        alwaysOnTopStore?.save(value)
        rebuildApplicationMenu()
      },
      getVimEnabled: isVimEnabled,
      getLineNumbers: () => lineNumbersStore?.load() ?? false,
      setLineNumbers: (value) => lineNumbersStore?.save(value),
      getNoteSize: noteSize.load,
      setNoteSize: noteSize.save,
      setVimEnabled: (value) => {
        vimEnabledStore?.save(value)
        rebuildApplicationMenu()
      },
      notesArchive,
      setNotesMenuState: (value) => {
        // The recovered renderer cannot display operation errors until the notes load settles.
        const recovery = updateRecovery
        if (value.canInstallUpdate && recovery !== undefined && recovery.window === mainWindow) {
          updateRecovery = undefined
          rendererState.send(ipcEvents.appUpdateFinished, recovery.message)
        }
        if (rendererState.setNotesMenu(value)) rebuildApplicationMenu()
      },
      setOutlineMenuState: (value) => {
        if (rendererState.setOutlineMenu(value)) rebuildApplicationMenu()
      },
    })
  },
  registerShortcut: () => globalShortcut.register('CommandOrControl+0', handleWindowShortcut),
  setApplicationMenu: (requestQuit) => {
    requestQuitFromMenu = requestQuit
    rebuildApplicationMenu()
  },
  unregisterShortcut: () => globalShortcut.unregister('CommandOrControl+0'),
  onStartupError: (error) => {
    reportMainProcessError('Could not start the application', error)
    // Startup fails before the renderer loads a document, so no save can be confirmed.
    quitControl.quitWithoutSave()
  },
  settleBeforeQuit: () => notesArchive?.shutdown() ?? null,
  registerQuitControl: (control) => {
    quitControl = control
  },
})
