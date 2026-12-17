# Desktop review

The owner approved all three findings from the review of `97eee334`, `5122656a` and `b2801886` on 2026-12-17. Codex implemented each fix separately. The scope excludes publication, history rewrites, data migration and new product choices.

| Task | Scope and evidence | Tier | Status |
| --- | --- | --- | --- |
| R1 | Fit the image and reserved space to the available row width per [§17.1](../docs/product/images.md). Update that section, renderer styles, AttachmentPreview and attachment dimension tests. Check proportions, loading stability, wide layout and a real 320-point Electron window with the sidebar. | Moderate, layout only | Done |
| R2 | Keep line-number reflow from triggering a document save per [§2.1.1](../docs/product/tree-model.md). Check App, use-scroll-restoration, their tests and the Electron line-numbers spec. Confirm no save at the bottom and normal saving after user scrolling. | High, shared viewport persistence | Done |
| R3 | Correct the keyword entry in generated notes for [desktop-only releases](../docs/decisions/0047-remove-the-browser-version.md). Test scripts/release-notes.mts and its test against the original entry and other notes. | Low, tooling | Done |

Status: Awaiting owner acceptance

All three working tasks are done. The project workflow governs recovery. Retain this plan for one closure step after acceptance.

## Owner involvement

The owner made the Mac available. System checks passed. No native input or rendering-scale changes. One final owner round remains. Confirm acceptance and that the review has no remaining tasks before retiring this plan.

## Delivered result

R1 and R2 landed in `38aedd06` and `4df7c90a`. The commit adding this section delivers R3. The image, loading space and error fit the available row width. Line-number reflow does not arm a document save. The release generator corrects the entry for `97eee334` only. No release was published.

Check the [compact picture](../e2e/electron/attachment-dimensions.spec.ts-snapshots/compact-picture-darwin.png) and the regression cases in `attachment-dimensions.spec.ts`, `line-numbers.spec.ts` and `release-notes.test.mts`. No unresolved product issues. The dependency audit reported moderate development-only findings. The production audit was clean.
