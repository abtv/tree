import { useEffect, useSyncExternalStore } from 'react'
import type { UpdateFeedback } from './update-feedback'

/** Keeps background progress local to this leaf, without rerendering the editor. */
export function UpdateStatus({ feedback, hidden }: { feedback: UpdateFeedback; hidden: boolean }): React.JSX.Element {
  const message = useSyncExternalStore(feedback.subscribe, feedback.getSnapshot)
  useEffect(() => {
    if (hidden) feedback.dismissError()
  }, [feedback, hidden, message])

  if (hidden || message === null) return <span aria-hidden="true" className="status-bar-spacer" />
  return (
    <span className="status-bar-message update-status" role={message.error ? 'alert' : 'status'}>
      {message.text}
    </span>
  )
}
