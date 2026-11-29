# Keywords Review Follow-ups

## Objective and source

The review of the keywords feature and of the removal of `#tag`, `@person` and `&event` markers (2026-11-29, commits `77520d4a`..`aa7f505c`) ended with nine questions for the Product Owner. On 2026-11-29 the Product Owner answered "do as your recommend": every recommendation below is authorized, as one batch. No other task is known; the batch closes when the Product Owner confirms that no further tasks remain.

Sources of truth: `docs/product/keywords.md` (PRODUCT §20.16), `docs/product/search.md` (§20.14), `docs/product/vim.md` (§20.2.32, §20.2.10), `docs/product/editing.md` (§10), `docs/architecture/application.md` §7.7, `docs/architecture/search.md` §13.3.5.

## Authorization

- Scope: tasks F1–F9 as recorded here, in Claude Code. Each task updates the owning requirement, adds or adjusts tests and is committed on its own.
- Delegated: implementation details that keep the recorded behavior. Reserved: any behavior beyond a task's outcome.
- Budget: nine tasks; recovery budget two fix cycles per task (procedure §12).

## Tasks

| ID | Outcome (authorized recommendation) | Files | Tier | Status |
| --- | --- | --- | --- | --- |
| F1 | A keyword view lists only nodes with an occurrence of the keyword under §20.16.2, so text where a longer keyword wins (`foo` inside `foo bar`) is not listed; listed nodes still stay listed. | `src/domain/keywords.ts`, `src/application/keyword-view.ts`, keyword tests, `docs/product/keywords.md` | Moderate | Done |
| F2 | The word `Keyword` in the keyword view's location bar is plain text: no pointer cursor or hover color. | `src/renderer/KeywordLocationBar.tsx`, `src/renderer/styles.css`, `e2e/electron/keywords.spec.ts` | Moderate (pixels) | Done |
| F3 | Agenda opened from a keyword view returns, when it closes, to the location, selection and caret from which the view was opened, as `Ctrl+O` does. | `src/application/editor-store.ts`, keyword store tests, `docs/product/keywords.md` | Moderate | Done |
| F4 | Search paths take keyword occurrences from each ancestor's cached whole-text occurrences that end within its label; the prefix-only recognizer is removed. | `src/domain/keywords.ts`, `src/application/node-result.ts`, keyword tests, `docs/architecture/search.md` | Moderate | Done |
| F5 | The `toggle-keyword` command on the selected keyword heading removes that keyword in standard editing, as `<Leader>tk` does. | `src/renderer/use-command-panel.ts`, tests, `docs/product/keywords.md` | Moderate | Done |
| F6 | README mentions `<Leader>tk`, `<Leader>k` and Cmd+click on a keyword in one line, without a new image. | `README.md` | Minimal | Done |
| F7 | `e2e/electron/marker-like-text.spec.ts` keeps only checks that need the real application (typing and composition in Tree, click and Tab acceptance of completion); cases repeated by focused tests are removed with their mapping in the commit. | `e2e/electron/marker-like-text.spec.ts` | Low | Done |
| F8 | Every Leader command started in character Visual mode ends Visual for Normal mode, as `<Leader>tk` does. **Not implemented:** PRODUCT §20.2.6 already keeps character Visual for commands that neither replace the selection nor reach another node (fold, Search, command panel, strikethrough), and the Leader commands follow it; the recommendation rested on the wrong premise that the behavior was unspecified. §20.2.32 now states the existing rule, and a test pins it. Reserved: whether to change §20.2.6 itself. | `docs/product/vim.md` §20.2.32, `src/renderer/App.keywords.test.tsx` | Minimal | Done (rule recorded; change reserved) |
| F9 | In Vim Insert mode the text-editing session does not end after five seconds without a change; the whole Insert session is one Undo step until it ends. | `src/application/editor-text-session.ts`, `src/application/editor-store.ts`, `src/renderer/use-node-input-bindings.ts`, `e2e/electron/undo-sessions.spec.ts`, `docs/product/editing.md` §10, `docs/product/vim.md`, `docs/VIM_CONFORMANCE.md` | Moderate | Done |

Acceptance evidence for every task: the owning requirement states the behavior, a test fails without the change and passes with it, `npm run check` passes, the affected Electron specs pass. After F9, an independent review of the batch and a product verification of F3, F5, F8 and F9.

## Next task

Owner confirmation that no tasks remain; then retire this plan. Batch review, product verification and full validation are done. The review found two F9 boundary gaps (switching Vim editing, macOS Ctrl caret keys) and a README wording error, fixed in follow-up commits. Reserved for the owner: whether to change PRODUCT §20.2.6 so that every Leader command ends character Visual (F8).

## Owner involvement

No owner check is required before the commits. Closure: the Product Owner confirms that no further tasks remain (one round).
