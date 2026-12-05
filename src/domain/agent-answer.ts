import { isHttpUrl } from './document-links'
import type { LinkRange, TreeNode } from './document-types'

// Turns Claude's Markdown answer into an outline of plain-text nodes (`docs/PRODUCT.md` §28.2).

export interface AgentUsageFacts {
  readonly model?: string
  readonly inputTokens: number
  readonly outputTokens: number
  readonly durationMs?: number
  readonly deniedTools: number
  readonly sessionTokens?: number
  readonly effort?: string
  readonly contextLeftPercent?: number
}

/**
 * `claude-haiku-5-5` reads as `Haiku 5.5` and `claude-sonnet-4-20250514` as `Sonnet 4`: a date is
 * not a minor version. An unknown id is shown as it is.
 */
function modelLabel(model: string): string {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?=-|$))?/.exec(model)
  if (match === null) return model
  const family = match[1]!
  return `${family[0]!.toUpperCase()}${family.slice(1)} ${match[2]!}${match[3] === undefined ? '' : `.${match[3]}`}`
}

function tokenCount(tokens: number): string {
  return tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(1)}k`
}

/** `medium (83% ctx left)`, leaving out what the agent did not report. */
function modelState(usage: AgentUsageFacts): string | undefined {
  const parts = [
    ...(usage.effort === undefined ? [] : [usage.effort]),
    ...(usage.contextLeftPercent === undefined ? [] : [`(${usage.contextLeftPercent}% ctx left)`]),
  ]
  return parts.length === 0 ? undefined : parts.join(' ')
}

/** For example `Haiku 5.5 · medium (98% ctx left) · 14.2k in / 380 out · 4.1 s · session 29.2k tokens`. */
export function agentUsageSummary(usage: AgentUsageFacts): string {
  const state = modelState(usage)
  return [
    ...(usage.model === undefined ? [] : [modelLabel(usage.model)]),
    ...(state === undefined ? [] : [state]),
    `${tokenCount(usage.inputTokens)} in / ${tokenCount(usage.outputTokens)} out`,
    ...(usage.durationMs === undefined ? [] : [`${(usage.durationMs / 1000).toFixed(1)} s`]),
    ...(usage.sessionTokens === undefined ? [] : [`session ${tokenCount(usage.sessionTokens)} tokens`]),
    ...(usage.deniedTools === 0
      ? []
      : [`${usage.deniedTools} tool ${usage.deniedTools === 1 ? 'call' : 'calls'} denied`]),
  ].join(' · ')
}

const FENCE = /^\s*(?:```|~~~)/
const LIST_ITEM = /^(\s*)(?:[-*+]|(\d+[.)]))\s+(.*)$/
const HEADING = /^\s*#{1,6}\s+/

/**
 * A Markdown link `[label](url)`, an autolink `<url>`, or a bare URL. A bare URL leaves out the
 * punctuation that ends a sentence; a Markdown link URL may contain balanced parentheses.
 */
const LINK =
  /\[([^\]]+)\]\((https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)|<(https?:\/\/[^\s>]+)>|(https?:\/\/[^\s<>()[\]]*[^\s<>()[\].,;:!?'"])/g

interface RichLine {
  text: string
  links: LinkRange[]
}

/**
 * Whether a link label already names the link's site as a whole word, as `example.com` or
 * `www.example.com` does; a longer name such as `google.com` hides `oogle.com`, so it does not count.
 */
function namesSite(label: string, site: string): boolean {
  return label
    .toLowerCase()
    .split(/[^a-z0-9.-]+/)
    .map((word) => word.replace(/^www\./, '').replace(/\.+$/, ''))
    .includes(site)
}

/** Removes bold markers and turns Markdown links and bare URLs into Tree links. */
function rich(raw: string): RichLine {
  const source = raw
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .trimEnd()
  let text = ''
  const links: LinkRange[] = []
  let consumed = 0
  for (const match of source.matchAll(LINK)) {
    const [whole, label, labelUrl, autolink, bare] = match
    const url = labelUrl ?? autolink ?? bare!
    const shown = label ?? url
    text += source.slice(consumed, match.index)
    const start = text.length
    text += shown
    if (isHttpUrl(url)) {
      links.push({ start, end: text.length, url })
      // A label can hide where a link goes, and an injected link can carry data in its URL, so a
      // labeled link shows its site after the label.
      const site = new URL(url).hostname.replace(/^www\./, '')
      if (label !== undefined && !namesSite(label, site)) text += ` (${site})`
    }
    consumed = match.index + whole.length
  }
  text += source.slice(consumed)
  return { text, links }
}

/**
 * Each nonempty line becomes a node. List items become children of the line above them, nested by
 * indentation; bold markers, heading markers and code fences are removed. Node ids are placeholders
 * that the insertion replaces.
 */
interface OutlineNode extends RichLine {
  children: OutlineNode[]
}

function toTreeNode({ text, links, children }: OutlineNode): TreeNode {
  return { id: '', text, ...(links.length === 0 ? {} : { links }), children: children.map(toTreeNode) }
}

/** The width of a line's leading whitespace; a tab counts as four spaces. */
function indentOf(line: string): number {
  return /^\s*/.exec(line)![0].replace(/\t/g, '    ').length
}

export function agentAnswerOutline(answer: string): TreeNode[] {
  const roots: OutlineNode[] = []
  // The open parents for list items: the latest paragraph line, then the open list items by indent.
  let stack: Array<{ indent: number; node: OutlineNode }> = []

  for (const raw of answer.split(/\r?\n/)) {
    if (raw.trim() === '' || FENCE.test(raw)) continue

    const item = LIST_ITEM.exec(raw)
    if (item === null) {
      // An indented line under a list item continues that item, as a Markdown list paragraph does.
      const lineIndent = indentOf(raw)
      const owner =
        lineIndent === 0 ? undefined : stack.findLast((open) => open.indent >= 0 && open.indent < lineIndent)
      if (owner !== undefined) {
        owner.node.children.push({ ...rich(raw.trim()), children: [] })
        continue
      }
      const node: OutlineNode = { ...rich(raw.replace(HEADING, '')), children: [] }
      roots.push(node)
      stack = [{ indent: -1, node }]
      continue
    }

    const indent = indentOf(item[1]!)
    const node: OutlineNode = { ...rich(item[2] === undefined ? item[3]! : `${item[2]} ${item[3]!}`), children: [] }
    while (stack.length > 0 && stack.at(-1)!.indent >= indent) stack.pop()
    const parent = stack.at(-1)?.node
    if (parent === undefined) roots.push(node)
    else parent.children.push(node)
    stack.push({ indent, node })
  }
  return roots.map(toTreeNode)
}
