import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { productOwnText, scanProductSections } from './product-sections.mts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const EXEMPTIONS = new Map([
  ['1', 'Product overview; executable rules are specified in the detailed sections.'],
  ['1.1', 'Product priorities and conflict governance; their behavior is owned by the referenced requirements.'],
  ['1.2', 'Product Owner governance for exploratory sections, rather than application behavior.'],
  [
    '1.3',
    'Standing convention applied while checking every change; its behavior is owned by the requirements it governs.',
  ],
])

// docs/AGENT_WORKFLOW.md §9: native shell/shortcuts, persistence, attachments, clipboard, and drag-and-drop.
export const BOUNDARY_SECTIONS = new Set([
  '1.5',
  '2.2',
  '2.3',
  '2.4',
  '2.5',
  '3',
  '9',
  '9.1',
  '9.2',
  '9.3',
  '9.4',
  '11',
  '12',
  '13',
  '13.1',
  '13.2',
  '14',
  '15',
  '15.1',
  '16',
  '16.1',
  '16.1.1',
  '16.1.2',
  '16.1.3',
  '16.1.4',
  '16.2',
  '17',
  '17.1',
  '18',
  '20.1',
  '20.2.1',
  '20.2.5',
  '20.2.8',
  '20.2.12',
  '20.2.22',
  '20.2.26',
  '20.2.31',
  '21',
  '24',
  '24.1',
  '24.2',
  '24.3',
  '24.4',
  '24.5',
  '24.6',
  '25',
  '25.1',
  '25.2',
  '25.3',
  '25.4',
])

export function compareSectionIds(left: string, right: string) {
  const leftParts = left.split('.').map(Number)
  const rightParts = right.split('.').map(Number)
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const difference = (leftParts[index] ?? -1) - (rightParts[index] ?? -1)
    if (difference !== 0) return difference
  }
  return 0
}

// The specification is the index plus every file under docs/product/. Each file is scanned on its own,
// then the sections are merged in numeric order, so a parent is detected by its next section number.
export function scanProductDocuments(documents: { path: string; content: string }[]) {
  return documents
    .flatMap(({ content }) => scanProductSections(content))
    .sort((left, right) => compareSectionIds(left.id, right.id))
}

function describeSections(sections: ReturnType<typeof scanProductSections>) {
  return sections.map((section, index) => {
    const hasChildren = (sections[index + 1]?.level ?? 0) > section.level
    const ownText = productOwnText(section.lines)
    return { id: section.id, title: section.title, required: !hasChildren || ownText.length > 0 }
  })
}

export function parseSections(content: string) {
  return describeSections(scanProductDocuments([{ path: 'docs/PRODUCT.md', content }]))
}

export function checkCoverage({
  product,
  productFiles,
  files,
  exemptions = EXEMPTIONS,
  boundarySections = BOUNDARY_SECTIONS,
}: {
  product?: string
  productFiles?: { path: string; content: string }[]
  files: { path: string; content: string }[]
  exemptions?: Map<string, string>
  boundarySections?: Set<string>
}) {
  const scanned = scanProductDocuments(productFiles ?? [{ path: 'docs/PRODUCT.md', content: product ?? '' }])
  const sections = describeSections(scanned)
  const ids = new Set(sections.map((section) => section.id))
  const issues = []
  for (const section of scanned) {
    if (section.level !== section.id.split('.').length + 1) {
      issues.push(`PRODUCT.md §${section.id}: heading level does not match its number depth`)
    }
  }
  if (sections.length === 0) issues.push('PRODUCT.md: no numbered sections found')
  if (ids.size !== sections.length) issues.push('PRODUCT.md: duplicate numbered sections')
  for (const [id, reason] of exemptions) {
    if (!ids.has(id)) issues.push(`Exemption names missing PRODUCT.md §${id}`)
    if (typeof reason !== 'string' || reason.trim() === '') issues.push(`PRODUCT.md §${id}: exemption needs a reason`)
  }
  for (const id of boundarySections) {
    if (!ids.has(id)) issues.push(`Boundary list names missing PRODUCT.md §${id}`)
  }
  const marked = new Set()
  const e2eMarked = new Set()
  for (const { path, content } of files) {
    const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true)
    const comments = new Map<number, number>()
    const visit = (node: ts.Node): void => {
      for (const range of ts.getLeadingCommentRanges(content, node.pos) ?? []) {
        if (range.kind === ts.SyntaxKind.SingleLineCommentTrivia) comments.set(range.pos, range.end)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    for (const [start, end] of comments) {
      const line = content.slice(start, end)
      if (!/^\/\/\s*@requirement\b/.test(line)) continue
      const lineStart = content.lastIndexOf('\n', start - 1) + 1
      const lineNumber = source.getLineAndCharacterOfPosition(start).line + 1
      const marker = /^\/\/\s*@requirement PRODUCT\.md §(\d+(?:\.\d+)*)\s*$/.exec(line)
      const standalone = /^\s*$/.test(content.slice(lineStart, start))
      if (!marker || !standalone) {
        issues.push(`${path}:${lineNumber}: malformed requirement marker`)
        continue
      }
      const id = marker[1]!
      if (!ids.has(id)) issues.push(`${path}:${lineNumber}: unknown PRODUCT.md §${id}`)
      else if (!sections.find((section) => section.id === id)!.required) {
        issues.push(
          `${path}:${lineNumber}: PRODUCT.md §${id} has numbered subsections and no text of its own; cite a subsection`,
        )
      }
      marked.add(id)
      if (path.startsWith('e2e/')) e2eMarked.add(id)
    }
  }
  for (const { id, required } of sections) {
    if (!required || exemptions.has(id)) continue
    if (!marked.has(id)) issues.push(`PRODUCT.md §${id}: missing test marker`)
    if (boundarySections.has(id) && !e2eMarked.has(id)) issues.push(`PRODUCT.md §${id}: missing E2E marker`)
  }
  return { issues, requirementCount: sections.filter(({ id, required }) => required && !exemptions.has(id)).length }
}

export function runChecks({
  rootDirectory = ROOT,
  exemptions = EXEMPTIONS,
  boundarySections = BOUNDARY_SECTIONS,
} = {}) {
  const files: { path: string; content: string }[] = []
  const walk = (directory: string, kind: string) => {
    if (!existsSync(directory)) return
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) walk(path, kind)
      else if (
        entry.isFile() &&
        (kind === 'src' ? /\.test\.[cm]?[jt]sx?$/.test(entry.name) : /\.(?:ts|mts|mjs)$/.test(entry.name))
      ) {
        files.push({ path: relative(rootDirectory, path).split('\\').join('/'), content: readFileSync(path, 'utf8') })
      }
    }
  }
  for (const kind of ['src', 'e2e', 'perf']) walk(join(rootDirectory, kind), kind)
  walk(join(rootDirectory, 'scripts'), 'src')
  const index = readFileSync(join(rootDirectory, 'docs/PRODUCT.md'), 'utf8')
  const productFiles = [{ path: 'docs/PRODUCT.md', content: index }]
  const productDirectory = join(rootDirectory, 'docs/product')
  if (existsSync(productDirectory)) {
    const names = readdirSync(productDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name)
      .sort()
    for (const name of names) {
      productFiles.push({
        path: `docs/product/${name}`,
        content: readFileSync(join(productDirectory, name), 'utf8'),
      })
    }
  }
  return checkCoverage({
    productFiles,
    files,
    exemptions,
    boundarySections,
  })
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { issues, requirementCount } = runChecks()
  if (issues.length > 0) {
    console.error(`Requirement coverage checks failed (${issues.length} issues):`)
    for (const issue of issues) console.error(`  - ${issue}`)
    process.exitCode = 1
  } else console.log(`Requirement coverage checks passed (${requirementCount} numbered requirements).`)
}
