const childProcess = require('node:child_process')
const { syncBuiltinESMExports } = require('node:module')
const { basename } = require('node:path')
const { promisify } = require('node:util')

// Tests never start a real agent CLI (docs/DEVELOPMENT.md §12, "Agent processes in tests"): it would
// use the owner's account, subscription and connected services. Every Vitest worker installs this
// guard through `src/test/agent-process-guard-setup.ts`, and every Electron launch through
// `electron-entry.cjs` does. Tests use the fake CLI `fake-claude.mts` or a mocked `child_process`.

const AGENT_COMMANDS = new Set([
  'claude',
  'codex',
  'gemini',
  'opencode',
  'aider',
  'cursor-agent',
  'copilot',
  'amp',
  'goose',
  'qwen',
  'crush',
])
const AGENT_PACKAGES = [
  '@anthropic-ai/claude-code',
  '@anthropic-ai/claude-agent-sdk',
  '@openai/codex',
  '@google/gemini-cli',
  '@github/copilot',
  '@sourcegraph/amp',
  '@qwen-code/qwen-code',
  'opencode-ai',
]
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
// Commands that run another command named among their arguments.
const WRAPPERS = new Set(['env', 'npx', 'pnpx', 'bunx', 'nohup', 'time', 'exec', 'command', 'xargs', 'sudo', 'arch'])
const SHELL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!'])

function commandName(file) {
  return basename(String(file))
    .toLowerCase()
    .replace(/\.(exe|cmd|bat)$/, '')
}

function namesAgentPackage(text) {
  return AGENT_PACKAGES.some((name) => text.includes(name))
}

function unquote(word) {
  return word.replace(/^['"]+|['"]+$/g, '')
}

/** Whether running `file` with `args`, directly or through a shell or wrapper, starts an agent CLI. */
function startsAgent(file, args) {
  const command = String(file)
  const words = args.map(String)
  if ([command, ...words].some(namesAgentPackage)) return true
  const name = commandName(command)
  if (AGENT_COMMANDS.has(name)) return true
  if (SHELLS.has(name)) {
    const flag = words.findIndex((word) => /^-[a-z]*c[a-z]*$/i.test(word))
    return flag !== -1 && flag + 1 < words.length && scriptStartsAgent(words[flag + 1])
  }
  if (WRAPPERS.has(name)) {
    const rest = words.filter((word) => !word.startsWith('-') && !/^[A-Za-z_]\w*=/.test(word))
    return rest.some((word, index) => startsAgent(word, rest.slice(index + 1)))
  }
  return false
}

/** Whether a shell command line starts an agent CLI in any of its simple commands. */
function scriptStartsAgent(script) {
  return String(script)
    .split(/[;&|\n(){}`]|\$\(/)
    .some((part) => {
      const words = part.trim().split(/\s+/).filter(Boolean).map(unquote)
      while (words.length > 0 && (SHELL_KEYWORDS.has(words[0]) || /^[A-Za-z_]\w*=/.test(words[0]))) words.shift()
      return words.length > 0 && startsAgent(words[0], words.slice(1))
    })
}

function refuse(description) {
  throw new Error(
    `Tests must not start a real agent CLI (${description}). Use e2e/electron/fake-claude.mts or mock node:child_process.`,
  )
}

/** Refuses a file run with `args` and `options`, where `args` may be left out. */
function checkFile(file, args, options) {
  const list = Array.isArray(args) ? args : []
  const settings = Array.isArray(args) ? options : args
  const shell = settings !== null && typeof settings === 'object' && Boolean(settings.shell)
  const line = [file, ...list].join(' ')
  if (shell ? scriptStartsAgent(line) : startsAgent(file, list)) refuse(line)
}

function checkCommand(command) {
  if (scriptStartsAgent(command)) refuse(String(command))
}

function guard(original, check) {
  const guarded = function (...args) {
    check(...args)
    return original.apply(this, args)
  }
  const custom = original[promisify.custom]
  if (custom !== undefined) {
    // `util.promisify(execFile)` resolves to `{ stdout, stderr }` only through this custom form.
    guarded[promisify.custom] = (...args) => {
      check(...args)
      return custom(...args)
    }
  }
  return guarded
}

function installAgentProcessGuard() {
  if (childProcess.spawn.treeAgentGuard === true) return
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    childProcess[name] = guard(childProcess[name], checkFile)
  }
  for (const name of ['exec', 'execSync']) childProcess[name] = guard(childProcess[name], checkCommand)
  childProcess.fork = guard(childProcess.fork, (modulePath, args) =>
    startsAgent(modulePath, Array.isArray(args) ? args : []) ? refuse(String(modulePath)) : undefined,
  )
  childProcess.spawn.treeAgentGuard = true
  syncBuiltinESMExports()
}

module.exports = { installAgentProcessGuard }
