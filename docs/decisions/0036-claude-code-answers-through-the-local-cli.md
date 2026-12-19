# Claude Code Answers Through the Local CLI

Status: Superseded by ADR 0050
Date: 2026-12-05

[ADR 0037](0037-fixed-allow-list-for-claude-answers.md) amends this decision: it replaces the tool policy below, including web search and the name rule for MCP tools, with a fixed list of connector tools, removes conversations resumed with `--resume`, and changes how answer links are written.

## Context

The owner asked for `Cmd+P` to send a node to Claude and insert the answer below it, using the
owner's Claude subscription and the tools connected to Claude Code, after trying a prototype. The
owner required subscription mode only, the newest Haiku model with medium effort, no shell access,
no user environment variables, no extra commands that spend tokens, and a global limit of four
requests. After a security discussion the owner chose a read-only policy: web search and MCP
tools that only read are allowed; WebFetch, commands and local files are not. The owner approved
the process boundary below and chose to ship the feature as an experimental setting that is off
by default. Codex support is out of scope.

## Decision

Electron main runs the installed `claude` command in headless mode (`claude -p --output-format
stream-json`) with `spawn`, without a shell, one process per request. The renderer sends only the
node text and a conversation key through trusted, validated IPC (`tree:ask-agent`,
`tree:cancel-agent`); main sends progress back as `tree:agent-progress` events. Main refuses
requests while the setting is off and enforces the four-request limit itself; the renderer store
applies the same limit and the one-request-per-conversation rule before IPC.

The process gets a fixed environment (home, account name, temporary directory, locale, a fixed
`PATH` of standard directories and the effort variable) and none of Tree's or the shell's
variables, so no API key, token or provider switch reaches it. Tree runs `claude auth status`, which
asks no model, before every request and refuses any login other than `claude.ai`, because a
user-level API key helper would otherwise outrank the subscription and the user can switch the login
at any time.

`--setting-sources project,local` from an empty working directory under the application data
directory keeps the user's own Claude Code settings (permissions, hooks, plugins) out of the run.
`--tools WebSearch,ToolSearch` removes every other built-in tool, including tools that need no
approval and tools that later releases add; both remaining tools are also allowed by name. Before the first request, a discovery run reads the
session's tool names from the `system/init` event, the stream's first event. Its prompt is `/theme`,
a built-in command that `-p` mode cannot run; Claude Code documents that such a command returns
without a model turn, so discovery spends no tokens; the owner confirmed a total cost of 0 with the real CLI.
MCP servers connect in the background by default, and init lists only connected servers' tools, so
every run sets `MCP_CONNECTION_NONBLOCKING=0` and `MCP_CONNECT_TIMEOUT_MS=10000` to wait up to 10 seconds
for them; with these, the real CLI listed a connected claude.ai connector's tools. The MCP tools that a
request's own init event lists are added for later requests. A server can also connect or change its
tools while a run continues, so the rules of the run's start are not enough: each request passes
`--settings` with a PreToolUse hook that exits with code 2 for every MCP tool outside the run's exact
allow list. Claude Code documents that exit code 2 blocks the call even if a hook returns allow, and
the owner confirmed with the real CLI that the hook loads with `--setting-sources project,local` and
blocks a call that `--allowedTools` allows. Requests pass `--disable-slash-commands`, so node text is
never run as a command or skill; the owner's real-CLI run listed user skills and commands even with
`--setting-sources project,local`. MCP tools are classified by name, because the
stream does not carry the servers' read-only hints: a tool is allowed only if its name starts with a
read verb and contains no word of a change, a web address or a database statement. Every other MCP
tool and the built-in command, file, MCP-resource and WebFetch tools are passed by exact name to
`--disallowedTools`; deny rules outrank allow rules from every settings level, and unlisted tools
cannot be approved in `-p` mode.

Conversations map a parent node to a Claude session id kept in main-process memory and resumed with
`--resume`. Answers are parsed from documented stream fields only; missing fields are left out of
the status line.

## Consequences

The feature depends on a separately installed and logged-in Claude Code; Tree does not bundle or
update it. The CLI's stream format is not a versioned contract, so parsing accepts missing fields
and an unknown shape reduces the status line rather than failing the answer. The name heuristic can
deny a read-only tool with an unusual name (safe) or allow a tool whose name hides a change
(residual risk); **Tree > Claude Tool Access** shows the classification for the owner to check.
Web search results and MCP data can carry prompt injection. With no write, fetch, URL or command
tools, an injected instruction can affect the answer text and the arguments of read-only tools,
which reach only the services the user connected and Anthropic's web search; labeled links show their
site. While an MCP server is slow to connect, each run can wait up to 10 seconds longer before it
starts, and the first request of a session, which follows discovery, up to 20 seconds. The hook is
the last check of an MCP call. Only a managed setting (`disableAllHooks` or `allowManagedHooksOnly`
at the managed level) can turn it off, and a hook that cannot run does not block; the call then
still needs an allow rule, which Tree's own working directory never holds, so only a managed
setting could supply one. The process runs with the user's OS authority and is not a new sandbox boundary. Rejected
alternatives: the Claude API with a key (the owner requires the subscription), the Agent SDK
inside Tree (a new dependency with the same tool surface), and `--permission-prompt-tool` (its
input format is not documented).
