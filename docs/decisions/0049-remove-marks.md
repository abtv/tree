# Remove Marks

Status: Accepted
Date: 2026-12-19

## Context

A mark was a per-node flag that drew the node's marker in teal ([ADR 0029](0029-marked-nodes-in-schema-version-6.md), `PRODUCT.md` §2.7). Agenda once listed marked nodes under Today, and later the sidebar's marks pane listed them. Both views are gone ([ADR 0040](0040-remove-agenda.md), [ADR 0048](0048-remove-the-sidebar.md)), so a mark only changed a color. A node could carry a star or a mark, not both. On 2026-12-19 the Product Owner decided to remove marks because they do not use them.

## Decision

* Marks leave the product: the `toggle-mark-node` command, Outline > Toggle Mark, the branch menu's Mark item, the teal marker, ring tint and heading dot, and the teal dot in Search results and in the command panel. Stars are unchanged. A saved command history drops `toggle-mark-node` as it drops any unknown name.
* Saves no longer write `marked`. Both validators accept any value in a saved `marked` field, and parsing builds nodes without it, so the next ordinary save omits it. Loading issues no migration write, and no schema version changes, as [ADR 0040](0040-remove-agenda.md) did for Agenda. Rejecting a malformed field that is about to be dropped could make the newest copy of the notes unloadable (`PRODUCT.md` §1.1).
* A node that an earlier build saved both starred and marked keeps its star and its starred expansion view. Earlier builds kept the mark in that case and dropped the star; with marks gone, the star is the only flag left to keep.
* Export and import copy the validated saved head without rebuilding nodes, so an archive made from notes saved before this change can still hold `marked` until those notes are saved again, as with the retired sidebar fields.
* The stronger teal that marked the current row stays as the focus outline and workspace accent color under a neutral name, with the same values in every appearance.

## Consequences

* `PRODUCT.md` §2.7 is retired. ADR 0029 is superseded. The exclusivity rule that [ADR 0027](0027-starred-nodes-in-schema-version-5.md) records no longer applies.
* Older builds that support the saved document format show every node unmarked (`PRODUCT.md` §16.1.3). A mark saved before this change is lost once the notes are saved again.
* Performance assessment (`PRODUCT.md` §22.1): the change adds no write, sync, timer or retained state. The parse walk loses one check per node, search results and command panel context carry one fewer flag, and an undo comparison checks one fewer field.
* Reversal would restore the removed code from Git history. Marks dropped by a save cannot be recovered from the saved notes.
