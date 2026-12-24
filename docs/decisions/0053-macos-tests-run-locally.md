# Run macOS Functional Tests Locally

Status: Accepted
Date: 2026-12-25

## Context

Since November 2026 GitHub has lacked Apple Silicon runners. Jobs wait for a machine that never comes online and are often cancelled after about 15 minutes ([runner-images #15291](https://github.com/actions/runner-images/issues/15291)). Reports cover `macos-15`, `macos-26`, `macos-latest` and Intel labels, so another label does not avoid the shortage. A release needed about five macOS jobs, and the macOS smoke job delayed every push and pull request.

Release preparation already runs the same macOS suites on the Product Owner's Mac.

## Decision

* GitHub runs no macOS smoke, system or Electron E2E tests, including on a schedule. This supersedes the hosted shards of [ADR 0034](0034-macos-electron-e2e-shards.md).
* `npm run check:release` requires every local suite except mutation testing. `npm run prepare:release` refuses a version without that evidence.
* `npm run release`, which committed a version without tests, is removed.
* GitHub keeps macOS runners only for signing and for verifying the signed application before publication.
* The demo video and README screenshots are captured on Linux.

The Product Owner chose this on 2026-12-25. A weekly hosted macOS run was the alternative. It was rejected because it needs the same scarce machines. A self-hosted runner on the owner's Mac would expose that machine to pull requests of a public repository.

## Consequences

* A regression visible only on macOS can reach `main` and appear only at release preparation.
* GitHub cannot verify that the local checks ran. A version edited and committed by hand bypasses them.
* Signing and verification can still wait for a runner. The functional tests have passed by then.
* The published images use Linux system fonts for text outside the bundled JetBrains Mono, so they differ slightly from the macOS application.
* Reversal restores the hosted jobs from Git history. Reconsider when GitHub's macOS capacity recovers or when outside contributors need macOS results.
