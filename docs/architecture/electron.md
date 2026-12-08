# Electron Integration and Process Boundaries

## 16. Electron Integration

Electron-specific behavior belongs outside the domain.

Electron is responsible for desktop functionality such as:

* creating and managing the application window;
* persisting and restoring the main window's size and position;
* persisting the main window's always-on-top preference and applying it through `BrowserWindow.setAlwaysOnTop`;
* persisting the Vim editing preference that the renderer reads at startup and writes when it is toggled;
* persisting the appearance choice (`system`, `light`, `dark`, `gray`, or `white`) and applying the native scheme and renderer palette;
* application activation;
* global or main-process keyboard shortcuts where required;
* integration with macOS;
* communication between the main and renderer processes;
* access to desktop APIs.

The domain must not import Electron APIs.

### 16.1 Renderer Origin, Session and Navigation Guards

The main process resolves the renderer URL once. Packaged builds always use the packaged renderer document and ignore `ELECTRON_RENDERER_URL`; unpackaged builds may use that variable for the development renderer. Window loading, navigation checks, and trusted IPC caller validation all use the same resolved URL.

The renderer uses Electron's default session. The main process denies permission requests, permission checks, and device permissions on that session, and blocks network requests except for `devtools:`, `blob:`, and `data:` URLs and the resolved renderer origin. No `file:` URL is allowed.

The packaged renderer is served from the privileged standard scheme `app://tree/` rather than from `file://`, because a `file:` document origin can read any local file the user can read. The main entry registers the scheme before the app is ready and installs its handler before the first window loads; both are defined in `src/electron/main/renderer-protocol.ts`. The handler maps a request path inside the built renderer directory to a known asset type and answers a network error for anything else, including dot or encoded-separator segments that would leave the directory. A network error, unlike an HTTP error page, makes a missing renderer document fail the window load, so the main process reports the failure and quits. That quit skips the renderer save handshake: a renderer that never loaded holds no document and cannot confirm a save. The request filter compares the renderer's scheme and host rather than its WHATWG origin, because a custom scheme's origin serializes as an opaque `null`. External HTTP(S) links are handed to the operating system through `shell.openExternal`; they do not use the renderer session.

The main process installs navigation and window-open guards for every web contents as it is created. Main-frame, subframe, and redirected navigation are restricted to the resolved renderer document, and webview attachment is denied. The production content security policy denies child frames, workers, and media. It also declares `frame-ancestors 'none'`, but Chromium ignores that directive when delivered through a meta element, so it is not an enforced control in this delivery mode.

### 16.2 About Dialog

About Tree uses `src/renderer/about-dialog.ts` in both platform entry points. One eagerly mounted HTML dialog shares the editor's renderer and palette; opening does not create a BrowserWindow or load another document. The command panel opens it locally. The native menu sends an argument-free `aboutRequested` notification; the renderer reports open state through trusted, boolean-validated `setRendererModalOpen` IPC. Navigation and renderer loss reset the main-process state (§16.4). Escape, Close and a backdrop click close the dialog synchronously and restore focus and directed selection. Cmd+0 and second-instance activation surface the same main window without dismissing its dialog. The application icon is a bundled PNG.

The main process rebuilds the application menu on opening and closing. Main-window menu commands are disabled and guarded while About is open; blocked checkbox callbacks restore menu checks from the unchanged preferences. About, Quit and Appearance remain available.

Performance assessment (PRODUCT.md §22.1): the dialog has fixed DOM and listeners. It causes no document traversal and no persistence except the command history write (§13.4).

### 16.3 Window State and Preferences

Window geometry is persisted with a short debounce, so moving or resizing the window does not perform a synchronous disk write for every event. The pending geometry is flushed when the window closes.

The always-on-top preference is stored as one validated boolean in `window-always-on-top.json` in the data directory (`createBooleanPreferenceStore` in `window-state.ts`). The status control, command panel, and Vim command toggle the live renderer preference through `BooleanPreference` in `editing-preferences.ts` before requesting the native change. A failure of the current request reads the actual window state and applies it only while that request's preference revision is current. Toggling it performs one small write and one native window update. It does no work on document editing or navigation paths and retains constant state per outstanding request. An installation without the preference file defaults to an unpinned window.

The Vim editing preference uses the same boolean preference store (`createBooleanPreferenceStore` in `window-state.ts`) in its own file, `vim-enabled.json`, beside the document data. It is user preference, not document state, so it is not part of `document.json`, the autosave policy, or the save-failure lock; a missing or malformed file reads as disabled. The renderer requests it through `tree:get-vim-enabled` before its first render, so the editor never draws a frame in the wrong editing mode, and writes it through `tree:set-vim-enabled`, whose main-process handler accepts only a boolean. The Tree menu checkbox writes it in main and sends `tree:vim-enabled-changed` to the renderer. Toggling performs one small write and no document save, adds one boolean check per editor keydown, and retains no growing structure.

### 16.4 Renderer-Reported State and Events

`RendererState` in `src/electron/main/renderer-state.ts` holds what the current renderer reports through trusted IPC: the notes menu state, the tab menu state (application §7.8.1), whether a modal surface such as About is open, and whether the renderer blocks an app update. `index.ts` reads these values for the application menu and the update guards. A reported menu state that equals the stored one causes no menu rebuild. Main-frame navigation and renderer loss call `reset`, which returns all four values to their initial state before the menu is rebuilt and a pending update or notes operation is cancelled; closing the window clears only the modal flag.

Every event that `index.ts` sends to the main window goes through `RendererState`; the quit handshake in `bootstrap.ts` and replies to an IPC caller send separately. `send` requires a main window that is not destroyed. `sendToLoaded` also requires a loaded main frame. It carries the Find, tab, About and Claude tool access commands, because a renderer that is still loading has no listener for them, and the main-process tests require those commands to be dropped then. The other events use `send`. Preference changes, update and notes progress need no loaded renderer, because a loading renderer reads the current values when it starts. The notes menu command and the update save request are gated instead by state that only a running renderer reports (`canExport`, `canImport`, and the update guard's loaded-window check), which `reset` clears on navigation. The update result falls back to the recovery path when it cannot be sent.

---

## 17. Process Boundaries

The application consists conceptually of:

```text id="2jpnm1"
Electron Main Process
        │
        │ IPC
        ▼
Renderer Process
        │
        ▼
React UI
        │
        ▼
Application
        │
        ▼
Domain
```

Electron-specific capabilities must cross the process boundary through explicit APIs rather than being accessed directly from arbitrary React components.

The renderer should not gain unrestricted access to Node.js or filesystem APIs.

Electron rejects a failed `ipcRenderer.invoke` with its own text around the main-process error: `Error invoking remote method '<channel>': Error: <reason>`. The preload calls every handler through one `invoke` helper in `src/electron/preload/index.ts`, which removes `Error invoking remote method '<channel>': ` and a following `Error: `, so a desktop request that fails with a plain `Error` rejects with the main-process message alone, and the renderer shows it as the reason of a save error or operation error. Another error class keeps its name, for example `SyntaxError: <reason>`. The channel is not part of the message, and there are no per-channel error codes. A rejection that is not an `Error` passes unchanged. contextBridge passes only the message to the renderer.

The shared bottom status bar renders operation messages independently of document changes; browser controllers keep their own status owners and DOM nodes.

### 17.1 Image Recognition

Image recognition (PRODUCT.md §15.1) uses a Swift executable launched by Electron main through `execFile`, without a shell. The renderer sends only a validated attachment ID; main reads its local bytes and pipes them to the helper. Vision decoding and OCR run in that process, which returns bounded JSON text entries, including empty spacing markers. The application owns queueing and source-identity checks, and stores the result only as hidden attachment search text through the domain enrichment. No native API or filesystem dependency enters the domain. Main cancels work on renderer loss/reload and quit. The packaged helper lives in `Contents/Helpers`; development builds use `out/native`. See [ADR 0025](../decisions/0025-apple-vision-image-to-text.md).

`image-to-text-queue.ts` owns pending identities and an explicit idle/draining state with one active job. Job kinds distinguish automatic indexing and reindexing. Admission, permanent source invalidation, reindex owner transfer and nested shutdown suspension go through this owner; pending pruning never removes the active job. `EditorStore` owns native execution, metadata/history enrichment and saving, and their await and publication order.

Performance assessment (PRODUCT.md §22.1): the queue owner retains no image bytes or document snapshots and performs no writes or syncs. It traverses the document only to admit a reindex and to find the new owner of a reindex job whose node lost its image. Queue and store scale guards cover unique-image retention and sequential execution.

### 17.2 Claude Code Process

Claude answers (PRODUCT.md §28) run the installed Claude Code CLI from Electron main. `createAgentRunner` in `src/electron/main/agent-runner.ts` owns the process, the tool policy, the order of the requests of one list and the global request count. See [ADR 0036](../decisions/0036-claude-code-answers-through-the-local-cli.md) and [ADR 0037](../decisions/0037-fixed-allow-list-for-claude-answers.md), which replaces its tool policy and sessions.

**Wiring.** The renderer reaches main only through `tree:ask-agent` (node text and a conversation key, which names the question's list) and `tree:cancel-agent` (a conversation key); `registerIpcHandlers` in `ipc-handlers.ts` requires the trusted renderer, validates both strings and refuses requests while the setting is off. Each request owns an `AbortController`; cancel, renderer destruction, renderer loss and a reload abort it. Main sends `tree:agent-progress` events with the conversation key and a short activity text. The setting is a boolean preference in `agent-enabled.json` beside `vim-enabled.json` (§16.3); main reads it on each request and sends `tree:agent-enabled-changed` when the Tree menu checkbox changes it. `createElectronEditorServices` in `src/infrastructure/renderer/electron-services.ts` keeps the current value for the store.

**Process.** `runClaude` spawns the binary without a shell, writes the prompt to stdin and parses stream-json lines. The binary is the first executable `claude` in a fixed directory list; the shell `PATH` is never read. Only an unpackaged application passes `TREE_CLAUDE_PATH` (the E2E hook) to the runner as `binaryOverride`, like `ELECTRON_RENDERER_URL`; a defined override, even an empty one, is the only path tried. Tests never start a real agent CLI (`docs/DEVELOPMENT.md` §12). The environment is built from scratch: home, account name, temporary directory, locale, the fixed `PATH`, `CLAUDE_CODE_EFFORT_LEVEL` and five switches. `CLAUDE_CODE_DISABLE_ATTACHMENTS` keeps `@path` in node text from attaching a local file; `CLAUDE_CODE_DISABLE_CLAUDE_MDS` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY` keep instruction and memory files out of the request; `CLAUDE_CODE_SKIP_PROMPT_HISTORY` and the `--no-session-persistence` argument of every run keep Claude Code from storing the prompt or a session transcript, which would hold the text of every document a tool returned; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` turns off telemetry, error reports and update requests. Claude Code documents each of them. On 2026-12-05 the owner checked these effects with the real CLI: the connector tools load with these arguments and switches (the tool-access dialog listed the seven tools of the fixed list); a request to add a Jira comment changed nothing; Claude named no tool outside the fixed list and reported that it has no web search or fetch tool; an instruction in a `CLAUDE.md` file in the working directory did not change the answer; `@` with the name of a file in the working directory attached no file; a question's text appeared neither in a file under `~/.claude/projects` nor in `~/.claude/history.jsonl`; and a word that Claude was asked to remember appeared in no file under `~/.claude/projects`. That the traffic switch stops telemetry, error reports and update requests is not checked. `npm run verify:claude-answers` repeats these checks, except the Jira comment, with the Claude Code that is installed then; only the owner runs it (`docs/DEVELOPMENT.md` §12). The owner ran it on 2026-12-05 and its six checks passed: the tool lists of the discovery run and of the run of a question held no built-in tool except ToolSearch, and a connected service offered each of the seven tools. The fixed list held those seven tools on 2026-12-05. It has grown since (`ALLOWED_MCP_TOOLS`, PRODUCT.md §28.4), and the dated checks above do not cover the later entries. Each `-p` run also gets `MCP_CONNECTION_NONBLOCKING=0` and `MCP_CONNECT_TIMEOUT_MS=10000`, so its startup waits up to 10 seconds for MCP servers; `claude auth status` connects to none and does not wait. The working directory is `agent/` under the application data directory, which holds no project settings. Before every request, `claude auth status`, which asks no model, must report `claude.ai`. A request stops after 10 minutes or 16 MiB of output; a stopped process that has not exited 5 seconds after SIGTERM gets SIGKILL, and a child stays in the quit list until it exits. A request resolves at the first `result` event; once its signal is aborted, `runClaude` reads nothing more from the stream, so a result already on its way is dropped. Parsing reads only documented fields and treats each as optional (`agentUsage`, `agentActivity`, `contextTokens`).

#### 17.2.1 Tool Policy

Every run passes `--tools ToolSearch`, so no other built-in tool exists in it, including web search, tools that need no approval and tools a later Claude Code release adds. Tree does not rely on that alone: `toolListProblem` checks the `tools` of every run's init event. A built-in tool outside `BUILT_IN_TOOLS`, or a list that is not an array of names, stops the run at that event and fails it with the reason. A run also stops when an `assistant`, `user` or `result` event arrives before a checked init event (`followsToolList`), so Tree takes nothing that a model wrote from an unchecked run. A run that fails the check rejects with a `ToolListError`. `discoverMcpRules` passes that error of the discovery run on, unlike its other failures, so the request starts no process and its question reaches no Claude Code that fails the check. A request whose own run fails the check clears the session's discovery result, so the next request and the next `toolPolicy()` call discover again first. The check detects a Claude Code that no longer applies `--tools`, for example after an update. It does not judge MCP tools, which the deny rules and the hook cover. A discovery run with the same arguments sends `/theme`, a built-in command that `-p` mode cannot run and that Claude Code documents as returning without a model turn, reads the tool list from the `system/init` event, the stream's first event, and stops the process. MCP servers, including claude.ai connectors, connect in the background by default and init lists only connected servers' tools, which is why every run waits for them (§17.2, Process). Discovery runs once per application session; the MCP tools that a request's own init event lists are added to the rules for later requests, so a server that connected late becomes usable without another discovery. A server can also connect, or change its tools, while a run continues, and Claude Code then offers its tools in that run. So each request passes `--settings` with a PreToolUse hook (`REQUEST_SETTINGS`): its matcher (`refusedMcpToolMatcher`) is every MCP tool name except the fixed list, and its command exits with code 2, which blocks the call even when a permission rule allows it. The owner confirmed with the real CLI that the hook loads with `--setting-sources project,local` and blocks a call that `--allowedTools` allows. `disableAllHooks: false` keeps a lower settings level from turning it off; only a managed setting can. A run that has settled passes no later event to its handler. Requests pass `--disable-slash-commands`, so node text that starts with `/` stays a question; discovery leaves it out because it needs its command. `ALLOWED_MCP_TOOLS` is the fixed list of PRODUCT.md §28.4: exact names of claude.ai connector tools, changed only in code. `mcpToolRules` splits the session's MCP tools into those the list names and every other one; no rule reads a tool's name for its meaning. Each request passes `ToolSearch` and the listed MCP tools that a connected server offers to `--allowedTools`, and the built-in command, file, MCP-resource, WebSearch and WebFetch tools and every other MCP tool to `--disallowedTools`, all by exact name. An MCP tool without an allow rule needs approval, which nobody can give in `-p` mode, so a failed discovery leaves every MCP tool unusable. `--setting-sources project,local` leaves user settings out; deny rules outrank allow rules from the remaining levels. The policy must stay a deny-by-name list with the hook's exact allow list: a server-wide allow rule in any setting must not reach a tool outside the list. The Tree menu's tool-access item sends the result of `toolPolicy()` to the renderer as an `agentToolsRequested` notification (`AgentToolAccess`): the allowed tools and the listed tools that no server offers, or the reason when the discovery run fails or its tool list fails the check. `src/renderer/agent-tools-dialog.ts` shows it in an inline modal dialog built like About Tree, whose lists scroll, and reports its open state through the same `setRendererModalOpen` IPC. It names no denied tool.

#### 17.2.2 Requests and Limits

A conversation key is the question's parent id, or `top-level`; it names the question's list and orders its requests. A request keeps the key it was sent with when its question moves; `cancelAgentRequest` finds it from the question itself or from any node of that list. `ask` refuses a fifth concurrent request; requests of one key run one after another. Every request is a new Claude session: no run passes `--resume`, and main keeps no session id. In the renderer, `EditorStore.evaluateWithAgent` applies the same limit and allows one pending request per key before IPC, records the requesting workspace tab, drops an answer that arrives after its cancel, and inserts the answer through `agentAnswerOutline` in `src/domain/agent-answer.ts` and `insertSubtreeSiblings`, which copies the path to the root once for the whole answer, as one structural change. `agentAnswerOutline` makes an address a link only when `isAllowedAnswerLink` accepts it (PRODUCT.md §28.2), so the rule is domain logic that needs no Electron. `AgentStatus.tsx` renders the active tab's pending line and marks waiting bullets through one constructed style sheet, which the content security policy allows.

Performance assessment (PRODUCT.md §22.1): each request runs `claude auth status` and one external request process, whose hook runs a shell builtin only for a refused MCP call; Tree's own work is line parsing of the stream and, for an answer, one structural insertion that marks a persisted change for the autosave like other structural edits. Discovery runs once per application session; while an MCP server is slow to connect, a run's startup can wait up to 10 seconds, so the first request of a session, which follows discovery, can wait up to 20 seconds. Main retains nothing per asked parent after its request settles; the store retains at most four request views and one notice per workspace tab. The status line re-renders once per second only while the active tab has a pending request. Editing and navigation paths do no Claude work besides one boolean check on `Cmd+P`.
