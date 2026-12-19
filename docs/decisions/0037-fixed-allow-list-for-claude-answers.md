# Fixed Allow List for Claude Answers

Status: Superseded by ADR 0050
Date: 2026-12-05

## Context

[ADR 0036](0036-claude-code-answers-through-the-local-cli.md) allowed web search and every MCP tool
whose name reads. The owner then connected the Atlassian and Google Docs connectors of the claude.ai
account, to ask Claude about Jira issues, Confluence pages and Google documents. The owner required
protection no weaker than claude.ai gives, without wider access to data, and stated that a tool's
name is not proof that it cannot write. A security review of the feature against that goal found:

* With the owner's connectors, the name rule allowed 14 Atlassian tools, among them tools the owner
  did not ask for, and it would allow every tool with a reading name of any connector added later.
* A web search query can carry the text of a private document to the search service.
* Claude Code documents that it stores each session's transcript, with every tool result, as plain
  text under `~/.claude/projects/`, for 30 days by default. Resuming a session also sends the earlier
  tool results again with each later question.
* Claude Code documents that `@path` in a prompt attaches a local file.
* An answer could link to any site. Text in a document that Claude read can make Claude write a link
  whose address carries private text to that site.
* **Tree > Claude Tool Access** is a native message, which cannot scroll. With the connectors, its
  list of denied tools was cut off.

The owner approved the decision below on 2026-12-05, including the loss of conversations.

## Decision

The process boundary, fixed environment, login check, discovery run, hook mechanism and limits of
ADR 0036 stand. Its tool policy and its sessions are replaced:

* **Fixed list.** `ALLOWED_MCP_TOOLS` in `src/electron/main/agent-runner.ts` names the allowed
  connector tools by exact name; `docs/PRODUCT.md` §28.4 owns the list. Every other MCP tool is
  denied by name, and the PreToolUse hook now matches every MCP tool outside the fixed list in every
  request, whatever the connected servers offer. The name rule is removed. A change to the list is a
  code change that needs the owner's approval.
* **No web search.** Every run passes `--tools ToolSearch`, and `WebSearch` joins the deny list.
* **No sessions.** Every run passes `--no-session-persistence` and
  `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1`, and no run passes `--resume`. A question no longer continues
  the earlier questions of its list; the conversation key only orders the requests of one list.
* **Environment switches.** `CLAUDE_CODE_DISABLE_ATTACHMENTS`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS`,
  `CLAUDE_CODE_DISABLE_AUTO_MEMORY` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` are set for every
  run. Claude Code ignores the first in project and local settings, so it must be a variable.
* **Links.** `isAllowedAnswerLink` in `src/domain/agent-answer.ts` decides which addresses of an answer
  become links (`docs/PRODUCT.md` §28.2). Every other address is inserted as plain text. On Google
  Drive only file and folder addresses are allowed: the review of this change named the Drive
  document viewer as a page that may load an address of another site. The review could not confirm
  that it still does, and the owner chose the narrower rule.
* **Link text.** A Markdown link becomes its label and then its whole address, and the address is the
  link. ADR 0036 made the label the link and showed only the site after it. Tree keeps only links
  whose text is their address, so such a link was lost when the notes were loaded again or its node
  was edited, and the address was lost with it. Product verification of this change found that in
  the running application; the owner chose the whole address over a link model with labels.
* **Dialog.** The message lists the allowed tools, the listed tools that no connected service offers,
  and one line for everything else.

The owner chose a list in code over a file that the user edits, and one policy over a separate mode.

No agent may run the real CLI (`docs/DEVELOPMENT.md` §12). The arguments and variables above follow
the Claude Code documentation as read on 2026-12-05, and the tests cover what Tree passes, not what
Claude Code does with it. At the time of this decision the owner had not yet checked with the real
CLI that the connector tools still load with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, that no
transcript is written, that `@path` attaches nothing, and that no `CLAUDE.md` or memory file enters
a request. The documentation's list of what the traffic switch turns off does not name connectors;
if they fail to load, `DISABLE_ERROR_REPORTING` and `DISABLE_AUTOUPDATER` replace it.

## Consequences

* A follow-up question must name its subject again.
* A tool that its service renames stops working until the list names it. The dialog then shows the
  old name as not offered.
* The list limits which tools Claude calls. It does not limit what a listed tool reaches: each reads
  everything the account can read in its service, and only the permissions that the user gave the
  connector decide whether a listed tool can also write.
* Injected text in a document can still change the answer, make Claude read more than the question
  asked for, and put text of one source into a search of another listed source.
* The list trusts connector names. A local MCP server that the user configured under a connector's
  name would pass. `--strict-mcp-config` would leave local servers out, but its effect on claude.ai
  connectors is not documented, so it is not used.
* The link rule names services, not the owner's own sites: an address of another Atlassian site or
  of another person's Google document is still a link, and injected text can put private text into
  such an address. The rule narrows this path; it does not close it. Whether the other person can
  read the address of a visit depends on the service. A plain-text address becomes a link when the
  user edits or pastes it, like any address in a node.
* Deferred by the owner, not rejected: isolation of the process by the operating system, inserting an
  answer only on a user action, a user setting for exact link hosts, and links to GitHub and Grafana.
* Offered and not chosen: keeping conversations while Tree deletes its own transcript files when it
  starts and when it quits.
