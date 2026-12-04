import { existsSync } from 'node:fs'
import { release } from 'node:os'
import { test } from '@playwright/test'

const usesSequoiaRasterization = process.platform === 'darwin' && release().startsWith('24.')

// Only use a second baseline where macOS 15 draws the same content differently.
// Pick it from the host OS before comparing pixels. Keep the same comparison settings.
export function macOSSnapshot(name: string, kind: 'screenshot' | 'snapshot' = 'screenshot'): string {
  if (!usesSequoiaRasterization) return name

  const variant = name.replace(/\.png$/, '-macos15.png')
  return existsSync(test.info().snapshotPath(variant, { kind })) ? variant : name
}
