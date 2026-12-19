# Remove Claude Answers

Status: Accepted
Date: 2026-12-19

## Context

Claude answers sent a node's text to the installed Claude Code CLI on `Cmd+P` and inserted the answer below the node ([ADR 0036](0036-claude-code-answers-through-the-local-cli.md), [ADR 0037](0037-fixed-allow-list-for-claude-answers.md), `PRODUCT.md` §28). The feature was experimental and existed only in an unpackaged development run (`npm run dev`); packaged builds never offered it. On 2026-12-19 the Product Owner decided to remove it because they do not use it.

## Decision

* Claude answers leave the product: the Tree menu's Claude Answers (Experimental) checkbox and Claude Tool Access item, the tool-access dialog, `Cmd+P` to ask, `Cmd+Option+P` to cancel, the request status and notices in the status bar, the main-process runner of the Claude Code CLI and its IPC channels and events.
* Tree binds no application command to `Cmd+P` or `Cmd+Option+P`, as in packaged builds before. Focused controls still handle Command shortcuts, including dismissal of emoji suggestions (`PRODUCT.md` §20.12). The renderer no longer cancels `Cmd+P` at the application root. That guard against the browser's Print dialog came with the feature, and Electron binds no print command to the shortcut without a menu item.
* The development-only parts that existed for the feature go with it: the `__TREE_DEVELOPMENT__` build constant, the Vim interruption that committed a session for a text read, the owner-run check `npm run verify:claude-answers` and its denials in both coding tools, the agent-process guard and fake CLI of the test suites, and the development main process of the E2E fixtures.
* A development profile keeps `agent-enabled.json` and the `agent/` working directory if an earlier run created them. Tree no longer reads or writes either, and removing user data on an upgrade is outside this change.

## Consequences

* `PRODUCT.md` §28 and its subsections and `ARCHITECTURE.md` §17.2 and its subsections are retired. ADRs 0036 and 0037 are superseded.
* Packaged builds behave as before, so release notes have nothing to report.
* No test or build step starts or guards an agent CLI any more. Electron main no longer starts Claude Code; image recognition (`ARCHITECTURE.md` §17.1) is its remaining child process.
* Performance assessment (`PRODUCT.md` §22.1): the change adds no write, sync, timer or retained state. A development run no longer reads the setting at startup, and the editor snapshot carries no request list.
* Reversal would restore the removed code from Git history.
