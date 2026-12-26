# Product Requirements

This document is the index of the product requirements. It holds no requirement text. The requirements are in the files under `docs/product/`, which state what the product does.

## Citation Convention

`PRODUCT.md §N` is the stable identifier of a requirement section. A section is its number together with all its numbered subsections, wherever they are stored. A section number never changes and is never reused. A new section takes the next free number under its parent. A heading title may change; the number is the identifier. A phrase such as "in this section" therefore names the whole numbered section, in whatever files its subsections are stored.

Tests cite a section with `// @requirement PRODUCT.md §N`. `PRODUCT.md` in that marker names the specification, not one file.

## Section Map

Each section number is listed once, with the file that holds its heading.

| Sections | File |
| --- | --- |
| 1, 1.1, 1.2, 1.3 | [overview.md](product/overview.md) |
| 2, 2.1, 2.1.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.8, 3, 18, 19 | [tree-model.md](product/tree-model.md) |
| 4, 4.1, 4.2, 4.3, 5, 5.1, 6, 6.1, 7, 7.1, 8, 8.1, 8.2, 8.3, 10, 11 | [editing.md](product/editing.md) |
| 12, 13, 13.1, 13.2, 14 | [clipboard-and-paste.md](product/clipboard-and-paste.md) |
| 15, 15.1, 17, 17.1 | [images.md](product/images.md) |
| 16, 16.1, 16.1.1, 16.1.2, 16.1.3, 16.1.4, 16.2 | [persistence.md](product/persistence.md) |
| 9, 9.1, 9.2, 9.3, 9.4, 21, 26 | [application.md](product/application.md) |
| 20, 20.1, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.15 | [interaction.md](product/interaction.md) |
| 20.2, 20.2.1, 20.2.2, 20.2.3, 20.2.4, 20.2.5, 20.2.6, 20.2.8, 20.2.9, 20.2.10, 20.2.11, 20.2.12, 20.2.13, 20.2.15, 20.2.16, 20.2.17, 20.2.19, 20.2.20, 20.2.21, 20.2.22, 20.2.23, 20.2.24, 20.2.27, 20.2.33 | [vim.md](product/vim.md) |
| 20.2.7, 20.2.28, 20.2.29, 20.2.30 | [command-panel.md](product/command-panel.md) |
| 20.2.26, 20.14, 20.14.2, 20.14.3, 20.14.5, 20.14.7 | [search.md](product/search.md) |
| 20.12 | [completion.md](product/completion.md) |
| 22, 22.1, 22.2 | [non-functional.md](product/non-functional.md) |
| 24, 24.2, 24.3, 24.4, 25, 25.1, 25.2, 25.3, 25.4 | [desktop-data.md](product/desktop-data.md) |
| 27, 27.6, 27.6.1 | [Workspace and Archive](product/workspace.md) |

## Retired Numbers

A number whose content leaves the specification is listed here with the document that now owns the content, or with the record of its removal.

| Number | Now owned by |
| --- | --- |
| 15.2 | Removed. Summarize left the product; see [ADR 0031](decisions/0031-remove-on-device-summarization.md). |
| 20.14.1 | Removed. Recent nodes and their saved history left the product (2026-11-22); see §20.14.5 for the initial results. |
| 20.13 | Removed. `#` tags, `@` people and `&` events left the product (2026-11-29), with their highlighting, completion, typed lowercasing and search terms; keywords were removed later (§20.16). Existing marker text stays ordinary text. |
| 20.14.4 | Removed with §20.13: global Search has no marker suggestions, and `#`, `@` and `&` terms match literal text (§20.14.3). |
| 20.14.6 | Removed. The separate starred list is part of Global Search (§20.14.5). |
| 20.2.18 | Removed. The Vim-surround commands `ys`, `yss`, `ds`, `cs` and character Visual `S` left the product (2026-12-01); §20.2.27 states how those keys now behave. |
| 20.2.14 | Removed. The join command `gJ` left the product (2026-12-24) in Normal and whole-node Visual mode, with its dot repeat and its error for two attached nodes; see [ADR 0052](decisions/0052-remove-rarely-used-g-commands.md). §20.2.27 states how the keys now behave, and §8.3 keeps the `Backspace` join. |
| 20.2.25 | Removed. Restoring a Visual selection with `gv` left the product (2026-12-22); see [ADR 0051](decisions/0051-remove-replace-mode-gv-and-counts.md). §20.2.27 states how unsupported keys behave. |
| 23, 23.1, 23.3–23.15 | Removed. Agenda left the product (2026-12-09), with its week view, day notes, Search destination, `show-agenda` and `show-tree` commands, `<Leader>p` and browser menu items; see [ADR 0040](decisions/0040-remove-agenda.md). §16 states how a document saved with Agenda notes opens. |
| 23.2 | Removed. Day membership left with §23 and date recognition with §20.11. |
| 20.16.2, 20.16.3, 20.16.4 | Removed. Keyword recognition and its bold and underlined presentation, keyword rows in Search, the keyword view and `Cmd+click` on an occurrence left the product (2026-12-10); see [ADR 0041](decisions/0041-reduce-keywords-to-completion.md). The remaining keyword controls left with §20.16. |
| 20.2.32 | Removed. Vim Leader sequences (`Space` followed by keys), the read-only Leader reference (`<Leader>hh`) and the desktop `Cmd+T` Search shortcut left the product (2026-12-11); see [ADR 0043](decisions/0043-remove-vim-leader-and-help.md). The same actions remain in the command panel, the menus and their shortcuts, and `Space` acts as `l` (§20.2.33). |
| 20.2.31 | Removed. Local search left the product (2026-12-15) with its Find panel, Vim `/query` line, match highlighting and counts, `n`/`N`, `Cmd+G`/`Cmd+Shift+G`, the Find commands and the folds a search opened. Search (§20.14) is the only search: `Cmd+F` and Vim Normal `/` open it. §20.2.26 keeps the local Vim register. |
| 27.1, 27.2, 27.3, 27.5 | Removed. Workspace tabs left the product (2026-12-16) with opening, closing, choosing and dragging tabs, per-tab places, the fixed `Top level` row, starred and marked tab groups, Close Tab, Show Next Tab and Show Previous Tab; see [ADR 0046](decisions/0046-replace-workspace-tabs-with-panes.md). §27 states how those keys now behave and §16.1 how notes saved with tabs open. |
| 1.4.1 | Removed with §1.4. Automatic browser publication left with the browser version (2026-12-17); see [ADR 0047](decisions/0047-remove-the-browser-version.md). [macOS releases](releasing.md) owns release identity, tag reservation and retries. |
| 20.9, 20.9.1–20.9.3, 20.10, 20.11 | Removed. Dates and natural language are ordinary note text. §20.12 owns emoji suggestions and popup behavior. |
| 20.16, 20.16.1, 20.16.5 | Removed. Tree no longer marks or suggests keywords. §16 covers older documents. |
| 1.4, 24.1, 24.5, 24.6, 24.7 | Removed. The browser version left the product (2026-12-17) with its static hosting, browser menu, device editing policy, browser storage, installation and storage protection, folder backup, Restore from Folder, offline access and app updates; see [ADR 0047](decisions/0047-remove-the-browser-version.md). §24 keeps the notes archive, and the desktop application still imports archives that the browser version exported. |
| 1.5 | Removed with the browser version (2026-12-17): no host selected the Ctrl keyboard modifiers outside Apple platforms. Cmd is the primary modifier everywhere (§1.3); see [ADR 0047](decisions/0047-remove-the-browser-version.md). |
| 27.4 | Removed. The sidebar left the product (2026-12-19) with its marks pane, width, hidden choice and sidebar button, View > Hide Sidebar, Window > Focus Next Pane and Focus Previous Pane, the `toggle-sidebar`, `focus-next-pane` and `focus-previous-pane` commands and their shortcuts; see [ADR 0048](decisions/0048-remove-the-sidebar.md). §27 states how those keys now behave and §16.1 how notes saved with the sidebar's width or hidden choice open. |
| 2.7 | Removed. Marks left the product (2026-12-19) with their teal markers, ring tint, heading dot and Search dot, the `toggle-mark-node` command, Outline > Toggle Mark and the branch menu's Mark item; see [ADR 0049](decisions/0049-remove-marks.md). §2.6 states how notes saved with marks open, and a node that was both starred and marked keeps its star. |
| 28, 28.1, 28.2, 28.3, 28.4, 28.5 | Removed. Claude answers, available only in a development run, left the product (2026-12-19) with `Cmd+P` to ask and `Cmd+Option+P` to cancel, the Tree menu's Claude Answers (Experimental) and Claude Tool Access items, the tool-access dialog and the request status; see [ADR 0050](decisions/0050-remove-claude-answers.md). Neither shortcut runs an application command. The usual emoji dismissal rules still apply (§20.12). |
