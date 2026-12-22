# Separate Deleted Nodes Navigation from Archive Changes

Status: Accepted
Date: 2026-12-12

The Deleted Nodes outline below is now called [Archive](../product/workspace.md#276-archive). [ADR 0046](0046-replace-workspace-tabs-with-panes.md) removes workspace tabs: a cut now requires that Archive is shown instead of an active tab. Commit `a5008be2` (2026-12-16) removed local search and with it the outline's Find (see [Product](../PRODUCT.md#retired-numbers)).

## Context

The Product Owner approved cutting archived branches with Vim `dd` and showing archive-only Undo and Redo in Deleted Nodes. [ADR 0042](0042-additional-presentations-stay-outside-the-editor-snapshot.md) requires an explicit boundary before a separate presentation supports editing commands. The original cut also let the notes store publish another store's state and required React to track the same archive revision.

## Decision

Amend the second rule of ADR 0042 for this presentation. The Deleted Nodes outline owns its rows, heading, navigation, folds, focus and Find. Its rows are ordinary children within its own immutable forest. Notes commands continue to derive their rows from the notes location.

Only the notes store can change the archive. It accepts a cut against a snapshot of the outline, verifies the active tab, current roots and write access, and publishes the new document through shared history. The outline reads that document's archive and updates its own state for cuts, Undo and Redo. Text stays read-only. This exception grants no other editor commands or permissions to other presentations.

## Consequences

There is one persistent document and one history. No command writes another store's runtime. A stale view cannot remove a branch from a newer archive. Keeping both presentations independent avoids routing ordinary notes navigation, editing and search through a new shared row provider. Adding general editing would require revisiting ADR 0042.

The outline shares the immutable roots. It updates only on a changed archive and uses the existing change-site focus rules. Each history entry records whether the step changed only the archive. This adds no file writes, syncs or saved fields.
