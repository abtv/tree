import { exec, execFile, execFileSync, execSync, fork, spawn, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

// Every refused command names a missing path or fails before reaching the agent, so even a broken
// guard starts no real agent CLI from this file.
const REFUSED = /Tests must not start a real agent CLI/

describe('agent process guard of every Vitest worker', () => {
  it.each([
    ['an agent command by path', () => spawn('/nonexistent/bin/claude', ['-p', 'Question'])],
    ['another agent, in any letter case', () => spawnSync('/nonexistent/bin/Codex', ['exec', 'Question'])],
    ['an agent through execFile', () => execFile('/nonexistent/bin/gemini', ['-p', 'Question'])],
    ['an agent behind env', () => execFileSync('/nonexistent/env', ['A=1', '-i', '/nonexistent/opencode', 'run'])],
    ['an agent inside a shell script', () => spawn('/nonexistent/sh', ['-lc', 'cd /nonexistent && claude -p x'])],
    ['an agent with the shell option', () => spawn('/nonexistent/claude -p x', { shell: true })],
    ['an agent command line', () => exec('cd /nonexistent && claude -p x')],
    ['a later agent command after assignments', () => execSync('true; FOO=1 /nonexistent/codex exec x')],
    ['an agent package through npx', () => spawn('/nonexistent/npx', ['-y', '@anthropic-ai/claude-code', '-p'])],
    ['an agent package script', () => fork('/nonexistent/node_modules/@openai/codex/bin/codex.js', ['exec'])],
    ['a promisified execFile', () => promisify(execFile)('/nonexistent/bin/claude', ['auth', 'status'])],
  ])('refuses %s', (_name, start) => {
    expect(start).toThrow(REFUSED)
  })

  it('runs other commands unchanged, including the promisified result and agent names as plain arguments', async () => {
    const output = execFileSync(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', 'claude'], {
      encoding: 'utf8',
    })

    const promised = await promisify(execFile)(process.execPath, ['-e', 'process.stdout.write("ok")'])

    expect(output).toBe('claude')
    expect(promised).toEqual({ stdout: 'ok', stderr: '' })
  })
})
