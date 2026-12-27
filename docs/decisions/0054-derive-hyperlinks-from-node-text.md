# Derive Hyperlinks from Node Text

Status: Accepted
Date: 2026-12-25

In the implementation completed by commit `b581c305`, case commands pass text to `caseEdits`. They use the same hyperlink recognizer as `nodeLinks` and scan the text separately. See [Architecture §5](../architecture/domain-model.md#5-domain-model).

## Context

A node stored its hyperlinks as ranges of offsets into its text, each with a copy of the address. A range was valid only while the text it covered equalled that address, so it repeated what the text already said. Every path that changes text had to restate the offsets: native input through a comparison of the old and new strings, commands with one known range, disjoint edits ([ADR 0013](0013-position-based-multi-edit-text-changes.md)), paste with and without clipboard markup, split, join, the case commands and dot repeat. The answer depended on the path. The same text could hold a hyperlink in one node and none in another, and each new command needed its own range handling; the dot repeat of `o` lost its hyperlink that way.

`PRODUCT.md` §13 already defined a typed or pasted hyperlink as a whitespace-delimited word that is a valid HTTP(S) URL. On 2026-12-25 the Product Owner decided to make that rule the only one, to make the feature cheaper to change.

## Decision

* A node's hyperlinks are computed from its text: every whitespace-delimited word that is a valid HTTP(S) URL, with the word as its address. `nodeLinks` in `src/domain/document-links.ts` computes them and keeps the result per node object in a `WeakMap`. Nodes are immutable, so a result cannot go stale, and it is released with its node.
* The editor, Archive, Vim Normal `Enter`, the case commands and the copy and cut payload read `nodeLinks`.
* Paste ignores hyperlink markup in the clipboard, because the pasted text decides. The main process stops reading clipboard HTML. Copy and cut keep writing it.
* A node stores no ranges. A saved `links` field is ignored whatever it holds, and the next ordinary save omits it. Loading issues no migration write and no schema version changes, as for the retired marks ([ADR 0049](0049-remove-marks.md)).
* The save trigger for an inserted hyperlink (`PRODUCT.md` §16.1.1) is computed from the text before and after an edit.

The decision lands in three commits: reading `nodeLinks`, then removing the clipboard reader, then removing the stored ranges.

A derived field that one node constructor fills was rejected. It would have to be stripped before every save, recognized for the whole document at load and kept in every history snapshot, and every place that builds a node would have to use the constructor. A function over the text cannot disagree with the text.

## Consequences

* An address joined to other characters follows the rule as a whole word: `(https://example.com)` is plain text, `https://example.com.` includes the final dot, and two addresses with nothing between them form one hyperlink. Before, the answer depended on how the text had been entered.
* A separate address that was plain text, in notes saved earlier too, is a hyperlink.
* A hyperlink appears when a native composition ends, not at the first edit after it.
* An earlier release shows an address saved by this one as plain text until that text is edited (`PRODUCT.md` §16.1.3). A range inside joined text is lost with the next save, and an earlier release does not restore it. Note text never changes.
* A file whose `links` field is malformed, or names an address that is not HTTP(S), opens instead of being rejected. An address reaches the page only from text that passes `isHttpUrl`, and the main process still checks every address it opens.
* [ADR 0013](0013-position-based-multi-edit-text-changes.md) keeps its disjoint edits as one undoable change. Its remapping of range offsets has nothing left to remap.
* Performance assessment (`PRODUCT.md` §22.1): no write, sync or timer is added, and saves get smaller. A keystroke scans the edited node's text once, where it validated every stored range of that node before. A render scans only mounted rows, once per node object. Nothing scales with the document. The typing guard for a long row with many hyperlinks, `perf/electron/rich-typing.spec.ts`, stays within its budget.
* Reversal would add the field and its range handling back from Git history. Ranges dropped by a save cannot be recovered from the saved notes.
