// Include the Playwright provider's typed Chromium commands in these browser tests.
import type {} from '@vitest/browser-playwright'
import { beforeAll } from 'vitest'
import '../styles.css'
import '../desktop-workspace.css'

// Opt a browser test file into the desktop entry point's stylesheet order and spacing.
// Vitest isolates each file in its own frame.
beforeAll(() => {
  const root = document.documentElement
  const wasDesktop = root.hasAttribute('data-desktop')
  const previousAppearance = root.dataset.appearance
  const previousScheme = root.style.colorScheme
  root.dataset.appearance = 'system'
  root.style.colorScheme = 'light dark'
  root.toggleAttribute('data-desktop', true)
  return () => {
    root.toggleAttribute('data-desktop', wasDesktop)
    if (previousAppearance === undefined) delete root.dataset.appearance
    else root.dataset.appearance = previousAppearance
    root.style.colorScheme = previousScheme
  }
})
