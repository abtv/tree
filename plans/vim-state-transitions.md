# Vim state transitions

The owner approved all six findings from the Vim state-machine audit of `01edde3c`, in six separate commits. Use the existing renderer and application owners. The requirements are in [Vim emulation](../docs/product/vim.md), [Agenda](../docs/product/agenda.md) and [keyword views](../docs/product/keywords.md). There are no outstanding product decisions.

| Task | Implementation and test owners | Acceptance | Tier | Status |
| --- | --- | --- | --- | --- |
| 1. Restore the displayed selection | vim-node-visual-commands, vim-visual-memory, heading key handlers, App.vim-visual-restore | Hidden text leaves focus unchanged in keyword views and Agenda. Displayed descendants restore even when collapsed in Tree, including from a view heading. Agenda selects the matching occurrence. | Moderate | Done |
| 2. Delete the last count digit | vim-command-state, vim-key-aliases, keyword-heading-keys | After `2 Delete Space s`, Search opens. Removing a motion count keeps the pending operator. Heading counts also lose one digit at a time. | Moderate | Done |
| 3. End a held Visual gesture | use-node-input-bindings | Escape before mouseup keeps Normal after release for a held double-click or Shift-click. The next edit acts on one character. | High | Done |
| 4. Interrupt Insert capture | EditorStore, editor-input-handlers, App.vim-repeat | Structural Enter and the strikethrough shortcut keep Insert active, discard extra copies and preserve the preceding dot command. Agenda newline remains text. | Moderate | Done |
| 5. Move between Agenda rows from Visual | agenda-row-keyboard | Up/Down on a wrapped read-only path leave Visual and select the adjacent row. Normal visual-line motion still works. | Moderate | Done |
| 6. Bound counted Tree motion geometry | vim-keyboard-handler | Keep at most one measurement row alive during counted motion and release it on exit. Preserve the destination and horizontal goal. | High | Done |

All six tasks are done. Status: Awaiting owner acceptance. Next task: the owner checks the changed input on a physical keyboard and confirms the six fixes complete the batch.

The delivery ends at the commit titled `perf(vim): release each row measurement during counted navigation`. The 101j regression measured 68 simultaneous hidden rows before the fix, one after it and zero on exit. The full Electron run passed 747 of 748 cases. The remaining native-window focus case passed separately on the same production code. Its initial failure remains unexplained.

## Owner involvement

Codex owns six working tasks and in-scope review corrections. Recovery follows workflow §12, with escalation after two unsuccessful fix cycles at the same blocker without new evidence. In one final acceptance round, the owner can use the real keyboard in `npm run dev` to check the input sequences above and confirm that the review list is exhausted. Acceptance authorizes one closure task to retire this plan.
