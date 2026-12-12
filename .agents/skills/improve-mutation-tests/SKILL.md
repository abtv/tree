---
name: improve-mutation-tests
description: Improve tests in a specified area by investigating surviving mutations. Start or resume only on explicit request.
---

# Improve mutation tests

Improve detection of real defects. This sweep authorizes test and necessary shared fixture edits within scope. **Do not stage, commit, change production code, lower thresholds, expand exclusions or change dependencies.** Keep these limits on continuation. An explicit request to save a validated subset applies only to that subset.

## Scope and time

Use the requested repository directory, module or file list. Resume a matching unfinished sweep with its existing counters. Without a target, resume the sole unfinished authorized sweep. If there is none or several, ask for the area before running mutations. Skip completed, superseded and deferred work. Follow the project's checkpoint convention, otherwise keep `checkpoint.md` under `.scratch/mutation-sweep/<area-key>/`. Read [resume and interruption](references/resume.md) when continuing or stopping.

Before starting, save the scope, starting Git state, eligible files from the mutation configuration and first action. Explain exclusions. Work on one file at a time. Unless the owner specifies other limits, use **six hours total, thirty minutes per file and the final thirty minutes for closeout**.

- Track active elapsed time with a clock. Count reading, editing, waiting, checks and reporting. Count shared validation once in the total. Validation of the current file also uses that file's time. Exclude time between sessions. Retries, compaction and continuation never reset the counters.
- Before starting a check, compare its likely duration to both remaining allowances. At the file limit stop its work, save partial results, mark it exhausted and continue elsewhere. At the start of the reserve stop file work and begin closeout. At the total limit stop and report. Use [interruption rules](references/resume.md) for running commands or exhausted budgets.

## Investigate each file

Compare the requirement, implementation and existing tests. Run `npm run test:mutation -- --mutate <file>` using [Tree's mutation configuration](../../../docs/DEVELOPMENT.md#12-testing-strategy). Keep runner settings. Use a separate `--incrementalFile` per scope and verify the file set and denominator. Record the scope, cache and report locations.

Classify surviving, uncovered and errored mutants. For a real gap, add the smallest observable assertion that would catch a meaningful failure. Consider boundaries, cancellation, retries, recovery, ownership and transition order. Explain equivalent mutants through control flow or permitted data. Avoid artificial inputs and syntax-specific assertions. Leave uncertainty explicit. Runner errors are unresolved.

Reproduce suspected production defects and record the trigger, expected and actual results, impact and proposed fix. Keep reproducers separate. Production fixes need their own authorization. Continue with independent files when an owner decision, missing capability or failed score blocks one area.

Run affected checks and repeat mutation testing for changed inputs. Report focused scores and nonzero exits. Only the full scope and defined shards have acceptance thresholds. For a low focused score check the affected shard under §12. Report an unfinished gate if the time left cannot cover it. A timeout alone cannot demonstrate an assertion caught a fault. Save progress after each validated batch and before changing files. Track each file's status, time spent, residual cases, owned edits and fixture dependencies, valid checks, blockers and next action. Continue while meaningful gaps remain within budget.

## Closeout

Review the accumulated diff and run outstanding required checks that fit. Report time used, stop reason, validated subsets, exhausted files, unresolved failures, remaining decisions and the next authorized action. Distinguish ordinary tests, mutation gates and required reviews. Leave the work uncommitted for review. Finish early when the queue is resolved or no useful independent work remains.
