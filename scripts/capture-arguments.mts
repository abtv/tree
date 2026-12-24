/** Chromium switches the README media captures need on Linux; they precede the Electron entry. */
export function linuxCaptureArguments(platform = process.platform, ci = process.env.CI) {
  if (platform !== 'linux') return []
  // Linux scrollbars reserve width and shift the centered outline; the macOS application uses overlay scrollbars.
  return [...(ci ? ['--no-sandbox'] : []), '--hide-scrollbars']
}
