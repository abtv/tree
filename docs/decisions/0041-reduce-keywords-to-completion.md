# Reduce Keywords to Completion

Status: Accepted
Date: 2026-12-10

[ADR 0043](0043-remove-vim-leader-and-help.md) later removed `<Leader>tk`. On 2026-12-17 the owner retired the remaining keyword command, suggestions and stored list. See [Product](../PRODUCT.md#retired-numbers).

## Context

[ADR 0032](0032-document-keywords-in-schema-version-7.md) added keywords: a document-level list of phrases that the editor recognized wherever they occurred in note text. Recognition (`KeywordMatcher`) drew each occurrence bold, underlined a word that touched one, listed keywords as Search results and opened a keyword view, a read-only heading over every node that mentioned the keyword, from a Search row or `Cmd+click` on an occurrence. [ADR 0038](0038-workspace-tabs-in-the-document-view.md) later saved such a view with its workspace tab. The view added a second presentation to the editor store, search, history, workspace tabs, Back positions and the Vim key handling, and recognition settled overlapping keywords, Unicode composition and hyperlinks on every displayed row.

On 2026-12-10 the Product Owner decided: "Let's simplify keywords: remove keyword view, don't highlight keywords, don't show them in global search as special items. All I need is to have autocomplete for them and that's it." They also asked that marking report its result: "let's show a message in the bottom status bar (as we do it right now for other operations)".

## Decision

Keep the stored keyword list, marking and completion; remove everything that recognized keywords in note text:

* `PRODUCT.md` §20.16.2 (recognition and presentation), §20.16.3 (Search results) and §20.16.4 (the keyword view) are retired, and with them `Cmd+click` on an occurrence. `ARCHITECTURE.md` §7.7 and §13.3.5 are retired.
* The storage of ADR 0032 is unchanged: schema 7 with an optional, normalized `document.keywords` array. A toggle is still one undoable document change.
* Marking (`<Leader>tk`, the `toggle-keyword` command) acts on the phrase at the caret or selection, extended to whole words. It toggles that phrase by its folded identity. Before, a caret inside a recognized occurrence acted on the whole occurrence, so with the keyword `New York`, `<Leader>tk` on `York` removed `New York`; now it marks `York`. Removing a phrase of several words needs a selection of all of it. The Product Owner did not state this case; without recognition, the phrase under the caret is the only rule left, and it is reversible.
* After a keyword is added or removed, the status bar shows `Added keyword “<keyword>”.` or `Removed keyword “<keyword>”.` through the command panel's existing feedback message, with its lifetime of two seconds or until the next key press.
* Search no longer counts keywords in its reserved result width.

Saved workspace tabs that showed a keyword view are read without conversion, as [ADR 0040](0040-remove-agenda.md) did for Agenda tabs:

* The readers do not check the `keyword` field of a saved tab, so a file, retained generation, interrupted save, browser record or notes archive that an earlier build wrote stays a loadable candidate whatever the field holds. Rejecting a value of the wrong type would make such a copy unloadable for a field that is about to be dropped.
* Parsing drops the field. The tab reopens at its saved Tree place, the place that the earlier build saved for it, and the next ordinary save writes the tab without it. Loading issues no migration write, and the written schema stays 7. `PRODUCT.md` §27.1 already stated this case for a keyword that no longer exists; the Durability commitment of `PRODUCT.md` §1.1 supports keeping the tab instead of discarding it.

Alternatives that were not chosen: keeping recognition for bold text only, which the Product Owner declined; and keeping an occurrence-based toggle, which would keep the matcher, its overlap rules and its Unicode mapping only to choose the phrase that a toggle acts on.

## Consequences

Keywords change no note text and have no presentation outside the completion popup. Every word in the notes renders as ordinary text, so a row no longer depends on the keyword list, and Search lists nodes, destinations and nothing else.

A build with the keyword view opens the files this build writes and shows the same keywords. A tab that it saved with a keyword view reopens in this build at its saved Tree place.

Performance assessment (`PRODUCT.md` §22.1): the change adds no write, sync, timer or retained state. Rendering, Search and Find no longer scan note text for keywords or cache occurrences per node; the compiled keyword expressions and the per-node occurrence caches are gone. Loading and saving no longer look up a tab's keyword. Completion keeps its own bounded work (§8.8).

This decision supersedes the recognition, presentation and keyword-view parts of ADR 0032 and the keyword tab rule of ADR 0038; their storage and the rest of ADR 0038 stand. Restoring recognition would need a new product decision and a new ADR.
