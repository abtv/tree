# Browser Component Test Tier

Status: Accepted
Date: 2026-11-30

## Context

The Electron E2E suite grew from 529 to 853 test declarations between 2026-10-15 and 2026-11-30, about 1,200 runtime cases once editing-mode doubling and loops are counted. Launching Electron dominates its cost: launch phases were about 74% of summed test time in the 2026-11-06 sample (`docs/DEVELOPMENT_REFERENCE.md` §4). An audit on 2026-11-30 found that many cases need no Electron boundary. They need what jsdom cannot provide: real layout, focus, caret and selection in a textarea or contenteditable, and trusted keyboard and pointer input. Without a level between jsdom and Electron, such cases could only stay in Electron.

## Decision

Add a browser component tier. Vitest Browser Mode with the Playwright provider (`@vitest/browser-playwright`, with `playwright` as its required peer, exactly pinned under ADR 0006) runs `src/**/*.browser.test.{ts,tsx}` in headless Chrome. On macOS it uses the installed Chrome channel, as the browser E2E configuration does; elsewhere it uses Playwright's Chromium. `config/testing/vitest.browser.config.mts` owns the tier, `npm run test:browser` runs it, and `npm run check` includes it. The unit configuration and mutation testing exclude these files.

Tests render the real `App` with the real `EditorStore` from `src/renderer/test/browser-harness.tsx`, the production stylesheet and the bundled font. Only host services are substituted, as in the jsdom App harness. Input goes through `userEvent` from `vitest/browser`, which the provider sends as trusted browser input. The tier asserts DOM state, focus, caret, selection and geometry. Committed screenshot baselines stay in Electron because the tier does not pin Electron's Chromium version, rendering scale or color profile (ADR 0019).

The Product Owner chose this runner over Playwright Component Testing on 2026-11-30. It shares Vitest's runner, assertions and real-store helpers with the existing unit tests and has a stable status.

## Consequences

A renderer case whose risk is layout, caret, selection or input, but not the Electron shell, IPC, persistence, native menus, shortcuts, windows or the system clipboard, belongs in this tier rather than in Electron E2E (`docs/DEVELOPMENT.md` §8, "E2E admission"). Each Electron E2E case keeps a representative of every distinct native path.

The tier starts a local Vite server. The Claude Code sandbox forbids local port binding, so focused runs need the Product Owner's sandbox exclusion for `npm run test:browser`; `npm run check` already runs outside the sandbox. CI installs Chromium for the check job. Chrome and Electron versions differ, so a defect specific to Electron's Chromium build can pass this tier; the remaining Electron representatives and the weekly full Electron suite cover that risk. Playwright key events are not native macOS text input, as in Electron E2E: composition, autocorrection and key repeat stay manual or contract-level checks.
