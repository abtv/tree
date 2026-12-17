# Documentation audit follow-up

Status: In progress. Next task: Ignore whole-node Visual gp and gP.

The owner authorized all seven findings in the Tree audit of `d78d05de` in Codex. The numbers below are the original report IDs. For finding 7 the owner chose to remove Look Up and Search with Google. The documentation pass has ended. This work covers the seven corrections, their regressions and required documentation. Keep the current file formats, native editing commands, playback of ordinary Vim puts and bounds on untrusted input. No unrelated changes or publishing.

Seven working tasks. Execute independent fixes in the order shown, with focused commits. Use the recovery limit in [procedure §12](../docs/AGENT_WORKFLOW.md#session-boundaries) for each blocker. No separate repair allowance was specified. Reserve one plan retirement step after explicit acceptance and confirmation that no review items remain. Record new material product, compatibility or architecture choices with the owner first.

| ID | Outcome and files (including adjacent tests) | Required evidence | [Tier](../docs/DEVELOPMENT.md#risk-based-validation) | Status |
| --- | --- | --- | --- | --- |
| 2 | [Keyword completion](../docs/product/keywords.md#20165-completion) in `src/renderer/completion-sources.ts`, `use-completion.ts` | Accept September in Sep 15, keep the day and undo once. Date completion keeps its full range. | Moderate | Done |
| 3 | [Vim puts](../docs/product/vim.md#20213-put-commands) in `src/renderer/vim-keyboard-handler.ts`, `docs/VIM_CONFORMANCE.md` | After yyjV, gp and gP preserve the branch, mode and register. Ordinary puts still work. | Moderate | In progress |
| 5 | [Marks pane](../docs/product/workspace.md#274-sidebar) in `src/renderer/App.tsx`, `application-commands.ts` | From the pane toggle the keyword at the retained caret or selection, preserve pane focus. | Moderate | Planned |
| 6 | [Search](../docs/product/search.md#20147-opening-and-dismissing-results) in `src/renderer/App.tsx` | Accept the current Top level or Archive from the pane. Focus the main view. Escape restores the pane. | Moderate | Planned |
| 7 | [Context menu](../docs/product/clipboard-and-paste.md#132-editable-node-context-menu) in renderer pointer handlers, Electron menu, IPC contract and docs | No selected text in the request. Only Cut, Copy, Paste and Select All remain for editable notes. | High | Planned |
| 4 | [Rich paste](../docs/product/clipboard-and-paste.md#131-selecting-copying-cutting-and-pasting-linked-text) in `src/shared/clipboard-links.ts` and clipboard adapters | Copy and paste 101 links with text and destinations intact. Keep parsing bounded. | High | Planned |
| 1 | [Export](../docs/product/desktop-data.md#252-export) in `src/application/notes-archive/`, `src/infrastructure/main/notes-archive/` and `src/web/archive/` | Omit and report unusable PNGs. Import the resulting ZIP and preserve good images. | High | Planned |

## Owner involvement

One desktop availability confirmation for system tests and visible archive measurements. Automated checks include the browser build, Electron and independent verification. The owner checks physical keyboard input in `npm run dev` at the implementation milestone because automation cannot reproduce native input methods and repeat. Check keyword acceptance with Tab, both shifted and unshifted Visual sequences, Ctrl+Tab, command panel and Search focus. One separate final acceptance round covers the seven outcomes and confirmation of the full list. A blocked desktop or a rejected outcome may require another round.
