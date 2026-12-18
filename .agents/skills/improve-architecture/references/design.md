# Design checks for a suspected cost

Select the question that could change the recommendation.

- **Coupled edits.** Trace a rule change from request to observable result. Which modules need to understand the same format, ordering or limit? Would moving that knowledge behind one small interface remove changes elsewhere? A forwarding layer may still isolate an unstable dependency.
- **Ownership.** Identify who writes a fact and who merely derives it. Look for parallel authoritative copies. [ADR 0014](../../../../docs/decisions/0014-single-owner-for-renderer-interaction-state.md) covers renderer interaction state only. Elsewhere demonstrate the coordination cost. For ambiguous terms, check the glossary's code names before inferring misplaced responsibility.
- **Dependency direction.** Inspect imports and calls. Can a business rule be exercised through its owner without React, the DOM, Electron or a browser? Check the domain, UI and infrastructure responsibilities in architecture §§3, 18 and 22.
- **Parallel implementations.** Compare renderer, main-process and worker paths for a change that had to be repeated. Separate shared semantics from deliberate platform differences. Prefer narrowing an existing boundary over introducing a new framework.
- **Contracts.** Trace sender, receiver, runtime validation, success, failure and cancellation. Look for duplicated definitions and assumptions about order or identity. Name the boundary test that could fail even when the types agree.
- **Resource costs.** Check writes and syncs, interactive CPU work and retained memory as documents and edit counts grow. Distinguish a structural estimate from a measured regression. Identify the smallest measurement that could disprove it.
