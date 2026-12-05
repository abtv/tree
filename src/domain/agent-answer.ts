import { isHttpUrl } from './document-links'
import type { LinkRange, TreeNode } from './document-types'

// Turns Claude's Markdown answer into an outline of plain-text nodes (`docs/PRODUCT.md` §28.2).

export interface AgentUsageFacts {
  readonly model?: string
  readonly inputTokens: number
  readonly outputTokens: number
  readonly durationMs?: number
  readonly deniedTools: number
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

/** For example `Haiku 5.5 · medium (98% ctx left) · 14.2k in / 380 out · 4.1 s · 1 tool call denied`. */
export function agentUsageSummary(usage: AgentUsageFacts): string {
  const state = modelState(usage)
  return [
    ...(usage.model === undefined ? [] : [modelLabel(usage.model)]),
    ...(state === undefined ? [] : [state]),
    `${tokenCount(usage.inputTokens)} in / ${tokenCount(usage.outputTokens)} out`,
    ...(usage.durationMs === undefined ? [] : [`${(usage.durationMs / 1000).toFixed(1)} s`]),
    ...(usage.deniedTools === 0
      ? []
      : [`${usage.deniedTools} tool ${usage.deniedTools === 1 ? 'call' : 'calls'} denied`]),
  ].join(' · ')
}

const FENCE = /^\s*(?:```|~~~)/
const LIST_ITEM = /^(\s*)(?:[-*+]|(\d+[.)]))\s+(.*)$/
const HEADING = /^\s*#{1,6}\s+/

/** Text between backticks, which Markdown shows as written. */
const CODE_SPAN = /`[^`]+`/g
/**
 * Text between backticks; a Markdown link `[label](url)`; an autolink `<url>`; or a bare URL. A bare
 * URL leaves out the punctuation that ends a sentence and the bold markers around it; a Markdown link
 * URL may contain balanced parentheses.
 */
const TOKEN =
  /(`[^`]+`)|\[([^\]]+)\]\((https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)|<(https?:\/\/[^\s>]+)>|(https?:\/\/[^\s<>()[\]`]*[^\s<>()[\].,;:!?'"`*_])/g
/** Holds the place of a token while bold markers are removed; `rich` first removes it from the line. */
const SLOT = String.fromCodePoint(0xe000)

interface RichLine {
  text: string
  links: LinkRange[]
}

/** The paths of a text document, a spreadsheet and a presentation on `docs.google.com`. */
const GOOGLE_DOCUMENT_PATH = /^\/(?:document|spreadsheets|presentation)\//

/**
 * The paths of a file and of a folder on `drive.google.com`. Another page of that host may load the
 * address of another site, so no other path is allowed.
 */
const GOOGLE_DRIVE_PATH = /^\/(?:file|drive)\//

/**
 * Whether an answer may link to this address: an Atlassian cloud site, a Google document, or a
 * Google Drive file or folder (`docs/PRODUCT.md` §28.2). An injected instruction can make Claude
 * write a link whose address carries the text of a private document to another site, so every other
 * address stays plain text.
 *
 * The address must name its host plainly, as `https://host/…`: with an account, a port or a character
 * that another URL parser could read as a different host, it is not allowed.
 */
export function isAllowedAnswerLink(address: string): boolean {
  if (!isHttpUrl(address)) return false
  const url = new URL(address)
  const origin = `https://${url.hostname}`
  if (address.slice(0, origin.length).toLowerCase() !== origin) return false
  const next = address[origin.length]
  if (next !== undefined && next !== '/' && next !== '?' && next !== '#') return false

  if (url.hostname.endsWith('.atlassian.net')) return url.hostname.length > '.atlassian.net'.length
  if (url.hostname === 'drive.google.com') return GOOGLE_DRIVE_PATH.test(url.pathname)
  return url.hostname === 'docs.google.com' && GOOGLE_DOCUMENT_PATH.test(url.pathname)
}

/** Removes bold markers. `__` inside a word, as in `snake__case__name`, is not one, as in CommonMark. */
function withoutBold(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/(?<![\p{L}\p{N}_])__(.+?)__(?![\p{L}\p{N}_])/gu, '$1')
}

/** Removes bold markers outside text between backticks, as in a link label. */
function withoutBoldOutsideCode(text: string): string {
  const codes: string[] = []
  const parts = withoutBold(
    text.replace(CODE_SPAN, (code) => {
      codes.push(code)
      return SLOT
    }),
  ).split(SLOT)
  return parts.map((part, index) => (index === 0 ? part : `${codes[index - 1]!}${part}`)).join('')
}

type Token = { readonly code: string } | { readonly label?: string; readonly url: string }

/**
 * Removes bold markers and turns the addresses of allowed sites into Tree links; any other address
 * stays plain text. Links and text between backticks are found first, so no marker is removed from a
 * web address or from code.
 *
 * A Tree link's text is its address (`docs/PRODUCT.md` §12): a link with other text is dropped when
 * its notes are loaded or its node is edited. So a Markdown link becomes its label and then its whole
 * address in parentheses, and only the address is the link. The label can then not hide where the
 * link goes.
 */
function rich(raw: string): RichLine {
  const tokens: Token[] = []
  const masked = raw
    .replaceAll(SLOT, '')
    .trimEnd()
    .replace(TOKEN, (_whole, code?: string, label?: string, labelUrl?: string, autolink?: string, bare?: string) => {
      tokens.push(
        code === undefined
          ? { ...(label === undefined ? {} : { label }), url: labelUrl ?? autolink ?? bare! }
          : { code },
      )
      return SLOT
    })
  const parts = withoutBold(masked).split(SLOT)
  let text = parts[0]!
  const links: LinkRange[] = []
  for (const [index, token] of tokens.entries()) {
    if ('code' in token) text += token.code
    else {
      const label = token.label === undefined ? undefined : withoutBoldOutsideCode(token.label)
      // A label that is the address itself is not repeated.
      const labeled = label !== undefined && label !== token.url
      if (labeled) text += `${label} (`

      const start = text.length
      text += token.url
      if (isAllowedAnswerLink(token.url)) links.push({ start, end: text.length, url: token.url })

      if (labeled) text += ')'
    }
    text += parts[index + 1]!
  }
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
