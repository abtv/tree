# Persist Agenda Day Subtrees

Status: Superseded by ADR 0040
Date: 2026-12-03

[ADR 0040](0040-remove-agenda.md) removes Agenda and its stored day forest. [ADR 0038](0038-workspace-tabs-in-the-document-view.md) changes the desktop restart behavior below: the saved location still stores the Tree origin, and a saved Agenda tab reopens at the week of Today.

## Context

Agenda needs editable notes under each date, including in the week view. The owner chose independent content in the same notes document, no automatic transfer of dated or marked Tree nodes, shared history, and global search across both views.

## Decision

Store a sparse `document.agendaDays` forest in document format 8. Each immutable root identifies a calendar day and owns ordinary editable note subtrees. A date root receives a unique suffix if an existing note already uses its default ID. The date remains the same and existing note IDs are unchanged. Do not derive membership from Tree or from note text. Formats 1–7 open with unchanged Tree notes and no Agenda nodes. Workspaces without a saved Agenda forest can still use format 7. A build that does not understand format 8 must apply the existing newer-format protection; it must not silently drop the forest or rewrite it from a retained generation.

Use one editor store, document history, save scheduler, attachment namespace, and backup and archive path. Index node identities across both forests. Structure commands use the ordinary Tree transitions within a day. Global Search finds notes in either forest and resolves a destination's ancestry inside the same document. Serialize the Tree origin location while Agenda is open, so restart still opens Tree.

Keep the explicit weekly fold choices specified by ADR 0030. They are view state, not content or history. Overdue has no equivalent in the new Agenda. The old `overdueWeeks` field can be read for compatibility and is not used by the notebook.

## Consequences

There is no second notes file, process boundary, IPC channel, history, or save timer. Day roots are added when content is created, not when a date is viewed. Shared indexes, validation, cleanup and search account for both forests. Current Tree format and content remain unchanged until Agenda content is saved. Date highlighting does not establish membership.
