# Agenda

### 4.1 Agenda Projection

`Document.agendaDays` is a sparse collection of calendar-day roots. Each root has a stable ID and a label derived from the calendar. Its children are ordinary Tree nodes. Document paths and parent lookups cover both forests. Tree navigation from the root still traverses only Tree nodes. Only the children of a date are mutable. A subtree move may not cross a day root.

---

### 7.3 Agenda Store

#### 7.3.1 State, Rows and Cache

`EditorStore` publishes one document, focus intent, and location. The optional notebook state records Today, selected day, presentation, the immutable heading selection, the Tree origin and day folds. The displayed week is derived from the selected day, so the two cannot disagree. Selection of a note uses its real location. Before each publication with a new focus intent, the store's install hook calls the pure `settleAgendaNotebook` in `agenda-notebook.ts`, which derives the day and heading selection from the published location. In a week, the current parent is always a date: each section shows that date's notes with their expanded descendants. A location whose current parent is a note, such as one created by a repeated command, therefore opens the day and enters that note as `Cmd+.` does. Vertical navigation publishes the new week and boundary target together. It resolves visible rows only for the target day when entering a previous week and carries horizontal intent without changing the saved document. Empty dates appear as headings without adding a saved root. Agenda renders rows from the displayed week or open day, without reading date tokens or scanning the Tree forest.

#### 7.3.2 Entry into Tree

Opening and closing the notebook preserve the Tree origin. On desktop the notebook lives in its own workspace tab (§7.8), so Show Agenda and Show Tree change tabs, and `closeAgenda` returns to the origin in place only when Agenda has the only tab. Entering an Agenda note uses the ordinary hierarchy transition within its day. Global Search uses the selected node's root to choose the surface and calendar date, then reveals the exact node. Day headings can serve as a Search path destination without adding a searchable note.

#### 7.3.3 Clipboard Transitions

Agenda note commands reuse the shared editor and clipboard transitions. The day boundary is enforced in document operations. History publishes a change site from either forest under the same Undo and Redo policy.

---

### 8.1 Agenda Rendering

#### 8.1.1 View, Rows, Keys and Editing

`AgendaNotebookView.tsx` renders a read-only text control for a date. The control owns its character range and projects the caret for renderers that hide a native read-only caret. `agenda-heading-keys.ts` handles the control's keys: caret and character Visual motion within the date, copying, the shared unfinished Vim command, and the application commands it maps to the store. The view keeps the Visual-selection and arrival-column refs and passes them in. Vim vertical motion shares the editor's text-relative goal across date and note focus intents. The heading uses the shared plain-text clipboard command without creating a note or sending a document edit. Notes share `NodeList`, `NodeInput` and the Tree editing bindings. The store handles day and note selection, nesting, history and search routing. Stable note IDs remain the rendering keys across edits.

#### 8.1.2 Timeline Layout and Windowing

The week is composed of day sections, each using the shared outline window and the same scrolling viewport. Date headings share Tree's root gutter and selection geometry. Their note lists reserve one outline level without changing structural depth. The focused presentation shows one day or one entered node. The calendar control and path identify the active presentation without changing the document.

#### 8.1.3 Find and Search

Local Find traverses the displayed calendar scope, including folded notes. Global Search traverses Tree and Agenda in one cancellable operation. The date root contributes context to the Agenda note's result path. Opening a result resolves the current document rather than a captured row index.

#### 8.1.4 Focused Days

Opening a day leaves the Tree origin intact. An opened note can enter another editor location below the same date. Moving back from the date returns to its week.

#### 8.1.5 Persisted Fold Choices

Explicit week folds keep the ordinary view-state save policy. Focused-day folds and temporary reveals do not change the stored choice. The same document and save scheduler carry Tree and Agenda content. Autosave restores the Tree origin on launch.

#### 8.1.6 Agenda Performance

Opening a week looks up at most seven roots. Rendering visits only the visible note rows of its displayed sections. A structural publication can rebuild the shared parent index; ordinary text edits reuse the index and copy the edited path plus its day-root list. Counted navigation skips runs of empty dates in one focus move, using a sorted list of populated dates cached weakly by day-root list. It applies the ordinary motion at the next populated day. The persisted forest grows with actual note content. History retains structurally shared snapshots and bounded expansion state. Agenda does not introduce a separate save, file sync, timer, or background index.

#### 8.1.7 Agenda Color

Date tokens use the surrounding text foreground. The calendar's selected state, Today badge and note editors use the shared appearance palette and focus rules.
