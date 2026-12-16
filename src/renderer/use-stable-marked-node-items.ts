import { useState } from 'react'
import type { Document } from '../domain/document'
import { markedNodeItems, sameMarkedNodeItems, type MarkedNodeItem } from '../application/marked-nodes'

const NONE: readonly MarkedNodeItem[] = []

/**
 * The marked nodes of the document, as the same array while their ids and titles stay the same, so typing anywhere but
 * in a marked node's own text does not draw the memoized marks pane again (`docs/PRODUCT.md` §22.1). A changed list replaces the kept one during render, as
 * React prescribes for state derived from props; only an actual change of the items renders again.
 */
export function useStableMarkedNodeItems(document: Document | undefined): readonly MarkedNodeItem[] {
  const next = document === undefined ? NONE : markedNodeItems(document)
  const [kept, setKept] = useState(next)
  if (sameMarkedNodeItems(next, kept)) return kept
  setKept(next)
  return next
}
