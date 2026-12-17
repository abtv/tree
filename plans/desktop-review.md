# Desktop review

The owner approved all three findings from the review of `97eee334`, `5122656a` and `b2801886` on 2026-12-17. Codex will fix them in order. No publication, history changes, data migration or new product choices are authorized. Each task is independent. No unresolved product decisions.

| Task | Scope and evidence | Tier | Status |
| --- | --- | --- | --- |
| R1 | Fit the image and reserved space to the available row width per [§17.1](../docs/product/images.md). Update that section, renderer styles, AttachmentPreview and attachment dimension tests. Check proportions, loading stability, wide layout and a real 320-point Electron window with the sidebar. | Moderate, layout only | Done |
| R2 | Keep line-number reflow from triggering a document save per [§2.1.1](../docs/product/tree-model.md). Check App, use-scroll-restoration, their tests and the Electron line-numbers spec. Confirm no save at the bottom and normal saving after user scrolling. | High, shared viewport persistence | In progress |
| R3 | Correct the keyword entry in generated notes for [desktop-only releases](../docs/decisions/0047-remove-the-browser-version.md). Test scripts/release-notes.mts and its test against the original entry and other notes. | Low, tooling | Planned |

Three working tasks. No owner-imposed recovery limit. Use bounded recovery under the project workflow. Next task is R2. Retain this plan for one closure step after acceptance.

## Owner involvement

Automate the narrow window, idle saves and release text. A free Mac is needed for R2 system tests before commit. No native input or rendering-scale changes. One final owner round to accept all three outcomes and confirm no review items remain.
