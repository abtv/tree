import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// docs/DEVELOPMENT.md §8, "E2E admission", defines the reasons.
export const REASONS = new Set(['@boundary', '@render', '@input'])

export const BASELINE_PATH = 'config/testing/e2e-reason-baseline.json'

const TEST_MODIFIERS = new Set(['only', 'skip', 'fixme', 'fail'])
const DESCRIBE_MODIFIERS = new Set(['only', 'skip', 'fixme', 'serial', 'parallel'])
const TITLE_TAG = /(?:^|\s)(@[\w-]+)/g

export interface Declaration {
  line: number
  title: string
  tags: string[]
}

function calleePath(expression: ts.Expression): string[] | null {
  if (ts.isIdentifier(expression)) return [expression.text]
  if (ts.isPropertyAccessExpression(expression)) {
    const parent = calleePath(expression.expression)
    return parent === null ? null : [...parent, expression.name.text]
  }
  return null
}

function titleText(node: ts.Expression | undefined): string | null {
  if (node === undefined) return null
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  // Substitutions are unknown here; a space keeps literal text on either side from forming one token.
  if (ts.isTemplateExpression(node))
    return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ')
  return null
}

function optionTags(node: ts.Expression | undefined): string[] {
  if (node === undefined || !ts.isObjectLiteralExpression(node)) return []
  const tags: string[] = []
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name) || property.name.text !== 'tag') continue
    const value = property.initializer
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) tags.push(value.text)
    else if (ts.isArrayLiteralExpression(value)) {
      for (const element of value.elements) {
        if (ts.isStringLiteral(element) || ts.isNoSubstitutionTemplateLiteral(element)) tags.push(element.text)
      }
    }
  }
  return tags
}

function titleTags(title: string): string[] {
  return [...title.matchAll(TITLE_TAG)].map((match) => match[1]!)
}

// A declaration is a `test(title, ...)` call or one of its title-taking modifiers. Tags come from its details
// argument, its title and every enclosing `test.describe` group, as Playwright applies them.
export function findDeclarations(path: string, content: string): Declaration[] {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true)
  const declarations: Declaration[] = []

  const visit = (node: ts.Node, inherited: string[]): void => {
    let tags = inherited
    if (ts.isCallExpression(node)) {
      const callee = calleePath(node.expression)
      const [first, second] = node.arguments
      if (callee !== null && callee[0] === 'test' && first && second) {
        const literal = titleText(first)
        const details = node.arguments.length >= 3 ? node.arguments[1] : undefined
        const own = [...optionTags(details), ...titleTags(literal ?? '')]
        const isDescribe =
          callee[1] === 'describe' && callee.slice(2).every((modifier) => DESCRIBE_MODIFIERS.has(modifier))
        // skip, fail and fixme also accept a condition and a reason at runtime.
        const hasBody = details !== undefined || ts.isArrowFunction(second) || ts.isFunctionExpression(second)
        const isTest =
          callee.length === 1 ||
          (callee.length === 2 &&
            TEST_MODIFIERS.has(callee[1]!) &&
            (callee[1] === 'only' || literal !== null || hasBody))
        if (isDescribe) tags = [...inherited, ...own]
        else if (isTest) {
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
          const title = literal ?? first.getText(source)
          declarations.push({ line, title, tags: [...inherited, ...own] })
        }
      }
    }
    ts.forEachChild(node, (child) => visit(child, tags))
  }

  visit(source, [])
  return declarations
}

export function checkReasons({
  files,
  baseline,
  reasons = REASONS,
}: {
  files: { path: string; content: string }[]
  baseline: Record<string, number>
  reasons?: Set<string>
}) {
  const issues: string[] = []
  let declarationCount = 0
  let untaggedCount = 0
  const paths = new Set(files.map(({ path }) => path))

  for (const { path, content } of files) {
    const declarations = findDeclarations(path, content)
    const untagged = declarations.filter(({ tags }) => !tags.some((tag) => reasons.has(tag)))
    const allowed = baseline[path] ?? 0
    declarationCount += declarations.length
    untaggedCount += untagged.length

    if (untagged.length > allowed) {
      const list = untagged.map(({ line, title }) => `${path}:${line} "${title}"`).join('; ')
      issues.push(
        `${path}: ${untagged.length} E2E declarations have no reason tag (${[...reasons].join(', ')}); ` +
          `${BASELINE_PATH} allows ${allowed}. Tag the new case or move it to a lower level. Untagged: ${list}`,
      )
    } else if (untagged.length < allowed) {
      issues.push(
        `${path}: ${BASELINE_PATH} allows ${allowed} untagged declarations, but ${untagged.length} remain; lower it`,
      )
    }
  }

  for (const [path, allowed] of Object.entries(baseline)) {
    if (!Number.isInteger(allowed) || allowed <= 0)
      issues.push(`${BASELINE_PATH}: ${path} needs a positive integer count`)
    if (!paths.has(path)) issues.push(`${BASELINE_PATH}: ${path} is not an Electron spec; remove it`)
  }

  return { issues, specCount: files.length, declarationCount, untaggedCount }
}

export function runChecks({ rootDirectory = ROOT } = {}) {
  const files: { path: string; content: string }[] = []
  const walk = (directory: string) => {
    if (!existsSync(directory)) return
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) walk(path)
      // `_*.spec.ts` files are temporary diagnostics (e2e/electron/AGENTS.md) and are not part of the suite.
      else if (entry.isFile() && entry.name.endsWith('.spec.ts') && !entry.name.startsWith('_')) {
        files.push({ path: relative(rootDirectory, path).split('\\').join('/'), content: readFileSync(path, 'utf8') })
      }
    }
  }
  walk(join(rootDirectory, 'e2e', 'electron'))
  const baselineFile = join(rootDirectory, BASELINE_PATH)
  const baseline = existsSync(baselineFile)
    ? (JSON.parse(readFileSync(baselineFile, 'utf8')) as Record<string, number>)
    : {}
  return checkReasons({ files, baseline })
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { issues, specCount, declarationCount, untaggedCount } = runChecks()
  if (issues.length > 0) {
    console.error(`E2E reason checks failed (${issues.length} issues):`)
    for (const issue of issues) console.error(`  - ${issue}`)
    process.exitCode = 1
  } else {
    console.log(
      `E2E reason checks passed (${specCount} specs, ${declarationCount} declarations, ${untaggedCount} untagged within the baseline).`,
    )
  }
}
