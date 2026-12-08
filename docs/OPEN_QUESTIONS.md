# Open Questions

> This document is non-normative. It records questions that are still open — product and technical alike — together with their evidence and the Product Owner's decisions. Nothing here is an implementation requirement. Only what the Product Owner approves and moves into `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, or an ADR may be planned or implemented.

## 1. Purpose and Ownership

This document holds the questions the project has not answered yet. Answered ones live elsewhere: settled product behavior in `docs/PRODUCT.md`, settled technical decisions in `docs/decisions/`. A question belongs here exactly while it is open.

It is not a prioritized backlog and implies no delivery commitment, estimate, or assignment. Work that is authorized and scheduled lives in [`../plans/README.md`](../plans/README.md) instead.

Each entry is tagged `Kind: product` or `Kind: technical`, with `PD-` and `TD-` identifiers. A product question asks what the product should do for the user; a technical one asks how the implementation should work, including durability, performance, and the agent-driven development process itself. The tag chooses where an accepted answer lands, not how seriously the question is taken.

The Product Owner decides whether a direction is accepted, rejected, or deferred — for technical questions as well as product ones, since a technical answer can constrain the product for a long time. Agents may investigate questions, challenge hypotheses, organize supplied evidence, identify conflicts with the standing commitments in `docs/PRODUCT.md` §1.1, and propose experiments. Agents must not invent the Product Owner's position or convert a conclusion here into a requirement.

Every claim should be labeled by its basis when that basis is not self-evident:

- **Repository fact:** directly supported by current code or documentation.
- **Product Owner statement:** stated by the Product Owner, with their meaning preserved.
- **Usage evidence:** an observed interaction or result, including its date and context.
- **External evidence:** information from outside the repository, with a dated source.
- **Agent inference:** analysis that has not been established as fact.

## 2. Statuses

- `Idea` — captured but not yet investigated.
- `Exploring` — the problem and competing explanations are being examined.
- `Experimenting` — an agreed experiment is collecting evidence.
- `Accepted` — the Product Owner accepts the direction, but has not thereby authorized implementation.
- `Rejected` — the Product Owner has decided not to pursue the direction based on current evidence.
- `Deferred` — no current decision or experiment is warranted.

Only the Product Owner may set `Accepted`, `Rejected`, or `Deferred`. Accepting a direction does not authorize implementation. When the Product Owner requests a specific behavior, update `docs/PRODUCT.md` and follow the planning and development workflow in `AGENTS.md`. Ordinary implementation plans do not need separate approval; ask the Product Owner about material choices that remain unresolved.

## 3. How a Question Moves

Capture the question without prescribing an answer. Say what would settle it before collecting evidence, and keep evidence separate from interpretation. Ask the Product Owner to decide, defer, or ask for more evidence. When a direction is accepted, propose the corresponding change to `docs/PRODUCT.md` or an ADR separately — acceptance is not authorization to implement.

Prefer ordinary use and reversible prototypes over production implementation. Changing product code for an experiment requires a separate Product Owner request and the workflow in `AGENTS.md`.

Some questions are answered by living with the behavior rather than by an experiment. When the Product Owner marks a `docs/PRODUCT.md` section exploratory (§1.2 there), the entry here records what to watch and cites that section, and the implemented behavior stays the source of truth for what the product currently does.

## 4. Entry Template

Three sections are required. Start with these and nothing else:

```md
## PD-NNN: Short question

Kind: product
Status: Idea

### Question

What is uncertain and why it matters, without assuming an answer.

### What we are watching

The use, measurement, or observation that would move this either way.

### What would settle it

The evidence or cheapest experiment that would change the decision, and what each outcome would mean.
```

Use `TD-NNN` and `Kind: technical` for a technical question.

Add a section only when it has content to hold: **Product Owner perspective** (their position, with disagreement preserved rather than resolved), **Counter-hypotheses and tradeoffs**, **Evidence** (dated, each item labeled with its basis per §1), and **Decision and rationale** (the Product Owner's only). An empty heading reading `Pending` carries no information; leave it out until it does.

Keep an entry short enough to re-read in a minute. A question that needs more than that is usually several questions.

## 5. Active Questions

## PD-002: Keyboard-only sibling reordering

Kind: product
Status: Exploring

### Observation

Repository fact: ordinary editing and navigation are keyboard-first, while sibling reordering requires mouse drag-and-drop.

### Hypothesis

Keyboard sibling-reordering commands would reduce interruptions for a touch typist without weakening the one-level-at-a-time interaction model.

### Counter-hypotheses and tradeoffs

- Reordering may happen too rarely to justify additional commands.
- Memorable, conflict-free shortcuts may be difficult to choose.
- The actual need may be moving notes between parents rather than reordering siblings.

### Experiment

During normal use, record every reordering attempt that requires leaving the keyboard, whether the desired move is within the current level or to another parent, and which command gesture felt natural at that moment.

### Decision criteria

Support requires repeated mouse transitions for sibling moves and a shortcut that remains memorable in use. A predominance of cross-parent moves would disconfirm sibling reordering as the main problem.

### Evidence

- 2026-09-21 — Product Owner statement: fast note-taking as a touch typist is important.
- 2026-10-04 — Product Owner request: "move nodes from one parent to another, it's not working now with drag and drop". This asked for cross-parent moves by mouse; the initiative was completed and its plan retired in `e7d392f`. Current behavior is specified in PRODUCT §11. This request did not authorize keyboard moves.
- 2026-09-21 — Repository fact: `docs/PRODUCT.md` defines drag-and-drop as the only sibling-reordering interaction.

## PD-009: How to improve Agenda

Kind: product
Status: Idea

### Question

Product Owner statement (2026-11-21): Agenda should be improved, but how is not yet known. Which Agenda problems in ordinary use are worth solving? Dates and date completion (PD-010) may be part of the answer.

### What we are watching

Moments in ordinary use when Agenda (§23) is slow, confusing or missing something, with what was being attempted.

### What would settle it

A list of concrete Agenda problems from use. Each becomes its own product change or question. Without such problems, Agenda stays as specified.

## PD-010: Dates and date completion

Kind: product
Status: Idea

### Question

Product Owner statement (2026-11-21): dates and date completion (§20.9–20.11, §23.2) are in question and need research, probably together with Agenda (PD-009). What does not work for the Product Owner is not yet recorded.

### What we are watching

Each time a typed, completed or displayed date in Tree or Agenda is unexpected or awkward, with what was intended.

### What would settle it

Research that compares the observed problems with the current date model, followed by a Product Owner choice: keep, change together with Agenda, or simplify.

## PD-014: Image to Text in the browser version

Kind: product
Status: Idea

### Question

Product Owner statement (2026-11-21): the browser version will need image text recognition for feature parity, later. Repository fact: Image to Text runs only on Apple Silicon macOS Electron (§15.1).

### What we are watching

Browser use with images whose text should be searchable.

### What would settle it

The Product Owner decides when to start. A browser recognition approach then needs research and an architecture decision, since it may add a dependency or a service.

## PD-015: Standard editing as fast as Vim mode

Kind: product
Status: Idea

### Question

Product Owner statement (2026-11-28): Vim mode is superior to standard editing. Later, standard editing needs simple shortcuts with one modifier key, so that it is as fast as Vim mode. Which commands need such shortcuts, and which keys are free in both the Electron and the browser versions?

Example from the same discussion: in an uncommitted prototype, Vim-mode Leader sequences open lists of marked and starred nodes, but `Cmd+M` and `Cmd+S` cannot do this in standard editing. Agent inference, unverified: `Cmd+M` minimizes the window in macOS browsers before the page receives it, and both keys conflict with the macOS conventions of `docs/PRODUCT.md` §1.3. The Product Owner rejected shortcuts that use both `Ctrl` and `Cmd` as hard to press.

### What we are watching

Commands used often in Vim mode through Leader sequences or single keys that need several steps or the command panel in standard editing.

### What would settle it

A list of those commands, and for each a single-modifier shortcut checked to be free in macOS, the Electron menu and the main browsers, or an accepted alternative such as a mode switch inside an open popup.

## PD-016: Leader commands started in character Visual mode

Kind: product
Status: Idea

### Question

Repository fact: §20.2.6 keeps character Visual mode for commands that neither replace the selection nor reach another node, and §20.2.32 applies that rule to Leader commands, so `<Leader>tk` returns to Normal mode while a list, Search, a mark or star toggle or `<Leader>e` keeps the selection. A keywords review (2026-11-29) recommended that every Leader command started in character Visual mode end it; the Product Owner approved its recommendations, but this one assumed the behavior was unspecified, so it was not implemented and the change was left for the Product Owner. Should Leader commands keep following §20.2.6, or should every Leader command end character Visual mode?

### What we are watching

Leader commands started from character Visual mode where keeping the selection afterwards helps, or where it has to be dismissed with `Escape`.

### What would settle it

The Product Owner's choice. Keeping the current rule needs no change. Agent inference: ending Visual mode for every Leader command would make Leader sequences differ from strikethrough, fold, Find and the command panel, which follow §20.2.6, unless §20.2.6 changes for all of them.

## PD-017: A colon after f, F, t, T or r in Vim Normal mode

Kind: product
Status: Idea

### Question

Repository fact: the `:` handler in `src/renderer/use-command-panel.ts` opens the command panel in Vim Normal mode without checking whether `f`, `F`, `t`, `T` or `r` awaits a character (`pending.awaiting` in `src/renderer/vim-command-state.ts`). No test covers that sequence. PRODUCT §20.2.28 says `:` opens the panel in Normal mode and that opening discards an unfinished command. In Vim, `f:` moves to the next colon and `r:` replaces a character with a colon. Agent inference, from reading only: `f:` opens the panel here. Should a command that awaits a character take `:` as Vim does?

### What we are watching

Notes with colons, such as times and labels, where `f:` or `r:` is the natural motion or edit.

### What would settle it

First, a focused test of `f:` in Normal mode confirms or refutes the inference. If it is confirmed, the Product Owner chooses: following Vim makes the awaited character take `:`, and §20.2.28 then names that exception. Keeping the current behavior records it as a Vim divergence in `docs/VIM_CONFORMANCE.md`.

## PD-018: Window menu tab commands while an update save locks input

Kind: product
Status: Idea

### Question

Repository fact, found in a review on 2026-12-08 and not reproduced:
- While an update save holds the renderer input lock, the native Window menu's tab commands stay enabled. `canPinTab` in `src/electron/main/application-menu.ts` does not read `updateApplying`.
- `runWorkspaceTabAction` does not check the lock, so a tab change from the menu may still run.
- Quit is not affected, because `confirmingQuit` disables the menu.

PRODUCT §26 does not say whether input stays closed while Tree prepares to restart. Should the menu's tab commands be unavailable then, as the keyboard shortcuts are?

### What we are watching

A tab change from the Window menu during Restart and Install.

### What would settle it

The Product Owner's choice. If tab commands should be unavailable, §26 then says so, and the menu state and the tab action both read the lock. Otherwise, the current behavior is recorded in §26.

## TD-006: Search reveals as a runtime overlay over expansion

Kind: technical
Status: Idea

### Question

Repository fact:
- Local search writes the Tree branches it opens into the real `ExpansionState`, and the Agenda days it opens into the notebook's collapsed days. `EditorSearch` in `src/application/editor-search.ts` remembers them in side sets (`opened`, `notebookDaysOpened`), so the store consults it in the runtime's before-install hook (`closeFoldsLeavingScope`), the save capture of Tree folds (`persistentExpansion`), and the manual fold commands (`manualFold`, `manualNotebookDay`).
- Five of the ten fixes to that file between 2026-11-12 and 2026-12-08 concern these folds: `4eafa7d2`, `609d3067`, `456dfd9f`, `6f30c181` and `bb516077`.
- The body of `609d3067` proposes keeping search reveals as a runtime overlay over expansion, as Agenda fold memory does.

Should search reveals move to such an overlay, so that saves and manual fold commands never see them?

### What we are watching

The next defect fix on search-opened folds, and any new consumer of expansion state that would need to consult the search owner.

### What would settle it

Product Owner statement (2026-12-08): do not build the overlay now; revisit it at the next fix on this theme or before a new consumer of expansion state. Agent inference: at that point, an estimate of the overlay's change to the runtime and the save capture, compared with the cost of one more consultation site, would decide it.
