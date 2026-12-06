import { _electron as electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { crc32 } from '../../src/application/notes-archive/crc32'
import { dayNumberOf, formatCanonicalDate } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import { MAX_ATTACHMENT_BYTES } from '../../src/shared/attachment-limits'
import { cleanupStaleElectronProcesses } from '../../e2e/electron/electron-process'

export interface Launched {
  app: ElectronApplication
  window: Page
}

export interface Seed {
  document: unknown
  location: unknown
  version?: number
  /** Persisted view state; defaults to empty for Agenda seeds. */
  view?: { expandedIds: string[]; selectedRowTop?: number }
}

const launchedApps: ElectronApplication[] = []
const observedSaveErrors = new Map<
  Page,
  { app: ElectronApplication; errors: string[]; timer: ReturnType<typeof setInterval>; collect: () => Promise<void> }
>()
const retainedSaveErrors: string[] = []
const closedApps = new WeakSet<ElectronApplication>()

export const test = base.extend<{ userDataDir: string }>({
  userDataDir: async ({}, use) => {
    const directory = mkdtempSync(join(tmpdir(), 'tree-perf-'))
    await use(directory)
    // Per-test teardown lives in this fixture rather than a module-level `test.afterEach`.
    // Playwright caches imported helper modules for the lifetime of the worker process, so a hook
    // declared here would attach only to the first test file's suite and silently stop running for
    // later files. Fixture teardown runs for every test in every file.
    try {
      const observations = [...observedSaveErrors.values()]
      await Promise.all(observations.map(({ collect }) => collect()))
      await closeTrackedApps()
      observations.forEach(({ timer }) => clearInterval(timer))
      observedSaveErrors.clear()
      const errors = [...retainedSaveErrors, ...observations.flatMap(({ errors: values }) => values)]
      retainedSaveErrors.length = 0
      if (errors.length > 0) {
        throw new Error(`Renderer reported save errors:\n${errors.join('\n')}`)
      }
    } finally {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  },
})

export { expect }

/** Switch views from Vim Normal mode. The final key, p, invokes the view change. */
export async function toggleAgenda(window: Page): Promise<void> {
  await window.keyboard.press('Space')
  await window.keyboard.press('p')
}

/** Fix calendar dates without replacing the native timers, animation frames or performance clock being measured. */
export async function setCalendarDate(window: Page, today: Date): Promise<void> {
  await window.evaluate((timestamp) => {
    globalThis.Date = new Proxy(Date, {
      construct: (target, args) => Reflect.construct(target, args.length === 0 ? [timestamp] : args),
      apply: (target) => new target(timestamp).toString(),
      get: (target, key, receiver) => (key === 'now' ? () => timestamp : Reflect.get(target, key, receiver)),
    })
  }, today.getTime())
}

async function closeTrackedApps(): Promise<void> {
  await Promise.all(launchedApps.splice(0).map((app) => closeApp(app)))
}

export async function launchTree(
  userDataDir: string,
  options: { memoryProbe?: boolean; initialMode?: 'normal' | 'insert'; vimEnabled?: boolean } = {},
): Promise<Launched> {
  await Promise.all(launchedApps.splice(0).map((app) => closeApp(app)))
  await cleanupStaleElectronProcesses('tree-perf-')
  // Most guarded interactions and their baselines are Vim editing sequences, so Vim editing is the
  // default; a standard-editing scenario passes `vimEnabled: false`.
  const vimEnabled = options.vimEnabled ?? true
  mkdirSync(join(userDataDir, 'data'), { recursive: true })
  writeFileSync(join(userDataDir, 'data', 'vim-enabled.json'), vimEnabled ? 'true' : 'false')
  let app: ElectronApplication
  try {
    app = await electron.launch({
      args: [
        `--user-data-dir=${userDataDir}`,
        ...(options.memoryProbe === true ? ['--enable-precise-memory-info', '--js-flags=--expose-gc'] : []),
        join(process.cwd(), 'e2e', 'electron', 'electron-entry.cjs'),
      ],
      cwd: process.cwd(),
      // The performance suite measures a presented window (paint latency, typing cost, heap growth),
      // so it stays visible even though the e2e default is hidden. Baselines are recorded this way.
      env: { ...process.env, TREE_E2E_HIDDEN: '0' } as Record<string, string>,
    })
  } catch (error) {
    await cleanupStaleElectronProcesses('tree-perf-')
    throw new Error(`Electron failed to launch for performance test: ${formatLaunchError(error)}`, { cause: error })
  }
  launchedApps.push(app)
  app.once('close', () => {
    closedApps.add(app)
    const trackedIndex = launchedApps.indexOf(app)
    if (trackedIndex >= 0) launchedApps.splice(trackedIndex, 1)
    forgetObservations(app)
  })
  try {
    const window = await app.firstWindow()
    await observeSaveErrors(app, window)
    await expect(window.locator('main.tree-app')).toBeVisible()
    await expect(window.getByRole('textbox').first()).toBeVisible()
    if (vimEnabled && options.initialMode !== 'normal') {
      await window.keyboard.press('i')
      await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    }
    return { app, window }
  } catch (error) {
    await closeApp(app)
    throw error
  }
}

function formatLaunchError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function observeSaveErrors(app: ElectronApplication, window: Page): Promise<void> {
  const errors: string[] = []
  await window.evaluate(() => {
    const browserWindow = globalThis as unknown as Window & {
      __treeObservedSaveErrors?: string[]
    }
    const observed = (browserWindow.__treeObservedSaveErrors ??= [])
    const scan = (): void => {
      document.querySelectorAll('.save-error').forEach((element) => {
        const message = element.textContent ?? ''
        if (!observed.includes(message)) observed.push(message)
      })
    }
    scan()
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const timer = setInterval(() => {
    void window
      .locator('.save-error')
      .allTextContents()
      .then((messages) => {
        messages.forEach((message) => {
          if (!errors.includes(message)) errors.push(message)
        })
      })
      .catch(() => undefined)
  }, 25)
  const collect = async (): Promise<void> => {
    if (window.isClosed()) return
    await window
      .evaluate(() => {
        const browserWindow = globalThis as unknown as Window & { __treeObservedSaveErrors?: string[] }
        return browserWindow.__treeObservedSaveErrors ?? []
      })
      .then((messages) => messages.forEach((message) => !errors.includes(message) && errors.push(message)))
      .catch(() => undefined)
    await window
      .locator('.save-error')
      .allTextContents()
      .then((messages) => messages.forEach((message) => !errors.includes(message) && errors.push(message)))
      .catch(() => undefined)
  }
  observedSaveErrors.set(window, { app, errors, timer, collect })
}

async function closeApp(app: ElectronApplication): Promise<void> {
  forgetObservations(app)
  let electronProcess: ReturnType<ElectronApplication['process']>
  try {
    electronProcess = app.process()
  } catch {
    await app.close().catch(() => undefined)
    return
  }
  if (closedApps.has(app) || electronProcess.exitCode !== null || electronProcess.signalCode !== null) {
    await terminateProcess(electronProcess)
    return
  }
  const closePromise = app.close().catch(() => undefined)
  await Promise.race([closePromise, waitForProcessExit(electronProcess, 7_000)])
  await terminateProcess(electronProcess)
  await closePromise
}

function forgetObservations(app: ElectronApplication): void {
  for (const [page, observation] of observedSaveErrors) {
    if (observation.app !== app) continue
    clearInterval(observation.timer)
    retainedSaveErrors.push(...observation.errors)
    observedSaveErrors.delete(page)
  }
}

async function terminateProcess(electronProcess: ReturnType<ElectronApplication['process']>): Promise<void> {
  await waitForProcessExit(electronProcess, 1_000)
  if (electronProcess.exitCode === null && electronProcess.signalCode === null) electronProcess.kill('SIGTERM')
  await waitForProcessExit(electronProcess, 1_000)
  if (electronProcess.exitCode === null && electronProcess.signalCode === null) electronProcess.kill('SIGKILL')
  await waitForProcessExit(electronProcess, 1_000)
  if (electronProcess.exitCode === null && electronProcess.signalCode === null) {
    throw new Error('The Electron worker process did not exit during bounded teardown.')
  }
}

async function waitForProcessExit(
  electronProcess: ReturnType<ElectronApplication['process']>,
  timeoutMilliseconds: number,
): Promise<void> {
  if (electronProcess.exitCode !== null || electronProcess.signalCode !== null) return
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, timeoutMilliseconds)
    electronProcess.once('exit', () => {
      clearTimeout(timeout)
      resolve()
    })
  })
}

export function seedDocument(userDataDir: string, seed: Seed): void {
  const directory = join(userDataDir, 'data')
  mkdirSync(directory, { recursive: true })
  const defaultView = seed.version === 8 ? { view: { expandedIds: [] } } : {}
  writeFileSync(
    join(directory, 'document.json'),
    JSON.stringify({ version: seed.view === undefined ? 1 : 3, ...defaultView, ...seed }),
  )
}

interface BuiltNode {
  id: string
  text: string
  children: BuiltNode[]
}

export function wideSeed(count: number): Seed {
  const children: BuiltNode[] = Array.from({ length: count }, (_, index) => ({
    id: `c${index}`,
    text: `Child ${index}`,
    children: [],
  }))
  return {
    document: { roots: [{ id: 'root', text: 'Root', children }] },
    location: { currentParentId: 'root', selectedNodeId: 'c0' },
  }
}

export function agendaDay(today: Date, children: BuiltNode[]): BuiltNode {
  const date = { year: today.getFullYear(), month: today.getMonth() + 1, day: today.getDate() }
  return { id: agendaDayId(dayNumberOf(date)), text: formatCanonicalDate(date), children }
}

/** Independent Tree and calendar siblings with representative rich, wrapping text. */
export function agendaSeed(
  count: number,
  today = new Date(),
  treeCount = Math.min(count, 100),
): Seed & { document: { roots: BuiltNode[]; agendaDays: BuiltNode[] } } {
  const later = new Date(today)
  later.setDate(today.getDate() + (today.getDay() === 0 ? -1 : 1))
  const current = agendaDay(today, [])
  const other = agendaDay(later, [])
  const rows = (size: number, prefix: string): BuiltNode[] =>
    Array.from({ length: size }, (_, index) => ({
      id: `${prefix}-${index}`,
      text: `${current.text} Item ${index} ${other.text} ${'Review the synthetic rollout details. '.repeat(index % 3 === 0 ? 5 : 1)}`,
      children: [],
    }))
  return {
    version: 8,
    document: {
      roots: rows(treeCount, 'tree'),
      agendaDays: [{ ...current, children: rows(count, 'dated') }],
    },
    location: { currentParentId: null, selectedNodeId: 'tree-0' },
  }
}

export function largeSeed(roots: number, perRoot: number): Seed {
  const rootNodes: BuiltNode[] = Array.from({ length: roots }, (_, rootIndex) => ({
    id: `r${rootIndex}`,
    text: `Root ${rootIndex}`,
    children: Array.from({ length: perRoot }, (_, childIndex) => ({
      id: `r${rootIndex}c${childIndex}`,
      text: `Node ${rootIndex}.${childIndex}`,
      children: [],
    })),
  }))
  return {
    document: { roots: rootNodes },
    location: { currentParentId: null, selectedNodeId: 'r0' },
  }
}

export function largeAttachmentSeed(roots: number, perRoot: number): Seed {
  const rootNodes = Array.from({ length: roots }, (_, rootIndex) => ({
    id: `r${rootIndex}`,
    text: `Root ${rootIndex}`,
    children: Array.from({ length: perRoot }, (_, childIndex) => ({
      id: `r${rootIndex}c${childIndex}`,
      text: `Node ${rootIndex}.${childIndex}`,
      ...(childIndex === 0 ? { attachment: { id: `child-image-${rootIndex}`, mimeType: 'image/png' } } : {}),
      children: [],
    })),
  }))
  return {
    document: { roots: rootNodes },
    location: { currentParentId: null, selectedNodeId: 'r0' },
  }
}

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

export function seedAttachmentFiles(userDataDir: string, ids: string[]): void {
  const directory = join(userDataDir, 'data', 'attachments')
  mkdirSync(directory, { recursive: true })
  for (const id of ids) writeFileSync(join(directory, `${id}.png`), ONE_PIXEL_PNG)
}

/** Large images stay in hidden branches; the visible branch has only a small image. */
export function seedNotesArchiveProfile(userDataDir: string): {
  nodeCount: number
  imageCount: number
  imageBytes: number
} {
  const seed = largeAttachmentSeed(256, 195)
  seed.location = { currentParentId: 'r0', selectedNodeId: 'r0c1' }
  seedDocument(userDataDir, seed)
  const directory = join(userDataDir, 'data', 'attachments')
  mkdirSync(directory, { recursive: true })
  const small = syntheticPng(128, 128)
  const nearLimit = syntheticPng(2496, 2496)
  expect(nearLimit.byteLength).toBeGreaterThan(MAX_ATTACHMENT_BYTES * 0.9)
  expect(nearLimit.byteLength).toBeLessThan(MAX_ATTACHMENT_BYTES)
  let imageBytes = 0
  for (let index = 0; index < 256; index += 1) {
    const bytes = index >= 254 ? nearLimit : small
    writeFileSync(join(directory, `child-image-${index}.png`), bytes)
    imageBytes += bytes.byteLength
  }
  return { nodeCount: 256 * 196, imageCount: 256, imageBytes }
}

/** Deterministic incompressible RGBA pixels; file size reflects decode work, without padding chunks. */
function syntheticPng(width: number, height: number): Buffer {
  const scanlines = Buffer.alloc((width * 4 + 1) * height)
  let random = 0x12345678
  for (let row = 0; row < height; row += 1) {
    const start = row * (width * 4 + 1) + 1
    for (let offset = start; offset < start + width * 4; offset += 1) {
      random ^= random << 13
      random ^= random >>> 17
      random ^= random << 5
      scanlines[offset] = random & 255
    }
  }
  const chunk = (name: string, bytes: Buffer): Buffer => {
    const result = Buffer.alloc(bytes.length + 12)
    result.writeUInt32BE(bytes.length)
    result.write(name, 4, 'ascii')
    bytes.copy(result, 8)
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4)
    return result
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export async function writeClipboardImageSized(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    async ({ clipboard, ClipboardItem, nativeImage }, size) => {
      const pixels = Buffer.alloc(size.width * size.height * 4)
      for (let offset = 0; offset < pixels.length; offset += 4) {
        pixels[offset] = 40
        pixels[offset + 1] = 90
        pixels[offset + 2] = 200
        pixels[offset + 3] = 255
      }
      const png = nativeImage.createFromBitmap(pixels, { width: size.width, height: size.height }).toPNG()
      const item = new ClipboardItem({ 'public.png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })
      clipboard.clear()
      await clipboard.write([item])
    },
    { width, height },
  )
}

export async function firePaste(input: ReturnType<Page['locator']>): Promise<void> {
  await input.evaluate((element) => {
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }))
  })
}

export function round(value: number): number {
  return Math.round(value * 100) / 100
}

export async function collectRendererHeap(window: Page): Promise<number> {
  const usedHeap = await window.evaluate(() => {
    const gc = (globalThis as { gc?: () => void }).gc
    if (typeof gc !== 'function') return undefined
    gc()
    return (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
  })
  if (usedHeap === undefined) {
    throw new Error(
      'Renderer heap measurement is unavailable; launch with --enable-precise-memory-info and --js-flags=--expose-gc.',
    )
  }
  return usedHeap
}
