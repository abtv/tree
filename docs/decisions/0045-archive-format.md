# Protect Large Archives with Document Format 10

Status: Accepted
Date: 2026-12-13

[ADR 0046](0046-replace-workspace-tabs-with-panes.md) removes workspace tabs. An Archive tab no longer selects format 9, no save writes the `trash: true` marker, and readers ignore it. The choice of format by archived content below still stands.

## Context

Archive keeps complete branches until the user removes them or moves them back to notes. Format 9 readers reject an archive above the previous entry limit ([PRODUCT §16.1.3](../product/persistence.md#1613-stored-documents-and-recovery)). An older reader could mistake a larger format 9 file for damage and replace it with an earlier generation.

## Decision

Write format 10 when the archived root count exceeds the format 9 limit. Otherwise keep the existing choice of format 9 for archived content or the Archive tab and format 7 for ordinary notes. Preserve the `document.trash` forest and `trash: true` marker. Validate the count against the declared version on both read paths. Keep the existing recovery, attachment, history and export rules.

## Consequences

The existing newer-format guard protects a large archive from recovery by older readers. No migration write is needed. The next save after a cut can return to a lower format. Disk use and save work grow with archived content. Deletion copies the root list and shares unchanged branches. See [ARCHITECTURE §13.5.9](../architecture/persistence.md#1359-archive-in-schema-versions-9-and-10).
