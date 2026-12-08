# Keywords

### 20.16 Keywords

A keyword is a word or phrase that the user marks once. Tree then recognizes it wherever it occurs in the notes, draws it bold, and can open it as a parent that lists every node containing it. Keywords are part of the document: they are saved, exported and restored with the notes (§16, §24, §25), and an edit that adds or removes one is one undoable change (§10).

A keyword stays in the document when no node mentions it any more. It leaves only when the user removes it.

#### 20.16.1 Marking

* In Vim Normal mode, `<Leader>tk` (§20.2.32) marks the word under the block caret as a keyword. Like the `toggle-keyword` command, it acts on the selection the editor shows, so a selection kept when Vim editing is turned on (§20.2.3) is marked extended to whole words.
* In character Visual mode, `<Leader>tk` marks the selected text, extended at both ends to whole words, and returns to Normal mode.
* On an existing occurrence, `<Leader>tk` removes that keyword instead, so every occurrence loses its bold weight.
* In standard editing, the `toggle-keyword` command (§20.2.30) does the same with the editor's caret or selection. A caret directly after a word or an occurrence acts on that word or occurrence, and a selection of one character, also one outside the Basic Multilingual Plane or with combining marks, acts as a caret on that character.
* In character Visual mode, the `toggle-keyword` command acts as `<Leader>tk` does: it marks the selection extended to whole words and returns to Normal mode. In Normal, Insert and Replace mode it uses the editor's caret or selection, as in standard editing; `<Leader>tk` in Normal mode gives the same result. The Normal-mode block caret is a one-character selection, so it acts on the word under that caret.
* A word is a run of Unicode letters with their combining marks, digits and underscores, counted by whole characters, so a decomposed `é` or a letter outside the Basic Multilingual Plane is part of its word. A mark after anything else, such as the variation selector of an emoji in `⚠️Deadline` or the keycap mark in `1️⃣Deadline`, is no part of a word. A hyphen (`-` or U+2010) between two such characters joins them into one word, so `Non-Vim` and `e-mail` are each one word; a hyphen next to a space or another hyphen does not. Marking text without a letter or digit does nothing.
* A character is what the caret moves over as one: a letter with its combining marks, such as `कि`, or a character outside the Basic Multilingual Plane counts once wherever keywords compare lengths or count characters.

* The stored phrase is normalized: Unicode NFC, surrounding whitespace removed, and every inner run of spaces, tabs or other whitespace collapsed to one space.
* Keywords are case-insensitive by Unicode simple case folding, the same in recognition, marking, keyword results in Search and completion: Greek final sigma counts as `σ` and the long `ſ` as `s`, while `ß` stays distinct from `ss` and the dotless `ı` from `i`. Marking `Foo  Bar` and then `foo bar` keeps one keyword, spelled as it was first marked, and a saved list that holds two spellings of one keyword loads as one.
* Canonically equivalent spellings, such as a precomposed `é` and `e` followed by a combining acute accent, or a partly composed `ệ`, are one keyword too.
* Marking, recognition and completion change no note text.

#### 20.16.2 Recognition and Presentation

* An occurrence is the whole phrase inside one node's text, ignoring case and Unicode composition, with any run of whitespace where the phrase has a space. It must start and end on word boundaries, so `cat` does not match inside `category`, and `Vim` does not match inside `Non-Vim` or `Vim-like`; it does match in `Vim -`, `(Vim)` and `Vim--x`. An occurrence also covers the combining marks after its last character, so it never splits a character: with the keyword `1`, the whole keycap `1️⃣` is an occurrence.
* Where keywords overlap, the longest, counted in whole characters, wins, wherever each starts; of two of the same length, the earlier one wins. With `foo` and `foo bar`, the text `foo bar` is one occurrence of `foo bar`; with `Project Alpha` and `Alpha meeting notes`, the text `Project Alpha meeting notes` holds one occurrence of `Alpha meeting notes`. A shorter keyword that fits beside the winner is still an occurrence, such as `Project` there.
* Hyperlink text is never part of an occurrence, and a phrase that reaches into a hyperlink hides no shorter occurrence beside it. A keyword preceded by `#`, `@` or `&` is recognized like any other occurrence, because those characters are not word characters.
* Occurrences use bold weight and keep their other colors, such as dates (§20.11), in Tree, Agenda notes, Search results and their paths (§20.14). Struck-through text keeps its muted completion color (§2.5).
* When two neighboring occurrences of different keywords are separated only by spaces or tabs in the displayed text, each gets its own underline. A phrase gets one underline across its internal spaces, with no underline across the gap to the next keyword. For example, `New` and `York` get separate underlines when they match separately in `New York`, but a single occurrence of the phrase `New York` is only bold. An intervening word, punctuation or explicit line break, or two occurrences of the same keyword, does not trigger an underline for that pair. Underlines do not require a hover or modifier key and do not change editing or navigation.
* Recognition changes no text, caret position or selection, in standard editing and every Vim mode.

In Vim Normal mode, `Enter` on a keyword occurrence has no keyword action. `Enter` on a hyperlink keeps its own action. `Cmd+click` on an occurrence opens it in either editing mode, and the pointer shows a hand while the left `Cmd` key is held, as for links.

#### 20.16.3 Keywords in Search

Global Search (§20.14) lists keywords after starred nodes and before ordinary node results:

* Every keyword in the document is listed, including keywords no node mentions, in alphabetical order ignoring case. Rows are bold and show no path. A keyword icon, a tag with the accessible name `Keyword`, leads each row (§20.14.2).
* A nonempty query lists keywords containing every word of the query, compared as keywords compare text (§20.16.1). Matches are highlighted as in Search (§20.14.2), wherever the filter finds a query word.
* `Enter` or a click opens the selected keyword (§20.16.4). On desktop, Search opens it in a new tab or activates its open tab (§20.14).

#### 20.16.4 Keyword View

Opening a keyword shows it as the current parent of the nodes that contain it. Opened from Agenda, it first returns to Tree as Show Tree does (§23.1).

* The location bar reads `Keyword › <keyword>`, without the root glyph. Neither part is a control: neither shows a pointer or a hover color, and a click on either does nothing.
* The heading is the keyword in its stored spelling, bold and read-only, in the current-parent heading position (§6.1). The first row is selected; with no rows, the heading is.
* Rows are the editable Tree nodes with an occurrence of the keyword (§20.16.2), in document order. Text that a longer keyword wins is not an occurrence: with `foo` and `foo bar`, a node whose only match is `foo bar` is not listed under `foo`. Consecutive rows with the same parent share one passive ancestor-path heading in small secondary text. Root nodes have none. Path headings cannot be selected or edited.
* A listed row stays listed until the view closes, even after an edit removes the keyword from it or the keyword is removed.
* Folds in the view are its own: they start closed, are forgotten when the view closes, and never change or save Tree's folds (§2.4).
* `Ctrl+O` in Vim Normal and `Cmd+,` return to the location, selection and caret from which the view was opened. When that node no longer exists, Tree keeps the view's selected node at the root level; a selection that a Tree fold hides moves to its nearest displayed ancestor with the caret at the beginning (§2.4). Entering a node, a location path segment, a Search result and Agenda also leave it. Undo and Redo stay in the view, including from the heading with Vim `u` and `Ctrl+R` or `Cmd+Z` and `Cmd+Shift+Z`. When the change is in an Agenda note, which the view never lists, the selection stays where it was.
* Agenda opened from the view returns, when it closes (§23.1), to the location, selection and caret from which the view was opened, as `Ctrl+O` would; when that node no longer exists, it returns to the view's selected node at the root level.
* While the view is open, a save records its Tree origin and the selected row's position when Tree was last visible (§16.1). Scrolling the view is therefore not a pending change, and neither is changing its selection while the origin exists. Once the origin no longer exists, a save records the view's selected row at the root level, where leaving the view would return, so changing the selection is then a pending change. Opening another keyword keeps that origin. A restart opens Tree, except that on desktop a view opened or chosen by Search reopens in its tab (§27.1).

Selection and creation:

* Up from the first row, `k` there, and `gg` select the heading; down from the heading selects the first row, and Vim `G` there selects the last row and `{count}G` or `{count}gg` the counted row, as on a row (§20.2.9).
* Left at the start of the first row leaves the row and caret unchanged. Horizontal movement crosses only between displayed rows (§4.3).
* The heading stands above the first row for Find (§20.2.26): Vim `/`, `n` and `N` work there, also with a count, and searching forward from it finds the first displayed match, even at the start of the first row.
* On a row, `o` and `O` in Vim and `Enter` in standard editing create a node as in Tree (§5.1, §20.2.10), under the view's folds: a sibling in the row's real parent, which appears in the same path group, or a first child of an expanded row with children. A created node stays listed, also after its parent folds. On an empty last child of a row they also create a sibling: unlike Tree, they never move that child one level left, because the view does not display the real parent it would join.
* Cancelling Find opened from the selected heading keeps the heading selected.
* On the heading, `o` and `O` in Vim and `Enter` in standard editing create a new last root node whose text is the keyword followed by a space, with the caret after the space and Vim in Insert mode. A node created there mentions the keyword, so it stays among its rows.
* `<Leader>tk` and the `toggle-keyword` command (§20.2.30) on the selected heading remove the keyword, in either editing mode; the view stays open.
* Deletion works as in Tree for the selected row. A deleted row's selection moves to the next listed row, then the previous one, then the heading.
* Commands that would act on real siblings the view does not show do nothing: `Tab`, `Shift+Tab`, Vim `>` and `<`, `gJ`, a joining `Backspace` at the start of a row, dragging, whole-node Visual `V` and `gv`, and Vim `dj`, `dk`, `yj`, `yk`, `cj`, `ck` and their dot repeats. A counted `dd` deletes only the selected row.
* While the heading is selected, commands that target the selected node, such as mark, star and `<Leader>e`, do nothing, and a pending Cut or Paste does not apply (§13).
* Find (§20.2.26) searches only the displayed rows: the listed nodes and the children of expanded rows. Its matches never change folds.

#### 20.16.5 Completion

Tree and Agenda editors offer keyword completion in standard editing and Vim Insert:

* After two or more characters that begin a keyword, ignoring case, Unicode composition and whitespace runs of any length, the popup lists matching keywords in alphabetical order; a decomposed spelling, such as NFD Hangul, completes as its composed form does. The fragment starts on a word boundary and the caret ends the word. A keyword already typed in full is not offered. The keyword label uses bold text in the Search match color.
* The fragment stays on the caret's line and after every hyperlink, so accepting a keyword never replaces a line break or link text. A longer fragment that would reach into a hyperlink therefore leaves the shorter one after it to complete.
* An explicit `:` emoji fragment (§20.12) takes precedence and keywords are not offered inside it, even when no emoji matches it. When date completion (§20.9) also matches, one list shows the dates first, then the keywords, labeled `Date and keyword suggestions`; otherwise the list is labeled `Keyword suggestions`.
* In the combined list, further edits in the same fragment keep the selected suggestion, a keyword as well as a date, while it is still listed, as date completion does (§20.9.3). A list of keywords alone selects its first keyword again after each edit.
* Accepting a keyword replaces its fragment with the stored spelling as one undoable edit. Keys, dismissal and composition follow §20.12.
