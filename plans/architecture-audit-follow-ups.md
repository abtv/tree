# Architecture audit follow-ups

Status: Awaiting owner acceptance

The owner authorized all five items in the December 1 architecture review on `390269d2` and requested separate commits. Use Codex. Preserve the file format, public clone APIs, valid Vim edits and current Find fold ownership. The implementation allowance covers five working tasks, up to two recovery cycles per blocker and a separate plan-retirement commit after acceptance.

| Task | Scope and acceptance evidence | Validation | Status |
| --- | --- | --- | --- |
| 1 | Correct the obsolete visibility-preference queue and test description in [§13.8.3](../docs/architecture/save-scheduling.md). Check the current flush and guards. | Minimal | Done |
| 2 | Share the iterative traversal in `src/domain/document-operations.ts`. Characterize fresh-ID order across branches and preserve deep-copy behavior in the domain tests. | Low, internal refactor | Done |
| 3 | Enforce ordered, disjoint original-text ranges in `replayLinkedTextSplices` in `src/domain/document-links.ts`. Preserve the text and links on rejected input and existing valid Vim repeat semantics under [ADR 0013](../docs/decisions/0013-position-based-multi-edit-text-changes.md). | Moderate, domain contract | Done |
| 4 | In `src/application/editor-store.ts`, measure return positions only for a displayed Tree location. Test entering a root node from a keyword view and leaving to Tree under [§7.1](../docs/product/editing.md). | Moderate, navigation | Done |
| 5 | Preserve the Tree origin's return path across a temporary keyword view. Test opening and closing the view inside an entered node, going back and abandoning an origin that leaves the path. | Moderate, navigation | Done |

Next task: await owner acceptance of the five delivered changes and confirmation that the review list is complete. Then retire this plan and its index entry.

## Owner involvement

Navigation changes apply to existing commands. Automated tests exercise the paths. The batch has one final owner acceptance round after the five commits, including confirmation that the review list is complete.

For acceptance, inspect the normal Tree reveal after leaving a root member entered from a keyword list and the restored Tree row after opening and closing a keyword list inside a node. Both paths were checked in Electron. All five working tasks are delivered. One plan-retirement commit is authorized after acceptance.
