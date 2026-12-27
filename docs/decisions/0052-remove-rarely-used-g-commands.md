# Remove Rarely Used g Commands

Status: Accepted
Date: 2026-12-24

Commit `6b8653c0` clarified where the removed command ends. In `guu`, for example, `gu` does nothing and the final `u` is a new command. See [Product §20.2.27](../product/vim.md#20227-unsupported-keys-composition-and-selection-offsets).

## Context

A defect in `ge` from an attached image raised the question of whether the command is worth repairing. The Product Owner does not use it. They then reviewed every command behind the `g` prefix and on 2026-12-24 decided to keep only those they use. Each removed command had its own rules in node editors and in Archive, with operators, Visual modes, dot repeat and the read-only message. This continues [ADR 0051](0051-remove-replace-mode-gv-and-counts.md).

## Decision

These key sequences have no command, in notes and in Archive:

* `ge`, alone and after an operator;
* `gj` and `gk`; `j` and `k` already move by displayed line;
* `gp` and `gP`; `p` and `P` stay;
* the case operators `gu`, `gU` and `g~` with a motion or a text object, their line forms `guu`, `gUU` and `g~~`, and their aliases in character Visual mode; Normal `~` and Visual `u`, `U` and `~` stay;
* `gJ` in Normal and whole-node Visual mode. The store's join command, its transitions, its dot repeat and its error message leave with it. `Backspace` at the start of a node still merges two plain nodes (`PRODUCT.md` §8.3) through the same domain operation.

The key after `g` ends the pending command like any unknown continuation and changes nothing. A removed editing command shows no read-only message in Archive, because it is no longer a command there.

`gg` and `gd` stay.

Repairing `ge` was the alternative for that command. It was rejected because the owner prefers a smaller command set to a repaired command they do not use.

## Consequences

* A Vim user who types a removed sequence finds that nothing happens. These are recorded as divergences in [Vim conformance](../VIM_CONFORMANCE.md).
* Each removal landed in its own commit on 2026-12-24.
* No saved data, setting or document format changes.
* Performance assessment (`PRODUCT.md` §22.1): the change adds no write, sync, timer or retained state.
* Reversal would restore the removed code from Git history.
