# Remove the Browser Version

Status: Accepted
Date: 2026-12-17

## Context

Tree had two products built from one renderer: the macOS desktop application and a browser version under `src/web/`. The browser version kept notes in IndexedDB, worked offline through a service worker, offered folder backup ([ADR 0023](0023-browser-folder-backup.md)) and was published to GitHub Pages with every release. It carried its own end-to-end suite, Safari and Chromium smoke tests, browser performance scenarios, a signed publication manifest and a hosting repository. On 2026-12-17 the Product Owner decided that Tree no longer needs the browser version.

## Decision

* Tree is a macOS desktop application only. The browser version leaves the product and this repository.
* The copy already published on GitHub Pages stays as it is. It is no longer built, tested, updated or described here.
* The repository removes `src/web/`, `e2e/web/`, `perf/web/`, the Safari and Electron performance comparisons, `scripts/web-release/`, `deployment/github-pages/`, the browser E2E workflow and configuration, Safari and Chromium smoke tests, the web build and preview scripts and the browser-menu screenshot tests.
* The Linux Docker test container moves from `scripts/web/` to `scripts/linux/`. It runs only the Electron smoke, Electron E2E and memory modes.
* A release reserves its version tag and publishes only the macOS application. It has no web publication, signed web manifest, `web-publication` environment or hosting repository. The release gate requires the check, audit, version, smoke, Electron and memory results.
* The notes archive stays a desktop feature ([ADR 0022](0022-notes-archive-format-and-worker.md), [ADR 0024](0024-desktop-notes-archive.md)). The desktop application still imports archives that the browser version exported.
* `PRODUCT.md` §1.4, §1.5, §24.1, §24.5, §24.6 and §24.7 are retired. §24 keeps the archive format and the export and import rules that the desktop application uses.
* The renderer drops the host branches that only the browser version selected: the non-desktop `App` layout with its docked `:` command prompt, the centered Search with group-path headings, the host options that disabled Float on Top, Vim, the sidebar and Archive, browser paste capture, the non-Apple shortcut profile (§1.5) and touch dragging of rows. The store keeps its `desktopWorkspace` service flag, because the read-only Archive outline store is built without it. On 2026-12-19 the Product Owner decided to remove the flag after the architecture review found that it always equaled `!readOnly` and that its unset default kept the browser behavior in most tests: every editable store is the notes workspace, and `readOnly` alone turns the workspace off ([architecture §7.8](../architecture/application.md#78-main-view-and-archive)).
* The Vitest browser component tier ([ADR 0033](0033-browser-component-test-tier.md)) remains. It tests renderer components in headless Chrome and is not the browser version.

## Consequences

* This decision supersedes ADR 0023.
* Users of the published browser copy keep their notes in that browser. They can move them to the desktop application with Export Notes… in that copy and Import Notes… on the desktop.
* CI, release and mutation testing lose the browser jobs and the `web` shard. The owner reruns `make setup` once to build the renamed Linux container image.
* Reversal would restore the removed code from Git history and reintroduce the publication trust chain and its review.
