# Vim interaction audit

The owner authorized all four findings from the 2026-12-12 state-machine audit of `56feb4c7`, including focused refactoring, verification and commits in Codex. This is the full review list. Work autonomously, in the order below. Keep [Vim behavior](../docs/product/vim.md), [input consistency](../docs/product/interaction.md), [Claude answers](../docs/product/claude-answers.md), [editing](../docs/product/editing.md) and [renderer ownership](../docs/architecture/vim.md) as the boundaries. No new commands, dependencies, platform protocols or persisted state. No material product or architecture decisions delegated.

Status: In progress. Next task: V4.

| Task | Result and expected files | Acceptance evidence | Status |
| --- | --- | --- | --- |
| V1 | Read the live mode in `vim-keyboard-state.ts` and `use-node-input-bindings.ts`. Cover the real App and Electron keyboard paths. | §20.2.6 Select All yields character Visual from either Visual mode and Replace, like the menu. Check the next command, empty text and Insert. | Done |
| V3 | Consume whole-node counts and prefixes in `vim-command-state.ts` and `vim-keyboard-handler.ts`. | §§20.2.9, 14, 23, 33. After `V j g ArrowRight`, `J` extends without joining. Preserve shifted `gJ`, counts and exits. | Done |
| V2 | Check Replace after `Cmd+P` and mouse selection. Repair lost typing in `vim-session-finish.ts`, keyboard and pointer adapters as needed. | §28.1 and §§20.2.4–6. Verify the next key, prompt text, undo, disabled requests and selection behavior without a real Claude request. | Done |
| V4 | Reproduce empty node removal during counted and structural Insert. Guard capture in `editor-input-handlers.ts` and session owners where needed. | §§8.2–3, 20.2.10, 19. Check `3i Backspace Escape` and `o Backspace Escape .` with a nonempty neighbor, and deletion refused. | Ready |

The rows are independent except for the shared handler baseline. Each renderer correction is Moderate Risk under [Development §9](../docs/DEVELOPMENT.md), with focused regressions, `npm run check`, affected Electron tests, visual inspection, full Chromium for shared UI, review and product verification. Escalate the tier if a process or persistence boundary changes. Update the corresponding tests and Vim conformance inventory. Reproduce before changing behavior. Keep proven safeguards.

V2 uses High Risk validation because the named completion reasons replace the shared Replace policy's positional flags across command, pointer and focus paths. Same-editor drags use ordinary character overwrite at the native selection start (§20.2.4). Only double-click has whole-word replacement (§20.2.6).

## Owner involvement

Four working tasks. Use the project recovery limit of two unsuccessful attempts without new evidence per blocker. Reserve one administrative retirement after acceptance. The owner will return to check results. No pre-commit approval requested. One keyboard verification round on the delivered work in `npm run dev` covers V1, V3, V2 and V4 using the sequences above. No rendering scale change. Automated Electron, Chromium and unit tests are available. A separate final acceptance must confirm the result and that no review tasks remain before retiring this plan.
