import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ipcChannels, ipcEvents, type DesktopTreeApi, type TreeApi } from '../../shared/ipc'

// Every member of the desktop contract. `satisfies` makes the compiler reject a list that misses or adds one.
const desktopMembers = {
  imageToText: true,
  askAgent: true,
  cancelAgent: true,
  onAgentProgress: true,
  getUpdateCommands: true,
  runUpdateCommand: true,
  onUpdateCommandsChanged: true,
  firstContentReady: true,
  setRendererModalOpen: true,
  onAboutRequested: true,
  onAgentToolsRequested: true,
  setAppUpdateBlocked: true,
  checkAppUpdate: true,
  confirmAppUpdate: true,
  onAppUpdateRequested: true,
  onAppUpdateFinished: true,
  getAppearance: true,
  setAppearance: true,
  getCommandHistory: true,
  getEmojiHistory: true,
  setEmojiHistory: true,
  setCommandHistory: true,
  onAppearanceChanged: true,
  quit: true,
  quitWithoutSaving: true,
  cancelQuit: true,
  onQuitRequested: true,
  onQuitFailed: true,
  load: true,
  isNotesRecoveryRequired: true,
  save: true,
  readClipboard: true,
  writeClipboard: true,
  writeClipboardContent: true,
  writeAttachment: true,
  readAttachment: true,
  readAttachmentDimensions: true,
  cleanupAttachments: true,
  showEditorContextMenu: true,
  getAlwaysOnTop: true,
  setAlwaysOnTop: true,
  getVimEnabled: true,
  setVimEnabled: true,
  getLineNumbers: true,
  setLineNumbers: true,
  getNoteSize: true,
  setNoteSize: true,
  onAlwaysOnTopChanged: true,
  onVimEnabledChanged: true,
  getAgentEnabled: true,
  onAgentEnabledChanged: true,
  onSearchMenuCommand: true,
  onOutlineCommand: true,
  setOutlineMenuState: true,
  onWorkspaceMenuCommand: true,
  setWorkspaceMenuState: true,
  chooseNotesExportDestination: true,
  startNotesExport: true,
  chooseNotesImportArchive: true,
  prepareNotesImport: true,
  commitNotesImport: true,
  cancelNotesOperation: true,
  takeNotesImportNotice: true,
  showReplacedNotesFolder: true,
  onNotesProgress: true,
  setNotesMenuState: true,
  onNotesMenuCommand: true,
} satisfies Record<keyof DesktopTreeApi, true>

const mocks = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve()),
  on: vi.fn(),
  removeListener: vi.fn(),
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mocks.exposeInMainWorld },
  ipcRenderer: {
    invoke: mocks.invoke,
    on: mocks.on,
    removeListener: mocks.removeListener,
  },
}))

describe('preload bridge', () => {
  it('reports first content without a payload and propagates a rejected notification', async () => {
    const { treeApi } = await import('./index')

    await expect(treeApi.firstContentReady()).resolves.toBeUndefined()

    expect(mocks.invoke).toHaveBeenLastCalledWith('tree:first-content-ready')
    mocks.invoke.mockRejectedValueOnce(new Error('unavailable'))
    await expect(treeApi.firstContentReady()).rejects.toThrow('unavailable')
  })

  it('forwards encoded saves unchanged and retains IPC rejection', async () => {
    const { treeApi } = await import('./index')
    const encoded = '{"version":4}'

    await treeApi.save(encoded)

    expect(mocks.invoke).toHaveBeenLastCalledWith(ipcChannels.save, encoded)
    const failure = new Error('disk unavailable')
    mocks.invoke.mockRejectedValueOnce(failure)

    await expect(treeApi.save(encoded)).rejects.toThrow(/^disk unavailable$/)
  })

  it.each([
    ['a save', (api: DesktopTreeApi) => api.save('{}'), ipcChannels.save, 'Error: save blocked', 'save blocked'],
    [
      'a Claude answer',
      (api: DesktopTreeApi) => api.askAgent('Question', 'parent-1'),
      ipcChannels.askAgent,
      'Not logged in.',
      'Not logged in.',
    ],
    [
      'a preference write',
      (api: DesktopTreeApi) => api.setCommandHistory(['find']),
      ipcChannels.setCommandHistory,
      'Error: history blocked',
      'history blocked',
    ],
    [
      'a typed error',
      (api: DesktopTreeApi) => api.readClipboard(),
      ipcChannels.readClipboard,
      'TypeError: bad payload',
      'TypeError: bad payload',
    ],
  ] as const)(
    'rejects %s with the main-process message, without the Electron IPC prefix',
    async (_, call, channel, remote, shown) => {
      const { treeApi } = await import('./index')
      const wrapped = new Error(`Error invoking remote method '${channel}': ${remote}`)
      mocks.invoke.mockRejectedValueOnce(wrapped)

      const result = call(treeApi)

      await expect(result).rejects.toMatchObject({ message: shown, cause: wrapped })
    },
  )

  it('keeps the wording of the Electron IPC prefix when it is not at the start of a message', async () => {
    const { treeApi } = await import('./index')
    const message = "Claude wrote: Error invoking remote method 'example': Error: inner"
    mocks.invoke.mockRejectedValueOnce(new Error(message))

    await expect(treeApi.askAgent('Question', 'parent-1')).rejects.toThrow(new Error(message))
  })

  it('keeps a rejection that is not an Error unchanged', async () => {
    const { treeApi } = await import('./index')
    mocks.invoke.mockRejectedValueOnce('closed')

    await expect(treeApi.load()).rejects.toBe('closed')
  })

  it.each([
    ['darwin', 'arm64', true],
    ['darwin', 'x64', false],
    ['linux', 'arm64', false],
  ] as const)('exposes OCR only on supported %s/%s', async (platform, arch, supported) => {
    vi.resetModules()
    vi.stubGlobal('process', { ...process, platform, arch })
    try {
      const { treeApi } = await import('./index')
      expect(typeof treeApi.imageToText === 'function').toBe(supported)
      if (supported) {
        mocks.invoke.mockResolvedValueOnce(['text'])
        await expect(treeApi.imageToText!('image')).resolves.toEqual(['text'])
        expect(mocks.invoke).toHaveBeenLastCalledWith(ipcChannels.imageToText, 'image')
      }
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it.each([
    ['darwin', 'arm64', true],
    ['darwin', 'x64', false],
  ] as const)('provides exactly the desktop members as functions on %s/%s', async (platform, arch, ocr) => {
    vi.resetModules()
    vi.stubGlobal('process', { ...process, platform, arch })
    try {
      const { treeApi } = await import('./index')

      const expected = Object.keys(desktopMembers).filter((member) => ocr || member !== 'imageToText')
      expect(Object.keys(treeApi).sort()).toEqual(expected.sort())
      expect(Object.values(treeApi).every((member) => typeof member === 'function')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('exposes the bridge object under the renderer API name', async () => {
    vi.resetModules()
    mocks.exposeInMainWorld.mockClear()
    const { treeApi } = await import('./index')

    expect(mocks.exposeInMainWorld).toHaveBeenCalledExactlyOnceWith('treeApi', treeApi)
  })

  it.each([undefined, null, 'ready', 'failed', 'installing', 0, 100])(
    'delivers the supported update status %j without requiring a version',
    async (status) => {
      const { treeApi } = await import('./index')
      const listener = vi.fn()
      const stop = treeApi.onUpdateCommandsChanged!(listener)
      const handler = mocks.on.mock.lastCall![1]
      const state = {
        'check-for-updates': false,
        'update-app': true,
        ...(status === undefined ? {} : { status }),
      }

      handler({}, state)

      expect(listener).toHaveBeenCalledExactlyOnceWith(state)
      stop()
    },
  )

  it.each(['12.34.56', '1.2.3+ci.123', '1.2.3+' + 'x'.repeat(122)])(
    'delivers the supported update version %s',
    async (version) => {
      const { treeApi } = await import('./index')
      const listener = vi.fn()
      const stop = treeApi.onUpdateCommandsChanged!(listener)
      const handler = mocks.on.mock.lastCall![1]
      const state = { 'check-for-updates': true, 'update-app': false, version }

      handler({}, state)

      expect(listener).toHaveBeenCalledExactlyOnceWith(state)
      stop()
    },
  )

  it('ignores malformed update states without throwing into the renderer', async () => {
    const { treeApi } = await import('./index')
    const listener = vi.fn()
    const stop = treeApi.onUpdateCommandsChanged!(listener)
    const handler = mocks.on.mock.lastCall![1]
    const state = { 'check-for-updates': true, 'update-app': false }
    const invalid = [
      undefined,
      true,
      42,
      'state',
      [],
      { ...state, 'check-for-updates': 'yes' },
      { ...state, version: ['1.2.3'] },
      { ...state, version: 'bad1.2.3' },
      { ...state, version: '1.2.3+bad?' },
      { ...state, version: '1.2.3+' + 'x'.repeat(123) },
    ]

    for (const value of invalid) expect(() => handler({}, value)).not.toThrow()

    expect(listener).not.toHaveBeenCalled()
    stop()
  })

  it('forwards context-menu requests, selected commands and native errors', async () => {
    const { treeApi } = await import('./index')
    const request = {
      x: 12,
      y: 34,
      selectionText: 'selected',
      canCut: true,
      canCopy: true,
      canPaste: false,
      canSelectAll: true,
    }
    mocks.invoke.mockResolvedValueOnce('copy')

    await expect(treeApi.showEditorContextMenu!(request)).resolves.toBe('copy')

    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(ipcChannels.showEditorContextMenu, request)
    const failure = new Error('Native menu unavailable')
    mocks.invoke.mockRejectedValueOnce(failure)
    await expect(treeApi.showEditorContextMenu!(request)).rejects.toThrow(/^Native menu unavailable$/)
  })

  it('validates update lifecycle notifications and removes both listeners', async () => {
    const { treeApi } = await import('./index')
    const requested = vi.fn()
    const finished = vi.fn()
    mocks.on.mockClear()
    const removeRequested = treeApi.onAppUpdateRequested!(requested)
    const removeFinished = treeApi.onAppUpdateFinished!(finished)
    const requestHandler = mocks.on.mock.calls.find(([channel]) => channel === ipcEvents.appUpdateRequested)![1]
    const finishHandler = mocks.on.mock.calls.find(([channel]) => channel === ipcEvents.appUpdateFinished)![1]

    for (const value of ['request-id', null, undefined, false, 1, {}]) requestHandler({}, value)
    for (const value of ['failure', null, undefined, false, 1, {}]) finishHandler({}, value)

    expect(requested.mock.calls).toEqual([['request-id']])
    expect(finished.mock.calls).toEqual([['failure'], [null]])
    removeRequested()
    removeFinished()
    expect(mocks.removeListener).toHaveBeenCalledWith(ipcEvents.appUpdateRequested, requestHandler)
    expect(mocks.removeListener).toHaveBeenCalledWith(ipcEvents.appUpdateFinished, finishHandler)
  })

  it('forwards update command state, execution, errors and validated notifications', async () => {
    const { treeApi } = await import('./index')
    const state = { 'check-for-updates': true, 'update-app': false, status: 42, version: '1.2.4' }
    const commands = { 'check-for-updates': true, 'update-app': false }
    mocks.invoke.mockResolvedValueOnce(state)

    await expect(treeApi.getUpdateCommands!()).resolves.toEqual(state)
    await treeApi.runUpdateCommand!('check-for-updates')
    await treeApi.runUpdateCommand!('download-update', '1.2.4')

    expect(mocks.invoke).toHaveBeenCalledWith('tree:get-update-commands')
    expect(mocks.invoke).toHaveBeenCalledWith('tree:run-update-command', 'check-for-updates')
    expect(mocks.invoke).toHaveBeenCalledWith('tree:run-update-command', 'download-update', '1.2.4')
    mocks.invoke.mockRejectedValueOnce(new Error('unavailable'))
    await expect(treeApi.runUpdateCommand!('update-app')).rejects.toThrow('unavailable')
    const listener = vi.fn()
    const stop = treeApi.onUpdateCommandsChanged!(listener)
    const handler = mocks.on.mock.calls.findLast(([name]) => name === 'tree:update-commands-changed')![1]

    handler({}, null)
    handler({}, { 'check-for-updates': true, 'update-app': 'yes' })
    for (const status of [-1, 101, 0.5, NaN, 'download', {}]) handler({}, { ...state, status })
    for (const version of [1, {}, '', 'invalid', '1.2.3&Quit']) handler({}, { ...state, version })
    handler({}, { ...state, 'download-update': 'yes' })
    const available = { ...state, status: 'available', 'download-update': true }
    const downloadFailed = { ...available, status: 'download-failed' }
    handler({}, available)
    handler({}, downloadFailed)
    handler({}, state)
    handler({}, commands)

    expect(listener.mock.calls).toStrictEqual([[available], [downloadFailed], [state], [commands]])
    stop()
    expect(mocks.removeListener).toHaveBeenCalledWith('tree:update-commands-changed', handler)
  })
  it('forwards About state and propagates errors', async () => {
    const { treeApi } = await import('./index')

    await expect(treeApi.setRendererModalOpen!(true)).resolves.toBeUndefined()

    expect(mocks.invoke).toHaveBeenCalledWith('tree:set-renderer-modal-open', true)
    mocks.invoke.mockRejectedValueOnce(new Error('unavailable'))

    await expect(treeApi.setRendererModalOpen!(false)).rejects.toThrow('unavailable')
  })
  it('subscribes to argument-free About menu requests and releases its listener', async () => {
    const { treeApi } = await import('./index')
    const listener = vi.fn()
    const stop = treeApi.onAboutRequested!(listener)
    const handler = mocks.on.mock.calls.findLast(([channel]) => channel === 'tree:about-requested')![1]

    handler({})
    expect(listener).toHaveBeenCalledExactlyOnceWith()
    handler({}, 'extra')

    expect(listener).toHaveBeenCalledExactlyOnceWith()
    stop()
    expect(mocks.removeListener).toHaveBeenCalledWith('tree:about-requested', handler)
  })
  it('forwards the Claude tool access of the menu and releases its listener', async () => {
    const { treeApi } = await import('./index')
    const listener = vi.fn()
    const stop = treeApi.onAgentToolsRequested!(listener)
    const handler = mocks.on.mock.calls.findLast(([channel]) => channel === 'tree:agent-tools-requested')![1]
    const policy = { allowed: ['ToolSearch'], notOffered: ['mcp__claude_ai_Example__read_item'] }

    handler({}, policy)
    handler({}, { error: 'Claude Code was not found.' })

    expect(listener.mock.calls).toStrictEqual([[policy], [{ error: 'Claude Code was not found.' }]])
    stop()
    expect(mocks.removeListener).toHaveBeenCalledWith('tree:agent-tools-requested', handler)
  })
  it('forwards update acknowledgments and errors', async () => {
    const { treeApi } = await import('./index')
    await treeApi.checkAppUpdate!()
    await treeApi.setAppUpdateBlocked!(true)
    await treeApi.confirmAppUpdate!('id', true)
    expect(mocks.invoke).toHaveBeenCalledWith('tree:check-app-update')
    expect(mocks.invoke).toHaveBeenCalledWith('tree:set-app-update-blocked', true)
    expect(mocks.invoke).toHaveBeenCalledWith('tree:confirm-app-update', 'id', true)
    mocks.invoke.mockRejectedValueOnce(new Error('stale'))
    await expect(treeApi.confirmAppUpdate!('id', false)).rejects.toThrow('stale')
  })
  beforeAll(async () => {
    await import('./index')
  })

  beforeEach(() => {
    mocks.invoke.mockClear()
    mocks.on.mockClear()
    mocks.removeListener.mockClear()
  })

  it('forwards the quit handshake request ID to the main process', async () => {
    const { treeApi } = await import('./index')

    await treeApi.quit('request-1')

    expect(mocks.invoke).toHaveBeenCalledWith(ipcChannels.quit, 'request-1')
  })

  it('forwards emoji-history channels, values and errors', async () => {
    const { treeApi } = await import('./index')
    mocks.invoke.mockResolvedValueOnce(['cat'])

    await expect(treeApi.getEmojiHistory!()).resolves.toEqual(['cat'])
    await treeApi.setEmojiHistory!(['rocket', 'cat'])

    expect(mocks.invoke.mock.calls).toEqual([['tree:get-emoji-history'], ['tree:set-emoji-history', ['rocket', 'cat']]])
    mocks.invoke.mockRejectedValueOnce(new Error('disk failure'))

    await expect(treeApi.setEmojiHistory!(['cat'])).rejects.toThrow('disk failure')
  })

  it('forwards the quit-without-saving request to the main process', async () => {
    const { treeApi } = await import('./index')

    await treeApi.quitWithoutSaving()

    expect(mocks.invoke).toHaveBeenCalledWith(ipcChannels.quitWithoutSaving)
  })

  it('forwards every request channel and argument', async () => {
    const { treeApi } = (await import('./index')) as { treeApi: TreeApi }
    const state = {
      version: 1 as const,
      document: { roots: [{ id: 'root', text: '', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }
    const payload = { text: 'text', html: '<p>text</p>' }
    const bytes = new Uint8Array([1, 2, 3])

    await treeApi.load()
    await treeApi.isNotesRecoveryRequired!()
    await treeApi.save(state)
    await treeApi.readClipboard()

    await treeApi.writeClipboard?.(payload)
    await treeApi.writeClipboardContent?.({ kind: 'text', text: 'plain' })
    await treeApi.writeClipboardContent?.({ kind: 'image', attachmentId: 'attachment-1' })
    await treeApi.writeAttachment('attachment-1', bytes)
    await treeApi.readAttachment('attachment-1')
    await treeApi.readAttachmentDimensions?.(['attachment-1', 'attachment-2'])

    await treeApi.cleanupAttachments(['attachment-1'])
    await treeApi.getAlwaysOnTop()
    await treeApi.setAlwaysOnTop(true)
    await treeApi.getVimEnabled()
    await treeApi.setVimEnabled(true)
    await treeApi.getLineNumbers()
    await treeApi.setLineNumbers(true)
    await treeApi.getNoteSize!()
    await treeApi.setNoteSize!(21)
    await treeApi.getAppearance()
    await treeApi.setAppearance('dark')
    await treeApi.getCommandHistory()
    await treeApi.setCommandHistory(['set-appearance-dark'])
    await treeApi.chooseNotesExportDestination?.()
    await treeApi.startNotesExport?.()
    await treeApi.chooseNotesImportArchive?.()
    await treeApi.prepareNotesImport?.()
    await treeApi.commitNotesImport?.()
    await treeApi.cancelNotesOperation?.()
    await treeApi.takeNotesImportNotice?.()
    await treeApi.showReplacedNotesFolder?.()
    await treeApi.setNotesMenuState?.({ canExport: true, canImport: false, canInstallUpdate: false })

    expect(mocks.invoke.mock.calls).toEqual([
      [ipcChannels.load],
      [ipcChannels.isNotesRecoveryRequired],
      [ipcChannels.save, state],
      [ipcChannels.readClipboard],
      [ipcChannels.writeClipboard, payload],
      [ipcChannels.writeClipboardContent, { kind: 'text', text: 'plain' }],
      [ipcChannels.writeClipboardContent, { kind: 'image', attachmentId: 'attachment-1' }],
      [ipcChannels.writeAttachment, 'attachment-1', bytes],
      [ipcChannels.readAttachment, 'attachment-1'],
      [ipcChannels.readAttachmentDimensions, ['attachment-1', 'attachment-2']],
      [ipcChannels.cleanupAttachments, ['attachment-1']],
      [ipcChannels.getAlwaysOnTop],
      [ipcChannels.setAlwaysOnTop, true],
      [ipcChannels.getVimEnabled],
      [ipcChannels.setVimEnabled, true],
      [ipcChannels.getLineNumbers],
      [ipcChannels.setLineNumbers, true],
      [ipcChannels.getNoteSize],
      [ipcChannels.setNoteSize, 21],
      [ipcChannels.getAppearance],
      [ipcChannels.setAppearance, 'dark'],
      [ipcChannels.getCommandHistory],
      [ipcChannels.setCommandHistory, ['set-appearance-dark']],
      // Notes requests carry no arguments: the main process keeps every path.
      [ipcChannels.chooseNotesExportDestination],
      [ipcChannels.startNotesExport],
      [ipcChannels.chooseNotesImportArchive],
      [ipcChannels.prepareNotesImport],
      [ipcChannels.commitNotesImport],
      [ipcChannels.cancelNotesOperation],
      [ipcChannels.takeNotesImportNotice],
      [ipcChannels.showReplacedNotesFolder],
      [ipcChannels.setNotesMenuState, { canExport: true, canImport: false, canInstallUpdate: false }],
    ])
  })

  it('registers and removes quit event listeners', async () => {
    const { treeApi } = (await import('./index')) as { treeApi: TreeApi }
    const requested = vi.fn()
    const failed = vi.fn()

    const removeRequested = treeApi.onQuitRequested(requested)
    const removeFailed = treeApi.onQuitFailed(failed)
    expect(mocks.on.mock.calls.map(([channel]) => channel)).toEqual(['tree:quit-requested', 'tree:quit-failed'])
    const requestedHandler = mocks.on.mock.calls[0]?.[1] as (event: unknown, requestId: string) => void
    const failedHandler = mocks.on.mock.calls[1]?.[1] as (event: unknown, requestId: string, message: string) => void

    requestedHandler({}, 'request-1')
    failedHandler({}, 'request-1', 'quit failed')
    removeRequested()
    removeFailed()

    expect(requested).toHaveBeenCalledWith('request-1')
    expect(failed).toHaveBeenCalledWith('request-1', 'quit failed')
    await treeApi.cancelQuit!('request-2')
    expect(mocks.invoke).toHaveBeenCalledWith('tree:cancel-quit', 'request-2')
    expect(mocks.removeListener).toHaveBeenCalledWith('tree:quit-requested', requestedHandler)
    expect(mocks.removeListener).toHaveBeenCalledWith('tree:quit-failed', failedHandler)
  })

  it('delivers menu-driven preference changes and removes the listeners', async () => {
    const { treeApi } = (await import('./index')) as { treeApi: TreeApi }
    const alwaysOnTop = vi.fn()
    const vimEnabled = vi.fn()
    mocks.on.mockClear()
    mocks.removeListener.mockClear()

    const removeAlwaysOnTop = treeApi.onAlwaysOnTopChanged?.(alwaysOnTop)
    const removeVimEnabled = treeApi.onVimEnabledChanged?.(vimEnabled)

    expect(mocks.on.mock.calls.map((call) => call[0])).toEqual([
      ipcEvents.alwaysOnTopChanged,
      ipcEvents.vimEnabledChanged,
    ])

    const alwaysOnTopHandler = mocks.on.mock.calls[0]?.[1] as (event: unknown, value: boolean) => void
    const vimEnabledHandler = mocks.on.mock.calls[1]?.[1] as (event: unknown, value: boolean) => void

    alwaysOnTopHandler({}, true)
    vimEnabledHandler({}, false)
    removeAlwaysOnTop?.()
    removeVimEnabled?.()

    expect(alwaysOnTop).toHaveBeenCalledExactlyOnceWith(true)
    expect(vimEnabled).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.removeListener).toHaveBeenCalledWith(ipcEvents.alwaysOnTopChanged, alwaysOnTopHandler)
    expect(mocks.removeListener).toHaveBeenCalledWith(ipcEvents.vimEnabledChanged, vimEnabledHandler)
  })

  it('preserves rejected IPC promises', async () => {
    const { treeApi } = (await import('./index')) as { treeApi: TreeApi }
    mocks.invoke.mockRejectedValueOnce(new Error('save failed'))

    await expect(treeApi.load()).rejects.toThrow('save failed')

    mocks.invoke.mockRejectedValueOnce(new Error('history failed'))

    await expect(treeApi.setCommandHistory(['set-appearance-dark'])).rejects.toThrow('history failed')

    mocks.invoke.mockResolvedValueOnce('dark')

    await expect(treeApi.getAppearance()).resolves.toBe('dark')

    mocks.invoke.mockResolvedValueOnce(21)
    await expect(treeApi.getNoteSize!()).resolves.toBe(21)

    mocks.invoke.mockRejectedValueOnce(new Error('size failed'))
    await expect(treeApi.setNoteSize!(22)).rejects.toThrow('size failed')

    mocks.invoke.mockResolvedValueOnce(['set-appearance-dark'])

    await expect(treeApi.getCommandHistory()).resolves.toEqual(['set-appearance-dark'])

    mocks.invoke.mockRejectedValueOnce(new Error('clipboard failed'))

    await expect(treeApi.writeClipboardContent?.({ kind: 'image', attachmentId: 'picture' })).rejects.toThrow(
      'clipboard failed',
    )
  })

  // @requirement PRODUCT.md §28.1
  it('forwards Claude requests, cancellation and the setting read with their channels, results and errors', async () => {
    const { treeApi } = await import('./index')
    const answer = { text: 'Answer' }
    mocks.invoke.mockResolvedValueOnce(answer)
    mocks.invoke.mockResolvedValueOnce(undefined)
    mocks.invoke.mockResolvedValueOnce(true)

    await expect(treeApi.askAgent!('Question', 'parent-1')).resolves.toBe(answer)
    await expect(treeApi.cancelAgent!('parent-1')).resolves.toBeUndefined()
    await expect(treeApi.getAgentEnabled!()).resolves.toBe(true)

    expect(mocks.invoke.mock.calls).toEqual([
      ['tree:ask-agent', 'Question', 'parent-1'],
      ['tree:cancel-agent', 'parent-1'],
      ['tree:get-agent-enabled'],
    ])
    mocks.invoke.mockRejectedValueOnce(new Error('Claude answers are turned off.'))
    await expect(treeApi.askAgent!('Question', 'parent-1')).rejects.toThrow('Claude answers are turned off.')
  })

  // @requirement PRODUCT.md §28.5
  it('delivers only well-formed Claude progress and removes the exact listener', async () => {
    const { treeApi } = await import('./index')
    const listener = vi.fn()
    const remove = treeApi.onAgentProgress!(listener)
    const handler = mocks.on.mock.calls.findLast(([channel]) => channel === 'tree:agent-progress')![1]

    handler({}, 'parent-1', 'thinking')
    for (const [conversation, activity] of [
      [1, 'thinking'],
      ['parent-1', null],
      [undefined, undefined],
      [{}, 'thinking'],
    ])
      handler({}, conversation, activity)
    remove()

    expect(listener.mock.calls).toEqual([['parent-1', 'thinking']])
    expect(mocks.removeListener).toHaveBeenCalledExactlyOnceWith(ipcEvents.agentProgress, handler)
  })

  // @requirement PRODUCT.md §28
  it('delivers only boolean Claude setting changes and removes the exact listener', async () => {
    const { treeApi } = await import('./index')
    const listener = vi.fn()
    const remove = treeApi.onAgentEnabledChanged!(listener)
    const handler = mocks.on.mock.calls.findLast(([channel]) => channel === 'tree:agent-enabled-changed')![1]

    for (const value of [true, false, 'true', 1, null, undefined]) handler({}, value)
    remove()

    expect(listener.mock.calls).toEqual([[true], [false]])
    expect(mocks.removeListener).toHaveBeenCalledExactlyOnceWith(ipcEvents.agentEnabledChanged, handler)
  })
})

it.each(['dark', 'gray', 'white'])(
  'delivers %s appearance notifications and removes the listener',
  async (appearance) => {
    const { treeApi } = await import('./index')
    const listener = vi.fn()
    mocks.on.mockClear()
    const remove = treeApi.onAppearanceChanged?.(listener)
    const handler = mocks.on.mock.calls[0]?.[1] as (event: unknown, value: string) => void

    expect(mocks.on.mock.calls[0]?.[0]).toBe(ipcEvents.appearanceChanged)

    handler({}, appearance)

    expect(listener).toHaveBeenCalledExactlyOnceWith(appearance)

    remove?.()

    expect(mocks.removeListener).toHaveBeenCalledWith(ipcEvents.appearanceChanged, handler)
  },
)

it('delivers notes progress and removes the listener', async () => {
  const { treeApi } = await import('./index')
  const listener = vi.fn()
  mocks.on.mockClear()

  const remove = treeApi.onNotesProgress?.(listener)

  expect(mocks.on.mock.calls[0]?.[0]).toBe(ipcEvents.notesProgress)
  expect(ipcEvents.notesProgress).toBe('tree:notes-progress')

  const handler = mocks.on.mock.calls[0]?.[1] as (event: unknown, value: unknown) => void

  handler({}, { imagesDone: 2, imageCount: 5 })
  remove?.()

  expect(listener).toHaveBeenCalledExactlyOnceWith({ imagesDone: 2, imageCount: 5 })
  expect(mocks.removeListener).toHaveBeenCalledWith(ipcEvents.notesProgress, handler)
})

// @requirement PRODUCT.md §25.1
it('delivers notes menu commands and preserves menu-state errors', async () => {
  const { treeApi } = await import('./index')
  const listener = vi.fn()
  mocks.on.mockClear()
  const remove = treeApi.onNotesMenuCommand?.(listener)

  expect(ipcEvents.notesMenuCommand).toBe('tree:notes-menu-command')
  expect(mocks.on.mock.calls[0]?.[0]).toBe(ipcEvents.notesMenuCommand)

  const handler = mocks.on.mock.calls[0]?.[1] as (event: unknown, value: string) => void

  handler({}, 'export')
  remove?.()

  expect(listener).toHaveBeenCalledExactlyOnceWith('export')
  expect(mocks.removeListener).toHaveBeenCalledWith(ipcEvents.notesMenuCommand, handler)

  mocks.invoke.mockRejectedValueOnce(new Error('Menu failed'))

  await expect(
    treeApi.setNotesMenuState?.({ canExport: false, canImport: false, canInstallUpdate: false }),
  ).rejects.toThrow('Menu failed')
})

it('validates outline actions, removes the listener and reports the enabled commands', async () => {
  const { treeApi } = await import('./index')
  const listener = vi.fn()
  mocks.on.mockClear()
  mocks.removeListener.mockClear()
  mocks.invoke.mockClear()
  const remove = treeApi.onOutlineCommand(listener)
  const handler = mocks.on.mock.calls[0]?.[1] as (event: unknown, value: unknown) => void

  for (const value of ['pasteBranch', 'undo', 'quit', null, {}, ['delete']]) handler({}, value)
  remove()
  await treeApi.setOutlineMenuState(['undo', 'pasteBranch'])

  expect(mocks.on.mock.calls[0]?.[0]).toBe('tree:outline-command')
  expect(listener.mock.calls).toEqual([['pasteBranch'], ['undo']])
  expect(mocks.removeListener).toHaveBeenCalledExactlyOnceWith(ipcEvents.outlineCommand, handler)
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('tree:set-outline-menu-state', ['undo', 'pasteBranch'])
  mocks.invoke.mockRejectedValueOnce(new Error('Menu failed'))
  await expect(treeApi.setOutlineMenuState([])).rejects.toThrow('Menu failed')
})

// @requirement PRODUCT.md §20.14
it('delivers the Search menu command without its payload and disposes the listener', async () => {
  const { treeApi } = await import('./index')
  const listener = vi.fn()
  mocks.on.mockClear()
  mocks.removeListener.mockClear()
  const remove = treeApi.onSearchMenuCommand?.(listener)
  const handler = mocks.on.mock.calls[0]?.[1] as (event: unknown, value?: unknown) => void

  handler({})
  handler({}, 'unexpected')

  expect(mocks.on.mock.calls[0]?.[0]).toBe('tree:search-menu-command')
  expect(listener.mock.calls).toEqual([[], []])

  remove?.()

  expect(mocks.removeListener).toHaveBeenCalledExactlyOnceWith(ipcEvents.searchMenuCommand, handler)
})

// @requirement PRODUCT.md §27.4
it('delivers only supported workspace menu commands, removes the exact listener and forwards the menu state', async () => {
  const { treeApi } = await import('./index')
  const listener = vi.fn()
  mocks.on.mockClear()
  mocks.removeListener.mockClear()
  mocks.invoke.mockClear()
  const remove = treeApi.onWorkspaceMenuCommand?.(listener)
  const handler = mocks.on.mock.calls[0]?.[1] as (event: unknown, value: unknown) => void

  for (const value of [
    'new-tab',
    'close-tab',
    'previous-tab',
    'next-tab',
    'toggle-sidebar',
    'focus-previous-pane',
    'focus-next-pane',
    'focus-pane',
    'tree',
    '',
    null,
    {},
    ['toggle-sidebar'],
  ])
    handler({}, value)
  remove?.()
  const state = { available: true, hasSidebar: true, sidebarHidden: false, paneFocusable: true }
  await treeApi.setWorkspaceMenuState(state)

  expect(mocks.on.mock.calls[0]?.[0]).toBe('tree:workspace-menu-command')
  expect(listener.mock.calls).toEqual([['toggle-sidebar'], ['focus-previous-pane'], ['focus-next-pane']])
  expect(mocks.removeListener).toHaveBeenCalledExactlyOnceWith(ipcEvents.workspaceMenuCommand, handler)
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('tree:set-workspace-menu-state', state)
})
