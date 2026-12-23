import { moveCharacterOffset } from '../domain/text-characters'
import { pointerCellTransition, pointerSelectionTransition } from './vim-caret-transition'
import type { VimMode } from './vim-editing'

/**
 * The owner of a primary pointer press held on the page (ADR 0014, architecture §8.3.3–8.3.4).
 *
 * While the primary button is held on a node editor, the native press owns that editor's selection:
 * it places the caret at the press and extends it as the pointer drags. The press record says how
 * the mode follows that selection and how the release settles it (PRODUCT §20.2.6). A key typed
 * while the press is held gives it up: until its pointer is released, the selection stays the one
 * the keyboard left.
 *
 * The owner reads the page only through {@link HeldPressFacts}, exactly where the listeners read it,
 * and returns what the page must do as ordered {@link HeldPressEffect} data. `E` is an opaque editor
 * reference compared by identity, because an editor element can be replaced under the same node.
 */

/** The pointer that holds the press. A mouse event dispatched as a pointer event has no id or type. */
export interface HeldPointer {
  readonly id: number | undefined
  readonly type: string | undefined
}

/** A press held on the text of a node editor. */
export interface TextPress<E> {
  readonly input: E
  /** A mouse press without Command, Control or Option, whose selection decides the mode. */
  readonly ordinary: boolean
  /** A `Shift` press, which extends the selection. */
  readonly extending: boolean
  /**
   * The other editor that had the focus when an ordinary `Shift` press began. Chromium extends its
   * selection within that editor and returns the focus there, and the press then goes on with it.
   */
  readonly extended: E | undefined
  /** A text area's offset under the press, read before the native press moves the caret. */
  readonly pressOffset: number | undefined
  /**
   * The character under a single, unmodified press in Normal, character Visual or whole-node Visual
   * mode, which decides the mode and range by Vim's cell rule; a multi-click or `Shift` press leaves
   * it undefined and keeps the native selection's word, line or extension.
   */
  readonly pressCell: number | undefined
  /** The native drag's anchor boundary: the press's own, then the last one written, which Chromium keeps. */
  readonly anchorBoundary: number | undefined
  /** Where the held pointer was last seen. */
  readonly point: Point
  /** The mode the press last followed its selection into. */
  readonly followedMode: 'normal' | 'visual' | undefined
}

/** The focused editor's selection as a move of a press that a key gave up found it. */
export interface KeptSelection<E> {
  readonly input: E
  readonly text: string
  readonly anchor: number
  readonly focus: number
}

export type HeldPress<E> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'held'; readonly pointer: HeldPointer; readonly text: TextPress<E> | undefined }
  | { readonly kind: 'keyed'; readonly pointer: HeldPointer; readonly kept: KeptSelection<E> | undefined }

export interface Point {
  readonly x: number
  readonly y: number
}

/** The page as the owner reads it. Each read happens only where a decision needs it. */
export interface HeldPressFacts<E> {
  mode(): VimMode
  /** The registered node editor that contains a press target, if any. */
  editorContaining(target: unknown): E | undefined
  hasFocus(editor: E): boolean
  /** The registered node editor that has focus, if any. */
  focusedEditor(): E | undefined
  /** A text area's offset under the point; undefined for an editor that is not a text area. */
  textAreaOffsetAt(editor: E, point: Point): number | undefined
  cellAt(editor: E, point: Point): number
  hasMultiCharacterSelection(editor: E): boolean
  isSelectionWithin(editor: E): boolean
  selectionEndpoints(editor: E): { anchor: number; focus: number }
  text(editor: E): string
  /** The node an editor shows, while the editor is registered and the document is ready. */
  node(editor: E): PressedNode | undefined
  /** The selection a held drag has made, directed by where its pointer was last seen. */
  pointerEndpoints(editor: E, press: TextPress<E>): { anchor: number; focus: number }
  /**
   * The boundary the native press anchored its drag at: a text area reports no direction, so the
   * offset under the press, read before the press, names it.
   */
  nativeAnchor(editor: E, pressOffset: number | undefined): number
  /** The native drag has extended a selection from its anchor. */
  dragExtended(editor: E): boolean
}

/** The document node an editor shows. */
export interface PressedNode {
  readonly id: string
  readonly text: string
  /** The node has an image attachment. */
  readonly image: boolean
}

/**
 * What the page does, in order, after a transition returns. Every effect but the guarded redraws and
 * the whole-node Visual click caret is decided by the owner from facts read before any write. The
 * hook turns the character of `place-caret` into a caret state against the caret authority when it
 * runs the effect.
 */
export type HeldPressEffect<E> =
  /** Character Visual mode ends for Normal mode, with its range. */
  | { readonly kind: 'leave-visual' }
  /** An ordinary press collapses the editor's selection before the native press handles it. */
  | { readonly kind: 'collapse'; readonly input: E }
  /** The editor's native selection becomes this exact range. */
  | { readonly kind: 'select'; readonly input: E; readonly anchor: number; readonly focus: number }
  /**
   * The caret moves to a character the pointer chose, an explicit new caret intent. `keepSelection`
   * leaves the native selection as it is; otherwise the Normal block is drawn there.
   */
  | {
      readonly kind: 'place-caret'
      readonly node: PressedNode
      readonly cursor: number
      readonly keepSelection: boolean
    }
  /** The character Visual range follows the press. */
  | {
      readonly kind: 'visual-range'
      readonly node: PressedNode
      readonly anchor: number
      readonly focus: number
    }
  /** The Vim mode changes. */
  | { readonly kind: 'change-mode'; readonly mode: 'normal' | 'visual' }
  /** A click on node text ends whole-node Visual mode and its pending command for Normal mode. */
  | { readonly kind: 'end-node-visual' }
  /**
   * In whole-node Visual mode a key leaves the caret under the pointer, as the click would have;
   * `collapse` keeps the mode's collapsed caret, and only Escape leaves the Normal block.
   */
  | { readonly kind: 'click-caret'; readonly press: TextPress<E>; readonly collapse: boolean }
  /** The selection the keyboard left is written back. */
  | { readonly kind: 'restore'; readonly input: E; readonly anchor: number; readonly focus: number }
  /** In Normal mode a selection that grew without a move gives way to the caret authority's block. */
  | { readonly kind: 'redraw-authority-block' }
  /** The focused editor draws its Normal block again. */
  | { readonly kind: 'redraw-focused-block' }

export interface PressEvent {
  readonly button: number
  readonly pointer: HeldPointer
  readonly isPrimary: boolean
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
  readonly point: Point
  readonly target: unknown
}

export interface ReleaseEvent {
  readonly type: 'pointerup' | 'pointercancel' | 'blur'
  readonly pointerId: number | undefined
  /** Where a mouse release happened; another release, such as a lost window, has no point. */
  readonly point: Point | undefined
}

const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta']

type MutableTextPress<E> = { -readonly [K in keyof TextPress<E>]: TextPress<E>[K] }

const NONE: readonly never[] = []

export class HeldPressOwner<E> {
  private current: HeldPress<E> = { kind: 'idle' }

  get state(): HeldPress<E> {
    return this.current
  }

  /** Any press is held, including one that a key gave up or that a context menu took. */
  get isHeld(): boolean {
    return this.current.kind !== 'idle'
  }

  /** The native press owns this editor's selection, so its Normal block waits for the release. */
  ownsSelection(editor: E): boolean {
    if (this.current.kind !== 'held' || this.current.text === undefined) return false
    return this.current.text.input === editor || this.current.text.extended === editor
  }

  /**
   * A primary press. Another pointer's press leaves the held press alone, unless it is a mouse press
   * or a new primary pointer of the held type, which proves that the earlier press ended even if its
   * release was lost. A press that takes over ends that press without settling it.
   */
  press(event: PressEvent, facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    if (event.button !== 0) return NONE
    const held = this.current
    if (
      held.kind !== 'idle' &&
      event.pointer.id !== held.pointer.id &&
      event.pointer.type !== 'mouse' &&
      !(event.isPrimary && event.pointer.type === held.pointer.type)
    )
      return NONE
    const effects: HeldPressEffect<E>[] = []
    // Only a held press has a text press; the kind test narrows the type and decides nothing else.
    let mode = this.endFollowedVisual(held.kind === 'held' ? held.text : undefined, facts, effects)
    mode ??= facts.mode()
    const input = facts.editorContaining(event.target)
    const ordinary = event.pointer.type === 'mouse' && !event.metaKey && !event.ctrlKey && !event.altKey
    const text: TextPress<E> | undefined =
      input === undefined
        ? undefined
        : {
            input,
            ordinary,
            extending: event.shiftKey,
            extended: ordinary && event.shiftKey && !facts.hasFocus(input) ? facts.focusedEditor() : undefined,
            pressOffset: facts.textAreaOffsetAt(input, event.point),
            // A press in whole-node Visual mode is measured too: its release ends that mode and
            // then settles as a click in Normal mode.
            pressCell:
              ordinary && !event.shiftKey && (mode === 'normal' || mode === 'visual' || mode === 'visual-node')
                ? facts.cellAt(input, event.point)
                : undefined,
            anchorBoundary: undefined,
            point: event.point,
            followedMode: undefined,
          }
    this.current = { kind: 'held', pointer: event.pointer, text }
    // A cell press replaces a character Visual selection at once, so a press that then ends without
    // a release or a move, such as a cancelled pointer, never leaves Visual mode without a range.
    if (text?.pressCell !== undefined && mode === 'visual') {
      effects.push({ kind: 'leave-visual' })
      mode = 'normal'
    }
    // A press still in Visual mode here is modified, since an ordinary one left it above, so the
    // Visual test below returns for it too.
    if (input === undefined || event.shiftKey || (mode !== 'normal' && mode !== 'visual')) return effects
    if (!facts.hasFocus(input)) return effects
    // An ordinary press starts a new selection, as in Vim, rather than a native drag of a Visual or
    // Cmd+A range. A modified press keeps such a range for its own action.
    if ((mode === 'visual' || facts.hasMultiCharacterSelection(input)) && !ordinary) return effects
    effects.push({ kind: 'collapse', input })
    return effects
  }

  /** A double or triple click selects a word or a line natively, so it leaves the cell rule. */
  multiClick(detail: number): void {
    // Here and in the context menu, drag, key and release, the `held` test narrows the type: a press
    // a key gave up has no text press, so it would change nothing either way.
    const held = this.current
    if (held.kind === 'held' && held.text !== undefined && detail >= 2) this.mutable(held.text).pressCell = undefined
  }

  /**
   * A native menu can swallow the release, so the press stops owning the selection, and a press
   * that a key gave up stops keeping it, without restoring it.
   */
  contextMenu(facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    const held = this.current
    if (held.kind === 'idle') return NONE
    const effects: HeldPressEffect<E>[] = []
    if (held.kind === 'held') this.endFollowedVisual(held.text, facts, effects)
    this.current = { kind: 'held', pointer: held.pointer, text: undefined }
    return effects
  }

  /**
   * A press held long enough to move its node is a drag, which ends a Visual mode it followed. The
   * drag blurs the pressed editor, but the one that a `Shift` press extended keeps the focus, and
   * Chromium goes on extending its selection there. Such a press is given up as a key gives it up,
   * so the selection stays the one the drag left.
   */
  dragBegan(facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    const held = this.current
    if (held.kind !== 'held') return NONE
    const effects: HeldPressEffect<E>[] = []
    this.endFollowedVisual(held.text, facts, effects)
    const extended = held.text?.extended
    if (extended !== undefined && facts.hasFocus(extended))
      this.current = { kind: 'keyed', pointer: held.pointer, kept: undefined }
    return effects
  }

  /**
   * A move of the held pointer. After a key gave up the press, it records the focused editor's
   * selection, because Chromium changes the selection only after it dispatches the move. A cell
   * press follows the pointer itself: the character under it can change while the native selection
   * stays the same, and a write here precedes the native extension that keeps it.
   */
  move(pointerId: number | undefined, point: Point, facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    const held = this.current
    if (held.kind === 'idle' || pointerId !== held.pointer.id) return NONE
    if (held.kind === 'keyed') {
      if (held.kept !== undefined) return NONE
      const input = facts.focusedEditor()
      if (input !== undefined && facts.isSelectionWithin(input))
        this.current = { ...held, kept: { input, text: facts.text(input), ...facts.selectionEndpoints(input) } }
      return NONE
    }
    const text = held.text
    if (text === undefined) return NONE
    this.mutable(text).point = point
    const effects: HeldPressEffect<E>[] = []
    if (text.pressCell !== undefined && this.holdsFocusedEditor(text, facts)) this.settle(text, false, facts, effects)
    return effects
  }

  /**
   * The native press extends the selection after its move event, so the selection change is when
   * a held native press has a new selection to follow. After a key gave up the press, the browser
   * goes on extending its drag, and the selection stays the keyboard's.
   */
  selectionChange(facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    const held = this.current
    if (held.kind === 'keyed') return [...this.restore(facts), { kind: 'redraw-authority-block' }]
    if (held.kind !== 'held' || held.text === undefined || !this.holdsFocusedEditor(held.text, facts)) return NONE
    const effects: HeldPressEffect<E>[] = []
    this.settle(held.text, false, facts, effects)
    return effects
  }

  /**
   * A key acts on the selection the keyboard left. In Normal, character Visual and whole-node Visual
   * mode a key that is not a modifier alone gives up an ordinary press held on the focused editor:
   * it settles the press as its release would, and neither a later move nor the release settles it
   * again (PRODUCT §20.2.6).
   */
  keyDown(key: string, facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    const effects: HeldPressEffect<E>[] = [...this.restore(facts)]
    const held = this.current
    if (held.kind !== 'held' || held.text === undefined || !this.holdsFocusedEditor(held.text, facts)) return effects
    if (MODIFIER_KEYS.includes(key)) return effects
    const mode = facts.mode()
    if (mode !== 'normal' && mode !== 'visual' && mode !== 'visual-node') return effects
    this.current = { kind: 'keyed', pointer: held.pointer, kept: undefined }
    // Whole-node Visual mode follows no text selection, so the key leaves the press as the click
    // its release would have been.
    if (mode === 'visual-node') effects.push({ kind: 'click-caret', press: held.text, collapse: key !== 'Escape' })
    else this.settle(held.text, true, facts, effects, mode)
    return effects
  }

  /**
   * The press ends: its pointer's release or cancel, or a lost window. Another pointer's release
   * leaves it in place. A release on the focused pressed editor ends whole-node Visual mode, as a
   * click ends Visual mode in Vim; a mouse release of an ordinary press settles it, and any other end
   * ends a Visual mode it followed.
   */
  release(event: ReleaseEvent, facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    const held = this.current
    if (event.type !== 'blur' && held.kind !== 'idle' && event.pointerId !== held.pointer.id) return NONE
    const effects: HeldPressEffect<E>[] = []
    const text = held.kind === 'held' ? held.text : undefined
    let mode: VimMode | undefined
    if (event.type === 'pointerup' && text !== undefined && facts.hasFocus(text.input)) {
      if (facts.mode() === 'visual-node') {
        effects.push({ kind: 'end-node-visual' })
        mode = 'normal'
      }
    }
    if (
      event.point !== undefined &&
      event.type === 'pointerup' &&
      text !== undefined &&
      this.holdsFocusedEditor(text, facts)
    ) {
      this.mutable(text).point = event.point
      this.settle(text, true, facts, effects, mode)
    } else this.endFollowedVisual(text, facts, effects, mode)
    if (held.kind === 'idle') return effects
    this.current = { kind: 'idle' }
    if (held.kind === 'keyed') effects.push(...this.restoreKept(held.kept, facts), { kind: 'redraw-authority-block' })
    effects.push({ kind: 'redraw-focused-block' })
    return effects
  }

  /** The listeners that saw the press are gone. */
  reset(): void {
    this.current = { kind: 'idle' }
  }

  /**
   * An ordinary text press leaves character Visual mode for a selection and Normal mode for a caret.
   * The mode follows the selection while the press is held, as Vim's does during a drag, and the
   * release, or a key, settles it. Every fact is read before the effects write anything. `knownMode`
   * is the mode the effects before these leave, when the caller already knows it.
   */
  private settle(
    text: TextPress<E>,
    released: boolean,
    facts: HeldPressFacts<E>,
    effects: HeldPressEffect<E>[],
    knownMode?: VimMode,
  ): void {
    const mode = knownMode ?? facts.mode()
    if (mode !== 'normal' && mode !== 'visual') return
    const node = facts.node(text.input)
    if (node === undefined) return
    if (text.pressCell !== undefined) {
      this.settleCell(text, text.pressCell, node, mode, released, facts, effects)
      return
    }
    const endpoints = facts.pointerEndpoints(text.input, text)
    // A drag that left a rich field that is not editable also selected other nodes. The release keeps
    // the range within this node, so the mode, the highlight and the commands all use the same text;
    // a rewrite before it would reset the native drag.
    if (released && !facts.isSelectionWithin(text.input))
      effects.push({ kind: 'select', input: text.input, ...endpoints })
    const next = pointerSelectionTransition(node.text, endpoints)
    // A settled press has already left the state, so only a follow needs to record its mode.
    if (!released) this.mutable(text).followedMode = next.mode
    if (next.mode === 'normal') {
      if (mode === 'visual') effects.push({ kind: 'leave-visual' })
      // Chromium had no text to extend in the editor that had the focus and left the caret at an edge
      // of the pressed one, so the press is a click on the character under the pointer.
      if (released && text.extended !== undefined && text.input !== text.extended)
        effects.push({
          kind: 'place-caret',
          node,
          cursor: facts.cellAt(text.input, text.point),
          keepSelection: false,
        })
      return
    }
    effects.push(
      { kind: 'place-caret', node, cursor: next.focus, keepSelection: true },
      { kind: 'visual-range', node, anchor: next.anchor, focus: next.focus },
      { kind: 'change-mode', mode: 'visual' },
    )
  }

  /**
   * A single press decides by the characters under the press and the pointer, as Vim does, not by
   * the boundary nearest the pointer (PRODUCT §20.2.6). Chromium keeps an anchor written into the
   * drag it is extending as its base, so the pressed character stays selected in either direction;
   * it recomputes the moving end on every move, so only the release writes that end, which can lag
   * one character behind the pointer until then. The command-state range is always exact.
   */
  private settleCell(
    text: TextPress<E>,
    pressCell: number,
    node: PressedNode,
    mode: 'normal' | 'visual',
    released: boolean,
    facts: HeldPressFacts<E>,
    effects: HeldPressEffect<E>[],
  ): void {
    const input = text.input
    const next = pointerCellTransition(node.text, pressCell, facts.cellAt(input, text.point))
    if (released) {
      if (next.mode === 'visual')
        effects.push({ kind: 'select', input, anchor: next.anchorBoundary, focus: next.focusBoundary })
    } else {
      const press = this.mutable(text)
      press.followedMode = next.mode
      const nativeBase = text.anchorBoundary ?? facts.nativeAnchor(input, text.pressOffset)
      press.anchorBoundary = nativeBase
      // The anchor is written only where the native press chose another boundary, always with a
      // selected character after it, because Chromium turns a drag whose selection was rewritten as
      // a caret into a caret move, and only once the native drag has extended a selection. Before
      // that, Chromium has not yet chosen between extending and dragging a selection: a written
      // selection under the press would make it drag that text and cancel the pointer.
      const focus = next.mode === 'visual' ? next.focusBoundary : moveCharacterOffset(node.text, next.anchorBoundary, 1)
      const extending = facts.dragExtended(input)
      if (nativeBase !== next.anchorBoundary && focus !== next.anchorBoundary && extending) {
        effects.push({ kind: 'select', input, anchor: next.anchorBoundary, focus })
        press.anchorBoundary = next.anchorBoundary
      }
    }
    if (next.mode === 'normal') {
      if (mode === 'visual') effects.push({ kind: 'change-mode', mode: 'normal' })
      // The block is drawn on the pressed character, not at the boundary the native press chose.
      if (released) effects.push({ kind: 'place-caret', node, cursor: next.cursor, keepSelection: false })
      return
    }
    effects.push(
      { kind: 'place-caret', node, cursor: next.focus, keepSelection: true },
      { kind: 'visual-range', node, anchor: next.anchor, focus: next.focus },
      { kind: 'change-mode', mode: 'visual' },
    )
  }

  private holdsFocusedEditor(text: TextPress<E>, facts: HeldPressFacts<E>): boolean {
    if (text.extended !== undefined && facts.hasFocus(text.extended)) this.mutable(text).input = text.extended
    return text.ordinary && facts.hasFocus(text.input)
  }

  /**
   * Character Visual mode needs a selection, so a press that ends without settling ends a Visual
   * mode it followed. A command that changed the mode during the press keeps its own result.
   * Returns the mode the effects leave when this read it, so the caller need not read it again.
   */
  private endFollowedVisual(
    text: TextPress<E> | undefined,
    facts: HeldPressFacts<E>,
    effects: HeldPressEffect<E>[],
    knownMode?: VimMode,
  ): VimMode | undefined {
    const followed = text?.followedMode
    // Without a text press there is no followed mode, so either test alone would return here.
    if (text === undefined || followed === undefined) return undefined
    this.mutable(text).followedMode = undefined
    // A press that followed Normal mode never finds the mode Visual: only a key could change it,
    // and a key gives the press up.
    if (followed !== 'visual') return undefined
    const mode = knownMode ?? facts.mode()
    if (mode !== 'visual') return mode
    effects.push({ kind: 'leave-visual' })
    return 'normal'
  }

  private restore(facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    const held = this.current
    // Only a press a key gave up keeps a selection; for another one the restore below finds none.
    if (held.kind !== 'keyed') return NONE
    this.current = { ...held, kept: undefined }
    return this.restoreKept(held.kept, facts)
  }

  private restoreKept(kept: KeptSelection<E> | undefined, facts: HeldPressFacts<E>): readonly HeldPressEffect<E>[] {
    // An edit that no key started, such as a paste whose clipboard read was pending, wrote its own
    // caret into the changed text, which then stays.
    if (kept === undefined || !facts.hasFocus(kept.input) || facts.text(kept.input) !== kept.text) return NONE
    const live = facts.selectionEndpoints(kept.input)
    if (facts.isSelectionWithin(kept.input) && live.anchor === kept.anchor && live.focus === kept.focus) return NONE
    return [{ kind: 'restore', input: kept.input, anchor: kept.anchor, focus: kept.focus }]
  }

  private mutable(text: TextPress<E>): MutableTextPress<E> {
    return text as MutableTextPress<E>
  }
}
