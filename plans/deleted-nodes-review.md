# Deleted Nodes review

The owner authorized the full four-item review of 8c91320a, 9ad0510e and 4edef82d in Codex. The review numbers below are the complete supplied list. Preserve the file format, shared history and existing commands. No migration or new editing modes. The owner approved protecting both the Vim register and dot repeat, clarifying the presentation boundary, keeping archive-only history in Deleted Nodes when invoked there, and removing the old name from the error.

## Execution

Four working tasks in priority order. Allow two repair cycles for the same blocker and one separate closure commit. Scope extensions remain reserved. Use [attachment rules](../docs/product/images.md), [workspace tabs](../docs/product/workspace-tabs.md), [ADR 0042](../docs/decisions/0042-additional-presentations-stay-outside-the-editor-snapshot.md) and [validation tiers](../docs/DEVELOPMENT.md#risk-based-validation).

| ID | Outcome and expected files | Depends on | Acceptance evidence and tier | Status |
| --- | --- | --- | --- | --- |
| R1 | Protect images in reusable Vim sources. EditorStore, renderer input bindings, attachment and renderer tests, images and persistence docs. | None | Retain past history eviction and lost recovery references. Release replaced sources. Real Electron file cleanup, Chromium and independent checks. High Risk. | Done |
| R2 | Give the outline its own updates. EditorStore, read-only outline, App, workspace tests, application architecture and ADR. | R1 | Stale and locked commands are rejected. Find, folds and next focus survive cuts. Moderate Risk. | Done |
| R3 | Route archive-only undo and redo. EditorHistory, EditorStore, outline, workspace tests, trash.spec.ts and workspace docs. | R2 | Check nested, empty and mixed edits with Vim and standard history shortcuts. Verify focus in Electron. Moderate Risk. | Done |
| R4 | Update the invalid archive message. Product messages, document serialization and parser tests. | R3 | Exact message on invalid input and unchanged recovery. Moderate Risk. | Done |

Status: Awaiting owner acceptance. No implementation task remains. R1 used one repair cycle for Visual retention. R2 and R3 shipped together with one corrective pass for deferred indexing and the Visual history shortcut. No blocker remains. Preserve the remaining allowance per blocker until acceptance.

## Owner involvement

One final round after delivery. Automation checks R1 and R4. For R2 and R3 use a real keyboard in Vim mode to cut a nested branch in Deleted Nodes with `dd`, undo with `u` and redo with `Ctrl+r`. Check focus stays there. Undo a notes edit from Deleted Nodes and check notes open. No scale or input mapping changes. Accept the delivered commit and confirm there are no remaining review tasks before closure. No known additional rounds.
