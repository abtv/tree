# Two macOS Shards for Electron E2E

Status: Superseded by ADR 0053
Date: 2026-12-01

## Context

On December 1, GitHub cancelled one of four macOS jobs after 15 minutes waiting for a hosted runner. The other three jobs passed. [Release run](https://github.com/abtv/tree/actions/runs/46745367212)

On November 30, all four machines started within three seconds. Their Electron test steps totaled 18 minutes 26 seconds. Running that workload on one machine would likely exceed the 12-minute job limit. [Successful four-shard run](https://github.com/abtv/tree/actions/runs/46374251388)

## Decision

Run the macOS Electron E2E suite in two Playwright shards of three workers each. This resolves TD-005.

The initial limit was 12 minutes per job. On December 6, the second macOS shard reached that limit before finishing. Increase the macOS limit to 20 minutes so setup, slower hosts, and retries have room without requesting more runners. Keep the Linux limit at 12 minutes. [Timed-out run](https://github.com/abtv/tree/actions/runs/47663340502/job/146125809224)

## Consequences

Each run requests two macOS machines and performs setup and build twice. Each machine runs a larger share of the tests. The slower shard's duration in hosted CI will show how much time remains for retries.
