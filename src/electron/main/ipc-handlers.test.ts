import { describe, expect, it, vi } from 'vitest'
import { ipcChannels, ipcEvents, outlineCommands, type AgentAnswer } from '../../shared/ipc'
import type { FileServices } from '../../infrastructure/main/file-services'
import type { NativeClipboard } from '../../infrastructure/main/clipboard'
import { registerIpcHandlers, type IpcHandlerDependencies, type IpcInvokeEvent } from './ipc-handlers'
import { MAX_ATTACHMENT_SIZE_BATCH, MAX_CONTEXT_MENU_SELECTION_CODE_POINTS } from './ipc-security'
import { decodePngWithZlib, onePixelPng, pngIhdr, pngWith } from './png-test-utils'
import emojiCatalog from '../../domain/emoji-catalog.json'
import * as emoji from '../../domain/emoji-completion'
import { EventEmitter } from 'node:events'

const rendererUrl = 'app://tree/index.html'
const validState = {
  version: 1,
  document: { roots: [{ id: 'root', text: '', children: [] }] },
  location: { currentParentId: null, selectedNodeId: 'root' },
}

function createHarness(configure?: (dependencies: IpcHandlerDependencies) => void) {
  const setRendererModalOpen = vi.fn()
  const handlers = new Map<string, (event: IpcInvokeEvent, ...args: unknown[]) => unknown>()
  const ipcMain = {
    handle: (channel: string, listener: (event: IpcInvokeEvent, ...args: unknown[]) => unknown) =>
      handlers.set(channel, listener),
  }
  const fileServices: FileServices = {
    isNotesRecoveryRequired: vi.fn(() => false),
    load: vi.fn(async () => null),
    save: vi.fn(async () => 'written' as const),
    writeAttachment: vi.fn(async () => 'written' as const),
    readAttachment: vi.fn(async () => null),
    readAttachmentDimensions: vi.fn(async () => []),
    cleanupAttachments: vi.fn(async () => undefined),
  }
  const nativeClipboard = {
    read: vi.fn<NativeClipboard['read']>(async () => []),
    readText: vi.fn(async () => ''),
    writePlainText: vi.fn<(text: string) => Promise<void>>(async () => undefined),
    writeImage: vi.fn<(png: Uint8Array) => Promise<void>>(async () => undefined),
    writeRichText: vi.fn<(text: string, html: string) => Promise<void>>(async () => undefined),
  }
  const quitHandshake = { request: vi.fn(), confirm: vi.fn(() => true), cancel: vi.fn(), force: vi.fn() }
  const onQuitConfirmed = vi.fn()
  const showEditorContextMenu = vi.fn(async () => 'copy' as const)
  const getAlwaysOnTop = vi.fn(() => false)
  const setAlwaysOnTop = vi.fn()
  const getVimEnabled = vi.fn(() => true)
  const setVimEnabled = vi.fn()
  const getLineNumbers = vi.fn(() => false)
  const setLineNumbers = vi.fn()
  const getNoteSize = vi.fn(() => 19)
  const setNoteSize = vi.fn()
  const decodePng = vi.fn(decodePngWithZlib)
  const getAppearance = vi.fn(() => 'system' as const)
  const setAppearance = vi.fn()
  const getCommandHistory = vi.fn(() => ['set-appearance-dark'])
  const setCommandHistory = vi.fn()
  const getEmojiHistory = vi.fn(async () => ['cat'])
  const setEmojiHistory = vi.fn<(names: readonly string[]) => Promise<void>>(async () => undefined)
  const notesArchive = {
    chooseExportDestination: vi.fn(async () => ({ ok: true as const, fileName: 'Tree Notes 2026-10-23.zip' })),
    startExport: vi.fn(async () => ({
      ok: true as const,
      fileName: 'Tree Notes 2026-10-23.zip',
      summary: { imageCount: 1, missingImageCount: 0, archiveBytes: 10 },
    })),
    chooseImportArchive: vi.fn(async () => ({ ok: false as const, canceled: true as const })),
    prepareImport: vi.fn(async () => ({ ok: false as const, message: 'The archive is encrypted.' })),
    commitImport: vi.fn(async () => ({ ok: true as const })),
    cancel: vi.fn(async () => undefined),
    takeImportNotice: vi.fn(() => ({ fileName: 'a.zip', replacedFolder: '~/Library/Application Support/Tree/x' })),
    showReplacedFolder: vi.fn(),
    shutdown: vi.fn(() => null),
  }
  const setNotesMenuState = vi.fn()
  const setWorkspaceMenuState = vi.fn()
  const setOutlineMenuState = vi.fn()
  const setAppUpdateBlocked = vi.fn()
  const getUpdateCommands = vi.fn<NonNullable<IpcHandlerDependencies['getUpdateCommands']>>(() => ({
    'check-for-updates': true,
    'update-app': false,
  }))
  const runUpdateCommand = vi.fn()
  const appUpdates = { check: vi.fn(async () => undefined), confirm: vi.fn(), isApplying: vi.fn(() => false) }
  const dependencies: IpcHandlerDependencies = {
    firstContentReady: vi.fn(),
    getUpdateCommands,
    runUpdateCommand,
    setRendererModalOpen,
    setAppUpdateBlocked,
    appUpdates,
    getEmojiHistory,
    setEmojiHistory,
    getAppearance,
    setAppearance,
    getCommandHistory,
    setCommandHistory,
    ipcMain,
    rendererUrl,
    fileServices,
    nativeClipboard,
    quitHandshake,
    decodePng,
    onQuitConfirmed,
    showEditorContextMenu,
    getAlwaysOnTop,
    setAlwaysOnTop,
    getVimEnabled,
    setVimEnabled,
    getLineNumbers,
    setLineNumbers,
    getNoteSize,
    setNoteSize,
    notesArchive,
    setNotesMenuState,
    setWorkspaceMenuState,
    setOutlineMenuState,
  }
  configure?.(dependencies)
  registerIpcHandlers(dependencies)
  return {
    getUpdateCommands,
    runUpdateCommand,
    setRendererModalOpen,
    setAppUpdateBlocked,
    appUpdates,
    getEmojiHistory,
    setEmojiHistory,
    setNotesMenuState,
    setWorkspaceMenuState,
    setOutlineMenuState,
    notesArchive,
    getAppearance,
    setAppearance,
    getCommandHistory,
    setCommandHistory,
    handlers,
    fileServices,
    nativeClipboard,
    quitHandshake,
    onQuitConfirmed,
    decodePng,
    showEditorContextMenu,
    getAlwaysOnTop,
    setAlwaysOnTop,
    getVimEnabled,
    setVimEnabled,
    getLineNumbers,
    setLineNumbers,
    getNoteSize,
    setNoteSize,
  }
}

describe('main IPC handlers', () => {
  it('accepts first content only from the trusted main frame without arguments', () => {
    const ready = vi.fn()
    const { handlers } = createHarness((deps) => {
      deps.firstContentReady = ready
    })
    const notify = handlers.get('tree:first-content-ready')!
    const senderFrame = { url: rendererUrl }
    const sender = { mainFrame: senderFrame } as NonNullable<IpcInvokeEvent['sender']>

    expect(() => notify({ senderFrame: { url: 'about:blank' }, sender })).toThrow('Untrusted')
    expect(() => notify({ senderFrame, sender }, true)).toThrow('no arguments')
    expect(() => notify({ senderFrame: { ...senderFrame }, sender })).toThrow('main frame')
    expect(() => notify({ senderFrame })).toThrow('main frame')
    expect(ready).not.toHaveBeenCalled()

    expect(notify({ senderFrame, sender })).toBeUndefined()
    expect(ready).toHaveBeenCalledExactlyOnceWith(sender)
  })

  it('rejects an overlong update acknowledgment before forwarding it', () => {
    const f = createHarness()
    const event = { senderFrame: { url: rendererUrl } }

    expect(() => f.handlers.get(ipcChannels.confirmAppUpdate)!(event, 'a'.repeat(101), true)).toThrow(
      'Invalid update acknowledgment.',
    )
    expect(f.appUpdates.confirm).not.toHaveBeenCalled()
  })

  it('validates image-to-text requests before reading an attachment and forwards native results', async () => {
    const recognize = vi.fn(async (read: () => Promise<Uint8Array | null>) => {
      await read()
      return ['Recognized paragraph']
    })
    const { handlers, fileServices } = createHarness((dependencies) => {
      dependencies.imageToText = { recognize, cancel: vi.fn() }
    })
    const invoke = handlers.get(ipcChannels.imageToText)!
    const event = { senderFrame: { url: rendererUrl } }

    await expect(invoke({ senderFrame: { url: 'https://untrusted.test/' } }, 'image')).rejects.toThrow('Untrusted')
    await expect(invoke(event, '../escape')).rejects.toThrow()
    await expect(invoke(event, 'image', 'extra')).rejects.toThrow()

    expect(recognize).not.toHaveBeenCalled()
    expect(fileServices.readAttachment).not.toHaveBeenCalled()

    await expect(invoke(event, 'image')).resolves.toEqual(['Recognized paragraph'])

    expect(fileServices.readAttachment).toHaveBeenCalledWith('image')
  })
  it.each(['destroyed', 'render-process-gone', 'did-start-loading'])(
    'cancels OCR on %s and retires listeners',
    async (eventName) => {
      const sender = new EventEmitter()
      let finish!: (text: string[]) => void
      const cancel = vi.fn()
      const { handlers } = createHarness((dependencies) => {
        dependencies.imageToText = {
          cancel,
          recognize: () =>
            new Promise((done) => {
              finish = done
            }),
        }
      })
      const pending = handlers.get(ipcChannels.imageToText)!(
        {
          senderFrame: { url: rendererUrl },
          sender: sender as unknown as NonNullable<IpcInvokeEvent['sender']>,
        },
        'image',
      )

      sender.emit(eventName)
      finish(['text'])
      await pending

      expect(cancel).toHaveBeenCalledOnce()
      expect(sender.eventNames()).toEqual([])
    },
  )

  it('reports unsupported OCR without reading an image', async () => {
    const { handlers, fileServices } = createHarness()

    await expect(
      handlers.get(ipcChannels.imageToText)!({ senderFrame: { url: rendererUrl } }, 'image'),
    ).rejects.toThrow('unavailable')
    expect(fileServices.readAttachment).not.toHaveBeenCalled()
  })

  it('keeps optional platform capabilities unavailable when their ports are absent', async () => {
    const { handlers, runUpdateCommand, showEditorContextMenu } = createHarness((dependencies) => {
      delete dependencies.getUpdateCommands
      delete dependencies.appUpdates
      delete dependencies.setRendererModalOpen
      delete dependencies.setAppUpdateBlocked
      delete dependencies.getEmojiHistory
      delete dependencies.setEmojiHistory
      delete dependencies.showEditorContextMenu
    })
    const event = { senderFrame: { url: rendererUrl } }

    expect(handlers.get(ipcChannels.getUpdateCommands)!(event)).toEqual({
      'check-for-updates': false,
      'update-app': false,
    })
    expect(handlers.get(ipcChannels.getEmojiHistory)!(event)).toEqual([])
    expect(handlers.get(ipcChannels.checkAppUpdate)!(event)).toBeUndefined()
    expect(handlers.get(ipcChannels.confirmAppUpdate)!(event, 'id', true)).toBeUndefined()
    expect(handlers.get(ipcChannels.setRendererModalOpen)!(event, true)).toBeUndefined()
    expect(handlers.get(ipcChannels.setAppUpdateBlocked)!(event, false)).toBeUndefined()
    expect(handlers.get(ipcChannels.setEmojiHistory)!(event, ['cat'])).toBeUndefined()
    expect(handlers.get(ipcChannels.runUpdateCommand)!(event, 'check-for-updates')).toBeUndefined()
    expect(handlers.get(ipcChannels.showEditorContextMenu)!(event)).toBeNull()
    await expect(handlers.get(ipcChannels.chooseNotesExportDestination)!(event)).resolves.toMatchObject({ ok: true })

    expect(runUpdateCommand).not.toHaveBeenCalled()
    expect(showEditorContextMenu).not.toHaveBeenCalled()
  })

  it('allows notes commands when the update adapter has no applying-state observer', async () => {
    const { handlers, notesArchive } = createHarness((dependencies) => {
      delete dependencies.appUpdates!.isApplying
    })

    await handlers.get(ipcChannels.chooseNotesExportDestination)!({ senderFrame: { url: rendererUrl } })

    expect(notesArchive.chooseExportDestination).toHaveBeenCalledExactlyOnceWith()
  })

  it('ignores an enabled update command when no command runner is installed', () => {
    const { handlers } = createHarness((dependencies) => {
      delete dependencies.runUpdateCommand
    })

    expect(
      handlers.get(ipcChannels.runUpdateCommand)!({ senderFrame: { url: rendererUrl } }, 'check-for-updates'),
    ).toBeUndefined()
  })

  it('does not dispatch a context menu without its sender or native adapter', () => {
    const withAdapter = createHarness()
    const withoutAdapter = createHarness((dependencies) => {
      delete dependencies.showEditorContextMenu
    })
    const sender = {} as NonNullable<IpcInvokeEvent['sender']>
    const event = { senderFrame: { url: rendererUrl }, sender }

    expect(withAdapter.handlers.get(ipcChannels.showEditorContextMenu)!({ senderFrame: event.senderFrame })).toBeNull()
    expect(withoutAdapter.handlers.get(ipcChannels.showEditorContextMenu)!(event)).toBeNull()

    expect(withAdapter.showEditorContextMenu).not.toHaveBeenCalled()
    expect(withoutAdapter.showEditorContextMenu).not.toHaveBeenCalled()
  })

  it('rejects a nonboolean import availability before publishing menu state', () => {
    const { handlers, setNotesMenuState } = createHarness()

    expect(() =>
      handlers.get(ipcChannels.setNotesMenuState)!(
        { senderFrame: { url: rendererUrl } },
        { canExport: true, canImport: 1 },
      ),
    ).toThrow('Invalid notes menu state.')
    expect(setNotesMenuState).not.toHaveBeenCalled()
  })

  it('validates line number preferences before reading or writing and propagates save failures', () => {
    const { handlers, getLineNumbers, setLineNumbers } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const get = handlers.get(ipcChannels.getLineNumbers)!
    const set = handlers.get(ipcChannels.setLineNumbers)!

    expect(get(event)).toBe(false)
    set(event, true)

    expect(getLineNumbers).toHaveBeenCalledOnce()
    expect(setLineNumbers).toHaveBeenCalledExactlyOnceWith(true)
    expect(() => set(event, 'true')).toThrow('Invalid line numbers setting.')
    expect(() => set(event, true, 'extra')).toThrow()
    expect(() => get(event, 'extra')).toThrow()
    expect(() => set({ senderFrame: { url: 'https://example.com' } }, true)).toThrow('Untrusted')
    expect(setLineNumbers).toHaveBeenCalledOnce()

    setLineNumbers.mockImplementation(() => {
      throw new Error('Disk full')
    })

    expect(() => set(event, false)).toThrow('Disk full')
  })

  it('validates the caller, arguments and pixel range before accessing the note size', () => {
    const { handlers, getNoteSize, setNoteSize } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const untrusted = { senderFrame: { url: 'https://example.com' } }
    const get = handlers.get('tree:get-note-size')!
    const set = handlers.get('tree:set-note-size')!

    expect(() => get(untrusted)).toThrow('Untrusted')
    expect(() => set(untrusted, 20)).toThrow('Untrusted')
    expect(() => get(event, 20)).toThrow()
    expect(() => set(event, 20, 'extra')).toThrow()
    for (const value of [undefined, '20', 9, 33, 10.5, NaN, Infinity]) {
      expect(() => set(event, value)).toThrow('Invalid note size.')
    }
    expect(getNoteSize).not.toHaveBeenCalled()
    expect(setNoteSize).not.toHaveBeenCalled()

    expect(get(event)).toBe(19)
    set(event, 20)
    expect(setNoteSize).toHaveBeenCalledExactlyOnceWith(20)
  })

  it('cancels only a named quit request from the trusted renderer', () => {
    const { handlers, quitHandshake } = createHarness()
    const cancel = handlers.get(ipcChannels.cancelQuit)!
    const event = { senderFrame: { url: rendererUrl } }

    expect(() => cancel(event, null)).toThrow('Invalid quit request.')
    expect(() => cancel(event, 'id', 1)).toThrow()
    expect(() => cancel({ senderFrame: { url: 'about:blank' } }, 'id')).toThrow()
    cancel(event, 'id')

    expect(quitHandshake.cancel).toHaveBeenCalledExactlyOnceWith('id')
  })

  it.each([null, 0, {}, 'stale-request'])(
    'rejects invalid quit acknowledgment %j without beginning or confirming a quit',
    (id) => {
      const { handlers, quitHandshake, onQuitConfirmed } = createHarness()
      quitHandshake.confirm.mockReturnValue(false)
      const event = { senderFrame: { url: rendererUrl } }

      expect(() => handlers.get(ipcChannels.quit)!(event, id)).toThrow('Invalid quit request.')

      expect(quitHandshake.request).not.toHaveBeenCalled()
      expect(onQuitConfirmed).not.toHaveBeenCalled()
      expect(quitHandshake.confirm).toHaveBeenCalledTimes(typeof id === 'string' ? 1 : 0)
    },
  )

  it('accepts one hundred distinct emoji names but refuses a larger valid history', async () => {
    const { handlers, setEmojiHistory } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const names = Object.keys(emojiCatalog).slice(0, 101)

    await handlers.get(ipcChannels.setEmojiHistory)!(event, names.slice(0, 100))

    expect(setEmojiHistory).toHaveBeenCalledExactlyOnceWith(names.slice(0, 100))
    expect(() => handlers.get(ipcChannels.setEmojiHistory)!(event, names)).toThrow('Invalid emoji history.')
    expect(setEmojiHistory).toHaveBeenCalledOnce()
  })

  it('blocks notes operations during update application while allowing cancellation and a later retry', async () => {
    const { handlers, appUpdates, notesArchive } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const channels = [
      ipcChannels.chooseNotesExportDestination,
      ipcChannels.startNotesExport,
      ipcChannels.chooseNotesImportArchive,
      ipcChannels.prepareNotesImport,
      ipcChannels.commitNotesImport,
      ipcChannels.takeNotesImportNotice,
      ipcChannels.showReplacedNotesFolder,
    ]
    appUpdates.isApplying.mockReturnValue(true)

    for (const channel of channels)
      expect(() => handlers.get(channel)!(event)).toThrow('Wait for the app update to finish.')

    for (const method of Object.values(notesArchive)) expect(method).not.toHaveBeenCalled()

    await handlers.get(ipcChannels.cancelNotesOperation)!(event)

    expect(notesArchive.cancel).toHaveBeenCalledExactlyOnceWith()

    appUpdates.isApplying.mockReturnValue(false)
    await handlers.get(ipcChannels.chooseNotesExportDestination)!(event)

    expect(notesArchive.chooseExportDestination).toHaveBeenCalledExactlyOnceWith()
  })

  it('accepts the maximum update acknowledgment ID and rejects malformed acknowledgments before forwarding', () => {
    const { handlers, appUpdates } = createHarness()
    const confirm = handlers.get(ipcChannels.confirmAppUpdate)!
    const event = { senderFrame: { url: rendererUrl } }
    const id = 'u'.repeat(100)

    confirm(event, id, false)

    expect(appUpdates.confirm).toHaveBeenCalledExactlyOnceWith(id, false)

    for (const args of [
      [null, true],
      ['u'.repeat(101), true],
      ['id', undefined],
    ])
      expect(() => confirm(event, ...args)).toThrow('Invalid update acknowledgment.')
    expect(() => confirm(event, 'id', true, 'extra')).toThrow('This request takes no arguments.')

    expect(appUpdates.confirm).toHaveBeenCalledTimes(1)
  })

  it('preserves the maximum command history', () => {
    const { handlers, setCommandHistory } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const commands = Array.from({ length: 100 }, (_, i) => `${i}`.padEnd(100, 'x'))

    handlers.get(ipcChannels.setCommandHistory)!(event, commands)

    expect(setCommandHistory).toHaveBeenCalledExactlyOnceWith(commands)
  })

  it('validates update commands and rechecks availability before executing', () => {
    const { handlers, getUpdateCommands, runUpdateCommand } = createHarness()
    const get = handlers.get('tree:get-update-commands')!
    const run = handlers.get('tree:run-update-command')!
    const event = { senderFrame: { url: rendererUrl } }

    expect(get(event)).toEqual({ 'check-for-updates': true, 'update-app': false })
    run(event, 'update-app')
    expect(runUpdateCommand).not.toHaveBeenCalled()
    run(event, 'check-for-updates')
    expect(runUpdateCommand).toHaveBeenCalledExactlyOnceWith('check-for-updates')
    getUpdateCommands.mockReturnValue({
      'check-for-updates': false,
      'update-app': false,
      'download-update': true,
      version: '1.2.5',
    })
    run(event, 'download-update', '1.2.4')
    run(event, 'download-update')
    expect(runUpdateCommand).toHaveBeenCalledTimes(1)
    run(event, 'download-update', '1.2.5')
    expect(runUpdateCommand).toHaveBeenLastCalledWith('download-update')
    getUpdateCommands.mockReturnValue({ 'check-for-updates': false, 'update-app': true, version: '1.2.5' })
    run(event, 'download-update', '1.2.5')
    run(event, 'update-app', '1.2.4')
    expect(runUpdateCommand).toHaveBeenCalledTimes(2)
    run(event, 'update-app', '1.2.5')
    expect(runUpdateCommand).toHaveBeenLastCalledWith('update-app')

    expect(() => get(event, true)).toThrow()
    expect(() => get({})).toThrow('Untrusted')
    expect(() => run({}, 'update-app')).toThrow('Untrusted')
    expect(() => run(event, 'quit')).toThrow('Invalid update command')
    runUpdateCommand.mockImplementationOnce(() => {
      throw new Error('unavailable')
    })
    expect(() => run(event, 'update-app', '1.2.5')).toThrow('unavailable')
  })

  it('requires one valid version for a package action and no version for a check', () => {
    const { handlers, getUpdateCommands, runUpdateCommand } = createHarness()
    const run = handlers.get(ipcChannels.runUpdateCommand)!
    const event = { senderFrame: { url: rendererUrl } }
    getUpdateCommands.mockReturnValue({
      'check-for-updates': true,
      'update-app': false,
      'download-update': true,
      version: '1.2.5',
    })

    expect(() => run(event, 'check-for-updates', '1.2.5')).toThrow('This request takes no arguments.')
    expect(() => run(event, 'download-update', '1.2.5', 'extra')).toThrow('This request takes no arguments.')
    expect(() => run(event, 'download-update', 'invalid')).toThrow('Invalid update version.')
    expect(() => run(event, 'update-app', true)).toThrow('Invalid update version.')
    run(event, 'check-for-updates')

    expect(runUpdateCommand).toHaveBeenCalledExactlyOnceWith('check-for-updates')
  })

  it('accepts only trusted boolean About state and propagates errors', () => {
    const { handlers, setRendererModalOpen } = createHarness()
    const show = handlers.get('tree:set-renderer-modal-open')!
    const event = { senderFrame: { url: rendererUrl } }

    expect(show(event, true)).toBeUndefined()
    expect(setRendererModalOpen).toHaveBeenCalledWith(true)
    show(event, false)
    expect(setRendererModalOpen).toHaveBeenLastCalledWith(false)

    expect(() => show(event, 'extra')).toThrow('Invalid renderer modal state.')
    expect(() => show(event)).toThrow()
    expect(() => show(event, true, 'extra')).toThrow()
    expect(() => show({ senderFrame: { url: 'https://example.com' } }, true)).toThrow()
    setRendererModalOpen.mockImplementationOnce(() => {
      throw new Error('unavailable')
    })
    expect(() => show(event, true)).toThrow('unavailable')
  })
  it('accepts only trusted boolean update availability and forwards errors', () => {
    const { handlers, setAppUpdateBlocked } = createHarness()
    const set = handlers.get(ipcChannels.setAppUpdateBlocked)!
    const event = { senderFrame: { url: rendererUrl } }
    set(event, true)
    expect(setAppUpdateBlocked).toHaveBeenCalledWith(true)
    expect(() => set(event, 'true')).toThrow('Invalid update availability.')
    expect(() => set(event, true, 'extra')).toThrow()
    expect(() => set({ senderFrame: { url: 'https://example.com' } }, true)).toThrow()
    setAppUpdateBlocked.mockImplementationOnce(() => {
      throw new Error('failed')
    })
    expect(() => set(event, false)).toThrow('failed')
  })
  it('validates update requests and propagates errors without accepting renderer URLs', async () => {
    const { handlers, appUpdates } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const check = handlers.get(ipcChannels.checkAppUpdate)!
    const confirm = handlers.get(ipcChannels.confirmAppUpdate)!
    await check(event)
    expect(appUpdates.check).toHaveBeenCalledWith('online')
    confirm(event, 'id', true)
    expect(appUpdates.confirm).toHaveBeenCalledWith('id', true)
    expect(() => check(event, 'https://example.com')).toThrow()
    expect(() => confirm(event, 'id', 'true')).toThrow()
    expect(() => confirm({ senderFrame: { url: 'https://example.com' } }, 'id', true)).toThrow()
    appUpdates.check.mockRejectedValueOnce(new Error('update failure'))
    await expect(check(event)).rejects.toThrow('update failure')
  })
  it('validates emoji history before storage and preserves read/write failures', async () => {
    const { handlers, getEmojiHistory, setEmojiHistory } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const get = handlers.get(ipcChannels.getEmojiHistory)!
    const set = handlers.get(ipcChannels.setEmojiHistory)!

    await expect(get(event)).resolves.toEqual(['cat'])
    await set(event, ['rocket', 'cat'])

    expect(setEmojiHistory).toHaveBeenCalledExactlyOnceWith(['rocket', 'cat'])
    for (const invalid of [null, [null], ['unknown'], ['cat', 'cat'], Array(101).fill('cat'), ['__proto__']])
      expect(() => set(event, invalid)).toThrow('Invalid emoji history')
    expect(() => get(event, 'extra')).toThrow()
    expect(() => set(event, [], 'extra')).toThrow()
    expect(() => get({ senderFrame: { url: 'https://untrusted.example' } })).toThrow('Untrusted')
    expect(() => set({ senderFrame: { url: 'https://untrusted.example' } }, ['cat'])).toThrow('Untrusted')

    getEmojiHistory.mockRejectedValueOnce(new Error('read failure'))
    setEmojiHistory.mockRejectedValueOnce(new Error('write failure'))

    await expect(get(event)).rejects.toThrow('read failure')
    await expect(set(event, ['cat'])).rejects.toThrow('write failure')
  })

  it('rejects an oversized emoji history before normalizing its entries', () => {
    const { handlers, setEmojiHistory } = createHarness()
    const set = handlers.get(ipcChannels.setEmojiHistory)!
    const event = { senderFrame: { url: rendererUrl } }
    const normalize = vi.spyOn(emoji, 'normalizeEmojiHistory')

    try {
      expect(() => set(event, Array(emoji.EMOJI_HISTORY_LIMIT + 1).fill('cat'))).toThrow('Invalid emoji history')
      expect(normalize).not.toHaveBeenCalled()
      expect(setEmojiHistory).not.toHaveBeenCalled()
    } finally {
      normalize.mockRestore()
    }
  })

  it('propagates oversized clipboard image errors without reading bytes or writing attachments', async () => {
    const { handlers, nativeClipboard, fileServices } = createHarness()
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(1))
    nativeClipboard.read.mockResolvedValue([
      { types: ['image/png'], getType: async () => ({ size: 25 * 1024 * 1024 + 1, arrayBuffer }) },
    ])

    expect(ipcChannels.readClipboard).toBe('tree:read-clipboard')
    await expect(handlers.get(ipcChannels.readClipboard)!({ senderFrame: { url: rendererUrl } })).rejects.toThrow(
      'Clipboard image is too large (maximum 25 MiB).',
    )
    expect(arrayBuffer).not.toHaveBeenCalled()
    expect(nativeClipboard.readText).not.toHaveBeenCalled()
    expect(fileServices.writeAttachment).not.toHaveBeenCalled()
  })

  it('validates appearance and bounded history before invoking preferences and propagates failures', () => {
    const harness = createHarness()
    const { handlers, setAppearance, setCommandHistory } = harness
    const event = { senderFrame: { url: rendererUrl } }

    expect(handlers.get(ipcChannels.getAppearance)!(event)).toBe('system')
    expect(handlers.get(ipcChannels.getCommandHistory)!(event)).toEqual(['set-appearance-dark'])

    for (const value of ['system', 'light', 'dark', 'gray', 'white']) {
      handlers.get(ipcChannels.setAppearance)!(event, value)
    }

    expect(setAppearance.mock.calls).toEqual([['system'], ['light'], ['dark'], ['gray'], ['white']])
    for (const value of [null, true, 'auto', {}])
      expect(() => handlers.get(ipcChannels.setAppearance)!(event, value)).toThrow('Invalid appearance')

    handlers.get(ipcChannels.setCommandHistory)!(event, ['set-appearance-dark'])

    expect(setCommandHistory).toHaveBeenCalledExactlyOnceWith(['set-appearance-dark'])
    for (const value of [null, {}, [1], ['a'.repeat(101)], Array(101).fill('set-appearance-dark')])
      expect(() => handlers.get(ipcChannels.setCommandHistory)!(event, value)).toThrow('Invalid command history')
    expect(setCommandHistory).toHaveBeenCalledTimes(1)

    setCommandHistory.mockImplementationOnce(() => {
      throw new Error('disk full')
    })

    expect(() => handlers.get(ipcChannels.setCommandHistory)!(event, [])).toThrow('disk full')

    setAppearance.mockImplementationOnce(() => {
      throw new Error('appearance failed')
    })

    expect(() => handlers.get(ipcChannels.setAppearance)!(event, 'light')).toThrow('appearance failed')
  })
  it('writes plain text and validated attachment bytes through the content channel', async () => {
    const { handlers, fileServices, nativeClipboard, decodePng } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }

    expect(ipcChannels.writeClipboardContent).toBe('tree:write-clipboard-content')

    const write = handlers.get(ipcChannels.writeClipboardContent)!

    await expect(write(event, { kind: 'text', text: 'https://example.com' })).resolves.toBeUndefined()
    expect(nativeClipboard.writePlainText).toHaveBeenCalledWith('https://example.com')

    vi.mocked(fileServices.readAttachment).mockResolvedValue(onePixelPng)

    await expect(write(event, { kind: 'image', attachmentId: 'image-1' })).resolves.toBeUndefined()
    expect(fileServices.readAttachment).toHaveBeenCalledWith('image-1')
    expect(decodePng).toHaveBeenCalledWith(onePixelPng)
    expect(nativeClipboard.writeImage).toHaveBeenCalledWith(onePixelPng)
  })

  it('rejects invalid content before native copying or attachment access', async () => {
    const { handlers, fileServices, nativeClipboard } = createHarness()
    const write = handlers.get(ipcChannels.writeClipboardContent)!
    const event = { senderFrame: { url: rendererUrl } }

    for (const payload of [
      null,
      { kind: 'text', text: 12 },
      { kind: 'other' },
      { kind: 'image', attachmentId: '../escape' },
    ])
      expect(() => write(event, payload)).toThrow()
    expect(fileServices.readAttachment).not.toHaveBeenCalled()
    expect(nativeClipboard.writePlainText).not.toHaveBeenCalled()
    expect(nativeClipboard.writeImage).not.toHaveBeenCalled()
  })

  it('propagates attachment and native failures and allows a later copy to succeed', async () => {
    const { handlers, fileServices, nativeClipboard } = createHarness()
    const write = handlers.get(ipcChannels.writeClipboardContent)!
    const event = { senderFrame: { url: rendererUrl } }

    await expect(write(event, { kind: 'image', attachmentId: 'missing' })).rejects.toThrow('attachment is missing')

    vi.mocked(fileServices.readAttachment).mockRejectedValueOnce(new Error('attachment read failed'))

    await expect(write(event, { kind: 'image', attachmentId: 'bad' })).rejects.toThrow('attachment read failed')

    vi.mocked(fileServices.readAttachment).mockResolvedValueOnce(new Uint8Array([1, 2]))

    await expect(write(event, { kind: 'image', attachmentId: 'corrupt' })).rejects.toThrow('PNG')
    expect(nativeClipboard.writeImage).not.toHaveBeenCalled()

    nativeClipboard.writePlainText.mockRejectedValueOnce(new Error('native write failed'))

    await expect(write(event, { kind: 'text', text: 'first' })).rejects.toThrow('native write failed')
    await expect(write(event, { kind: 'text', text: 'retry' })).resolves.toBeUndefined()
  })

  it('reports unavailable native writers before changing the clipboard or reading an image', async () => {
    const { handlers, fileServices, nativeClipboard } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const write = handlers.get(ipcChannels.writeClipboardContent)!

    Reflect.deleteProperty(nativeClipboard, 'writePlainText')
    Reflect.deleteProperty(nativeClipboard, 'writeImage')

    await expect(write(event, { kind: 'text', text: 'text' })).rejects.toThrow('text copying is unavailable')
    await expect(write(event, { kind: 'image', attachmentId: 'image' })).rejects.toThrow('image copying is unavailable')
    expect(fileServices.readAttachment).not.toHaveBeenCalled()
  })

  it('serializes delayed image copying before a later plain or rich copy', async () => {
    const { handlers, fileServices, nativeClipboard } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    let release!: (png: Uint8Array) => void
    vi.mocked(fileServices.readAttachment).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    const image = handlers.get(ipcChannels.writeClipboardContent)!(event, { kind: 'image', attachmentId: 'image' })
    const text = handlers.get(ipcChannels.writeClipboardContent)!(event, { kind: 'text', text: 'later' })
    const rich = handlers.get(ipcChannels.writeClipboard)!(event, { text: 'rich', html: '<b>rich</b>' })
    await Promise.resolve()

    expect(nativeClipboard.writePlainText).not.toHaveBeenCalled()

    release(onePixelPng)
    await Promise.all([image, text, rich])

    expect(nativeClipboard.writeImage.mock.invocationCallOrder[0]).toBeLessThan(
      nativeClipboard.writePlainText.mock.invocationCallOrder[0]!,
    )
    expect(nativeClipboard.writePlainText.mock.invocationCallOrder[0]).toBeLessThan(
      nativeClipboard.writeRichText.mock.invocationCallOrder[0]!,
    )
    expect(nativeClipboard.writeRichText).toHaveBeenCalledWith('rich', '<b>rich</b>')
  })

  it.each([
    ['an attachment path separator', { id: '../escape', mimeType: 'image/png' }, ''],
    ['a non-HTTP(S) link destination', undefined, 'javascript:alert(1)'],
  ])('rejects a save payload containing %s before filesystem persistence', async (_description, attachment, url) => {
    const { handlers, fileServices } = createHarness()
    const root = {
      id: 'root',
      text: url ? 'unsafe' : '',
      ...(attachment ? { attachment } : {}),
      ...(url ? { links: [{ start: 0, end: 6, url }] } : {}),
      children: [],
    }
    const state = {
      version: 2,
      document: { roots: [root] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }
    const event = { senderFrame: { url: rendererUrl } }

    await expect(Promise.resolve().then(() => handlers.get(ipcChannels.save)!(event, state))).rejects.toThrow()
    expect(fileServices.save).not.toHaveBeenCalled()
  })

  it('forwards a version three view state and rejects a malformed one before filesystem persistence', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const base = {
      version: 3,
      document: { roots: [{ id: 'root', text: '', children: [{ id: 'child', text: '', children: [] }] }] },
      location: { currentParentId: null, selectedNodeId: 'child' },
    }
    const state = { ...base, view: { expandedIds: ['root'], selectedRowTop: 24 } }

    await handlers.get(ipcChannels.save)!(event, state)

    expect(vi.mocked(fileServices.save).mock.calls[0]![0]).toBe(state)

    for (const view of [
      undefined,
      { expandedIds: 'root' },
      { expandedIds: [7] },
      { expandedIds: [], selectedRowTop: -5 },
    ]) {
      await expect(
        Promise.resolve().then(() => handlers.get(ipcChannels.save)!(event, { ...base, view })),
      ).rejects.toThrow()
    }
    expect(fileServices.save).toHaveBeenCalledOnce()
  })

  it('validates encoded saves before filesystem persistence and preserves failures', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const state = {
      version: 4,
      document: { roots: [{ id: 'root', text: 'saved 🐱', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
      view: { expandedIds: [] },
    }

    await handlers.get(ipcChannels.save)!(event, JSON.stringify(state))

    expect(fileServices.save).toHaveBeenCalledExactlyOnceWith(state)

    await expect(Promise.resolve().then(() => handlers.get(ipcChannels.save)!(event, '{'))).rejects.toThrow()
    await expect(
      Promise.resolve().then(() =>
        handlers.get(ipcChannels.save)!(event, JSON.stringify({ ...state, document: { roots: [] } })),
      ),
    ).rejects.toThrow()

    expect(fileServices.save).toHaveBeenCalledOnce()
    const failure = new Error('save failed')
    vi.mocked(fileServices.save).mockRejectedValueOnce(failure)

    await expect(handlers.get(ipcChannels.save)!(event, JSON.stringify(state))).rejects.toBe(failure)
  })

  it('validates the maximum persisted depth before filesystem persistence', async () => {
    const { handlers, fileServices } = createHarness()
    const root = { id: 'n0', text: '', children: [] as { id: string; text: string; children: never[] }[] }
    let current = root
    for (let index = 1; index < 20; index += 1) {
      const child = { id: `n${index}`, text: '', children: [] as never[] }
      current.children.push(child)
      current = child
    }
    const state = { version: 2, document: { roots: [root] }, location: { currentParentId: null, selectedNodeId: 'n0' } }
    const event = { senderFrame: { url: rendererUrl } }

    await handlers.get(ipcChannels.save)!(event, state)

    expect(fileServices.save).toHaveBeenCalledOnce()

    current.children.push({ id: 'n20', text: '', children: [] })

    await expect(Promise.resolve().then(() => handlers.get(ipcChannels.save)!(event, state))).rejects.toThrow(
      'Nodes cannot be nested deeper than 20 levels.',
    )
    expect(fileServices.save).toHaveBeenCalledOnce()
  })

  it('registers every exposed IPC channel', () => {
    const { handlers } = createHarness()

    expect(new Set(handlers.keys())).toEqual(new Set(Object.values(ipcChannels)))
  })

  it('validates and forwards editor context-menu requests', async () => {
    const { handlers, showEditorContextMenu } = createHarness()
    const sender = { getOwnerBrowserWindow: vi.fn() }
    const event = { senderFrame: { url: rendererUrl }, sender } as unknown as IpcInvokeEvent
    const request = {
      x: 12,
      y: 34,
      selectionText: 'Test',
      canCut: true,
      canCopy: true,
      canPaste: true,
      canSelectAll: true,
    }

    await expect(handlers.get(ipcChannels.showEditorContextMenu)!(event, request)).resolves.toBe('copy')
    expect(showEditorContextMenu).toHaveBeenCalledWith(sender, request)

    await handlers.get(ipcChannels.showEditorContextMenu)!(event, {
      ...request,
      selectionText: 'x'.repeat(MAX_CONTEXT_MENU_SELECTION_CODE_POINTS + 10),
    })

    expect(showEditorContextMenu).toHaveBeenLastCalledWith(sender, {
      ...request,
      selectionText: 'x'.repeat(MAX_CONTEXT_MENU_SELECTION_CODE_POINTS - 1) + '…',
    })

    await expect(
      Promise.resolve().then(() =>
        handlers.get(ipcChannels.showEditorContextMenu)!(event, { ...request, x: Number.POSITIVE_INFINITY }),
      ),
    ).rejects.toThrow('Editor context menu request')
    expect(showEditorContextMenu).toHaveBeenCalledTimes(2)
  })

  it('forwards argument-free notes export and import requests and their results', async () => {
    const { handlers, notesArchive } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }

    expect(ipcChannels.chooseNotesExportDestination).toBe('tree:notes-choose-export-destination')
    expect(ipcChannels.startNotesExport).toBe('tree:notes-start-export')
    expect(ipcChannels.chooseNotesImportArchive).toBe('tree:notes-choose-import-archive')
    expect(ipcChannels.prepareNotesImport).toBe('tree:notes-prepare-import')
    expect(ipcChannels.commitNotesImport).toBe('tree:notes-commit-import')
    expect(ipcChannels.cancelNotesOperation).toBe('tree:notes-cancel')
    expect(ipcChannels.takeNotesImportNotice).toBe('tree:notes-take-import-notice')
    expect(ipcChannels.showReplacedNotesFolder).toBe('tree:notes-show-replaced-folder')

    await expect(handlers.get(ipcChannels.chooseNotesExportDestination)!(event)).resolves.toEqual({
      ok: true,
      fileName: 'Tree Notes 2026-10-23.zip',
    })
    await expect(handlers.get(ipcChannels.startNotesExport)!(event)).resolves.toMatchObject({ ok: true })
    await expect(handlers.get(ipcChannels.chooseNotesImportArchive)!(event)).resolves.toEqual({
      ok: false,
      canceled: true,
    })
    await expect(handlers.get(ipcChannels.prepareNotesImport)!(event)).resolves.toEqual({
      ok: false,
      message: 'The archive is encrypted.',
    })
    await expect(handlers.get(ipcChannels.commitNotesImport)!(event)).resolves.toEqual({ ok: true })
    await expect(handlers.get(ipcChannels.cancelNotesOperation)!(event)).resolves.toBeUndefined()
    expect(handlers.get(ipcChannels.takeNotesImportNotice)!(event)).toEqual({
      fileName: 'a.zip',
      replacedFolder: '~/Library/Application Support/Tree/x',
    })

    handlers.get(ipcChannels.showReplacedNotesFolder)!(event)

    for (const method of Object.values(notesArchive).filter((method) => method !== notesArchive.shutdown)) {
      expect(method).toHaveBeenCalledExactlyOnceWith()
    }
  })

  it('rejects any argument to a notes request, so the renderer cannot name a path', async () => {
    const { handlers, notesArchive } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const notesChannels = Object.values(ipcChannels).filter(
      (channel) => channel.startsWith('tree:notes-') && channel !== ipcChannels.setNotesMenuState,
    )

    expect(notesChannels).toHaveLength(9)

    for (const channel of notesChannels) {
      for (const args of [['/Users/someone/Desktop/notes.zip'], [undefined], [{ path: '/' }]]) {
        expect(() => handlers.get(channel)!(event, ...args)).toThrow('This request takes no arguments.')
      }
    }
    for (const method of Object.values(notesArchive)) expect(method).not.toHaveBeenCalled()
  })

  it('propagates notes controller failures to the renderer', async () => {
    const { handlers, notesArchive } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    notesArchive.startExport.mockRejectedValueOnce(new Error('No export destination was chosen.'))
    notesArchive.showReplacedFolder.mockImplementationOnce(() => {
      throw new Error('There is no Replaced Notes folder to show.')
    })

    await expect(handlers.get(ipcChannels.startNotesExport)!(event)).rejects.toThrow(
      'No export destination was chosen.',
    )
    expect(() => handlers.get(ipcChannels.showReplacedNotesFolder)!(event)).toThrow(
      'There is no Replaced Notes folder to show.',
    )
  })

  it('rejects every channel from an untrusted renderer', async () => {
    const { handlers } = createHarness()
    const event = { senderFrame: { url: 'https://evil.example/' } }

    for (const handler of handlers.values()) {
      await expect(Promise.resolve().then(() => handler(event, validState, 'id', new Uint8Array()))).rejects.toThrow(
        'Untrusted renderer',
      )
    }
  })

  it('forwards quit requests and confirmations through the handshake', async () => {
    const { handlers, quitHandshake, onQuitConfirmed } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const handler = handlers.get(ipcChannels.quit)!

    await handler(event)
    await handler(event, 'request-1')

    expect(quitHandshake.request).toHaveBeenCalledOnce()
    expect(quitHandshake.confirm).toHaveBeenCalledWith('request-1')
    expect(onQuitConfirmed).toHaveBeenCalledOnce()
  })

  it('reads and validates always-on-top changes through the trusted renderer contract', async () => {
    const { handlers, getAlwaysOnTop, setAlwaysOnTop } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }

    expect(handlers.get(ipcChannels.getAlwaysOnTop)!(event)).toBe(false)

    await handlers.get(ipcChannels.setAlwaysOnTop)!(event, true)

    expect(getAlwaysOnTop).toHaveBeenCalledOnce()
    expect(setAlwaysOnTop).toHaveBeenCalledWith(true)
    await expect(
      Promise.resolve().then(() => handlers.get(ipcChannels.setAlwaysOnTop)!(event, 'true')),
    ).rejects.toThrow('Invalid always-on-top setting.')
  })

  it('reads and validates Vim editing changes through the trusted renderer contract', async () => {
    const { handlers, getVimEnabled, setVimEnabled } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }

    expect(handlers.get(ipcChannels.getVimEnabled)!(event)).toBe(true)

    await handlers.get(ipcChannels.setVimEnabled)!(event, false)

    expect(getVimEnabled).toHaveBeenCalledOnce()
    expect(setVimEnabled).toHaveBeenCalledWith(false)
    await expect(Promise.resolve().then(() => handlers.get(ipcChannels.setVimEnabled)!(event, 1))).rejects.toThrow(
      'Invalid Vim editing setting.',
    )
    expect(setVimEnabled).toHaveBeenCalledOnce()
  })

  it('quits without saving through the handshake', async () => {
    const { handlers, quitHandshake, onQuitConfirmed } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }

    await handlers.get(ipcChannels.quitWithoutSaving)!(event)

    expect(quitHandshake.force).toHaveBeenCalledOnce()
    expect(onQuitConfirmed).toHaveBeenCalledOnce()
  })

  it('forwards validated persistence and attachment arguments', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const bytes = onePixelPng

    vi.mocked(fileServices.writeAttachment).mockResolvedValueOnce('replaced')

    const results = [
      await handlers.get(ipcChannels.save)!(event, validState),
      await handlers.get(ipcChannels.writeAttachment)!(event, 'image-1', bytes),
    ]
    await handlers.get(ipcChannels.cleanupAttachments)!(event, ['image-1'])

    // The renderer stops writing on a `replaced` result, so the handlers return the file service result.
    expect(results).toEqual(['written', 'replaced'])
    expect(fileServices.save).toHaveBeenCalledWith(validState)
    expect(vi.mocked(fileServices.save).mock.calls[0]![0]).toBe(validState)
    expect(fileServices.writeAttachment).toHaveBeenCalledWith('image-1', bytes)
    expect(fileServices.cleanupAttachments).toHaveBeenCalledWith(['image-1'])
  })

  it('rejects invalid attachment bytes before any filesystem write', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const invalidPng = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 73, 69, 78, 68, 0, 0, 0, 0,
    ])

    await expect(
      Promise.resolve().then(() => handlers.get(ipcChannels.writeAttachment)!(event, 'image-1', invalidPng)),
    ).rejects.toThrow('PNG')
    expect(fileServices.writeAttachment).not.toHaveBeenCalled()
  })

  it('rejects oversized attachment dimensions before decoding or writing', async () => {
    const { handlers, fileServices, decodePng } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const oversizedPng = pngWith([
      ['IHDR', pngIhdr(30_000, 30_000)],
      ['IDAT', [1, 2, 3]],
      ['IEND', []],
    ])

    await expect(
      Promise.resolve().then(() => handlers.get(ipcChannels.writeAttachment)!(event, 'image-1', oversizedPng)),
    ).rejects.toThrow('image is too large')
    expect(decodePng).not.toHaveBeenCalled()
    expect(fileServices.writeAttachment).not.toHaveBeenCalled()
  })

  it('propagates attachment write failures', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    vi.mocked(fileServices.writeAttachment).mockRejectedValueOnce(new Error('disk full'))

    await expect(
      Promise.resolve().then(() => handlers.get(ipcChannels.writeAttachment)!(event, 'image-1', onePixelPng)),
    ).rejects.toThrow('disk full')
  })

  it('decodes each accepted attachment exactly once', async () => {
    const { handlers, decodePng } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }

    await handlers.get(ipcChannels.writeAttachment)!(event, 'image-1', onePixelPng)

    expect(decodePng).toHaveBeenCalledOnce()

    await handlers.get(ipcChannels.readAttachment)!(event, 'image-1')

    expect(decodePng).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §17
  it('validates image-size requests before reading headers and forwards sizes and failures', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const read = handlers.get(ipcChannels.readAttachmentDimensions)!
    const tooMany = Array.from({ length: MAX_ATTACHMENT_SIZE_BATCH + 1 }, (_, index) => `image-${index}`)
    vi.mocked(fileServices.readAttachmentDimensions).mockResolvedValueOnce([{ width: 4, height: 3 }, null])

    for (const ids of [undefined, 'image-1', [], ['../escape'], [1], tooMany]) {
      await expect(Promise.resolve().then(() => read(event, ids))).rejects.toThrow('Attachment IDs')
    }
    await expect(
      Promise.resolve().then(() => read({ senderFrame: { url: 'https://untrusted.test/' } }, ['image-1'])),
    ).rejects.toThrow('Untrusted')
    expect(fileServices.readAttachmentDimensions).not.toHaveBeenCalled()

    await expect(read(event, ['image-1', 'image-2'])).resolves.toEqual([{ width: 4, height: 3 }, null])
    expect(fileServices.readAttachmentDimensions).toHaveBeenCalledWith(['image-1', 'image-2'])

    vi.mocked(fileServices.readAttachmentDimensions).mockRejectedValueOnce(new Error('header read failed'))
    await expect(Promise.resolve().then(() => read(event, ['image-1']))).rejects.toThrow('header read failed')
  })

  it('forwards cleanup ids, returns successfully, and propagates cleanup failures', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    const cleanup = handlers.get(ipcChannels.cleanupAttachments)!

    await expect(cleanup(event, ['image-1', 'image-2'])).resolves.toBeUndefined()
    expect(fileServices.cleanupAttachments).toHaveBeenLastCalledWith(['image-1', 'image-2'])

    vi.mocked(fileServices.cleanupAttachments).mockRejectedValueOnce(new Error('cleanup failed'))

    await expect(Promise.resolve().then(() => cleanup(event, []))).rejects.toThrow('cleanup failed')
  })

  it('propagates handler and validation failures', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }
    vi.mocked(fileServices.load).mockRejectedValueOnce(new Error('load failed'))

    await expect(Promise.resolve().then(() => handlers.get(ipcChannels.load)!(event))).rejects.toThrow('load failed')
    await expect(
      Promise.resolve().then(() => handlers.get(ipcChannels.save)!(event, { invalid: true })),
    ).rejects.toThrow('unsupported format')
    await expect(
      Promise.resolve().then(() => handlers.get(ipcChannels.writeAttachment)!(event, '../escape', new Uint8Array())),
    ).rejects.toThrow('Attachment IDs')
  })

  it('preserves load results and propagates persistence failures across registered channels', async () => {
    const { handlers, fileServices } = createHarness()
    const event = { senderFrame: { url: rendererUrl } }

    expect(handlers.get(ipcChannels.isNotesRecoveryRequired)!(event)).toBe(false)
    vi.mocked(fileServices.isNotesRecoveryRequired).mockReturnValue(true)
    expect(handlers.get(ipcChannels.isNotesRecoveryRequired)!(event)).toBe(true)

    await expect(handlers.get(ipcChannels.load)!(event)).resolves.toBeNull()

    vi.mocked(fileServices.load).mockResolvedValueOnce(validState)

    await expect(handlers.get(ipcChannels.load)!(event)).resolves.toEqual(validState)
    expect(fileServices.load).toHaveBeenCalledWith()

    const failure = new Error('recovery or persistence failed')
    vi.mocked(fileServices.load).mockRejectedValueOnce(failure)
    vi.mocked(fileServices.save).mockRejectedValueOnce(failure)
    vi.mocked(fileServices.cleanupAttachments).mockRejectedValueOnce(failure)

    await expect(handlers.get(ipcChannels.load)!(event)).rejects.toBe(failure)
    await expect(handlers.get(ipcChannels.save)!(event, validState)).rejects.toBe(failure)
    await expect(handlers.get(ipcChannels.cleanupAttachments)!(event, [])).rejects.toBe(failure)
  })
})

// @requirement PRODUCT.md §25.1
it('validates notes menu availability and forwards it only for a trusted caller', () => {
  const { handlers, setNotesMenuState } = createHarness()

  expect(ipcChannels.setNotesMenuState).toBe('tree:notes-set-menu-state')

  const invoke = handlers.get(ipcChannels.setNotesMenuState)!
  const event = { senderFrame: { url: rendererUrl } }

  expect(invoke(event, { canExport: true, canImport: false, canInstallUpdate: false })).toBeUndefined()
  expect(setNotesMenuState).toHaveBeenCalledExactlyOnceWith({
    canExport: true,
    canImport: false,
    canInstallUpdate: false,
  })
  for (const value of [
    undefined,
    null,
    [],
    true,
    {},
    { canExport: true },
    { canExport: 1, canImport: false, canInstallUpdate: false },
    { canExport: true, canImport: 'false', canInstallUpdate: false },
    { canExport: true, canImport: false },
    { canExport: true, canImport: false, canInstallUpdate: 1 },
    { canExport: true, canImport: false, canInstallUpdate: false, path: '/' },
  ]) {
    expect(() => invoke(event, value)).toThrow('Invalid notes menu state.')
  }
  expect(() => invoke(event, { canExport: true, canImport: true, canInstallUpdate: true }, 'extra')).toThrow(
    'This request takes no arguments.',
  )
  expect(() =>
    invoke(
      { senderFrame: { url: 'https://untrusted.test/' } },
      { canExport: true, canImport: true, canInstallUpdate: true },
    ),
  ).toThrow('Untrusted renderer IPC call.')

  setNotesMenuState.mockImplementationOnce(() => {
    throw new Error('Menu failed')
  })

  expect(() => invoke(event, { canExport: false, canImport: false, canInstallUpdate: false })).toThrow('Menu failed')
})

it('accepts only bounded distinct outline commands from the trusted window', () => {
  const { handlers, setOutlineMenuState } = createHarness()
  const invoke = handlers.get(ipcChannels.setOutlineMenuState)!
  const event = { senderFrame: { url: rendererUrl } }
  const valid = ['undo', 'child', 'cutBranch']
  const states = [valid, [], [...outlineCommands]]
  const invalidStates = [null, {}, 'undo', ['quit'], [0], ['undo', 'quit'], ['undo', 'undo'], Array(100).fill('undo')]

  for (const state of states) invoke(event, state)

  for (const invalid of invalidStates) {
    expect(() => invoke(event, invalid)).toThrow('Invalid outline menu state.')
  }
  expect(() => invoke(event, valid, 'extra')).toThrow('This request takes no arguments.')
  expect(() => invoke({ senderFrame: { url: 'https://untrusted.test/' } }, valid)).toThrow(
    'Untrusted renderer IPC call.',
  )
  expect(setOutlineMenuState.mock.calls).toEqual(states.map((state) => [state]))
})

// @requirement PRODUCT.md §27.4
it('validates the workspace menu state and forwards it only for a trusted caller', () => {
  const { handlers, setWorkspaceMenuState } = createHarness()
  const invoke = handlers.get(ipcChannels.setWorkspaceMenuState)!
  const event = { senderFrame: { url: rendererUrl } }

  const states = [false, true].flatMap((available) =>
    [false, true].flatMap((hasSidebar) =>
      [false, true].flatMap((sidebarHidden) =>
        [false, true].map((paneFocusable) => ({ available, hasSidebar, sidebarHidden, paneFocusable })),
      ),
    ),
  )
  for (const value of states) expect(invoke(event, value)).toBeUndefined()

  expect(setWorkspaceMenuState.mock.calls).toEqual(states.map((value) => [value]))
  const valid = { available: true, hasSidebar: false, sidebarHidden: false, paneFocusable: false }
  const missing = { available: true, hasSidebar: false, sidebarHidden: false }
  for (const value of [
    undefined,
    null,
    true,
    2,
    'single',
    '',
    [true, false, false],
    {},
    missing,
    { ...valid, extra: true },
    { available: true, hasSidebar: false, extra: false },
    // The former tab menu state.
    { available: true, multiple: false, closable: false, hasColumn: false, sidebarHidden: false },
    { ...valid, hasSidebar: 1 },
    { ...valid, available: null },
    { ...valid, sidebarHidden: 'true' },
    { ...valid, paneFocusable: 'true' },
    // Four own keys with the fields inherited.
    Object.assign(Object.create(valid) as object, { a: true, b: true, c: true, d: true }),
  ]) {
    expect(() => invoke(event, value)).toThrow('Invalid workspace menu state.')
  }
  expect(() => invoke(event, valid, 'extra')).toThrow('This request takes no arguments.')
  expect(() => invoke({ senderFrame: { url: 'https://untrusted.test/' } }, valid)).toThrow(
    'Untrusted renderer IPC call.',
  )
  expect(setWorkspaceMenuState).toHaveBeenCalledTimes(states.length)
})

describe('Claude answer handlers', () => {
  const trusted = { senderFrame: { url: rendererUrl } }

  /** `null` leaves the setting dependency out. */
  function agentHarness(enabled: boolean | null = true) {
    const askAgent = vi.fn<NonNullable<IpcHandlerDependencies['askAgent']>>(async () => ({ text: 'Answer' }))
    const harness = createHarness((dependencies) => {
      dependencies.askAgent = askAgent
      if (enabled !== null) dependencies.getAgentEnabled = () => enabled
    })
    const ask = (event: IpcInvokeEvent, ...args: unknown[]) =>
      harness.handlers.get(ipcChannels.askAgent)!(event, ...args) as Promise<AgentAnswer>
    const cancel = (event: IpcInvokeEvent, ...args: unknown[]) =>
      harness.handlers.get(ipcChannels.cancelAgent)!(event, ...args)
    return { ...harness, askAgent, ask, cancel }
  }

  function agentSender() {
    return Object.assign(new EventEmitter(), { send: vi.fn(), isDestroyed: vi.fn(() => false) })
  }

  function senderEvent(sender: ReturnType<typeof agentSender>): IpcInvokeEvent {
    return { ...trusted, sender: sender as unknown as NonNullable<IpcInvokeEvent['sender']> }
  }

  it('rejects Claude requests from an untrusted renderer', async () => {
    const { handlers, askAgent, ask, cancel } = agentHarness()
    const untrusted = { senderFrame: { url: 'https://untrusted.example/' } }

    await expect(ask(untrusted, 'Question', 'parent-1')).rejects.toThrow('Untrusted renderer IPC call.')
    expect(() => cancel(untrusted, 'parent-1')).toThrow('Untrusted renderer IPC call.')
    expect(() => handlers.get(ipcChannels.getAgentEnabled)!(untrusted)).toThrow('Untrusted renderer IPC call.')

    expect(askAgent).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §28.1
  it.each([
    ['a prompt that is not text', [42, 'parent-1'], 'Invalid agent prompt.'],
    ['an empty prompt', ['', 'parent-1'], 'Invalid agent prompt.'],
    ['a prompt of whitespace', [' \n ', 'parent-1'], 'Invalid agent prompt.'],
    ['a prompt over 100,000 characters', ['x'.repeat(100_001), 'parent-1'], 'Invalid agent prompt.'],
    ['a conversation that is not text', ['Question', 42], 'Invalid agent conversation.'],
    ['an empty conversation', ['Question', ''], 'Invalid agent conversation.'],
    ['a conversation over 256 characters', ['Question', 'x'.repeat(257)], 'Invalid agent conversation.'],
    ['an extra argument', ['Question', 'parent-1', 'extra'], 'This request takes no arguments.'],
  ])('rejects %s before asking Claude', async (_case, args, message) => {
    const { askAgent, ask } = agentHarness()

    await expect(ask(trusted, ...args)).rejects.toThrow(message)

    expect(askAgent).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §28.1
  it('accepts the longest prompt and conversation key', async () => {
    const { askAgent, ask } = agentHarness()

    await ask(trusted, 'x'.repeat(100_000), 'c'.repeat(256))

    expect(askAgent).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §28
  it.each([
    ['off', false],
    ['missing', null],
  ])('refuses Claude requests while the setting is %s', async (_case, enabled) => {
    const { askAgent, ask } = agentHarness(enabled)

    await expect(ask(trusted, 'Question', 'parent-1')).rejects.toThrow('Claude answers are turned off.')

    expect(askAgent).not.toHaveBeenCalled()
  })

  it('reports Claude as unavailable without a runner', async () => {
    const { handlers } = createHarness((dependencies) => {
      dependencies.getAgentEnabled = () => true
    })

    await expect(handlers.get(ipcChannels.askAgent)!(trusted, 'Question', 'parent-1')).rejects.toThrow(
      'Claude is unavailable.',
    )
  })

  // @requirement PRODUCT.md §28.5
  it('forwards a request and sends its progress with the conversation key while the renderer exists', async () => {
    const { askAgent, ask, cancel } = agentHarness()
    const sender = agentSender()
    const answer = { text: 'Answer', usage: { inputTokens: 10, outputTokens: 2, deniedTools: 0 } }
    let signal: AbortSignal | undefined
    askAgent.mockImplementation(async (_prompt, _conversation, requestSignal, onProgress) => {
      signal = requestSignal
      onProgress('WebSearch: example query')
      sender.isDestroyed.mockReturnValue(true)
      onProgress('thinking')
      return answer
    })

    await expect(ask(senderEvent(sender), 'Question', 'parent-1')).resolves.toBe(answer)

    expect(askAgent).toHaveBeenCalledExactlyOnceWith(
      'Question',
      'parent-1',
      expect.any(AbortSignal),
      expect.any(Function),
    )
    expect(sender.send).toHaveBeenCalledExactlyOnceWith(ipcEvents.agentProgress, 'parent-1', 'WebSearch: example query')
    expect(sender.eventNames()).toEqual([])

    cancel(trusted, 'parent-1')

    expect(signal?.aborted).toBe(false)
  })

  it('propagates a Claude failure and releases the renderer listeners', async () => {
    const { askAgent, ask } = agentHarness()
    const sender = agentSender()
    const failure = new Error('Claude Code is not logged in.')
    askAgent.mockRejectedValueOnce(failure)

    await expect(ask(senderEvent(sender), 'Question', 'parent-1')).rejects.toBe(failure)

    expect(sender.eventNames()).toEqual([])
  })

  // @requirement PRODUCT.md §28.3
  it('cancels only the pending request of the named conversation', async () => {
    const { askAgent, ask, cancel } = agentHarness()
    const signals = new Map<string, AbortSignal>()
    askAgent.mockImplementation(
      (_prompt, conversation, signal) =>
        new Promise((_resolve, reject) => {
          signals.set(conversation, signal)
          signal.addEventListener('abort', () => reject(new Error('The request was canceled.')))
        }),
    )
    const first = ask(trusted, 'Question', 'parent-1')
    const canceled = expect(first).rejects.toThrow('The request was canceled.')
    void ask(trusted, 'Question', 'parent-2')

    cancel(trusted, 'parent-1')
    cancel(trusted, 'parent-3')

    await canceled
    expect(signals.get('parent-1')?.aborted).toBe(true)
    expect(signals.get('parent-2')?.aborted).toBe(false)
  })

  it('validates the conversation of a cancel request', () => {
    const { cancel } = agentHarness()

    expect(() => cancel(trusted, 42)).toThrow('Invalid agent conversation.')
    expect(() => cancel(trusted, 'parent-1', 'extra')).toThrow('This request takes no arguments.')
  })

  // @requirement PRODUCT.md §28.3
  it('keeps the new request cancelable when a request from before reload finishes', async () => {
    const { askAgent, ask, cancel } = agentHarness()
    const sender = agentSender()
    const requests: { signal: AbortSignal; finish: (answer: AgentAnswer) => void }[] = []
    askAgent.mockImplementation(
      (_prompt, _conversation, signal) =>
        new Promise((finish) => {
          requests.push({ signal, finish })
        }),
    )
    const beforeReload = ask(senderEvent(sender), 'First question', 'parent-1')
    sender.emit('did-start-loading')
    const afterReload = ask(senderEvent(sender), 'New question', 'parent-1')
    expect(requests[0]!.signal.aborted).toBe(true)
    expect(requests[1]!.signal.aborted).toBe(false)

    requests[0]!.finish({ text: 'Old answer' })
    await beforeReload
    cancel(senderEvent(sender), 'parent-1')

    expect(requests[1]!.signal.aborted).toBe(true)
    requests[1]!.finish({ text: 'New answer' })
    await afterReload
    expect(sender.eventNames()).toEqual([])
  })

  // @requirement PRODUCT.md §28.3
  it.each(['destroyed', 'render-process-gone', 'did-start-loading'])(
    'aborts the Claude request on %s and retires listeners',
    async (eventName) => {
      const { askAgent, ask } = agentHarness()
      const sender = agentSender()
      let signal: AbortSignal | undefined
      let finish!: (answer: AgentAnswer) => void
      askAgent.mockImplementation(
        (_prompt, _conversation, requestSignal) =>
          new Promise((done) => {
            signal = requestSignal
            finish = done
          }),
      )
      const pending = ask(senderEvent(sender), 'Question', 'parent-1')

      sender.emit(eventName)
      finish({ text: 'Answer' })
      await pending

      expect(signal?.aborted).toBe(true)
      expect(sender.eventNames()).toEqual([])
    },
  )

  // @requirement PRODUCT.md §28
  it.each([true, false])('reports the Claude answers setting %s', (enabled) => {
    const { handlers } = agentHarness(enabled)

    expect(handlers.get(ipcChannels.getAgentEnabled)!(trusted)).toBe(enabled)
  })

  // @requirement PRODUCT.md §28
  it('reports the setting as off without a setting and rejects arguments', () => {
    const { handlers } = agentHarness(null)
    const getAgentEnabled = handlers.get(ipcChannels.getAgentEnabled)!

    expect(getAgentEnabled(trusted)).toBe(false)
    expect(() => getAgentEnabled(trusted, true)).toThrow('This request takes no arguments.')
  })
})
