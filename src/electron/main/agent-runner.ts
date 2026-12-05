import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { delimiter, join } from 'node:path'
import type { AgentAnswer, AgentUsage } from '../../shared/ipc'

// Asks the local Claude Code CLI about node text in headless mode (`docs/PRODUCT.md` §28,
// `docs/ARCHITECTURE.md`, Claude Code process).

const REQUEST_TIMEOUT_MS = 10 * 60 * 1000
const DISCOVERY_TIMEOUT_MS = 60 * 1000
const AUTH_STATUS_TIMEOUT_MS = 10_000
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024
/** How long a stopped process may take to exit after SIGTERM before it is killed. */
const KILL_DELAY_MS = 5000

/**
 * Security policy (`docs/PRODUCT.md` §28.4): Claude may answer, search the web and use MCP tools that only read.
 * Web search runs on Anthropic's servers, so it cannot send data to a site an attacker controls;
 * WebFetch could, by putting data into the URL it opens, so it is denied. Tools outside the
 * allowlist are denied in `-p` mode, as nobody can approve them; the deny list names the built-in
 * tools that need no approval (local reads) or that a project setting could allow. Deny rules
 * outrank allow rules from every settings level.
 *
 * `--tools` limits the built-in tools to this list, so a built-in tool that needs no approval, or one
 * a later Claude Code release adds, is unavailable unless named here. Both are also allowed, so
 * neither waits for an approval that `-p` mode cannot give. ToolSearch only loads the definitions
 * of deferred MCP tools, which their own rules still govern.
 */
const BUILT_IN_TOOLS = ['WebSearch', 'ToolSearch']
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
  'WebFetch',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
]
/**
 * Arguments of every run. User settings (terminal permissions, hooks, plugins) do not apply, and
 * only the listed built-in tools exist.
 */
const BASE_ARGUMENTS = ['--setting-sources', 'project,local', '--tools', BUILT_IN_TOOLS.join(',')]
/**
 * The discovery prompt: a built-in command that `-p` mode cannot run. Claude Code documents that such
 * a command returns without a model turn, so reading the tool list costs no tokens.
 */
const DISCOVERY_PROMPT = '/theme'
/** All agent requests of the application together; checked in the main process. */
const MAX_REQUESTS = 4
/** Runs of one request: the second starts when the first stopped for a new MCP tool (`askInConversation`). */
const REQUEST_RUNS = 2

/**
 * The first word of a tool that only reads. `fetch` is left out because a fetch tool can open any URL,
 * and `query` because a query tool can run SQL that changes data.
 */
const READ_VERBS = new Set(['get', 'list', 'search', 'read', 'find', 'view', 'describe', 'lookup', 'retrieve', 'count'])
/**
 * Words that mark a tool as one that changes, sends or opens something, wherever they appear. A tool
 * that opens a URL or web page is denied like WebFetch: the URL can carry data to any site.
 */
const WRITE_WORDS = new Set([
  'url',
  'urls',
  'uri',
  'http',
  'https',
  'web',
  'webpage',
  'browse',
  'browser',
  'scrape',
  'crawl',
  'visit',
  'sql',
  'exec',
  'eval',
  'send',
  'create',
  'update',
  'delete',
  'remove',
  'post',
  'write',
  'edit',
  'modify',
  'set',
  'add',
  'move',
  'archive',
  'share',
  'invite',
  'reply',
  'draft',
  'upload',
  'download',
  'publish',
  'mark',
  'label',
  'schedule',
  'cancel',
  'approve',
  'execute',
  'run',
  'call',
  'open',
  'navigate',
  'fetch',
  'import',
  'export',
  'copy',
  'rename',
  'trash',
  'restore',
  'react',
  'pin',
  'unpin',
  'join',
  'leave',
  'assign',
  'close',
  'merge',
  'submit',
  'save',
  'insert',
  'replace',
  'append',
  'batch',
  'forward',
  'subscribe',
  'unsubscribe',
  'notify',
  'comment',
])

/** `search_messages`, `getPage` and `list-files` split into lowercase words. */
function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase())
}

/**
 * Whether an MCP tool only reads, judged by its name: it starts with a read verb and has no word of
 * a change. Servers do not pass their read-only hints to the stream, so an unclear name is denied.
 */
export function isReadOnlyMcpTool(tool: string): boolean {
  const name = /^mcp__.+?__(.+)$/.exec(tool)?.[1]
  if (name === undefined) return false
  const words = nameWords(name)
  return words.length > 0 && READ_VERBS.has(words[0]!) && !words.some((word) => WRITE_WORDS.has(word))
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
  session_id?: unknown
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

/** What one run of a request received. */
interface RunEvents {
  result?: StreamEvent
  /** The latest model call's context tokens. */
  context?: number
  /** The init event's MCP rules, when it listed a tool that changes something and had no rule in the run. */
  unruled?: McpToolRules
}

/** Tokens the model read in one API call: its context at that point. */
function contextTokens(event: StreamEvent): number | undefined {
  const usage = record(record(event.message)?.usage)
  if (usage === undefined) return undefined
  return count(usage.input_tokens) + count(usage.cache_read_input_tokens) + count(usage.cache_creation_input_tokens)
}

/** Reads the signal now; a function call keeps TypeScript from narrowing across awaits. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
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
 * Splits the session's MCP tools into exact-name allow and deny rules. Each tool that changes
 * something is denied by name, so a server-wide allow rule from any settings level cannot reach it.
 */
export function mcpToolRules(tools: unknown): McpToolRules {
  const allowed: string[] = []
  const denied: string[] = []
  if (!Array.isArray(tools)) return { allowed, denied }
  for (const tool of tools) {
    if (typeof tool !== 'string' || !tool.startsWith('mcp__')) continue
    if (isReadOnlyMcpTool(tool)) allowed.push(tool)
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
 * Returning `true` from `onEvent` stops the process early with SIGTERM; `'kill'` stops it with
 * SIGKILL at once, for a run that must not go on to a model turn. Rejects when the process fails
 * without a result event.
 */
function runClaude(
  { binary, env }: Environment,
  cwd: string,
  args: string[],
  prompt: string,
  timeout: number,
  children: Set<ChildProcess>,
  onEvent: (event: StreamEvent) => boolean | 'kill',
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

    const stop = (kill = false): void => {
      if (stopped) return
      stopped = true
      child.kill(kill ? 'SIGKILL' : 'SIGTERM')
      if (kill) return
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
        const outcome = event === undefined ? false : onEvent(event)
        if (outcome !== false) {
          stop(outcome === 'kill')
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
      if (last !== undefined && onEvent(last) !== false) finish()
      else if (stopped && signal?.aborted) finish(new Error('The request was canceled.'))
      else if (stopped) finish(new Error('Claude did not answer in time.'))
      else finish(new Error(stderr.trim().split('\n').at(-1) || 'Claude stopped without an answer.'))
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(prompt)
  })
}

export function createAgentRunner({ homeDirectory, workingDirectory, binaryOverride }: AgentRunnerOptions) {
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
   * the tools that later requests' init events list are added (`learnedRules`).
   */
  const discoverMcpRules = async (current: Environment): Promise<McpToolRules> => {
    mcpRules ??= (async () => {
      let rules: McpToolRules = { allowed: [], denied: [] }
      await runClaude(
        current,
        workingDirectory,
        [...BASE_ARGUMENTS, '--disallowedTools', DISALLOWED_TOOLS.join(',')],
        DISCOVERY_PROMPT,
        DISCOVERY_TIMEOUT_MS,
        children,
        (event) => {
          if (event.type !== 'system' || event.subtype !== 'init') return false
          rules = mcpToolRules(event.tools)
          return true
        },
      )
      return rules
    })()
    // Without the rules, the request still runs: MCP tools need an allow rule, so none is usable
    // until a later retry.
    mcpRules.catch(() => (mcpRules = undefined))
    const discovered = await mcpRules.catch(() => ({ allowed: [], denied: [] }))
    return mergeMcpRules(discovered, learnedRules)
  }
  let active = 0

  /** Claude session ids by conversation key; kept in memory for this application session. */
  const sessions = new Map<string, string>()
  /** Tokens of every answer in each conversation's current session. */
  const sessionTokens = new Map<string, number>()
  /** The latest request of each conversation; a conversation answers one prompt at a time. */
  const queues = new Map<string, Promise<unknown>>()

  const askInConversation = async (
    prompt: string,
    conversation: string,
    signal?: AbortSignal,
    onProgress?: (activity: string) => void,
  ): Promise<AgentAnswer> => {
    onProgress?.('starting')
    const current = await resolveEnvironment()
    const session = sessions.get(conversation)

    /** One run of the request with the given rules. */
    const run = async (rules: McpToolRules): Promise<RunEvents> => {
      const received: RunEvents = {}
      const ruled = new Set(rules.denied)
      try {
        await runClaude(
          current,
          workingDirectory,
          [
            ...(session === undefined ? [] : ['--resume', session]),
            ...BASE_ARGUMENTS,
            // Node text is a question: a leading `/` must not run a Claude Code command or skill.
            '--disable-slash-commands',
            '--permission-mode',
            'default',
            '--allowedTools',
            [...BUILT_IN_TOOLS, ...rules.allowed].join(','),
            '--disallowedTools',
            [...DISALLOWED_TOOLS, ...rules.denied].join(','),
          ],
          prompt,
          REQUEST_TIMEOUT_MS,
          children,
          (event) => {
            if (event.type === 'system' && event.subtype === 'init') {
              // A server that connected after discovery becomes usable from the next request.
              const listed = mcpToolRules(event.tools)
              learnedRules = mergeMcpRules(learnedRules, listed)
              // A server-wide allow rule from a settings level could reach a tool that changes
              // something and has no deny rule in this run. The init event comes before the model
              // can call a tool, so the run is killed here, without waiting for a graceful exit.
              if (listed.denied.some((tool) => !ruled.has(tool))) {
                received.unruled = listed
                return 'kill'
              }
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
      } catch (error) {
        // A session that cannot be resumed must not block the conversation: the next prompt starts anew.
        // A canceled request keeps its session, so the dialog continues.
        if (!isAborted(signal)) {
          sessions.delete(conversation)
          sessionTokens.delete(conversation)
        }
        throw error
      }
      return received
    }

    let rules = await discoverMcpRules(current)
    let received: RunEvents = {}
    // A run stopped for a new tool that changes something starts again once, with that tool denied.
    for (let attempt = 1; attempt <= REQUEST_RUNS; attempt += 1) {
      if (signal?.aborted === true) throw new Error('The request was canceled.')
      onProgress?.('waiting for the model')
      received = await run(rules)
      if (received.unruled === undefined) break
      rules = mergeMcpRules(rules, received.unruled)
    }
    if (received.unruled !== undefined) throw new Error('New MCP tools appeared while Claude was starting. Ask again.')
    const result = received.result
    if (result === undefined) throw new Error('Claude stopped without an answer.')
    if (typeof result.session_id === 'string') {
      // A new session id means a new session, so its total starts again.
      if (result.session_id !== session) sessionTokens.delete(conversation)
      sessions.set(conversation, result.session_id)
    }
    const answerUsage = agentUsage(result)
    const total =
      (sessionTokens.get(conversation) ?? 0) +
      (answerUsage === undefined ? 0 : answerUsage.inputTokens + answerUsage.outputTokens)
    sessionTokens.set(conversation, total)
    if (result.is_error === true || typeof result.result !== 'string') {
      if (session !== undefined && typeof result.session_id !== 'string') {
        sessions.delete(conversation)
        sessionTokens.delete(conversation)
      }
      const errors = Array.isArray(result.errors) ? result.errors.filter((item) => typeof item === 'string') : []
      throw new Error(
        typeof result.result === 'string' && result.result !== ''
          ? result.result
          : errors.join(' ') || String(result.subtype ?? 'Claude failed.'),
      )
    }
    if (answerUsage === undefined) return { text: result.result }
    const size = contextWindow(result, answerUsage.model)
    const contextLeftPercent =
      size === undefined || received.context === undefined
        ? undefined
        : Math.max(0, Math.round(100 - (received.context * 100) / size))
    const usage: AgentUsage = {
      ...answerUsage,
      sessionTokens: total,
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
      const request = previous
        .catch(() => undefined)
        .then(() => askInConversation(prompt, conversation, signal, onProgress))
      queues.set(conversation, request)
      void request
        .catch(() => undefined)
        .finally(() => {
          active -= 1
          if (queues.get(conversation) === request) queues.delete(conversation)
        })
      return request
    },
    /** The tools Claude may use from Tree, and the MCP tools it may not; for the owner to check. */
    async toolPolicy(): Promise<{ allowed: string[]; denied: string[] }> {
      const rules = await discoverMcpRules(await resolveEnvironment())
      return { allowed: [...BUILT_IN_TOOLS, ...rules.allowed], denied: [...DISALLOWED_TOOLS, ...rules.denied] }
    },
  }
}
