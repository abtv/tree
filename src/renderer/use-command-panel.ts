import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { emptyMenuCommands, type MenuCommandSource } from '../application/menu-commands'
import {
  availableCommands,
  actionLabel,
  matchCommands,
  nextAppearance,
  normalizeCommandHistory,
  rememberCommand,
  type ApplicationCommand,
  type CommandAppearance,
  type WorkspaceTabCommand,
} from '../application/command-registry'
import type { EditorStore } from '../application/editor-store'
import { canCloseWorkspaceTab } from '../application/workspace-tabs'
import type { VimMode } from './vim-editing'
import type { VimCommandState } from './vim-command-state'
import { clearPending, hasLiveVimLeader } from './vim-command-state'
import { moveSuggestionIndex } from './completion-controller'
import { captureFocusRestoration, getSelectionRange, nodeText } from './editor-dom'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'

function selectedCommandIndex(matches: readonly ApplicationCommand[], name: string | undefined): number {
  if (name === undefined) return 0
  const index = matches.findIndex((command) => command.name === name)
  return Math.max(0, index)
}

export function useCommandPanel(options: {
  blocked?: boolean
  showAbout?: (() => void) | undefined
  searchCommand?: (command: 'find' | 'next' | 'previous' | 'all') => void
  store: EditorStore
  vimEnabled: boolean
  vimAvailable?: boolean
  alwaysOnTopAvailable?: boolean
  vimMode: VimMode
  commandState: VimCommandState
  isEditorComposing(target: EventTarget | null): boolean
  alwaysOnTop: boolean
  toggleAlwaysOnTop(): Promise<void>
  applyVimEnabled(value: boolean): Promise<void>
  lineNumbers: boolean
  applyLineNumbers(value: boolean): Promise<void>
  /** Show Tree and Show Agenda (`docs/PRODUCT.md` §23.1), which do nothing for the view already shown. */
  showView(view: 'tree' | 'agenda'): void
  beforeMenuViewChange?: () => void
  beforeOpen?: () => void
  shortcuts?: ShortcutProfile
  menuCommands?: MenuCommandSource | undefined
  /**
   * The desktop workspace tab commands (`docs/PRODUCT.md` §27); the browser passes none. `ready` mirrors
   * whether the menu offers them, and `run` performs one after the panel has closed.
   */
  workspaceTabs?: { readonly ready: boolean; run(command: WorkspaceTabCommand): void } | undefined
}) {
  const { store, vimEnabled, vimMode, commandState, alwaysOnTop, toggleAlwaysOnTop, applyVimEnabled, showView } =
    options
  const shortcuts = options.shortcuts ?? APPLE_SHORTCUTS
  const blocked = options.blocked ?? false
  const { lineNumbers, applyLineNumbers } = options
  const beforeOpen = options.beforeOpen
  const beforeMenuViewChange = options.beforeMenuViewChange
  const { isEditorComposing } = options
  const searchCommand = options.searchCommand
  const showAbout = options.showAbout
  const menuCommands = options.menuCommands ?? emptyMenuCommands
  const menuEntries = useSyncExternalStore(menuCommands.subscribe, menuCommands.getSnapshot)
  const workspaceTabs = options.workspaceTabs
  const workspaceTabsReady = workspaceTabs?.ready === true
  const workspaceTabCount = useSyncExternalStore(
    store.subscribeWorkspaceTabs,
    () => store.getWorkspaceTabs().tabs.length,
  )
  const activeTabPinned = useSyncExternalStore(store.subscribeWorkspaceTabs, () => {
    const { tabs, active } = store.getWorkspaceTabs()
    return tabs[active]?.pinned === true
  })
  const activeTabClosable = useSyncExternalStore(store.subscribeWorkspaceTabs, () =>
    canCloseWorkspaceTab(store.getWorkspaceTabs()),
  )
  const [open, setOpen] = useState(false)
  const vimAvailable = options.vimAvailable ?? true
  const alwaysOnTopAvailable = options.alwaysOnTopAvailable ?? true
  const [targetTitle, setTargetTitle] = useState<string>()
  const [input, setInput] = useState('')
  const [selectedName, setSelectedName] = useState<string>()
  const [message, setMessage] = useState<string>()
  const [history, setHistory] = useState<string[]>([])
  const historyUpdates = useRef<Promise<string[]> | undefined>(undefined)
  const [appearance, setAppearance] = useState<CommandAppearance>('system')
  const appearanceRevision = useRef(0)
  const appearanceCycle = useRef(Promise.resolve())
  const restore = useRef<() => void>(() => undefined)
  const inputRef = useRef<HTMLInputElement>(null)
  const bindInput = useCallback((element: HTMLInputElement | null): void => {
    inputRef.current = element
  }, [])
  const panelAccepted = useRef(false)
  const snapshot = store.getSnapshot()
  const starTarget = store.starTarget
  const starred = starTarget?.starred === true
  const marked = starTarget?.marked === true
  const canStar = starTarget !== undefined
  const imageToTextAvailable = store.imageToTextAvailable === true
  const view: 'agenda' | 'tree' =
    snapshot.status === 'ready' && snapshot.agendaNotebook !== undefined ? 'agenda' : 'tree'
  const commands = useMemo(
    () =>
      [
        ...availableCommands({
          vim: vimAvailable,
          alwaysOnTop: alwaysOnTopAvailable,
          imageToText: imageToTextAvailable,
          workspaceTabs: workspaceTabs !== undefined,
        }).map((command) =>
          command.name === 'toggle-star-node' || command.name === 'toggle-mark-node'
            ? { ...command, enabled: canStar }
            : command.name === 'toggle-pin-tab'
              ? { ...command, enabled: workspaceTabsReady }
              : command.name === 'close-tab'
                ? { ...command, enabled: workspaceTabsReady && activeTabClosable }
                : command.requires === 'workspaceTabs'
                  ? { ...command, enabled: workspaceTabsReady && workspaceTabCount > 1 }
                  : command,
        ),
        ...menuEntries,
      ].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    [
      vimAvailable,
      alwaysOnTopAvailable,
      imageToTextAvailable,
      menuEntries,
      canStar,
      workspaceTabs,
      workspaceTabsReady,
      workspaceTabCount,
      activeTabClosable,
    ],
  )
  const paletteCommands = useMemo(() => {
    if (workspaceTabs === undefined) return commands
    const context = {
      alwaysOnTop,
      appearance,
      vimEnabled,
      lineNumbers,
      view,
      starred,
      marked,
      tabPinned: activeTabPinned,
    }
    return commands.map((command) => ({ ...command, label: actionLabel(command, context) }))
  }, [
    workspaceTabs,
    commands,
    alwaysOnTop,
    appearance,
    vimEnabled,
    lineNumbers,
    view,
    starred,
    marked,
    activeTabPinned,
  ])
  const matches = useMemo(() => matchCommands(input, history, paletteCommands), [input, history, paletteCommands])
  const selected = open ? selectedCommandIndex(matches, selectedName) : 0
  useEffect(() => {
    if (message === undefined) return
    const timer = window.setTimeout(() => setMessage(undefined), 2000)
    return () => window.clearTimeout(timer)
  }, [message])
  const observeAppearance = useCallback((value: CommandAppearance): void => {
    appearanceRevision.current++
    setAppearance(value)
  }, [])
  useEffect(() => {
    const revision = appearanceRevision.current
    const unsubscribe = window.treeApi.onAppearanceChanged?.(observeAppearance)
    void window.treeApi
      .getAppearance()
      .then((value) => {
        if (appearanceRevision.current === revision) setAppearance(value)
      })
      .catch((error: unknown) => store.reportError(error))
    historyUpdates.current ??= window.treeApi
      .getCommandHistory()
      .then((value) => {
        const initial = normalizeCommandHistory(value)
        setHistory(initial)
        return initial
      })
      .catch((error: unknown) => {
        store.reportError(error)
        return []
      })
    return unsubscribe
  }, [observeAppearance, store])

  const close = useCallback(() => {
    setOpen(false)
    restore.current()
  }, [])

  const applyAppearance = useCallback(
    async (value: CommandAppearance): Promise<void> => {
      const revision = appearanceRevision.current
      await window.treeApi.setAppearance(value)
      // The adapter's change notification can be followed by a newer menu choice before this reply.
      if (appearanceRevision.current === revision) observeAppearance(value)
    },
    [observeAppearance],
  )

  const cycleAppearance = useCallback((): void => {
    // Read the latest choice, including native menu changes. Consecutive mappings must each
    // advance from the last completed write, not from a render or a stale preference read.
    appearanceCycle.current = appearanceCycle.current
      .then(async () => {
        const revision = appearanceRevision.current
        const appearance = await window.treeApi.getAppearance()
        if (appearanceRevision.current === revision) await applyAppearance(nextAppearance(appearance))
      })
      .catch((error: unknown) => store.reportError(error))
  }, [applyAppearance, store])

  const showAgenda = useCallback(async () => showView('agenda'), [showView])
  const showTree = useCallback(async () => showView('tree'), [showView])

  const menuViewCommands = useMemo(() => {
    const runViewCommand = async (command: () => Promise<void>): Promise<void> => {
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null) return
      if (open) close()
      beforeMenuViewChange?.()
      await command()
    }
    return {
      showAgenda: () => runViewCommand(showAgenda),
      showTree: () => runViewCommand(showTree),
    }
  }, [open, close, beforeMenuViewChange, showAgenda, showTree])

  const run = useCallback(
    async (command: ApplicationCommand | undefined, source: 'panel' | 'leader' = 'panel') => {
      const fromPanel = source === 'panel'
      if (fromPanel && panelAccepted.current) return
      if (command?.enabled === false) return
      if (command !== undefined && menuEntries.some((entry) => entry.name === command?.name)) {
        const current = menuCommands.getSnapshot().find((entry) => entry.name === command?.name)
        if (current === undefined || current.enabled === false || current.description !== command?.description) return
        command = current
      }
      if (fromPanel) {
        panelAccepted.current = true
        close()
      }
      if (command === undefined) {
        if (fromPanel) setMessage(`Not a command: ${input.trim()}`)
        return
      }
      try {
        await command.run(
          {
            toggleStarNode: async () => {
              store.toggleStarNode()
            },
            toggleMarkNode: async () => {
              store.toggleMarkNode()
            },
            toggleKeyword: async () => {
              // Closing the panel has already restored the editor and its selection.
              const active = document.activeElement
              const snapshot = store.getSnapshot()
              if (snapshot.status !== 'ready') return
              // On the selected keyword heading the command removes that keyword (§20.16.4).
              if (snapshot.keywordView?.headingSelected === true) {
                store.toggleKeywordPhrase(snapshot.keywordView.label)
                return
              }
              if (!(active instanceof HTMLElement) || !active.matches('.node-input')) return
              const { start, end } = getSelectionRange(active)
              store.toggleKeyword(snapshot.focus.nodeId, start, end)
            },
            reindexAllImages: async () => store.reindexAllImages(),
            showAbout: async () => {
              showAbout?.()
            },
            find: async () => searchCommand?.('find'),
            findNext: async () => searchCommand?.('next'),
            findPrevious: async () => searchCommand?.('previous'),
            searchAllNodes: async () => searchCommand?.('all'),
            workspaceTab: async (tabCommand) => {
              // Closing the panel has already restored the editor, whose caret the tab being left keeps.
              workspaceTabs?.run(tabCommand)
            },
            quit: () => window.treeApi.quit(),
            setVimEnabled: applyVimEnabled,
            setLineNumbers: applyLineNumbers,
            showAgenda,
            showTree,
            toggleAlwaysOnTop,
            setAppearance: applyAppearance,
          },
          { alwaysOnTop, appearance, vimEnabled, lineNumbers, view, starred, marked },
        )
        if (fromPanel && command.name !== 'quit') {
          const name = command.name
          const next = (historyUpdates.current ?? Promise.resolve([])).then((previous) => {
            const updated = rememberCommand(previous, name)
            setHistory(updated)
            return updated
          })
          historyUpdates.current = next
          store.queueCommandHistoryWrite(async () => window.treeApi.setCommandHistory(await next))
        }
      } catch (error) {
        store.reportError(error)
      }
    },
    [
      close,
      starred,
      marked,
      searchCommand,
      showAbout,
      input,
      alwaysOnTop,
      appearance,
      store,
      toggleAlwaysOnTop,
      applyVimEnabled,
      applyLineNumbers,
      applyAppearance,
      lineNumbers,
      vimEnabled,
      view,
      showAgenda,
      showTree,
      menuCommands,
      menuEntries,
      workspaceTabs,
    ],
  )

  const openPanel = useCallback(() => {
    if (blocked || open || store.getSnapshot().status === 'loading') return
    clearPending(commandState)
    beforeOpen?.()
    const active = document.activeElement
    const target = store.starTarget
    const current = store.getSnapshot()
    const targetEditor =
      active instanceof HTMLElement &&
      active.matches('.node-input') &&
      target !== undefined &&
      (active.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId === target.id ||
        (active.matches('.current-parent-input') &&
          current.status === 'ready' &&
          current.location.currentParentId === target.id))
    setTargetTitle(targetEditor ? nodeText(active) : target?.text)
    restore.current = captureFocusRestoration(active, 'native')
    setInput('')
    setSelectedName(undefined)
    panelAccepted.current = false
    setOpen(true)
  }, [blocked, open, store, commandState, beforeOpen])

  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (blocked) return
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return
      if (message !== undefined) setMessage(undefined)
      if (open) {
        if (event.key === 'Escape' || (event.key === 'Backspace' && input === '')) {
          event.preventDefault()
          event.stopImmediatePropagation()
          close()
        } else if (event.key === 'Enter') {
          event.preventDefault()
          event.stopImmediatePropagation()
          void run(matches[selected])
        } else if (
          event.key === 'ArrowDown' ||
          event.key === 'ArrowUp' ||
          (event.ctrlKey && (event.key === 'n' || event.key === 'p'))
        ) {
          event.preventDefault()
          event.stopImmediatePropagation()
          const direction = event.key === 'ArrowDown' || event.key === 'n' ? 1 : -1
          setSelectedName((name) => {
            const index = selectedCommandIndex(matches, name)
            return matches[moveSuggestionIndex(index, direction, matches.length)]?.name
          })
        }
        return
      }
      const target = event.target
      const shortcut =
        event.key.toLowerCase() === 'p' &&
        event.shiftKey &&
        shortcuts.isPrimary(event) &&
        !shortcuts.hasNonPrimaryCtrl(event) &&
        !event.altKey
      const colon =
        event.key === ':' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        vimEnabled &&
        vimMode === 'normal' &&
        !isEditorComposing(target) &&
        !(target instanceof Element && target.closest('.search-input-line')) &&
        // This listener runs before the Leader handler, which discards an unmatched continuation.
        !hasLiveVimLeader(commandState, event.timeStamp)
      if (
        (!shortcut && !colon) ||
        event.isComposing ||
        store.getSnapshot().status === 'loading' ||
        !(target instanceof Element) ||
        target.closest('[role="dialog"]')
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      openPanel()
    }
    document.addEventListener('keydown', keydown, true)
    return () => document.removeEventListener('keydown', keydown, true)
  }, [
    blocked,
    open,
    input,
    selected,
    matches,
    run,
    close,
    message,
    vimEnabled,
    vimMode,
    commandState,
    isEditorComposing,
    store,
    shortcuts,
    beforeOpen,
    openPanel,
  ])

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus({ preventScroll: true })
    const outside = (event: PointerEvent): void => {
      if (
        event.target instanceof Element &&
        event.target.closest('.action-palette, .command-panel, .command-input-line')
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.button === 0) {
        // Only suppress this gesture's click. A canceled drag must not consume a later click.
        const gesture = new AbortController()
        const cancel = (): void => gesture.abort()
        document.addEventListener('pointerdown', cancel, { capture: true, once: true, signal: gesture.signal })
        document.addEventListener('pointercancel', cancel, { capture: true, once: true, signal: gesture.signal })
        window.addEventListener('blur', cancel, { once: true, signal: gesture.signal })
        document.addEventListener(
          'click',
          (click) => {
            click.preventDefault()
            click.stopImmediatePropagation()
            cancel()
          },
          { capture: true, once: true, signal: gesture.signal },
        )
      }
      close()
    }
    const focusout = (event: FocusEvent): void => {
      if (event.relatedTarget instanceof Element && event.relatedTarget.closest('.command-panel, .command-input-line'))
        return
      // Switching to another application blurs the input too; the panel stays open and regains focus on return.
      if (!document.hasFocus()) return
      close()
    }
    document.addEventListener('pointerdown', outside, true)
    inputRef.current?.addEventListener('blur', focusout)
    const inputElement = inputRef.current
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      inputElement?.removeEventListener('blur', focusout)
    }
  }, [open, close])

  return {
    targetTitle,
    openPanel,
    cycleAppearance,
    menuViewCommands,
    showAgenda,
    showTree,
    open,
    input,
    selected,
    message,
    bindInput,
    matches,
    total: commands.length,
    context: { alwaysOnTop, appearance, vimEnabled, lineNumbers, view, starred, marked, tabPinned: activeTabPinned },
    runFileCommand: (name: 'export-notes' | 'import-notes'): Promise<void> => {
      // The browser picker must be opened on the same trusted key event, without deferring.
      return run(
        menuCommands.getSnapshot().find((entry) => entry.name === name),
        'leader',
      )
    },
    changeInput: (value: string) => {
      setInput(value)
      setSelectedName(undefined)
    },
    run: (command: ApplicationCommand) => {
      void run(command)
    },
  }
}
