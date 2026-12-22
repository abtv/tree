import type { App, BrowserWindow, NativeTheme, Session, WebContents, WebPreferences } from 'electron'
import { MIN_WINDOW_WIDTH } from '../../infrastructure/main/window-state'
import { appearanceBackgroundColor, type AppearancePreference } from '../../shared/appearance'

// Match the document surface in styles.css before the renderer exists and after it is torn down.
export function windowBackgroundColor(dark: boolean, appearance: AppearancePreference = 'system'): string {
  return appearanceBackgroundColor(dark, appearance)
}

export function followWindowAppearance(
  window: Pick<BrowserWindow, 'setBackgroundColor' | 'once'>,
  theme: Pick<NativeTheme, 'shouldUseDarkColors' | 'on' | 'removeListener'>,
  appearance: () => AppearancePreference = () => 'system',
): void {
  const update = (): void => window.setBackgroundColor(windowBackgroundColor(theme.shouldUseDarkColors, appearance()))
  theme.on('updated', update)
  window.once('closed', () => theme.removeListener('updated', update))
}

export interface WindowSurface {
  isDestroyed(): boolean
  isFocused(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
}

export function createWindowWebPreferences(preload: string): WebPreferences {
  return { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
}

export interface SingleInstanceApp {
  requestSingleInstanceLock(): boolean
  on(event: 'second-instance', listener: () => void): void
}

export function configureSingleInstance(app: SingleInstanceApp, onSecondInstance: () => void): boolean {
  if (!app.requestSingleInstanceLock()) return false
  app.on('second-instance', onSecondInstance)
  return true
}

export function reportMainProcessError(context: string, error: unknown, report = console.error): void {
  const message = error instanceof Error ? error.message : 'Unknown error.'
  report(`[Tree] ${context}: ${message}`)
}

export function isAllowedExternalUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0
  } catch {
    return false
  }
}

export function isAllowedRendererUrl(value: string, expected: string): boolean {
  try {
    const actualUrl = new URL(value)
    const expectedUrl = new URL(expected)
    return (
      actualUrl.protocol === expectedUrl.protocol &&
      actualUrl.host === expectedUrl.host &&
      actualUrl.pathname === expectedUrl.pathname
    )
  } catch {
    return false
  }
}

export function configureWebContentsSecurity(
  app: Pick<App, 'on'>,
  rendererUrl: string,
  openExternal: (url: string) => void,
): void {
  app.on('web-contents-created', (_event, contents: WebContents) => {
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedRendererUrl(url, rendererUrl)) event.preventDefault()
    })
    contents.on('will-frame-navigate', (event) => {
      if (!isAllowedRendererUrl(event.url, rendererUrl)) event.preventDefault()
    })
    contents.on('will-redirect', (event) => {
      if (!isAllowedRendererUrl(event.url, rendererUrl)) event.preventDefault()
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url)) openExternal(url)
      return { action: 'deny' }
    })
  })
}

export interface ResolvedRendererUrl {
  url: string
  isDevelopment: boolean
}

export function resolveRendererUrl(
  isPackaged: boolean,
  environmentUrl: string | undefined,
  packagedDocumentUrl: string,
): ResolvedRendererUrl {
  const isDevelopment = !isPackaged && environmentUrl !== undefined && environmentUrl.length > 0
  return {
    url: isDevelopment ? environmentUrl : packagedDocumentUrl,
    isDevelopment,
  }
}

export function configureRendererSessionSecurity(
  session: Pick<
    Session,
    | 'setPermissionRequestHandler'
    | 'setPermissionCheckHandler'
    | 'setDevicePermissionHandler'
    | 'setSpellCheckerEnabled'
    | 'webRequest'
  >,
  renderer: ResolvedRendererUrl,
): void {
  // Also stops Electron from downloading Hunspell dictionaries on Windows and Linux.
  session.setSpellCheckerEnabled(false)
  session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  session.setPermissionCheckHandler(() => false)
  session.setDevicePermissionHandler(() => false)
  session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, ({ url }, callback) => {
    callback({ cancel: !isAllowedRendererRequest(url, renderer) })
  })
}

function isAllowedRendererRequest(value: string, renderer: ResolvedRendererUrl): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }

  if (['devtools:', 'blob:', 'data:'].includes(url.protocol)) return true

  // Compare scheme and host rather than origin: a custom scheme's WHATWG origin is opaque ("null")
  // and would match every other custom-scheme URL. No file: URL matches either renderer.
  try {
    const rendererUrl = new URL(renderer.url)
    return url.protocol === rendererUrl.protocol && url.host === rendererUrl.host
  } catch {
    return false
  }
}

type Rectangle = Pick<Electron.Rectangle, 'x' | 'y' | 'width' | 'height'>
export type WindowSize = Pick<Rectangle, 'width' | 'height'>

interface WindowPlacement {
  /** A compact placement brings its own size, locks resizing and floats on top. Others use the user's choices. */
  compactSize?: WindowSize
  position: (size: WindowSize, area: Rectangle) => { x: number; y: number }
}

// Repeated Cmd+0 presses visit these in order. Add a placement here to extend the cycle.
const windowPlacements: readonly WindowPlacement[] = [
  // Center of the screen.
  {
    position: (size, area) => ({
      x: area.x + Math.max(0, Math.round((area.width - size.width) / 2)),
      y: area.y + Math.max(0, Math.round((area.height - size.height) / 2)),
    }),
  },
  // Compact window in the bottom left corner of the screen.
  {
    compactSize: { width: MIN_WINDOW_WIDTH, height: 480 },
    position: (size, area) => ({ x: area.x, y: area.y + Math.max(0, area.height - size.height) }),
  },
]

/** Finds the placement after the window's current one. A window placed by hand starts at the first. */
export function nextWindowPlacement(
  window: Rectangle,
  userSize: WindowSize,
  area: Rectangle,
): { bounds: Rectangle; compact: boolean } {
  const placements = windowPlacements.map(({ compactSize, position }) => {
    const { width, height } = compactSize ?? userSize
    return { bounds: { ...position({ width, height }, area), width, height }, compact: compactSize !== undefined }
  })

  const current = placements.findIndex(({ bounds }) =>
    (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(bounds[key] - window[key]) <= 1),
  )
  return placements[(current + 1) % placements.length]!
}

export function surfaceWindow(window: WindowSurface | null): void {
  if (window === null || window.isDestroyed() || window.isFocused()) {
    return
  }
  if (window.isMinimized()) {
    window.restore()
  }
  window.show()
  window.focus()
}
