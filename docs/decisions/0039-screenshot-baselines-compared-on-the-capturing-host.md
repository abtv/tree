# Screenshot Baselines Compared on the Capturing Host

Status: Accepted
Date: 2026-12-08

## Context

Electron E2E screenshot baselines are captured on the Product Owner's Mac. The hosted macOS E2E job runs on a `macos-15` runner. Both use the same Chromium, the bundled JetBrains Mono font and the canonical rendering scale of [ADR 0019](0019-canonical-e2e-rendering-scale.md), so layout matches. Glyph edges do not: Chromium rasterizes text through the system text stack, and the two hosts produce different antialiased pixels. Whether the macOS release or the runner's virtual GPU causes the difference was not separated.

Commit `21e05154` (2026-12-04) kept the hosted comparison by adding a second baseline, `-macos15-darwin.png`, for each affected assertion. Only the hosted runner can produce that file. Each interface change that touched an affected state therefore updated the local baseline, left the companion stale and failed the hosted run; commits `ba21c996` and `83de1d16` restored companions after such failures. By 2026-12-08, 47 of the 277 macOS baselines had a companion.

## Decision

Compare screenshot baselines only on the host that captured them. The hosted macOS E2E job runs with Playwright's `--ignore-snapshots`, so every case still runs and keeps its functional, geometry and style assertions, without `toHaveScreenshot` and `toMatchSnapshot` comparisons. The companion baselines and their selection helper are removed. The Product Owner chose this on 2026-12-08.

Alternatives considered:

- Move the hosted job to a newer macOS runner. It may not remove a difference caused by the virtual GPU, and the mismatch returns with the next local macOS upgrade.
- Let CI regenerate the companions. Two baseline sets remain, and every interface change costs an extra macOS run and a second inspection.
- Compare with a tolerance on CI. A tolerance wide enough for glyph edges also hides the one-pixel shifts these baselines exist to detect.
- Capture screenshots in the Linux container locally and in CI. Both sides would match, but Linux text rendering is not what a macOS user sees, and all baselines would need recapturing through Docker.
- Use the owner's Mac as a self-hosted runner. It requires that machine to be available and exposes it to the repository's workflow runs.

Since [ADR 0053](0053-macos-tests-run-locally.md) no hosted macOS E2E job exists; the local comparison rule stands.

## Consequences

One baseline set exists, and the hosted run no longer fails on rasterization differences.

Hosted CI no longer detects a pixel regression. Local runs do: the affected specs for a contained change, and the full local suite for High Risk changes, which includes every dependency update. A pixel regression outside the locally exercised specs stays undetected until the next full local run.

Reconsider this decision when contributors who cannot run the local macOS suite change rendering, or when dependency updates are to be merged without a local run. The Linux-container alternative then provides a hosted comparison.
