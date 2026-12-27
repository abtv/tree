import {
  caretLineRect,
  caretWriteCount,
  getSelectionEndpoints,
  getSelectionRange,
  hasMultiCharacterSelection,
  retainTextareaLayout,
} from './editor-dom'
import { isNativeCtrlCaretKey } from './shortcut-profile'

interface CaretLine {
  input: HTMLElement
  line: number
}

/** Paint-only projection of the current caret. Never changes selection, focus or document state. */
export function createActiveLineHighlight() {
  let previous: HTMLElement | undefined
  let observed: HTMLElement | undefined
  let frame: number | undefined
  let resize: ResizeObserver | undefined
  let imageChanges: MutationObserver | undefined
  let mounted = false
  let readRoot: () => HTMLElement | null = () => null
  let readVisualEnd: (input: HTMLElement) => number | undefined = () => undefined
  let measured: CaretLine | undefined
  // At a soft wrap one position belongs to two lines, and no selection API tells which one paints the caret.
  // Chromium paints it at the start of the lower line unless a press or a line key put it on the upper one.
  // A caret that the application writes later ends that: `writes` is the write count at the press or key.
  let expected: { input: HTMLElement; line: number | 'upper'; writes: number | undefined } | undefined
  let layout: ReturnType<typeof retainTextareaLayout> | undefined

  const releaseLayout = (): void => {
    layout?.dispose()
    layout = undefined
  }

  const clearPaint = (): void => {
    previous?.removeAttribute('data-active-line')
    previous?.style.removeProperty('--active-line-top')
    previous?.style.removeProperty('--active-line-height')
    previous = undefined
  }

  const clear = (): void => {
    releaseLayout()
    clearPaint()
  }

  const observe = (element: HTMLElement | undefined, imageRow?: HTMLElement): void => {
    if (element === observed) return
    releaseLayout()
    resize?.disconnect()
    imageChanges?.disconnect()
    observed = element
    if (element !== undefined) resize?.observe(element)
    // AttachmentImage replaces the placeholder independently of App. Waiting for a resize
    // would paint the new outline with the old band for one frame.
    if (imageRow !== undefined) {
      imageChanges ??= new MutationObserver(updateEvent)
      imageChanges.observe(imageRow, { childList: true })
    }
  }

  const paint = (row: HTMLElement, top: number, height: number): void => {
    // Read the destination first. Removing the previous tint before measuring it forces a style pass.
    if (row !== previous) clearPaint()
    const nextTop = `${top}px`
    const nextHeight = `${height}px`
    if (row.style.getPropertyValue('--active-line-top') !== nextTop) row.style.setProperty('--active-line-top', nextTop)
    if (row.style.getPropertyValue('--active-line-height') !== nextHeight)
      row.style.setProperty('--active-line-height', nextHeight)
    if (!row.hasAttribute('data-active-line')) row.setAttribute('data-active-line', '')
    previous = row
  }

  const update = (root: HTMLElement | null = readRoot()): void => {
    const active = root?.ownerDocument.activeElement
    const input = active instanceof HTMLElement && active.matches('.node-input, .read-only-node') ? active : null
    const row = input?.closest<HTMLElement>('.node-row,.current-parent') ?? null
    if (root === null || input === null || row === null || !root.contains(row)) {
      // Chromium may temporarily select a button while the window is inactive.
      // Keep the last measured line until real focus returns or the row goes away.
      if (previous?.isConnected && root?.contains(previous) && !root.ownerDocument.hasFocus()) return
      observe(undefined)
      clear()
      return
    }

    if (row.querySelector('.node-input-image-caret')) {
      const image = row.querySelector<HTMLElement>('.attachment-image,.attachment-placeholder')
      observe(image ?? row, row)
      if (image === null) return clear()
      const bounds = image.getBoundingClientRect()
      if (bounds.height <= 0) return clear()
      const frame = image.closest<HTMLElement>('.attachment-image-caret')
      const frameStyle = frame === null ? undefined : getComputedStyle(frame)
      const outset =
        frameStyle === undefined || frameStyle.outlineStyle === 'none'
          ? 0
          : Math.max(
              0,
              (Number.parseFloat(frameStyle.outlineWidth) || 0) + (Number.parseFloat(frameStyle.outlineOffset) || 0),
            )
      const framedBounds = frame?.getBoundingClientRect() ?? bounds
      paint(row, framedBounds.top - row.getBoundingClientRect().top - outset, framedBounds.height + 2 * outset)
      return
    }

    observe(input)
    const bounds = input.getBoundingClientRect()
    const style = getComputedStyle(input)
    const height = Number.parseFloat(style.lineHeight)
    const inset = ['padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width'].reduce(
      (total, property) => total + (Number.parseFloat(style.getPropertyValue(property)) || 0),
      0,
    )
    if (!Number.isFinite(height) || bounds.height <= 0) return clear()

    const lineAt = (top: number): number => Math.max(0, Math.round((top - bounds.top) / height))
    const written = expected?.writes !== undefined && expected.writes !== caretWriteCount()
    const expectedLine = expected?.input === input && !written ? expected.line : undefined
    let rect: DOMRect | undefined
    if (bounds.height <= height + inset + 1) {
      // A single line needs no caret measurement or textarea mirror, but its row may be taller.
      releaseLayout()
      rect = bounds
    } else if (input.dataset.readOnlyLine !== undefined) {
      // An Archive row has no caret: it names a character on its selected display line.
      rect = caretLineRect(input, Number(input.dataset.readOnlyLine))
    } else if (input instanceof HTMLTextAreaElement) {
      const normal = root.classList.contains('vim-state-normal') && !hasMultiCharacterSelection(input)
      const visualEnd = readVisualEnd(input)
      const cursor =
        visualEnd ?? (normal || input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd)
      const last = input.value.length - 1
      // The textarea grows to fit its content, including an empty line after a final newline.
      // The last character needs no measurement either, unless it is that newline.
      if (cursor > last || (visualEnd === last && input.value[last] !== '\n')) {
        releaseLayout()
        rect = lastLineRect(bounds, style, height)
      } else {
        layout ??= retainTextareaLayout(input)
        const origin = bounds.top - input.scrollTop
        let top = origin + layout.highlightTop(cursor, bounds, height)
        const upper = lineAt(top) - 1
        if (
          (expectedLine === 'upper' || expectedLine === upper) &&
          !normal &&
          input.selectionStart === input.selectionEnd &&
          input.value[cursor - 1] !== '\n'
        ) {
          const before = origin + layout.highlightTop(cursor - 1, bounds, height)
          if (lineAt(before) === upper) top = before
        }
        rect = new DOMRect(bounds.left, top, bounds.width, height)
      }
    } else {
      const selection = input.ownerDocument.getSelection()
      if (selection !== null && selection.rangeCount > 0 && input.contains(selection.focusNode)) {
        const range = selection.getRangeAt(0).cloneRange()
        const rects = range.getClientRects()
        // The Normal block is one selected character; other selections follow their active end.
        if (root.classList.contains('vim-state-normal') && !hasMultiCharacterSelection(input)) rect = rects[0]
        else if (root.classList.contains('vim-state-visual')) {
          const visualEnd = readVisualEnd(input)
          const atStart =
            visualEnd === undefined ? selection.direction === 'backward' : visualEnd === getSelectionRange(input).start
          rect = rects[atStart ? 0 : rects.length - 1]
        } else {
          range.collapse(selection.direction === 'backward')
          rect = range.getClientRects()[0]
          if (rect !== undefined && selection.isCollapsed && lineAt(rect.top) !== expectedLine) {
            // The collapsed range reports the upper line of a wrap. The next character is on the lower one.
            const next = nextCharacterRect(input, range)
            if (next !== undefined && lineAt(next.top) > lineAt(rect.top)) rect = next
          }
          // Chromium exposes no range rectangle after the last child of a rich editor, a trailing BR among them.
          if (rect === undefined && getSelectionEndpoints(input).focus === input.textContent?.length) {
            rect = lastLineRect(bounds, style, height)
          }
        }
        range.detach()
      }
    }
    if (rect === undefined || rect.height === 0) return clear()
    const line = lineAt(rect.top)
    measured = { input, line }
    const top = bounds.top - row.getBoundingClientRect().top + line * height
    paint(row, top, height)
  }

  const schedule = (): void => {
    if (!mounted || frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      // The focus that a press moves writes a caret before the press places its own.
      if (expected !== undefined) expected.writes ??= caretWriteCount()
      update()
    })
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    const movesNativeCaret = event.key.startsWith('Arrow') || isNativeCtrlCaretKey(event)
    // On macOS Home, End, PageUp and PageDown leave the caret in place.
    if (!movesNativeCaret && !hasVimMotions(readRoot())) return
    const steps = movesNativeCaret ? lineKeySteps(event) : undefined
    // Keys can repeat before the next measurement. The line that the last one led to then stands in for it.
    const from = measured ?? expected
    expected =
      steps === undefined || from?.input !== event.target || typeof from.line !== 'number'
        ? undefined
        : { input: from.input, line: from.line + steps, writes: caretWriteCount() }
    measured = undefined
    // Chromium can paint a caret moved by this key, natively or by a Vim motion, before it reports the new selection.
    schedule()
  }

  const onPointerDown = (event: PointerEvent): void => {
    const target = event.target
    const input = event.button === 0 && target instanceof Element ? target.closest<HTMLElement>('.node-input') : null
    if (input === null) return
    const height = Number.parseFloat(getComputedStyle(input).lineHeight)
    const line = Math.floor((event.clientY - input.getBoundingClientRect().top) / height)
    expected = { input, line, writes: undefined }
    // A press in the focused editor changes no focus. Chromium reports its caret as late as for a key.
    schedule()
  }

  const onFocusOut = (event: FocusEvent): void => {
    const input = event.target
    // A text area that regains the focus paints its caret as a written one. A deactivated window keeps it as it was.
    if (input instanceof HTMLTextAreaElement && input === expected?.input && input.ownerDocument.hasFocus())
      expected = undefined
    schedule()
  }

  const onInput = (event: Event): void => {
    const input = event.target
    // A text area keeps the caret after a space typed at a wrap on the line that the space ends.
    const upper = input instanceof HTMLTextAreaElement && event instanceof InputEvent && event.data === ' '
    expected = upper ? { input, line: 'upper', writes: caretWriteCount() } : undefined
    schedule()
  }

  return {
    update,
    /** `visualEnd` reads the character at the active end of the Vim Visual range that an editor shows. */
    mount(root: () => HTMLElement | null, visualEnd: typeof readVisualEnd = () => undefined): () => void {
      mounted = true
      readRoot = root
      readVisualEnd = visualEnd
      resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
      observed = undefined
      const document = readRoot()?.ownerDocument ?? globalThis.document
      document.addEventListener('selectionchange', updateEvent)
      document.addEventListener('focusin', updateEvent)
      document.addEventListener('input', onInput, true)
      document.addEventListener('keydown', onKeyDown, true)
      document.addEventListener('pointerdown', onPointerDown, true)
      document.addEventListener('focusout', onFocusOut, true)
      for (const type of ['pointerup', 'scroll']) document.addEventListener(type, schedule, true)
      globalThis.addEventListener('resize', schedule)
      update()
      return () => {
        mounted = false
        readRoot = () => null
        readVisualEnd = () => undefined
        if (frame !== undefined) cancelAnimationFrame(frame)
        frame = undefined
        document.removeEventListener('selectionchange', updateEvent)
        document.removeEventListener('focusin', updateEvent)
        document.removeEventListener('input', onInput, true)
        document.removeEventListener('keydown', onKeyDown, true)
        document.removeEventListener('pointerdown', onPointerDown, true)
        document.removeEventListener('focusout', onFocusOut, true)
        for (const type of ['pointerup', 'scroll']) document.removeEventListener(type, schedule, true)
        globalThis.removeEventListener('resize', schedule)
        resize?.disconnect()
        resize = undefined
        imageChanges?.disconnect()
        imageChanges = undefined
        observed = undefined
        measured = undefined
        expected = undefined
        clear()
      }
    },
  }

  function updateEvent(): void {
    update()
  }
}

function hasVimMotions(root: HTMLElement | null): boolean {
  return root !== null && (root.classList.contains('vim-state-normal') || root.classList.contains('vim-state-visual'))
}

/** The lines that a key moves the caret by when it can leave it at the end of a wrapped line. */
function lineKeySteps(event: KeyboardEvent): number | undefined {
  if (event.key === 'ArrowRight') return event.metaKey ? 0 : undefined
  const key = event.ctrlKey ? event.key.toLowerCase() : undefined
  return key === 'n' ? 1 : key === 'p' ? -1 : undefined
}

/** The box of the character after a collapsed range, which can be in the next text node, as before a link. */
function nextCharacterRect(input: HTMLElement, caret: Range): DOMRect | undefined {
  let node: Node | null = caret.startContainer
  let offset = caret.startOffset
  if (!(node instanceof Text)) return undefined
  if (offset === node.length) {
    const walker = input.ownerDocument.createTreeWalker(input, NodeFilter.SHOW_TEXT)
    walker.currentNode = node
    node = walker.nextNode()
    offset = 0
    if (!(node instanceof Text) || node.length === 0) return undefined
  }
  caret.setStart(node, offset)
  caret.setEnd(node, offset + (node.data.codePointAt(offset)! > 0xffff ? 2 : 1))
  // A character at a wrap can also report an empty box at the end of the line before it.
  return [...caret.getClientRects()].at(-1)
}

function lastLineRect(bounds: DOMRect, style: CSSStyleDeclaration, height: number): DOMRect {
  const bottomInset = (Number.parseFloat(style.paddingBottom) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0)
  return new DOMRect(bounds.left, bounds.bottom - bottomInset - height, bounds.width, height)
}
