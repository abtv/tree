import { useLayoutEffect, useState, type RefObject } from 'react'
import { createActiveLineHighlight } from './active-line-highlight'
import { getSelectionRange, nodeText } from './editor-dom'
import { visualActiveEnd } from './vim-command-state'
import type { VimTextCommandState } from './vim-session-finish'

export function useActiveLineHighlight(root: RefObject<HTMLElement | null>, vim: VimTextCommandState): () => void {
  const [highlight] = useState(createActiveLineHighlight)
  const refresh = (): void => highlight.update(root.current)

  useLayoutEffect(
    () =>
      highlight.mount(
        () => root.current,
        (input) =>
          vim.mode === 'visual'
            ? visualActiveEnd(vim.commandState, nodeText(input), getSelectionRange(input))
            : undefined,
      ),
    [highlight, root, vim],
  )
  useLayoutEffect(refresh)

  return refresh
}
