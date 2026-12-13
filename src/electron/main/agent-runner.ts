import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { delimiter, join } from 'node:path'
import type { AgentAnswer, AgentUsage } from '../../shared/agent-types'

// Asks the local Claude Code CLI about node text in headless mode (`docs/PRODUCT.md` §28,
// `docs/ARCHITECTURE.md`, Claude Code process).

const REQUEST_TIMEOUT_MS = 10 * 60 * 1000
const DISCOVERY_TIMEOUT_MS = 60 * 1000
const AUTH_STATUS_TIMEOUT_MS = 10_000
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024
/** How long a stopped process may take to exit after SIGTERM before it is killed. */
export const KILL_DELAY_MS = 5000

/**
 * Security policy (`docs/PRODUCT.md` §28.4): Claude may answer and use the connector tools of
 * `ALLOWED_MCP_TOOLS`, and nothing else. Web search is denied because a search query can carry the
 * text of a private document to the search service; WebFetch because a URL can carry it to any site.
 * Tools outside the allowlist are denied in `-p` mode, as nobody can approve them; the deny list
 * names the built-in tools that need no approval (local reads) or that a project setting could
 * allow. Deny rules outrank allow rules from every settings level.
 *
 * `--tools` limits the built-in tools to this list, so a built-in tool that needs no approval, or one
 * a later Claude Code release adds, is unavailable unless named here. ToolSearch is also allowed, so
 * it does not wait for an approval that `-p` mode cannot give. It only loads the definitions of
 * deferred MCP tools, which their own rules still govern. Tree does not rely on Claude Code applying
 * `--tools`: it checks the tool list that every run reports (`toolListProblem`).
 */
const BUILT_IN_TOOLS = ['ToolSearch']
/**
 * The MCP tools Claude may use, by exact name: reads and searches of Jira, Confluence, Google Docs,
 * Google Drive and Slack through the claude.ai connectors. The list is fixed in code, so a tool that a service adds or renames, or any
 * tool of another service, stays denied until this list names it. A name is not proof of what a tool
 * does: the Product Owner approves each entry, and the permissions that the user gave the connector
 * in its service decide what a tool can change.
 */
export const ALLOWED_MCP_TOOLS: readonly string[] = [
  'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources',
  'mcp__claude_ai_Atlassian__getJiraIssue',
  'mcp__claude_ai_Atlassian__listJiraIssueComments',
  'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql',
  'mcp__claude_ai_Atlassian__getConfluenceContent',
  'mcp__claude_ai_Atlassian__searchConfluence',
  'mcp__claude_ai_Atlassian__search',
  'mcp__claude_ai_Google_Docs__read_doc',
  'mcp__claude_ai_Google_Drive__search_files',
  'mcp__claude_ai_Google_Drive__list_recent_files',
  'mcp__claude_ai_Google_Drive__read_file_content',
  'mcp__claude_ai_Slack__slack_search_public',
  'mcp__claude_ai_Slack__slack_search_public_and_private',
  'mcp__claude_ai_Slack__slack_search_channels',
  'mcp__claude_ai_Slack__slack_search_users',
  'mcp__claude_ai_Slack__slack_read_channel',
  'mcp__claude_ai_Slack__slack_read_thread',
  'mcp__claude_ai_Slack__slack_read_canvas',
  'mcp__claude_ai_Slack__slack_read_user_profile',
  'mcp__claude_ai_Slack__slack_search_emojis',
  'mcp__claude_ai_Slack__slack_read_file',
  'mcp__claude_ai_Slack__slack_list_channel_members',
  'mcp__claude_ai_Slack__slack_list_user_channels',
  'mcp__claude_ai_Slack__slack_get_reactions',
  'mcp__claude_ai_Slack__slack_read_list',
]
const DISALLOWED_TOOLS = [
  'Bash',
  'BashOutput',
  'KillShell',
  'PowerShell',
  'Edit',
  'MultiEdit',
  'Write',
  'NotebookEdit',
  'NotebookRead',
  'Read',
  'Glob',
  'Grep',
  'LS',
  'WebSearch',
  'WebFetch',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
]
/**
 * The discovery prompt: a built-in command that `-p` mode cannot run. Claude Code documents that such
 * a command returns without a model turn, so reading the tool list costs no tokens.
 */
const DISCOVERY_PROMPT = '/theme'
/** All agent requests of the application together; checked in the main process. */
const MAX_REQUESTS = 4
/** What Claude reads when Tree refuses an MCP tool call. */
const MCP_REFUSAL = 'Tree allows only the tools of its fixed list.'
/** Why Tree stops a run whose tool list it cannot read. */
const NO_TOOL_LIST = 'Claude Code did not report its tools.'
/** How many tool names a failure names, so that the status bar and the dialog can show it. */
const MAX_NAMED_TOOLS = 5

/**
 * Why a run must stop, from the tool list of its init event, or `undefined` when the list is what
 * Tree's arguments ask for. `--tools` leaves `BUILT_IN_TOOLS` as the only built-in tools, and every
 * MCP tool has a rule by its name and the hook of `REQUEST_SETTINGS`. Any other built-in tool in the
 * list therefore means that Claude Code does not apply the arguments as documented, for example
 * after an update, and the deny list names only the built-in tools that Tree knows. A list that
 * Tree cannot read is refused too: Tree then cannot tell what the run may use.
 */
export function toolListProblem(tools: unknown): string | undefined {
  if (!Array.isArray(tools)) return NO_TOOL_LIST
  const unexpected: string[] = []
  for (const tool of tools) {
    if (typeof tool !== 'string') return NO_TOOL_LIST
    if (!tool.startsWith('mcp__') && !BUILT_IN_TOOLS.includes(tool)) unexpected.push(tool)
  }
  if (unexpected.length === 0) return undefined

  const more = unexpected.length - MAX_NAMED_TOOLS
  const names = `${unexpected.slice(0, MAX_NAMED_TOOLS).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
  return `Claude Code offers ${unexpected.length === 1 ? 'a tool' : 'tools'} that Tree does not allow: ${names}.`
}

/** The failure of a run that Tree stopped because of its tool list (`toolListProblem`). */
class ToolListError extends Error {}

/**
 * Whether a model wrote the event, or the event ends a run. Claude Code reports the tools of a run
 * before the first such event, so one that arrives without a tool list stops the run.
 */
function followsToolList(event: StreamEvent): boolean {
  return event.type === 'assistant' || event.type === 'user' || event.type === 'result'
}

/**
 * A hook matcher, a JavaScript regular expression tested against the tool name, for every MCP tool
 * except the exact names given.
 */
export function refusedMcpToolMatcher(allowed: readonly string[]): string {
  if (allowed.length === 0) return '^mcp__'
  const names = allowed.map((tool) => tool.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return `^(?!(?:${names.join('|')})$)mcp__`
}

export interface McpToolRules {
  readonly allowed: string[]
  readonly denied: string[]
}

/** The `haiku` alias resolves to the newest Haiku; the effort variable outranks every user setting. */
const CLAUDE_MODEL = 'haiku'
const CLAUDE_EFFORT = 'medium'

export interface AgentRunnerOptions {
  homeDirectory: string
  workingDirectory: string
  /** The E2E suite's fake CLI; main passes it only to an unpackaged application. */
  binaryOverride?: string | undefined
}

interface Environment {
  binary: string
  env: NodeJS.ProcessEnv
}

interface StreamEvent {
  type?: unknown
  subtype?: unknown
  tools?: unknown
  result?: unknown
  is_error?: unknown
  errors?: unknown
  usage?: unknown
  modelUsage?: unknown
  duration_ms?: unknown
  permission_denials?: unknown
  message?: unknown
}

/** Tokens the model read in one API call: its context at that point. */
function contextTokens(event: StreamEvent): number | undefined {
  const usage = record(record(event.message)?.usage)
  if (usage === undefined) return undefined
  return count(usage.input_tokens) + count(usage.cache_read_input_tokens) + count(usage.cache_creation_input_tokens)
}

function shortened(text: string, length = 60): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= length ? line : `${line.slice(0, length - 1)}…`
}

/** `mcp__claude_ai_Gmail__search` reads as `Gmail: search`. */
function toolLabel(name: string): string {
  const mcp = /^mcp__(?:claude_ai_)?(.+?)__(.+)$/.exec(name)
  return mcp === null ? name : `${mcp[1]!.replace(/_/g, ' ')}: ${mcp[2]!.replace(/_/g, ' ')}`
}

/** What a tool call works on: the search query, the page's host, the file or the pattern. */
function toolSubject(input: Record<string, unknown> | undefined): string | undefined {
  if (input === undefined) return undefined
  if (typeof input.url === 'string') {
    try {
      return new URL(input.url).host
    } catch {
      return undefined
    }
  }
  for (const key of ['query', 'pattern', 'file_path', 'path']) {
    const value = input[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

/** A short description of what a stream event shows the agent doing, such as `WebSearch: query`. */
export function agentActivity(event: StreamEvent): string | undefined {
  const content = record(event.message)?.content
  if (!Array.isArray(content)) return undefined
  if (event.type === 'user') {
    return content.some((item) => record(item)?.type === 'tool_result') ? 'reading tool results' : undefined
  }
  if (event.type !== 'assistant') return undefined
  // The latest block of the message is what the agent is doing now.
  for (const item of content.toReversed()) {
    const block = record(item)
    if (block?.type === 'tool_use' && typeof block.name === 'string') {
      const subject = toolSubject(record(block.input))
      return shortened(subject === undefined ? toolLabel(block.name) : `${toolLabel(block.name)}: ${subject}`)
    }
    if (block?.type === 'text') return 'writing the answer'
    if (block?.type === 'thinking') return 'thinking'
  }
  return undefined
}

/** The model's context window, from the result's per-model usage. */
function contextWindow(result: StreamEvent, model: string | undefined): number | undefined {
  if (model === undefined) return undefined
  const size = record(record(result.modelUsage)?.[model])?.contextWindow
  return typeof size === 'number' && size > 0 ? size : undefined
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** Reads the result event's usage; every field is optional because the CLI may change its shape. */
export function agentUsage(result: StreamEvent): AgentUsage | undefined {
  const usage = record(result.usage)
  if (usage === undefined) return undefined
  const models = Object.entries(record(result.modelUsage) ?? {})
  const model = models.sort(
    ([, left], [, right]) => count(record(right)?.outputTokens) - count(record(left)?.outputTokens),
  )[0]?.[0]
  return {
    ...(model === undefined ? {} : { model }),
    inputTokens:
      count(usage.input_tokens) + count(usage.cache_read_input_tokens) + count(usage.cache_creation_input_tokens),
    outputTokens: count(usage.output_tokens),
    ...(typeof result.duration_ms === 'number' ? { durationMs: result.duration_ms } : {}),
    deniedTools: Array.isArray(result.permission_denials) ? result.permission_denials.length : 0,
  }
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function searchPath(homeDirectory: string): string[] {
  return [
    join(homeDirectory, '.local/bin'),
    join(homeDirectory, '.claude/local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ]
}

function findClaude(homeDirectory: string, override: string | undefined): string | undefined {
  // The user's shell environment is never consulted.
  // An override, even an empty one, is the only path tried: a test never falls back to a real command.
  if (override !== undefined) return override !== '' && isExecutable(override) ? override : undefined
  return searchPath(homeDirectory)
    .map((directory) => join(directory, 'claude'))
    .find(isExecutable)
}

/**
 * The agent's whole environment. Nothing is inherited from Tree's process or the user's shell, so
 * no API key, token, gateway, provider switch or other user variable reaches the agent, and Claude
 * Code falls back to the subscription login stored in the Keychain.
 *
 * The switches keep a run to the question and its allowed tools, as Claude Code documents them.
 * `CLAUDE_CODE_DISABLE_ATTACHMENTS` keeps `@path` in node text as text instead of attaching a local
 * file; Claude Code ignores it in project and local settings, so it must be a variable. The next two
 * keep CLAUDE.md and memory files out of the request. `CLAUDE_CODE_SKIP_PROMPT_HISTORY` stores no
 * prompt history or transcript, and the last one sends no telemetry, error report or update request.
 */
function agentEnvironment(homeDirectory: string): NodeJS.ProcessEnv {
  const { username } = userInfo()
  return {
    HOME: homeDirectory,
    USER: username,
    LOGNAME: username,
    TMPDIR: tmpdir(),
    LANG: 'en_US.UTF-8',
    PATH: searchPath(homeDirectory).join(delimiter),
    CLAUDE_CODE_EFFORT_LEVEL: CLAUDE_EFFORT,
    CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  }
}

/**
 * MCP servers, including claude.ai connectors, connect in the background by default, and a run
 * starts with only the tools of servers connected by then. A `-p` run's startup waits for them, up
 * to 10 s; `claude auth status` connects to no server and does not wait.
 */
const MCP_WAIT_ENVIRONMENT = { MCP_CONNECTION_NONBLOCKING: '0', MCP_CONNECT_TIMEOUT_MS: '10000' }

/** Reads `authMethod` from `claude auth status`, for example `claude.ai` or `api_key_helper`. */
function authMethod(binary: string, env: NodeJS.ProcessEnv, cwd: string): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile(
      binary,
      ['auth', 'status'],
      { cwd, env, timeout: AUTH_STATUS_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 },
      (_error, stdout) => {
        try {
          const status = JSON.parse(String(stdout)) as { authMethod?: unknown }
          resolve(typeof status.authMethod === 'string' ? status.authMethod : 'unknown')
        } catch {
          resolve('unknown')
        }
      },
    )
    child.stdin?.end()
  })
}

/**
 * Splits the session's MCP tools into those of the fixed list and every other one. Each other tool
 * is denied by exact name, so a server-wide allow rule from any settings level cannot reach it.
 */
export function mcpToolRules(tools: unknown): McpToolRules {
  const allowed: string[] = []
  const denied: string[] = []
  if (!Array.isArray(tools)) return { allowed, denied }
  for (const tool of tools) {
    if (typeof tool !== 'string' || !tool.startsWith('mcp__')) continue
    if (ALLOWED_MCP_TOOLS.includes(tool)) allowed.push(tool)
    else denied.push(tool)
  }
  return { allowed, denied }
}

/** Both sets of rules together, each tool once. A tool's classification depends only on its name. */
function mergeMcpRules(first: McpToolRules, second: McpToolRules): McpToolRules {
  return {
    allowed: [...new Set([...first.allowed, ...second.allowed])],
    denied: [...new Set([...first.denied, ...second.denied])],
  }
}

const CANCELED_MESSAGE = 'The request was canceled.'

/**
 * Runs one preparation step of a request, which starts no step once the request is canceled and
 * stops waiting for a running one at once. The abandoned step ends by itself: the login check is
 * bounded, and the discovery run belongs to the runner and serves the next request.
 */
function untilCanceled<T>(step: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return step()
  return new Promise<T>((resolve, reject) => {
    const cancel = (): void => reject(new Error(CANCELED_MESSAGE))
    if (signal.aborted) {
      cancel()
      return
    }

    signal.addEventListener('abort', cancel, { once: true })
    const release = (): void => signal.removeEventListener('abort', cancel)
    const running = step()
    // Settling a promise that the cancel already rejected does nothing, so the step's own failure is handled.
    void running.then(resolve, reject)
    void running.then(release, release)
  })
}

function parseEvent(line: string): StreamEvent | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return value !== null && typeof value === 'object' ? (value as StreamEvent) : undefined
  } catch {
    return undefined
  }
}

/**
 * Runs `claude -p` with stream-json output and calls `onEvent` for each event until the run settles.
 * Returning `true` from `onEvent` stops the process early. Rejects when the process fails without a
 * result event.
 */
function runClaude(
  { binary, env }: Environment,
  cwd: string,
  args: string[],
  prompt: string,
  timeout: number,
  children: Set<ChildProcess>,
  onEvent: (event: StreamEvent) => boolean,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      binary,
      ['-p', '--output-format', 'stream-json', '--verbose', '--model', CLAUDE_MODEL, ...args],
      {
        cwd,
        env: { ...env, ...MCP_WAIT_ENVIRONMENT },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    )
    children.add(child)
    let buffered = ''
    let received = 0
    let stderr = ''
    let stopped = false
    let settled = false

    const stop = (): void => {
      if (stopped) return
      stopped = true
      child.kill('SIGTERM')
      // A process that ignores SIGTERM must still end, so its request settles and frees its slot.
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, KILL_DELAY_MS).unref()
    }
    const timer = setTimeout(stop, timeout)
    const abort = (): void => stop()
    signal?.addEventListener('abort', abort)
    if (signal?.aborted === true) stop()
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (error === undefined) resolve()
      else reject(error)
    }

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      // A settled run, or a canceled request, takes nothing more from the stream, not even a result
      // already on its way.
      if (settled || signal?.aborted === true) return
      received += chunk.length
      if (received > MAX_OUTPUT_BYTES) {
        stop()
        finish(new Error('Claude returned too much output.'))
        return
      }
      buffered += chunk
      let newline = buffered.indexOf('\n')
      while (newline >= 0) {
        const line = buffered.slice(0, newline).trim()
        buffered = buffered.slice(newline + 1)
        const event = line === '' ? undefined : parseEvent(line)
        if (event !== undefined && onEvent(event)) {
          stop()
          finish()
          return
        }
        newline = buffered.indexOf('\n')
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 64 * 1024) stderr += chunk
    })
    child.on('error', (error) => {
      children.delete(child)
      finish(error)
    })
    child.on('close', () => {
      // A stopped process stays reachable from `cancelAll` until it has exited.
      children.delete(child)
      const last =
        settled || signal?.aborted === true || buffered.trim() === '' ? undefined : parseEvent(buffered.trim())
      if (last !== undefined && onEvent(last)) finish()
      else if (stopped && signal?.aborted) finish(new Error(CANCELED_MESSAGE))
      else if (stopped) finish(new Error('Claude did not answer in time.'))
      else finish(new Error(stderr.trim().split('\n').at(-1) || 'Claude stopped without an answer.'))
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(prompt)
  })
}

export function createAgentRunner({ homeDirectory, workingDirectory, binaryOverride }: AgentRunnerOptions) {
  /**
   * Arguments of every run. User settings (terminal permissions, hooks, plugins) do not apply, only
   * the listed built-in tools exist, and `--no-session-persistence` tells Claude Code to store no
   * session transcript: a transcript would keep the text of every document a tool returned in plain
   * text under `~/.claude/projects/`.
   */
  const BASE_ARGUMENTS = [
    '--setting-sources',
    'project,local',
    '--tools',
    BUILT_IN_TOOLS.join(','),
    '--no-session-persistence',
  ]

  /**
   * The `--settings` of a request. Its PreToolUse hook refuses each call of an MCP tool outside the
   * fixed list when Claude makes it, so a tool that a server lists after the run started, or one that
   * a server-wide allow rule from a settings level permits, is refused too. Exit code 2 blocks a call
   * even when a permission rule allows it; the owner confirmed this with the real CLI. Only a managed
   * setting can turn the hook off.
   */
  const REQUEST_SETTINGS = JSON.stringify({
    disableAllHooks: false,
    hooks: {
      PreToolUse: [
        {
          matcher: refusedMcpToolMatcher(ALLOWED_MCP_TOOLS),
          hooks: [{ type: 'command', command: `echo '${MCP_REFUSAL}' >&2; exit 2` }],
        },
      ],
    },
  })

  const children = new Set<ChildProcess>()
  let mcpRules: Promise<McpToolRules> | undefined
  /** Tools that the init events of requests listed, such as those of a server that connected late. */
  let learnedRules: McpToolRules = { allowed: [], denied: [] }

  /**
   * Finds Claude Code and checks its login before every run, because the user can switch the login
   * in a terminal at any time. `claude auth status` asks no model, so the check costs no tokens.
   */
  const resolveEnvironment = async (): Promise<Environment> => {
    const binary = findClaude(homeDirectory, binaryOverride)
    if (binary === undefined) throw new Error('Claude Code was not found. Install the `claude` command.')
    const env = agentEnvironment(homeDirectory)
    mkdirSync(workingDirectory, { recursive: true })
    // A user-level `apiKeyHelper` still outranks the login and cannot be switched off from the
    // command line, so the run is refused unless Claude Code reports the claude.ai login.
    const method = await authMethod(binary, env, workingDirectory)
    if (method !== 'claude.ai')
      throw new Error(
        method === 'none'
          ? 'Claude Code is not logged in. Run `claude` and use /login with your subscription.'
          : `Claude Code must use your subscription login, but it uses ${method}.`,
      )
    return { binary, env }
  }

  /**
   * Reads the session's tool names from the init event, the stream's first event, of a run whose
   * prompt asks no model (`DISCOVERY_PROMPT`); the run stops there. Once per application session;
   * a failed run, or one whose tool list has a problem (`toolListProblem`), rejects, and the next
   * call runs again. So does the call after a request whose own tool list had a problem.
   */
  const discover = (current: Environment): Promise<McpToolRules> => {
    if (mcpRules !== undefined) return mcpRules
    const run = (async () => {
      const init: { tools?: unknown } = {}
      await runClaude(
        current,
        workingDirectory,
        [...BASE_ARGUMENTS, '--disallowedTools', DISALLOWED_TOOLS.join(',')],
        DISCOVERY_PROMPT,
        DISCOVERY_TIMEOUT_MS,
        children,
        (event) => {
          if (event.type === 'system' && event.subtype === 'init') {
            init.tools = event.tools
            return true
          }
          // A run that writes such an event first has reported no tools; it stops without a list.
          return followsToolList(event)
        },
      )
      const problem = toolListProblem(init.tools)
      if (problem !== undefined) throw new ToolListError(problem)
      return mcpToolRules(init.tools)
    })()
    mcpRules = run
    // A request can already have replaced this run (`askOnce`); a failure forgets only itself.
    run.catch(() => {
      if (mcpRules === run) mcpRules = undefined
    })
    return run
  }

  /**
   * The rules of a request: the discovered tools and the tools that the init events of earlier
   * requests listed (`learnedRules`). Without the discovered rules, the request still runs: MCP
   * tools need an allow rule, so none is usable until a later retry. A discovery run whose tool list
   * Tree refused is different: Claude Code does not apply Tree's limits then, so the request fails
   * with that reason and its question reaches no process.
   */
  const discoverMcpRules = async (current: Environment): Promise<McpToolRules> => {
    const discovered = await discover(current).catch((error: unknown) => {
      if (error instanceof ToolListError) throw error
      return { allowed: [], denied: [] }
    })
    return mergeMcpRules(discovered, learnedRules)
  }
  let active = 0

  /** The latest request of each list; a list answers one prompt at a time. */
  const queues = new Map<string, Promise<unknown>>()

  /**
   * Answers one question in a Claude session of its own. No session is resumed, so the text that a
   * tool returned for one question is not sent again with a later one, and nothing has to be stored.
   *
   * A request passes three steps in order: the login check, the tool rules and the run of the
   * question. Canceling it ends either of the first two steps at once, so the request settles and
   * frees its slot without waiting for the login check or the discovery run, and no later step
   * starts. During the run, `runClaude` stops the process.
   */
  const askOnce = async (
    prompt: string,
    signal?: AbortSignal,
    onProgress?: (activity: string) => void,
  ): Promise<AgentAnswer> => {
    const current = await untilCanceled(() => {
      onProgress?.('starting')
      return resolveEnvironment()
    }, signal)
    const rules = await untilCanceled(() => discoverMcpRules(current), signal)
    if (signal?.aborted === true) throw new Error(CANCELED_MESSAGE)
    onProgress?.('waiting for the model')
    const received: { result?: StreamEvent; context?: number; problem?: string } = {}
    let toolsChecked = false
    await runClaude(
      current,
      workingDirectory,
      [
        ...BASE_ARGUMENTS,
        // Node text is a question: a leading `/` must not run a Claude Code command or skill.
        '--disable-slash-commands',
        '--permission-mode',
        'default',
        '--allowedTools',
        [...BUILT_IN_TOOLS, ...rules.allowed].join(','),
        '--disallowedTools',
        [...DISALLOWED_TOOLS, ...rules.denied].join(','),
        '--settings',
        REQUEST_SETTINGS,
      ],
      prompt,
      REQUEST_TIMEOUT_MS,
      children,
      (event) => {
        if (event.type === 'system' && event.subtype === 'init') {
          const problem = toolListProblem(event.tools)
          if (problem !== undefined) {
            received.problem = problem
            return true
          }
          toolsChecked = true
          // A server that connected after discovery becomes usable from the next request.
          learnedRules = mergeMcpRules(learnedRules, mcpToolRules(event.tools))
        }
        // Claude Code reports its tools before a model acts. Without a checked list, nothing that a
        // model wrote or called is taken from the run.
        if (!toolsChecked && followsToolList(event)) {
          received.problem = NO_TOOL_LIST
          return true
        }

        const context = event.type === 'assistant' ? contextTokens(event) : undefined
        if (context !== undefined) received.context = context
        const activity = agentActivity(event)
        if (activity !== undefined) onProgress?.(activity)
        if (event.type !== 'result') return false
        received.result = event
        return true
      },
      signal,
    )
    if (received.problem !== undefined) {
      // Claude Code does not apply Tree's limits now. The next request reads the tools again first,
      // in a discovery run, which asks no model, so its question reaches no such process.
      mcpRules = undefined
      throw new ToolListError(received.problem)
    }
    const result = received.result
    if (result === undefined) throw new Error('Claude stopped without an answer.')
    if (result.is_error === true || typeof result.result !== 'string') {
      const errors = Array.isArray(result.errors) ? result.errors.filter((item) => typeof item === 'string') : []
      throw new Error(
        typeof result.result === 'string' && result.result !== ''
          ? result.result
          : errors.join(' ') || String(result.subtype ?? 'Claude failed.'),
      )
    }
    const answerUsage = agentUsage(result)
    if (answerUsage === undefined) return { text: result.result }
    const size = contextWindow(result, answerUsage.model)
    const contextLeftPercent =
      size === undefined || received.context === undefined
        ? undefined
        : Math.max(0, Math.round(100 - (received.context * 100) / size))
    const usage: AgentUsage = {
      ...answerUsage,
      effort: CLAUDE_EFFORT,
      ...(contextLeftPercent === undefined ? {} : { contextLeftPercent }),
    }
    return { text: result.result, usage }
  }

  return {
    cancelAll(): void {
      for (const child of children) child.kill('SIGTERM')
      children.clear()
    },
    ask(
      prompt: string,
      conversation: string,
      signal?: AbortSignal,
      onProgress?: (activity: string) => void,
    ): Promise<AgentAnswer> {
      // The renderer limits requests too; this check holds even if the renderer misbehaves.
      if (active >= MAX_REQUESTS)
        return Promise.reject(new Error(`At most ${MAX_REQUESTS} agent requests can run at once.`))
      active += 1
      const previous = queues.get(conversation) ?? Promise.resolve()
      const request = previous.catch(() => undefined).then(() => askOnce(prompt, signal, onProgress))
      queues.set(conversation, request)
      void request
        .catch(() => undefined)
        .finally(() => {
          active -= 1
          if (queues.get(conversation) === request) queues.delete(conversation)
        })
      return request
    },
    /**
     * The tools Claude may use from Tree now, and the tools of the fixed list that no connected
     * service offers now, such as one that its service renamed; for the owner to check. Rejects when
     * Tree could not read the connected tools: a list would then name tools as not offered that a
     * service may offer.
     */
    async toolPolicy(): Promise<{ allowed: string[]; notOffered: string[] }> {
      const rules = mergeMcpRules(await discover(await resolveEnvironment()), learnedRules)
      return {
        allowed: [...BUILT_IN_TOOLS, ...rules.allowed],
        notOffered: ALLOWED_MCP_TOOLS.filter((tool) => !rules.allowed.includes(tool)),
      }
    },
  }
}
