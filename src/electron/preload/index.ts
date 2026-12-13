import { contextBridge, ipcRenderer } from 'electron'
import type { AppearancePreference } from '../../shared/appearance'
import {
  type AgentToolAccess,
  type DesktopTreeApi,
  ipcChannels,
  ipcEvents,
  isAppUpdateVersion,
  isFindMenuCommand,
  isOutlineCommand,
  isTabMenuCommand,
  type NotesArchiveProgress,
  type NotesMenuCommand,
} from '../../shared/ipc'

// Electron rejects an invoke with its own text around the main-process error:
// "Error invoking remote method '<channel>': Error: <reason>". The renderer shows only the reason.
const REMOTE_ERROR_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

/** Calls a main-process handler; a rejection carries the main-process message without Electron's prefix. */
async function invoke(channel: string, ...args: unknown[]): ReturnType<typeof ipcRenderer.invoke> {
  try {
    return await ipcRenderer.invoke(channel, ...args)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    throw new Error(error.message.replace(REMOTE_ERROR_PREFIX, ''), { cause: error })
  }
}

export const treeApi: DesktopTreeApi = {
  ...(process.platform === 'darwin' && process.arch === 'arm64'
    ? { imageToText: (id: string) => invoke(ipcChannels.imageToText, id) }
    : {}),
  askAgent: (prompt: string, conversation: string) => invoke(ipcChannels.askAgent, prompt, conversation),
  cancelAgent: (conversation: string) => invoke(ipcChannels.cancelAgent, conversation),
  onAgentProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, conversation: unknown, activity: unknown): void => {
      if (typeof conversation === 'string' && typeof activity === 'string') listener(conversation, activity)
    }
    ipcRenderer.on(ipcEvents.agentProgress, handler)
    return () => ipcRenderer.removeListener(ipcEvents.agentProgress, handler)
  },
  getUpdateCommands: () => invoke(ipcChannels.getUpdateCommands),
  runUpdateCommand: (command, version) =>
    version === undefined
      ? invoke(ipcChannels.runUpdateCommand, command)
      : invoke(ipcChannels.runUpdateCommand, command, version),
  onUpdateCommandsChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown): void => {
      if (
        state &&
        typeof state === 'object' &&
        'check-for-updates' in state &&
        'update-app' in state &&
        typeof state['check-for-updates'] === 'boolean' &&
        typeof state['update-app'] === 'boolean'
      ) {
        const status = 'status' in state ? state.status : undefined
        const download = 'download-update' in state ? state['download-update'] : undefined
        if (download !== undefined && typeof download !== 'boolean') return
        if (
          status !== undefined &&
          status !== null &&
          status !== 'ready' &&
          status !== 'available' &&
          status !== 'download-failed' &&
          status !== 'failed' &&
          status !== 'installing' &&
          !(typeof status === 'number' && Number.isInteger(status) && status >= 0 && status <= 100)
        )
          return
        const version = 'version' in state ? state.version : undefined
        if (version !== undefined && !isAppUpdateVersion(version)) return
        listener({
          'check-for-updates': state['check-for-updates'],
          'update-app': state['update-app'],
          ...(download !== undefined ? { 'download-update': download } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(version !== undefined ? { version } : {}),
        })
      }
    }
    ipcRenderer.on(ipcEvents.updateCommandsChanged, handler)
    return () => ipcRenderer.removeListener(ipcEvents.updateCommandsChanged, handler)
  },
  setAppUpdateBlocked: (blocked) => invoke(ipcChannels.setAppUpdateBlocked, blocked),
  checkAppUpdate: () => invoke(ipcChannels.checkAppUpdate),
  confirmAppUpdate: (id, saved) => invoke(ipcChannels.confirmAppUpdate, id, saved),
  onAppUpdateRequested: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, id: unknown): void => {
      if (typeof id === 'string') listener(id)
    }
    ipcRenderer.on(ipcEvents.appUpdateRequested, handler)
    return () => ipcRenderer.removeListener(ipcEvents.appUpdateRequested, handler)
  },
  onAppUpdateFinished: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, message: unknown): void => {
      if (message === null || typeof message === 'string') listener(message)
    }
    ipcRenderer.on(ipcEvents.appUpdateFinished, handler)
    return () => ipcRenderer.removeListener(ipcEvents.appUpdateFinished, handler)
  },
  onOutlineCommand: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, command: unknown): void => {
      if (isOutlineCommand(command)) listener(command)
    }
    ipcRenderer.on(ipcEvents.outlineCommand, handler)
    return () => ipcRenderer.removeListener(ipcEvents.outlineCommand, handler)
  },
  onFindMenuCommand: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, command: unknown): void => {
      if (isFindMenuCommand(command)) listener(command)
    }
    ipcRenderer.on(ipcEvents.findMenuCommand, handler)
    return () => ipcRenderer.removeListener(ipcEvents.findMenuCommand, handler)
  },
  onTabMenuCommand: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, command: unknown): void => {
      if (isTabMenuCommand(command)) listener(command)
    }
    ipcRenderer.on(ipcEvents.tabMenuCommand, handler)
    return () => ipcRenderer.removeListener(ipcEvents.tabMenuCommand, handler)
  },
  setTabMenuState: (state) => invoke(ipcChannels.setTabMenuState, state),
  setOutlineMenuState: (enabled) => invoke(ipcChannels.setOutlineMenuState, enabled),
  getAppearance: () => invoke(ipcChannels.getAppearance),
  setAppearance: (value) => invoke(ipcChannels.setAppearance, value),
  getCommandHistory: () => invoke(ipcChannels.getCommandHistory),
  getEmojiHistory: () => invoke(ipcChannels.getEmojiHistory),
  setEmojiHistory: (value) => invoke(ipcChannels.setEmojiHistory, value),
  setCommandHistory: (value) => invoke(ipcChannels.setCommandHistory, value),
  onAppearanceChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: AppearancePreference): void => listener(value)
    ipcRenderer.on(ipcEvents.appearanceChanged, handler)
    return () => ipcRenderer.removeListener(ipcEvents.appearanceChanged, handler)
  },
  setRendererModalOpen: (open) => invoke(ipcChannels.setRendererModalOpen, open),
  onAboutRequested: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, ...args: unknown[]): void => {
      if (args.length === 0) listener()
    }
    ipcRenderer.on(ipcEvents.aboutRequested, handler)
    return () => ipcRenderer.removeListener(ipcEvents.aboutRequested, handler)
  },
  onAgentToolsRequested: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, access: AgentToolAccess): void => listener(access)
    ipcRenderer.on(ipcEvents.agentToolsRequested, handler)
    return () => ipcRenderer.removeListener(ipcEvents.agentToolsRequested, handler)
  },
  quit: (requestId) => invoke(ipcChannels.quit, requestId),
  quitWithoutSaving: () => invoke(ipcChannels.quitWithoutSaving),
  cancelQuit: (requestId) => invoke(ipcChannels.cancelQuit, requestId),
  onQuitRequested: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, requestId: string): void => listener(requestId)
    ipcRenderer.on(ipcEvents.quitRequested, handler)
    return () => ipcRenderer.removeListener(ipcEvents.quitRequested, handler)
  },
  onQuitFailed: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, requestId: string, message: string): void =>
      listener(requestId, message)
    ipcRenderer.on(ipcEvents.quitFailed, handler)
    return () => ipcRenderer.removeListener(ipcEvents.quitFailed, handler)
  },
  load: () => invoke(ipcChannels.load),
  isNotesRecoveryRequired: () => invoke(ipcChannels.isNotesRecoveryRequired),
  save: (state) => invoke(ipcChannels.save, state),
  readClipboard: () => invoke(ipcChannels.readClipboard),
  writeClipboard: (payload) => invoke(ipcChannels.writeClipboard, payload),
  writeClipboardContent: (payload) => invoke(ipcChannels.writeClipboardContent, payload),
  writeAttachment: (id, png) => invoke(ipcChannels.writeAttachment, id, png),
  readAttachment: (id) => invoke(ipcChannels.readAttachment, id),
  readAttachmentDimensions: (ids) => invoke(ipcChannels.readAttachmentDimensions, ids),
  cleanupAttachments: (referencedIds) => invoke(ipcChannels.cleanupAttachments, referencedIds),
  showEditorContextMenu: (request) => invoke(ipcChannels.showEditorContextMenu, request),
  getAlwaysOnTop: () => invoke(ipcChannels.getAlwaysOnTop),
  setAlwaysOnTop: (alwaysOnTop) => invoke(ipcChannels.setAlwaysOnTop, alwaysOnTop),
  getVimEnabled: () => invoke(ipcChannels.getVimEnabled),
  setVimEnabled: (vimEnabled) => invoke(ipcChannels.setVimEnabled, vimEnabled),
  getLineNumbers: () => invoke(ipcChannels.getLineNumbers),
  setLineNumbers: (value) => invoke(ipcChannels.setLineNumbers, value),
  getNoteSize: () => invoke(ipcChannels.getNoteSize),
  setNoteSize: (value) => invoke(ipcChannels.setNoteSize, value),
  onAlwaysOnTopChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: boolean): void => listener(value)
    ipcRenderer.on(ipcEvents.alwaysOnTopChanged, handler)
    return () => ipcRenderer.removeListener(ipcEvents.alwaysOnTopChanged, handler)
  },
  onVimEnabledChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: boolean): void => listener(value)
    ipcRenderer.on(ipcEvents.vimEnabledChanged, handler)
    return () => ipcRenderer.removeListener(ipcEvents.vimEnabledChanged, handler)
  },
  getAgentEnabled: () => invoke(ipcChannels.getAgentEnabled),
  onAgentEnabledChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown): void => {
      if (typeof value === 'boolean') listener(value)
    }
    ipcRenderer.on(ipcEvents.agentEnabledChanged, handler)
    return () => ipcRenderer.removeListener(ipcEvents.agentEnabledChanged, handler)
  },
  chooseNotesExportDestination: () => invoke(ipcChannels.chooseNotesExportDestination),
  startNotesExport: () => invoke(ipcChannels.startNotesExport),
  chooseNotesImportArchive: () => invoke(ipcChannels.chooseNotesImportArchive),
  prepareNotesImport: () => invoke(ipcChannels.prepareNotesImport),
  commitNotesImport: () => invoke(ipcChannels.commitNotesImport),
  cancelNotesOperation: () => invoke(ipcChannels.cancelNotesOperation),
  takeNotesImportNotice: () => invoke(ipcChannels.takeNotesImportNotice),
  showReplacedNotesFolder: () => invoke(ipcChannels.showReplacedNotesFolder),
  setNotesMenuState: (state) => invoke(ipcChannels.setNotesMenuState, state),
  onNotesMenuCommand: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, command: NotesMenuCommand): void => listener(command)
    ipcRenderer.on(ipcEvents.notesMenuCommand, handler)
    return () => ipcRenderer.removeListener(ipcEvents.notesMenuCommand, handler)
  },
  onNotesProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: NotesArchiveProgress): void => listener(progress)
    ipcRenderer.on(ipcEvents.notesProgress, handler)
    return () => ipcRenderer.removeListener(ipcEvents.notesProgress, handler)
  },
}

contextBridge.exposeInMainWorld('treeApi', treeApi)
