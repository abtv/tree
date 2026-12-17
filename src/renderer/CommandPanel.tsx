import { useEffect, useRef } from 'react'
import type { ApplicationCommand, CommandContext } from '../application/command-registry'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'
import { ArchiveIcon } from './ArchiveIcon'
import { NOTE_SIZE_COMMAND } from './note-size'

export function CommandPanel({
  matches,
  selected,
  context,
  run,
  shortcuts = APPLE_SHORTCUTS,
}: {
  matches: readonly ApplicationCommand[]
  selected: number
  context: CommandContext
  run(command: ApplicationCommand): void
  shortcuts?: ShortcutProfile
}): React.JSX.Element {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const reveal = () => panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    reveal()

    // The status bar can appear after the size command and shrink the list again.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reveal)
    if (panel.current) observer?.observe(panel.current)
    window.addEventListener(NOTE_SIZE_COMMAND, reveal)
    return () => {
      window.removeEventListener(NOTE_SIZE_COMMAND, reveal)
      observer?.disconnect()
    }
  }, [selected, matches])
  return (
    <div className="command-panel" role="listbox" aria-label="Application commands" id="command-panel" ref={panel}>
      {matches.map((command, index) => (
        <div
          key={command.name}
          id={`command-${command.name}`}
          role="option"
          aria-selected={index === selected}
          aria-disabled={command.enabled === false || undefined}
          className={`command-row${index === selected ? ' command-row-selected' : ''}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(command)}
        >
          {command.label && (
            <span aria-hidden="true" className="action-symbol">
              {command.name === 'toggle-mark-node' ? (
                <span className="node-mark" />
              ) : command.name === 'toggle-star-node' ? (
                '☆'
              ) : command.name === 'show-archive' ? (
                <ArchiveIcon />
              ) : null}
            </span>
          )}
          <span className="command-name" hidden={!!command.label}>
            {command.name}
          </span>
          <span className="command-description" title={command.name}>
            {command.label ?? command.description}
          </span>
          <span className="command-state">{command.active(context) ? '✓' : ''}</span>
          <span className="command-shortcut">
            {command.shortcut === undefined ? (command.shortcutLabel ?? '') : shortcuts.format(command.shortcut)}
          </span>
        </div>
      ))}
    </div>
  )
}
