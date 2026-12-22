# Remove Vim Leader and Vim Help

Status: Accepted
Date: 2026-12-11

The outline called Trash below is now [Archive](../product/workspace.md#276-archive). [ADR 0044](0044-deleted-nodes-outline.md) describes its read-only text and branch cut command. Commit `a5008be2` (2026-12-16) made `Cmd+F` open Search and removed `Cmd+;`. See [Search](../product/search.md#2014-search).

## Context

Vim editing used `Space` as a Leader key (`PRODUCT.md` §20.2.32, now retired). About a dozen sequences repeated commands that already had a menu item, a shortcut or a command-panel entry: Search, go to the root, mark, star, keyword, fold, quit, About, export, import, Float on Top and an Appearance cycle. `<Leader>hh` opened Vim Help, a read-only outline that listed those sequences. On desktop `Cmd+T` opened Global Search, the same as `Cmd+;`.

Leader added a state machine with a timeout to the shared Vim command state (`vim-command-state.ts`), a window-capture key listener that suppressed repeats of consumed keys (`vim-leader-keys.ts`), a routing step in `App.tsx` before every node editor and read-only row, and a separate entry path into the command panel for file commands. Vim Help added its own view state to `App.tsx` and blocked tab actions, Find and the command panel while it was open. `Space` also diverged from Vim, where it moves right as `l` does (`docs/VIM_CONFORMANCE.md`).

On 2026-12-11 the Product Owner decided: "I don't need leader, let's remove it and it's logic. let's also remove vim help." They added: "Let's remove cmd-t too", and, on a replacement for `<Leader>r`: "I don't need to go to the root - I will use just cmd-, or ctrl-o in vim." The removal also settled PD-016 ("Leader commands started in character Visual mode"), formerly in `docs/OPEN_QUESTIONS.md`.

## Decision

Remove the Leader sequences, Vim Help and the desktop `Cmd+T` shortcut. `PRODUCT.md` §20.2.32 is retired. No command replaces them: each action remains in the command panel, the menus and their shortcuts.

* `Space` in Vim Normal and character Visual mode acts as `l`, as in unconfigured Vim (`PRODUCT.md` §20.2.33). A command awaiting a character, such as `f` or `r`, still takes a space as that character. In the read-only rows of Trash, `Space` does nothing.
* `Cmd+T` does nothing on desktop; `Cmd+;` opens Global Search. In the browser the key keeps the browser's meaning, as before.
* The read-only outline component and its key handling remain, because Trash (`PRODUCT.md` §27.6) uses them. `vim-help-navigation.ts` becomes `read-only-outline-navigation.ts`, and the `vim-help-*` classes and the `data-help-node` attribute become `read-only-*` and `data-read-only-node`.

Alternatives that were not chosen: keeping Leader with sequences that match the shortcuts of standard editing, discussed before the Product Owner chose removal; and a `show-root` command to replace `<Leader>r`, which the Product Owner declined in favor of `Cmd+,` and `Ctrl+O`.

## Consequences

Vim users run these actions from the command panel (`Cmd+Shift+P` or `:`) or their shortcuts. Muscle memory for `Space` sequences now moves the caret right instead.

The shared Vim command state no longer holds a Leader prefix or deadline. One window-capture key listener and the Leader branch of the `App.tsx` key routing are gone. Trash is now the model of a read-only presentation that [ADR 0042](0042-additional-presentations-stay-outside-the-editor-snapshot.md) names.

Performance assessment (`PRODUCT.md` §22.1): the change adds no write, sync, timer or retained state. It removes a per-key listener, a two-second deadline check on each key in Normal mode, and the retained record of consumed key presses.
