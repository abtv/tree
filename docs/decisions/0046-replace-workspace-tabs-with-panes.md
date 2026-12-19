# Replace Workspace Tabs with Panes

Status: Accepted
Date: 2026-12-16

[ADR 0048](0048-remove-the-sidebar.md) removes the left pane: the sidebar, its marks pane, the pane focus commands and the saved `view.tabColumnWidth` and `view.tabColumnHidden`. The one main view below still follows this decision.

## Context

Workspace tabs (`docs/PRODUCT.md` §27, [ADR 0038](0038-workspace-tabs-in-the-document-view.md)) gave the desktop window several places in the same notes. They also grouped starred and marked nodes at the top of the tab column, and Archive was a tab. On 2026-12-16 the Product Owner replaced the tabs with two panes. The left pane lists the marked nodes and can be hidden. The right pane is the one main view of the notes or Archive. Keyboard focus moves between the two panes. The Product Owner accepted the work on 2026-12-16; Git history keeps its plan, `plans/marks-pane.md`, as of f25eb621.

## Decision

* Tree keeps one place in the notes and no list of tabs. Archive is a state of the main view. While it is shown, the notes keep their place for the return. During a session Archive also keeps its place and folds in memory. Nothing about Archive is saved, so every launch opens the notes.
* Tree no longer writes `view.workspaceTabs`, and reading accepts and drops the field. Notes saved with tabs open at their saved `location`, which was already the active tab's live place, also while Archive was active. No migration write and no schema version change are made. Places of inactive tabs are lost. The marks pane brings back the marked ones.
* The document format version depends only on archived content. Format 9 used to be written for an Archive tab alone; such notes now save as format 7.
* `view.tabColumnWidth` and `view.tabColumnHidden` keep their names on disk. They now hold the width of the sidebar and the choice to hide it.

## Consequences

* This decision supersedes the tab list of ADR 0038. Its rules for the saved sidebar width and hidden choice remain.
* Saves get smaller, and the work that settled tab places on save and load is gone. A save no longer grows with the number of tabs.
* Older builds read the new files unchanged. An older build opens notes saved by this one with a single tab at the saved place.
* The desktop store, menu, IPC and command registry lose the tab commands. `toggle-sidebar` remains, and pane focus commands arrive with the marks pane.
