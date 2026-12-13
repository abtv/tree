# Claude Answers

## 28. Claude Answers

Claude answers are available only in local desktop development (`npm run dev`). Production builds, including local previews (`npm run start`), packaged applications and the browser version (§1.4) have no Claude menu items. `Cmd+P` does nothing there. Production ignores any saved opt-in without changing it, rejects direct requests and never starts Claude Code.

The rest of this section applies to local desktop development. Tree can ask the locally installed Claude Code about a node and insert the answer into the notes.

The feature is experimental and off by default. **Tree > Claude Answers (Experimental)** turns it on or off, and the choice persists across restarts like the other menu preferences. While it is off, `Cmd+P` does nothing and Tree starts no Claude process; requests already running when it is turned off finish, and `Cmd+Option+P` can still stop them. While it is on, **Tree > Claude Tool Access** is also shown (§28.4). Both items are unavailable while About Tree or the Claude Tool Access dialog is open (§9.4).

### 28.1 Asking

`Cmd+P` in a node editor sends the selected node's text, without leading and trailing whitespace, to Claude.

* A node with empty text sends nothing, and so does the current-parent heading, whose answer would land outside the displayed list (like `P`, §20.2.13).
* Pending text edits commit first; a pending Vim command clears, and the editing mode, including a Visual selection, is otherwise unchanged.
* When editing is locked (§16.2), `Cmd+P` sends nothing. A pending replacement may still differ from the stored question.
* In Replace, the next character overwrites at the current caret and starts a separate undo step. A word selected by double-click still waits for its first replacement character (§20.2.6).
* A held `Cmd+P` sends one request: key repeats send nothing more.
* Text that starts with `/`, such as a file path, is sent as a question; it never runs a Claude Code command or skill.
* Text such as `@notes.txt` is sent as text; it attaches no local file to the question.
* In the find prompt and outside a node editor, including Archive, `Cmd+P` does nothing. This deliberately differs from the macOS convention (§1.3), where `Cmd+P` prints: Tree has no print command, so it uses the shortcut for Claude and never opens Print.

Tree runs the `claude` command of Claude Code. It looks for the command only in `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin` and the system command directories, not in the user's shell `PATH`. Claude Code must be logged in with a claude.ai subscription; Tree checks the login before every request, and with another login, such as an API key, it refuses the request and reports why. Tree uses the newest Haiku model with medium effort. It passes Claude Code none of the user's environment variables except the account name, home and temporary directories, and does not run the login shell.

For these requests, Claude Code reads no `CLAUDE.md` or memory file, stores no prompt history or session transcript, and sends no telemetry, error report or update request.

### 28.2 Answer

The answer is inserted as siblings directly after the question, in the answer's order, as one undo step. Selection, focus and caret stay where they are. Lists in the answer show expanded. When the question node no longer exists or the notes cannot be saved (§16), the answer is not inserted.

The answer's Markdown becomes an outline:

* Each nonempty line becomes a node. Heading markers, bold markers and code-fence lines are removed. Web addresses and text between backticks stay as written, and so does `__` inside a word, as in `snake__case__name`.
* A list item (`-`, `*`, `+` or a number such as `1.`) becomes a child of the nearest line above it with less indentation; a numbered item keeps its number. An indented line that is not a list item continues the list item above it with less indentation and becomes its child. Any other line starts a new sibling.
* An address becomes a link (§13) only when it is on an allowed site: an `https` address of an Atlassian cloud site (a host that ends with `.atlassian.net`), of a Google document, spreadsheet or presentation (`docs.google.com/document/`, `docs.google.com/spreadsheets/` or `docs.google.com/presentation/`), or of a Google Drive file or folder (`drive.google.com/file/` or `drive.google.com/drive/`), written without an account name or a port.
* A Markdown link, such as `[page](https://example.atlassian.net/wiki/page)`, becomes its label and then its whole address in parentheses, as `page (https://example.atlassian.net/wiki/page)`; a label that is the address itself is not repeated. The address is the link, not the label: a link's text is its address (§12), so a label cannot hide where the link goes, and the link stays after a restart and after an edit elsewhere in its node. An autolink `<url>` and a bare URL become their address; sentence punctuation and bold markers after a bare URL are not part of it.
* An address of any other site stays plain text, in each of these forms: text in a document that Claude read can make Claude write an address that carries private text to another site, and plain text does not open with a click. Like any address in a node, a bare address becomes a link when the user edits or pastes it (§13).
* A URL between backticks stays plain text, as Markdown shows code.

### 28.3 Requests and Limits

Each question starts a new Claude session. Claude does not know the earlier questions and answers of the list, so a question must be complete on its own. Tree continues no session because Claude Code would have to store its transcript, with the text of every document that a tool returned, in a plain-text file.

* A list, the nodes under one parent or the top-level nodes, answers one question at a time. `Cmd+P` in a list whose request is pending sends nothing and shows "Claude is still answering in this list." for 15 seconds.
* At most four requests run in the whole application. A fifth sends nothing and shows "At most 4 agent requests can run at once." for 15 seconds.
* `Cmd+Option+P` on the waiting question, even after it moved to another list, or on any node of the list it was sent from stops that request. No answer is inserted, and "Claude request canceled." shows for 15 seconds.
* A request that has not finished after 10 minutes stops and reports the failure.

### 28.4 Tool Access

Claude may write its answer and read Jira, Confluence, Google Docs, Google Drive and Slack through the Atlassian, Google Docs, Google Drive and Slack connectors of the user's claude.ai account. Tree keeps a fixed list of the connector tools that Claude may use, by exact name:

| Tool | What it reads |
| --- | --- |
| `mcp__claude_ai_Atlassian__getAccessibleAtlassianResources` | The Atlassian sites the account can reach |
| `mcp__claude_ai_Atlassian__getJiraIssue` | One Jira issue |
| `mcp__claude_ai_Atlassian__listJiraIssueComments` | The comments of one Jira issue |
| `mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql` | Jira issues that match a search |
| `mcp__claude_ai_Atlassian__getConfluenceContent` | One Confluence page |
| `mcp__claude_ai_Atlassian__searchConfluence` | Confluence pages that match a search |
| `mcp__claude_ai_Atlassian__search` | Jira, Confluence and the third-party sources connected to the Atlassian site that match a Rovo search; each call can use Rovo credits |
| `mcp__claude_ai_Google_Docs__read_doc` | One Google document, by its identifier |
| `mcp__claude_ai_Google_Drive__search_files` | Google Drive files that match a search |
| `mcp__claude_ai_Google_Drive__list_recent_files` | The most recent Google Drive files |
| `mcp__claude_ai_Google_Drive__read_file_content` | The content of one Google Drive file |
| `mcp__claude_ai_Slack__slack_search_public` | Slack messages and files in public channels that match a search |
| `mcp__claude_ai_Slack__slack_search_public_and_private` | Slack messages and files in every conversation the user can read, including private channels and direct messages |
| `mcp__claude_ai_Slack__slack_search_channels` | Slack channels that match a search |
| `mcp__claude_ai_Slack__slack_search_users` | Slack users that match a search |
| `mcp__claude_ai_Slack__slack_search_emojis` | Custom Slack emoji that match a search |
| `mcp__claude_ai_Slack__slack_read_channel` | The messages of one Slack channel or direct message |
| `mcp__claude_ai_Slack__slack_read_thread` | One Slack thread |
| `mcp__claude_ai_Slack__slack_read_canvas` | One Slack canvas |
| `mcp__claude_ai_Slack__slack_read_file` | One Slack file |
| `mcp__claude_ai_Slack__slack_read_list` | One Slack list |
| `mcp__claude_ai_Slack__slack_read_user_profile` | The profile of one Slack user |
| `mcp__claude_ai_Slack__slack_list_channel_members` | The members of one Slack channel |
| `mcp__claude_ai_Slack__slack_list_user_channels` | The Slack channels of the user |
| `mcp__claude_ai_Slack__slack_get_reactions` | The reactions to one Slack message |

The Slack names come from published descriptions of Slack's MCP server, not from a connected account; a listed name that the connector does not offer shows as not offered (below). None of the listed tools reads the messages that a user saved for later in Slack.

* Every other tool is denied: web search, opening web pages (WebFetch), commands, reading or writing local files, Claude Code's other built-in tools except the one that loads the definitions of connected tools (ToolSearch), and every other MCP tool. A tool that a service adds or renames, and every tool of another service, stays denied until this list names it.
* Tree does not judge a tool by its name: the Product Owner approves each tool of the list. Tree cannot prove that a listed tool only reads; the permissions that the user gave the connector in its service and in claude.ai decide that.
* The list limits which tools Claude calls, not what those tools can reach: each tool reads everything the user's account can read in its service.
* The user's own Claude Code settings, such as permissions, hooks and plugins, do not apply to these requests.
* Each run of Claude Code waits up to 10 seconds for connected services to start, so a slow service can delay a request. Tree reads the list of connected tools once per application session, in a run before the first request, which can therefore wait up to 20 seconds. A service that starts later becomes usable from the next request, and until then its tools are denied.
* Tree checks each MCP tool call when Claude makes it: a tool outside the fixed list is refused, even one from a service that started during the request or one that a Claude Code permission setting allows. Claude reads "Tree allows only the tools of its fixed list." and the call counts as denied (§28.5).
* Tree checks the tool list that Claude Code reports at the start of every run. ToolSearch must be the only built-in tool in it. Another built-in tool means that Claude Code does not apply Tree's limits, for example after an update of Claude Code. Tree then stops the run when it reads the list, inserts no answer and reports "Claude Code offers a tool that Tree does not allow: WebSearch."; the message names at most five tools. When a run does not report its tools first, Tree stops it too and reports "Claude Code did not report its tools."
* The run that reads the list of connected tools asks no model. When that run fails the check of its tool list, Tree starts no run for the question, so the question does not reach Claude Code. After the run of a question fails the check, Tree reads the list of connected tools again before the next question and for **Tree > Claude Tool Access**.

**Tree > Claude Tool Access** opens an inline modal dialog:

* It shows the tools Claude may use now, the tools of the fixed list that no connected service offers now, and one line that every other tool is denied. It lists no denied tool.
* The two lists share one bordered area that scrolls when they do not fit; each opening shows its start, and the heading of the list at the top of the area stays visible while it scrolls.
* When Tree cannot read the tools of the connected services, or when that run's tool list fails the check above, the dialog gives the reason instead of the lists.
* The dialog appears once Tree has read the tools; while connected services start, that takes several seconds (above). When the tools arrive while About Tree is open, the dialog opens above it; while a quit confirmation or an application update blocks the editor, it does not open, and choosing the menu item again shows it.
* Its palette, panel, **Close** row, placement, dismissal, focus restoration and menu state are those of About Tree (§9.4). Like About, it deliberately replaces a native macOS message: a native message cannot scroll, and the fixed list does not fit one.

### 28.5 Status

Each workspace tab (§27) shows only the requests sent from it and their notices, including notices that arrive while another tab is active.

* While a request runs, the status bar shows `Claude · 0:42 · Atlassian: searchConfluence: query · ⌥⌘P stops`: the time since the request was sent and what Claude reports doing, such as `starting`, `waiting for the model`, an MCP tool with its search query, `reading tool results`, `thinking`, `writing the answer` or, after `Cmd+Option+P`, `canceling`. With several requests in the tab it shows the newest one, as `Claude (3) · …`.
* The bullet of each question that waits for an answer shows as a ring, in every tab that shows the question.
* After an answer, the status bar shows what it used for 15 seconds, such as `Haiku 5.5 · medium (91% ctx left) · 14.2k in / 380 out · 4.1 s · 1 tool call denied`. A value Claude Code does not report is left out.
* A failure shows `Claude: ` and the reason for 15 seconds.
