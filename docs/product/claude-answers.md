# Claude Answers

## 28. Claude Answers

The desktop application can ask the locally installed Claude Code about a node and insert the answer into the notes. The browser version has no Claude answers (§1.4); `Cmd+P` does nothing there.

The feature is experimental and off by default. **Tree > Claude Answers (Experimental)** turns it on or off, and the choice persists across restarts like the other menu preferences. While it is off, `Cmd+P` does nothing and Tree starts no Claude process; requests already running when it is turned off finish, and `Cmd+Option+P` can still stop them. While it is on, **Tree > Claude Tool Access** is also shown (§28.4). Both items are unavailable while About Tree is open (§9.4).

### 28.1 Asking

`Cmd+P` in a Tree or Agenda node editor sends the selected node's text, without leading and trailing whitespace, to Claude.

* A node with empty text sends nothing, and so do the current-parent heading and an Agenda day heading, whose answer would land outside the displayed list (like `P`, §20.2.13).
* Pending text edits commit first; a pending Vim command clears, and the editing mode, including a Visual selection, is otherwise unchanged.
* A held `Cmd+P` sends one request: key repeats send nothing more.
* Text that starts with `/`, such as a file path, is sent as a question; it never runs a Claude Code command or skill.
* In the find prompt, in the Vim help view and outside a node editor, `Cmd+P` does nothing. This deliberately differs from the macOS convention (§1.3), where `Cmd+P` prints: Tree has no print command, so it uses the shortcut for Claude and never opens Print.

Tree runs the `claude` command of Claude Code. It looks for the command only in `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin` and the system command directories, not in the user's shell `PATH`. Claude Code must be logged in with a claude.ai subscription; Tree checks the login before every request, and with another login, such as an API key, it refuses the request and reports why. Tree uses the newest Haiku model with medium effort. It passes Claude Code none of the user's environment variables except the account name, home and temporary directories, and does not run the login shell.

### 28.2 Answer

The answer is inserted as siblings directly after the question, in the answer's order, as one undo step. Selection, focus and caret stay where they are. Lists in the answer show expanded. An answer that arrives while a keyword view (§20.16.4) is open does not join that view. When the question node no longer exists or the notes cannot be saved (§16), the answer is not inserted.

The answer's Markdown becomes an outline:

* Each nonempty line becomes a node. Heading markers, bold markers and code-fence lines are removed. Web addresses and text between backticks stay as written, and so does `__` inside a word, as in `snake__case__name`.
* A list item (`-`, `*`, `+` or a number such as `1.`) becomes a child of the nearest line above it with less indentation; a numbered item keeps its number. An indented line that is not a list item continues the list item above it with less indentation and becomes its child. Any other line starts a new sibling.
* A Markdown link such as `[docs](https://example.com/docs)` becomes its label as a link (§2.8), followed by its site in parentheses, as `docs (example.com)`, unless a word of the label is that site; a label such as `myexample.com` still shows `(example.com)`. An autolink `<url>` and a bare `http` or `https` URL become links to themselves; sentence punctuation and bold markers after a bare URL are not part of it. A URL between backticks stays plain text, as Markdown shows code.

### 28.3 Conversations and Limits

Questions under the same parent form one conversation, as do the top-level nodes. A later question in a conversation continues the same Claude session, so Claude knows the earlier questions and answers. Conversations last until Tree quits.

* A conversation answers one question at a time. `Cmd+P` in a list whose request is pending sends nothing and shows "Claude is still answering in this list." for 5 seconds.
* At most four requests run in the whole application. A fifth sends nothing and shows "At most 4 agent requests can run at once." for 5 seconds.
* `Cmd+Option+P` on the waiting question, even after it moved to another list, or on any node of the list it was sent from stops that request. No answer is inserted, "Claude request canceled." shows for 5 seconds, and the conversation keeps its session.
* A request that has not finished after 10 minutes stops and reports the failure.

### 28.4 Tool Access

Claude may write its answer, search the web, and use connected MCP tools that only read.

* An MCP tool counts as reading when its name starts with `get`, `list`, `search`, `read`, `find`, `view`, `describe`, `lookup`, `retrieve` or `count` and contains no word of a change, such as `send`, `create`, `update`, `delete`, `fetch`, `open` or `navigate`.
* The name also contains no word of a web address or a database statement, such as `url`, `web`, `browse` or `sql`: such a tool could carry data to a site as WebFetch can.
* Every other tool is denied: opening web pages (WebFetch), commands, reading or writing local files, Claude Code's other built-in tools, and every other MCP tool.
* The user's own Claude Code settings, such as permissions, hooks and plugins, do not apply to these requests.
* Each run of Claude Code waits up to 10 seconds for connected services to start, so a slow service can delay a request. Tree reads the list of connected tools once per application session, in a run before the first request, which can therefore wait up to 20 seconds. A service that starts later becomes usable from the next request, and until then its tools are denied.
* When a service that started later offers a tool that does not only read, Tree stops the request before Claude can use any tool and sends it again with that tool denied, which can add up to 10 seconds. If yet another such tool appears then, the request fails with "New MCP tools appeared while Claude was starting. Ask again." and the conversation keeps its session.

**Tree > Claude Tool Access** shows a message that lists the tools Claude may use and the tools it may not use.

### 28.5 Status

Each workspace tab (§27) shows only the requests sent from it and their notices, including notices that arrive while another tab is active.

* While a request runs, the status bar shows `Claude · 0:42 · WebSearch: query · ⌥⌘P stops`: the time since the request was sent and what Claude reports doing, such as `starting`, `waiting for the model`, a web search with its query, an MCP tool, `reading tool results`, `thinking`, `writing the answer` or, after `Cmd+Option+P`, `canceling`. With several requests in the tab it shows the newest one, as `Claude (3) · …`.
* The bullet of each question that waits for an answer shows as a ring, in every tab that shows the question.
* After an answer, the status bar shows what it used for 10 seconds, such as `Haiku 5.5 · medium (91% ctx left) · 14.2k in / 380 out · 4.1 s · session 29.2k tokens · 1 tool call denied`. The session total counts every answer of the conversation's session. A value Claude Code does not report is left out.
* A failure shows `Claude: ` and the reason for 10 seconds.
