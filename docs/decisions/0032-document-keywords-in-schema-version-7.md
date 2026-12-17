# Document Keywords in Schema Version 7

Status: Accepted
Date: 2026-11-28

[ADR 0041](0041-reduce-keywords-to-completion.md) removes recognition, the bold presentation and the keyword view below. The owner retired the remaining completion and storage behavior on 2026-12-17. See [Product](../PRODUCT.md#retired-numbers).

## Context

The owner requested keywords: a word or phrase marked once and then recognized wherever it occurs in the notes, drawn bold, and openable as a parent that lists every node containing it. The owner required keywords to be part of the document, because they are important content, and required whitespace runs inside a phrase to match a single space.

Two storage models were considered. Ranges on each node, like hyperlinks, would mark individual occurrences and need range maintenance on every edit. A document-level list of phrases stores each keyword once and recognizes occurrences from text; the owner chose this model. Existing readers reconstruct only known document fields, so accepting the list under schema 6 would let an older build silently remove every keyword on its next save.

## Decision

Follow ADR 0018's content-field compatibility policy: write schema 7 with an optional `document.keywords` array of strings, omitted when empty. Accept versions 1–7. Parsing rejects a present value that is not an array of strings, then normalizes the list: Unicode NFC, trimmed, inner whitespace runs collapsed to one space, entries without a letter or digit dropped, and case-insensitive duplicates dropped while the first spelling is kept. Older documents load with no keywords. No separate migration write is needed.

Recognition is derived, never stored. `KeywordMatcher` in `src/domain/keywords.ts` compiles one case-insensitive Unicode expression per keyword list, longest phrase first, with word-boundary guards and `\s+` between words, and caches each node's occurrences by immutable node identity. Domain operations that rebuild the document keep the list by spreading the previous document. A toggle is one undoable document change through the existing history and delayed persistence path.

The keyword view that lists a keyword's nodes is runtime state of the editor snapshot, like Agenda's presentation (ADR 0020). It is never saved; a save while it is open writes the location it was opened from. [ADR 0038](0038-workspace-tabs-in-the-document-view.md) later added one exception on desktop: a workspace tab whose view Search opened saves the keyword, so the tab reopens the view.

## Consequences

Older builds reject schema 7 rather than silently dropping keywords; downgrade remains unsupported. Normal saves, archives, recovery generations and failure locks keep their owners, because the list travels inside the document. The stored state is one string per keyword. A keyword stays in the list when no node mentions it, so the owner can open and reuse it.

Occurrence ranges are not stored, so an edit never has to maintain them, and renaming a keyword cannot rewrite its occurrences. A future rename or per-occurrence data would need its own decision.
