# Position-Based Multi-Edit Text Changes

Status: Accepted
Date: 2026-09-26

[ADR 0054](0054-derive-hyperlinks-from-node-text.md) computes hyperlinks from node text, so the remapping of link offsets below has nothing left to remap. Disjoint edits applied as one undoable change stay.

## Context

Node text carries hyperlink ranges as offsets into that text, so every text edit must restate those offsets. Native input can provide only the resulting string. In that case `reconcileLinkTextEdit` recovers one changed region by comparing the common prefix and suffix of the old and new strings. Commands with an exact range do not need this inference. When a plain character and its neighboring link character are identical, deleting either produces the same text but only deleting inside the link changes its destination or validity.

A diff can express only one contiguous changed region. Vim-surround commands originally motivated disjoint edits because they changed two places at once: they added, removed, or replaced a delimiter at each end of a range while leaving the text between them untouched. Routing such a command through a single diffing edit collapses both ends into one region spanning the whole range, so every hyperlink inside the range is treated as rewritten and dropped. Wrapping the entire text of a node is the worst case, because there is then no common prefix or suffix at all and the inferred region covers everything.

Splitting the command into two successive single-region edits would restate the offsets correctly but would also produce two history entries, so a single undo would leave the text half-surrounded.

Vim-surround bindings were later removed. Vim case commands still need this decision because they edit the text on either side of a hyperlink without editing the link itself.

## Decision

Edits that touch more than one position are expressed as an ordered list of disjoint edits and applied as one change, through `replaceLinkedTextRanges` in the domain and `EditorStore.replaceTextRanges` in the application layer.

Because the caller states the positions, no inference is needed: link offsets are remapped by position rather than recovered from a diff. A link between two edits keeps its text and moves by the cumulative length change ahead of it; a link that an edit actually overlaps or splits is dropped. The two ends of a link shift by different amounts, since a link ending exactly where text is inserted must not absorb the insertion while a link starting there must move behind it.

`reconcileLinkTextEdit` keeps the native before/after inference. `replaceLinkedText` uses the known single range to retain and shift links outside it, without treating a shifted link as newly created. Both paths still validate a URL whose covered text is edited.

## Consequences

- A command that edits several positions at once is one undoable change, and hyperlinks inside the affected span survive with correct offsets.
- Callers must supply sorted, non-overlapping edits. Overlapping edits are rejected and leave the text unchanged rather than producing a partially applied result.
- Choose by what the caller knows: `reconcileLinkTextEdit` for the result of native input, `replaceTextRange` for one known range, and `replaceTextRanges` for disjoint known ranges.
- Future multi-point text commands, such as a substitute across several matches in one node, have an existing primitive and do not need to fall back to repeated single edits.
