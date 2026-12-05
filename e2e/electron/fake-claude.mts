// A stand-in for the Claude Code CLI in stream-json mode, for `claude-answers.spec.ts`
// (`docs/PRODUCT.md` §28). Tree passes the process none of the test's variables, so the fake reads
// its controls from, and logs its calls to, its working directory: Tree's `agent/` directory in
// the test's user data. Answers use synthetic text and example domains only.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const authFile = join(process.cwd(), 'auth-method.txt')
// While this file exists, a request stays at its web search so a test can check that state.
const holdFile = join(process.cwd(), 'hold')

function afterRelease(next: () => void): void {
  if (existsSync(holdFile)) setTimeout(() => afterRelease(next), 50)
  else next()
}

function emit(event: unknown): void {
  process.stdout.write(`${JSON.stringify(event)}\n`)
}

function answer(prompt: string): void {
  appendFileSync(join(process.cwd(), 'calls.log'), `${JSON.stringify({ args, prompt, env: process.env })}\n`)
  // Like Claude Code, MCP servers connect in the background unless startup is told to wait for
  // them; the init event then lists only the tools of servers that are already connected.
  const connected = process.env['MCP_CONNECTION_NONBLOCKING'] === '0'
  emit({
    type: 'system',
    subtype: 'init',
    tools: [
      'Read',
      'Bash',
      ...(connected
        ? [
            'mcp__claude_ai_Mail__search',
            'mcp__claude_ai_Mail__read_message',
            'mcp__claude_ai_Mail__send_message',
            'mcp__tracker__listIssues',
            'mcp__tracker__create_issue',
            'mcp__tracker__get_or_create_label',
            'mcp__fetch__fetch',
            'mcp__browser__navigate',
          ]
        : []),
    ],
    mcp_servers: ['claude.ai Mail', 'tracker', 'fetch', 'browser'].map((name) => ({
      name,
      status: connected ? 'connected' : 'pending',
    })),
  })
  if (!args.includes('--allowedTools')) {
    // Tool discovery: Tree must stop the process after the init event, before any answer.
    setTimeout(
      () => emit({ type: 'result', subtype: 'success', is_error: false, result: 'Discovery answered' }),
      30_000,
    )
    return
  }

  setTimeout(() => {
    emit({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'WebSearch', input: { query: 'example search terms' } }] },
    })
    afterRelease(() => {
      setTimeout(() => emit({ type: 'user', message: { content: [{ type: 'tool_result', content: 'results' }] } }), 400)
      setTimeout(() => emit({ type: 'assistant', message: { content: [{ type: 'text', text: '…' }] } }), 800)
      setTimeout(() => finish(prompt), prompt.includes('slow') ? 3700 : 1200)
    })
  }, 300)
}

function finish(prompt: string): void {
  if (prompt.includes('fail')) {
    emit({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in. Please run /login' })
    return
  }
  const resumed = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : undefined
  emit({
    type: 'assistant',
    message: {
      usage: { input_tokens: 2, cache_read_input_tokens: 18_000, cache_creation_input_tokens: 0, output_tokens: 5 },
    },
  })
  emit({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: resumed ?? `session-${process.pid}`,
    duration_ms: 4123,
    usage: {
      input_tokens: 12,
      cache_read_input_tokens: 14_000,
      cache_creation_input_tokens: 188,
      output_tokens: 380,
    },
    modelUsage: {
      'claude-haiku-5-5': { outputTokens: 370, contextWindow: 200_000 },
      'claude-sonnet-5-5': { outputTokens: 10, contextWindow: 1_000_000 },
    },
    permission_denials: [{ tool_name: 'Bash' }],
    result: [
      `## Answer to: ${prompt}`,
      '',
      `Resumed: ${resumed ?? 'no'}`,
      'Options are **bold**:',
      '- first',
      '  - nested',
      '- second',
      'See ([One](https://example.com/a/), [Two](https://example.org/wiki/Item_a.b.)) and https://example.net/news/.',
      '```',
      'code line',
      '```',
    ].join('\n'),
  })
}

if (args[0] === 'auth' && args[1] === 'status') {
  const authMethod = existsSync(authFile) ? readFileSync(authFile, 'utf8').trim() : 'claude.ai'
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod }))
} else {
  let prompt = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk: string) => (prompt += chunk))
  process.stdin.on('end', () => answer(prompt))
}
