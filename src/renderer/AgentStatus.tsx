import { useEffect, useState } from 'react'
import type { AgentRequestView } from '../application/editor-store-types'

// The status bar line for pending Claude requests (`docs/PRODUCT.md` §28.5).

function elapsed(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** The newest request of the tab: how long it runs, what Claude reports doing, and how to stop it. */
function PendingLine({ count, request }: { count: number; request: AgentRequestView }) {
  // The clock runs only while this tab has a pending request.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const parts = [
    count > 1 ? `Claude (${count})` : 'Claude',
    elapsed(Math.max(0, now - request.startedAt)),
    request.activity ?? 'starting',
    '⌥⌘P stops',
  ]
  return (
    <span className="agent-pending" role="status">
      {parts.join(' · ')}
    </span>
  )
}

/** The tab's pending-request line; every pending question's bullet shows as a ring, in whichever tab shows it. */
export function AgentStatus({ requests, tabId }: { requests: readonly AgentRequestView[]; tabId: number }) {
  // The bullet of each waiting question becomes a ring, and so does the focus dot drawn over the
  // bullet of the current row; a star keeps showing focus itself. A rule per question avoids passing
  // the pending set through every row; a constructed sheet is not inline style, so the content
  // security policy allows it. The mark is static: application styles use no time-based animation.
  const rows = requests.map((request) => `.node-row[data-node-id="${CSS.escape(request.nodeId)}"]`)
  const rules =
    rows.length === 0
      ? ''
      : `${rows.map((row) => `${row} .node-enter-control::before`).join(',\n')} {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--color-gutter-mark);
}
${rows.map((row) => `${row} .node-focus-marker:not(:has(~ .node-enter-control[data-starred='true']))`).join(',\n')} {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--color-text);
}`
  useEffect(() => {
    if (rules === '') return
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(rules)
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((adopted) => adopted !== sheet)
    }
  }, [rules])

  const own = requests.filter((request) => request.tabId === tabId)
  const latest = own.at(-1)
  return latest === undefined ? null : <PendingLine count={own.length} request={latest} />
}
