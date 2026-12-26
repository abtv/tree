import { suggestEmoji, type EmojiMatch, type EmojiSuggestion } from '../domain/emoji-completion'

export function moveSuggestionIndex(selected: number, direction: -1 | 1, length: number): number {
  return length === 0 ? 0 : (selected + direction + length) % length
}

export type CompletionPopupState = EmojiMatch & {
  readonly nodeId: string
  readonly text: string
  readonly selected: number
}

/** Single transient owner. Only explicit typing may open it; observation only closes. */
export class CompletionController {
  public popup: CompletionPopupState | undefined

  public close(): void {
    this.popup = undefined
  }

  public edit(
    nodeId: string,
    text: string,
    caret: number,
    readExcluded: () => readonly { start: number; end: number }[],
    initialEmoji?: readonly EmojiSuggestion[],
  ): void {
    const match = suggestEmoji(text, caret, initialEmoji)
    if (match === undefined || readExcluded().some((range) => range.start < match.end && range.end > match.start)) {
      this.close()
      return
    }
    this.popup = { ...match, nodeId, text, selected: 0 }
  }

  public observe(nodeId: string | undefined, text: string, start: number, end: number, eligible: boolean): void {
    const popup = this.popup
    if (popup === undefined) return
    if (
      !eligible ||
      nodeId !== popup.nodeId ||
      text !== popup.text ||
      start !== end ||
      start < popup.start ||
      start > popup.end
    )
      this.close()
  }

  public move(direction: -1 | 1): void {
    const popup = this.popup
    if (popup === undefined) return
    this.popup = {
      ...popup,
      selected: moveSuggestionIndex(popup.selected, direction, popup.suggestions.length),
    }
  }
}
