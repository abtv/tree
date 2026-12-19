# Vim interaction audit

The owner authorized all four findings from the 2026-12-12 state-machine audit of `56feb4c7`, including focused refactoring, verification and commits in Codex. This is the full review list. Work autonomously, in the order below. Keep [Vim behavior](../docs/product/vim.md), [input consistency](../docs/product/interaction.md), [editing](../docs/product/editing.md) and [renderer ownership](../docs/architecture/vim.md) as the boundaries. No new commands, dependencies, platform protocols or persisted state. No material product or architecture decisions delegated.

Status: Awaiting owner acceptance. The delivery comprises `38da8247`, `c68f82bd`, `52443246` and the V4 commit that sets this status. Next action: owner verification below.

| Task | Result and expected files | Acceptance evidence | Status |
| --- | --- | --- | --- |
| V1 | Read the live mode in `vim-keyboard-state.ts` and `use-node-input-bindings.ts`. Cover the real App and Electron keyboard paths. | §20.2.6 Select All yields character Visual from either Visual mode and Replace, like the menu. Check the next command, empty text and Insert. | Done |
| V3 | Consume whole-node counts and prefixes in `vim-command-state.ts` and `vim-keyboard-handler.ts`. | §§20.2.9, 14, 23, 33. After `V j g ArrowRight`, `J` extends without joining. Preserve shifted `gJ`, counts and exits. | Done |
| V2 | Check Replace after `Cmd+P` and mouse selection. Repair lost typing in `vim-session-finish.ts`, keyboard and pointer adapters as needed. | §28.1 and §§20.2.4–6. Verify the next key, prompt text, undo, disabled requests and selection behavior without a real Claude request. | Done |
| V4 | Reproduce empty node removal during counted and structural Insert. Guard capture in `editor-input-handlers.ts` and session owners where needed. | §§8.2–3, 20.2.10, 19. Check `3i Backspace Escape` and `o Backspace Escape .` with a nonempty neighbor, and deletion refused. | Done |

V1 and V3 use Moderate Risk validation under [Development §9](../docs/DEVELOPMENT.md). V2 and V4 use High Risk validation for changes to shared session completion. All four require focused regressions, `npm run check`, Electron tests, visual inspection, independent review and product verification. High Risk includes full Electron and the dependency audit.

V3 consumes a pending count and prefix even for an unsupported key or rejected command (§20.2.33). In V2 a drag uses ordinary character overwrite at the native selection start (§20.2.4). Only an unchanged double-click selection has whole-word replacement (§20.2.6). A locked editor cannot commit the question, so no request starts (§§16.2, 28.1). V4 applies the §8.3 successful-edit interruption rule to §8.2.

Claude answers left the product on 2026-12-19 ([ADR 0050](../docs/decisions/0050-remove-claude-answers.md)), so the `Cmd+P` and locked-question parts of V2 no longer apply. Its drag and double-click corrections remain.

## Owner involvement

Four of four working tasks delivered. V2 review identified two additional cases within the original scope, a double-click drag and a locked draft. Both are covered by the V2 correction. No unresolved recovery attempts. Keep the project limit of two unsuccessful attempts without new evidence per blocker and one administrative retirement after acceptance.

Use disposable nodes in Vim editing in `npm run dev`. Start each case in Normal mode with the physical keyboard.

1. On nonempty text try `R X Cmd+A` and `V Cmd+A`. Both should show VISUAL for the full text. Escape should return to NORMAL.
2. On the first of three sibling nodes, press `V j g ArrowRight` then `Shift+J`. All three should remain separate and highlighted.
3. On `alpha beta gamma`, press `R`, drag across the first two words and type `X`. Expect `Xlpha beta gamma`. A plain double-click on `beta` followed by `Y` should replace that word alone.
4. On an empty node below `ABC`, press `3i Backspace Escape`. Expect a single `ABC`. From its beginning press `rZ o Backspace Escape 0 l .`. Expect `ZZC` with no new node.

After the keyboard check, the owner must accept this delivery and confirm that no review tasks remain. Only then remove this plan and its index row.
