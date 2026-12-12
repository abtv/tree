// Playwright's CDP keyboard input can bypass Electron's before-input-event.
// Guard every document, including reloads and additional windows. Synthetic
// events used by screenshot setup cannot trigger Chromium editing commands.
globalThis.addEventListener(
  'keydown',
  (event) => {
    if (!event.isTrusted) return
    const primary = process.platform === 'darwin' ? event.metaKey : event.ctrlKey
    if (
      (primary && ['KeyC', 'KeyV', 'KeyX'].includes(event.code)) ||
      (event.code === 'Insert' && (event.ctrlKey || event.shiftKey)) ||
      (event.code === 'Delete' && event.shiftKey)
    ) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  },
  true,
)
