# Keywords Audit Fixes

## Objective and source

An audit of the keywords feature and of the retired `#tag`, `@person` and `&event` markers at `48b626ed` (2026-11-29) confirmed 13 defects and five observations. On 2026-11-29 the Product Owner asked to fix what is relevant. Every confirmed defect contradicts a recorded requirement and is relevant. Of the observations, two documentation discrepancies and the leftover Search input wrapper are relevant; a standard-editing route to the Keyword List is a new capability and is excluded; the scale measurements are not defects. The batch closes when the Product Owner confirms that no further tasks remain.

Sources of truth: `docs/product/keywords.md` (PRODUCT §20.16), `docs/product/completion.md` (§20.9, §20.12), `docs/product/vim.md` (§20.2.9, §20.2.10), `docs/product/search.md` (§20.2.26), `docs/architecture/completion.md` §8.8.1.

## Authorization

- Scope: tasks A1–A13 as recorded here, in Claude Code; each task updates the owning requirement when behavior is settled, adds a regression test that fails without the fix and is committed on its own.
- Delegated: implementation details and minor gaps settled by a recorded principle, reported in the delivery report. Reserved: any new capability, including a standard-editing command for the Keyword List.
- Budget: 13 tasks; recovery budget two fix cycles per task (procedure §12).

## Tasks

| ID | Audit item | Outcome | Files | Tier | Status |
| --- | --- | --- | --- | --- | --- |
| A1 | 7, creation wording | A node created on a keyword-view row stays listed after its real parent folds. §20.16.4 states that `o` and `Enter` create as in Tree: a sibling, or a first child of an expanded row with children. | `src/application/editor-store.ts`, keyword store tests, `docs/product/keywords.md` | Moderate | Done |
| A2 | 8 | Toggling a fold in a keyword view decides focus from the view's displayed rows, and a still-displayed editor keeps focus and caret when its path heading changes. | `src/renderer/App.tsx`, `src/application/editor-store.ts`, `e2e/electron/keywords.spec.ts` | Moderate | Done |
| A3 | 2, 3 | `Cmd+click` resolves the occurrence from the clicked keyword text, so its right edge and read-only Agenda text open the keyword; the pointer shows a hand over Agenda occurrences. | `src/renderer/node-input-pointer-handlers.ts`, `src/renderer/editor-dom.ts`, `src/renderer/styles.css`, `e2e/electron/keywords.spec.ts` | Moderate (pixels) | Done |
| A4 | 12 | On the keyword heading, Vim `G` selects the last row and `/`, `n` and `N` open and continue Find from before the first row. | `src/renderer/keyword-heading-keys.ts`, `src/application/editor-search.ts`, `src/renderer/App.tsx`, tests, `docs/product/keywords.md` | Moderate | Done |
| A5 | 13 | A keyword opened from the Keyword List started in Vim Help returns with `Ctrl+O` to the notes caret. | `src/renderer/GlobalSearchPopup.tsx`, `e2e/electron/keywords.spec.ts` | Moderate | Done |
| A6 | 9 | Dragging a row in a keyword view does not start. | `src/renderer/App.tsx`, tests | Moderate | Done |
| A7 | 4, hyperlink order | Where occurrences overlap, the longest wins wherever it starts; a phrase that crosses a hyperlink or loses to a longer occurrence does not hide a shorter occurrence. | `src/domain/keywords.ts`, keyword unit and property tests, `docs/product/keywords.md` | Moderate | Done |
| A8 | 5, case folding | Marking, recognition, completion and the Keyword List treat canonically equivalent text, combining marks, letters outside the Basic Multilingual Plane and Greek final sigma consistently, without changing note text or offsets. | `src/domain/keywords.ts`, Keyword List filter, tests, `docs/product/keywords.md` | Moderate | Done |
| A9 | 1, 6 | Keyword completion ignores fragments that overlap a hyperlink and caps the fragment by its normalized length, so long whitespace runs still complete; a fragment stays on one line. | `src/domain/keywords.ts`, tests, `docs/product/keywords.md` | Moderate | Done |
| A10 | 10 | Inside an explicit `:` emoji fragment without emoji matches, keywords are not offered. | `src/renderer/completion-sources.ts`, `src/domain/emoji-completion.ts`, tests | Moderate | Done |
| A11 | 11 | Keyword-view membership drops deleted nodes once no undo or redo state can restore them. | `src/application/editor-store.ts`, `src/application/keyword-view.ts`, tests | High (history state, memory bound) | Done |
| A12 | combined completion | The documented selection rule of a combined date and keyword list matches the behavior: further edits retain the selected suggestion while available, as for dates. | `docs/product/keywords.md`, `docs/architecture/completion.md` | Low (docs and a test) | Done |
| A13 | retired markers | The unused `node-search-input-wrap` element is removed without changing the Search popup geometry. | Search input component, `src/renderer/styles.css` | Moderate (pixels) | Done |

Acceptance evidence for every task: the owning requirement states the behavior, a test fails without the change and passes with it, `npm run check` passes and the affected Electron specs pass. After the last task, an independent review of the batch and product verification of A2–A6.

## Next task

Awaiting owner confirmation that no tasks remain, and the owner's real-keyboard check of the keyword heading (Owner involvement). The review's performance observation on `keywordQueryMatches` (85 ms for a synthetic 80,000-character keyword and 120 query terms) is left unchanged by the owner's decision on 2026-11-29.

## Review follow-ups

| ID | Source | Outcome | Status |
| --- | --- | --- | --- |
| R1 | Self-review | A fold that hides the row the selected keyword heading left keeps the heading focused. | Done |
| R2 | Product verification | On the keyword heading, `{count}G` and `{count}gg` select the counted row, as on a row (§20.2.9). | Done |
| R4 | Recheck at `2d28f3fc`, finding 1 | On the keyword heading, `{count}n` and `{count}N` move by the count, as on a row (§20.2.26). | Done |
| R5 | Recheck, finding 2 | Completion offers a keyword for any canonically equivalent prefix, such as NFD Hangul, by bounding the scan on the fragment's normalized length (§20.16.5). | Done |
| R6 | Recheck, finding 3 | Keyword identity, prefix lookup, filtering and completion fold case as recognition does (Unicode simple case folding), so `Maſſ` is the keyword `Mass` everywhere (§20.16.1–§20.16.3, §20.16.5). | Done |
| R7 | Recheck, finding 4 | The Keyword List highlights a match of a canonically equivalent query (§20.16.3). | Done |
| R8 | Recheck, finding 5 | Overlapping keywords rank by whole characters, not UTF-16 code units (§20.16.1, §20.16.2). | Done |
| R9 | Review at `8990fada`, finding 2 | The Keyword List filters and highlights with the query folded once, as keywords are, so `İz` finds `İzmir` (an R6 regression; §20.16.1, §20.16.3). | Done |
| R10 | Review at `8990fada`, finding 1 | A Keyword List query whose folded words do not change keeps the list and its selection, as Search does (§20.14.2, §20.16.3). | Done |
| R11 | Review at `8990fada`, finding 3 | A selection of one character, also outside the BMP, on an occurrence removes that keyword (§20.16.1). | Done |
| R12 | Review at `8990fada`, finding 4 | A whole character is a grapheme, as editor motions count it: overlap ranking and the two-character completion threshold count graphemes (§20.16.1, §20.16.2, §20.16.5). | Done |
| R3 | Independent review | Recognition treats a variation selector or keycap mark after an emoji as no part of a word (an A8 regression), and matches every canonically equivalent spelling, such as a partly composed `ệ`, by matching the NFC form of the text; the architecture text says when shorter-keyword expressions are compiled. | Done |

The independent review found no other issue in A1–A13. Product verification passed 24 further scenarios around A2–A6 in both editing modes.

## Decisions and findings

- A2: pressing any disclosure triangle cleared the document selection, which reset the caret of a focused decorated editor to the start, in Tree as well as in a keyword view. The triangle now keeps the focused editor's own caret or selection and still clears any other selection (commit `1af79910` introduced the clearing for right-clicks).
- A2 was committed before the browser suite ran; `npm run test:web:chromium` passed afterwards on the A3 working tree, which contains A2.
- A3: a press on the very last pixel of an occurrence hit-tests to the editor rather than the keyword text and shows no hand, so it is not an occurrence click; the defect was the right half of the last letter, where the native caret lands after the occurrence.
- A4: Find from the heading starts before the first displayed row (offset −1 on that row), so a match at the very start of the first row comes first and `N` wraps to the last match. The owner's real-keyboard check of `G`, `/`, `n` and `N` on the heading is still open.
- A7 settled the audit's hyperlink question by the recorded principle that hyperlink text is never an occurrence: a phrase reaching into a link is not a candidate, so it cannot hide a shorter occurrence. Recognition now costs about 10% more for separate occurrences and up to 3.5 times more where every occurrence overlaps another keyword (measured in `docs/architecture/search.md` §13.3.5).
- A12 recorded the existing behavior rather than changing it: a combined date and keyword list keeps the selected suggestion through refinement, by the principle of date completion (§20.9.3) that a selection is kept while available. It also records the A2 path-group wrapper in `docs/architecture/application.md` §7.7; A11 recorded member release there.
- A8 settled three minor gaps by recorded principles: combining marks belong to their letter's word (a word is a run of letters, and NFC storage already treats canonical equivalents as one phrase); recognition matches canonically equivalent text without rewriting it (recognition changes no text); Greek final sigma folds to `σ` (keywords are case-insensitive). A saved list that holds two keywords differing only in final and medial sigma loads as one, as any case-only duplicate does.
- R3 settled the word rule by the wording of §20.16.1, "letters with their combining marks": a mark belongs to a word only after a letter, so the keycap mark of `1️⃣` is no part of a word either. By the principle that words are counted by whole characters, an occurrence also covers the marks after its last character, so the keyword `1` draws the whole keycap `1️⃣` bold rather than splitting it (inspected in an Electron screenshot). Recognition composes any character that composes with the one before it, not only marks, which covers Kirat Rai vowel signs (Unicode 16) and Hangul jamo. Word tests remember each walked run of marks (`WordReader`), because a lookbehind or a fresh walk per offset took quadratic time in a long run: 19 s for recognition and 10 s for marking and completion with 20,000 marks, now about 10 ms, guarded in `keywords.performance.test.ts`. A note that is not NFC composes word by word and maps character by character only where a match boundary falls inside a changed word: an NFD Korean note of 201,600 code units takes 16.6 ms against 8.6 ms for its NFC form of half the length, where composing every character separately took 46 ms (`docs/architecture/search.md` §13.3.5).
- R6 extended the A8 decision on Greek sigma by the same principle, that keywords are case-insensitive: identity now folds case exactly as recognition does (Unicode simple case folding, checked against a case-insensitive expression once per character), so a saved list holding `Mass` and `Maſſ` loads as one keyword, as case-only duplicates already did. `ß` and `ss`, and `ı` and `i`, stay distinct because recognition never matches them.
- R12 defined a whole character, by the principle of agreeing with the editor, as what the caret moves over as one (a grapheme, `src/domain/text-characters.ts`), as the owner accepted on 2026-11-29. It replaces the code-point count R8 used; offsets stay UTF-16. R11 uses the same definition for a one-character selection.
- `npm run fix:history` flagged `keywords.ts`, `global-search-session.ts` and `editor-store.ts` again. The shared cause is that keyword text rules (case, composition, what a character is) were defined separately in recognition, identity, completion, the Keyword List and the store. R6, R7, R9, R11 and R12 route each through one definition; a dedicated keyword-text module remains a candidate structural initiative after acceptance.
- A9 kept and recorded the existing rule that a completion fragment stays on the caret's line (accepting a keyword must not replace a line break), although recognition matches a phrase across a line feed.
- A11 reuses the departure records `EditorHistory` keeps for expansion views: a deleted member stays while an undo or redo state can restore it. Validated at the High Risk tier: full `npm run test:e2e` (1,217 passed), browser suite, `npm run audit` (20 moderate development-only `minimatch` advisories; `--omit=dev` clean).
- A13 removed the wrapper and moved `flex-shrink: 0` to the input; the Search popup screenshots (`keywords-list`, `gray-search`, `gray-literal-search`, `search-results-presentation-*`, `search-selected-fragment-*`, `search-image-thumbnails-*`) match their baselines unchanged.

## Owner involvement

No owner check is required before the commits. A4, R2 and R4 change keyboard handling: the Product Owner checks `G`, `{count}G`, `{count}gg`, `/`, `n`, `N`, `{count}n` and `{count}N` on the keyword heading with the real keyboard in `npm run dev` (one round, after R4). Closure: the Product Owner confirms that no further tasks remain.
