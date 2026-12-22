# Remove Replace Mode, gv and Command Counts

Status: Accepted
Date: 2026-12-22

## Context

Three Vim features cost far more to develop and test than they return. Replace mode (`R`) kept typed text in a renderer buffer outside the document, so every interruption (quit, export, update, clipboard, Search, a click, a node drag) needed its own rule and tests. `gv` needed a memory of the last selection that had to stay valid through every edit and move. Counts multiplied the cases of almost every command and needed limits on repeated work. On 2026-12-22 the Product Owner decided to remove all three because they do not use them.

## Decision

* `R` has no command in Normal mode. `r{character}` stays, and `R` in whole-node Visual mode stays an alias of `c`.
* `gv` has no command. It ends the pending `g` like any unknown continuation.
* The digits `1` to `9` have no command in Normal and both Visual modes, in notes and in Archive. `0` always moves to the line start. A digit awaited by `f`, `F`, `t`, `T` or `r` stays that character.
* `J` and `K` keep moving ten steps, and `.` keeps the number of sibling nodes that the original command changed.
* The removal runs in three steps, tracked in [the initiative plan](../../plans/vim-simplification.md) until it closes.

An alternative was to keep the keys and drop only some of their tests. It was rejected because the state and its interruptions would stay without evidence that they work.

## Consequences

* All typed text is in the document as soon as it is typed. The store no longer asks the renderer to finish an edit before a save; it only ends the Insert recording that `.` would repeat.
* A Vim user who types `R`, `gv` or a count finds that nothing happens. These are recorded as divergences in [Vim conformance](../VIM_CONFORMANCE.md).
* No saved data, setting or document format changes.
* Performance assessment (`PRODUCT.md` §22.1): the change adds no write, sync, timer or retained state, and removes the draft, the selection memory and repeated edits.
* Reversal would restore the removed code from Git history.
