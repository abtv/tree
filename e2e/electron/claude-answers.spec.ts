// @editing-modes: independent
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'
import {
  allowRendererError,
  applicationMenuItemChecked,
  clickApplicationMenuItem,
  expect,
  launchTree,
  nodeTexts,
  seedDocument,
  test as base,
} from './fixtures'

// Claude answers through a fake Claude Code CLI (`docs/PRODUCT.md` §28). The rules, limits and
// formatting are covered in focused tests; these cases keep the real process, IPC, menu and
// keyboard paths.

interface Call {
  args: string[]
  prompt: string
  env: Record<string, string | undefined>
}

interface FakeClaude {
  /** Every question and discovery run, in order; `auth status` checks are not logged. */
  calls(): Call[]
  /** The question runs only. */
  requests(): Call[]
  /** Makes `claude auth status` report another login, or the subscription again with `undefined`. */
  setAuthMethod(method: string | undefined): void
  /** Keeps requests at their tool call, or lets them finish again with `false`. */
  hold(held: boolean): void
  /** Makes every run offer this built-in tool although Tree's arguments leave it out. */
  offerTool(tool: string): void
}

/** Variables of the test process that Tree must not pass to Claude Code. */
const LEAKED = {
  ANTHROPIC_API_KEY: 'example-key',
  CLAUDE_CODE_USE_BEDROCK: '1',
  CLAUDE_CODE_EFFORT_LEVEL: 'max',
  EXAMPLE_PRIVATE_VARIABLE: 'private',
}

const test = base.extend<{ claude: FakeClaude }>({
  claude: async ({ userDataDir }, use) => {
    const agentDirectory = join(userDataDir, 'agent')
    mkdirSync(agentDirectory, { recursive: true })
    const log = join(agentDirectory, 'calls.log')
    const authFile = join(agentDirectory, 'auth-method.txt')
    const holdFile = join(agentDirectory, 'hold')
    // Tree runs the command without a shell or the test's PATH, so the script names this Node.
    const binary = join(userDataDir, 'claude.mjs')
    const source = pathToFileURL(join(__dirname, 'fake-claude.mts')).href
    writeFileSync(binary, `#!${process.execPath}\nawait import(${JSON.stringify(source)})\n`)
    chmodSync(binary, 0o755)
    // The test entry turns this into the only path Tree may run (`electron-entry.cjs`).
    const variables = { ...LEAKED, TREE_E2E_FAKE_CLAUDE: binary }
    const saved = Object.fromEntries(Object.keys(variables).map((name) => [name, process.env[name]]))
    Object.assign(process.env, variables)

    const calls = (): Call[] =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Call)
        : []
    try {
      await use({
        calls,
        requests: () => calls().filter((call) => call.args.includes('--allowedTools')),
        setAuthMethod: (method) => {
          if (method === undefined) rmSync(authFile, { force: true })
          else writeFileSync(authFile, method)
        },
        hold: (held) => {
          if (held) writeFileSync(holdFile, '')
          else rmSync(holdFile, { force: true })
        },
        offerTool: (tool) => writeFileSync(join(agentDirectory, 'offered-tool.txt'), tool),
      })
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  },
})

function seed(userDataDir: string, texts: string[], agentEnabled = true): void {
  seedDocument(userDataDir, {
    version: 8,
    view: { expandedIds: [] },
    document: { roots: texts.map((text, index) => ({ id: `n${index}`, text, children: [] })) },
    location: { currentParentId: null, selectedNodeId: 'n0' },
  })
  if (agentEnabled) writeFileSync(join(userDataDir, 'data', 'agent-enabled.json'), 'true')
}

/** The preload bridge in the renderer, for requests that bypass the editor. */
type AgentBridge = typeof globalThis & {
  treeApi: { askAgent(prompt: string, conversation: string): Promise<unknown>; getAgentEnabled(): Promise<boolean> }
}

function node(window: Page, index: number) {
  return window.getByRole('textbox', { name: `Node ${index}`, exact: true })
}

/** The waiting mark of a question: its bullet becomes a ring. */
function bulletShadow(window: Page, index: number): Promise<string> {
  return window
    .locator('.node-row', { has: node(window, index) })
    .locator('.node-enter-control')
    .evaluate((element) => getComputedStyle(element, '::before').boxShadow)
}

function argument(call: Call, flag: string): string | undefined {
  const index = call.args.indexOf(flag)
  return index < 0 ? undefined : call.args[index + 1]
}

const JIRA_ISSUE = 'mcp__claude_ai_Atlassian__getJiraIssue'
const CONFLUENCE_SEARCH = 'mcp__claude_ai_Atlassian__searchConfluence'
const GOOGLE_DOCUMENT = 'mcp__claude_ai_Google_Docs__read_doc'
/** Tree's fixed list of MCP tools (`docs/PRODUCT.md` §28.4), in its order. */
const FIXED_LIST = [
  'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources',
  JIRA_ISSUE,
  'mcp__claude_ai_Atlassian__listJiraIssueComments',
  'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql',
  'mcp__claude_ai_Atlassian__getConfluenceContent',
  CONFLUENCE_SEARCH,
  GOOGLE_DOCUMENT,
]
/** The tools of the fixed list that the fake command offers. */
const OFFERED = [JIRA_ISSUE, CONFLUENCE_SEARCH, GOOGLE_DOCUMENT]

function answerTexts(prompt: string): string[] {
  return [
    `Answer to: ${prompt}`,
    'Options are bold:',
    'first',
    'nested',
    'second',
    'See (One (https://example.atlassian.net/browse/EX-1), Two (https://example.org/wiki/Item_a.b.)) and https://docs.google.com/document/d/example/edit.',
    'Not https://example.net/news/.',
    'code line',
  ]
}

test.describe('Claude answers', { tag: '@boundary' }, () => {
  // @requirement PRODUCT.md §28.1
  // @requirement PRODUCT.md §28.2
  // @requirement PRODUCT.md §28.4
  // @requirement PRODUCT.md §28.5
  test('answers a node through the Claude Code process and asks the next question in a new session', async ({
    userDataDir,
    claude,
  }) => {
    seed(userDataDir, ['Hello', 'Next'])
    const { window } = await launchTree(userDataDir)
    await node(window, 1).click()
    await window.keyboard.press('Escape')
    await window.keyboard.press('A')
    await window.keyboard.type(' world')
    claude.hold(true)

    await window.keyboard.press('Meta+p')

    const status = window.locator('.agent-pending')
    await expect(status).toHaveText(/^Claude · 0:0\d · Atlassian: searchConfluence: example search terms · ⌥⌘P stops$/)
    expect(await bulletShadow(window, 1)).toContain('inset')
    // The question stays the current row, so its focus dot shows the ring too.
    const focusMarker = window.locator('.node-row', { has: node(window, 1) }).locator('.node-focus-marker')
    await expect(focusMarker).toHaveCSS('box-shadow', /inset/)

    claude.hold(false)

    await expect(status).toHaveCount(0)
    await expect(focusMarker).toHaveCSS('box-shadow', 'none')
    expect(await bulletShadow(window, 1)).toBe('none')
    expect(await nodeTexts(window)).toEqual(['Hello world', ...answerTexts('Hello world'), 'Next'])
    await expect(node(window, 1)).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    await expect(window.locator('.agent-notice')).toHaveText(
      'Haiku 5.5 · medium (91% ctx left) · 14.2k in / 380 out · 4.1 s · 1 tool call denied',
    )
    // Only the addresses of allowed sites are links, each with its address as its text; a label and
    // the other two sites stay plain text.
    await expect(
      window.getByRole('link', { name: 'https://example.atlassian.net/browse/EX-1', exact: true }),
    ).toHaveAttribute('href', 'https://example.atlassian.net/browse/EX-1')
    await expect(window.getByRole('link', { name: 'https://docs.google.com/document/d/example/edit' })).toHaveAttribute(
      'href',
      'https://docs.google.com/document/d/example/edit',
    )
    await expect(window.getByRole('link')).toHaveCount(2)

    const discovery = claude.calls().find((call) => !call.args.includes('--allowedTools'))!
    const first = claude.requests()[0]!
    expect(first.prompt).toBe('Hello world')
    expect(argument(first, '--allowedTools')).toBe(['ToolSearch', ...OFFERED].join(','))
    expect(argument(first, '--disallowedTools')?.split(',')).toEqual([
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
      'mcp__claude_ai_Atlassian__createJiraIssue',
      'mcp__claude_ai_Google_Docs__update_doc',
      // Tools of services outside the fixed list are denied, also those whose names only read.
      'mcp__claude_ai_Mail__search',
      'mcp__tracker__listIssues',
      'mcp__fetch__fetch',
    ])
    // Discovery needs its built-in command; a question never runs one.
    expect(discovery.prompt).toBe('/theme')
    expect(discovery.args).not.toContain('--disable-slash-commands')
    expect(first.args).toContain('--disable-slash-commands')
    // A hook refuses each call of an MCP tool outside the fixed list when Claude makes it.
    expect(discovery.args).not.toContain('--settings')
    expect(JSON.parse(argument(first, '--settings')!)).toMatchObject({
      disableAllHooks: false,
      hooks: {
        PreToolUse: [
          // The whole fixed list, also the tools that no service offers in this run.
          { matcher: `^(?!(?:${FIXED_LIST.join('|')})$)mcp__` },
        ],
      },
    })
    for (const call of [discovery, first]) {
      expect(argument(call, '--setting-sources')).toBe('project,local')
      expect(argument(call, '--tools')).toBe('ToolSearch')
      // Claude Code stores no transcript of a run.
      expect(call.args).toContain('--no-session-persistence')
      expect(argument(call, '--model')).toBe('haiku')
      // macOS adds `__CF_USER_TEXT_ENCODING` to every process it starts.
      expect(
        Object.keys(call.env)
          .filter((name) => name !== '__CF_USER_TEXT_ENCODING')
          .sort(),
      ).toEqual([
        'CLAUDE_CODE_DISABLE_ATTACHMENTS',
        'CLAUDE_CODE_DISABLE_AUTO_MEMORY',
        'CLAUDE_CODE_DISABLE_CLAUDE_MDS',
        'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
        'CLAUDE_CODE_EFFORT_LEVEL',
        'CLAUDE_CODE_SKIP_PROMPT_HISTORY',
        'HOME',
        'LANG',
        'LOGNAME',
        'MCP_CONNECTION_NONBLOCKING',
        'MCP_CONNECT_TIMEOUT_MS',
        'PATH',
        'TMPDIR',
        'USER',
      ])
      expect(call.env['CLAUDE_CODE_EFFORT_LEVEL']).toBe('medium')
      // Every run waits for MCP servers, so their tools are listed from its start.
      expect(call.env['MCP_CONNECTION_NONBLOCKING']).toBe('0')
      expect(call.env['MCP_CONNECT_TIMEOUT_MS']).toBe('10000')
    }

    await window.keyboard.press('Escape')
    await node(window, 10).click()
    await window.keyboard.press('A')
    await window.keyboard.type(' question')
    await window.keyboard.press('Meta+p')

    await expect.poll(() => nodeTexts(window)).toContain('Answer to: Next question')
    // The next question of the list runs like the first one: it continues no earlier session.
    const second = claude.requests()[1]!
    expect(second.prompt).toBe('Next question')
    expect(second.args).toEqual(first.args)
    expect(second.args).not.toContain('--resume')
    expect(claude.calls().filter((call) => !call.args.includes('--allowedTools'))).toHaveLength(1)
  })

  // @requirement PRODUCT.md §28
  // @requirement PRODUCT.md §28.4
  test('keeps Cmd+P inert until the Tree menu turns the setting on', async ({ userDataDir, claude }) => {
    seed(userDataDir, ['Question'], false)
    const { app, window } = await launchTree(userDataDir)
    await node(window, 1).click()

    await window.keyboard.press('Meta+p')
    // The main process refuses a request that bypasses the renderer; the reply also orders after
    // anything the key press could have sent.
    const refused = await window.evaluate(() =>
      (globalThis as AgentBridge).treeApi.askAgent('Question', 'top-level').then(
        () => 'answered',
        (error: unknown) => String(error),
      ),
    )

    expect(refused).toContain('Claude answers are turned off.')
    await expect(window.locator('.agent-pending')).toHaveCount(0)
    await expect(window.locator('.agent-notice')).toHaveCount(0)
    expect(claude.calls()).toEqual([])
    expect(await applicationMenuItemChecked(app, 'Tree', 'Claude Answers (Experimental)')).toBe(false)
    expect(await applicationMenuItemChecked(app, 'Tree', 'Claude Tool Access')).toBeUndefined()

    await clickApplicationMenuItem(app, 'Tree', 'Claude Answers (Experimental)')
    // An invoke reply arrives after the setting event that the click sent before it.
    expect(await window.evaluate(() => (globalThis as AgentBridge).treeApi.getAgentEnabled())).toBe(true)
    await node(window, 1).click()
    await window.keyboard.press('Meta+p')

    await expect.poll(() => nodeTexts(window)).toContain('Answer to: Question')
    expect(await applicationMenuItemChecked(app, 'Tree', 'Claude Answers (Experimental)')).toBe(true)
    expect(readFileSync(join(userDataDir, 'data', 'agent-enabled.json'), 'utf8').trim()).toBe('true')

    const detail = await app.evaluate(async ({ Menu, dialog }) => {
      let shown = ''
      dialog.showMessageBox = (async (...args: unknown[]) => {
        shown = String((args.at(-1) as { detail?: string }).detail)
        return { response: 0, checkboxChecked: false }
      }) as typeof dialog.showMessageBox
      const tree = Menu.getApplicationMenu()!.items.find((entry) => entry.label === 'Tree')!.submenu!
      tree.items.find((entry) => entry.label === 'Claude Tool Access')!.click()
      for (let attempt = 0; attempt < 100 && shown === ''; attempt++) await new Promise((done) => setTimeout(done, 50))
      return shown
    })

    // The message names the fixed list only, so it stays short: a native message cannot scroll.
    const listed = (tools: string[]) => tools.map((tool) => `• ${tool}`).join('\n')
    expect(detail).toBe(
      `Claude may use:\n${listed(['ToolSearch', ...OFFERED])}\n\n` +
        `Not offered by a connected service now:\n${listed(FIXED_LIST.filter((tool) => !OFFERED.includes(tool)))}\n\n` +
        'Every other tool is denied, including web search, commands and local files.',
    )
  })

  // @requirement PRODUCT.md §28.1
  // @requirement PRODUCT.md §28.4
  // @requirement PRODUCT.md §28.5
  test('reports a refused login, a failed answer and a run that offers a tool outside the list', async ({
    userDataDir,
    claude,
  }) => {
    allowRendererError(/Claude Code must use your subscription login/)
    allowRendererError(/Claude: Not logged in/)
    allowRendererError(/Claude Code offers a tool that Tree does not allow/)
    seed(userDataDir, ['please fail'])
    claude.setAuthMethod('api_key_helper')
    const { window } = await launchTree(userDataDir)
    await node(window, 1).click()

    await window.keyboard.press('Meta+p')

    const notice = window.locator('.agent-notice')
    await expect(notice).toHaveText('Claude: Claude Code must use your subscription login, but it uses api_key_helper.')
    expect(claude.calls()).toEqual([])

    claude.setAuthMethod(undefined)
    await window.keyboard.press('Meta+p')

    await expect(notice).toHaveText('Claude: Not logged in. Please run /login')
    expect(await nodeTexts(window)).toEqual(['please fail'])
    expect(claude.requests()).toHaveLength(1)

    // Tree stops the real process at its tool list, before the process writes its own failure.
    claude.offerTool('WebSearch')
    await window.keyboard.press('Meta+p')

    await expect(notice).toHaveText('Claude: Claude Code offers a tool that Tree does not allow: WebSearch.')
    expect(await nodeTexts(window)).toEqual(['please fail'])
    expect(claude.requests()).toHaveLength(2)

    // Tree now reads the tools again before it sends a question. That run asks no model, and while
    // it offers the tool, the question reaches no process.
    await window.keyboard.press('Meta+p')

    await expect.poll(() => claude.calls().length - claude.requests().length).toBe(2)
    await expect(window.locator('.agent-pending')).toHaveCount(0)
    await expect(notice).toHaveText('Claude: Claude Code offers a tool that Tree does not allow: WebSearch.')
    expect(claude.requests()).toHaveLength(2)
  })

  // @requirement PRODUCT.md §28.1
  test('reaches no installed agent command when a test does not provide the fake command', async ({ userDataDir }) => {
    allowRendererError(/Claude Code was not found/)
    seed(userDataDir, ['Question'])
    // A path from the test process's own environment is ignored; only the fake command of a test runs.
    const marker = join(userDataDir, 'outer-command-ran')
    const outer = join(userDataDir, 'outer-command')
    writeFileSync(outer, `#!/bin/sh\ntouch '${marker}'\n`)
    chmodSync(outer, 0o755)
    const saved = process.env['TREE_CLAUDE_PATH']
    process.env['TREE_CLAUDE_PATH'] = outer
    try {
      const { app, window } = await launchTree(userDataDir)
      await node(window, 1).click()

      await window.keyboard.press('Meta+p')

      await expect(window.locator('.agent-notice')).toHaveText(
        'Claude: Claude Code was not found. Install the `claude` command.',
      )
      expect(await nodeTexts(window)).toEqual(['Question'])
      expect(existsSync(marker)).toBe(false)
      const refusal = await app.evaluate(() => {
        const processes = (
          globalThis as typeof globalThis & { __treeChildProcess: typeof import('node:child_process') }
        ).__treeChildProcess
        try {
          processes.spawn('/nonexistent/bin/claude', ['-p', 'Question'])
          return 'started'
        } catch (error) {
          return (error as Error).message
        }
      })
      expect(refusal).toMatch(/^Tests must not start a real agent CLI/)
    } finally {
      if (saved === undefined) delete process.env['TREE_CLAUDE_PATH']
      else process.env['TREE_CLAUDE_PATH'] = saved
    }
  })

  // @requirement PRODUCT.md §28.3
  test('the main process runs at most four requests even when the renderer is bypassed', async ({
    userDataDir,
    claude,
  }) => {
    seed(userDataDir, ['Question'])
    const { window } = await launchTree(userDataDir)

    const outcomes = await window.evaluate(async () => {
      const { treeApi } = globalThis as AgentBridge
      const asked = [1, 2, 3, 4, 5].map((index) => treeApi.askAgent(`slow ${index}`, `list-${index}`))
      const settled = await Promise.allSettled(asked)
      return settled.map((result) => (result.status === 'fulfilled' ? 'answered' : String(result.reason)))
    })

    expect(outcomes.filter((outcome) => outcome === 'answered')).toHaveLength(4)
    expect(outcomes.filter((outcome) => outcome.includes('At most 4 agent requests can run at once.'))).toHaveLength(1)
    expect(claude.requests()).toHaveLength(4)
  })
})

test.describe('Claude answer keys', { tag: '@input' }, () => {
  // @requirement PRODUCT.md §28.1
  // @requirement PRODUCT.md §28.3
  test('sends one request for a held Cmd+P and stops it with Cmd+Option+P from another node of the list', async ({
    userDataDir,
    claude,
  }) => {
    seed(userDataDir, ['A slow question', 'Next'])
    const { window } = await launchTree(userDataDir)
    await node(window, 1).click()
    claude.hold(true)

    await window.keyboard.down('Meta')
    for (let index = 0; index < 10; index += 1) await window.keyboard.down('p')
    await window.keyboard.up('p')
    await window.keyboard.press('p')
    await window.keyboard.up('Meta')

    const status = window.locator('.agent-pending')
    const notice = window.locator('.agent-notice')
    await expect(notice).toHaveText('Claude is still answering in this list.')
    await expect(status).toContainText('Atlassian: searchConfluence: example search terms')
    expect(claude.requests()).toHaveLength(1)

    await node(window, 2).click()
    await window.keyboard.press('Meta+Alt+p')

    await expect(status).toHaveCount(0)
    await expect(notice).toHaveText('Claude request canceled.')
    expect(await nodeTexts(window)).toEqual(['A slow question', 'Next'])

    claude.hold(false)
    await window.keyboard.press('Meta+p')

    await expect.poll(() => nodeTexts(window)).toContain('Answer to: Next')
    expect(claude.requests().map((call) => call.prompt)).toEqual(['A slow question', 'Next'])
  })
})
