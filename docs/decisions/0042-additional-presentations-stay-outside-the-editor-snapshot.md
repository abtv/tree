# Additional Presentations Stay Outside the Editor Snapshot

Status: Accepted
Date: 2026-12-10

Note: [ADR 0043](0043-remove-vim-leader-and-help.md) removed Vim help. [ADR 0044](0044-deleted-nodes-outline.md) amends the second rule for Deleted Nodes, whose text remains read-only and whose archive supports a dedicated cut command.

## Context

Agenda ([ADR 0040](0040-remove-agenda.md)) and the keyword view ([ADR 0041](0041-reduce-keywords-to-completion.md)) each displayed rows that were not the children of the displayed place, under a heading that was not the current-parent heading. Both were optional fields of the ready editor snapshot, `agendaNotebook` and `keywordView`, and Agenda also added a second node forest, `agendaDays`, to the document.

Application transitions and renderer modules derive the visible rows and the current-parent heading from `location.currentParentId`. In the application layer these include `editor-command-transitions.ts`, `editor-node-visual-transitions.ts`, `drop-targets.ts`, `editor-undo-focus.ts` and `editor-search.ts`; in the renderer, `vim-vertical-navigation.ts`, `vim-node-visual-commands.ts` and `vim-keyboard-handler.ts`. Each such presentation added its own branch to these readers, to the node input bindings, and to global search, history, workspace tabs and return positions. Every traversal of the whole document also had to visit the second forest.

Git records the cost. Counted over the files under `src/` without tests: before commit `ed69884a` removed Agenda, 17 files read `agendaNotebook`, 17 traversed `agendaDays`, and more than 60 mentioned Agenda, stylesheets and markup included; the removal deleted 645 lines of `editor-store.ts`. At commit `9d65a55a`, 14 files read `keywordView`, including the Vim and input modules above. Vim help, by contrast, is renderer state of `App.tsx`: `VimHelpView.tsx` draws it with its own key handling in `vim-help-navigation.ts` while the Tree viewport is inert, and six TypeScript files mention it.

On 2026-12-10 the Product Owner asked to record a rule for future presentations.

## Decision

Of the places and presentations that the editor shows, the editor snapshot holds only the displayed place (`ARCHITECTURE.md` §7.9). A new presentation that shows anything else follows these rules:

* A read-only presentation, such as help, a preview or a report, is renderer state with its own component and key handling, as Vim help is. Its own keys may choose an item and open its note in the Tree. Content that it computes from the document comes from application or domain functions (`ARCHITECTURE.md` §19, `AGENTS.md` §7). It adds no field to the editor snapshot and no branch to the Tree rows, Vim navigation, Visual selections or the node input bindings.
* A presentation whose rows are not the children of the displayed place, and in which the user edits nodes or uses the editor's navigation, Visual or editing commands on them, first introduces one owner of the displayed rows and their heading. Every application transition and renderer module that derives the visible rows or the current-parent heading from `location.currentParentId` then reads that owner instead. This change is the first task of such a feature, before any behavior of the presentation itself, and it is a boundary change that needs approval under `AGENTS.md` §6.

Alternatives that were not chosen:

* Introducing the row owner now. No current presentation needs it, and `ARCHITECTURE.md` §20 rejects an abstraction for a need that does not exist yet.
* A discriminated union of presentations in the editor snapshot. Every reader would still branch on the union, so each new presentation would still change each reader.
* Recording nothing. The nearest precedent for a new presentation would remain an optional snapshot field, the structure that this record describes.

## Consequences

The code does not change. The editor snapshot keeps its current fields, and Vim help remains the model for a read-only presentation.

A future presentation that edits nodes costs one change of the row readers before its own work, instead of one branch in each reader for each presentation. Removing such a presentation then removes its row source instead of the branches.

This record does not decide where the notes of a future presentation are stored. A second document forest, as Agenda had, is a change of the domain and persistence models that needs approval under `AGENTS.md` §6; the context above records what the last one cost.

Performance assessment (`PRODUCT.md` §22.1): this decision adds no write, sync, timer, retained state or interactive work.
