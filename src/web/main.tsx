import { createRoot } from 'react-dom/client'
import { App, type EditorFindCommand } from '../renderer/App'
import { ErrorBoundary } from '../renderer/ErrorBoundary'
import { EditorStore } from '../application/editor-store'
import { installBrowserPrototype } from './services'
import { enterBrowserPage } from './page-admission'
import { capturePasteClipboard } from './paste'
import { isApplePlatform } from './device'
import { installDataMenu } from './data-menu'
import { installMenuFocus } from './menu-focus'
import type { CommandServices } from '../application/command-registry'
import { isAppearancePreference } from '../shared/appearance'
import { requestPersistentStorage, storageProtectionText } from './storage-persistence'
import { createAttachmentImageCache, decodeAttachmentImage } from '../infrastructure/renderer/attachment-image-cache'
import '../renderer/styles.css'
import './styles.css'
import { installAboutDialog } from '../renderer/about-dialog'
import { blockExternalDrops } from '../renderer/external-drop'
import { installAppUpdates } from './app-updates'
import { BrowserStatus } from './BrowserStatus'

blockExternalDrops(window)

// Mobile browsers discard a tab under memory pressure well before a desktop Electron renderer would.
const WEB_ATTACHMENT_IMAGE_CACHE_LIMIT = 128 * 1024 * 1024

try {
  const bridge = await enterBrowserPage(installBrowserPrototype)
  const store = new EditorStore(bridge.services, () => crypto.randomUUID(), undefined, {
    idleMilliseconds: 300,
    cleanupRetryMilliseconds: 300,
  })
  bridge.connect(store)
  await store.initialize()
  const menu = document.getElementById('tree-menu')!
  let searchCommand: ((command: EditorFindCommand) => void) | undefined
  const menuFocus = installMenuFocus(menu, document.getElementById('tree-menu-button')!, () =>
    searchCommand?.('restore-editor'),
  )
  const version = document.getElementById('app-version')!
  const versionLabel = version.textContent!
  version.remove()
  const about = installAboutDialog(versionLabel)
  const showAbout = () => {
    menuFocus.close()
    about.show()
  }
  document.getElementById('app-about')!.onclick = showAbout
  const {
    commands: menuCommands,
    tryBeginUpdate,
    dismissTransientStatus,
  } = installDataMenu(store, menu, bridge.data, menuFocus)
  installAppUpdates(store, bridge.data, menuFocus, tryBeginUpdate, menuCommands)
  const treeButton = document.getElementById('prototype-tree') as HTMLButtonElement
  const agendaButton = document.getElementById('prototype-agenda') as HTMLButtonElement
  let viewCommands: Pick<CommandServices, 'showAgenda' | 'showTree'> | undefined
  const registerSearchCommands = (run: NonNullable<typeof searchCommand>) => {
    searchCommand = run
    return () => {
      searchCommand = undefined
    }
  }
  treeButton.disabled = agendaButton.disabled = true
  const registerViewCommands = (commands: NonNullable<typeof viewCommands>) => {
    viewCommands = commands
    treeButton.disabled = agendaButton.disabled = false
    return () => {
      viewCommands = undefined
      treeButton.disabled = agendaButton.disabled = true
    }
  }
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary>
      <App
        platformStatus={<BrowserStatus />}
        dismissTransientStatus={dismissTransientStatus}
        showAbout={showAbout}
        registerViewCommands={registerViewCommands}
        registerSearchCommands={registerSearchCommands}
        menuCommands={menuCommands}
        initialVimEnabled={await window.treeApi.getVimEnabled()}
        initialLineNumbers={await window.treeApi.getLineNumbers()}
        vimAvailable={bridge.vimAvailable}
        alwaysOnTopAvailable={false}
        workspaceTabsAvailable={false}
        shortcutPlatform={isApplePlatform(navigator) ? 'apple' : 'other'}
        store={store}
        deferRichEditing
        capturePasteClipboard={capturePasteClipboard}
        attachmentImages={createAttachmentImageCache(
          (id) => window.treeApi.readAttachment(id),
          decodeAttachmentImage,
          WEB_ATTACHMENT_IMAGE_CACHE_LIMIT,
        )}
      />
    </ErrorBoundary>,
  )
  const run = (action: () => void | Promise<unknown>) => async () => {
    menuFocus.close()
    try {
      await action()
    } catch (error) {
      store.reportError(error)
    }
  }
  treeButton.onclick = run(() => viewCommands?.showTree())
  agendaButton.onclick = run(() => viewCommands?.showAgenda())
  document.getElementById('local-find')!.onclick = run(() => searchCommand?.('find'))
  document.getElementById('global-search')!.onclick = run(() => searchCommand?.('all'))
  document.getElementById('prototype-vim')!.onclick = run(async () => {
    await window.treeApi.setVimEnabled(!(await window.treeApi.getVimEnabled()))
  })
  const updateAppearance = (value: string) => {
    for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-appearance]')) {
      button.setAttribute('aria-pressed', String(button.dataset.appearance === value))
    }
  }
  updateAppearance(await window.treeApi.getAppearance())
  window.treeApi.onAppearanceChanged?.(updateAppearance)
  for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-appearance]')) {
    const appearance = button.dataset.appearance
    if (isAppearancePreference(appearance)) button.onclick = run(() => window.treeApi.setAppearance(appearance))
  }
  Object.assign(window, { prototypeStore: store })
  void requestPersistentStorage(navigator.storage).then((protection) => {
    const status = document.getElementById('storage-status')!
    const text = storageProtectionText(protection)
    status.textContent = text ?? ''
    status.hidden = text === undefined
  })
} catch (error) {
  const problem = document.getElementById('prototype-problem')!
  problem.textContent = error instanceof Error ? error.message : String(error)
  problem.hidden = false
}
