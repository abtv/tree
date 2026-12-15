# Search

#### 20.2.26 Local Vim Register and Local Search

* The local Vim register is held only for the running renderer session and does not persist across application restarts. It is separate from the system clipboard; every Vim yank and Normal `dd` also copy content to the system clipboard under the rules of §20.2.22, while other register-producing Vim commands, such as text deletions and changes, `dj`, `dk` and whole-node Visual deletions, do not modify the system clipboard. It holds either one plain-text value, one structured node subtree, or an ordered set of sibling subtrees, with only the most recent register-producing action retained.
* Named registers, macros, and Vim marks are not supported.

Tree supports literal text search in standard editing and Vim.
Regular expressions and Vim's `?` backward-search command are not supported.
These are deliberate product limitations; backward navigation through matches remains available.

`Cmd+F` opens local search in either editing mode, including Vim Visual mode.
The `/` shortcut opens local search only in Vim Normal mode.
`Cmd+;` opens global search (§20.14).

In standard editing, `Cmd+F` opens a nonmodal Find panel
at the upper right without moving the document layout. It selects the last confirmed query for
replacement, or starts empty. Smart case ignores case unless the query contains an
uppercase character. Matches do not overlap and do not cross node boundaries.
Displayed link text participates, including phrases crossing a link boundary.

With Vim enabled, local search uses `/query` and the match count in the bottom status
bar instead of the Find panel. Both `/` in Normal and `Cmd+F` use this entry.
Enter (or Shift+Enter backward) confirms and returns focus to the editor; `n` and `N`
repeat from the current position. Escape cancels entry or hides confirmed feedback.
The confirmed query and count remain visible without an editable field. Navigation
and close buttons belong only to the standard Find panel. The standard-panel focus
and placement rules below apply only with Vim disabled; other search rules are shared.

Tree scope includes the current-parent heading before all descendants, regardless of folds.

Counting stops at the 101st match and reports `100+` without an ordinal. Navigation
and mounted-text highlighting are independent of that cap. Query entry updates
counts and highlights without moving the document caret, scrolling or unfolding.
Scrolling and disclosure clicks retain the prompt and its captured logical origin,
even if folding hides that origin; ordinary fold selection still applies underneath.
Ordinary node-text clicks in notes and Archive close Find, discard any draft and hide highlights,
while preserving the clicked caret or selection. The last confirmed query remains
available to Cmd+F and repeat commands. Scrolling and disclosure clicks keep search open.

Enter confirms and moves strictly after the captured origin, wrapping if necessary.
An empty confirmation reuses the last confirmed query, or does nothing if none exists.
In Vim Normal, `n` and `N` navigate forward/backward from the current position, with numeric prefixes.

In either editing mode, `Cmd+G` and `Cmd+Shift+G` repeat forward and backward.
In notes and Archive, Find Next and Find Previous discard an unfinished Vim command
before looking for a match, even when there is no previous query. Without a match,
the current Visual selection stays visible and keeps its direction.

`Shift+Enter` confirms backward. In the standard Find panel, the previous/next
buttons beside the count also navigate matches. Focus stays in the input. Repeated Enter
or Shift+Enter moves to the next or previous match. The query remains editable.
Escape or the close button hides the panel and restores editor focus at the last
match, or preserves the original selection if no jump occurred. The compact panel
shows an input with placeholder `Find`, the count, navigation arrows and close button.
It has no scope label; scope follows the current presentation automatically.

The count area reserves space for pending and completed counts so typing and
recounting never resize the input or move its controls.
While counting, the previous completed count remains visible until the new count
replaces it, without an empty intermediate state. The status is marked busy for
assistive technology. `Searching…` replaces the previous count only after 200ms
of continuous pending work; the completed count appears immediately.
Closing Find cancels the pending indicator delay.

The previous/next and close buttons show application-drawn tooltips on hover and
visible keyboard focus, naming only the action without shortcuts. Tooltips appear
below the panel and do not intercept input.

Edit menu and command-panel actions expose local Find, Find Next, Find Previous
and Search. Search opening borrows editing focus; cancellation preserves
the original mode and selection, including its direction, even when match highlighting
replaces the text editor or its contents. Pending Replace text is committed before searching,
without leaving Replace on opening; cancellation or confirmation without a match permits
replacement typing to continue at the retained caret. This applies to the Edit menu, command panel and shortcuts. A confirmed jump ends Visual/Replace in Normal.

Destinations place the text caret at a grapheme boundary. Exact totals show the current
ordinal after navigation; wrapping updates the ordinal without a separate notice. Reveal only the destination's
ancestor path. Successive jumps keep earlier search reveals open. Escape in standard
editing or Vim Normal hides
feedback and closes search-opened branches except the current path, preserving
pre-existing expansion and explicit manual fold choices. Repeat commands restore feedback.

A newer manual selection, text input, native composition, non-search command or command-panel opening cancels
pending search jumps and queued repeats. A delayed result must not replace the
newer caret or focus choice. Search feedback remains available.

Escape during entry discards the draft, retains the prior confirmed query for recall,
and closes the panel. Losing prompt focus,
deactivating the window, or opening the command panel also cancels the unconfirmed
draft; scrolling and disclosure controls retain the exceptions above. Prompt text,
including `n`, `N` and `:`, remains literal. Native composition owns its input.

Insert mode retains highlights. Edits update local matches and start a recount
with the same delayed indicator described above. Document revisions invalidate obsolete destinations.
Changing Tree location or presentation closes active search. Disabling Vim closes
entry and hides search feedback. Both retain the last confirmed query for recall.

Only that query is remembered in application-session memory; no search state is
persisted in documents, view state, preferences or backups.

Vim operators do not accept search motions.

#### 20.2.31 Search-Opened Folds

Branches that local search opens to reveal a destination (§20.2.26) belong to that search, not to the remembered expansion of §2.4.

* While such branches remain, every save, including the save on quit, stores the folds that Escape would leave. The branches stay open on screen.
* Changing Tree location closes the branches that search opened, as Escape would just before the change: only the path to the selection being left stays open.
* A star change that switches the expansion view (§2.4) closes them in the view it leaves, as Escape does, before the new view copies its expansion.
* An ordinary node-text click that closes search folds nothing, so rows stay under the pointer for a double-click. The branches stay open on screen. Saves still keep only the folds that Escape would leave, and a scope change closes the other search-opened folds.

### 20.14 Search

`Cmd+;` opens the same Search in Tree and in Archive (§27.6), in standard editing and every Vim mode. `Shift+Cmd+F` and `Option+Cmd+F`, the search-everywhere keys of other editors, open it too; the menu and the command panel show only `Cmd+;`. `Cmd+F` opens local search in the current view (§20.2). Outside Apple platforms these shortcuts use Ctrl (§1.5). Cmd+; replaces macOS's check-spelling shortcut with frequently used navigation (§1.3).

* The input receives focus and starts empty on every opening. Empty input shows the initial list (§20.14.5). Its placeholder reads `Search text`.
* Every nonempty query searches nodes using §20.14.3. Keywords (§20.16) are not results; their occurrences are ordinary node text. Results update as the input changes.
* Search follows the active tab. From a notes tab it covers all live notes, including folded subtrees, and no deleted branch. From the Archive tab it covers every deleted branch, including folded subtrees, and no live note (§27.6). Each matching node appears once with its text and parent path, in the order specified in §20.14.3.
* All results are reachable by scrolling and keyboard selection. Pending work lasting more than 200ms displays `Searching…` once in the footer; no matches displays `No results`. Typing does not navigate or edit the document.
* Pending searches retain rows, empty-state text and list height. Starting a refinement does not reset the displayed scroll position or result selection before the replacement arrives. Stale rows cannot be activated or navigated. The footer keeps its hint for 200ms, then shows `Searching…`. Results replace the list atomically, including short queries and queries with no matches. Clearing restores the initial list. Completion, clearing and closing cancel the indicator timer.
* Desktop centers the popup horizontally near the top of the window. The browser centers it horizontally and vertically when opened, using its initial content height. Its top edge, width and input position then remain unchanged during query changes; only the bottom edge adapts to content, up to the available window height. Resizing the window reapplies the platform's alignment within the available space. Lists scroll within the available space.
* Desktop Search uses a maximum width of 690 px with at least 16 px on each side. On small browser windows Search uses up to 92% of the window width with at least 12 px on each side. This width levels off at 960 px until 80% of the window exceeds it, then grows to a maximum of 1040 px. The browser height limit is 88% for windows up to 900 px tall and 80% otherwise. Desktop reserves room above the status bar. Both constrain the height to the space below the fixed top edge. Short lists retain a compact height. The document and application chrome behind Search are dimmed without blur or animation.
* The search field is the first visible element. The heading identifies the initial categories or matching results. Desktop aligns the query, section labels, result text, paths and the empty-state text to one text column and centers the footer hints. On desktop the clear button of a nonempty search field stays visible without focus or hover, including while the window is inactive.
* The footer displays `↑↓ Select`, `↵ Open` and `Esc Close`.
* When the list is nonempty, the trailing edge of its input row (heading in the browser) shows the selected row and total as `3 / 24`. The total covers all listed destinations and nodes, including those outside the rendered scroll window. In the browser, a selected path heading shows the position of its first matching node and the same total.
* The counter does not move while the popup is open. The position and the total each reserve enough digits for the number of live nodes plus the available destinations. The position is right-aligned and the total left-aligned around a fixed ` / ` separator. No digit, separator or counter edge moves as selection moves between rows, wraps, or as the query changes the total. For example, a document of 3,200 live nodes shows `   1 / 5   ` and `3200 / 3200`. The reserved width can change only when that count gains or loses a digit.
* The indicator is hidden when there are no results. The footer contains keyboard hints or the pending-search status, not the result counter.

Search work yields between batches and obsolete queries are cancelled on refinement or dismissal. Result rendering is windowed. A document replacement refreshes the active query. Search text is not persisted or recalled; the independent Vim `/` search follows §20.2.26. Resource constraints are in §20.14.3. The list for empty input is specified in §20.14.5.

* Up and Down cycle through destinations and nodes, with additional selectable path headings in the browser in display order. The first result is initially selected.
* Arrow navigation keeps visible results in place and scrolls only far enough to reveal the next selected row. If that row exceeds the available list height, reveal its first highlighted match, or its beginning when no match exists. Late-arriving highlights also reveal that match for the active selection. Ordinary manual scrolling does not repeatedly return to the match. Crossing the list boundary wraps to the opposite end. Selection changes the highlight, not the text size or row geometry. Resizing invalidates measured row heights and preserves correct navigation and scrolling.
* Pointer scrolling and large scrollbar jumps retain the last painted results until replacement rows and their position are ready together. The results list must not flash empty while its rendered window changes. Scrolling preserves the query, result selection and input focus. At most 40 rows are mounted in the results list, including group headings and the selected entry when scrolled out of view. The list limits its height in tall windows to leave room for those rows. Any spare rows mounted outside the visible area also count toward the limit.
* In the browser a thin divider separates each list heading from its scrollable list. Desktop draws no line under the search field or a list heading; a gap separates the field from the first heading. The node-result list softly fades at an edge only while more content exists beyond that edge, so partially visible rows do not appear to overlap the heading or footer. Keyboard reveal leaves the selected row clear of the fades when space permits; a list that fits shows no fade. A width change remeasures wrapped rows and reveals the selected result after the new geometry is applied.

#### 20.14.2 Result Presentation

* Empty nodes use `Empty node`. Image-only nodes use `Image` unless a search excerpt explains the match.
* When a query term matches text recognized in a result's own image but not its node text, Results show one short excerpt preceded by a text recognition icon. The icon is not a button. Its accessible name and hover text are `Text in image`. The excerpt replaces `Image` in an image-only result and otherwise appears directly below the node text. If the match depends on an ancestor's image instead, the excerpt appears before the node text and includes the visible label `Ancestor image`.
* The text recognition icon aligns with the center of the excerpt's first line. Wrapped lines align with the first line's text, not the icon. All query matches within the excerpt are highlighted using the same smart case as result matching. An excerpt gives a bounded amount of context, marks clipped text with an ellipsis, and never becomes node text.
* A node with an image shows a trailing thumbnail on desktop, or a thumbnail under its text or excerpt in the browser, in the marked and starred list and in Results. The thumbnail keeps the image's proportions within 160×64 px and is never enlarged. In the browser it starts at the text's leading edge. A stored natural size reserves space for both the thumbnail and a line of error text, so rows do not shift when loading finishes or fails. The thumbnail is not a separate control: clicking it opens the result like the rest of the row. An image that cannot be loaded shows the image load error message (§17.1) in its place.
* On desktop the title and path stay together beside a thumbnail taller than the text.
* Desktop shows an excerpt around the first match in long notes, indicating clipped ends with an ellipsis. The browser displays complete node text. Both preserve line breaks and wrapping.
* Ancestor labels in paths remain single-line previews bounded to their first 160 characters.
* Desktop places each result’s path below its text inside the same selectable row. Clicking the path opens that result. Section headings scroll with their contents. In the browser, consecutive entries with the same parent node share one path heading above them, in both the marked and starred list and Results. A different parent starts a new group; a path that recurs after another group is shown again. Grouping never reorders entries or shortens their text. Each option retains its own parent path as an accessible description. Top-level entries retain their root icon and have no path heading.
* Selecting the first result reveals the start of the list when the result and its path heading fit. An oversized result can still scroll to its first match.
* Typing that reuses the completed result list, such as adding whitespace or repeating an identical term, does not reset its scroll position or selected result.
* Nonempty whitespace text is preserved like other node content.
* Top-level nodes show a small muted house icon on desktop and a tree icon in the browser beside the title, with the accessible label `Top level`. They have no path line.
* Entries have no leading stripe. Each marked or starred entry is identified by its mark or star indicator only. On desktop the star has the shape and size of a Tree row's star, and every indicator and icon is centered vertically on the capital letters of its title.
* The desktop destination row `Top level` leads with the house icon. This icon takes the leading position and width of the star and mark indicators, so titles start at one horizontal position in every row. The small house icon of a top-level node stays after its title.
* Titles use the 15 px tree font. Group headings use 12 px secondary text. Thin dividers mark group boundaries, including runs of top-level results. Desktop insets these dividers and keeps every one visible while the selection moves.
* In the browser, single-line group headings, marked and starred entries and search results use the same 25 px height as Tree rows. Wrapped rows grow with their text and keep equal vertical padding. Nodes at the root reserve no heading space.
* Desktop selects the whole result with a rounded fill. In the browser, selected nodes and group headings use a distinct fill with 4 px rounded corners. Light and Dark include a complete inset frame. Gray and White use the same muted gray-violet fill as the current Tree row, without a frame. Selection does not change row geometry or text alignment.
* Trailing scroll space is reserved only for overflowing node results. A list that fits has no extra trailing space.
* Desktop highlights matching ranges with a contrasting background and preserves the letter widths. In the browser, matches in node titles and path headings use bold colored text without a separate background and the same visible underline, including unselected rows and short fragments within a word.
* Each query term highlights its literal matches independently in node text and displayed parent paths, using the same per-term smart case as result matching. Overlapping highlights merge without repeating text; repeated terms add no duplicate highlights. Matches beyond the displayed ancestor preview remain undisplayed.

#### 20.14.3 Query Terms and Ancestor Context

* On desktop, Search lists matching destinations in `Top level`, `Archive` order, followed by matching marked nodes, matching starred nodes, then other matching nodes. A destination matches when every query term is a literal substring of its name, using the same per-term smart case as nodes; a destination has no ancestors, so no other text contributes.
* A matching destination counts in the result total and uses its icon (§20.14.2), with matches highlighted like node text. When it matches, the main heading reads `Destinations` and the other results follow under a `Results` heading, as in the initial list (§20.14.5). Without a matching destination the main heading reads `Results`. The browser lists no destinations. Choosing one follows §20.14.7.
* Each node appears once, in document order within its part.
* Inside each of the marked, starred and ordinary parts, full matches come first, then the other matches, each in document order. A node is a full match when its own text is the whole query: leading and trailing whitespace is ignored, each run of whitespace counts as one space, and smart case applies to the whole query. Term order matters here, so `plan open` does not fully match `open plan`. Text in an ancestor or in a recognized image never makes a full match. Flags keep their priority: a full match in an ordinary node follows every marked and starred match.
* Every nonempty query starts search, including one- and two-character terms. Whitespace separates required terms; repeated and leading/trailing whitespace is ignored. A whitespace-only query has no results. Term order is irrelevant, and repeating a term does not require multiple occurrences. Quotes and regular-expression syntax have no special meaning.
* Every term must match somewhere in the result node or its complete ancestor chain up to the root, regardless of depth or the displayed parent-path cutoff. At least one term must match the result node itself. Intermediate ancestors need not match; siblings and other branches never contribute. A matching ancestor and its matching descendant may both appear.
* Terms match literal substrings of node text, including hyperlink text. `#`, `@` and `&` have no special meaning: `#work` also matches `#worker` and `x#work`. Different terms may match different ancestors. For example, `alex k8s opensearch` can find a node containing `opensearch-dashboards` under ancestors containing `Alex` and `K8s`.
* Smart case applies independently to each term: a term without uppercase letters ignores case; a term containing an uppercase letter requires that case. Local Cmd+F and Vim `/` retain their separate literal phrase-search rules (§20.2).
* Terms also match recognized image text (§15.1), including ancestor context. Results can show a short excerpt from the image text (§20.14.2). An image match never highlights unrelated visible text.

Query preparation and matching retain only the current terms, result list and ancestor traversal state, without earlier query snapshots or a persistent full-text index. A bounded table of character-pair case-equivalence results may outlive a query; it holds neither document text nor queries. Ancestor term matches are accumulated during traversal, rather than rescanning all ancestor text for each descendant. Query input causes no document/history writes or syncs.

#### 20.14.5 Initial Results

* With empty input the popup lists marked nodes (§2.7), then starred nodes (§2.6). In Archive these are the marked and starred deleted nodes. No other nodes appear, and editing or visiting a node does not add it to this list.
* On desktop, `Top level` and `Archive` appear first under `Destinations`. The marked and starred rows, when present, follow under their own heading. The browser does not show the destination group.
* Each node category keeps document order. A node precedes its descendants, and siblings keep their order. Names do not affect the order. Node rows use the path presentation of §20.14.2.
* The heading for marked and starred rows names the categories present: `Marked and starred`, `Marked` or `Starred`. In the browser an empty list keeps the heading `Marked and starred` and displays `No marked or starred nodes`.
* Typing replaces the initial list with matching results, including matching destinations (§20.14.3), and changes the main heading to `Results`, or to `Destinations` when a destination matches, in the same heading row. Clearing the query restores the initial list. Titles and paths follow edits and moves.

#### 20.14.7 Opening and Dismissing Results

* Choosing `Top level` keeps the active root tab or activates the most recently active root tab, preserving its selection and caret. If no tab shows the root, Search uses the ordinary tab rule (§27.5).
* Choosing `Archive` on desktop opens or selects its tab (§27.6).

* Enter or clicking a result (or a browser group heading) closes the popup and finishes buffered editing. A heading targets its parent node. Search always selects the target itself, including when it reuses an open workspace tab. Tree enters a target with children and selects its editable parent heading, unlike the usual child selection of entering (§6.1). A desktop leaf with its own open tab opens there. For other leaves, Tree shows the parent, or the root list for a top-level leaf.
* When the query matches the target's own text, the caret goes to the first match: the earliest place in that text where any query term matches, whatever the order of the terms. The caret stands before that character, or on it in Vim Normal mode, at a visible-character boundary. This also moves the caret of a target that is already selected, and applies in Archive. In a node taller than the window, Tree scrolls to show the caret's line. Otherwise the caret starts at the beginning of a newly selected node. This covers a target matched only through an ancestor or recognized image text, a browser path heading, and an entry of the initial list.
* On desktop, Search reuses a tab that already shows the location this rule opens: the target’s own tab for a branch or a leaf that already has one, otherwise its parent for a leaf. The root list counts as the open parent for a top-level leaf. Search uses the active tab when it matches, otherwise the most recently active matching tab. The tab scrolls only if needed to reveal the target. If the target is already selected in that tab and the query does not match its own text, it keeps its caret.
* Without a matching tab, Search shows the result in the ordinary tab specified by §27.5. The browser opens results in place.
* Escape and outside dismissal close without a jump and restore the originating editor selection and mode. Switching to another application keeps Search open with its query, results and selection; returning to the window focuses the search input again.
* From Archive, dismissal restores the selected Archive row. A result opens inside Archive, which stays the active tab: Archive enters a deleted branch with children and selects its heading, and shows a leaf under its parent, or in the list of deleted branches for a top-level leaf. Choosing `Top level` leaves Archive. Opening global Search cancels the local Find draft or queued jump and retains the confirmed query.
* Opening borrows editing focus, clears unfinished Vim commands and cancels a pending search draft as the command panel does. Modal dialogs, IME composition and the open command panel retain their input.
* IME composition in the search field owns its keys. Tab during composition does not move focus out of Search. Escape during composition neither clears the search field nor closes Search. Using the field's clear button ends composition and restores ordinary Search keys.
* Opening, closing and list changes have no animation.
