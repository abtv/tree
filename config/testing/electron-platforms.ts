// Unknown files stay on macOS. Mixed files opt individual functional cases into
// Linux with a tag; screenshot/native cases keep their existing macOS ownership.
export const linuxTag = /@linux\b/
export const nativeFocusTag = /@native-focus\b/
export const desktopOnlyTag = /@native-(?:focus|clipboard|shortcut)\b/
export const clipboardPixelsTag = /@clipboard-pixels\b/
export const linuxFiles = [
  'completion-presentation',
  'csp',
  'emoji-caret',
  'emoji-completion',
  'external-drop',
  'leave-layout-stability',
  'local-search',
  'marker-like-text',
  'notes-archive-boundary',
  'notes-import-dialog',
  'notes-replacement-recovery',
  'pointer-cursor',
  'spellcheck',
  'tab-structure',
  'tree-scroll-rendering',
].map((name) => `${name}.spec.ts`)

// An explicit @linux case inside a shared file runs only on Linux.
// Activation and Control-key behavior require the Mac path in the remaining cases.
export const sharedFiles = [
  'initial-state.spec.ts',
  'renderer-failures.spec.ts',
  'shared-application.spec.ts',
  'undo-sessions.spec.ts',
  'vim-counters.spec.ts',
]
export const sharedClipboardTag = /@shared-clipboard-(?:text|link)\b/

export function specPattern(files: readonly string[]): RegExp {
  return new RegExp(`/(?:${files.map((file) => file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`)
}
