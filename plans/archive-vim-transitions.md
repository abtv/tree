# Archive and Vim transitions

The owner authorized all five findings in the Codex state-machine review of `d3002b73` on 2026-12-13, in this order. This is the complete batch. Keep [Archive](../docs/product/workspace-tabs.md), [local search](../docs/product/search.md), [Vim](../docs/product/vim.md), [ADR 0044](../docs/decisions/0044-deleted-nodes-outline.md) and [ADR 0014](../docs/decisions/0014-single-owner-for-renderer-interaction-state.md) as the boundaries. No ZIP, storage, native shortcut mapping, Replace policy or platform changes. Local implementation choices only. Reserve scope and product changes for the owner.

Status: Awaiting owner acceptance. Delivered through the V3 commit setting this status. The owner checks below and confirmation that no tasks remain are pending.

| Task | Outcome and expected files | Acceptance evidence | Status |
| --- | --- | --- | --- |
| A1 | Keep the Archive place on background updates in editor-store.ts and App.tsx. Update workspace-tabs.md, outline tests and trash.spec.ts. | Preserve a valid child, caret and folds after deleting an unrelated note. Check first visit, missing selection, empty view and history focus. | Done |
| A2 after A1 | Close Archive Find on a text click in ReadOnlyOutline.tsx. Cover App.workspace-tabs and trash.spec.ts. | Preserve the clicked position or range, discard queued jumps and recall the confirmed query. Disclosure clicks keep Find open. | Done |
| V1 after A2 | Discard pending Vim commands on Find Next and Previous in notes in App.tsx and the search adapters. Update search.md, App and local-search tests. | After a pending cut, navigation by shortcut or menu with no query or a match must leave the next d as the first key. Preserve Visual and pending edit rules. | Done |
| V2 after V1 | Bind plain and structural Insert recording to the destination in vim-edit-session.ts, vim-command-state.ts, vim-session-finish.ts and keyboard adapters. Update Vim docs, focused and native dispatch tests. | On a last empty child, o followed by Down, Escape and dot must not repeat the next row. Preserve new-node focus transfer, successful capture and other interruptions. | Done |
| V3 after V2 | End Insert recording when vim-node-visual-commands.ts accepts the shift dispatched by editor-input-handlers.ts. Update vim.md, App.structure and tab-structure tests. | Counted Insert keeps one copy. Dot repeats the shift and undo separates it from typing. Refused shifts retain recording and position. | Done |

Use [Development §9](../docs/DEVELOPMENT.md#risk-based-validation) with focused failing regressions, standard validation, applicable Electron scenarios and visual inspection, independent review and product verification. A1, A2 and V1 are contained renderer changes (Moderate Risk). Guard A1 against walking the hidden archive. V2 and V3 share Insert completion (High Risk). Include full hidden Electron, the system selection and dependency audit for High Risk, plus built Chromium for shared UI. Reuse unchanged inputs only.

## Delivery

The five implementation tasks are complete. A1 `c682bdf9` and A2 `f0cd96a5` retain the Archive place and dismiss Find. V1 `c99f7d27` interrupts pending commands and keeps the visible Visual range on a failed search. V2 `b13b064f` binds recording to the destination. The V3 commit that sets this plan to awaiting acceptance handles the successful shift where Tree knows whether it moved the node.

Review corrections covered inactive Archive indexing, obsolete folds, pointer selection, highlighted headings, Visual selection and focus changes without blur on windowed rows. Each correction was verified. No open repair cycle remains. Preserve the recovery limit below for any owner findings. Only retirement is budgeted after acceptance.

## Owner involvement

Five implementation tasks, up to two unsuccessful recovery cycles per blocker without new evidence, then one separate retirement after acceptance. The owner made the Mac available for the system suite. Automated checks use isolated data. No planned pre-commit manual rounds. One final round after delivery includes the physical keyboard in `npm run dev` and acceptance. Use disposable notes.

1. In Archive expand a branch and select a child. Return to notes, delete another branch and reopen Archive. Check the child and folds. Confirm a Find query and click the text. The highlights should disappear and n should recall the query.
2. In notes press d, Cmd+G, d before the first search. The note should remain. Cancel with Escape and repeat with Cmd+Shift+G.
3. On the last empty child of an expanded branch with a following row, press o, Down, Escape and dot. The following row must not be copied.
4. At the beginning of a second root, type 3iX, Tab and Escape. Check one X and undo the indent with u. Press dot to repeat the indent. On a fresh first root, type 3iX, Shift+Tab and Escape. The refused outdent should leave three copies of X.

After delivery, ask for acceptance of the tested revision and confirmation that no items remain. The earlier workspace and Vim reviews stay separate.
