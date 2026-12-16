# Marks pane instead of workspace tabs

The owner authorized the whole initiative in Claude Code on 2026-12-16. Work in order without a new approval. The tasks start from 29ff99e7.

## Objective

Replace workspace tabs ([§27](../docs/product/workspace.md), [ADR 0038](../docs/decisions/0038-workspace-tabs-in-the-document-view.md)) with two panes. The left **marks pane** lists the marked nodes. The main view on the right shows the tree. The left pane can be hidden. This is desktop only, because the browser has no tabs (§1.4).

## Owner decisions (2026-12-16)

1. **No tabs.** The window has one main view and the marks pane. Ordinary tabs, the per-tab places, `Cmd+1`…`Cmd+9`, `gt`/`gT`, Close Tab, the fixed `Top level` row and tab dragging are all removed. The sidebar button, View > Hide/Show Sidebar, `Ctrl+Cmd+S`, `toggle-sidebar`, the 120–480 point width drag, the saved width and the saved hidden state remain.
2. **Marks only.** The pane lists marked nodes only (the teal dot). Stars remain a separate feature and are not listed.
3. **Archive** opens in the main view from the Outline menu, the command panel and Search. The house button opens the notes Top level. `Cmd+,` at Archive's top list returns to the notes place that was showing before Archive. Inside a deleted branch, `Cmd+,` keeps going up within Archive. Choosing a pane item or a live Search result also leaves Archive. During a session Archive keeps its place and folds in memory. A launch always opens notes.
4. **Opening an item.** A click or `Enter` on an item opens that node as the current parent, with the heading selected, and moves focus into the tree. Choosing an item is a change of place, so Vim returns to Normal.
5. **Switching focus.** `Cmd+Shift+[` / `Cmd+Shift+]` and `Ctrl+Shift+Tab` / `Ctrl+Tab` switch focus between the pane and the tree. They do nothing while the pane is hidden. The Window menu items **Focus Previous Pane** and **Focus Next Pane** run them. Their commands are `focus-previous-pane` and `focus-next-pane`, which adds the verb `focus` to the naming rule in §20.2.30. Close Tab, Show Next Tab and Show Previous Tab are removed. `Cmd+W` still does nothing.
6. **Pane keys.**
   - Vim: `j`/`k`, `gg`/`G` and counts, `Enter`.
   - Standard: arrows, `Home`/`End`, `Enter`.
   - `Escape` does not move focus out of the pane.
   - The item open in the main view is highlighted.
   - `gt` and `gT` become unbound. No Vim `Ctrl+w` window commands are added.
7. **Search from the pane** opens the ordinary Search. A result opens in the main view and focuses the tree. Escape from Search returns focus to the pane.
8. **Pane visibility.**
   - The saved choice stays a single value: hidden or not.
   - The pane hides by itself when nothing is marked.
   - The sidebar controls can still show it with the empty state `No marked nodes`, for the session only.
   - The pane returns when a node is marked, unless the user hid it.
9. **Focus borrow.** Moving focus to the pane and back keeps the tree's mode, selection and caret, as Search does (§20.14.7).
10. **Saved tabs.**
    - Tree stops writing `view.workspaceTabs` and ignores it when reading.
    - Old notes open at the saved `location`.
    - No migration write and no schema bump. Older builds still read the files.
    - The width and hidden fields keep their on-disk names.
    - ADR 0046 supersedes ADR 0038 for the tab list.
11. **Naming and README.** The glossary term is **Marks pane**. The menus keep the label Sidebar. README gets a text update without a new screenshot.

## Delegated details

The owner delegated the pane details under these principles: keyboard first (§1.3), the macOS sidebar convention, focus returns where it was borrowed from (§20.2.28, §20.14.7), and a read-only pane. Record each choice here and in the owning requirement.

**What the pane lists**
- Document order in a flat list.
- Each row shows a teal dot and the title. A node without text is titled `Untitled`. A long title gets an ellipsis and a tooltip.
- Marked nodes inside Archive are not listed.

**Pane keys and cursor**
- Moving focus into the pane puts the cursor on the highlighted item. Otherwise it goes to the last cursor, otherwise to the first item.
- When an item is removed, the cursor moves to the next item, otherwise to the previous one.
- Counts clamp at the ends of the list.
- `Escape` only clears a pending count.
- A held `Cmd+Shift+]` switches focus once.

**Pointer and visibility (T2)**
- Clicking the item already open changes nothing: its selection, caret and Vim mode stay, also with a child row selected.
- Back from an opened item goes to the node's parent in the notes, as for any entered node.
- Titles show on one line, line breaks read as spaces, and every item has a tooltip with its full title. A struck-through marked node is drawn struck through, as in Search (§2.5).
- Two marked nodes with the same title look the same in the pane; the owner acceptance round should note it.

**Keyboard focus (T3)**
- The empty pane takes no focus: the focus commands and menu items are disabled while the pane lists no items.
- `Enter` on the item already open returns focus to the tree with its mode, selection and caret.
- `/` opens Search from the pane in both editing modes; `:` opens the command panel with Vim editing.
- The bracket keys count by physical position, so they work on a Russian layout. Pane letters (`j`, `k`, `g`, `G`) follow the editor and read the typed character, so they need a Latin layout, as Vim keys in the tree do.
- A ring marks the cursor only while the pane has focus. `Tab` never moves focus into the pane.

**Gating and borrowed focus**
- Switching does nothing while a dialog, Search, the command panel or the image preview is open.
- The command panel opened from the pane acts on the tree's selection. Closing it returns focus to the pane.
- Hiding the pane while it has focus returns focus to the tree, including when it hides because the last mark was removed.

## Tasks

Budget: four working tasks and eight fix cycles (T1 3, T2 2, T3 2, T4 1), plus one closure task. Escalate after two failed attempts on the same blocker. Do not release between T1 and T2, because the sidebar is absent in between.

| Task | Scope and files | Acceptance and validation | Status |
| --- | --- | --- | --- |
| T1 | **Remove workspace tabs. Archive becomes a main-view state. Saved tabs are ignored.**<br><br>Application:<br>• Delete `src/application/workspace-tabs.ts`.<br>• In `editor-store.ts`, keep one place and one Back history, and keep the Archive view with its session place.<br>• `document-types.ts`, `document-serialization.ts`, `notes-archive/export-notes.ts`.<br><br>Renderer:<br>• `App.tsx`, `WorkspaceTabBar.tsx`, `use-workspace-tabs.ts`, `workspace-tab-keys.ts`, `workspace-tab-drag.ts`, `repeat-pacer.ts`, `GlobalSearchPopup.tsx`, `use-command-panel.ts`.<br><br>Electron and IPC:<br>• `shared/ipc.ts`, `application-menu.ts`, `renderer-state.ts`, `ipc-handlers.ts`, the preload, `command-registry.ts`.<br><br>Tests:<br>• Tab unit, browser, E2E and perf specs, including `workspace-tab-cadence` and `workspace-tab-repeat`.<br><br>Docs:<br>• §27 and every cross-reference, the architecture sections on tabs, the glossary, VIM_CONFORMANCE, ADR 0046. | • Old notes with tabs, including an active Archive tab, open at the saved place, and the next save has no `workspaceTabs`.<br>• Archive round trips and `dd`/`p` moves work across views.<br>• Undo from Archive follows §27.6.<br>• Search opens results in place.<br>• No tab UI or tab keys remain.<br><br>High Risk. | Done (one fix cycle: the notes row position saved while Archive is shown) |
| T2 | **Marks pane: list, pointer and visibility.**<br><br>• A pure marked-node list in document order, cached per document, in `src/application`.<br>• `MarksPane.tsx` reuses the column shell, the resizer (`SidebarResizer` in `sidebar-column.tsx`, kept unmounted by T1), the window drag area, the fades and `list-window.ts`.<br>• Visibility model and empty state.<br>• A click opens the node and focuses the tree.<br><br>Tests:<br>• Unit and component tests.<br>• E2E `@render` (light and dark, highlight, empty state), `@boundary` (menu, `Ctrl+Cmd+S`, auto-hide, restart) and `@input` (click).<br>• Perf: typing with 500 marked nodes.<br><br>Docs: §27, §20.5, §2.6–2.7, glossary.<br><br>Also remove the unused `.workspace-tab*` and `.tab-column-*` rules in `desktop-workspace.css` that T1 left for the restyle. | The pane matches decisions 2, 4 and 8. Baselines are inspected. The typing budget holds.<br><br>High Risk. | Done (one fix cycle: review findings on scrollbar presses, pane renders, the open item and deferral coverage, and the verifier's struck-through items) |
| T3 | **Pane keyboard focus.**<br><br>• Pure `marks-pane-keys.ts`.<br>• A focus-switch hook.<br>• Focus borrow and restore in `App.tsx`.<br>• Search and the command panel return focus to the pane.<br>• IPC commands and Window menu items `focus-next-pane` and `focus-previous-pane`.<br>• Command registry and naming rule.<br><br>Tests:<br>• Unit key tables and the hook test.<br>• E2E `@input`: switching both ways, `j`/`k`/`G`/`Enter`, `Escape` stays, `/` opens Search, keys do nothing while the pane is hidden.<br>• E2E `@boundary`: menu items and their enabled state.<br><br>Docs: §27, §20.2.30, the application menu, §20.14, VIM_CONFORMANCE. | Decisions 5–7 and 9 hold with Vim on and off.<br><br>High Risk. | Done (one fix cycle: review and verifier findings on Tab, the command panel's return to the pane, the pane memo, Search results from the pane, the first cursor and doc wording) |
| T4 | **Documentation sweep.**<br><br>• README.<br>• `docs/DEVELOPMENT.md`.<br>• `SECURITY.md`.<br>• Skill references.<br>• Report PD-018 to the owner as obsolete or to be restated. | No tab references remain outside history and ADRs.<br><br>Minimal Risk. | Done (README feature bullet; stale tab text in DEVELOPMENT, VIM_CONFORMANCE, the interaction architecture and the perceived-performance skill reference; PD-018 reported to the owner as obsolete: no tab commands remain, and the new pane focus items are disabled while an update save locks input) |

Next task: final owner acceptance (see Owner involvement).

## Owner involvement

There is one final acceptance round after T4. It covers:
- The real-keyboard check, on a Latin and a Russian layout:
  - `Cmd+Shift+[`/`]`, `Ctrl+Tab`, `Ctrl+Shift+Tab` and `Ctrl+Cmd+S`;
  - `j`/`k`, `{N}G`, `gg` and `Enter`;
  - arrows, `Home`/`End`, `/` and `Cmd+F` from the pane;
  - `Escape`.
- The Retina check of the pane in `npm run dev`, in light and dark.

Possible extra rounds: one after a rejection, and one if old saved notes need different handling. Focus-dependent Electron specs can fail while the owner is away from the Mac. Report them as blocked instead of retrying.

Working-task count: four, so final owner acceptance is required.
