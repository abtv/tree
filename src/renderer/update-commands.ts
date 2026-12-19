import { MenuCommands, type MenuCommandSource } from '../application/menu-commands'
import type { TreeApi, UpdateCommandsState } from '../shared/ipc'
import { UpdateFeedback } from './update-feedback'

/** Combines desktop menu actions with the main process's authoritative update availability. */
export function installUpdateCommands(api: TreeApi, data: MenuCommandSource, reportError: (error: unknown) => void) {
  const updates = new MenuCommands()
  const feedback = new UpdateFeedback()
  let disposed = false
  let receivedEvent = false
  const publish = (state: UpdateCommandsState) => {
    if (disposed) return
    feedback.update(state.status ?? null)
    const action = state['download-update'] === undefined ? 'update-app' : 'download-update'
    updates.update(
      (['check-for-updates', action] as const).map((name) => ({
        name,
        enabled: state[name] === true,
        ...(name === action && {
          description:
            name === 'download-update'
              ? state.version
                ? `Download Update ${state.version}`
                : 'Download Update'
              : state.version
                ? `Restart and Install ${state.version}`
                : 'Restart and Install Update',
        }),
        run: () => (name === action ? api.runUpdateCommand(name, state.version) : api.runUpdateCommand(name)),
      })),
    )
  }
  publish({ 'check-for-updates': false, 'update-app': false })
  let snapshot = [...data.getSnapshot(), ...updates.getSnapshot()]
  const listeners = new Set<() => void>()
  const changed = () => {
    snapshot = [...data.getSnapshot(), ...updates.getSnapshot()]
    for (const listener of listeners) listener()
  }
  const stops = [data.subscribe(changed), updates.subscribe(changed)]
  const stopUpdates = api.onUpdateCommandsChanged((state) => {
    receivedEvent = true
    publish(state)
  })
  void api
    .getUpdateCommands()
    .then((state) => {
      if (!receivedEvent) publish(state)
    })
    .catch(reportError)
  return {
    feedback,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose: () => {
      disposed = true
      feedback.dismissError()
      stopUpdates()
      for (const stop of stops) stop()
      listeners.clear()
    },
  }
}
