# Workspace Tabs in the Document View

Status: Superseded by ADR 0046
Date: 2026-12-06

[ADR 0040](0040-remove-agenda.md) removes Agenda and replaces the Agenda tab rule below: a saved tab with the `agenda` flag reopens at its saved Tree place, and no save writes the flag. [ADR 0041](0041-reduce-keywords-to-completion.md) removes the keyword view and replaces the keyword tab rule below in the same way: a saved tab with `keyword` reopens at its saved Tree place, and no save writes the field. On 2026-12-10 the Product Owner asked that the width of the tab column (`docs/PRODUCT.md` §27.4) also be saved with the notes; it is the optional `view.tabColumnWidth` field under this decision and its consequences, described in `docs/ARCHITECTURE.md` §13.5.7. On the same day the Product Owner asked that a hidden tab column stay hidden after a restart; it is the optional `view.tabColumnHidden` field under the same rules. [ADR 0048](0048-remove-the-sidebar.md) retires both fields.

Tab groups (former `docs/PRODUCT.md` §27.5) superseded the manual pin rule below. Tree restored the places of older pinned tabs and grouped them by their current nodes, and ignored the legacy `pinned` flag.

[ADR 0046](0046-replace-workspace-tabs-with-panes.md) removes workspace tabs and supersedes the saved tab list below: Tree no longer writes `view.workspaceTabs` and ignores it when reading. The saved width and hidden choice of the column remained as the sidebar's until ADR 0048 retired them.

## Context

Workspace tabs (`docs/PRODUCT.md` §27) were runtime state of `EditorStore`: after a restart the window had one tab at the saved location, and pins were lost. The Product Owner asked that the tabs, the active tab and the pins reopen after a restart. Two storage options were considered: an optional field in the `view` block of `document.json`, as [ADR 0017](0017-persisted-view-state.md) decided for the location, expansion and scroll position, or a separate desktop file like the window geometry.

The Product Owner chose the document view on 2026-12-06, together with two product rules: a tab that showed Agenda reopens at the week of Today rather than at its saved day, and Back positions and the caret are not saved, as `docs/PRODUCT.md` §16.1 already states for the single location.

## Decision

The tabs are saved as the optional `view.workspaceTabs` field: the active index and one entry per tab in order. The active tab's place stays in `location` and `view.selectedRowTop`; each other entry holds its Tree location and row position, or, for the tab that showed Agenda, the Tree origin of that Agenda with an `agenda` flag; any entry may be `pinned`. On 2026-12-06 the Product Owner also asked that a keyword view opened by Search reopen in its tab, so such an entry, the active one included, carries the keyword's stored spelling as `keyword`, with the view's Tree origin as its place; the view's rows and selection are not saved. The field is written and restored only by hosts with workspace tabs (the Electron services), and every change of the tab list marks the ordinary pending change. Saving and loading settle each inactive place with the replacement rule of `docs/PRODUCT.md` §27.3.

A separate file was rejected: it needs its own IPC channel, write path and quit ordering, and after a notes import or a recovery from an older generation its places would name nodes of other notes. In the document, the tabs ride the existing save, flush, generation, recovery, archive and failure-lock path, and an import reopens the tabs saved with the imported notes.

## Consequences

* No schema version change, IPC channel, storage identity or dependency is added. An older build accepts the field and drops it on its next save, under the existing unsupported-downgrade policy.
* A tab change costs one document save through the pending-change batching, like a selection change; a save or load adds work linear in the number of tabs times the depth of their places.
* Desktop-only view state travels through notes archives. The browser ignores it when it opens such notes and drops it when it saves.
* Validation, settling and their cost are described in `docs/ARCHITECTURE.md` §13.5.7.
