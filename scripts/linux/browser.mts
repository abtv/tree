import { runBrowser } from './container.mts'

try {
  process.exitCode = runBrowser(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
