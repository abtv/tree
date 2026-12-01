import type { TreeNode } from './document'

/** Limits on generated content and independent undo steps in a single Vim command (§20.2.16, §20.2.19). */
export const MAX_VIM_REPEAT_TEXT_UNITS = 1_048_576
export const MAX_VIM_PUT_NODES = 10_000
export const MAX_VIM_STRUCTURAL_REPEATS = 100

export function canRepeatVimText(text: string, copies: number): boolean {
  return copies === 1 || text.length * copies <= MAX_VIM_REPEAT_TEXT_UNITS
}

/** Count one copy, stopping as soon as all requested copies would exceed either limit. */
export function canRepeatVimForest(nodes: readonly TreeNode[], copies: number): boolean {
  if (copies === 1) return true
  if (!Number.isSafeInteger(copies) || copies < 1 || copies > MAX_VIM_PUT_NODES) return false

  let nodesLeft = Math.floor(MAX_VIM_PUT_NODES / copies)
  let textLeft = Math.floor(MAX_VIM_REPEAT_TEXT_UNITS / copies)
  function fits(forest: readonly TreeNode[]): boolean {
    for (const node of forest) {
      nodesLeft -= 1
      textLeft -= node.text.length
      if (nodesLeft < 0 || textLeft < 0 || !fits(node.children)) return false
    }
    return true
  }

  return fits(nodes)
}
