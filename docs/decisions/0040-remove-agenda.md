# Remove Agenda

Status: Accepted
Date: 2026-12-09

The format 7 write rule below describes the build that removed Agenda. Deleted Nodes later introduced [format 9](../architecture/persistence.md#1359-archive-in-schema-versions-9-and-10). [ADR 0044](0044-deleted-nodes-outline.md) uses that format for the outline without adding saved fields.

Commit `97eee334` (2026-12-17) later removed date recognition and natural-language completion, which this decision kept. See [Product](../PRODUCT.md#retired-numbers).

## Context

Agenda was a second view of the notes document: a week of calendar days, each with its own editable note subtree ([ADR 0035](0035-persist-agenda-day-subtrees.md)), with remembered day folds ([ADR 0030](0030-persisted-agenda-fold-choices.md)) and, on desktop, its own workspace tab ([ADR 0038](0038-workspace-tabs-in-the-document-view.md)). It added a second node forest to the document model, a second presentation to the editor store, search, history, workspace tabs and the Vim key handling, and a read-only heading row with its own caret and keys.

On 2026-12-09 the Product Owner decided to remove the feature completely: "let's fully remove Agenda feature, don't convert data, it's ok to lose it as nobody uses it." The decision closed PD-009 ("How to improve Agenda"), formerly in `docs/OPEN_QUESTIONS.md`.

## Decision

Remove Agenda: the week and day views, the day forest and its domain rules, the notebook state of the editor store, the day folds, the Agenda workspace tab, the `Agenda` destination of Search, the `show-agenda` and `show-tree` commands, Vim `<Leader>p`, the browser menu's Tree and Agenda items, and the Agenda hint of the welcome document. `PRODUCT.md` §23 and `ARCHITECTURE.md` §4.1, §7.3, §8.1, §11.2 and §13.5.3 are retired.

Dates in note text stay: recognition, decoration, the invalid-date mark and natural-language completion (`PRODUCT.md` §20.9–20.11). The recognition rule of the retired §23.2 is now in §20.11. Marks, stars, keywords and workspace tabs are unchanged apart from their Agenda cases.

Stored Agenda data is dropped without conversion:

* Every save writes document format 7. Format 8 differed from format 7 only by `document.agendaDays`.
* Both readers accept formats 1–8 and do not check `document.agendaDays`, `view.agendaFolds` or the `agenda` flag of a saved workspace tab. A file, retained generation, interrupted save, browser record or notes archive from an earlier build therefore stays a loadable candidate, whatever those fields hold. Rejecting format 8, or validating fields that are about to be dropped, could make the newest copy of the Tree notes unloadable.
* Parsing drops the three fields. The next ordinary save writes the document without them; loading issues no migration write. Attachments that only Agenda notes referenced lose their last reference and are removed by the ordinary attachment cleanup.
* A saved workspace tab that showed Agenda reopens as an ordinary tab at its saved place, which was the Tree place Agenda was opened from. The Product Owner did not state this case. It is a reversible edge case settled by two recorded rules. `PRODUCT.md` §27.1 already states the same case for a keyword view: when the keyword no longer exists, its tab reopens at the Tree place where the view was opened. The Durability commitment of `PRODUCT.md` §1.1 supports keeping the tab and its Tree place instead of discarding them. Because Agenda always opened in a new tab over the place of the tab it was opened from, such a tab usually repeats the place of another tab; closing it loses nothing.

Alternatives that were not chosen: converting Agenda notes into Tree notes under dated parents, which the Product Owner declined; and a new format 9 that forbids the Agenda fields, which would stop every earlier build from opening the notes while adding no protection, because the fields are ignored in any case.

## Consequences

No build with this change displays the notes that a user kept in Agenda. Their images are removed by the attachment cleanup of the first launch. Their text leaves the notes file at the first save. Until then, Export Notes and the browser folder backup copy the stored file unchanged, so an archive or backup made before the first save still carries that text without the images. Retained generations written earlier keep the text until the ordinary retention replaces those generations.

A build that predates format 8 opens the format 7 files that this build writes. A build that has Agenda opens them with an empty Agenda. Running an older build on newer data remains unsupported.

Performance assessment (`PRODUCT.md` §22.1): the change adds no write, sync, timer or retained state. Loading no longer validates or indexes a day forest. The node index, search scope, node counts and history comparison traverse one forest. A stored workspace tab place no longer holds notebook state.

This decision supersedes ADR 0030 and ADR 0035, and with them the Agenda decisions of ADR 0020. It replaces the Agenda tab rule of ADR 0038; the rest of ADR 0038 stands. Restoring a calendar view would need a new product decision and a new ADR.
