// Test-only replacement for `electron.BrowserWindow` that forces `show: false`.
//
// The electron module exposes `BrowserWindow` through a non-configurable getter, so neither
// assignment nor `Object.defineProperty` can replace it. The e2e entry calls
// `enableHiddenWindows()` before loading the application bundle; the `Module._load` patch
// then hands the bundle a Proxy whose `BrowserWindow` property is the wrapper below.
//
// A function wrapper (rather than a `class extends BrowserWindow`) is required: a subclass
// instance is not returned by `BrowserWindow.getAllWindows()`, which the fixtures use to
// address the application window. Linking the wrapper's prototype to the real class keeps
// `fromWebContents`, `instanceof`, and the other statics working.
const electron = require('electron')
const Module = require('node:module')

let enabled = false
let electronProxy = null

function enableHiddenWindows() {
  if (enabled) return
  enabled = true

  // Hiding BrowserWindow does not hide native menus: macOS can display them over the
  // owner's active application. Tests must intercept popup requests explicitly.
  electron.Menu.prototype.popup = function () {
    throw new Error('Native popup menus are disabled in hidden E2E runs; intercept Menu.popup in the test.')
  }

  // Unexpected native dialogs, activation and external programs must fail closed.
  // Individual tests can still intercept these methods with their own local probes.
  const deny = (target, methods) => {
    for (const name of methods) {
      target[name] = () => {
        throw new Error(`Native ${name} is disabled in hidden E2E runs.`)
      }
    }
  }
  deny(electron.app, ['focus', 'show'])
  deny(electron.dialog, [
    'showErrorBox',
    'showMessageBox',
    'showMessageBoxSync',
    'showOpenDialog',
    'showOpenDialogSync',
    'showSaveDialog',
    'showSaveDialogSync',
  ])
  deny(electron.shell, ['openExternal', 'openPath', 'showItemInFolder'])

  const OriginalBrowserWindow = electron.BrowserWindow
  const presentations = new WeakMap()
  globalThis.__treePresentation = (window) => presentations.get(window)

  function HiddenBrowserWindow(options = {}) {
    const window = new OriginalBrowserWindow({ ...options, show: false })
    // A second instance or Cmd+0 can surface an existing window long after construction.
    // Keep the application's activation path intact up to the native presentation calls.
    const presentation = { initiallyHidden: options.show === false, shows: 0 }
    presentations.set(window, presentation)
    window.show = () => {
      presentation.shows++
    }
    window.showInactive = () => {}
    window.focus = () => {}
    window.restore = () => {}
    return window
  }
  Object.setPrototypeOf(HiddenBrowserWindow, OriginalBrowserWindow)
  HiddenBrowserWindow.prototype = OriginalBrowserWindow.prototype

  const originalLoad = Module._load
  Module._load = function (request) {
    const loaded = originalLoad.apply(this, arguments)
    if (request !== 'electron') return loaded
    if (electronProxy === null) {
      electronProxy = new Proxy(loaded, {
        get(target, property) {
          if (property === 'BrowserWindow') return HiddenBrowserWindow
          return Reflect.get(target, property, target)
        },
      })
    }
    return electronProxy
  }
}

// Intercept the Electron object itself. The Playwright main-process evaluator may
// already hold it by the time the application entry starts.
function isolateClipboard({ app, clipboard, ClipboardItem }) {
  let items = []
  const local = {
    clear() {
      items = []
    },
    async has(type) {
      return items.some((item) => item.types.includes(type))
    },
    async read() {
      return [...items]
    },
    async write(values) {
      // The macOS fixtures supply the pasteboard UTI. The native reader returns a MIME type.
      items = await Promise.all(
        values.map(async (item) => {
          if (!item.types.includes('public.png')) return item
          const data = {}
          for (const type of item.types) data[type === 'public.png' ? 'image/png' : type] = await item.getType(type)
          return new ClipboardItem(data)
        }),
      )
    },
    async readText() {
      const item = items.find((value) => value.types.includes('text/plain'))
      if (!item) return ''
      const text = await item.getType('text/plain')
      return typeof text === 'string' ? text : text.text()
    },
    async writeText(text) {
      items = [new ClipboardItem({ 'text/plain': text })]
    },
  }
  Object.assign(clipboard, local)
  if (clipboard.selection) Object.assign(clipboard.selection, local)
  globalThis.__treeLocalClipboard = local

  // Browser edit commands can bypass the main-process clipboard object entirely.
  app.on('web-contents-created', (_event, contents) => {
    for (const command of ['cut', 'copy', 'paste', 'pasteAndMatchStyle']) {
      contents[command] = () => {
        throw new Error(`Native ${command} requires the system test configuration.`)
      }
    }
    contents.on('before-input-event', (event, input) => {
      const primary = process.platform === 'darwin' ? input.meta : input.control
      if (
        (primary && ['KeyC', 'KeyV', 'KeyX'].includes(input.code)) ||
        (input.code === 'Insert' && (input.control || input.shift)) ||
        (input.code === 'Delete' && input.shift)
      ) {
        event.preventDefault()
        throw new Error('Native clipboard keys require the system test configuration.')
      }
    })
  })
}

module.exports = { enableHiddenWindows, isolateClipboard }
