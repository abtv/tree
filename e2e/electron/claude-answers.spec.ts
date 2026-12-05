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
  /** Keeps requests at their web search, or lets them finish again with `false`. */
  hold(held: boolean): void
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

function answerTexts(prompt: string, resumed: string): string[] {
  return [
    `Answer to: ${prompt}`,
    `Resumed: ${resumed}`,
    'Options are bold:',
    'first',
    'nested',
    'second',
    'See (One (example.com), Two (example.org)) and https://example.net/news/.',
    'code line',
  ]
}

test.describe('Claude answers', { tag: '@boundary' }, () => {
  // @requirement PRODUCT.md §28.1
  // @requirement PRODUCT.md §28.2
  // @requirement PRODUCT.md §28.4
  // @requirement PRODUCT.md §28.5
  test('answers a node through the Claude Code process and continues the conversation', async ({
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
    await expect(status).toHaveText(/^Claude · 0:0\d · WebSearch: example search terms · ⌥⌘P stops$/)
    expect(await bulletShadow(window, 1)).toContain('inset')
    // The question stays the current row, so its focus dot shows the ring too.
    const focusMarker = window.locator('.node-row', { has: node(window, 1) }).locator('.node-focus-marker')
    await expect(focusMarker).toHaveCSS('box-shadow', /inset/)

    claude.hold(false)

    await expect(status).toHaveCount(0)
    await expect(focusMarker).toHaveCSS('box-shadow', 'none')
    expect(await bulletShadow(window, 1)).toBe('none')
    expect(await nodeTexts(window)).toEqual(['Hello world', ...answerTexts('Hello world', 'no'), 'Next'])
    await expect(node(window, 1)).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    await expect(window.locator('.agent-notice')).toHaveText(
      'Haiku 5.5 · medium (91% ctx left) · 14.2k in / 380 out · 4.1 s · session 14.6k tokens · 1 tool call denied',
    )
    await expect(window.getByRole('link', { name: 'One', exact: true })).toHaveAttribute(
      'href',
      'https://example.com/a/',
    )
    await expect(window.getByRole('link', { name: 'Two', exact: true })).toHaveAttribute(
      'href',
      'https://example.org/wiki/Item_a.b.',
    )
    await expect(window.getByRole('link', { name: 'https://example.net/news/' })).toHaveAttribute(
      'href',
      'https://example.net/news/',
    )

    const discovery = claude.calls().find((call) => !call.args.includes('--allowedTools'))!
    const first = claude.requests()[0]!
    expect(first.prompt).toBe('Hello world')
    expect(first.args).not.toContain('--resume')
    expect(argument(first, '--allowedTools')).toBe(
      'WebSearch,ToolSearch,mcp__claude_ai_Mail__search,mcp__claude_ai_Mail__read_message,mcp__tracker__listIssues',
    )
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
      'WebFetch',
      'ListMcpResourcesTool',
      'ReadMcpResourceTool',
      'mcp__claude_ai_Mail__send_message',
      'mcp__tracker__create_issue',
      'mcp__tracker__get_or_create_label',
      'mcp__fetch__fetch',
      'mcp__browser__navigate',
    ])
    // Discovery needs its built-in command; a question never runs one.
    expect(discovery.prompt).toBe('/theme')
    expect(discovery.args).not.toContain('--disable-slash-commands')
    expect(first.args).toContain('--disable-slash-commands')
    // A hook refuses each call of an MCP tool outside the allow list when Claude makes it.
    expect(discovery.args).not.toContain('--settings')
    expect(JSON.parse(argument(first, '--settings')!)).toMatchObject({
      disableAllHooks: false,
      hooks: {
        PreToolUse: [
          {
            matcher:
              '^(?!(?:mcp__claude_ai_Mail__search|mcp__claude_ai_Mail__read_message|mcp__tracker__listIssues)$)mcp__',
          },
        ],
      },
    })
    for (const call of [discovery, first]) {
      expect(argument(call, '--setting-sources')).toBe('project,local')
      expect(argument(call, '--tools')).toBe('WebSearch,ToolSearch')
      expect(argument(call, '--model')).toBe('haiku')
      // macOS adds `__CF_USER_TEXT_ENCODING` to every process it starts.
      expect(
        Object.keys(call.env)
          .filter((name) => name !== '__CF_USER_TEXT_ENCODING')
          .sort(),
      ).toEqual([
        'CLAUDE_CODE_EFFORT_LEVEL',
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
    expect(argument(claude.requests()[1]!, '--resume')).toMatch(/^session-\d+$/)
    await expect(window.locator('.agent-notice')).toContainText('session 29.2k tokens')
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

    const [allowed = '', denied = ''] = detail.split('Claude may not use:')
    expect(allowed).toContain('• WebSearch\n• ToolSearch\n• mcp__claude_ai_Mail__search')
    expect(allowed).not.toContain('send_message')
    expect(denied).toContain('• WebFetch')
    expect(denied).toContain('• mcp__claude_ai_Mail__send_message')
  })

  // @requirement PRODUCT.md §28.1
  // @requirement PRODUCT.md §28.5
  test('reports a refused login and a failed answer, then retries the login check', async ({ userDataDir, claude }) => {
    allowRendererError(/Claude Code must use your subscription login/)
    allowRendererError(/Claude: Not logged in/)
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
    await expect(status).toContainText('WebSearch: example search terms')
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
