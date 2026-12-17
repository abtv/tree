import { describe, expect, it, vi } from 'vitest'
import { dispatchedSource, dispatchPublications, releaseNeeded, validateGate } from './publication.mts'
import type { Request } from './github-api.mts'

const sha = 'a'.repeat(40)
const env = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: 'abtv/tree',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: sha,
  VALIDATION_SHA: sha,
  VALIDATION_RUN_ID: '42',
  VALIDATION_RUN_ATTEMPT: '1',
}
const run = {
  id: 42,
  run_attempt: 1,
  head_sha: sha,
  head_branch: 'main',
  event: 'push',
  repository: { full_name: 'abtv/tree' },
  path: '.github/workflows/test-and-build-app.yml',
  status: 'completed',
  conclusion: 'success',
}
const gate = { name: 'Check release version', status: 'completed', conclusion: 'success' }
function fixture(overrides = {}) {
  return vi.fn<Request>(async (path) => {
    if (path.endsWith('/heads/main')) return { object: { sha } }
    if (path.includes('/jobs?')) return { jobs: [gate], total_count: 1 }
    return { ...run, ...overrides }
  })
}

describe('release gates', () => {
  const success = {
    ...Object.fromEntries(['check', 'audit', 'smoke', 'electron', 'memory'].map((key) => [key, { result: 'success' }])),
    version: { result: 'success', outputs: { ready: 'true' } },
  }

  it.each(['false', '', undefined])('allows skipped release suites without a release (%s)', (ready) => {
    expect(() =>
      validateGate({
        ...success,
        version: { result: 'success', outputs: { ready } },
        electron: { result: 'skipped' },
        memory: { result: 'skipped' },
      }),
    ).not.toThrow()
    expect(() =>
      validateGate({
        ...success,
        version: { result: 'success', outputs: { ready } },
        electron: { result: 'skipped' },
        memory: { result: 'failure' },
      }),
    ).toThrow()
  })

  it('requires every release check including cross-platform smoke to succeed', () => {
    expect(() => validateGate(success)).not.toThrow()

    for (const key of Object.keys(success)) {
      for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
        expect(() => validateGate({ ...success, [key]: { result } })).toThrow()
      }

      const missing: Parameters<typeof validateGate>[0] = { ...success }
      delete missing[key]

      expect(() => validateGate(missing)).toThrow()
    }
  })

  it('rejects an invalid readiness value', () => {
    expect(() => validateGate({ ...success, version: { result: 'success', outputs: { ready: 'yes' } } })).toThrow(
      'readiness',
    )
  })
})

describe('verified publication dispatch', () => {
  it('does not release later same-version commits of another source', async () => {
    const request = vi.fn<Request>(async (path) =>
      path.includes('/tags?') ? [{ name: 'v1.2.3', commit: { sha: 'b'.repeat(40) } }] : [],
    )

    expect(await releaseNeeded('1.2.3', sha, request)).toBe(false)
  })

  it('starts a macOS release after the version-bump push failed validation', async () => {
    const request = vi.fn<Request>(async (path) => {
      if (path.includes('/tags?')) return [{ name: 'v1.2.2' }]
      if (path.includes('/releases?')) return []
      throw new Error(`Unexpected request ${path}`)
    })

    expect(await releaseNeeded('1.2.3', sha, request)).toBe(true)
  })

  it.each([
    ['v1.2.3', true],
    ['v1.2.4', false],
    ['v1.2.2', true],
  ])('releases only a reserved or new version (latest tag %s)', async (tag, expected) => {
    const request = vi.fn<Request>(async (path) => (path.includes('/tags?') ? [{ name: tag, commit: { sha } }] : []))

    expect(await releaseNeeded('1.2.3', sha, request)).toBe(expected)
  })

  it('fails closed when release state cannot be read', async () => {
    await expect(releaseNeeded('1.2.3', sha, vi.fn().mockRejectedValue(new Error('unavailable')))).rejects.toThrow(
      'unavailable',
    )
  })
  it('uses immutable successful validation identity independently of release attempts', async () => {
    const request = fixture()

    expect(await dispatchedSource({ ...env, GITHUB_RUN_ATTEMPT: '7' }, request)).toEqual(run)
    expect(request.mock.calls.some(([path]) => path.includes('/attempts/1/jobs'))).toBe(true)
  })

  it.each([
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REPOSITORY: 'fork/tree' },
    { GITHUB_REF: 'refs/heads/feature' },
    { GITHUB_SHA: 'b'.repeat(40) },
    { VALIDATION_RUN_ID: '../bad' },
    { VALIDATION_RUN_ATTEMPT: '0' },
  ])('rejects forged dispatch %j before API access', async (override) => {
    const request = fixture()

    await expect(dispatchedSource({ ...env, ...override }, request)).rejects.toThrow('identity')
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    { conclusion: 'failure' },
    { event: 'pull_request' },
    { path: '.github/workflows/other.yml' },
    { head_sha: 'b'.repeat(40) },
    { run_attempt: 2 },
  ])('rejects untrusted validation %j', async (override) => {
    await expect(dispatchedSource(env, fixture(override))).rejects.toThrow()
  })

  it('waits boundedly for the dispatching validation job and rejects a later failed result', async () => {
    const wait = vi.fn().mockResolvedValue(undefined)
    const request = fixture().mockResolvedValueOnce({ ...run, status: 'in_progress' })

    expect(await dispatchedSource(env, request, wait)).toEqual(run)
    expect(wait).toHaveBeenCalledOnce()
    await expect(dispatchedSource(env, fixture({ status: 'in_progress' }), wait)).rejects.toThrow('did not finish')
  })

  it.each([false, true])('dispatches demo and only eligible release (%s)', async (ready) => {
    const request = vi.fn<Request>().mockResolvedValue(undefined)
    const inputs = { run_id: '42', run_attempt: '1', sha, version: '1.2.3' }

    await dispatchPublications(inputs, ready, request)

    expect(request).toHaveBeenCalledTimes(ready ? 2 : 1)
    expect(request.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: { ref: 'main', inputs } })
    expect(request.mock.calls.some(([path]) => path.includes('release-new-app-version'))).toBe(ready)
  })

  it('still starts the other publication when one dispatch fails', async () => {
    const request = vi.fn<Request>().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(undefined)

    await expect(
      dispatchPublications({ run_id: '42', run_attempt: '1', sha, version: '1.2.3' }, true, request),
    ).rejects.toThrow('publish-demo')
    expect(request).toHaveBeenCalledTimes(2)
  })
})
