import { EventEmitter } from 'node:events'
import { execFile, spawn, type SpawnOptions } from 'node:child_process'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ALLOWED_MCP_TOOLS,
  KILL_DELAY_MS,
  agentActivity,
  agentUsage,
  createAgentRunner,
  mcpToolRules,
  refusedMcpToolMatcher,
  toolListProblem,
} from './agent-runner'

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }))
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  accessSync: vi.fn(),
  mkdirSync: vi.fn(),
}))

type StreamEvent = Parameters<typeof agentActivity>[0]
type Event = Record<string, unknown>

const BINARY = '/example/bin/claude'
const RUNNER_OPTIONS = { homeDirectory: '/home/example', workingDirectory: '/data/agent', binaryOverride: BINARY }
const BASE_ARGS = ['-p', '--output-format', 'stream-json', '--verbose', '--model', 'haiku']
const RUN_ARGS = ['--setting-sources', 'project,local', '--tools', 'ToolSearch', '--no-session-persistence']
const JIRA_ISSUE = 'mcp__claude_ai_Atlassian__getJiraIssue'
const CONFLUENCE_SEARCH = 'mcp__claude_ai_Atlassian__searchConfluence'
const GOOGLE_DOCUMENT = 'mcp__claude_ai_Google_Docs__read_doc'
/** Tools that the connectors offer and the fixed list does not name. */
const JIRA_CREATE = 'mcp__claude_ai_Atlassian__createJiraIssue'
const GOOGLE_UPDATE = 'mcp__claude_ai_Google_Docs__update_doc'
const DENIED_BUILT_IN_TOOLS = [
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
/** The hook of every request refuses each MCP tool outside the fixed list. */
const REFUSED_MATCHER =
  '^(?!(?:mcp__claude_ai_Atlassian__getAccessibleAtlassianResources|mcp__claude_ai_Atlassian__getJiraIssue|' +
  'mcp__claude_ai_Atlassian__listJiraIssueComments|mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql|' +
  'mcp__claude_ai_Atlassian__getConfluenceContent|mcp__claude_ai_Atlassian__searchConfluence|' +
  'mcp__claude_ai_Atlassian__search|mcp__claude_ai_Google_Docs__read_doc|' +
  'mcp__claude_ai_Google_Drive__search_files|mcp__claude_ai_Google_Drive__list_recent_files|' +
  'mcp__claude_ai_Google_Drive__read_file_content|mcp__claude_ai_Slack__slack_search_public|' +
  'mcp__claude_ai_Slack__slack_search_public_and_private|mcp__claude_ai_Slack__slack_search_channels|' +
  'mcp__claude_ai_Slack__slack_search_users|mcp__claude_ai_Slack__slack_read_channel|' +
  'mcp__claude_ai_Slack__slack_read_thread|mcp__claude_ai_Slack__slack_read_canvas|' +
  'mcp__claude_ai_Slack__slack_read_user_profile|mcp__claude_ai_Slack__slack_search_emojis|' +
  'mcp__claude_ai_Slack__slack_read_file|mcp__claude_ai_Slack__slack_list_channel_members|' +
  'mcp__claude_ai_Slack__slack_list_user_channels|mcp__claude_ai_Slack__slack_get_reactions|' +
  'mcp__claude_ai_Slack__slack_read_list)$)mcp__'
const FIXED_ENVIRONMENT = {
  HOME: '/home/example',
  USER: expect.any(String),
  LOGNAME: expect.any(String),
  TMPDIR: expect.any(String),
  LANG: 'en_US.UTF-8',
  PATH: [
    '/home/example/.local/bin',
    '/home/example/.claude/local',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ].join(':'),
  CLAUDE_CODE_EFFORT_LEVEL: 'medium',
  CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
}
/** Every `-p` run also waits for MCP servers to connect; `claude auth status` does not. */
const RUN_ENVIRONMENT = { ...FIXED_ENVIRONMENT, MCP_CONNECTION_NONBLOCKING: '0', MCP_CONNECT_TIMEOUT_MS: '10000' }
const SUBSCRIPTION_LOGIN = JSON.stringify({ authMethod: 'claude.ai' })

/** A `claude` process: the test writes its stream-json output and decides when it closes. */
class FakeChild extends EventEmitter {
  readonly stdout = Object.assign(new EventEmitter(), { setEncoding: vi.fn() })
  readonly stderr = Object.assign(new EventEmitter(), { setEncoding: vi.fn() })
  readonly stdin = Object.assign(new EventEmitter(), { end: vi.fn() })
  readonly kill = vi.fn((signal?: string) => {
    queueMicrotask(() => this.emit('close', null, signal))
    return true
  })

  constructor(
    readonly args: readonly string[],
    readonly options: SpawnOptions,
  ) {
    super()
  }

  emitEvents(...events: Event[]): void {
    this.stdout.emit('data', events.map((event) => `${JSON.stringify(event)}\n`).join(''))
  }
}

const children: FakeChild[] = []
let authStatus = SUBSCRIPTION_LOGIN

beforeEach(() => {
  children.length = 0
  authStatus = SUBSCRIPTION_LOGIN
  vi.mocked(accessSync).mockImplementation(() => undefined)
  vi.mocked(spawn).mockImplementation((...args: unknown[]) => {
    const child = new FakeChild(args[1] as string[], args[2] as SpawnOptions)
    children.push(child)
    return child as unknown as ReturnType<typeof spawn>
  })
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    const callback = args[3] as (error: Error | null, stdout: string) => void
    queueMicrotask(() => callback(null, authStatus))
    return { stdin: { end: vi.fn() } } as unknown as ReturnType<typeof execFile>
  })
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

function createRunner(options: Partial<Parameters<typeof createAgentRunner>[0]> = {}) {
  return createAgentRunner({ ...RUNNER_OPTIONS, ...options })
}

async function child(index: number): Promise<FakeChild> {
  await vi.waitFor(() => expect(children.length).toBeGreaterThan(index))
  return children[index]!
}

async function respond(index: number, ...events: Event[]): Promise<FakeChild> {
  const running = await child(index)
  running.emitEvents(...events)
  return running
}

/** The first event of a run: the tools that Claude Code offers in it. */
function init(tools: unknown = ['ToolSearch']): Event {
  return { type: 'system', subtype: 'init', tools }
}

/** Answers the discovery run, always the first process of a runner. */
function discover(tools: unknown[] = []): Promise<FakeChild> {
  return respond(0, { ...init(tools), session_id: 'discovery' })
}

/** Answers a request: its process reports its tools and then writes the events. */
function answer(index: number, ...events: Event[]): Promise<FakeChild> {
  return respond(index, init(), ...events)
}

function result(fields: Event = {}): Event {
  return { type: 'result', subtype: 'success', is_error: false, result: 'Answer', session_id: 'session-1', ...fields }
}

function assistant(usage: Event): Event {
  return { type: 'assistant', message: { content: [{ type: 'text', text: 'Partial answer' }], usage } }
}

function argument(running: FakeChild, flag: string): string | undefined {
  const index = running.args.indexOf(flag)
  return index < 0 ? undefined : running.args[index + 1]
}

/** Lets promise callbacks that run after an answer, such as releasing its slot, finish. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function assistantBlocks(...content: unknown[]): StreamEvent {
  return { type: 'assistant', message: { content } }
}

describe('ALLOWED_MCP_TOOLS', () => {
  // @requirement PRODUCT.md §28.4
  it('names exactly the tools that the owner approved', () => {
    // A change to this list changes what Claude may read, so it must be deliberate.
    expect(ALLOWED_MCP_TOOLS).toEqual([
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
    ])
  })
})

describe('mcpToolRules', () => {
  // @requirement PRODUCT.md §28.4
  it('allows the tools of the fixed list and ignores built-in tools and other values', () => {
    const tools = [CONFLUENCE_SEARCH, JIRA_CREATE, 'WebSearch', 'Read', 42, null, { name: JIRA_ISSUE }, GOOGLE_DOCUMENT]

    expect(mcpToolRules(tools)).toEqual({ allowed: [CONFLUENCE_SEARCH, GOOGLE_DOCUMENT], denied: [JIRA_CREATE] })
  })

  // @requirement PRODUCT.md §28.4
  it.each([
    ['a tool of a listed service whose name only reads', 'mcp__claude_ai_Atlassian__getConfluencePage'],
    ['a tool of a listed service that runs other tools', 'mcp__claude_ai_Atlassian__executeRead'],
    ['a tool of a listed service that changes a document', GOOGLE_UPDATE],
    ['a reading tool of another service', 'mcp__claude_ai_Mail__search_threads'],
    ['a listed tool name on another server', 'mcp__atlassian__getJiraIssue'],
    ['a listed tool name in another case', 'mcp__claude_ai_atlassian__getjiraissue'],
    ['a longer name that starts with a listed one', `${JIRA_ISSUE}Transitions`],
    ['a name that ends with a listed one', `mcp__proxy__${JIRA_ISSUE}`],
  ])('denies %s', (_name, tool) => {
    expect(mcpToolRules([tool])).toEqual({ allowed: [], denied: [tool] })
  })

  it.each([undefined, null, JIRA_ISSUE, { tools: [JIRA_ISSUE] }])('returns no rules for the tool list %j', (tools) => {
    expect(mcpToolRules(tools)).toEqual({ allowed: [], denied: [] })
  })
})

describe('refusedMcpToolMatcher', () => {
  const allowed = ['mcp__docs__search_pages', 'mcp__files__list-files', 'mcp__odd__get.item']
  // Claude Code tests a hook matcher with JavaScript's `RegExp.prototype.test`.
  const refuses = (matcher: string, tool: string) => new RegExp(matcher).test(tool)

  // @requirement PRODUCT.md §28.4
  it.each(allowed)('lets the allowed tool %s through', (tool) => {
    expect(refuses(refusedMcpToolMatcher(allowed), tool)).toBe(false)
  })

  // @requirement PRODUCT.md §28.4
  it.each([
    ['a tool that changes something', 'mcp__docs__create_page'],
    ['a tool of a server that connected during the run', 'mcp__late__search_items'],
    ['a longer name that starts with an allowed one', 'mcp__docs__search_pages_and_delete'],
    ['a name that a regular-expression dot would match', 'mcp__odd__getXitem'],
  ])('refuses %s', (_name, tool) => {
    expect(refuses(refusedMcpToolMatcher(allowed), tool)).toBe(true)
  })

  it('refuses every MCP tool when none is allowed, and no built-in tool', () => {
    expect(refuses(refusedMcpToolMatcher([]), 'mcp__docs__search_pages')).toBe(true)
    expect(refuses(refusedMcpToolMatcher(allowed), 'WebSearch')).toBe(false)
    expect(refuses(refusedMcpToolMatcher([]), 'ToolSearch')).toBe(false)
  })

  // @requirement PRODUCT.md §28.4
  it('lets exactly the fixed list through', () => {
    const matcher = refusedMcpToolMatcher(ALLOWED_MCP_TOOLS)

    expect(matcher).toBe(REFUSED_MATCHER)
    expect(ALLOWED_MCP_TOOLS.filter((tool) => refuses(matcher, tool))).toEqual([])
    // Writes of the listed services, and a longer name that starts with a listed one, stay refused.
    const refused = [
      JIRA_CREATE,
      GOOGLE_UPDATE,
      'mcp__claude_ai_Atlassian__executeRead',
      'mcp__claude_ai_Atlassian__searchAtlassian',
      'mcp__claude_ai_Google_Drive__create_file',
      'mcp__claude_ai_Google_Drive__update_file',
      'mcp__claude_ai_Slack__slack_send_message',
      'mcp__claude_ai_Slack__slack_send_message_draft',
      'mcp__claude_ai_Slack__slack_update_canvas',
      'mcp__claude_ai_Slack__slack_get_file_upload_url',
    ]
    expect(refused.filter((tool) => !refuses(matcher, tool))).toEqual([])
  })
})

describe('toolListProblem', () => {
  // @requirement PRODUCT.md §28.4
  it.each([
    ['ToolSearch and MCP tools, which have their own rules', ['ToolSearch', JIRA_ISSUE, JIRA_CREATE, 'mcp__late__x']],
    ['no tool', []],
  ])('finds no problem in a list with %s', (_name, tools) => {
    expect(toolListProblem(tools)).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.4
  it.each([
    ['web search', ['ToolSearch', 'WebSearch', JIRA_ISSUE], 'a tool that Tree does not allow: WebSearch.'],
    ['two built-in tools', ['Read', JIRA_ISSUE, 'Bash'], 'tools that Tree does not allow: Read, Bash.'],
    ['another spelling of the allowed tool', ['toolsearch'], 'a tool that Tree does not allow: toolsearch.'],
    ['a name that only contains the MCP prefix', ['Tool_mcp__x'], 'a tool that Tree does not allow: Tool_mcp__x.'],
    [
      'more tools than a message can name',
      ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebFetch'],
      'tools that Tree does not allow: Bash, Read, Write, Edit, Glob and 2 more.',
    ],
    [
      'exactly as many tools as a message can name',
      ['Bash', 'Read', 'Write', 'Edit', 'Glob'],
      'tools that Tree does not allow: Bash, Read, Write, Edit, Glob.',
    ],
  ])('reports %s', (_name, tools, problem) => {
    expect(toolListProblem(tools)).toBe(`Claude Code offers ${problem}`)
  })

  // @requirement PRODUCT.md §28.4
  it.each([undefined, null, 'ToolSearch', { tools: ['ToolSearch'] }, ['ToolSearch', 42]])(
    'refuses the tool list %j, which it cannot read',
    (tools) => {
      expect(toolListProblem(tools)).toBe('Claude Code did not report its tools.')
    },
  )
})

describe('agentActivity', () => {
  // @requirement PRODUCT.md §28.5
  it.each<[string, StreamEvent, string | undefined]>([
    [
      'a search with its query',
      assistantBlocks({ type: 'tool_use', name: CONFLUENCE_SEARCH, input: { query: 'example query' } }),
      'Atlassian: searchConfluence: example query',
    ],
    [
      'a page by its host',
      assistantBlocks({ type: 'tool_use', name: 'WebFetch', input: { url: 'https://docs.example.com/guide?page=2' } }),
      'WebFetch: docs.example.com',
    ],
    [
      'a tool with an invalid URL by its name only',
      assistantBlocks({ type: 'tool_use', name: 'WebFetch', input: { url: 'not a url', query: 'ignored' } }),
      'WebFetch',
    ],
    [
      'a file by its path',
      assistantBlocks({ type: 'tool_use', name: 'Read', input: { file_path: '/example/notes.txt' } }),
      'Read: /example/notes.txt',
    ],
    [
      'the first nonempty subject',
      assistantBlocks({ type: 'tool_use', name: 'Grep', input: { query: '', pattern: 'todo' } }),
      'Grep: todo',
    ],
    [
      'a claude.ai MCP tool by its server and name',
      assistantBlocks({ type: 'tool_use', name: 'mcp__claude_ai_Gmail__search', input: {} }),
      'Gmail: search',
    ],
    [
      'another MCP tool by its server and name',
      assistantBlocks({ type: 'tool_use', name: 'mcp__example_docs__search_pages' }),
      'example docs: search pages',
    ],
    [
      'a query on one line',
      assistantBlocks({ type: 'tool_use', name: 'WebSearch', input: { query: 'first\n\n  second' } }),
      'WebSearch: first second',
    ],
    ['text as writing the answer', assistantBlocks({ type: 'text', text: 'Partial answer' }), 'writing the answer'],
    ['thinking', assistantBlocks({ type: 'thinking', thinking: 'A plan' }), 'thinking'],
    [
      'the latest block of a message',
      assistantBlocks(
        { type: 'text', text: 'Intro' },
        { type: 'tool_use', name: 'WebSearch', input: { query: 'later query' } },
      ),
      'WebSearch: later query',
    ],
    [
      'tool results',
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'Found' }] } },
      'reading tool results',
    ],
    [
      'tool results alongside ordinary text',
      {
        type: 'user',
        message: {
          content: [
            { type: 'text', text: 'Context' },
            { type: 'tool_result', content: 'Found' },
          ],
        },
      },
      'reading tool results',
    ],
    [
      'no activity for a user message without tool results',
      { type: 'user', message: { content: [{ type: 'text', text: 'Question' }] } },
      undefined,
    ],
    ['no activity for a result event', { type: 'result', result: 'Answer' }, undefined],
    ['no activity for content that is not a list', { type: 'assistant', message: { content: 'Answer' } }, undefined],
    [
      'no activity for a tool call without a name',
      assistantBlocks({ type: 'tool_use', input: { query: 'example' } }),
      undefined,
    ],
    [
      'a directory by its path',
      assistantBlocks({ type: 'tool_use', name: 'Glob', input: { path: '/example/notes' } }),
      'Glob: /example/notes',
    ],
    [
      'no activity for a named block that is not a tool call',
      assistantBlocks({ type: 'server_tool_use', name: 'web_search' }),
      undefined,
    ],
    [
      'no activity for content outside a model or user message',
      { type: 'system', message: { content: [{ type: 'text', text: 'Note' }] } },
      undefined,
    ],
    [
      'the latest readable block when a later item is not an object',
      assistantBlocks({ type: 'thinking', thinking: 'A plan' }, 'unreadable'),
      'thinking',
    ],
    [
      'tool results beside an item that is not an object',
      { type: 'user', message: { content: ['unreadable', { type: 'tool_result', content: 'Found' }] } },
      'reading tool results',
    ],
  ])('describes %s', (_case, event, activity) => {
    expect(agentActivity(event)).toBe(activity)
  })

  // @requirement PRODUCT.md §28.5
  it('shortens a long activity to 60 characters', () => {
    const event = assistantBlocks({ type: 'tool_use', name: 'WebSearch', input: { query: 'word '.repeat(20) } })

    expect(agentActivity(event)).toBe(`WebSearch: ${'word '.repeat(9)}wor…`)
  })

  // @requirement PRODUCT.md §28.5
  it('keeps the whole activity when it reaches the limit after trimming trailing spaces', () => {
    const label = 'Atlassian: searchConfluence: '
    const query = 'x'.repeat(60 - label.length)
    const event = assistantBlocks({ type: 'tool_use', name: CONFLUENCE_SEARCH, input: { query: `${query}  ` } })

    expect(agentActivity(event)).toBe(`${label}${query}`)
  })
})

describe('agentUsage', () => {
  it('reports nothing for a result without usage', () => {
    expect(agentUsage({ type: 'result', result: 'Answer' })).toBeUndefined()
  })

  it.each([null, [], 'unavailable'])('ignores malformed usage %j', (usage) => {
    expect(agentUsage({ type: 'result', usage })).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.5
  it('counts cache tokens as input, names the model with most output and counts denied tool calls', () => {
    const usage = agentUsage({
      type: 'result',
      usage: { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300, output_tokens: 40 },
      modelUsage: { 'claude-small-example': { outputTokens: 5 }, 'claude-haiku-example': { outputTokens: 35 } },
      duration_ms: 4100,
      permission_denials: [{ tool_name: 'WebFetch' }, { tool_name: 'Bash' }],
    })

    expect(usage).toStrictEqual({
      model: 'claude-haiku-example',
      inputTokens: 2400,
      outputTokens: 40,
      durationMs: 4100,
      deniedTools: 2,
    })
  })

  // @requirement PRODUCT.md §28.5
  it('ignores invalid numbers', () => {
    const usage = agentUsage({
      usage: {
        input_tokens: -5,
        cache_read_input_tokens: Number.NaN,
        cache_creation_input_tokens: '7',
        output_tokens: Number.POSITIVE_INFINITY,
      },
      modelUsage: { 'claude-unknown-example': { outputTokens: 'many' }, 'claude-haiku-example': { outputTokens: 3 } },
      duration_ms: '4 s',
      permission_denials: 2,
    })

    expect(usage).toStrictEqual({ model: 'claude-haiku-example', inputTokens: 0, outputTokens: 0, deniedTools: 0 })
  })

  // @requirement PRODUCT.md §28.5
  it('ignores model usage entries that are not objects', () => {
    const usage = agentUsage({
      usage: { input_tokens: 12, output_tokens: 3 },
      modelUsage: {
        'claude-first-example': 5,
        'claude-haiku-example': { outputTokens: 3 },
        'claude-last-example': null,
      },
    })

    expect(usage).toStrictEqual({ model: 'claude-haiku-example', inputTokens: 12, outputTokens: 3, deniedTools: 0 })
  })

  // @requirement PRODUCT.md §28.5
  it('leaves out the model and duration when Claude Code does not report them', () => {
    expect(agentUsage({ usage: { input_tokens: 12, output_tokens: 3 } })).toStrictEqual({
      inputTokens: 12,
      outputTokens: 3,
      deniedTools: 0,
    })
  })
})

describe('createAgentRunner', () => {
  // @requirement PRODUCT.md §28.1
  // @requirement PRODUCT.md §28.4
  it('runs the binary with the fixed tool policy, the prompt on stdin and only the fixed environment', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'example-key')
    const runner = createRunner()
    const options = { cwd: '/data/agent', env: RUN_ENVIRONMENT, stdio: ['pipe', 'pipe', 'pipe'] }

    const pending = runner.ask('What is a tree?', 'parent-1')
    // A tool of another service is denied even when its name only reads.
    await discover(['ToolSearch', JIRA_ISSUE, JIRA_CREATE, 'mcp__docs__search_pages'])
    const request = await answer(1, result())

    await expect(pending).resolves.toMatchObject({ text: 'Answer' })
    expect(vi.mocked(spawn).mock.calls.map(([binary]) => binary)).toEqual([BINARY, BINARY])
    expect(request.args).toEqual([
      ...BASE_ARGS,
      ...RUN_ARGS,
      // Node text is a question: a leading `/` must not run a Claude Code command or skill.
      '--disable-slash-commands',
      '--permission-mode',
      'default',
      '--allowedTools',
      `ToolSearch,${JIRA_ISSUE}`,
      '--disallowedTools',
      [...DENIED_BUILT_IN_TOOLS, JIRA_CREATE, 'mcp__docs__search_pages'].join(','),
      '--settings',
      expect.any(String),
    ])
    // Every MCP call outside the fixed list is refused when Claude makes it, whatever rule allows it.
    expect(JSON.parse(argument(request, '--settings')!)).toEqual({
      disableAllHooks: false,
      hooks: {
        PreToolUse: [
          {
            matcher: REFUSED_MATCHER,
            hooks: [{ type: 'command', command: "echo 'Tree allows only the tools of its fixed list.' >&2; exit 2" }],
          },
        ],
      },
    })
    expect(request.stdin.end).toHaveBeenCalledExactlyOnceWith('What is a tree?')
    expect(children.map((running) => running.options)).toEqual([options, options])
    expect(vi.mocked(execFile).mock.calls[0]?.[2]).toHaveProperty('env', FIXED_ENVIRONMENT)
    expect(mkdirSync).toHaveBeenCalledWith('/data/agent', { recursive: true })
  })

  // @requirement PRODUCT.md §28.1
  it('looks for claude only in the fixed directories, not in the shell PATH or the test variable', async () => {
    // Main passes the override only to an unpackaged application; the variable alone does nothing.
    vi.stubEnv('TREE_CLAUDE_PATH', '/example/shell/bin/claude')
    vi.stubEnv('PATH', '/example/shell/bin')
    vi.mocked(accessSync).mockImplementation((path) => {
      if (path !== '/example/shell/bin/claude' && path !== '/usr/local/bin/claude') throw new Error('ENOENT')
    })

    const pending = createRunner({ binaryOverride: undefined }).ask('Question', 'parent-1')
    await discover()
    await answer(1, result())
    await pending

    expect(vi.mocked(accessSync).mock.calls).toEqual([
      ['/home/example/.local/bin/claude', constants.X_OK],
      ['/home/example/.claude/local/claude', constants.X_OK],
      ['/opt/homebrew/bin/claude', constants.X_OK],
      ['/usr/local/bin/claude', constants.X_OK],
    ])
    expect(vi.mocked(spawn).mock.calls.map(([binary]) => binary)).toEqual([
      '/usr/local/bin/claude',
      '/usr/local/bin/claude',
    ])
  })

  // @requirement PRODUCT.md §28.1
  it.each([
    ['a missing override path', '/example/missing/claude'],
    ['an empty override', ''],
  ])('tries no other directory after %s', async (_name, binaryOverride) => {
    // Every directory would hold a command; only the override is missing.
    vi.mocked(accessSync).mockImplementation((path) => {
      if (path === binaryOverride) throw new Error('ENOENT')
    })

    await expect(createRunner({ binaryOverride }).ask('Question', 'parent-1')).rejects.toThrow(
      'Claude Code was not found. Install the `claude` command.',
    )

    expect(vi.mocked(accessSync).mock.calls.map(([path]) => path)).toEqual(
      binaryOverride === '' ? [] : [binaryOverride],
    )
    expect(spawn).not.toHaveBeenCalled()
    expect(execFile).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §28.1
  it('reports a missing claude command and looks again on the next request', async () => {
    vi.mocked(accessSync).mockImplementation(() => {
      throw new Error('ENOENT')
    })
    const runner = createRunner({ binaryOverride: '/example/missing/claude' })

    await expect(runner.ask('Question', 'parent-1')).rejects.toThrow(
      'Claude Code was not found. Install the `claude` command.',
    )

    expect(accessSync).toHaveBeenCalledExactlyOnceWith('/example/missing/claude', constants.X_OK)
    expect(execFile).not.toHaveBeenCalled()
    vi.mocked(accessSync).mockImplementation(() => undefined)
    const retry = runner.ask('Question', 'parent-1')
    await discover()
    await answer(1, result())
    await expect(retry).resolves.toMatchObject({ text: 'Answer' })
  })

  // @requirement PRODUCT.md §28.1
  it.each([
    [
      JSON.stringify({ authMethod: 'none' }),
      'Claude Code is not logged in. Run `claude` and use /login with your subscription.',
    ],
    [
      JSON.stringify({ authMethod: 'api_key_helper' }),
      'Claude Code must use your subscription login, but it uses api_key_helper.',
    ],
    [JSON.stringify({ authMethod: 42 }), 'Claude Code must use your subscription login, but it uses unknown.'],
    ['not JSON', 'Claude Code must use your subscription login, but it uses unknown.'],
  ])('refuses to ask when the login status is %s', async (status, message) => {
    authStatus = status

    await expect(createRunner().ask('Question', 'parent-1')).rejects.toThrow(message)

    expect(spawn).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §28.1
  it('checks the login before every request, so a login switched in a terminal is refused', async () => {
    authStatus = JSON.stringify({ authMethod: 'none' })
    const runner = createRunner()
    await expect(runner.ask('Question', 'parent-1')).rejects.toThrow('not logged in')
    authStatus = SUBSCRIPTION_LOGIN

    const second = runner.ask('Question', 'parent-1')
    await discover()
    await answer(1, result())
    await second
    authStatus = JSON.stringify({ authMethod: 'api_key_helper' })
    const third = runner.ask('Question', 'parent-2')

    await expect(third).rejects.toThrow('but it uses api_key_helper.')
    expect(children).toHaveLength(2)
    expect(execFile).toHaveBeenCalledTimes(3)
    expect(execFile).toHaveBeenLastCalledWith(
      BINARY,
      ['auth', 'status'],
      { cwd: '/data/agent', env: FIXED_ENVIRONMENT, timeout: 10_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 },
      expect.any(Function),
    )
  })

  // @requirement PRODUCT.md §28.4
  it('discovers the tools once with a prompt that asks no model, and reuses the split for later requests', async () => {
    const runner = createRunner()

    const first = runner.ask('First question', 'parent-1')
    const discovery = await discover([GOOGLE_DOCUMENT, GOOGLE_UPDATE])
    await answer(1, result())
    await first
    const second = runner.ask('Second question', 'parent-2')
    await answer(2, result())
    await second

    expect(children).toHaveLength(3)
    expect(discovery.args).toEqual([...BASE_ARGS, ...RUN_ARGS, '--disallowedTools', DENIED_BUILT_IN_TOOLS.join(',')])
    // A built-in command that `-p` mode cannot run returns without a model turn.
    expect(discovery.stdin.end).toHaveBeenCalledExactlyOnceWith('/theme')
    expect(discovery.kill).toHaveBeenCalledWith('SIGTERM')
    expect(argument(children[1]!, '--allowedTools')).toBe(`ToolSearch,${GOOGLE_DOCUMENT}`)
    expect(children[2]!.args).toEqual(children[1]!.args)
  })

  // @requirement PRODUCT.md §28.4
  it('waits for MCP servers in every run and adds the tools a request lists to later requests', async () => {
    const runner = createRunner()

    const first = runner.ask('First question', 'parent-1')
    await discover([GOOGLE_DOCUMENT])
    // A server that connected after discovery appears in the request's own init event. Its tools have
    // no allow rule in that run, so nobody can approve them there.
    const firstRun = await respond(1, {
      type: 'system',
      subtype: 'init',
      tools: [GOOGLE_DOCUMENT, CONFLUENCE_SEARCH, JIRA_CREATE],
    })
    // The run goes on after its init event.
    expect(firstRun.kill).not.toHaveBeenCalled()
    firstRun.emitEvents(result())
    await first
    const second = runner.ask('Second question', 'parent-2')
    await answer(2, result())
    await second

    expect(children).toHaveLength(3)
    expect(children.map((running) => running.options.env)).toEqual([RUN_ENVIRONMENT, RUN_ENVIRONMENT, RUN_ENVIRONMENT])
    // The login check connects to no server, so a slow server cannot make it time out.
    expect(vi.mocked(execFile).mock.calls.map((call) => (call[2] as { env: unknown }).env)).toEqual([
      FIXED_ENVIRONMENT,
      FIXED_ENVIRONMENT,
    ])
    expect(argument(children[1]!, '--allowedTools')).toBe(`ToolSearch,${GOOGLE_DOCUMENT}`)
    expect(argument(children[2]!, '--allowedTools')).toBe(`ToolSearch,${GOOGLE_DOCUMENT},${CONFLUENCE_SEARCH}`)
    expect(argument(children[2]!, '--disallowedTools')).toBe([...DENIED_BUILT_IN_TOOLS, JIRA_CREATE].join(','))
    // The hook does not depend on the connected servers: it names the fixed list in every request.
    expect(
      children.slice(1).map((running) => JSON.parse(argument(running, '--settings')!).hooks.PreToolUse[0].matcher),
    ).toEqual([REFUSED_MATCHER, REFUSED_MATCHER])
    await expect(runner.toolPolicy()).resolves.toMatchObject({
      allowed: ['ToolSearch', GOOGLE_DOCUMENT, CONFLUENCE_SEARCH],
    })
  })

  // @requirement PRODUCT.md §28.5
  it('reports nothing from a process after its result, even before it has exited', async () => {
    const progress = vi.fn()
    const pending = createRunner().ask('Question', 'parent-1', undefined, progress)
    await discover()

    const running = await answer(1, result())
    running.emitEvents({ type: 'assistant', message: { content: [{ type: 'thinking' }] } })

    await expect(pending).resolves.toMatchObject({ text: 'Answer' })
    expect(progress.mock.calls).toEqual([['starting'], ['waiting for the model']])
  })

  // @requirement PRODUCT.md §28.4
  it('runs a request without MCP tools when discovery fails and discovers again on the next request', async () => {
    const runner = createRunner()

    const first = runner.ask('First question', 'parent-1')
    const failedDiscovery = await child(0)
    failedDiscovery.emit('close', 1, null)
    await answer(1, result())
    await first
    const second = runner.ask('Second question', 'parent-2')
    await respond(2, { type: 'system', subtype: 'init', tools: [JIRA_ISSUE, JIRA_CREATE] })
    await answer(3, result())
    await second

    expect(argument(children[1]!, '--allowedTools')).toBe('ToolSearch')
    expect(argument(children[1]!, '--disallowedTools')).toBe(DENIED_BUILT_IN_TOOLS.join(','))
    expect(argument(children[3]!, '--allowedTools')).toBe(`ToolSearch,${JIRA_ISSUE}`)
  })

  // @requirement PRODUCT.md §28.5
  it('reports progress from the start until Claude writes the answer', async () => {
    const progress = vi.fn()

    const pending = createRunner().ask('Question', 'parent-1', undefined, progress)
    await discover()
    await answer(
      1,
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', name: CONFLUENCE_SEARCH, input: { query: 'trees' } }] },
      },
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'Found' }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Answer' }] } },
      result(),
    )
    await pending

    expect(progress.mock.calls).toEqual([
      ['starting'],
      ['waiting for the model'],
      ['Atlassian: searchConfluence: trees'],
      ['reading tool results'],
      ['writing the answer'],
    ])
  })

  it.each([
    [
      'split across output chunks after a line that is not JSON',
      (running: FakeChild, line: string) => {
        running.stdout.emit('data', `not JSON\n\n${line.slice(0, 10)}`)
        running.stdout.emit('data', `${line.slice(10)}\n`)
      },
    ],
    [
      'without a final newline',
      (running: FakeChild, line: string) => {
        running.stdout.emit('data', line)
        running.emit('close', 0, null)
      },
    ],
  ])('reads a result %s', async (_case, deliver) => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()
    const running = await respond(1, init())

    deliver(running, JSON.stringify(result({ result: 'Complete answer' })))

    await expect(pending).resolves.toMatchObject({ text: 'Complete answer' })
  })

  // @requirement PRODUCT.md §28.3
  it('asks every question in a new session that Claude Code does not store', async () => {
    const runner = createRunner()

    const first = runner.ask('First question', 'parent-1')
    await discover()
    await answer(1, result({ session_id: 'session-1' }))
    await first
    const followUp = runner.ask('Follow-up question', 'parent-1')
    await answer(2, result({ session_id: 'session-2' }))
    await followUp

    // The discovery run, which reads no document, stores nothing either.
    for (const running of children) {
      expect(running.args).toContain('--no-session-persistence')
      expect(running.args).not.toContain('--resume')
      expect(running.args).not.toContain('--continue')
      expect(running.options.env).toMatchObject({ CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1' })
    }
    expect(children[2]!.args).toEqual(children[1]!.args)
  })

  // @requirement PRODUCT.md §28.5
  it('reports the context left after the latest model call and the effort', async () => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()
    await answer(
      1,
      assistant({ input_tokens: 1000 }),
      assistant({ input_tokens: 2000, cache_read_input_tokens: 7000, cache_creation_input_tokens: 1000 }),
      { type: 'user', message: { usage: { input_tokens: 1 } } },
      result({
        usage: { input_tokens: 3000, output_tokens: 40 },
        modelUsage: { 'claude-haiku-example': { outputTokens: 40, contextWindow: 200_000 } },
        duration_ms: 4100,
      }),
    )

    await expect(pending).resolves.toStrictEqual({
      text: 'Answer',
      usage: {
        model: 'claude-haiku-example',
        inputTokens: 3000,
        outputTokens: 40,
        durationMs: 4100,
        deniedTools: 0,
        effort: 'medium',
        contextLeftPercent: 95,
      },
    })
  })

  // @requirement PRODUCT.md §28.5
  it('leaves out usage that Claude Code does not report', async () => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()
    await answer(1, assistant({ input_tokens: 1000 }), result())

    await expect(pending).resolves.toStrictEqual({ text: 'Answer' })
  })

  // @requirement PRODUCT.md §28.5
  it.each([
    { modelUsage: undefined, expected: {} },
    { modelUsage: { haiku: null }, expected: { model: 'haiku' } },
  ])('keeps token counts without usable model details (case %#)', async ({ modelUsage, expected }) => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()

    await answer(1, { type: 'assistant' }, result({ usage: { output_tokens: 40 }, modelUsage }))

    await expect(pending).resolves.toStrictEqual({
      text: 'Answer',
      usage: { ...expected, inputTokens: 0, outputTokens: 40, deniedTools: 0, effort: 'medium' },
    })
  })

  // @requirement PRODUCT.md §28.5
  it.each([
    [false, 200_000],
    [true, 0],
    [true, '200000'],
  ])('omits context left with an observed call of %j and window %j', async (hasCall, contextWindow) => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()
    const history = hasCall ? [assistant({ input_tokens: 100 })] : []

    await answer(
      1,
      ...history,
      result({ usage: { input_tokens: 300 }, modelUsage: { 'claude-haiku-example': { contextWindow } } }),
    )

    await expect(pending).resolves.toStrictEqual({
      text: 'Answer',
      usage: { model: 'claude-haiku-example', inputTokens: 300, outputTokens: 0, deniedTools: 0, effort: 'medium' },
    })
  })

  // @requirement PRODUCT.md §28.5
  it.each([
    [{ is_error: true, result: 'Usage limit reached.' }, 'Usage limit reached.'],
    [
      { is_error: true, result: '', errors: ['First problem.', 42, 'Second problem.'] },
      'First problem. Second problem.',
    ],
    [{ subtype: 'error_max_turns', result: undefined }, 'error_max_turns'],
    [{ is_error: true, subtype: undefined, result: undefined }, 'Claude failed.'],
  ])('rejects with the reason of the error result %j', async (fields, message) => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()

    await answer(1, result(fields))

    await expect(pending).rejects.toThrow(message)
  })

  // @requirement PRODUCT.md §28.5
  it('rejects with the last line that a process without a result wrote to its error output', async () => {
    const pending = createRunner().ask('Question', 'parent-1')
    const rejected = expect(pending).rejects.toThrow('The connection failed.')
    await discover()
    const running = await child(1)

    running.stderr.emit('data', 'Loading\nRetrying\nThe connection failed.\n')
    running.emit('close', 1, null)

    await rejected
  })

  // @requirement PRODUCT.md §28.5
  it('rejects a process start error and releases the failed process from quit cleanup', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const runner = createRunner()
    const outcome = runner.ask('Question', 'parent-1').catch((error: unknown) => error)
    await discover()
    const running = await child(1)
    const failure = new Error('The process could not start.')

    running.emit('error', failure)

    expect(await Promise.race([outcome, settle()])).toBe(failure)
    runner.cancelAll()
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

    expect(running.kill).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §28.3
  it('stops a canceled request and answers the next question of its list', async () => {
    const runner = createRunner()
    const controller = new AbortController()
    const canceled = runner.ask('First question', 'parent-1', controller.signal)
    const rejected = expect(canceled).rejects.toThrow('The request was canceled.')
    await discover()
    const running = await child(1)

    controller.abort()

    await rejected
    expect(running.kill).toHaveBeenCalledWith('SIGTERM')
    const next = runner.ask('Second question', 'parent-1')
    const nextProcess = await answer(2, result())
    await expect(next).resolves.toMatchObject({ text: 'Answer' })
    expect(nextProcess.args).toEqual(running.args)
  })

  // @requirement PRODUCT.md §28.3
  it.each([
    ['a result that the process writes after it was told to stop', false],
    ['an unterminated result that the stream held when the request was canceled', true],
  ])('ignores %s', async (_name, beforeCancel) => {
    const controller = new AbortController()
    const pending = createRunner().ask('Question', 'parent-1', controller.signal)
    const rejected = expect(pending).rejects.toThrow('The request was canceled.')
    await discover()
    const running = await child(1)

    if (beforeCancel) running.stdout.emit('data', JSON.stringify(result()))
    controller.abort()
    if (!beforeCancel) running.emitEvents(result())

    await rejected
    expect(running.kill).toHaveBeenCalledWith('SIGTERM')
  })

  // @requirement PRODUCT.md §28.3
  it('starts no process for a request canceled before it runs', async () => {
    const controller = new AbortController()
    const progress = vi.fn()
    controller.abort()

    const pending = createRunner().ask('Question', 'parent-1', controller.signal, progress)

    await expect(pending).rejects.toThrow('The request was canceled.')
    await settle()
    expect(progress).not.toHaveBeenCalled()
    expect(execFile).not.toHaveBeenCalled()
    expect(children).toHaveLength(0)
  })

  // @requirement PRODUCT.md §28.3
  it('starts no process for a request canceled while Tree checks the login', async () => {
    let reportLogin: () => void = () => undefined
    vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
      const callback = args[3] as (error: Error | null, stdout: string) => void
      reportLogin = () => callback(null, SUBSCRIPTION_LOGIN)
      return { stdin: { end: vi.fn() } } as unknown as ReturnType<typeof execFile>
    })
    const controller = new AbortController()
    const outcome = createRunner()
      .ask('Question', 'parent-1', controller.signal)
      .catch((error: unknown) => error)
    await vi.waitFor(() => expect(execFile).toHaveBeenCalled())

    controller.abort()

    expect(await Promise.race([outcome, settle()])).toEqual(new Error('The request was canceled.'))
    reportLogin()
    await settle()
    expect(children).toHaveLength(0)
  })

  // @requirement PRODUCT.md §28.3
  it('cancels a request at once while Tree reads the connected tools, and keeps that run for the next request', async () => {
    const runner = createRunner()
    const controller = new AbortController()
    const outcome = runner.ask('First question', 'parent-1', controller.signal).catch((error: unknown) => error)
    const discovery = await child(0)

    controller.abort()

    expect(await Promise.race([outcome, settle()])).toEqual(new Error('The request was canceled.'))
    // The discovery run belongs to the runner, not to the request that waited for it.
    expect(discovery.kill).not.toHaveBeenCalled()
    const next = runner.ask('Second question', 'parent-1')
    await discover([GOOGLE_DOCUMENT])
    const nextProcess = await answer(1, result())
    await expect(next).resolves.toMatchObject({ text: 'Answer' })
    expect(argument(nextProcess, '--allowedTools')).toBe(`ToolSearch,${GOOGLE_DOCUMENT}`)
    expect(children).toHaveLength(2)
  })

  // @requirement PRODUCT.md §28.3
  it('leaves no cancel listener on the signal of an answered request', async () => {
    const controller = new AbortController()
    const added = vi.spyOn(controller.signal, 'addEventListener')
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    const pending = createRunner().ask('Question', 'parent-1', controller.signal)
    await discover()
    await answer(1, result())

    await pending
    await settle()

    const listeners = added.mock.calls.map(([type, listener]) => [type, listener])
    expect(listeners).not.toHaveLength(0)
    expect(listeners.every(([type]) => type === 'abort')).toBe(true)
    const removals = removed.mock.calls.map(([type, listener]) => [type, listener])
    expect(removals).toHaveLength(listeners.length)
    expect(removals).toEqual(expect.arrayContaining(listeners))
  })

  // @requirement PRODUCT.md §28.3
  it('refuses a fifth request while four run and accepts one after a request finishes', async () => {
    const runner = createRunner()
    const running = ['parent-1', 'parent-2', 'parent-3', 'parent-4'].map((conversation) =>
      runner.ask(`Question in ${conversation}`, conversation),
    )

    await expect(runner.ask('Question in parent-5', 'parent-5')).rejects.toThrow(
      'At most 4 agent requests can run at once.',
    )

    await discover()
    await child(4)
    children[1]!.emitEvents(init(), result())
    await Promise.race(running)
    await settle()
    const fifth = runner.ask('Question in parent-5', 'parent-5')
    await answer(5, result())
    await expect(fifth).resolves.toMatchObject({ text: 'Answer' })
  })

  // @requirement PRODUCT.md §28.3
  it('runs the requests of one conversation one after another, also after a failure', async () => {
    const runner = createRunner()
    const first = runner.ask('First question', 'parent-1')
    const firstRejected = expect(first).rejects.toThrow('Claude stopped without an answer.')
    const second = runner.ask('Second question', 'parent-1')
    await discover()
    const firstProcess = await child(1)
    await settle()

    expect(children).toHaveLength(2)

    firstProcess.emit('close', 1, null)
    await firstRejected
    const secondProcess = await child(2)
    const third = runner.ask('Third question', 'parent-1')
    await settle()

    expect(children).toHaveLength(3)

    secondProcess.emitEvents(init(), result({ result: 'Second answer' }))
    const thirdProcess = await answer(3, result({ result: 'Third answer' }))

    await expect(second).resolves.toMatchObject({ text: 'Second answer' })
    await expect(third).resolves.toMatchObject({ text: 'Third answer' })
    expect(secondProcess.stdin.end).toHaveBeenCalledExactlyOnceWith('Second question')
    expect(thirdProcess.stdin.end).toHaveBeenCalledExactlyOnceWith('Third question')
  })

  // @requirement PRODUCT.md §28.3
  it('stops a request that has not finished after 10 minutes', async () => {
    vi.useFakeTimers()
    const pending = createRunner().ask('Question', 'parent-1')
    const rejected = expect(pending).rejects.toThrow('Claude did not answer in time.')
    await discover()
    const running = await child(1)

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 - 1000)

    expect(running.kill).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1000)

    await rejected
    expect(running.kill).toHaveBeenCalledWith('SIGTERM')
  })

  // @requirement PRODUCT.md §28.3
  it('kills a stopped process that ignores SIGTERM, so its canceled request settles', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const pending = createRunner().ask('Question', 'parent-1', controller.signal)
    const rejected = expect(pending).rejects.toThrow('The request was canceled.')
    await discover()
    const running = await child(1)
    const stubborn = Object.assign(running, { exitCode: null, signalCode: null })
    stubborn.kill.mockImplementation((signal?: string) => {
      if (signal === 'SIGKILL') queueMicrotask(() => stubborn.emit('close', null, signal))
      return true
    })

    controller.abort()
    await vi.advanceTimersByTimeAsync(4999)

    expect(stubborn.kill.mock.calls).toEqual([['SIGTERM']])

    await vi.advanceTimersByTimeAsync(1)

    await rejected
    expect(stubborn.kill.mock.calls).toEqual([['SIGTERM'], ['SIGKILL']])
  })

  // @requirement PRODUCT.md §28.3
  it('does not restart termination when the timeout expires during cancellation', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const pending = createRunner().ask('Question', 'parent-1', controller.signal)
    const rejected = expect(pending).rejects.toThrow('The request was canceled.')
    await discover()
    const running = await child(1)
    running.kill.mockImplementation(() => true)
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 - 1000)

    controller.abort()
    await vi.advanceTimersByTimeAsync(1000)
    running.emit('close', null, 'SIGTERM')

    await rejected
    expect(running.kill.mock.calls).toEqual([['SIGTERM']])
  })

  // @requirement PRODUCT.md §28.3
  it.each([
    { exitCode: 0, signalCode: null },
    { exitCode: null, signalCode: 'SIGTERM' },
  ])('does not send SIGKILL after a canceled process has exited (%j)', async (exitStatus) => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const pending = createRunner().ask('Question', 'parent-1', controller.signal)
    const rejected = expect(pending).rejects.toThrow('The request was canceled.')
    await discover()
    const running = await child(1)

    controller.abort()
    Object.assign(running, exitStatus)
    await rejected
    await vi.advanceTimersByTimeAsync(KILL_DELAY_MS)

    expect(running.kill.mock.calls).toEqual([['SIGTERM']])
  })

  it('stops a request whose output exceeds 16 MiB', async () => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()
    const running = await child(1)

    running.stdout.emit('data', 'x'.repeat(16 * 1024 * 1024 + 1))

    await expect(pending).rejects.toThrow('Claude returned too much output.')
    expect(running.kill).toHaveBeenCalledWith('SIGTERM')
  })

  it('answers a request whose output is exactly 16 MiB', async () => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()
    const running = await child(1)
    const events = `${JSON.stringify(init())}\n\n${JSON.stringify(result())}\n`
    const padding = ' '.repeat(16 * 1024 * 1024 - events.length)

    running.stdout.emit('data', events.replace('\n\n', `\n${padding}\n`))

    await expect(pending).resolves.toMatchObject({ text: 'Answer' })
  })

  // @requirement PRODUCT.md §28.5
  it('keeps only the first 64 KiB that a failing process wrote to its error output', async () => {
    const pending = createRunner().ask('Question', 'parent-1')
    const kept = 'x'.repeat(64 * 1024 - 'Loading\n'.length)
    const rejected = expect(pending).rejects.toThrow(kept)
    await discover()
    const running = await child(1)

    running.stderr.emit('data', 'Loading\n')
    running.stderr.emit('data', kept)
    running.stderr.emit('data', '\nLate problem.')
    running.emit('close', 1, null)

    await rejected
  })

  it('answers a request whose process fails to take the question on its input', async () => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()
    const running = await child(1)

    expect(() => running.stdin.emit('error', new Error('write EPIPE'))).not.toThrow()
    running.emitEvents(init(), result())

    await expect(pending).resolves.toMatchObject({ text: 'Answer' })
  })

  it('does not signal an answered process that has exited when the application quits', async () => {
    const runner = createRunner()
    const pending = runner.ask('Question', 'parent-1')
    await discover()
    const running = await answer(1, result())
    await pending
    await settle()

    runner.cancelAll()

    expect(running.kill.mock.calls).toEqual([['SIGTERM']])
  })

  // @requirement PRODUCT.md §28.4
  it('lists the tools Claude may use now and the listed tools that no service offers', async () => {
    const runner = createRunner()

    const policy = runner.toolPolicy()
    await discover(['ToolSearch', JIRA_ISSUE, JIRA_CREATE, GOOGLE_DOCUMENT, 'mcp__mail__list_threads'])

    // A listed tool that no service offers, such as a renamed one, is named so the owner can see it.
    await expect(policy).resolves.toEqual({
      allowed: ['ToolSearch', JIRA_ISSUE, GOOGLE_DOCUMENT],
      notOffered: ALLOWED_MCP_TOOLS.filter((tool) => tool !== JIRA_ISSUE && tool !== GOOGLE_DOCUMENT),
    })
    expect(children).toHaveLength(1)
  })

  // @requirement PRODUCT.md §28.4
  it('reports why it could not read the connected tools, and reads them again on the next call', async () => {
    const runner = createRunner()

    const failed = runner.toolPolicy()
    const failedDiscovery = await child(0)
    failedDiscovery.emit('close', 1, null)

    // A list that named every tool as not offered would say what Tree did not learn.
    await expect(failed).rejects.toThrow('Claude stopped without an answer.')

    const policy = runner.toolPolicy()
    await respond(1, { type: 'system', subtype: 'init', tools: [JIRA_ISSUE] })

    await expect(policy).resolves.toMatchObject({ allowed: ['ToolSearch', JIRA_ISSUE] })
  })

  // @requirement PRODUCT.md §28.4
  it('stops a request whose run offers a built-in tool outside the list, and reads the tools again before the next question', async () => {
    const runner = createRunner()
    const progress = vi.fn()

    const stopped = runner.ask('First question', 'parent-1', undefined, progress)
    await discover(['ToolSearch', JIRA_ISSUE])
    // After an update, Claude Code might offer a tool although `--tools` leaves it out.
    const running = await respond(1, init(['ToolSearch', 'WebSearch', JIRA_ISSUE]))
    // Nothing that the model does after the tool list reaches Tree.
    running.emitEvents(
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', name: 'WebSearch', input: { query: 'private' } }] },
      },
      result(),
    )

    await expect(stopped).rejects.toThrow('Claude Code offers a tool that Tree does not allow: WebSearch.')
    expect(running.kill).toHaveBeenCalledWith('SIGTERM')
    expect(progress.mock.calls).toEqual([['starting'], ['waiting for the model']])

    // The discovery run asks no model, so the second question reaches no process that has the tool.
    const refused = runner.ask('Second question', 'parent-1')
    const rejected = expect(refused).rejects.toThrow('Claude Code offers a tool that Tree does not allow: WebSearch.')
    await respond(2, init(['ToolSearch', 'WebSearch', JIRA_ISSUE]))

    await rejected
    await settle()
    expect(children).toHaveLength(3)
    expect(children[2]!.stdin.end).toHaveBeenCalledExactlyOnceWith('/theme')

    const next = runner.ask('Third question', 'parent-1')
    await respond(3, init(['ToolSearch', JIRA_ISSUE]))
    const request = await answer(4, result())

    await expect(next).resolves.toMatchObject({ text: 'Answer' })
    expect(argument(request, '--allowedTools')).toBe(`ToolSearch,${JIRA_ISSUE}`)
    expect(request.stdin.end).toHaveBeenCalledExactlyOnceWith('Third question')
  })

  // @requirement PRODUCT.md §28.4
  it.each<[string, Event[]]>([
    ['an answer', [result()]],
    ['a model message', [assistant({ input_tokens: 1000 }), init(), result()]],
    ['a tool result', [{ type: 'user', message: { content: [{ type: 'tool_result', content: 'Found' }] } }, init()]],
    ['a tool list that Tree cannot read', [init('ToolSearch'), result()]],
    ['a non-system init', [{ ...init(), type: 'assistant' }, result()]],
  ])('stops a request whose run writes %s before it reports its tools', async (_name, events) => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()

    const running = await respond(1, ...events)

    await expect(pending).rejects.toThrow('Claude Code did not report its tools.')
    expect(running.kill).toHaveBeenCalledWith('SIGTERM')
  })

  // @requirement PRODUCT.md §28.4
  it('waits for the tool list through events that no model wrote', async () => {
    const pending = createRunner().ask('Question', 'parent-1')
    await discover()
    const running = await child(1)

    running.stdout.emit('data', 'null\n')
    running.emitEvents({ type: 'system', subtype: 'hook_started' }, { type: 'rate_limit_event' }, init(), result())

    await expect(pending).resolves.toMatchObject({ text: 'Answer' })
  })

  // @requirement PRODUCT.md §28.4
  it('waits for the tool list of the discovery run through events that no model wrote', async () => {
    const policy = createRunner().toolPolicy()

    await respond(
      0,
      { type: 'system', subtype: 'hook_started' },
      { type: 'rate_limit_event' },
      init(['ToolSearch', JIRA_ISSUE]),
    )

    await expect(policy).resolves.toMatchObject({ allowed: ['ToolSearch', JIRA_ISSUE] })
  })

  // @requirement PRODUCT.md §28.4
  it('reports a built-in tool outside the list that the discovery run offers, and discovers again', async () => {
    const runner = createRunner()

    const failed = runner.toolPolicy()
    const discovery = await discover(['ToolSearch', 'Read', 'Bash', JIRA_ISSUE])

    // A list of allowed tools would say that every other tool is denied.
    await expect(failed).rejects.toThrow('Claude Code offers tools that Tree does not allow: Read, Bash.')
    expect(discovery.kill).toHaveBeenCalledWith('SIGTERM')

    const policy = runner.toolPolicy()
    await respond(1, init(['ToolSearch', JIRA_ISSUE]))

    await expect(policy).resolves.toMatchObject({ allowed: ['ToolSearch', JIRA_ISSUE] })
  })

  // @requirement PRODUCT.md §28.4
  it.each<[string, Event[]]>([
    ['an answer', [result()]],
    ['a model message', [assistant({ input_tokens: 1000 }), init()]],
    ['a tool list that Tree cannot read', [init({ tools: ['ToolSearch'] })]],
    ['a non-system init', [{ ...init(), type: 'assistant' }]],
  ])('reports a discovery run that writes %s before it reports its tools', async (_name, events) => {
    const runner = createRunner()

    const failed = runner.toolPolicy()
    const rejected = expect(failed).rejects.toThrow('Claude Code did not report its tools.')
    const discovery = await respond(0, ...events)

    await rejected
    expect(discovery.kill).toHaveBeenCalledWith('SIGTERM')

    // Tree cannot tell what such a Claude Code may use, so a question starts no process either.
    const refused = runner.ask('Question', 'parent-1')
    const refusal = expect(refused).rejects.toThrow('Claude Code did not report its tools.')
    await respond(1, ...events)

    await refusal
    await settle()
    expect(children).toHaveLength(2)
  })

  // @requirement PRODUCT.md §28.4
  it('starts no process for a question after the discovery run offers a tool outside the list', async () => {
    const runner = createRunner()

    const refused = runner.ask('First question', 'parent-1')
    const rejected = expect(refused).rejects.toThrow('Claude Code offers a tool that Tree does not allow: Read.')
    await discover(['ToolSearch', 'Read'])

    // The discovery run asks no model. The question must not reach a Claude Code that has the tool.
    await rejected
    await settle()
    expect(children).toHaveLength(1)

    const next = runner.ask('Second question', 'parent-1')
    await respond(1, init(['ToolSearch']))
    await answer(2, result())

    await expect(next).resolves.toMatchObject({ text: 'Answer' })
  })

  it('kills every running process when the application quits', async () => {
    const runner = createRunner()
    const settled = Promise.allSettled([runner.ask('Question', 'parent-1'), runner.ask('Question', 'parent-2')])
    await discover()
    await child(2)

    runner.cancelAll()
    runner.cancelAll()

    expect((await settled).map((outcome) => outcome.status)).toEqual(['rejected', 'rejected'])
    expect(children.slice(1).map((running) => running.kill.mock.calls)).toEqual([[['SIGTERM']], [['SIGTERM']]])
  })

  it('still reaches a stopped discovery process that has not exited when the application quits', async () => {
    const runner = createRunner()
    const pending = runner.toolPolicy()
    const discovery = await child(0)
    // The process ignores SIGTERM and keeps running.
    discovery.kill.mockImplementation(() => true)
    discovery.emitEvents({ type: 'system', subtype: 'init', tools: [] })
    await pending

    runner.cancelAll()

    expect(discovery.kill.mock.calls).toEqual([['SIGTERM'], ['SIGTERM']])
  })
})
