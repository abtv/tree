# Architecture Decision Records

Architecture Decision Records (ADRs) capture important technical or architectural decisions and the rationale at the time they were made. They are historical records and are not edited to follow later implementation changes, but a fact that remains live and is owned elsewhere is referenced rather than restated. Two additions keep a record usable without rewriting it. A note under the `Date` line links the later ADR or commit that replaces part of the decision. A later Product Owner decision on the same subject may be added to the Decision section as a dated sentence that keeps the earlier value. [Agent Workflow Procedures §8](../AGENT_WORKFLOW.md#architecture-decisions) defines when to write a record and its status values.

| ADR | Title | Status | Date |
| --- | --- | --- | --- |
| [0001](0001-snapshot-history-and-attachment-retention.md) | Snapshot History and Attachment Retention | Superseded by ADR 0004 | 2026-09-11 |
| [0002](0002-e2e-testing-with-playwright.md) | End-to-End Testing with Playwright | Accepted | 2026-09-11 |
| [0003](0003-renderer-owns-standard-editing-commands.md) | Renderer Owns Standard Editing Commands | Accepted | 2026-09-13 |
| [0004](0004-bounded-history-and-autosave-policy.md) | Bounded Snapshot History and Automatic Save Policy | Accepted | 2026-09-13 |
| [0005](0005-non-rebuilding-save-validation.md) | Non-Rebuilding Save Validation | Accepted | 2026-09-13 |
| [0006](0006-exact-dependency-pinning.md) | Exact Dependency Pinning | Accepted | 2026-09-13 |
| [0007](0007-windowed-node-list-rendering.md) | Windowed Rendering for Wide Node Lists | Accepted | 2026-09-14 |
| [0008](0008-fsync-based-persistence-durability.md) | Fsync-Based Persistence Durability | Accepted | 2026-09-14 |
| [0009](0009-bounded-loss-document-generations.md) | Bounded-Loss Document Generations | Accepted | 2026-09-14 |
| [0010](0010-bounded-save-retries-and-failure-lock.md) | Bounded Save Retries and Read-Only Failure Lock | Accepted | 2026-09-14 |
| [0011](0011-hidden-e2e-windows.md) | Hidden E2E Windows with a Visibility Escape Hatch | Accepted | 2026-09-20 |
| [0012](0012-parallel-e2e-execution.md) | Parallel E2E Execution with Test-Owned Shortcut and Clipboard Isolation | Accepted | 2026-09-20 |
| [0013](0013-position-based-multi-edit-text-changes.md) | Position-Based Multi-Edit Text Changes | Accepted | 2026-09-26 |
| [0014](0014-single-owner-for-renderer-interaction-state.md) | Single Owner for Renderer Interaction State | Accepted | 2026-09-27 |
| [0015](0015-undo-redo-caret-from-snapshot-comparison.md) | Undo/Redo Caret From Snapshot Comparison | Accepted | 2026-09-28 |
| [0016](0016-application-owns-inline-expansion.md) | Application Owns Inline Expansion | Accepted | 2026-09-29 |
| [0017](0017-persisted-view-state.md) | Persisted View State in the Document File | Accepted | 2026-09-29 |
| [0018](0018-struck-through-nodes-in-schema-version-4.md) | Struck-Through Nodes in Schema Version 4 | Accepted | 2026-10-05 |
| [0019](0019-canonical-e2e-rendering-scale.md) | Canonical E2E Rendering Scale | Accepted | 2026-10-05 |
| [0020](0020-agenda-derived-projection-and-runtime-view-state.md) | Agenda Derived Projection and Runtime View State | Superseded by ADR 0035 | 2026-10-09 |
| [0021](0021-worker-owned-e2e-application-reuse.md) | Worker-Owned E2E Application Reuse | Accepted | 2026-10-11 |
| [0022](0022-notes-archive-format-and-worker.md) | Notes Archive Format, fflate and Archive Worker | Accepted | 2026-10-20 |
| [0023](0023-browser-folder-backup.md) | Browser Folder Backup | Superseded by ADR 0047 | 2026-10-20 |
| [0024](0024-desktop-notes-archive.md) | Desktop Notes Archive: Worker Thread, Shared Archive Code and Crash-Safe Replacement | Accepted | 2026-10-23 |
| [0025](0025-apple-vision-image-to-text.md) | Apple Vision Image to Text | Accepted | 2026-11-11 |
| [0026](0026-on-device-summarization.md) | On-Device Summarization | Superseded by ADR 0031 | 2026-11-12 |
| [0027](0027-starred-nodes-in-schema-version-5.md) | Starred Nodes in Schema Version 5 | Accepted | 2026-11-16 |
| [0028](0028-expansion-views-of-starred-nodes.md) | Expansion Views of Starred Nodes | Accepted | 2026-11-19 |
| [0029](0029-marked-nodes-in-schema-version-6.md) | Marked Nodes in Schema Version 6 | Superseded by ADR 0049 | 2026-11-20 |
| [0030](0030-persisted-agenda-fold-choices.md) | Persisted Agenda Fold Choices (amends ADR 0020) | Superseded by ADR 0040 | 2026-11-21 |
| [0031](0031-remove-on-device-summarization.md) | Remove On-Device Summarization | Accepted | 2026-11-21 |
| [0032](0032-document-keywords-in-schema-version-7.md) | Document Keywords in Schema Version 7 | Accepted | 2026-11-28 |
| [0033](0033-browser-component-test-tier.md) | Browser Component Test Tier | Accepted | 2026-11-30 |
| [0034](0034-macos-electron-e2e-shards.md) | Two macOS Shards for Electron E2E | Superseded by ADR 0053 | 2026-12-01 |
| [0035](0035-persist-agenda-day-subtrees.md) | Persist Agenda Day Subtrees | Superseded by ADR 0040 | 2026-12-03 |
| [0036](0036-claude-code-answers-through-the-local-cli.md) | Claude Code Answers Through the Local CLI | Superseded by ADR 0050 | 2026-12-05 |
| [0037](0037-fixed-allow-list-for-claude-answers.md) | Fixed Allow List for Claude Answers (amends ADR 0036) | Superseded by ADR 0050 | 2026-12-05 |
| [0038](0038-workspace-tabs-in-the-document-view.md) | Workspace Tabs in the Document View | Superseded by ADR 0046 | 2026-12-06 |
| [0039](0039-screenshot-baselines-compared-on-the-capturing-host.md) | Screenshot Baselines Compared on the Capturing Host | Accepted | 2026-12-08 |
| [0040](0040-remove-agenda.md) | Remove Agenda | Accepted | 2026-12-09 |
| [0041](0041-reduce-keywords-to-completion.md) | Reduce Keywords to Completion | Accepted | 2026-12-10 |
| [0042](0042-additional-presentations-stay-outside-the-editor-snapshot.md) | Additional Presentations Stay Outside the Editor Snapshot | Accepted | 2026-12-10 |
| [0043](0043-remove-vim-leader-and-help.md) | Remove Vim Leader and Vim Help | Accepted | 2026-12-11 |
| [0044](0044-deleted-nodes-outline.md) | Separate Deleted Nodes Navigation from Archive Changes | Accepted | 2026-12-12 |
| [0045](0045-archive-format.md) | Protect Large Archives with Document Format 10 | Accepted | 2026-12-13 |
| [0046](0046-replace-workspace-tabs-with-panes.md) | Replace Workspace Tabs with Panes | Accepted | 2026-12-16 |
| [0047](0047-remove-the-browser-version.md) | Remove the Browser Version | Accepted | 2026-12-17 |
| [0048](0048-remove-the-sidebar.md) | Remove the Sidebar | Accepted | 2026-12-19 |
| [0049](0049-remove-marks.md) | Remove Marks | Accepted | 2026-12-19 |
| [0050](0050-remove-claude-answers.md) | Remove Claude Answers | Accepted | 2026-12-19 |
| [0051](0051-remove-replace-mode-gv-and-counts.md) | Remove Replace Mode, gv and Command Counts | Accepted | 2026-12-22 |
| [0052](0052-remove-rarely-used-g-commands.md) | Remove Rarely Used g Commands | Accepted | 2026-12-24 |
| [0053](0053-macos-tests-run-locally.md) | Run macOS Functional Tests Locally | Accepted | 2026-12-25 |
| [0054](0054-derive-hyperlinks-from-node-text.md) | Derive Hyperlinks from Node Text | Accepted | 2026-12-25 |

Every ADR carries a `Status` of `Accepted` or `Superseded by ADR NNNN`, and this index lists every ADR. `npm run check:docs` enforces both.
