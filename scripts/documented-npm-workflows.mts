// Development documents whose `npm run` names must stay inside each coding tool's approval boundary.
// docs/DEVELOPMENT_REFERENCE.md holds reference material moved out of the development guide, so its
// workflows are governed exactly like the guide's.
export const DEVELOPMENT_DOCUMENTS = ['docs/DEVELOPMENT.md', 'docs/DEVELOPMENT_REFERENCE.md'] as const

export type ToolDecision = 'permitted' | 'prompt' | 'denied'

export function documentedNpmWorkflows(contents: readonly string[]) {
  const names = contents.flatMap((content) =>
    [...content.matchAll(/npm run [A-Za-z0-9:_-]+/g)].map((match) => match[0]),
  )
  return [...new Set(names)]
}

// A tool must run every documented workflow without a new approval.
export function findWorkflowApprovalIssues(
  tool: string,
  workflows: readonly string[],
  decide: (command: string) => ToolDecision,
) {
  return workflows
    .filter((command) => decide(command) !== 'permitted')
    .map((command) => `${tool}: documented workflow ${command} must run without a new approval`)
}
