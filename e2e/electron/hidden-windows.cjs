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

  const OriginalBrowserWindow = electron.BrowserWindow

  function HiddenBrowserWindow(options = {}) {
    const window = new OriginalBrowserWindow({ ...options, show: false })
    // A second instance or Cmd+0 can surface an existing window long after construction.
    // Keep the application's activation path intact up to the native presentation calls.
    window.show = () => {}
    window.showInactive = () => {}
    window.focus = () => {}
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

module.exports = { enableHiddenWindows }
