import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { emptyMenuCommands, type MenuCommandSource } from '../application/menu-commands'
import {
  availableCommands,
  standardPanelCommands,
  type StandardCommandSource,
  actionLabel,
  matchCommands,
  normalizeCommandHistory,
  rememberCommand,
  type ApplicationCommand,
  type CommandAppearance,
} from '../application/command-registry'
import type { EditorStore } from '../application/editor-store'
import type { VimTextCommandState } from './vim-session-finish'
import { clearPending } from './vim-command-state'
import { moveSuggestionIndex } from './completion-controller'
import { captureFocusRestoration } from './editor-dom'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'
import { quitTree } from './application-commands'

function selectedCommandIndex(matches: readonly ApplicationCommand[], name: string | undefined): number {
  if (name === undefined) return 0
  const index = matches.findIndex((command) => command.name === name)
  return Math.max(0, index)
}

export function useCommandPanel(options: {
  standard?: StandardCommandSource | undefined
  readOnly?: boolean
  showAbout?: (() => void) | undefined
  showArchive?: () => void
  openSearch?: () => void
  store: EditorStore
  vimEnabled: boolean
  getVimState(): Pick<VimTextCommandState, 'mode' | 'commandState'> | undefined
  isEditorComposing(target: EventTarget | null): boolean
  alwaysOnTop: boolean
  /** A compact window always floats, so its command is shown but unavailable. */
  alwaysOnTopLocked: boolean
  toggleAlwaysOnTop(): Promise<void>
  applyVimEnabled(value: boolean): Promise<void>
  lineNumbers: boolean
  applyLineNumbers(value: boolean): Promise<void>
  beforeOpen?: () => void
  /** Captures the focus and selection that closing the panel returns to. */
  captureReturn?: () => () => void
  shortcuts?: ShortcutProfile
  menuCommands?: MenuCommandSource | undefined
  /** Whether the workspace accepts its commands (`docs/PRODUCT.md` §27), such as Show Archive. */
  workspaceReady: boolean
}) {
  const { store, vimEnabled, getVimState, alwaysOnTop, toggleAlwaysOnTop, applyVimEnabled } = options
  const shortcuts = options.shortcuts ?? APPLE_SHORTCUTS
  const { lineNumbers, applyLineNumbers, alwaysOnTopLocked } = options
  const { beforeOpen, captureReturn } = options
  const { isEditorComposing } = options
  const openSearch = options.openSearch
  const showAbout = options.showAbout
  const showArchive = options.showArchive
  const menuCommands = options.menuCommands ?? emptyMenuCommands
  const menuEntries = useSyncExternalStore(menuCommands.subscribe, menuCommands.getSnapshot)
  const workspaceReady = options.workspaceReady
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [selectedName, setSelectedName] = useState<string>()
  const [message, setMessage] = useState<string>()
  const [history, setHistory] = useState<string[]>([])
  const historyUpdates = useRef<Promise<string[]> | undefined>(undefined)
  const [appearance, setAppearance] = useState<CommandAppearance>('system')
  const appearanceRevision = useRef(0)
  const restore = useRef<() => void>(() => undefined)
  const inputRef = useRef<HTMLInputElement>(null)
  const bindInput = useCallback((element: HTMLInputElement | null): void => {
    inputRef.current = element
  }, [])
  const panelAccepted = useRef(false)
  const starTarget = options.readOnly ? undefined : store.starTarget
  const starred = starTarget?.starred === true
  const canStar = starTarget !== undefined
  const imageToTextAvailable = store.imageToTextAvailable === true
  const commands = useMemo(
    () =>
      [
        ...availableCommands({ imageToText: imageToTextAvailable }).map((command) =>
          command.name === 'toggle-star-node'
            ? { ...command, enabled: canStar }
            : command.name === 'toggle-always-on-top'
              ? { ...command, enabled: !alwaysOnTopLocked }
              : command.workspace === true
                ? { ...command, enabled: workspaceReady }
                : command,
        ),
        ...standardPanelCommands(options.standard),
        ...menuEntries,
      ].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    [imageToTextAvailable, menuEntries, options.standard, canStar, workspaceReady, alwaysOnTopLocked],
  )
  const paletteCommands = useMemo(
    () => commands.map((command) => ({ ...command, label: actionLabel(command) })),
    [commands],
  )
  const matches = useMemo(() => matchCommands(input, history, paletteCommands), [input, history, paletteCommands])
  const selected = open ? selectedCommandIndex(matches, selectedName) : 0
  useEffect(() => {
    if (message === undefined) return
    const timer = window.setTimeout(() => setMessage(undefined), 5_000)
    return () => window.clearTimeout(timer)
  }, [message])
  const observeAppearance = useCallback((value: CommandAppearance): void => {
    appearanceRevision.current++
    setAppearance(value)
  }, [])
  useEffect(() => {
    const revision = appearanceRevision.current
    const unsubscribe = window.treeApi.onAppearanceChanged(observeAppearance)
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
    // Returning the focus moves it out of the panel, which asks to close again.
    const returnFocus = restore.current
    restore.current = () => undefined
    returnFocus()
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

  const run = useCallback(
    async (command: ApplicationCommand | undefined) => {
      if (panelAccepted.current) return
      if (command?.enabled === false) return
      if (command !== undefined && menuEntries.some((entry) => entry.name === command?.name)) {
        const current = menuCommands.getSnapshot().find((entry) => entry.name === command?.name)
        if (current === undefined || current.enabled === false || current.description !== command?.description) return
        command = current
      }
      panelAccepted.current = true
      close()
      if (command === undefined) {
        setMessage(`Not a command: ${input.trim()}`)
        return
      }
      try {
        await command.run(
          {
            toggleStarNode: async () => {
              store.toggleStarNode()
            },
            reindexAllImages: async () => store.reindexAllImages(),
            showArchive: async () => showArchive?.(),
            showAbout: async () => {
              showAbout?.()
            },
            searchAllNodes: async () => openSearch?.(),
            quit: () => quitTree(store),
            setVimEnabled: applyVimEnabled,
            setLineNumbers: applyLineNumbers,
            toggleAlwaysOnTop,
            setAppearance: applyAppearance,
          },
          { alwaysOnTop, appearance, vimEnabled, lineNumbers, starred },
        )
        if (command.name !== 'quit') {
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
      openSearch,
      showAbout,
      showArchive,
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
      menuCommands,
      menuEntries,
    ],
  )

  const openPanel = useCallback(() => {
    if (open || store.getSnapshot().status === 'loading') return
    const vim = getVimState()
    if (vim !== undefined) clearPending(vim.commandState)
    beforeOpen?.()
    restore.current = captureReturn?.() ?? captureFocusRestoration(document.activeElement, 'native')
    setInput('')
    setSelectedName(undefined)
    panelAccepted.current = false
    setOpen(true)
  }, [open, store, getVimState, beforeOpen, captureReturn])

  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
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
      const vim = getVimState()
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
        vim?.mode === 'normal' &&
        vim.commandState.pending?.awaiting === undefined &&
        !isEditorComposing(target)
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
    open,
    input,
    selected,
    matches,
    run,
    close,
    message,
    vimEnabled,
    getVimState,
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
    openPanel,
    open,
    input,
    selected,
    message,
    /**
     * Search drops the status message as it opens, like any other keystroke. A message that stays up would be
     * cleared by the first key pressed in Search, and that render replaces the Search key listener while the key is
     * still being dispatched, so Search would miss it.
     */
    dismissMessage: () => setMessage(undefined),
    bindInput,
    matches,
    total: commands.length,
    context: {
      alwaysOnTop,
      appearance,
      vimEnabled,
      lineNumbers,
      starred,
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
