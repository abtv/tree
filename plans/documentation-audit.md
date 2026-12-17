# Documentation audit follow-up

Status: Awaiting owner acceptance. Next task: Owner acceptance and confirmation that no tasks remain.

The owner authorized all seven findings in the Tree audit of `d78d05de` in Codex. The numbers below are the original report IDs. For finding 7 the owner chose to remove Look Up and Search with Google. The documentation pass has ended. This work covers the seven corrections, their regressions and required documentation. Keep the current file formats, native editing commands, playback of ordinary Vim puts and bounds on untrusted input. No unrelated changes or publishing.

Seven working tasks. Execute independent fixes in the order shown, with focused commits. Use the recovery limit in [procedure §12](../docs/AGENT_WORKFLOW.md#session-boundaries) for each blocker. No separate repair allowance was specified. Reserve one plan retirement step after explicit acceptance and confirmation that no review items remain. Record new material product, compatibility or architecture choices with the owner first.

| ID | Outcome and files (including adjacent tests) | Required evidence | [Tier](../docs/DEVELOPMENT.md#risk-based-validation) | Status |
| --- | --- | --- | --- | --- |
| 2 | [Keyword completion](../docs/product/keywords.md#20165-completion) in `src/renderer/completion-sources.ts`, `use-completion.ts` | Accept September in Sep 15, keep the day and undo once. Date completion keeps its full range. | Moderate | Done |
| 3 | [Vim puts](../docs/product/vim.md#20213-put-commands) in `src/renderer/vim-keyboard-handler.ts`, `docs/VIM_CONFORMANCE.md` | After yyjV, gp and gP preserve the branch, mode and register. Ordinary puts still work. | Moderate | Done |
| 5 | [Marks pane](../docs/product/workspace.md#274-sidebar) in `src/renderer/App.tsx`, `application-commands.ts` | From the pane toggle the keyword at the retained caret or selection, preserve pane focus. | Moderate | Done |
| 6 | [Search](../docs/product/search.md#20147-opening-and-dismissing-results) in `src/renderer/App.tsx` | Accept the current Top level or Archive from the pane. Focus the main view. Escape restores the pane. | Moderate | Done |
| 7 | [Context menu](../docs/product/clipboard-and-paste.md#132-editable-node-context-menu) in renderer pointer handlers, Electron menu, IPC contract and docs | No selected text in the request. Only Cut, Copy, Paste and Select All remain for editable notes. | High | Done |
| 4 | [Rich paste](../docs/product/clipboard-and-paste.md#131-selecting-copying-cutting-and-pasting-linked-text) in `src/shared/clipboard-links.ts` and clipboard adapters | Copy and paste 101 links with text and destinations intact. Keep parsing bounded. | High | Done |
| 1 | [Export](../docs/product/desktop-data.md#252-export) in `src/application/notes-archive/`, `src/infrastructure/main/notes-archive/` and `src/web/archive/` | Omit and report unusable PNGs. Import the resulting ZIP and preserve good images. | High | Done |

## Owner involvement

Automated checks cover browser and Electron behavior. The owner supplied a free Mac for system and performance tests. For the physical keyboard check, use temporary notes in `npm run dev`. Automation cannot reproduce all native input methods or key repeat.

1. With a visible sidebar containing a mark, put the caret on `September` in standard editing. Press `Ctrl+Tab`, open the command panel with `Cmd+Shift+P` and run `toggle-keyword`. Check that Tree marks the word and keeps focus in the sidebar.
2. Return to the editor. Type ` 15` on a new line, move to the start and type `Sep`. Select the keyword `September` with the arrow keys and press `Tab`. Expect `September 15`. Undo once to get `Sep 15`.
3. At Top level, press `Ctrl+Tab`, open Search with `Cmd+F` and choose Top level. Focus should return to the tree. Repeat in Archive with the Archive result. Dismissing Search with `Escape` should keep focus in the sidebar.
4. In Vim Normal mode on the first of two siblings, type `yyjVgp`. The second sibling should stay selected in Visual mode. Press `Escape`, return to the first sibling and try `yyjVgP`. Neither sequence should replace a node.
5. In standard editing, inspect the context menu inside and outside a text selection. Expect only Cut, Copy, Paste and Select All. A click outside the selection should move the caret there.

After checking the result, confirm acceptance of the seven outcomes and whether any review tasks remain.
