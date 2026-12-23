import type { NodeForest, NodeVisualCommand } from '../application/editor-store'
import type { NodeFoldCommand } from '../application/expansion-state'
import type { VimMode } from './vim-editing'
import type { VimCaretState } from './vim-caret-transition'
import type { VimCommandState } from './vim-command-state'

export type VimTextChange =
  | { kind: 'number'; amount: number }
  | {
      kind: 'delete' | 'change' | 'yank'
      motion: string
      /** Set with the motion `x` of a character Visual change: the characters its dot repeat covers. */
      characters?: number
      insertedText?: string
      insertOffset?: number
      deleteCount?: number
    }
  | { kind: 'replace'; character: string }
  | {
      kind: 'substitute'
      insertedText?: string
      insertOffset?: number
      deleteCount?: number
    }
  | {
      kind: 'insert'
      entry: 'i' | 'a' | 'I' | 'A'
      insertedText?: string
      insertOffset?: number
      deleteCount?: number
    }
  | {
      kind: 'paste'
      after: boolean
      text: string
      /** Set for `gp` and `gP`: the caret goes to the character after the inserted text. */
      past?: boolean
    }
  /** A character Visual put. `replaced` counts whole characters (grapheme clusters), not UTF-16 code units. */
  | { kind: 'overwrite'; text: string; replaced: number }
  | {
      kind: 'case'
      mode: 'toggle' | 'lower' | 'upper'
      /** Set for `gu`, `gU`, and `g~`: the in-node motion or text object that selects the range. */
      motion?: string
      /** Set with the motion `x` of a character Visual change: the characters its dot repeat covers. */
      characters?: number
    }

export type VimStructuralChange =
  | { kind: 'structural-delete'; span: number }
  | {
      kind: 'structural-forest-put'
      position: 'before' | 'after'
      source: NodeForest
      /** Set for `gp` and `gP`: the node after the inserted nodes is selected. */
      past?: boolean
    }
  | { kind: 'structural-shift'; direction: 'in' | 'out'; span: number }
  | { kind: 'structural-join'; span: number }
  | { kind: 'structural-open'; position: 'before' | 'after'; text: string }
  | { kind: 'structural-child-open'; text: string }
  | {
      kind: 'structural-visual'
      command: Exclude<NodeVisualCommand, 'y'>
      span: number
      source?: NodeForest
      text?: string
    }

export type VimRepeatChange = VimTextChange | VimStructuralChange

export interface VimFindCommand {
  kind: 'f' | 'F' | 't' | 'T'
  character: string
}

/** `u`, `U`, and `~` are the case operators `gu`, `gU`, and `g~`. */
type VimPendingOperator = 'd' | 'y' | 'c' | 'u' | 'U' | '~'

type VimOperatorPending = {
  operator: VimPendingOperator
  prefix?: never
  awaiting?: never
}

type VimPrefixPending = {
  prefix: 'g' | 'i' | 'a' | 'z'
  operator?: VimPendingOperator
  awaiting?: never
}

type VimCharacterPending = {
  awaiting: 'f' | 'F' | 't' | 'T' | 'r'
  operator?: VimPendingOperator
  prefix?: never
}

/** Existing payload fields discriminate local assembly variants; undefined pending means idle. */
export type VimPendingCommand = VimOperatorPending | VimPrefixPending | VimCharacterPending

/**
 * The fold transitions the `z` keys request (`docs/PRODUCT.md` §20.2.15). The per-node commands act
 * on the selected node's own fold; the `-all` forms act on every fold in the current location.
 */
export type VimFoldCommand = NodeFoldCommand | 'close-all' | 'open-all'

export interface VimKeyboardState {
  mode: VimMode
  register: { current: VimRegister }
  /** The command-state owner; handlers read and write its fields and clear through its transitions. */
  commandState: VimCommandState
  beginInsert: (nodeId: string, baseline: string, position: number, change: VimTextChange) => void
  /**
   * Only Escape records the completed edit for dot. Interruptions discard both plain and structural
   * recording and keep the previous change.
   */
  finishInsert: (input: HTMLElement, completion?: 'escape') => void
  imageTextCursor: { current: number | undefined }
  getCaretState: (nodeId: string, cursor: number, imageActive: boolean) => VimCaretState
  /** Publish the complete Normal intent and project it through the hook's registered input. */
  applyCaretState: (
    nodeId: string,
    state: VimCaretState,
    fromFocus?: boolean,
    timing?: 'immediate' | 'after-edit' | 'preserve-selection',
  ) => void
  moveBoundary: (boundary: 'last' | 'parent') => void
  moveViewport: (nodeId: string, motion: VimViewportMotion, cursor: number) => void
  /** Reveal the final vertical destination after every caret or Visual endpoint step of a motion. */
  revealVerticalCaret: (visual?: { nodeId: string; cursor: number }) => void
  syncImageCaretToFocus: () => void
  setMode: (mode: VimMode) => void
  openAttachment: (attachmentId: string) => void
  setImageCaret: (nodeId: string, active: boolean, fromFocus?: boolean) => void
  scheduleCaret: (input: HTMLElement, cursor: number) => void
  nodeVisual: {
    enter: (nodeId: string) => boolean
    /** `steps` is ten for `J` and `K`. */
    move: (direction: 'up' | 'down' | 'first' | 'last', steps?: number) => void
    swap: () => void
    exit: () => void
    command: (command: NodeVisualCommand) => void
    /** `>` (`in`) or `<` (`out`) over the selected sibling range. */
    shift: (direction: 'in' | 'out', confineOutdentToCurrentParent?: boolean) => void
    /** `gJ` over the selected sibling range; leaves whole-node Visual mode on success. */
    join: () => void
    /** The selected whole-node range, for application commands such as `Cmd+Enter` that act on all of it. */
    selection: () => { anchorId: string; focusId: string } | undefined
  }
  /**
   * Character Visual `>` or `<`: moves the current node and keeps the character selection
   * `[start, end)` selected once the moved row has rendered.
   */
  shiftCurrentNode: (
    nodeId: string,
    direction: 'in' | 'out',
    selection: { start: number; end: number },
    cursor?: number,
    confineOutdentToCurrentParent?: boolean,
  ) => void
  /**
   * `dj`, `dk`, `yj`, `yk`, `cj`, and `ck` (`docs/PRODUCT.md` §20.2.11): the node and the next
   * sibling subtree in `direction`, clamped at the first and last sibling.
   */
  verticalOperator: (nodeId: string, operator: 'd' | 'y' | 'c', direction: 'down' | 'up') => void
  beginStructuralOpen: (position: 'before' | 'after') => void
  beginStructuralChildOpen: () => void
  /** `imageCaret` is whether the repeat starts with the caret on the selected node's image. */
  repeatStructural: (change: VimStructuralChange, cursor: number, imageCaret: boolean) => void
  fold: (command: VimFoldCommand, nodeId: string) => void
}

export type VimViewportMotion = 'top' | 'middle' | 'bottom' | 'half-up' | 'half-down'

export type VimRegister =
  | { kind: 'empty' }
  | { kind: 'text'; value: string }
  /** One or more sibling subtrees; a single yanked or deleted node is a forest of one. */
  | { kind: 'nodes'; value: NodeForest }
