# Simpler hyperlinks and Archive

Status: Awaiting owner acceptance

## Objective

Make two features cheaper to change without taking away what the Product Owner uses:

1. A hyperlink is computed from a node's text instead of stored as ranges that every edit must keep aligned.
2. Archive shows deleted branches without a caret inside their text.

Unused code found on the way is removed.

Requirements: [Clipboard and Paste](../docs/product/clipboard-and-paste.md) §12–§14, [Persistence](../docs/product/persistence.md) §16.1, [Vim-Inspired Editing](../docs/product/vim.md) §20.2, [Workspace](../docs/product/workspace.md) §27.6. Architecture: [Domain model](../docs/architecture/domain-model.md), [Persistence](../docs/architecture/persistence.md), [Attachments and clipboard](../docs/architecture/attachments-and-clipboard.md). Decision: [ADR 0054](../docs/decisions/0054-derive-hyperlinks-from-node-text.md).

## Scope limits

* The save policy of §16.1 keeps its four triggers. Only the way Tree notices an inserted hyperlink changes.
* Copy and cut keep writing clickable hyperlinks to the system clipboard.
* The recognizer stays as it is, except for item 4 of the authorization: a hyperlink is a whitespace-delimited word that is a valid HTTP(S) URL. No trimming of punctuation and no other scheme.
* The two editor elements stay: a text area for a node without hyperlinks and a rich editor for a node with them.
* The Product Owner uses the active-line tint per display line, line numbers and the hold that starts a node drag. They are out of scope.
* No document format version changes.

## Authorization

On 2026-12-25 the Product Owner, in one conversation:

1. approved computing hyperlinks from text, removing the caret inside Archive text and deleting unused code, and declined the other candidates of the same report;
2. confirmed three further effects of computed hyperlinks: a separate address that is plain text today becomes a hyperlink, also in notes saved earlier; an earlier Tree release shows an address saved by the new release as plain text until that text is edited; a hyperlink inside joined text such as `(https://example.com)` stops being one, and going back to an earlier release does not restore it. Note text never changes;
3. chose, for Archive, that `j`, `k` and the vertical arrows keep moving by display line as in notes. The tint per display line, the jump to the line of a Search match and `yy` on an attached image stay. The caret, the horizontal and word motions, the find motions, character Visual mode, text yanks, text selection by keyboard or pointer, and `Cmd+A` and `Cmd+C` on text leave Archive. A whole node is still copied with `yy` or the branch copy command.

On 2026-12-26 the Product Owner made the real-keyboard check of round 1 and returned the result with two items, which add tasks L4 and A2:

4. `https:example.com`, an address whose slashes were deleted, stayed a hyperlink. It must be ordinary text;
5. in Archive a plain click on a hyperlink only selects its row, and `Cmd+click` opens it, as in notes (the answer to round 2).

The approval covers the whole plan. Commits are local on `main`. Pushing and releasing are reserved for the Product Owner.

Tool: Claude Code. Working tasks: 7, so the result needs explicit final acceptance. Execution budget: 7 tasks. Recovery budget: 2 fix cycles per task. Closure allowance: 1 documentation commit.

Delegated: none. The minor-gap rule of `AGENTS.md` §5 applies to each task.

Reserved for the Product Owner: a smarter recognizer beyond item 4, a format version change, any visible change not listed here, and any Archive command not named in item 3.

## Tasks

Order: D0, L1, L2, L3, A1, then L4 and A2 from the returned result. L2 and L3 depend on L1. A1 is independent of the L tasks but follows them so that each revision is validated alone.

| ID | Outcome | Expected production files | Acceptance evidence | Tier | Status |
| --- | --- | --- | --- | --- | --- |
| D0 | The unused command that deleted a whole hyperlink is gone | `src/application/editor-store.ts`, `src/domain/document-operations.ts`, `src/domain/document.ts` | No caller of `deleteLink` remains; `npm run check` passes. Commit `7aecf5b7` | Low | Done |
| L1 | Hyperlinks that Tree shows, opens, protects from case commands and copies come from the node's text. Stored ranges are still written but nothing reads them for these purposes | `src/domain/document-links.ts`, `src/domain/document.ts`, `src/renderer/NodeInput.tsx`, `editor-dom.ts`, `node-input-text-handlers.ts`, `vim-keyboard-handler.ts`, `vim-text-commands.ts`, `src/application/editor-clipboard-transitions.ts` | See L1 below. Commit `e31f9341` | High | Done |
| L2 | Paste ignores hyperlink markup in the clipboard; the pasted text decides. The main process no longer reads clipboard HTML | `src/shared/clipboard-links.ts` (removed), `src/shared/ipc.ts`, `src/infrastructure/main/clipboard.ts`, `src/electron/main/index.ts`, `src/application/editor-clipboard-transitions.ts`, `editor-content-changes.ts`, `editor-store.ts`, `src/domain/document-operations.ts`, `document-links.ts`, `src/renderer/test/real-store-harness.ts`, `scripts/check-application-imports.test.mts` | See L2 below. Commit `02f0dbaa` | High | Done |
| L3 | A node stores no hyperlink ranges. A saved `links` field is ignored and the next save omits it. The save trigger for an inserted hyperlink is computed from the text | `src/domain/document-types.ts`, `document-links.ts`, `document.ts`, `document-operations.ts`, `document-serialization.ts`, `src/application/save-policy.ts`, `editor-store.ts`, `editor-content-changes.ts` (removed), `editor-clipboard-transitions.ts`, `editor-node-visual-transitions.ts`, `editor-undo-focus.ts`, `src/renderer/node-input-text-handlers.ts`, `link-caret.ts`, `use-node-input-bindings.ts`, `vim-text-commands.ts`, `vim-keyboard-handler.ts`, `scripts/regex-resource-probe.mts` | See L3 below. Commit `b581c305` | High | Done |
| A1 | An Archive row has a selected display line and no caret inside its text | `src/renderer/ReadOnlyOutline.tsx`, `read-only-outline-navigation.ts`, `row-text-keys.ts` (removed), `row-caret.ts` (removed), `outline-input.ts`, `active-line-highlight.ts`, `standard-actions.ts`, `deleted-node-commands.ts`, `editor-dom.ts`, `App.tsx`, `styles.css`, `shortcut-profile.ts`, `vim-command-state.ts`, `scripts/quick-test-scope.mts` | See A1 below. Commit `33988fa8` | Moderate, with independent review and product verification | Done |
| L4 | An address is a hyperlink only when it begins with `http://` or `https://` and its host follows the two slashes | `src/domain/document-links.ts` | See L4 and A2 below. Commit `d6cb5a01` | Moderate, with independent review and product verification | Done |
| A2 | In Archive a plain click on a hyperlink opens nothing and `Cmd+click` opens it | `src/renderer/ReadOnlyOutline.tsx`, `styles.css` | See L4 and A2 below | Moderate, with independent review and product verification | Done |

Exact next task: none. The Product Owner repeats the check of the two repaired parts (round 3) and accepts or returns the result.

### Validation for L1, L2 and L3

High Risk, because each one changes the clipboard or the persisted document. Run one command at a time:

1. `npm run check`
2. `npm run test:e2e`
3. `npm run test:e2e -- --config=config/testing/playwright.system.config.ts`
4. `npm run audit`

L1 and L3 change the cost of typing in a node with hyperlinks, so they also run `npm run test:perf -- perf/electron/rich-typing.spec.ts` before and after on the same Mac. L2 and L3 run `npm run test:performance` for the regular-expression guards. The full Electron performance suite is not needed: the cost is bounded to the rows being edited or drawn.

Each task gets the independent reviewer and the product verifier after validation and before its commit. The reviewer also traces the removed tests of L2, L3 and A1 to the assertions that still detect each failure.

### L1. Show and use hyperlinks from text

* Add `nodeLinks(node)` to the domain. It runs the existing `recognizeHttpLinks` over the node's text and remembers the result per node object in a `WeakMap`, so a row that renders again does not scan again. Nodes are immutable, so the result cannot go stale.
* `NodeInput` chooses the rich editor from `nodeLinks`. `richTextHtml` draws them, which also covers Archive.
* The text area schedules the focus and caret restoration whenever the new text has a hyperlink and no composition is active. When a composition ends in a text area whose text has a hyperlink, `NodeInput` asks for the projection commit that replaces the text area, and the input registration keeps the focus and the selection on the rich editor.
* Vim Normal `Enter`, the case commands of both Visual modes and `~`, and the copy and cut payload use `nodeLinks`.
* Stored ranges keep their writers and the save trigger until L3.

Acceptance evidence:

* A node whose text holds a separate address and no stored range draws a hyperlink in notes and in Archive.
* `(https://example.com)` and `Ahttps://example.com` draw as plain text even with a stored range.
* An address committed by an input method becomes a hyperlink when the composition ends, with focus and caret in place, and typing continues. A browser test drives the composition through the Chrome DevTools protocol in both editing modes.
* Normal `Enter` opens the address under the caret. The case commands leave a hyperlink's text alone and change joined text.
* A copied selection carries a clickable hyperlink for each address that lies wholly inside it. `e2e/electron/clipboard.spec.ts` reads the anchors back from the system clipboard, because the pasted text alone would bring the hyperlinks back.
* `perf/electron/rich-typing.spec.ts` stays within its budget.

Documents: `docs/product/clipboard-and-paste.md` §12, §13, §13.1; `docs/product/vim.md` §20.2.16 and §20.2.19; `docs/product/editing.md` §8.3; ADR 0054 and its index row, with a note under the `Date` line of ADR 0013; `docs/architecture/domain-model.md` and `overview.md`; `docs/VIM_CONFORMANCE.md`. `docs/product/vim.md` §20.2.27 and `docs/architecture/vim.md` and `application.md` already matched.

### L2. Stop reading clipboard HTML

* Remove `extractClipboardLinks`, the `links` member of the clipboard payload and the main-process read of clipboard HTML. Keep the write of text and HTML.
* The paste transition loses the remapping of range offsets across normalized line endings.

Acceptance evidence:

* `e2e/electron/clipboard.spec.ts` “takes hyperlinks from the pasted text, not from clipboard HTML, when native text uses CRLF” finds each pasted address drawn as a hyperlink that leads to itself. The real HTML on the system clipboard disagrees with the text: it sends one address elsewhere, gives the other no anchor and puts an anchor on a plain word.
* A copy still writes anchors to the system clipboard: “copies a hyperlink and pastes it into another node with its link preserved” reads 101 of them back.
* The contract tests of the clipboard channel show no HTML read: `src/infrastructure/main/clipboard.test.ts` “returns the text alone and never reads an HTML representation offered with it” and `src/electron/main/index.test.ts` “offers no read of clipboard HTML and preserves text, HTML and PNG on writes”.
* The tests of the removed parser leave with it. The copy side keeps its own: `src/application/editor-clipboard-transitions.test.ts` covers escaping, line breaks, a partly selected address, a joined duplicate, two addresses in order and a copy of 101 addresses whose text brings the same hyperlinks back when pasted.

Documents: `docs/product/clipboard-and-paste.md` §12 (the paragraph on malformed break tags leaves), §13 and §14; `docs/SECURITY.md`; `docs/architecture/attachments-and-clipboard.md`.

### L3. Stop storing ranges

* Remove `links` from `TreeNode` and `BuildNode`. Delete the reconciliation functions of `src/domain/document-links.ts` and keep `isHttpUrl`, `recognizeHttpLinks`, `nodeLinks`, `linkAtPosition`, `transformCase` and `caseEdits`. Move the plain application of ordered edits to the domain.
* `walkNodes` in `src/domain/document-serialization.ts` stops reading `links`, in both validators, for live notes, Archive, interrupted saves and retained generations. A saved field is ignored whatever it holds, like the retired marks. No migration write and no version change.
* Add a pure `insertsHyperlink` to `src/application/save-policy.ts`. An edit inserts a hyperlink when a hyperlink of the new text lies wholly inside a span the edit wrote, or when the new text holds more hyperlinks than the text before it. A paste, a range replacement and a set of disjoint edits name the spans they wrote; a plain text edit uses the span where the two texts differ; a cut names none, so only the count decides. Split, join, undo, redo and the commands that put or duplicate whole branches never call it.
* `EditorStore.editContent` merges into `editText`. The pending link draft of the renderer leaves. `use-completion.ts` keeps reading the drawn anchors of a rich editor and needed no change.

Acceptance evidence:

* Unit tests: a valid, a malformed and a `javascript:` `links` field are ignored by both validators, live and archived; the next save omits the field; the version is unchanged.
* An Electron test opens a file saved with `links`, sees the hyperlink, saves without the field and restarts: `e2e/electron/hyperlink.spec.ts` “draws the hyperlinks of notes saved with link ranges from their text and saves without the ranges”. Its file holds a stale range, a range inside joined text, a `javascript:` range and a range in Archive.
* The input method case runs in Chromium: `src/renderer/typed-input.browser.test.tsx` “saves an address completed by a native composition at once and draws it when the composition ends”.
* A save-policy test for each case: an address completed by typing or by an input method saves at once; whitespace typed before a joined address saves at once; one valid address edited into another does not; text deleted beside a hyperlink does not; a repeated `o`, `O`, `cj`, `ck` or whole-node Visual `c` or `s` with an address saves at once; a paste with an address saves at once; a broken address that becomes valid again saves once.

Documents: `docs/product/clipboard-and-paste.md` §12, §13, §13.1; `docs/product/persistence.md` §16.1.1 and §16.1.3; `docs/product/non-functional.md` §22; `docs/architecture/persistence.md` (new §13.5.10), `domain-model.md`, `overview.md`, `interaction.md`, `vim.md`, `save-scheduling.md`, `attachments-and-clipboard.md`; `docs/SECURITY.md`; `docs/VIM_CONFORMANCE.md`. `docs/product/editing.md` §8.3 and `docs/product/vim.md` §20.2.16 and §20.2.19 already matched.

### A1. Archive without a caret inside text

* An Archive row keeps a position that names one display line of its text, or its attached image. Nothing draws a caret and nothing selects text.
* `j`, `k`, `J`, `K` and the vertical arrows move by display line and step onto and off an attached image as in notes. `gg`, `G`, `H`, `M`, `L`, `Ctrl+d`, `Ctrl+u`, `PageUp` and `PageDown`, the folds, `Enter`, `gd`, `Cmd+.`, `Ctrl+o`, `Cmd+,`, Search, whole-node Visual mode with its commands, `dd`, `yy`, `dj`, `dk`, `yj`, `yk`, `.`, `u` and `Ctrl+r` stay.
* `h`, `l`, `w`, `b`, `e`, `W`, `B`, `E`, `0`, `^`, `$`, `f`, `F`, `t`, `T`, `;`, `,`, `v`, a `y` with a text motion, `Y`, text objects, the horizontal arrows, `Home` and `End` do nothing in Archive. In standard editing `Cmd+A` and `Cmd+C` do nothing there, and a pointer press selects the row and the line it hit without selecting text.
* The tint follows the selected display line. A Search result selects the line of its first match.
* The position is the offset of a character on the selected line, kept in the outline store's focus as before, so the place Archive returns to and the Search jump need no new state. `row-caret.ts` and `row-text-keys.ts` leave with the drawn caret, the drawn selection and the text commands.

Acceptance evidence:

* Every key of the two lists above, in Vim and standard editing: `src/renderer/read-only-outline-navigation.test.ts` (“takes %s, which acts inside a line, and stays in place”, “yanks no text with %s and stays in place”, “moves by display line with the vertical arrows”, “keeps Cmd+A and Cmd+C from the browser and selects or copies nothing in both editing modes”) and `src/renderer/App.archive-view.test.tsx` (“draws no caret and no selection in a row, and keeps its text out of the native selection”, “copies no deleted text with %s, to the clipboard or to the notes register”).
* Chromium walks the display lines of a wrapped row with real keys and a real pointer: `src/renderer/active-line.browser.test.tsx` (“tints only the selected line of wrapped Archive text and walks its lines with j and k”, “moves the tint by line in standard Archive, with the arrows and the pointer, and selects no text”).
* `e2e/electron/trash.spec.ts` keeps the reveal after a jump, the branch cut and yank, the image yank and the drawn heading and link, and loses the text copy cases. “selects and copies no row text with the keyboard or the pointer” reads the native selection and the system clipboard after `Cmd+A`, `Cmd+C`, a drag and a double click; it fails without the `user-select` rule. `e2e/electron/standard-tools.spec.ts` finds Select All and Copy disabled in the Edit menu. The same `trash.spec.ts` test presses one row, releases on another and makes a secondary press; “draws a deleted heading and wrapped link” clicks a hyperlink and finds its row selected and the address opened once.
* `src/renderer/vim-viewport.browser.test.tsx` “keeps one context below the Archive row reached with %s” for standard editing, whole-node Visual mode and Normal mode; the first two fail without the fix.
* A real Electron screenshot of a wrapped Archive row with the tint on its second display line and no caret: the baselines `trash-branch-light-darwin.png` and `trash-branch-dark-darwin.png` of “draws a deleted heading and wrapped link”. The four `trash-*-vim-darwin.png` baselines lose the block caret and nothing else.

Documents: `docs/product/workspace.md` §27.6 and the new §27.6.1, `search.md` §20.14.7, `application.md` §9.3, `interaction.md` §20.8, `vim.md` §20.2.27; `docs/PRODUCT.md` (index); `docs/architecture/interaction.md`, `vim.md`, `list-rendering.md`; `docs/VIM_CONFORMANCE.md`.

Validation: `npm run check`, `npm run test:e2e`, the system selection for the changed clipboard test, the independent reviewer and the product verifier.

### L4 and A2. The returned result

* L4. `isHttpUrl` relied on URL construction, which also takes `https:example.com`, `https:/example.com`, `https:///example.com` and backslashes for a complete address. The recognizer was the same before this plan, so the defect is older. A word now also has to begin with the scheme, exactly two slashes and the first character of its host. Nothing else of the recognizer changes: no trimming and no other scheme. A note that holds such a word shows it as ordinary text from the next launch; its text does not change.
* A2. The Archive row cancels the click on a hyperlink and opens the address itself when `Cmd` is held, as the notes editor does. The pointer is the arrow over a hyperlink and the hand while the left `Cmd` key is down, as in notes. Found by the independent review and confirmed in Electron: a click with the middle button opened the address without `Cmd`, because it arrives as an auxiliary click; the row cancels that one too. A hyperlink of Archive can still take the keyboard focus with `Tab`; `Enter` on it now opens nothing and `Cmd+Enter` opens it, by the same rule.

Acceptance evidence:

* `src/domain/document.test.ts` “takes %s, an address without exactly two slashes before its host, for ordinary text” (six forms; all failed before the fix) and “recognizes only valid HTTP and HTTPS URLs” (upper case stays valid).
* Chromium: `src/renderer/vim-text-editing.browser.test.tsx` “ends a hyperlink when a slash before its host is deleted and brings it back when both are typed again”.
* `src/renderer/App.archive-view.test.tsx` “selects the row of a clicked hyperlink and opens it only with Cmd, as notes do”; `e2e/electron/trash.spec.ts` “draws a deleted heading and wrapped link” clicks the hyperlink in real Electron, plainly and with `Cmd`.

Documents: `docs/product/clipboard-and-paste.md` §13; `docs/product/workspace.md` §27.6.1.

Validation on the final tree, once for both tasks: `npm run check` passed (unit 6,760 tests, Chromium 690 tests) and `npm run test:e2e` passed (390 tests). The independent reviewer found no defect in L4 and, in A2, the middle click, one stale comment and stale plan statements; all are resolved. The product verifier ran eleven cases in real Electron over two temporary specs, in both editing modes (typing, Backspace, Delete, Vim `x` and `.`, undo and redo, paste, a saved note, the immediate save, and the plain, middle and `Cmd` clicks on an Archive row and heading), and found no meaningful product issue. Three failures of its first spec were errors of that spec.

Not exercised: the pointer image that macOS draws (the computed style is checked), a real `Cmd+V` from the system clipboard, and input-method composition for the new rule.

## Decisions and findings

* Design chosen for L1–L3: a function over the text with a weak cache, not a derived field set by one node constructor. A field would have to be stripped before every save, recognized for the whole document at load and kept in every history snapshot, and every node construction would have to go through the constructor. The function cannot disagree with the text. Reversal cost is the same for both: add a field back.
* Runtime cost: a keystroke scans the edited node once, where before it validated every stored range of the node with `new URL`. A render scans only mounted rows and once per node object. Nothing scales with the document. Saves get smaller. Measured for L1 with `perf/electron/rich-typing.spec.ts` on the same Mac, 31 launches before and 31 after. The budgets are 50 ms for the 95th percentile and 100 ms for the maximum. Thirty launches of each stayed within them: the 95th percentile was 29.6–32.3 ms before and 30.0–31.9 ms after, the maximum 31.0–58.6 ms before and 31.6–41.9 ms after. One launch of each failed: before, with a 95th percentile of 52.9 ms; after, with a maximum of 121.1 ms and the end of the row outside the view in 59 of 120 samples. Such a launch is slow as a whole and did not repeat on demand, so the cause is unexplained and the spec fails about one launch in thirty on this Mac with and without the change. L3 compares against these numbers. Between L1 and L3 a keystroke does both the scan and the reconciliation of stored ranges; L3 removes the second.
* Between L1 and L3 the stored ranges still decide the immediate save of an inserted hyperlink (`docs/product/persistence.md` §16.1.1). A hyperlink that appears without a stored range is shown, opened and copied, but waits for an ordinary save: whitespace typed before a joined address, an address finished by an input method, and an address in an older note. The reverse also happens: the first edit inside such a hyperlink finds no stored range, counts as a new hyperlink and saves at once, where §16.1.1 treats it as a text edit. No text is at risk in either direction. L3 computes the trigger from the text.
* A stored range whose text differs from its address was always dropped at load, so every test fixture with such a range ran on a text area while it claimed a rich editor. L1 gives those fixtures a real address and asserts the editor element. The corrected fixture of `src/renderer/vim-switch-in-popup.browser.test.tsx` exposed a defect older than this plan: switching Vim editing from the menu while Search or the command panel covered a note with a hyperlink moved the keyboard into the note. The cases added for the image preview exposed a second one, in both editor elements: enabling Vim editing from the menu under the preview drew the block at the stored caret, not at the visible one. The independent review found a third: with Search or the command panel open over Archive, the same switch took the selection from the popup's field when the selected note had a hyperlink, and typed text went nowhere. All three are fixed in one commit before L1, `fcf296a4`. After L3 a fixture cannot claim a hyperlink that its text does not have.
* Found by the product verifier of L1 and older than this plan: a plain click on a hyperlink in Archive opens it, because the Archive row does not cancel the anchor's action, while notes open a hyperlink only on `Cmd+click` (§12). No requirement names hyperlink clicks in Archive. L1 leaves it alone: the change would be visible and is not listed, so it is reserved. L1 only widens it to the rare address that had no stored range. A1 redefines pointer presses in Archive, so the question goes to the Product Owner before A1.
* Cost of L2: a paste no longer asks the system for the HTML representation and no longer parses it in the main process. The document format is unchanged and no write is added. Until L3 the stored ranges of pasted text follow the text instead of the markup. One immediate save goes away: text pasted with anchors but without a separate address used to save at once and now waits for an ordinary save, like any text without an address. That covers an anchor whose label differs from its address and an address joined to other characters. The guards of a large paste stay in `src/application/editor-clipboard-transitions.performance.test.ts`.
* Persistence precedent: the retired keywords, workspace tabs, sidebar width and marks are ignored on read and omitted by the next save without a version change (`docs/architecture/persistence.md` §13.5).
* A file whose `links` field is malformed, or names a `javascript:` address, was rejected before L3 and opens now. This is safe: an address reaches the page only from text that passes `isHttpUrl`, and `src/electron/main/window.ts` still checks every opened address. For the same reason the main process no longer rejects a save payload that holds such a field; the renderer never sends one.
* Cost of L3. Persistence: no write, sync, timer or migration is added; a saved file loses its ranges with the next ordinary save and gets smaller; both validators stop checking ranges. Typing: the store asks `insertsHyperlink` once per text edit, which reads the cached hyperlinks of the node before and after the edit, so the edited node is scanned once and nothing else is. Memory: the `WeakMap` entry of a node goes with the node, and history snapshots hold no ranges. Measured with `perf/electron/rich-typing.spec.ts` on the same Mac: 15 launches of 15 within the budgets, 95th percentile 30.5–31.3 ms and maximum 31.9–41.1 ms, against 30.0–31.9 ms and 31.6–41.9 ms after L1.
* When a hyperlink saves at once after L3. The rule is the count of hyperlinks and the spans an edit wrote, so three results differ from the stored ranges of earlier builds. A repaired address saves once (minor-gap table). An address that replaces another saves at once when a paste, a put or a command writes it, and when it is typed over a selection, because the first typed character replaces the old address. Only a single native edit that turns one address into another without naming its span waits for an ordinary save: the two addresses share their first characters, so the difference between the texts is shorter than the address, and the edit counts as one of an existing hyperlink. An input method saves at the first composed letter that makes the word a valid address, so the saved text can hold the letters of an unfinished composition until the next ordinary save, as an idle save during a composition always could.
* Found by the independent review of L3 and older than this plan: `Cmd+X` never asked whether it inserted a hyperlink, so cutting the character joined to an address drew the hyperlink without the immediate save that Backspace and Vim `x` give. `EditorStore.cut` now asks `insertsHyperlink` with no written span. A put or a duplicate of whole branches keeps waiting for an ordinary save, as any created node does; §16.1.1 now says so.
* A pending cut or paste compares the text of its target only. Before L3 it also compared the ranges, which could differ only if the text did.
* `applyTextEdits` leaves the text unchanged for an edit that reaches past it, where the removed range functions clamped it. Every caller builds its edits from the node's own text.
* Results of the approved rule that are worth knowing: `https://example.com.` includes the final dot; two addresses pasted back to back form one hyperlink; text typed, pasted or repeated directly before a hyperlink joins its word, so `xhttps://example.com` is plain until whitespace separates it; a case command leaves a separate address alone even in a note that never stored a range for it.

Minor gaps settled so far, with the recorded principle of each:

| Task | Choice | Principle |
| --- | --- | --- |
| L1 | A hyperlink appears when the composition ends, not at the first edit after it | `docs/product/vim.md` §20.2.27: a new hyperlink waits until composition ends |
| L1 | The case commands change an address joined to other text | `docs/product/vim.md` §20.2.11: only a hyperlink's own text is protected |
| L2 | Pasted text with HTML anchors but without a separate address no longer saves at once | `docs/product/clipboard-and-paste.md` §12 and §13: the displayed link text is the URL itself, and only a word of its own is a hyperlink |
| L3 | A broken address that becomes valid again counts as inserted and saves once | `docs/product/clipboard-and-paste.md` §13: link behavior returns immediately |
| L3 | A space typed inside a hyperlink that leaves one hyperlink does not save at once | `docs/product/persistence.md` §16.1.1: editing an existing hyperlink is a text edit |
| A1 | A vertical step in Archive lands on its display line without keeping a column, and `gg`, `G`, `H`, `M`, `L` and the half-page keys select the first line of their row | Authorization item 3: the caret leaves Archive, so no column is shown or kept |
| A1 | `f`, `F`, `t`, `T` and a `y` with a motion still take their keys in Archive, and then do nothing | `docs/product/vim.md` §20.2.27 and the existing Archive rule for `d` and `c`: a command consumes its whole motion, so the next key is not run as a command |
| A1 | `Cmd+A` and `Cmd+C` in Archive leave a whole-node selection in place | Authorization item 3: the two keys do nothing there, and ending a selection is something |
| A1 | A press selects the row and the line at the moment of the press, with either button, and a drag changes nothing more | `docs/product/interaction.md` §20.7: the result does not depend on the input path; a press that no click follows must not leave the focus on one row and the selection on another |

Found by the product verifier of A1 in real Electron and older than this plan; all four are fixed in A1, because they sit in the pointer and key handling that A1 redefines:

* A press released outside its row, or a secondary press, moved the focus to the pressed row and left the selection on the old one, so no line was tinted and `dd` cut a row the user had not pressed. The row now selects on the press.
* `Space` scrolled Archive in standard editing, against §27.6.
* `Cmd+A` selected text of the page when a control of the list had the focus, for example after the image preview closed.
* Only the motions of Vim Normal mode kept one context between the selected row and the window edge (§20.8). The vertical arrows of standard editing and the motions of whole-node Visual mode left the row in the faded edge.

Found by the independent review of A1: a step into a row outside the mounted window carried the offset of the row it left, so `k` entered such a row at its first line. It now enters at the first line from above and at the last character from below. The code path is older than A1; the offset stopped being a column with A1.

Left as it is, found by the same verifier and older than this plan by the code of `b581c305`: in standard editing a selected row that holds only an image shows an empty text line above the image while it has the focus. A press on the row below takes the focus, the line closes and the rows move up by 26 px, so a `Cmd+click` on a hyperlink in that row lands beside it and opens nothing; the row is still selected, and the next `Cmd+click` opens the address. Vim editing is not affected, because the image is its own stop there. The repair would change how such a row is tinted in standard editing, which is a visible change that this plan does not list.

A1 changes two details of standard editing in Archive that follow from the missing caret: a row with an image is left with one press of `ArrowDown` from its last line, where the invisible caret first went to the end of the text, and a row entered from below shows its last line.

## Owner involvement

Seven working tasks, so the result needs explicit final acceptance.

| Round | When | Action | Blocks |
| --- | --- | --- | --- |
| 1, done 2026-12-26 | After A1 | In `npm run dev` with the real keyboard: type an address and keep typing; enter one through an input method and keep typing; use a dead key beside a hyperlink; break and repair an address; in Archive walk a wrapped node with `j` and `k`, yank a branch, press a row. Result: almost all good; returned with items 4 and 5 of the authorization | Closure, and any release |
| 2, answered 2026-12-26 | Before A1 | Decide whether a plain click on a hyperlink in Archive keeps opening it. Answer: it selects the row, and `Cmd+click` opens the hyperlink as in notes (§12). Done in A2 | That rule only |
| 3, open | After L4 and A2 | In `npm run dev`: delete a slash of an address and see ordinary text, type it back and see the hyperlink; in Archive click a hyperlink plainly and with `Cmd`. Then accept or return the result | Closure, and any release |

The keyboard check is at the milestone and not before each commit, because the commits stay local and no release is made without it. Playwright cannot drive a native input method; the browser test of L1 approximates it through the Chrome DevTools protocol. The system selection of step 3 needs the Mac's desktop.
