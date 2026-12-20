# UI audit fixes

Status: Awaiting owner acceptance. All five working tasks are complete.

The owner approved the fixes in stage 1 of the 2026-12-20 Tree UI audit on 058e69a5. Codex can implement all five working tasks in order. Preserve the compact outline, editing model, existing commands and data. The complete correction list follows. The audit's design proposals remain outside this approval. These include destination paths and a new Enter indicator, changes to dimming, shadows, hints, quit dialog styling, scaling supporting text and the two visual prototypes. No broader design decisions were delegated.

Use [Product](../docs/PRODUCT.md), [Architecture](../docs/ARCHITECTURE.md) and the [validation matrix](../docs/DEVELOPMENT.md#risk-based-validation). Each task is Moderate Risk, limited to renderer presentation or local interaction. Run the standard check, focused regressions and affected Electron specs. Inspect the real rendered states. Keep fixes separate. The working estimate allows five tasks, up to two recovery cycles per blocker without new evidence and a separate plan retirement after acceptance. U1 shortened the requirement after a documentation limit failure. U3 separated a context export after lint. U5 corrected focus return on unmount and made Home and End jump directly after a fast reversal failed in the browser suite. These were distinct issues, each resolved in one cycle.

| ID | Outcome and expected files | Depends on | Acceptance evidence | Status |
| --- | --- | --- | --- | --- |
| U1 | §2.1 Move to… geometry in StandardTools.tsx, standard-tools.css, tree-model.md and browser and standard-tools tests | None | Same centered picker from row and direct commands, including at 320 × 320. Search, cancellation and a long list remain usable. | Done |
| U2 | §§15.1, 20.5, 27.6 Archive indicators in ReadOnlyOutline.tsx, styles.css, Archive tests and trash screenshots | U1 | Missing recognition keeps the warning, empty success clears it. Automatic dark matches Dark in an empty Archive. | Done |
| U3 | §26 update feedback priority in renderer status components and affected tests including app-updates | U2 | A note notice replaces an update error. The latest progress returns after the notice. Preserve save errors. | Done |
| U4 | §§9.4, 20.3 About colors and key labels in about.css, standard-tools.css, about-window and standard-tools tests and screenshots | U3 | About matches Search in each appearance. Key labels use JetBrains Mono. | Done |
| U5 | §§1, 2.1, 2.2 Branch actions and Tree shortcuts in StandardTools.tsx, standard-tools.css, tree-model.md and browser and standard-tools tests | U4 | One active command across mouse and arrow input. Reach Done at minimum height by keyboard. Dismissal preserves the editor. | Done |

The existing direct Move to… layout applies to all routes. Keep controls accessible while only the options scroll. Follow keyboard-first operation (§1) for overflow in Tree shortcuts and the single highlighted Enter target (§2.1) when pointer and arrow input alternate. Use the existing behavior of update messages and stored recognition results. No new commands or persistent state.

## Owner involvement

Five working tasks. One pre-commit round with two checks, then one separate final acceptance round. No additional capability gaps known. No scale or native window change.

| When | Action and evidence |
| --- | --- |
| U5 before commit | Use the Mac keyboard in `npm run dev`. Check stationary pointer plus arrows in Branch actions and held scrolling keys in a short Tree shortcuts window, then dismissal and return to the note. Synthetic keys cannot verify native key repeat. |
| After U5 lands | Inspect the delivered revision and visual evidence, accept the result and confirm whether any further fixes from this review remain. Keep the plan and index until then. |

## Delivery

U1 landed in 03dfd40d, U2 in c3b90e5a, U3 in e21b47aa and U4 in f9245add. The U5 delivery is the commit containing this entry, with subject `fix(outline): keep one menu highlight and scroll shortcuts by keyboard`. Resolve its exact ID with `git log -1 --format=%H --fixed-strings --grep="fix(outline): keep one menu highlight and scroll shortcuts by keyboard"`.

The five tasks are implemented. The owner confirmed the two Mac keyboard checks on 2026-12-20. Additional review corrections kept the active dialog in control during About, made Enter honor deliberate pointer selection and made page jumps immediate on fast reversal. A row menu closes on resize even under About so an offscreen command cannot run. Each was resolved in one fix cycle. The first arrow still starts at a menu edge. The two original keyboard checks retain the same behavior. The local check, affected Electron specs and required independent passes succeeded. The review covered the renderer at the canonical test scale. The installed release is unchanged.

For acceptance, compare the eight states in `.scratch/ui-audit-fixes/index.html` with the reviewed baseline. Check the centered Move to… picker, recognition warnings, update priority, About and key labels, single branch choice and keyboard return from shortcuts. The four appearances and the minimum window were checked with synthetic profiles. Equal destination names remain ambiguous as before.

Next, wait for the owner to accept this revision and confirm that no additional stage 1 fixes remain. This is separate from the keyboard checks. Leave stages 2 and 3 outside the batch. Keep the evidence until acceptance. No acceptance response yet.
