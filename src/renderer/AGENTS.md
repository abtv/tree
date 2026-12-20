# Renderer AGENTS.md

Layer-specific rules for `src/renderer/` and `src/infrastructure/renderer/`. The root `AGENTS.md` still applies.

## Rules

* React is presentation only. Components dispatch application commands; they never manipulate the document or implement product rules (`docs/ARCHITECTURE.md` §8, §19).
* The renderer owns standard editing commands; intercept the shortcut, prevent the native default, and route through the store (`docs/decisions/0003-renderer-owns-standard-editing-commands.md`).
* Keep DOM and caret mechanics in `editor-dom.ts` and input bindings in `use-node-input-bindings.ts`. `caret-projection-state.ts` owns caret authority and pending-placement currency; the hook projects it through one ordered commit pipeline. `held-press.ts` owns the held pointer press; the hook's listeners run its effects and its Normal block gates ask `ownsSelection`. The hook delegates handler groups to the `node-input-*`, `vim-session-finish`, `vim-keyboard-state`, `vim-node-visual-commands`, `vim-structural-repeat`, `vim-viewport-motion`, and `caret-projection-rules` modules. Do not reimplement them in components.
* Display attachment images through the bounded decoded-image cache (`attachment-image-cache.ts`). Surface image load failures with the approved product message and keep the editor usable.
* The root `ErrorBoundary` is the only render and lifecycle error surface; event and asynchronous errors flow through `EditorStore`.

## Tests

* jsdom tests opt in with `// @vitest-environment jsdom`. Run `npm test -- src/renderer`.
* Browser component tests use `*.browser.test.ts` or `*.browser.test.tsx`. Component rendering uses `test/browser-harness.tsx` with headless Google Chrome on macOS or Playwright Chromium elsewhere (ADR 0033). Use them for real layout, focus, caret, selection and key-by-key input that need no Electron boundary; `npm run test:browser` runs them.
* Assert observable UI behavior rather than internal component state.
