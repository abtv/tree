export interface ApiOptions {
  token?: string | undefined
  method?: string
  body?: unknown
}
export type Request = (path: string, options?: ApiOptions) => Promise<unknown>
export interface ApiError extends Error {
  status?: number
  rateLimited?: boolean
  retryAfterMs?: number
}
export interface Reference {
  object: { sha: string }
}
export interface WorkflowRun {
  id: number
  repository: { full_name: string }
  path: string
  event: string
  head_branch: string
  head_sha: string
  run_attempt: number
  status: string
  conclusion: string | null
}
export interface Job {
  name: string
  status: string
  conclusion: string
}
/** The successful `Test and build app` run a publication was started from. */
export interface ValidationIdentity {
  sourceRepository: string
  sourceSha: string
  sourceRunId: string
  sourceRunAttempt: number
}

export async function api(path: string, { token, method = 'GET', body }: ApiOptions = {}): Promise<unknown> {
  const operation = () => singleRequest(path, { token, method, body })
  // Only reads and immutable Git object creation may be replayed without reconciliation.
  const safe = method === 'GET' || (method === 'POST' && /\/git\/(blobs|trees|commits)$/.test(path))
  return safe ? retry(operation) : operation()
}

async function singleRequest(path: string, { token, method = 'GET', body }: ApiOptions): Promise<unknown> {
  if (!/^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\//.test(path) || path.includes('..') || /[\r\n#]/.test(path)) {
    throw new Error('Invalid GitHub API path')
  }
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    redirect: 'error',
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error: ApiError = new Error(`GitHub API ${method} failed (${response.status})`)
    error.status = response.status
    // Classify known denials without exposing remote response text in diagnostics.
    const data = response.status === 403 ? await response.json().catch(() => null) : null
    const message = typeof data?.message === 'string' ? data.message : ''
    const retryAfter = response.headers?.get('retry-after')
    const exhausted = response.headers?.get('x-ratelimit-remaining') === '0'
    error.rateLimited =
      response.status === 429 ||
      (response.status === 403 &&
        (retryAfter != null ||
          exhausted ||
          /^API rate limit exceeded(?: for |$)/.test(message) ||
          /^You have exceeded a secondary rate limit(?:\.|$)/.test(message)))
    if (retryAfter != null) {
      const seconds = Number(retryAfter)
      const delay = Number.isFinite(seconds)
        ? retryAfter.trim() && seconds >= 0
          ? seconds * 1000
          : Infinity
        : Date.parse(retryAfter) - Date.now()
      error.retryAfterMs = Number.isFinite(delay) ? Math.max(0, delay) : Infinity
    }
    if (error.rateLimited && exhausted) {
      const reset = response.headers?.get('x-ratelimit-reset') ?? ''
      const delay = /^\d+$/.test(reset) ? Number(reset) * 1000 - Date.now() : Infinity
      error.retryAfterMs = Math.max(error.retryAfterMs ?? 0, delay)
    }
    if (error.rateLimited) {
      error.retryAfterMs ??= 60000
      error.message += '; rate limit'
    }
    throw error
  }
  return response.status === 204 ? undefined : response.json()
}

function isTransient(error: unknown): boolean {
  return (
    (error as ApiError | null)?.rateLimited === true ||
    [500, 502, 503, 504].includes((error as ApiError | null)?.status ?? -1) ||
    (error instanceof TypeError && error.message === 'fetch failed') ||
    (error instanceof Error && error.name === 'TimeoutError')
  )
}

async function retry<T>(operation: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 90000
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation()
    } catch (error) {
      const failure = error as ApiError | null
      const minimum = failure?.retryAfterMs ?? 0
      if (!isTransient(error) || attempt === 3 || (!failure?.rateLimited && minimum > 60000)) throw error

      const delay = Math.max(
        minimum * (failure?.rateLimited ? 2 ** attempt : 1),
        1000 * 2 ** attempt + Math.floor(Math.random() * 1000),
      )
      if (Date.now() + delay > deadline) throw error

      const reason = failure?.rateLimited ? 'rate limit' : 'temporary failure'
      console.error(`GitHub API ${reason}; retrying in ${delay}ms`)
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

export async function verifyValidation(
  identity: ValidationIdentity,
  { token, request = api }: { token?: string | undefined; request?: Request } = {},
) {
  if (
    identity.sourceRepository !== 'abtv/tree' ||
    !/^[a-f0-9]{40}$/.test(identity.sourceSha) ||
    !/^[1-9][0-9]*$/.test(identity.sourceRunId) ||
    !Number.isSafeInteger(identity.sourceRunAttempt) ||
    identity.sourceRunAttempt < 1
  )
    throw new Error('Invalid validation identity')
  const root = '/repos/abtv/tree'
  const head = (await request(`${root}/git/ref/heads/main`, { token })) as Reference
  if (head.object?.sha !== identity.sourceSha) throw new Error('Source release is stale')
  const run = (await request(`${root}/actions/runs/${identity.sourceRunId}`, { token })) as WorkflowRun
  if (
    run.repository?.full_name !== 'abtv/tree' ||
    run.path !== '.github/workflows/test-and-build-app.yml' ||
    run.event !== 'push' ||
    run.head_branch !== 'main' ||
    run.head_sha !== identity.sourceSha ||
    run.run_attempt !== identity.sourceRunAttempt ||
    run.conclusion !== 'success' ||
    run.status !== 'completed'
  ) {
    throw new Error('Untrusted source release run')
  }
  const jobs: Job[] = []
  for (let page = 1; page <= 20; page++) {
    const response = (await request(
      `${root}/actions/runs/${identity.sourceRunId}/attempts/${identity.sourceRunAttempt}/jobs?per_page=100&page=${page}`,
      { token },
    )) as { jobs: Job[]; total_count: number }
    if (!Array.isArray(response.jobs) || !Number.isSafeInteger(response.total_count) || response.total_count > 2000) {
      throw new Error('Invalid source job list')
    }
    jobs.push(...response.jobs)
    if (jobs.length >= response.total_count) break
    if (response.jobs.length === 0 || page === 20) throw new Error('Incomplete source job list')
  }
  const gates = jobs.filter((job) => job.name === 'Check release version')
  if (gates.length !== 1 || gates[0]!.status !== 'completed' || gates[0]!.conclusion !== 'success') {
    throw new Error('Source release gate did not succeed')
  }
  return run
}
