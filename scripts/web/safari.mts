import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { createStaticServer } from './static-server.mts'
import { browserEditing, happyPath, type SmokeDriver } from '../../e2e/smoke/scenario.mts'
import { observeSafariErrors, readSafariErrors } from './safari-errors.mts'
import { SafariDriverError, waitForSafariWindow } from './safari-window.mts'
import {
  createSafariSession,
  isSafariSessionTimeout,
  readSafariProcesses,
  SafariSessionTimeoutError,
  stopOwnedSafari,
} from './safari-startup.mts'

export const SAFARI_SMOKE_TIMEOUT_MS = 110_000

export function validateArguments(args: string[]) {
  if (args.length === 1 && args[0] === '--help') return 'help'
  assert.equal(args.length, 0, 'Use npm run test:safari with no arguments, or -- --help')
  return 'run'
}

async function listen(server: Server) {
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', done)
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  return address.port
}

async function closeServer(server: Server) {
  server.closeAllConnections()
  if (server.listening) await new Promise<void>((done) => server.close(() => done()))
}

async function stopDriver(child: ChildProcess) {
  const exited = () => child.exitCode !== null || child.signalCode !== null
  if (exited() || !child.pid) return
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    child.kill(signal)
    try {
      await once(child, 'exit', { signal: AbortSignal.timeout(2000) })
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'AbortError') throw error
    }
    if (exited()) return
  }
  throw new Error('The owned SafariDriver process did not exit')
}

export async function runSafari(smoke = false) {
  assert.equal(process.platform, 'darwin', 'Safari checks require macOS')
  const controller = new AbortController()
  const interrupt = () => controller.abort(new Error('Safari checks interrupted'))
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  const budget = smoke ? SAFARI_SMOKE_TIMEOUT_MS : 120_000
  const timeout = setTimeout(() => controller.abort(new Error(`Safari checks exceeded ${budget}ms`)), budget)
  const ci = process.env.GITHUB_ACTIONS === 'true'
  try {
    await createSafariSession(
      (attempt) => runSafariAttempt(smoke, controller.signal, ci, attempt),
      ci,
      controller.signal,
      console.log,
    )
  } finally {
    clearTimeout(timeout)
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  }
}

async function runSafariAttempt(smoke: boolean, signal: AbortSignal, ci: boolean, attempt: number) {
  signal.throwIfAborted()
  // A disposable Actions runner has one job and no personal browser. Refuse existing processes
  // before claiming ownership; local runs must never terminate the owner's Safari.
  if (ci)
    assert.equal((await readSafariProcesses()).length, 0, 'CI Safari checks require no existing Safari/SafariDriver')
  const server = createStaticServer()
  const reservation = createServer()
  const started = performance.now()
  const log = (message: string) =>
    console.log(`Safari attempt ${attempt} +${Math.round(performance.now() - started)}ms: ${message}`)
  let driver: ChildProcess | undefined
  let session: string | undefined
  let driverError: Error | undefined
  let driverOrigin = ''
  let failure: unknown

  async function request(path: string, body?: unknown, method = 'POST', cleanup = false) {
    const started = performance.now()
    const response = await fetch(`${driverOrigin}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: cleanup ? AbortSignal.timeout(5000) : AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    }).catch((cause: unknown) => {
      const Failure = isSafariSessionTimeout(path, cause, signal) ? SafariSessionTimeoutError : Error
      throw new Failure(
        `SafariDriver ${method} ${path} failed after ${Math.round(performance.now() - started)}ms${cleanup ? ' during cleanup' : ''}`,
        { cause },
      )
    })
    const { value } = await response.json()
    if (value?.error) throw new SafariDriverError(value.error, value.message ?? '')
    assert(response.ok && !value?.error, `SafariDriver: ${JSON.stringify(value)}`)
    return value
  }

  async function evaluate(script: string, args: unknown[] = []) {
    return request(`/session/${session}/execute/sync`, { script, args })
  }

  async function waitFor(script: string) {
    const deadline = Date.now() + 15_000
    do {
      if (await evaluate(script)) return
      await delay(100, undefined, { signal })
    } while (Date.now() < deadline)
    const page = await evaluate('return {url: location.href, text: document.body.innerText}')
    throw new Error(`Safari condition timed out: ${script}\n${JSON.stringify(page)}`)
  }

  async function cleanup() {
    log(`Cleaning up session and SafariDriver${ci ? ', plus owned CI Safari' : ''}`)
    const errors: unknown[] = []
    const steps = [
      async () => {
        if (session) await request(`/session/${session}`, undefined, 'DELETE', true)
      },
      async () => {
        if (driver) await stopDriver(driver)
      },
      async () => {
        if (ci) await stopOwnedSafari()
      },
      () => closeServer(reservation),
      () => closeServer(server),
    ]

    for (const step of steps) {
      try {
        await step()
      } catch (error) {
        errors.push(error)
      }
    }

    if (errors.length) {
      throw new AggregateError([...(failure ? [failure] : []), ...errors], 'Safari cleanup failed; refusing to retry', {
        cause: errors[0],
      })
    }
    log('Cleanup completed')
  }

  try {
    const origin = `http://localhost:${await listen(server)}`
    const driverPort = await listen(reservation)
    await closeServer(reservation)
    driverOrigin = `http://127.0.0.1:${driverPort}`
    log('Starting SafariDriver')
    driver = spawn('/usr/bin/safaridriver', ['--port', String(driverPort)], {
      stdio: 'inherit',
    })
    driver.on('error', (error) => {
      driverError = error
    })
    const deadline = Date.now() + 10_000
    while (true) {
      if (driverError) throw driverError
      assert(driver.exitCode === null && driver.signalCode === null, 'The owned SafariDriver exited during startup')
      try {
        await request('/status', undefined, 'GET')
        break
      } catch (error) {
        if (signal.aborted || Date.now() >= deadline) throw error
        await delay(100, undefined, { signal })
      }
    }
    log('SafariDriver ready; creating session (30-second request limit)')
    const created = await request('/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })
    session = created.sessionId
    assert(session, 'SafariDriver did not create an isolated session')
    log(`Session created, Safari ${created.capabilities.browserVersion}; starting application checks`)
    const ready = 'return window.prototypeStore?.getSnapshot().status === "ready"'
    let launcher: string | undefined
    let smokeWindow: string | undefined
    async function openSmokeWindow() {
      await request(`/session/${session}/window`, { handle: launcher })
      const link = await request(`/session/${session}/element`, { using: 'css selector', value: 'a' })
      await request(`/session/${session}/element/${link['element-6066-11e4-a52e-4f735466cecf']}/click`, {})
      const deadline = Date.now() + 5000
      let handles = (await request(`/session/${session}/window/handles`, undefined, 'GET')) as string[]
      while (handles.length < 2) {
        assert(Date.now() < deadline, 'Safari did not open the smoke application window')
        await delay(50, undefined, { signal })
        handles = (await request(`/session/${session}/window/handles`, undefined, 'GET')) as string[]
      }
      assert.equal(handles.length, 2, 'Safari smoke must own only its launcher and application windows')
      assert(handles.includes(launcher!), 'Safari lost the smoke launcher window')
      smokeWindow = handles.find((handle) => handle !== launcher)
      assert(smokeWindow, 'Safari did not open the smoke application window')
      await waitForSafariWindow(
        smokeWindow,
        {
          select: (handle) => request(`/session/${session}/window`, { handle }),
          ready: () => evaluate(ready),
          handles: () => request(`/session/${session}/window/handles`, undefined, 'GET'),
        },
        signal,
      )
      await evaluate(`(${observeSafariErrors.toString()})()`)
    }
    if (smoke) {
      launcher = await request(`/session/${session}/window`, undefined, 'GET')
      await evaluate(
        `const link = document.createElement('a'); link.href = arguments[0];
         link.target = '_blank'; link.textContent = 'Open Tree'; document.body.append(link);`,
        [origin],
      )
      await openSmokeWindow()
    } else {
      await request(`/session/${session}/url`, { url: origin })
    }
    await waitFor(ready)
    await request(`/session/${session}/execute/async`, {
      script:
        'const done = arguments[arguments.length - 1]; window.treeApi.setVimEnabled(false).then(() => done(true), error => done(String(error)));',
      args: [],
    }).then((result) => assert.equal(result, true))
    await request(`/session/${session}/refresh`, {})
    await waitFor(ready)
    if (smoke) {
      await evaluate(`(${observeSafariErrors.toString()})()`)
      async function elementId(selector: string) {
        const element = await request(`/session/${session}/element`, { using: 'css selector', value: selector })
        const id = element['element-6066-11e4-a52e-4f735466cecf']
        assert(id, `Missing smoke editor: ${selector}`)
        return id
      }
      async function clickMenuItem(selector: string) {
        await smokeDriver.click('#tree-menu-button')
        // Wait for the popover's rendering step before Safari's next native pointer action.
        await smokeDriver.waitFor(`await new Promise(requestAnimationFrame);
          return document.querySelector('#tree-menu')?.matches(':popover-open') === true &&
            document.querySelector(${JSON.stringify(selector)})?.disabled === false`)
        await smokeDriver.click(selector)
      }
      const smokeDriver: SmokeDriver = {
        click: async (selector) => {
          const id = await elementId(selector)
          // When Safari is zoomed out, SafariDriver rejects element clicks whose CSS center
          // falls outside the unscaled window. Use native pointer actions in viewport points.
          const point = await evaluate(`
            if (innerWidth <= outerWidth) return null
            const element = document.querySelector(${JSON.stringify(selector)})
            const rect = element.getBoundingClientRect()
            const x = rect.left + rect.width / 2
            const y = rect.top + rect.height / 2
            if (!element.contains(document.elementFromPoint(x, y))) return null
            const scale = outerWidth / innerWidth
            return {x: Math.round(x * scale), y: Math.round(y * scale)}
          `)
          if (point) {
            await request(`/session/${session}/actions`, {
              actions: [
                {
                  type: 'pointer',
                  id: 'smoke-mouse',
                  parameters: { pointerType: 'mouse' },
                  actions: [
                    { type: 'pointerMove', origin: 'viewport', duration: 0, ...point },
                    { type: 'pointerDown', button: 0 },
                    { type: 'pointerUp', button: 0 },
                  ],
                },
              ],
            })
            return
          }
          await request(`/session/${session}/element/${id}/click`, {})
        },
        countRows: () => evaluate("return document.querySelectorAll('.node-row').length"),
        waitFor: async (script) => {
          const deadline = Date.now() + 5000
          while (!signal.aborted) {
            const result = await request(`/session/${session}/execute/async`, {
              script: `const done = arguments[arguments.length - 1];
                (async () => { ${script} })().then(value => done({value}), error => done({error: String(error)}));`,
              args: [],
            })
            assert(!result.error, result.error)
            if (result.value) return
            if (Date.now() >= deadline) {
              const state = await evaluate(
                `return {text: document.body.innerText, active: document.activeElement?.outerHTML}`,
              )
              throw new Error(`Safari smoke condition timed out: ${script}\n${JSON.stringify(state)}`)
            }
            await delay(50, undefined, { signal })
          }
          signal.throwIfAborted()
        },
        fill: async (selector, text) => {
          const id = await elementId(selector)
          const tag = await request(`/session/${session}/element/${id}/name`, undefined, 'GET')
          if (String(tag).toLowerCase() === 'input') {
            // Element clear/send-keys can refocus the input and cancel this transient prompt.
            // Keep its existing focus and replace the recalled query with native key actions.
            await request(`/session/${session}/actions`, {
              actions: [
                {
                  type: 'key',
                  id: 'smoke-keyboard',
                  actions: [
                    { type: 'keyDown', value: '\uE03D' },
                    { type: 'keyDown', value: 'a' },
                    { type: 'keyUp', value: 'a' },
                    { type: 'keyUp', value: '\uE03D' },
                    ...Array.from(text).flatMap((value) => [
                      { type: 'keyDown', value },
                      { type: 'keyUp', value },
                    ]),
                  ],
                },
              ],
            })
          } else {
            await request(`/session/${session}/element/${id}/clear`, {})
            await request(`/session/${session}/element/${id}/value`, { text })
          }
        },
        press: async (selector, key) => {
          await elementId(selector)
          const specialKeys: Record<string, string> = {
            Enter: '\uE007',
            Space: '\uE00D',
            Tab: '\uE004',
            Escape: '\uE00C',
            Backspace: '\uE003',
            ArrowUp: '\uE013',
            ArrowDown: '\uE015',
            ArrowRight: '\uE014',
            Shift: '\uE008',
            Control: '\uE009',
            Alt: '\uE00A',
            Primary: '\uE03D',
          }
          const values = key.split('+').map((part) => specialKeys[part] ?? part)
          await request(`/session/${session}/actions`, {
            actions: [
              {
                type: 'key',
                id: 'smoke-keyboard',
                actions: [
                  ...values.map((value) => ({ type: 'keyDown', value })),
                  ...values.toReversed().map((value) => ({ type: 'keyUp', value })),
                ],
              },
            ],
          })
        },
        type: async (selector, text) => {
          const id = await elementId(selector)
          await request(`/session/${session}/element/${id}/value`, { text })
        },
        enableVim: () => clickMenuItem('#prototype-vim'),
        quitAndReopen: async () => {
          // SafariDriver does not deliver Cmd+Q here. Keep the Replace buffer focused during production Quit.
          await evaluate('void window.treeApi.quit()').catch(async (error: unknown) => {
            // Successful Quit can close the window before WebDriver acknowledges the command.
            const handles = (await request(`/session/${session}/window/handles`, undefined, 'GET')) as string[]
            if (handles.includes(smokeWindow!)) throw error
          })
          const deadline = Date.now() + 5000
          while (true) {
            const handles = (await request(`/session/${session}/window/handles`, undefined, 'GET')) as string[]
            if (!handles.includes(smokeWindow!)) break
            assert(Date.now() < deadline, 'Safari Quit did not close the application window')
            await delay(50, undefined, { signal })
          }
          await openSmokeWindow()
          return smokeDriver
        },
      }
      await browserEditing(await happyPath(smokeDriver))
      assert.deepEqual(await evaluate(`return (${readSafariErrors.toString()})()`), [], 'Unhandled Safari errors')
      console.log(`Safari ${created.capabilities.browserVersion}: happy path passed`)
      return
    }
    const selector = '.node-row[data-node-id="welcome"] .node-input'
    const element = await request(`/session/${session}/element`, { using: 'css selector', value: selector })
    const id = element['element-6066-11e4-a52e-4f735466cecf']
    assert(id, 'The synthetic welcome editor is missing')
    await request(`/session/${session}/element/${id}/clear`, {})
    await request(`/session/${session}/element/${id}/value`, { text: 'Safari synthetic check ' })
    await waitFor(
      `return document.querySelector(${JSON.stringify(selector)})?.textContent.includes('Safari synthetic check')`,
    )

    // A synthetic paste event exercises the application handler without touching the OS clipboard.
    const url = 'https://example.com/settings/data-controls'
    await evaluate(
      `
      const input = document.querySelector(arguments[0]);
      input.focus();
      const range = document.createRange();
      range.selectNodeContents(input); range.collapse(false);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      const data = new DataTransfer(); data.setData('text/plain', arguments[1]);
      input.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: data}));
    `,
      [selector, url],
    )
    await waitFor(
      `return document.querySelector(${JSON.stringify(selector)})?.querySelector('a')?.getAttribute('href') === ${JSON.stringify(url)}`,
    )
    await waitFor(
      'return document.getElementById("prototype-save-status")?.textContent === "Saved locally in this browser"',
    )
    await request(`/session/${session}/refresh`, {})
    await waitFor(ready)
    await waitFor(
      `return document.querySelector(${JSON.stringify(selector)})?.textContent.includes('Safari synthetic check') && document.querySelector(${JSON.stringify(selector)})?.querySelector('a')?.getAttribute('href') === ${JSON.stringify(url)}`,
    )
    assert.equal(await evaluate('return document.querySelector(".save-error") !== null'), false)
    const output = resolve('test-results/safari')
    await mkdir(output, { recursive: true })
    const screenshot = await request(`/session/${session}/screenshot`, undefined, 'GET')
    await writeFile(resolve(output, 'smoke.png'), Buffer.from(screenshot, 'base64'))
    console.log('Screenshot: test-results/safari/smoke.png')

    const seeded = await request(`/session/${session}/execute/async`, {
      script: `const done = arguments[arguments.length - 1];
        (async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 800; canvas.height = 240;
          const context = canvas.getContext('2d');
          context.fillStyle = '#325989'; context.fillRect(0, 0, 800, 240);
          const png = await new Promise(resolve => canvas.toBlob(resolve));
          const id = 'safari-search-screenshot';
          await window.treeApi.writeAttachment(id, new Uint8Array(await png.arrayBuffer()));
          await window.treeApi.save({
            version: 1, location: { currentParentId: null, selectedNodeId: 'start' },
            document: { roots: [
              { id: 'start', text: 'Start', children: [] },
              { id, text: 'Synthetic screenshot', children: [],
                attachment: { id, mimeType: 'image/png', width: 800, height: 240 } }
            ] }
          });
        })().then(() => done(true), error => done(String(error)));`,
      args: [],
    })
    assert.equal(seeded, true)
    await request(`/session/${session}/refresh`, {})
    await waitFor(ready)
    await evaluate(
      `document.querySelector('#tree-menu-button').click(); document.querySelector('#global-search').click();`,
    )
    const query = await request(`/session/${session}/element`, {
      using: 'css selector',
      value: 'input[aria-label="Search query"]',
    })
    await request(`/session/${session}/element/${query['element-6066-11e4-a52e-4f735466cecf']}/value`, {
      text: 'Synthetic screenshot',
    })
    await waitFor(`const image = document.querySelector('canvas.search-thumbnail');
      return image?.width === 320 && image.height === 96 && image.clientWidth === 160 && image.clientHeight === 48 &&
        image.getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255;`)
    const searchScreenshot = await request(`/session/${session}/screenshot`, undefined, 'GET')
    await writeFile(resolve(output, 'search-thumbnail.png'), Buffer.from(searchScreenshot, 'base64'))
    await evaluate(`document.querySelector('canvas.search-thumbnail').click();`)
    await waitFor(`return document.querySelector('[data-node-id="safari-search-screenshot"] img.attachment-image')?.naturalWidth === 800 &&
      !document.querySelector('input[aria-label="Search query"]');`)
    console.log(`Safari ${created.capabilities.browserVersion}: typing, URL paste, reload and Search thumbnail passed`)
  } catch (error) {
    failure = error
    log(`Failed: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  } finally {
    await cleanup()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (validateArguments(process.argv.slice(2)) === 'help') {
    console.log('npm run test:safari: isolated real-Safari typing, URL paste, reload and Search thumbnail checks')
    console.log('Requires macOS and Safari Remote Automation enabled by the owner. No arguments are accepted.')
  } else {
    await runSafari()
  }
}
