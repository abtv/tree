# Vim state transitions

The owner approved all six findings from the Vim state-machine audit of `01edde3c`, in six separate commits. Use the existing renderer and application owners. The requirements are in [Vim emulation](../docs/product/vim.md), [Agenda](../docs/product/agenda.md) and [keyword views](../docs/product/keywords.md). There are no outstanding product decisions.

| Task | Implementation and test owners | Acceptance | Tier | Status |
| --- | --- | --- | --- | --- |
| 1. Restore the displayed selection | vim-node-visual-commands, vim-visual-memory, heading key handlers, App.vim-visual-restore | Hidden text leaves focus unchanged in keyword views and Agenda. Displayed descendants restore even when collapsed in Tree, including from a view heading. Agenda selects the matching occurrence. | Moderate | Done |
| 2. Delete the last count digit | vim-command-state, vim-key-aliases, keyword-heading-keys | After `2 Delete Space s`, Search opens. Removing a motion count keeps the pending operator. Heading counts also lose one digit at a time. | Moderate | In progress |
| 3. End a held Visual gesture | use-node-input-bindings | Escape before mouseup keeps Normal after release for a held double-click or Shift-click. The next edit acts on one character. | High | Ready |
| 4. Interrupt Insert capture | EditorStore, editor-input-handlers, App.vim-repeat | Structural Enter and the strikethrough shortcut keep Insert active, discard extra copies and preserve the preceding dot command. Agenda newline remains text. | Moderate | Ready |
| 5. Move between Agenda rows from Visual | agenda-row-keyboard | Up/Down on a wrapped read-only path leave Visual and select the adjacent row. Normal visual-line motion still works. | Moderate | Ready |
| 6. Bound counted Tree motion geometry | vim-keyboard-handler | Keep at most one measurement row alive during counted motion and release it on exit. Preserve the destination and horizontal goal. | High | Ready |

Next task: implement task 2. The tasks have no implementation dependencies. Validate their combined interaction and stage each fix with its own regression. Shared renderer checks include the prepared Chromium container. Full Electron functional validation covers the two High Risk paths. Use focused real-layout measurement for task 6.

## Owner involvement

Codex owns six working tasks and in-scope review corrections. Recovery follows workflow §12, with escalation after two unsuccessful fix cycles at the same blocker without new evidence. In one final acceptance round, the owner can use the real keyboard in `npm run dev` to check the input sequences above and confirm that the review list is exhausted. Acceptance authorizes one closure task to retire this plan.
