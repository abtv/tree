import { useContext, useEffect, useSyncExternalStore } from 'react'
import { HasStatusNotice } from './status-notice'
import type { UpdateFeedback } from './update-feedback'

/** Keeps background progress local to this leaf, without rerendering the editor. */
export function UpdateStatus({ feedback, hidden }: { feedback: UpdateFeedback; hidden: boolean }): React.JSX.Element {
  const message = useSyncExternalStore(feedback.subscribe, feedback.getSnapshot)
  const hasNotice = useContext(HasStatusNotice)
  const suppressed = hidden || hasNotice
  useEffect(() => {
    if (suppressed) feedback.dismissError()
  }, [feedback, suppressed, message])

  if (suppressed || message === null) return <span aria-hidden="true" className="status-bar-spacer" />
  return (
    <span className="status-bar-message update-status" role={message.error ? 'alert' : 'status'}>
      {message.text}
    </span>
  )
}
