# Remove the Sidebar

Status: Accepted
Date: 2026-12-19

[ADR 0049](0049-remove-marks.md) removes the marks that this decision kept.

## Context

[ADR 0046](0046-replace-workspace-tabs-with-panes.md) split the desktop window into two panes: a sidebar at the left edge that held the marks pane, and the one main view of the notes or Archive. The sidebar could be resized and hidden, both choices were saved with the notes, and keyboard focus moved between the panes with Focus Next Pane and Focus Previous Pane. Every window drew a sidebar button in the location bar, also while nothing was marked. On 2026-12-19 the Product Owner decided to remove the sidebar because they do not use it.

## Decision

* The desktop window has only the main view. The location bar starts after the window controls, and the content and the status bar span the full window width.
* The sidebar, its marks pane, the resizing edge, the sidebar button, View > Hide Sidebar, Window > Focus Previous Pane and Focus Next Pane, and the `toggle-sidebar`, `focus-previous-pane` and `focus-next-pane` commands leave the product. Their shortcuts `Ctrl+Cmd+S`, `Cmd+Shift+[`, `Cmd+Shift+]`, `Ctrl+Tab` and `Ctrl+Shift+Tab` are no longer bound. A saved command history drops the removed names as it drops any unknown name.
* The renderer still claims `Cmd+W` outside dialogs and does nothing with it, because closing the main window quits Tree (`docs/PRODUCT.md` §9.2).
* The workspace menu IPC channel (`setWorkspaceMenuState` and the `workspaceMenuCommand` event) existed only for the sidebar and is removed. Show Archive stays an outline command.
* Saves no longer write `view.tabColumnWidth` or `view.tabColumnHidden`. Both validators accept any value in them, and parsing drops them, so the next ordinary save omits them. Export and import copy the validated saved head, so an archive made from notes saved before this change can still hold them until those notes are saved again. Loading issues no migration write, and no schema version changes, as [ADR 0040](0040-remove-agenda.md) did for Agenda.
* Marks stay in this change. A separate decision handles them.

## Consequences

* `PRODUCT.md` §27.4 is retired.
* An older build with a sidebar shows it at its default width when it can read the saved document format (`PRODUCT.md` §16.1.3).
* The store loses the sidebar view state and its subscription, and the renderer loses the marks pane and its keyboard handling, so typing no longer updates a sidebar projection.
* Reversal would restore the removed code from Git history. A width or hidden choice saved before this change is lost once the notes are saved again.
