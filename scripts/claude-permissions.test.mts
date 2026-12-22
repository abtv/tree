import { spawnSync } from 'node:child_process'

import { describe, expect, it } from 'vitest'

import { claudeDecision, type ClaudeSettings, readClaudeSettings } from './claude-permissions.mts'

const settings: ClaudeSettings = {
  permissions: {
    allow: ['Bash(npm run test*)', 'Bash(npm run check*)'],
    ask: ['Bash(npm run release*)'],
    deny: ['Bash(node *)', 'Bash(npm run check:danger*)'],
  },
  sandbox: { enabled: true, autoAllowBashIfSandboxed: true, excludedCommands: ['npm run test:e2e*', 'npm run dev'] },
}

describe('Claude Code permission decision', () => {
  it('applies deny before ask before allow', () => {
    expect(claudeDecision(settings, 'npm run check:danger')).toBe('deny')
    expect(claudeDecision(settings, 'npm run release')).toBe('ask')
    expect(claudeDecision(settings, 'npm run check:docs')).toBe('allow')
  })

  it('auto-allows a sandboxed command without a rule', () => {
    expect(claudeDecision(settings, 'npm run lint')).toBe('sandbox')
  })

  it('prompts for a command excluded from the sandbox without an allow rule', () => {
    expect(claudeDecision(settings, 'npm run dev')).toBe('ask')
    expect(claudeDecision(settings, 'npm run test:e2e -- spec.ts')).toBe('allow')
  })

  it('prompts for an unruled command when the sandbox does not auto-allow', () => {
    const strict: ClaudeSettings = { ...settings, sandbox: { enabled: true, autoAllowBashIfSandboxed: false } }

    expect(claudeDecision(strict, 'npm run lint')).toBe('ask')
  })
})

const bashHooks = (readClaudeSettings().hooks?.PreToolUse ?? [])
  .filter(({ matcher }) => matcher === 'Bash')
  .flatMap((entry) => entry.hooks.map(({ command }) => command))

// Runs the committed hooks as Claude Code does: one shell per hook with the tool call on stdin.
function deniedByHook(command: string) {
  const input = JSON.stringify({ tool_input: { command } })

  return bashHooks.some((hook) => {
    const result = spawnSync('sh', ['-c', hook], { encoding: 'utf8', input })
    if (result.status !== 0) throw new Error(result.stderr)

    return result.stdout.includes('"permissionDecision":"deny"')
  })
}

// The hooks are jq programs, so a machine without jq cannot run them.
describe.skipIf(spawnSync('jq', ['--version']).status !== 0)('Claude Code Bash hooks', () => {
  it.each(['npm test && npm run lint', 'npm test || true', 'grep "a" b.txt && ls', 'echo "$(npm test && ls)"'])(
    'deny the command chain %s',
    (command) => {
      expect(deniedByHook(command)).toBe(true)
    },
  )

  it.each(['grep -n "| T1\\|| T2" plan.md', "awk '$1>300 && $1<440' sizes.txt", "sed -e 's|/[^/]*$||' paths.txt"])(
    'accept the quoted operator in %s',
    (command) => {
      expect(deniedByHook(command)).toBe(false)
    },
  )
})
