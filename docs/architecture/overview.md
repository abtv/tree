# Architecture Overview

## 1. Purpose

The architecture description, which `docs/ARCHITECTURE.md` indexes, states the technical architecture of the application, the responsibilities of its major parts, and the boundaries between them.

The architecture should make the application easy to evolve over a long period of agent-driven development.

The architecture should remain as simple as possible while providing clear boundaries between:

* product/business logic;
* application orchestration;
* user interface;
* platform-specific functionality;
* persistence and filesystem access.

---

## 2. Technology Stack

The application uses:

* Electron for the desktop application shell and operating-system integration;
* React for the user interface;
* TypeScript as the programming language;
* a Swift helper using Apple Vision for macOS image recognition (ADR 0025);
* Vite for the frontend development and build tooling.

Do not change the core technology stack without explicit Product Owner approval.

### 2.1 Platform Entry Points

Platform entry points live in `src/electron/main/` and `src/electron/preload/`. Shared domain, application, renderer, contracts and infrastructure are directly under `src/`. The Linux Docker test container that runs Electron smoke, E2E and memory tests lives in `scripts/linux/`.

### 2.3 Validation and Release Pipeline

The validation workflow's jobs and release gate are listed under
[GitHub Actions](../DEVELOPMENT_REFERENCE.md#github-actions). Its successful
main run dispatches demo publication and, for an eligible commit, the macOS
release. Dispatch consumers authenticate the exact successful validation run and
attempt through GitHub (`scripts/github-api.mts`). `scripts/publication.mts`
owns the release gate, the dispatch and the reservation of an immutable version
tag, which `release-new-app-version.yml` performs before it calls the macOS
release workflow. Tag eligibility and recovery after main advances follow
[macOS releases](../releasing.md#create-a-release).

---

## 3. Architectural Layers

The application is organized conceptually into the following layers:

```text id="9j5t2a"
┌─────────────────────────────┐
│           UI                │
│          React              │
└──────────────┬──────────────┘
               │
               ▼
┌─────────────────────────────┐
│      Application Layer      │
│ Commands, navigation, undo  │
└──────────────┬──────────────┘
               │
               ▼
┌─────────────────────────────┐
│         Domain              │
│ Trees and tree operations   │
└─────────────────────────────┘

┌─────────────────────────────┐
│       Infrastructure        │
│ Persistence / Clipboard /   │
│ Attachments / Electron APIs │
└─────────────────────────────┘
```

These are logical boundaries.

Arrows show dependency direction. Infrastructure implements application/domain
interfaces; the domain does not depend on infrastructure implementations (§18).

They do not require a separate npm package or process for every layer.

---

## 12. Infrastructure Layer

Infrastructure contains access to external systems and platform-specific APIs.

Examples include:

```text id="g7xj9s"
Persistence
Clipboard
Attachments
Electron integration
Filesystem
```

Infrastructure code must not contain core product rules that belong in the domain.

Infrastructure should expose narrow interfaces to the application/domain where appropriate.

---

## 18. Dependency Direction

Dependencies should generally point toward the domain:

```text id="b7g5os"
UI
 ↓
Application
 ↓
Domain

Infrastructure → Application / Domain interfaces
```

The domain must remain at the center of the application.

The domain must not depend on infrastructure implementations.

For example:

```text id="4p0xqz"
Domain → Persistence
```

is not allowed.

Instead:

```text id="f6t0x4"
Application → Persistence interface
                         ↑
                         │
                Persistence implementation
```

---

## 19. React Rules

React components must not become the location for business rules.

Avoid:

* large components containing tree manipulation;
* duplicated domain logic in event handlers;
* direct filesystem access from components;
* direct Electron API usage throughout the component tree;
* global mutable state that bypasses the application/domain layer.

Components should primarily:

1. display state;
2. capture user input;
3. dispatch commands;
4. display resulting state.

---

## 20. Architectural Simplicity

The architecture should not be over-engineered.

Do not introduce:

* unnecessary design patterns;
* unnecessary abstractions;
* unnecessary dependency injection frameworks;
* unnecessary state-management libraries;
* unnecessary service layers;
* unnecessary microservices or processes.

An abstraction is justified when it provides a clear boundary, improves testability, isolates platform-specific behavior, or prevents meaningful architectural coupling.

---

## 21. Module Structure

The source tree has one directory per layer or process. Most modules sit directly in their layer directory; subdirectories exist only where listed:

```text id="0q0fvr"
src/
├── domain/
├── application/
│   ├── notes-archive/
│   └── test/
├── infrastructure/
│   ├── archive/
│   ├── main/
│   │   └── notes-archive/
│   └── renderer/
├── renderer/
│   ├── assets/
│   │   └── fonts/
│   └── test/
├── electron/
│   ├── main/
│   ├── native/
│   └── preload/
├── shared/
│   └── test/
└── test/
```

`test/` directories under `src/`, `src/application/`, `src/renderer/` and `src/shared/` hold shared test support. Add a subdirectory when a group of modules needs its own boundary, not in advance.

The domain isolates shared document types, hyperlink normalization, the derived node index, attachment accounting, tree operations, and persisted-state parsing in `document-types.ts`, `document-links.ts`, `document-index.ts`, `document-attachments.ts`, `document-operations.ts`, and `document-serialization.ts`. `document.ts` is the public domain entry point and re-exports the domain API from those modules.

`document-links.ts` chooses how to preserve links according to the edit information available. `reconcileLinkTextEdit` compares the old and new text when a caller observes only the resulting string, as with a native `contenteditable` mutation. `replaceLinkedText` applies a replacement at a known range. `replaceLinkedTextRanges` remaps link offsets for ordered, disjoint edits at known positions. `EditorStore.replaceTextRanges` applies a set of edits in one history entry. For a Vim repeat it uses `replayLinkedTextSplices` to preserve each original edit's hyperlink behavior (§21.1.6). See ADR [0013](../decisions/0013-position-based-multi-edit-text-changes.md).

These functions maintain the stored ranges only. The editor, Archive, Vim Normal `Enter`, the case commands and the copy and cut payload read `nodeLinks`, which computes a node's hyperlinks from its text (§5, ADR [0054](../decisions/0054-derive-hyperlinks-from-node-text.md)).

The application layer isolates the editor store's shared types, pure content-change helpers, whole-node Visual transitions, runtime snapshot and focus bookkeeping, text-session boundary state, the pure undo/redo change-site comparison, and save scheduling and watermark accounting in `editor-store-types.ts`, `editor-content-changes.ts`, `editor-node-visual-transitions.ts`, `editor-runtime-state.ts`, `editor-text-session.ts`, `editor-undo-focus.ts`, and `editor-save-scheduler.ts`. `editor-store.ts` is the public application entry point: it assembles those collaborators, coordinates command side effects, and re-exports the public API.

§21.1 lists the renderer modules that isolate DOM, caret and Vim behavior.

Do not create empty architectural layers solely to match this diagram.

---

## 22. Architectural Invariants

The following rules should remain true unless the architecture is explicitly changed:

1. Product/business rules do not live in React components.
2. Domain logic does not depend on React, DOM, or Electron.
3. The persistent document does not depend on UI implementation details.
4. Electron-specific APIs do not leak into the domain.
5. Attachments are not embedded as base64 data in the document JSON.
6. Node IDs remain stable.
7. Parent relationships are derived from each tree. Root nodes have no parent node.
8. Navigation history is separate from the persistent document structure.
9. Undo/redo is separate from persistent document state.
10. Major architectural changes require explicit approval.

---

## 23. Architectural Changes

Architecture is allowed to evolve.

When a proposed change affects:

* technology stack;
* domain model;
* persistence model;
* process boundaries;
* dependency direction;
* major module boundaries;

the change must be proposed and approved before implementation.

Significant architectural decisions should be recorded as ADRs in:

```text id="v5v0qk"
docs/decisions/
```

Each ADR should explain:

* the problem;
* the considered alternatives;
* the chosen solution;
* the reasoning;
* the consequences.

Architecture documentation should be updated when the implementation changes materially.
