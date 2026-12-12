# Keywords

### 20.16 Keywords

A keyword is a word or phrase that the user marks once so that node editors offer it as a completion (§20.16.5). A keyword appears as ordinary text in notes and Search. Keywords are part of the document: they are saved, exported and restored with the notes (§16, §24, §25), and an edit that adds or removes one is one undoable change (§10).

A keyword stays in the document when no node mentions it any more. It leaves only when the user removes it.

#### 20.16.1 Marking

* The `toggle-keyword` command (§20.2.30) marks the word or the selection at the editor's caret as a keyword. A caret directly after a word acts on that word. A selection is extended at both ends to whole words.
* In Vim Normal mode it marks the word under the block caret: the block caret is a one-character selection. A selection kept when Vim editing is turned on (§20.2.3) is marked extended to whole words. In Insert and Replace mode it uses the editor's caret or selection, as in standard editing.
* In character Visual mode it marks the selected text, extended at both ends to whole words, and returns to Normal mode.
* When that phrase is already a keyword, ignoring case and Unicode composition as below, the command removes it instead. A phrase of several words is removed by selecting all of it: with the keyword `New York`, the command on `York` alone marks `York`.
* A word is a run of Unicode letters with their combining marks, digits and underscores, counted by whole characters, so a decomposed `é` or a letter outside the Basic Multilingual Plane is part of its word. A mark after anything else, such as the variation selector of an emoji in `⚠️Deadline` or the keycap mark in `1️⃣Deadline`, is no part of a word. A hyphen (`-` or U+2010) between two such characters joins them into one word, so `Non-Vim` and `e-mail` are each one word; a hyphen next to a space or another hyphen does not. Marking text without a letter or digit does nothing.
* A character is what the caret moves over as one: a letter with its combining marks, such as `कि`, or a character outside the Basic Multilingual Plane counts once wherever keywords count characters.
* After a keyword is added or removed, the left side of the status bar shows `Added keyword “<keyword>”.` or `Removed keyword “<keyword>”.` with the keyword in its stored spelling, for five seconds or until the next key press if sooner, as command feedback does (§20.2.28). Marking that does nothing shows no message.

* The stored phrase is normalized: Unicode NFC, surrounding whitespace removed, and every inner run of spaces, tabs or other whitespace collapsed to one space.
* Keywords are case-insensitive by Unicode simple case folding, the same in marking and completion: Greek final sigma counts as `σ` and the long `ſ` as `s`, while `ß` stays distinct from `ss` and the dotless `ı` from `i`. Marking `Foo  Bar` and then `foo bar` removes the keyword `Foo Bar`, and a saved list that holds two spellings of one keyword loads as one.
* Canonically equivalent spellings, such as a precomposed `é` and `e` followed by a combining acute accent, or a partly composed `ệ`, are one keyword too.
* Marking or unmarking a keyword and displaying suggestions leave the note text intact. Accepting a suggestion replaces the typed fragment (§20.16.5).

#### 20.16.5 Completion

Node editors offer keyword completion in standard editing and Vim Insert:

* After two or more characters that begin a keyword, ignoring case, Unicode composition and whitespace runs of any length, the popup lists matching keywords in alphabetical order; a decomposed spelling, such as NFD Hangul, completes as its composed form does. The fragment starts on a word boundary and the caret ends the word. A keyword already typed in full is not offered. The keyword label uses bold text in the Search match color.
* The fragment stays on the caret's line and after every hyperlink, so accepting a keyword never replaces a line break or link text. A longer fragment that would reach into a hyperlink therefore leaves the shorter one after it to complete.
* An explicit `:` emoji fragment (§20.12) takes precedence and keywords are not offered inside it, even when no emoji matches it. When date completion (§20.9) also matches, one list shows the dates first, then the keywords, labeled `Date and keyword suggestions`; otherwise the list is labeled `Keyword suggestions`.
* In the combined list, further edits in the same fragment keep the selected suggestion, a keyword as well as a date, while it is still listed, as date completion does (§20.9.3). A list of keywords alone selects its first keyword again after each edit.
* Accepting a keyword replaces its fragment with the stored spelling as one undoable edit. Keys, dismissal and composition follow §20.12.
