// The answer of Claude Code as the main process returns it (`docs/PRODUCT.md` §28). This file imports
// nothing, so the owner-run check `scripts/verify-claude-answers.mts` can load the runner without the
// rest of the IPC contract.

/** What one Claude answer used, as Claude Code reported it. */
export interface AgentUsage {
  /** The model that wrote most of the answer, for example `claude-haiku-5-5`. */
  readonly model?: string
  /** Input tokens, including cache reads and writes. */
  readonly inputTokens: number
  readonly outputTokens: number
  readonly durationMs?: number
  /** Tool calls the permission rules refused. */
  readonly deniedTools: number
  readonly effort?: string
  /** The share of the model's context window still free after this answer, 0–100. */
  readonly contextLeftPercent?: number
}

export interface AgentAnswer {
  readonly text: string
  readonly usage?: AgentUsage
}
