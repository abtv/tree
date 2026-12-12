---
name: prototype
description: Try a reversible Tree change in the app for owner feedback. Use only on explicit invocation.
---

# Prototype

Follow [Tree's prototype rules](../../../docs/AGENT_WORKFLOW.md#prototyping). The owner must specify a change to try. Preserve existing work, user data and any deferred checks. Resolve material choices before crossing a product, data or architecture boundary.

## Try and iterate

Make the smallest reversible change that lets the owner try the behavior. Defer permanent tests, requirement changes, the validation tier and commits. Check the interaction yourself before handing it over, using isolated synthetic data. Choose the smallest check that can expose the failure.

- **Renderer behavior** such as focus, selection or typing without a native dependency can use a [browser component test](../../../docs/decisions/0033-browser-component-test-tier.md) with the real App and store. Follow [renderer instructions](../../../src/renderer/AGENTS.md). Run `npm run test:e2e:changed -- --quick src/renderer/_prototype-<task>.browser.test.tsx` for a temporary case.
- **Electron integration or visual results** require the built app. Follow [Electron instructions](../../../e2e/electron/AGENTS.md). Run `npm run test:e2e -- e2e/electron/_prototype-<task>.spec.ts` for a temporary case. For pixel changes inspect real renderer screenshots in each affected appearance. Hidden windows cannot establish native behavior that needs a visible window.
- Use an existing case when it exercises the requested interaction. Check the intended case actually ran. On feedback, repeat only affected checks and reuse still-valid evidence. Keep temporary tests out of Git and move them to `test-results/` when finished or abandoned.

Fix issues within scope. Say how to try the change, what worked and what remains unverified. Respect a request to postpone even the trial checks. Never describe the trial as a validated implementation. If asked to undo it, revert only your prototype changes.

## Finish only on request

Approval of the look, direction or prototype alone leaves the trial open. Start finalization only when the owner explicitly asks to finish, implement or commit it. Keep any separate review or no-commit condition.

Follow [the normal product workflow](../../../docs/AGENT_WORKFLOW.md#5-product-changes) for the accepted behavior, including requirements, permanent coverage, applicable validation, visual and platform checks, review and commit. Report any behavior that must change from what the owner tried before committing.
