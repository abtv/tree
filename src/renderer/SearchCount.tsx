import { useState } from 'react'
import { SearchPendingLabel } from './SearchPendingLabel'

export function SearchCount({
  pending,
  count,
  ordinal,
}: {
  pending: boolean
  count?: { readonly total: number; readonly capped: boolean } | undefined
  ordinal?: number | undefined
}): React.JSX.Element {
  const total = count?.total ?? 0
  const label = count?.capped ? '100+' : ordinal === undefined ? `${total}` : `${ordinal} / ${total}`
  const [completedLabel, setCompletedLabel] = useState(label)
  if (!pending && completedLabel !== label) setCompletedLabel(label)

  return (
    <span className="search-count" role="status" aria-busy={pending}>
      {pending ? <SearchPendingLabel previous={completedLabel} /> : label}
    </span>
  )
}
