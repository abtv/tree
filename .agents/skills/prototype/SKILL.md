---
name: prototype
description: Quickly try a requested Tree change for the owner to check in the running app before any tests, validation, or commit, then finish it through the normal development workflow once the owner accepts it. Use when the owner invokes prototype with a change to try, such as a new command, list, or UI adjustment.
---

# Prototype

Invoking this skill with a requested change is an explicit prototype request under [Agent Workflow Procedures §1, Prototyping](../../../docs/AGENT_WORKFLOW.md#prototyping). Follow Tree's root and applicable nested `AGENTS.md` instructions; this skill only fixes the prototype conditions so the owner does not have to repeat them. Communicate with the owner in the conversation language; keep repository text in English.

## Try stage

1. Read only the code and requirements needed to make the change. Ask first only when the change needs a material product, data, persistence, compatibility, or architecture decision, or when competing reasonable readings would produce different results. Otherwise choose the simplest reading and state it.
2. Make the smallest reversible change that lets the owner try the requested behavior. Do not write or update suite tests, run validation tiers, update requirements, or commit.
3. Before every report, try the change yourself in the built application. Drive the changed behavior and the paths it touches with a temporary spec `e2e/electron/_prototype-<task>.spec.ts` that follows `e2e/electron/AGENTS.md`, and run it with `npm run test:e2e -- <spec>`. Never stage it, and move it to `test-results/` when the prototype is accepted or abandoned. For a pixel-affecting change, inspect screenshots in every appearance; set the color scheme as the suite's appearance specs do. Fix what this finds. Do not hand the owner a check you can run yourself.
4. Report in a few lines: "ready to try", what changed, how to trigger it, what you checked in the application, and what you could not check, such as native window controls hidden in test windows. Do not present the prototype as validated or complete.
5. Iterate from the owner's feedback under the same conditions, including step 3. If the owner rejects the direction and asks to undo it, revert only the prototype's own changes and preserve unrelated work.

Approval words such as "I like it" or "looks good" do not end this stage. Only an explicit acceptance such as "accepted" ("принято") or a request to finish or commit starts the finish stage.

## Finish stage

After acceptance, complete the normal workflow for the accepted behavior, as procedure §1 requires:

* Update `docs/PRODUCT.md` and other owning documents under procedures §5 and §11.
* Add or update tests at the fastest reliable level under procedure §9, including inspected real-renderer screenshots for pixel-affecting changes. Inspect every changed screenshot yourself; do not hand that check to the owner.
* Run the required validation tier under procedure §10 and fix what fails.
* Review the whole diff, perform the HIG check and any required independent review or product verification under procedure §13.
* Commit under procedure §12 and send the short delivery report.

If the finish stage changes behavior the owner tried, for example to satisfy a requirement or a failing test, say what changed before committing.
