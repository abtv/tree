# UI audit fixes

Status: In progress. Next: U5 Fix menu highlighting and keyboard scrolling.

The owner approved the fixes in stage 1 of the 2026-12-20 Tree UI audit on 058e69a5. Codex can implement all five working tasks in order. Preserve the compact outline, editing model, existing commands and data. The complete correction list follows. The audit's design proposals remain outside this approval. These include destination paths and a new Enter indicator, changes to dimming, shadows, hints, quit dialog styling, scaling supporting text and the two visual prototypes. No broader design decisions were delegated.

Use [Product](../docs/PRODUCT.md), [Architecture](../docs/ARCHITECTURE.md) and the [validation matrix](../docs/DEVELOPMENT.md#risk-based-validation). Each task is Moderate Risk, limited to renderer presentation or local interaction. Run the standard check, focused regressions and affected Electron specs. Inspect the real rendered states. Keep fixes separate. The working estimate allows five tasks, up to two recovery cycles per blocker without new evidence and a separate plan retirement after acceptance. No recovery cycles used.

| ID | Outcome and expected files | Depends on | Acceptance evidence | Status |
| --- | --- | --- | --- | --- |
| U1 | §2.1 Move to… geometry in StandardTools.tsx, standard-tools.css, tree-model.md and browser and standard-tools tests | None | Same centered picker from row and direct commands, including at 320 × 320. Search, cancellation and a long list remain usable. | Done |
| U2 | §§15.1, 20.5, 27.6 Archive indicators in ReadOnlyOutline.tsx, styles.css, Archive tests and trash screenshots | U1 | Missing recognition keeps the warning, empty success clears it. Automatic dark matches Dark in an empty Archive. | Done |
| U3 | §26 update feedback priority in renderer status components and affected tests including app-updates | U2 | A note notice replaces an update error. The latest progress returns after the notice. Preserve save errors. | Done |
| U4 | §§9.4, 20.3 About colors and key labels in about.css, standard-tools.css, about-window and standard-tools tests and screenshots | U3 | About matches Search in each appearance. Key labels use JetBrains Mono. | Done |
| U5 | §§1, 2.1, 2.2 Branch actions and Tree shortcuts in StandardTools.tsx, standard-tools.css, tree-model.md and browser and standard-tools tests | U4 | One active command across mouse and arrow input. Reach Done at minimum height by keyboard. Dismissal preserves the editor. | In progress |

The existing direct Move to… layout applies to all routes. Keep controls accessible while only the options scroll. Follow keyboard-first operation (§1) for overflow in Tree shortcuts and the single highlighted Enter target (§2.1) when pointer and arrow input alternate. Use the existing behavior of update messages and stored recognition results. No new commands or persistent state.

## Owner involvement

Five working tasks. One pre-commit round with two checks, then one separate final acceptance round. No additional capability gaps known. No scale or native window change.

| When | Action and evidence |
| --- | --- |
| U5 before commit | Use the Mac keyboard in `npm run dev`. Check stationary pointer plus arrows in Branch actions and held scrolling keys in a short Tree shortcuts window, then dismissal and return to the note. Synthetic keys cannot verify native key repeat. |
| After U5 lands | Inspect the delivered revision and visual evidence, accept the result and confirm whether any further fixes from this review remain. Keep the plan and index until then. |
