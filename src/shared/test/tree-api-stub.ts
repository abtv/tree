import type { TreeApi } from '../ipc'
import { DEFAULT_NOTE_SIZE } from '../note-size'

const canceled = { ok: false, canceled: true } as const
const noListener = () => () => undefined
const done = async () => undefined

/**
 * A preload API for renderer tests in which every call succeeds with an empty or default result and every
 * subscription receives nothing. A test passes only the members whose calls it observes or controls.
 */
export function createTreeApiStub(overrides: Partial<TreeApi> = {}): TreeApi {
  const api: TreeApi = {
    askAgent: async () => ({ text: '' }),
    cancelAgent: done,
    onAgentProgress: noListener,
    getUpdateCommands: async () => ({ 'check-for-updates': false, 'update-app': false }),
    runUpdateCommand: done,
    onUpdateCommandsChanged: noListener,
    firstContentReady: done,
    setRendererModalOpen: done,
    onAboutRequested: noListener,
    onAgentToolsRequested: noListener,
    setAppUpdateBlocked: done,
    checkAppUpdate: done,
    confirmAppUpdate: done,
    onAppUpdateRequested: noListener,
    onAppUpdateFinished: noListener,
    getAppearance: async () => 'system',
    setAppearance: done,
    getCommandHistory: async () => [],
    getEmojiHistory: async () => [],
    setEmojiHistory: done,
    setCommandHistory: done,
    onAppearanceChanged: noListener,
    quit: done,
    quitWithoutSaving: done,
    cancelQuit: done,
    onQuitRequested: noListener,
    onQuitFailed: noListener,
    load: async () => null,
    isNotesRecoveryRequired: async () => false,
    save: async () => 'written',
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeClipboard: done,
    writeClipboardContent: done,
    writeAttachment: async () => 'written',
    readAttachment: async () => null,
    readAttachmentDimensions: async (ids) => ids.map(() => null),
    cleanupAttachments: done,
    showEditorContextMenu: async () => null,
    getAlwaysOnTop: async () => false,
    setAlwaysOnTop: done,
    getVimEnabled: async () => false,
    setVimEnabled: done,
    getLineNumbers: async () => false,
    setLineNumbers: done,
    getNoteSize: async () => DEFAULT_NOTE_SIZE,
    setNoteSize: done,
    onAlwaysOnTopChanged: noListener,
    onVimEnabledChanged: noListener,
    getAgentEnabled: async () => false,
    onAgentEnabledChanged: noListener,
    onSearchMenuCommand: noListener,
    onOutlineCommand: noListener,
    setOutlineMenuState: done,
    onWorkspaceMenuCommand: noListener,
    setWorkspaceMenuState: done,
    chooseNotesExportDestination: async () => canceled,
    startNotesExport: async () => canceled,
    chooseNotesImportArchive: async () => canceled,
    prepareNotesImport: async () => canceled,
    commitNotesImport: async () => canceled,
    cancelNotesOperation: done,
    takeNotesImportNotice: async () => null,
    showReplacedNotesFolder: done,
    onNotesProgress: noListener,
    setNotesMenuState: done,
    onNotesMenuCommand: noListener,
  }
  return { ...api, ...overrides }
}
