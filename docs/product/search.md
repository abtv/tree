# Search

#### 20.2.26 Local Vim Register

* The local Vim register is held only for the running renderer session and does not persist across application restarts. It is separate from the system clipboard; every Vim yank and Normal `dd` also copy content to the system clipboard under the rules of §20.2.22, while other register-producing Vim commands, such as text deletions and changes, `dj`, `dk` and whole-node Visual deletions, do not modify the system clipboard. It holds either one plain-text value, one structured node subtree, or an ordered set of sibling subtrees, with only the most recent register-producing action retained.
* Named registers, macros, and Vim marks are not supported.

### 20.14 Search

Search is the only search in Tree. `Cmd+F` opens it in Tree and in Archive (§27.6), in standard editing and every Vim mode. With Vim editing enabled, `/` in Normal mode opens it too. The menu and the command panel show `Cmd+F`.

* `/` opens Search in Vim Normal mode from a node editor, an Archive row or a focused control that takes no text, as `:` opens the command panel. In Visual mode, after a pending `f`, `F`, `t`, `T` or `r`, in every other text field and inside a dialog, `/` keeps its own meaning. A count or operator typed before `/` is dropped, and Search starts empty.
* Tree has no search inside the current view, no match highlighting in the editor and no command that repeats a search. `Cmd+G`, `Cmd+Shift+G`, `Cmd+;`, `Shift+Cmd+F`, `Option+Cmd+F` and Vim `n`, `N` and `?` have no command. As unbound Vim keys, `n`, `N` and `?` end a pending count or operator and change nothing else. Vim operators do not accept search motions.

* The input receives focus and starts empty on every opening. Empty input shows the initial list (§20.14.5). Its placeholder reads `Search text`.
* Every nonempty query searches nodes using §20.14.3. Results update as the input changes.
* Search follows the main view. From the notes it covers all live notes, including folded subtrees, and no deleted branch. From Archive it covers every deleted branch, including folded subtrees, and no live note (§27.6). Each matching node appears once with its text and parent path, in the order specified in §20.14.3.
* All results are reachable by scrolling and keyboard selection. Pending work lasting more than 200ms displays `Searching…` once in the footer; no matches displays `No results`. Typing does not navigate or edit the document.
* Pending searches retain rows, empty-state text and list height. Starting a refinement does not reset the displayed scroll position or result selection before the replacement arrives. Stale rows cannot be activated or navigated. The footer keeps its hint for 200ms, then shows `Searching…`. Results replace the list atomically, including short queries and queries with no matches. Clearing restores the initial list. Completion, clearing and closing cancel the indicator timer.
* Search centers the popup horizontally near the top of the window. Its top edge, width and input position then remain unchanged during query changes; only the bottom edge adapts to content, up to the available window height. Resizing the window reapplies this alignment within the available space. Lists scroll within the available space.
* Search uses a maximum width of 690 px with at least 16 px on each side. It reserves room above the status bar and constrains the height to the space below the fixed top edge. Short lists retain a compact height. The document and application chrome behind Search are dimmed without blur or animation.
* The search field is the first visible element. The heading identifies the initial categories or matching results. Desktop aligns the query, section labels, result text, paths and the empty-state text to one text column and centers the footer hints. On desktop the clear button of a nonempty search field stays visible without focus or hover, including while the window is inactive.
* The footer displays `↑↓ Select`, `↵ Open` and `Esc Close`.
* When the list is nonempty, the trailing edge of its input row shows the selected row and total as `3 / 24`. The total covers all listed destinations and nodes, including those outside the rendered scroll window.
* The counter does not move while the popup is open. The position and the total each reserve enough digits for the number of live nodes plus the available destinations. The position is right-aligned and the total left-aligned around a fixed ` / ` separator. No digit, separator or counter edge moves as selection moves between rows, wraps, or as the query changes the total. For example, a document of 3,200 live nodes shows `   1 / 5   ` and `3200 / 3200`. The reserved width can change only when that count gains or loses a digit.
* The indicator is hidden when there are no results. The footer contains keyboard hints or the pending-search status, not the result counter.

Search work yields between batches and obsolete queries are cancelled on refinement or dismissal. Result rendering is windowed. A document replacement refreshes the active query. Search text is not persisted or recalled. Resource constraints are in §20.14.3. The list for empty input is specified in §20.14.5.

* Up and Down cycle through destinations and nodes in display order. The first result is initially selected.
* Arrow navigation keeps visible results in place and scrolls only far enough to reveal the next selected row. If that row exceeds the available list height, reveal its first highlighted match, or its beginning when no match exists. Late-arriving highlights also reveal that match for the active selection. Ordinary manual scrolling does not repeatedly return to the match. Crossing the list boundary wraps to the opposite end. Selection changes the highlight, not the text size or row geometry. Resizing invalidates measured row heights and preserves correct navigation and scrolling.
* Pointer scrolling and large scrollbar jumps retain the last painted results until replacement rows and their position are ready together. The results list must not flash empty while its rendered window changes. Scrolling preserves the query, result selection and input focus. At most 40 rows are mounted in the results list, including section headings and the selected entry when scrolled out of view. The list limits its height in tall windows to leave room for those rows. Any spare rows mounted outside the visible area also count toward the limit.
* Search draws no line under the search field or a list heading; a gap separates the field from the first heading. The node-result list softly fades at an edge only while more content exists beyond that edge, so partially visible rows do not appear to overlap the heading or footer. Keyboard reveal leaves the selected row clear of the fades when space permits; a list that fits shows no fade. A width change remeasures wrapped rows and reveals the selected result after the new geometry is applied.

#### 20.14.2 Result Presentation

* Empty nodes use `Empty node`. Image-only nodes use `Image` unless a search excerpt explains the match.
* When a query term matches text recognized in a result's own image but not its node text, Results show one short excerpt preceded by a text recognition icon. The icon is not a button. Its accessible name and hover text are `Text in image`. The excerpt replaces `Image` in an image-only result and otherwise appears directly below the node text. If the match depends on an ancestor's image instead, the excerpt appears before the node text and includes the visible label `Ancestor image`.
* The text recognition icon aligns with the center of the excerpt's first line. Wrapped lines align with the first line's text, not the icon. All query matches within the excerpt are highlighted using the same smart case as result matching. An excerpt gives a bounded amount of context, marks clipped text with an ellipsis, and never becomes node text.
* A node with an image shows a trailing thumbnail in the marked and starred list and in Results. The thumbnail keeps the image's proportions within 160×64 px and is never enlarged. A stored natural size reserves space for both the thumbnail and a line of error text, so rows do not shift when loading finishes or fails. The thumbnail is not a separate control: clicking it opens the result like the rest of the row. An image that cannot be loaded shows the image load error message (§17.1) in its place.
* On desktop the title and path stay together beside a thumbnail taller than the text.
* Search shows an excerpt around the first match in long notes, indicating clipped ends with an ellipsis. It preserves line breaks and wrapping.
* Ancestor labels in paths remain single-line previews bounded to their first 160 characters.
* Desktop places each result’s path below its text inside the same selectable row. Clicking the path opens that result. Section headings scroll with their contents.
* Selecting the first result reveals the start of the list when the result fits. An oversized result can still scroll to its first match.
* Typing that reuses the completed result list, such as adding whitespace or repeating an identical term, does not reset its scroll position or selected result.
* Nonempty whitespace text is preserved like other node content.
* Top-level nodes show a small muted house icon beside the title, with the accessible label `Top level`. They have no path line.
* Entries have no leading stripe. Each marked or starred entry is identified by its mark or star indicator only. On desktop the star has the shape and size of a Tree row's star, and every indicator and icon is centered vertically on the capital letters of its title.
* The desktop destination row `Top level` leads with the house icon. This icon takes the leading position and width of the star and mark indicators, so titles start at one horizontal position in every row. The small house icon of a top-level node stays after its title.
* Titles use the 15 px tree font. Section headings use 12 px secondary text. Thin inset dividers mark group boundaries, including runs of top-level results, and every one stays visible while the selection moves.
* Search selects the whole result with a rounded fill. Selection does not change row geometry or text alignment.
* Trailing scroll space is reserved only for overflowing node results. A list that fits has no extra trailing space.
* Search highlights matching ranges with a contrasting background and preserves the letter widths.
* Each query term highlights its literal matches independently in node text and displayed parent paths, using the same per-term smart case as result matching. Overlapping highlights merge without repeating text; repeated terms add no duplicate highlights. Matches beyond the displayed ancestor preview remain undisplayed.

#### 20.14.3 Query Terms and Ancestor Context

* On desktop, Search lists matching destinations in `Top level`, `Archive` order, followed by matching marked nodes, matching starred nodes, then other matching nodes. A destination matches when every query term is a literal substring of its name, using the same per-term smart case as nodes; a destination has no ancestors, so no other text contributes.
* A matching destination counts in the result total and uses its icon (§20.14.2), with matches highlighted like node text. When it matches, the main heading reads `Destinations` and the other results follow under a `Results` heading, as in the initial list (§20.14.5). Without a matching destination the main heading reads `Results`. Choosing one follows §20.14.7.
* Each node appears once. Within each group (marked, starred or ordinary), full matches come first, followed by the other matches. Each set follows document order. A full match in the ordinary group follows every marked and starred match.
* For a full match, Search compares the node's own text with the entire query in term order. It keeps only the first occurrence of each identical query term, trims both strings, treats each run of whitespace as one space and applies smart case to the whole query. The query `plan plan` fully matches the text `plan`. The query `plan open` does not fully match `open plan`. Ancestors and recognized image text cannot make a full match.
* Every nonempty query starts a search, including one- and two-character terms. Whitespace separates required terms. Search ignores repeated, leading and trailing whitespace. A whitespace-only query has no results. Term order and repetition do not affect which nodes qualify. Quotes and regular-expression syntax have no special meaning.
* Every term must match somewhere in the result node or its complete ancestor chain up to the root, regardless of depth or the displayed parent-path cutoff. At least one term must match the result node itself. Intermediate ancestors need not match; siblings and other branches never contribute. A matching ancestor and its matching descendant may both appear.
* Terms match literal substrings of node text, including hyperlink text. `#`, `@` and `&` have no special meaning: `#work` also matches `#worker` and `x#work`. Different terms may match different ancestors. For example, `alex k8s opensearch` can find a node containing `opensearch-dashboards` under ancestors containing `Alex` and `K8s`.
* Smart case applies independently to each term: a term without uppercase letters ignores case; a term containing an uppercase letter requires that case.
* Terms also match recognized image text (§15.1), including ancestor context. Results can show a short excerpt from the image text (§20.14.2). An image match never highlights unrelated visible text.

Query preparation and matching retain only the current terms, result list and ancestor traversal state, without earlier query snapshots or a persistent full-text index. A bounded table of character-pair case-equivalence results may outlive a query; it holds neither document text nor queries. Ancestor term matches are accumulated during traversal, rather than rescanning all ancestor text for each descendant. Query input causes no document/history writes or syncs.

#### 20.14.5 Initial Results

* With empty input the popup lists marked nodes (§2.7), then starred nodes (§2.6). In Archive these are the marked and starred deleted nodes. No other nodes appear, and editing or visiting a node does not add it to this list.
* On desktop, `Top level` and `Archive` appear first under `Destinations`. The marked and starred rows, when present, follow under their own heading.
* Each node category keeps document order. A node precedes its descendants, and siblings keep their order. Names do not affect the order. Node rows use the path presentation of §20.14.2.
* The heading for marked and starred rows names the categories present: `Marked and starred`, `Marked` or `Starred`.
* Typing replaces the initial list with matching results, including matching destinations (§20.14.3), and changes the main heading to `Results`, or to `Destinations` when a destination matches, in the same heading row. Clearing the query restores the initial list. Titles and paths follow edits and moves.

#### 20.14.7 Opening and Dismissing Results

* Choosing `Top level` shows the notes top level, as the house button does (§2.2). Where the main view already shows it, nothing changes.
* Choosing `Archive` on desktop shows Archive in the main view (§27.6).

* Enter or clicking a result closes the popup and finishes buffered editing. Search always selects the target itself. Tree enters a target with children and selects its editable parent heading, unlike the usual child selection of entering (§6.1). A desktop leaf that the main view already shows as its current parent stays there. For other leaves, Tree shows the parent, or the root list for a top-level leaf.
* When the query matches the target's own text, the caret goes to the first match: the earliest place in that text where any query term matches, whatever the order of the terms. The caret stands before that character, or on it in Vim Normal mode, at a visible-character boundary. This also moves the caret of a target that is already selected, and applies in Archive. In a node taller than the window, Tree scrolls to show the caret's line. Otherwise the caret starts at the beginning of a newly selected node. This covers a target matched only through an ancestor or recognized image text, and an entry of the initial list.
* Results open in the main view. On desktop, when the main view already shows the location this rule opens, it scrolls only if needed to reveal the target. If the target is already selected there and the query does not match its own text, it keeps its caret.
* Escape and outside dismissal close without a jump and restore the originating editor selection and mode. Switching to another application keeps Search open with its query, results and selection; returning to the window focuses the search input again.
* Opened from the marks pane, dismissal returns focus to the pane with its cursor, and a result or destination opens in the main view and focuses it (§27.4).
* From Archive, dismissal restores the selected Archive row. A result opens inside Archive, which stays shown: Archive enters a deleted branch with children and selects its heading, and shows a leaf under its parent, or in the list of deleted branches for a top-level leaf. Choosing `Top level` leaves Archive.
* Opening borrows editing focus and clears unfinished Vim commands as the command panel does, from the shortcut, the Edit menu and the command panel alike. Cancellation preserves the original mode and selection, including its direction and the Vim image caret. Pending Replace text is committed before Search opens, without leaving Replace, so Search finds it; after cancellation, replacement typing continues at the retained caret as a new undo step. A status-bar message is dismissed as Search opens (§20.2.28). Modal dialogs, IME composition and the open command panel retain their input.
* IME composition in the search field owns its keys. Tab during composition does not move focus out of Search. Escape during composition neither clears the search field nor closes Search. Using the field's clear button ends composition and restores ordinary Search keys.
* Opening, closing and list changes have no animation.
