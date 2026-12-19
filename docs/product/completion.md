# Emoji Completion

### 20.12 Optional Emoji Completion

Node editors offer optional emoji completion in standard editing and Vim Insert. Typing a colon at the start of text or after whitespace immediately opens suggestions. English letters, digits, underscores, plus signs and hyphens refine the shortcode query, including numeric and signed aliases such as `:100`, `:+1` and `:-1`. Matching ignores case. The caret must be at the end of the fragment. A space, other punctuation or no matches closes suggestions without changing literal text. URLs, time expressions and hyperlink text do not trigger suggestions.

The bundled Unicode catalog uses gemoji v4.1.0 English shortcodes and aliases. Search runs locally without network access and matches query characters in order, allowing gaps; it does not correct typos or translate queries. All matches are available in a compact scrollable popup; each shows the emoji and its full `:shortcode:`.

* Typing only `:` lists previously accepted shortcodes in most-recently-used order, followed by the remaining catalog in shortcode order. Without history, the whole list uses shortcode order.
* Keyboard navigation and pointer scrolling can reach every match. For example, `:rkt` offers `:rocket:` and `:wtech` offers `:woman_technologist:`. A closing colon is not required for acceptance.

* Accepting an emoji with Enter, Tab or a click moves its shortcode to the front of a unique history saved locally between launches. Typing, dismissal and Undo/Redo do not change this history.
* History retains at most 100 shortcodes, following the bounded command-history precedent and §22 responsiveness principle. It is an application preference independent of the notes and excluded from notes archives; missing, unreadable or invalid entries are ignored.
* A failed history write uses the operation-error surface and remains retryable on the next acceptance or persistence flush. It does not block quit, an app update, or a notes export or import (§16.1.2). Reaccepting the first entry requires no history write.
* History changes prepare the initial order once; typing performs no history writes or document traversal. Writes are asynchronous and serialized, with at most one small preference write per changed acceptance, no added document writes or syncs, and memory bounded by the fixed catalog and history (§22.1).

Results rank exact names first, then name prefixes, prefixes of words after `_`, contiguous substrings inside words, and finally matches with gaps. The first four groups use shortcode order. Matches with gaps prefer more matched word-start characters, then fewer skipped characters between the first and last match, then an earlier start, then a shorter shortcode, then shortcode order. A word starts at the beginning of a name or after `_`.

When several alignments match a name, its best alignment determines its rank. As soon as a character follows `:`, results depend only on the query and catalog, ignoring history. For example, `:cat` selects `:cat:` before `:cat2:` and `:joy_cat:`; Enter accepts 🐱.

* Only emoji shortcodes open suggestions. Dates, incomplete dates and natural-language expressions are plain text everywhere, including headings and Archive. They receive no special styling or validation.
* The popup uses the document surface, a thin location-border-colored border and a soft shadow. It aligns its left edge with the shortcode's colon and sits directly below the edited row without covering it.
* When the window has too little room below the row, the popup sits directly above the row instead, and it shifts left as far as needed to stay inside the window's right edge.
* The popup sizes to its content, keeping emoji and shortcodes on one line when they fit within the window. Its width never exceeds the window; longer content wraps only when the window requires it.
* The first option is selected on each edit. The selected row uses the shared selection highlight pair.
* The footer reads `↑ ↓ select · Enter/Tab accept · Esc dismiss`.
* A modifier key alone leaves the popup open. A Command shortcut dismisses it. Modified arrows retain their ordinary behavior. Popup arrows keep focus and the text caret in the editor.
* Keyboard selection scrolls the selected option into view, and the popup height adapts to the available space above or below the edited row.
* Pointer scrolling keeps the last painted suggestions visible until replacement options are ready. Rapid reversals and jumps do not flash an empty list or move focus away from the editor. Large lists render only nearby options plus any option needed for keyboard selection, even when names wrap.
* Plain `↓`/`↑` and `Ctrl+N`/`Ctrl+P` cycle suggestions; plain `Enter`, plain `Tab` or clicking an option replaces only the fragment with its complete Unicode emoji sequence as one undoable edit.
* The caret sits after that sequence, focus stays in the editor and the editing mode remains unchanged.
* These shortcuts override ordinary commands only while suggestions are open, following the keyboard-first completion interaction in standard editing and Vim Insert.

Without a popup, Enter and Tab retain their ordinary actions; modified Enter always keeps its ordinary behavior. Modified Tab dismisses suggestions and retains its ordinary behavior, including Shift+Tab's structural action (§20.2.24).

Escape dismisses suggestions and preserves text, caret, focus and the editing mode, including the current Vim Insert session. Another Escape with no popup enters Normal (§20.2.4). Selection, caret movement outside the fragment, blur, row/view/mode changes, paste, Undo and external changes dismiss without acceptance. Composition suspends suggestions until the committed edit. Only a new qualifying edit opens suggestions; one Undo restores the accepted fragment without reopening them.
