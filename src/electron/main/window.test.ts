import { describe, expect, it, vi } from 'vitest'
import type { App, Session, WebContents } from 'electron'
import {
  configureWebContentsSecurity,
  configureRendererSessionSecurity,
  configureSingleInstance,
  createWindowWebPreferences,
  followWindowAppearance,
  isAllowedExternalUrl,
  isAllowedRendererUrl,
  nextWindowPlacement,
  reportMainProcessError,
  resolveRendererUrl,
  surfaceWindow,
  windowBackgroundColor,
} from './window'

describe('window appearance', () => {
  it('keeps Gray on native updates and resumes system colors after leaving Gray', () => {
    const theme = { shouldUseDarkColors: true, on: vi.fn(), removeListener: vi.fn() }
    const window = { setBackgroundColor: vi.fn(), once: vi.fn() }
    let appearance: 'gray' | 'system' = 'gray'
    followWindowAppearance(window, theme, () => appearance)
    const update = theme.on.mock.calls[0]![1] as () => void

    update()

    expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#dddddd')

    appearance = 'system'
    update()

    expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#3f3f3f')
  })

  it('uses the document surface for both appearances', () => {
    expect(windowBackgroundColor(true)).toBe('#3f3f3f')
    expect(windowBackgroundColor(false)).toBe('#fbf8f1')
    expect(windowBackgroundColor(false, 'gray')).toBe('#dddddd')
    expect(windowBackgroundColor(true, 'gray')).toBe('#dddddd')
    expect(windowBackgroundColor(false, 'white')).toBe('#ffffff')
    expect(windowBackgroundColor(true, 'white')).toBe('#ffffff')
  })

  it('updates the native background and removes its listener when the window closes', () => {
    const theme = { shouldUseDarkColors: true, on: vi.fn(), removeListener: vi.fn() }
    const window = { setBackgroundColor: vi.fn(), once: vi.fn() }

    followWindowAppearance(window as never, theme as never)
    const update = theme.on.mock.calls[0]![1] as () => void
    const closed = window.once.mock.calls[0]![1] as () => void

    expect(theme.on).toHaveBeenCalledWith('updated', update)

    update()

    expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#3f3f3f')

    theme.shouldUseDarkColors = false

    update()

    expect(window.setBackgroundColor).toHaveBeenLastCalledWith('#fbf8f1')
    expect(window.once).toHaveBeenCalledWith('closed', closed)

    closed()

    expect(theme.removeListener).toHaveBeenCalledWith('updated', update)
  })
})

describe('createWindowWebPreferences', () => {
  it('isolates the renderer with the secure Electron settings', () => {
    expect(createWindowWebPreferences('/app/preload/index.js')).toEqual({
      preload: '/app/preload/index.js',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    })
  })
})

describe('configureSingleInstance', () => {
  it('registers second-instance handling when the lock is acquired', () => {
    const app = { requestSingleInstanceLock: vi.fn(() => true), on: vi.fn() }
    const onSecondInstance = vi.fn()

    expect(configureSingleInstance(app, onSecondInstance)).toBe(true)
    expect(app.on).toHaveBeenCalledWith('second-instance', onSecondInstance)
  })

  it('does not register second-instance handling when another process owns the lock', () => {
    const app = { requestSingleInstanceLock: vi.fn(() => false), on: vi.fn() }

    expect(configureSingleInstance(app, vi.fn())).toBe(false)
    expect(app.on).not.toHaveBeenCalled()
  })
})

describe('configureWebContentsSecurity', () => {
  it('installs navigation, webview, and window-open guards on every web contents', () => {
    let onCreated: ((_event: unknown, contents: WebContents) => void) | undefined
    const app = {
      on: vi.fn((_event: string, listener: (_event: unknown, contents: WebContents) => void) => {
        onCreated = listener
      }),
    }
    const listeners = new Map<string, (...args: never[]) => void>()
    const contents = {
      on: vi.fn((event: string, listener: (...args: never[]) => void) => listeners.set(event, listener)),
      setWindowOpenHandler: vi.fn(),
    }
    const openExternal = vi.fn()

    configureWebContentsSecurity(app as unknown as Pick<App, 'on'>, 'file:///app/index.html', openExternal)
    expect(app.on).toHaveBeenCalledWith('web-contents-created', expect.any(Function))
    onCreated?.({}, contents as unknown as WebContents)

    const navigate = listeners.get('will-navigate') as (event: { preventDefault(): void }, url: string) => void
    const blockedNavigation = { preventDefault: vi.fn() }
    navigate(blockedNavigation, 'https://evil.example/')
    expect(blockedNavigation.preventDefault).toHaveBeenCalledOnce()
    const allowedNavigation = { preventDefault: vi.fn() }
    navigate(allowedNavigation, 'file:///app/index.html#node')
    expect(allowedNavigation.preventDefault).not.toHaveBeenCalled()

    const preventDefault = vi.fn()
    const frameNavigation = listeners.get('will-frame-navigate') as
      ((event: { preventDefault(): void; url: string }) => void) | undefined

    frameNavigation?.({ preventDefault, url: 'https://evil.example/' })

    expect(preventDefault).toHaveBeenCalledOnce()

    const redirect = listeners.get('will-redirect') as
      ((event: { preventDefault(): void; url: string }) => void) | undefined

    redirect?.({ preventDefault, url: 'https://evil.example/redirected' })

    expect(preventDefault).toHaveBeenCalledTimes(2)

    frameNavigation?.({ preventDefault, url: 'file:///app/index.html' })
    redirect?.({ preventDefault, url: 'file:///app/index.html' })
    expect(preventDefault).toHaveBeenCalledTimes(2)

    const webviewAttachment = listeners.get('will-attach-webview') as
      ((event: { preventDefault(): void }) => void) | undefined

    webviewAttachment?.({ preventDefault })

    expect(preventDefault).toHaveBeenCalledTimes(3)

    const openHandler = contents.setWindowOpenHandler.mock.calls[0]?.[0] as
      ((details: { url: string }) => { action: 'deny' }) | undefined

    expect(openHandler?.({ url: 'https://example.com/' })).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledWith('https://example.com/')
    expect(openHandler?.({ url: 'javascript:alert(1)' })).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledOnce()
  })
})

describe('reportMainProcessError', () => {
  it('reports Error messages with context', () => {
    const report = vi.fn()

    reportMainProcessError('Could not start', new Error('startup failed'), report)

    expect(report).toHaveBeenCalledWith('[Tree] Could not start: startup failed')
  })

  it('reports a safe message for non-Error failures', () => {
    const report = vi.fn()

    reportMainProcessError('Could not start', 'bad failure', report)

    expect(report).toHaveBeenCalledWith('[Tree] Could not start: Unknown error.')
  })
})

// @requirement PRODUCT.md §9
describe('nextWindowPlacement', () => {
  const area = { x: 100, y: 25, width: 1400, height: 875 }
  const size = { width: 800, height: 600 }
  const center = { bounds: { x: 400, y: 163, width: 800, height: 600 }, compact: false }
  const corner = { bounds: { x: 100, y: 420, width: 320, height: 480 }, compact: true }

  it('moves a window placed by hand to the center and then alternates with the compact corner', () => {
    expect(nextWindowPlacement({ x: 7, y: 9, ...size }, size, area)).toEqual(center)
    expect(nextWindowPlacement(center.bounds, size, area)).toEqual(corner)
    expect(nextWindowPlacement(corner.bounds, size, area)).toEqual(center)
  })

  it('recognizes a placement that macOS rounded by one pixel, but not one the user moved', () => {
    const rounded = { x: 401, y: 162, width: 800, height: 599 }

    expect(nextWindowPlacement(rounded, size, area)).toEqual(corner)
    expect(nextWindowPlacement({ ...center.bounds, x: 402 }, size, area)).toEqual(center)
  })

  it('returns a compact window that was dragged away to the center at the user size', () => {
    expect(nextWindowPlacement({ ...corner.bounds, x: 600 }, size, area)).toEqual(center)
  })

  it('keeps the top left corner of an oversized window inside the work area', () => {
    const large = { width: 1600, height: 1000 }

    expect(nextWindowPlacement({ x: 0, y: 0, ...large }, large, area).bounds).toEqual({ x: 100, y: 25, ...large })
  })
})

describe('surfaceWindow', () => {
  it('does nothing before a main window exists', () => {
    expect(() => surfaceWindow(null)).not.toThrow()
  })

  it('focuses a visible inactive window without restoring it', () => {
    const window = {
      isDestroyed: () => false,
      isFocused: () => false,
      isMinimized: () => false,
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
    }

    surfaceWindow(window)

    expect(window.restore).not.toHaveBeenCalled()
    expect(window.show).toHaveBeenCalledOnce()
    expect(window.focus).toHaveBeenCalledOnce()
  })
  it('does nothing for a destroyed window', () => {
    const window = {
      isDestroyed: () => true,
      isFocused: () => false,
      isMinimized: () => false,
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
    }

    surfaceWindow(window)

    expect(window.show).not.toHaveBeenCalled()
    expect(window.focus).not.toHaveBeenCalled()
  })

  it('does nothing for an active window', () => {
    const window = {
      isDestroyed: () => false,
      isFocused: () => true,
      isMinimized: () => false,
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
    }

    surfaceWindow(window)

    expect(window.show).not.toHaveBeenCalled()
  })

  it('restores and focuses a minimized inactive window', () => {
    const window = {
      isDestroyed: () => false,
      isFocused: () => false,
      isMinimized: () => true,
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
    }

    surfaceWindow(window)

    expect(window.restore).toHaveBeenCalledOnce()
    expect(window.show).toHaveBeenCalledOnce()
    expect(window.focus).toHaveBeenCalledOnce()
  })
})

describe('isAllowedExternalUrl', () => {
  it('rejects a non-web protocol even when it has a valid hostname', () => {
    expect(isAllowedExternalUrl('ftp://example.com/notes.zip')).toBe(false)
  })

  it('allows HTTP and HTTPS URLs only', () => {
    expect(isAllowedExternalUrl('http://example.com')).toBe(true)
    expect(isAllowedExternalUrl('https://example.com/path')).toBe(true)
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false)
    expect(isAllowedExternalUrl('file:///tmp/example')).toBe(false)
  })

  it('rejects values that are not valid URLs', () => {
    expect(isAllowedExternalUrl('not a url')).toBe(false)
    expect(isAllowedExternalUrl('')).toBe(false)
  })
})

describe('isAllowedRendererUrl', () => {
  it('rejects a different scheme even when the host and document path match', () => {
    expect(isAllowedRendererUrl('https://tree/index.html', 'app://tree/index.html')).toBe(false)
  })
  it('allows only the configured renderer document', () => {
    expect(isAllowedRendererUrl('file:///app/renderer/index.html', 'file:///app/renderer/index.html')).toBe(true)
    expect(isAllowedRendererUrl('file:///app/renderer/other.html', 'file:///app/renderer/index.html')).toBe(false)
    expect(isAllowedRendererUrl('https://evil.example/', 'file:///app/renderer/index.html')).toBe(false)
  })

  it('matches only the packaged app:// renderer document', () => {
    expect(isAllowedRendererUrl('app://tree/index.html', 'app://tree/index.html')).toBe(true)
    expect(isAllowedRendererUrl('app://tree/index.html#node', 'app://tree/index.html')).toBe(true)
    expect(isAllowedRendererUrl('app://tree/assets/index.js', 'app://tree/index.html')).toBe(false)
    expect(isAllowedRendererUrl('app://other/index.html', 'app://tree/index.html')).toBe(false)
    expect(isAllowedRendererUrl('app://tree', 'app://tree/index.html')).toBe(false)
    expect(isAllowedRendererUrl('file:///app/renderer/index.html', 'app://tree/index.html')).toBe(false)
  })

  it('rejects values that are not valid URLs', () => {
    expect(isAllowedRendererUrl('not a url', 'file:///app/renderer/index.html')).toBe(false)
    expect(isAllowedRendererUrl('file:///app/renderer/index.html', 'not a url')).toBe(false)
  })
})

describe('resolveRendererUrl', () => {
  const packagedDocumentUrl = 'file:///app/renderer/index.html'

  it('ignores the environment URL in a packaged build', () => {
    expect(resolveRendererUrl(true, 'https://attacker.example/', packagedDocumentUrl)).toEqual({
      url: packagedDocumentUrl,
      isDevelopment: false,
    })
  })

  it('uses the environment URL in an unpackaged build', () => {
    expect(resolveRendererUrl(false, 'http://localhost:5173/', packagedDocumentUrl)).toEqual({
      url: 'http://localhost:5173/',
      isDevelopment: true,
    })
  })

  it('uses the packaged document URL in an unpackaged build without an environment URL', () => {
    expect(resolveRendererUrl(false, undefined, packagedDocumentUrl)).toEqual({
      url: packagedDocumentUrl,
      isDevelopment: false,
    })
  })

  it('uses the packaged document when the environment URL is empty', () => {
    expect(resolveRendererUrl(false, '', packagedDocumentUrl)).toEqual({
      url: packagedDocumentUrl,
      isDevelopment: false,
    })
  })
})

describe('configureRendererSessionSecurity', () => {
  type RequestFilterListener = (details: { url: string }, callback: (response: { cancel: boolean }) => void) => void

  function createSession(): {
    session: Pick<
      Session,
      | 'setPermissionRequestHandler'
      | 'setPermissionCheckHandler'
      | 'setDevicePermissionHandler'
      | 'setSpellCheckerEnabled'
      | 'webRequest'
    >
    onBeforeRequest: ReturnType<typeof vi.fn<(filter: { urls: string[] }, listener: RequestFilterListener) => void>>
  } {
    const onBeforeRequest = vi.fn<(filter: { urls: string[] }, listener: RequestFilterListener) => void>()
    const session = {
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      setDevicePermissionHandler: vi.fn(),
      setSpellCheckerEnabled: vi.fn(),
      webRequest: { onBeforeRequest },
    } as unknown as Pick<
      Session,
      | 'setPermissionRequestHandler'
      | 'setPermissionCheckHandler'
      | 'setDevicePermissionHandler'
      | 'setSpellCheckerEnabled'
      | 'webRequest'
    >
    return { session, onBeforeRequest }
  }

  it.each([
    ['not a url', 'app://tree/index.html'],
    ['https://tree/asset.js', 'not a url'],
  ])('denies request %s with renderer URL %s', (request, renderer) => {
    const { session, onBeforeRequest } = createSession()
    configureRendererSessionSecurity(session, { url: renderer, isDevelopment: false })
    const callback = vi.fn()

    onBeforeRequest.mock.calls[0]![1]({ url: request }, callback)

    expect(callback).toHaveBeenCalledExactlyOnceWith({ cancel: true })
  })

  it('disables the spellchecker', () => {
    const { session } = createSession()

    configureRendererSessionSecurity(session, { url: 'file:///app/renderer/index.html', isDevelopment: false })

    expect(session.setSpellCheckerEnabled).toHaveBeenCalledWith(false)
  })

  it('denies permission requests, checks, and device permission', () => {
    const { session } = createSession()

    configureRendererSessionSecurity(session, {
      url: 'file:///app/renderer/index.html',
      isDevelopment: false,
    })

    const requestHandler = vi.mocked(session.setPermissionRequestHandler).mock.calls[0]?.[0]
    const checkHandler = vi.mocked(session.setPermissionCheckHandler).mock.calls[0]?.[0]
    const deviceHandler = vi.mocked(session.setDevicePermissionHandler).mock.calls[0]?.[0]
    const requestCallback = vi.fn()

    requestHandler?.({} as WebContents, 'media', requestCallback, {} as never)

    expect(requestCallback).toHaveBeenCalledWith(false)
    expect(checkHandler?.(null, 'geolocation', 'https://example.com', {} as never)).toBe(false)
    expect(deviceHandler?.({} as never)).toBe(false)
  })

  it('allows only the packaged renderer origin and no local files in packaged mode', () => {
    const { session, onBeforeRequest } = createSession()

    configureRendererSessionSecurity(session, {
      url: 'app://tree/index.html',
      isDevelopment: false,
    })

    const listener = onBeforeRequest.mock.calls[0]?.[1]
    if (listener === undefined) throw new Error('The request filter was not installed.')

    const decisions: Array<{ url: string; cancel?: boolean }> = []
    for (const url of [
      'app://tree/index.html',
      'app://tree/assets/index.js',
      'blob:app://tree/1234',
      'app://other/index.html',
      'other-scheme://tree/index.html',
      'file:///app/renderer/index.html',
      'file:///Users/someone/Library/Application%20Support/Tree/data/document.json',
    ]) {
      listener({ url } as never, (response) => decisions.push({ url, cancel: response.cancel }))
    }

    expect(decisions).toEqual([
      { url: 'app://tree/index.html', cancel: false },
      { url: 'app://tree/assets/index.js', cancel: false },
      { url: 'blob:app://tree/1234', cancel: false },
      { url: 'app://other/index.html', cancel: true },
      { url: 'other-scheme://tree/index.html', cancel: true },
      { url: 'file:///app/renderer/index.html', cancel: true },
      { url: 'file:///Users/someone/Library/Application%20Support/Tree/data/document.json', cancel: true },
    ])
  })

  it('allows local renderer schemes except files and only allows the resolved development origin', () => {
    const { session, onBeforeRequest } = createSession()

    configureRendererSessionSecurity(session, {
      url: 'http://localhost:5173/',
      isDevelopment: true,
    })

    const [filter, listener] = onBeforeRequest.mock.calls[0] ?? []

    expect(filter).toEqual({ urls: ['<all_urls>'] })
    expect(listener).toBeTypeOf('function')

    if (listener === undefined) throw new Error('The request filter was not installed.')

    const decisions: Array<{ url: string; cancel?: boolean }> = []
    for (const url of [
      'file:///app/renderer/index.html',
      'devtools://devtools/bundled/inspector.html',
      'blob:http://localhost:5173/1234',
      'data:text/plain,local',
      'http://localhost:5173/src/main.tsx',
      'https://example.com/document',
      'http://localhost:5174/other-origin',
    ]) {
      listener({ url } as never, (response) => decisions.push({ url, cancel: response.cancel }))
    }

    expect(decisions).toEqual([
      { url: 'file:///app/renderer/index.html', cancel: true },
      { url: 'devtools://devtools/bundled/inspector.html', cancel: false },
      { url: 'blob:http://localhost:5173/1234', cancel: false },
      { url: 'data:text/plain,local', cancel: false },
      { url: 'http://localhost:5173/src/main.tsx', cancel: false },
      { url: 'https://example.com/document', cancel: true },
      { url: 'http://localhost:5174/other-origin', cancel: true },
    ])
  })

  it('does not allow a remote origin in packaged mode', () => {
    const { session, onBeforeRequest } = createSession()

    configureRendererSessionSecurity(session, {
      url: 'app://tree/index.html',
      isDevelopment: false,
    })

    const listener = onBeforeRequest.mock.calls[0]?.[1]

    expect(listener).toBeTypeOf('function')

    if (listener === undefined) throw new Error('The request filter was not installed.')
    const callback = vi.fn()

    listener({ url: 'https://example.com/document' } as never, callback)

    expect(callback).toHaveBeenCalledWith({ cancel: true })
  })
})
