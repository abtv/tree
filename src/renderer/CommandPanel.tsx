import { Fragment, useEffect, useRef } from 'react'
import { isNodeAction, type ApplicationCommand, type CommandContext } from '../application/command-registry'
import { APPLE_SHORTCUTS, type ShortcutProfile } from './shortcut-profile'
import { ArchiveIcon } from './ArchiveIcon'

export function CommandPanel({
  matches,
  selected,
  context,
  run,
  targetTitle,
  shortcuts = APPLE_SHORTCUTS,
}: {
  matches: readonly ApplicationCommand[]
  selected: number
  context: CommandContext
  run(command: ApplicationCommand): void
  targetTitle?: string | undefined
  shortcuts?: ShortcutProfile
}): React.JSX.Element {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected, matches])
  return (
    <div className="command-panel" role="listbox" aria-label="Application commands" id="command-panel" ref={panel}>
      {matches.map((command, index) => {
        const isNode = isNodeAction(command.name)
        return (
          <Fragment key={command.name}>
            {command.label && (index === 0 || isNode !== isNodeAction(matches[index - 1]?.name)) && (
              <div className="action-group" title={isNode ? targetTitle : undefined}>
                {isNode ? targetTitle || 'Selected node' : 'Workspace'}
              </div>
            )}
            <div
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
          </Fragment>
        )
      })}
    </div>
  )
}
