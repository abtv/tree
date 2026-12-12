# Deleted Nodes and workspace audit

The owner approved this complete follow-up batch in Codex on 2026-12-12 after the architecture audit of 9a96f18a. Work in order without a new approval. Preserve [workspace tabs](../docs/product/workspace-tabs.md), [Search](../docs/product/search.md), [saved positions](../docs/product/persistence.md), [Vim](../docs/product/vim.md) and [ADR 0044](../docs/decisions/0044-deleted-nodes-outline.md). Local implementation choices are delegated. Changes to commands, storage, architecture boundaries or product behavior need owner approval. Audit item 4 (combining Normal and Visual puts) is deferred. Correct its documentation only. TD-006 stays deferred.

| Task | Scope and files | Acceptance and validation | Status |
| --- | --- | --- | --- |
| W1 (item 2) | Reproduce the two-heading save risk, correct it if confirmed in use-scroll-restoration.ts, hook and trash tests, architecture §13.5.4 | The saved position belongs to notes while Deleted Nodes scrolls independently. High Risk for save capture. | Done in 0779df9a |
| W2 (item 1), after W1 | Share horizontal row access in vim-horizontal-navigation.ts, vim-keyboard-handler.ts and read-only-outline-navigation.ts. Share the measurement lifetime in vim-vertical-navigation.ts. Update tests and architecture §§8.3.2, 21.1.5–6. | One initial lookup per counted horizontal motion, no row copy for local keys and one measurement at a time. Keep the image stop and text return in outline-input.ts across strokes (§20.2.9). Forward the image caret to clipboard export (§20.2.22). Compare work before and after, cover heading and image boundaries. High Risk for scale. | Done in the navigation performance commit |
| W3 (item 3), after W2 | Centralize destination choice in workspace-tabs.ts and editor-store.ts. Update focused tests and architecture §§7.8, 13.5.7. | Preserve active and recent matches, ordinary reuse, history exceptions, caret, Find and browser behavior. Moderate Risk for pure routing, raise if shared state changes. | Ready |

Next task is W3. Budget is three working tasks with two repair cycles per blocker, plus one separate closure task. Run the [validation matrix](../docs/DEVELOPMENT.md#risk-based-validation) and independent reviews per task. Reuse unchanged checks. No schema, IPC or dependency changes.

## Owner involvement

Automate W1 save and restart, W2 navigation and scale, W3 Search and tab choice. Docker, Electron and unit tests are available. Verify browser execution during validation. No planned changes to native input mapping or display scale. One final owner round after the three commits to check W2 with a physical keyboard in `npm run dev` (h/l, counted j/k and gg/G across headings, images and rows in notes and Deleted Nodes), accept the result and confirm there are no remaining items in this batch.
