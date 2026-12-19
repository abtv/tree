# Security Policy

Tree is a macOS desktop application built with Electron.
This policy covers the application, its build and publication pipelines, and
the source on `main`.

macOS installers for Apple Silicon are automatically published on
[GitHub Releases](https://github.com/abtv/tree/releases) after verification and
upload of the complete signed artifact set. The owner selects releases by
explicitly increasing the version. Temporary drafts are visible only to repository maintainers.
Signing, verification and publication are described under
[Desktop distribution](#desktop-distribution).

The former browser version is no longer built or published from this repository
([ADR 0047](decisions/0047-remove-the-browser-version.md)).

GitHub Pages hosts only the README video and screenshots. The
`Publish demo video and screenshots` workflow first requires successful validation
of the same commit. It captures the media from the committed synthetic demo
document in a temporary profile and publishes no application code. Only its
deployment job, which runs only for `main`, has Pages and OIDC write permissions.

## Reporting a vulnerability

Report suspected vulnerabilities privately to the repository owner rather than
opening a public issue. Identify whether the issue affects the application or a
build/publication pipeline, and include reproduction steps with
synthetic data. Do not include secrets or personal document content.

## Security model

Tree keeps documents and attachments locally and has no cloud document service.
[User-invoked features](#network-egress-and-content-disclosure) can disclose selected content.

| Boundary | Control |
| --- | --- |
| Execution | Sandboxed Electron renderer with validated preload/IPC access to the main process |
| Document storage | Local document and attachment files managed by the main process |
| Permissions | Main-process capabilities; renderer permission requests are denied |
| Distribution | Signed and notarized artifacts automatically published after verification; owner-selected version |

Local storage does not protect against malicious code running with access to that
storage. Tree provides no application-level encryption at rest or protection from
a compromised operating system.

## Desktop runtime

The Electron renderer is treated as untrusted with respect to the main process.
It has no direct Node.js or filesystem access. Its capabilities cross a narrow,
validated preload/IPC surface. The structural boundaries are owned by
`docs/ARCHITECTURE.md` §4, §7, and §15–§17.

Image recognition uses a fixed bundled Apple Vision helper, with no shell or external
service. Main validates the attachment ID before reading bytes; the helper accepts
bytes over stdin, not paths. Input/decode/output limits and a timeout bound each job.
Renderer loss or reload and application quit terminate native work. The helper is
signed nested code with existing hardened-runtime policy, not an independent sandbox.

* **Renderer isolation.** The window runs with context isolation enabled, Node integration disabled, and the sandbox enabled (`src/electron/main/window.ts`, applied in `src/electron/main/index.ts`).
* **Restricted navigation.** Packaged builds always load and trust the packaged renderer document; only unpackaged builds may use `ELECTRON_RENDERER_URL`. App-wide web-contents guards restrict main-frame, subframe, and redirected navigation to that resolved document, deny webviews, and route only validated external HTTP(S) URLs to the system browser (`src/electron/main/window.ts`, `src/electron/main/index.ts`).
* **Trusted callers and validated payloads.** Every IPC call must originate from the resolved application renderer, and arguments are validated at runtime before any filesystem, clipboard, or application operation (`src/electron/main/ipc-handlers.ts`, `src/electron/main/ipc-security.ts`).
* **Denied renderer permissions and egress.** The renderer session denies permission requests, permission checks, and device permissions. Its network filter allows only `devtools:`, `blob:` and `data:` URLs and requests to the resolved renderer origin; it allows no `file:` URL. External links still go to the operating system browser through `shell.openExternal` (`src/electron/main/window.ts`, `src/electron/main/index.ts`).
* **Renderer origin without file access.** The packaged renderer loads from `app://tree/index.html`, served by a main-process handler that returns only known asset types inside the built renderer directory (`src/electron/main/renderer-protocol.ts`). Renderer code therefore cannot read documents, attachments or other local files through URLs; it reaches them only through validated IPC.
* **Validated persistence input.** The save boundary validates untrusted persisted state, including document depth, filesystem-safe attachment identifiers, and HTTP(S)-only link destinations, without rebuilding the document (`src/domain/document.ts`, `src/electron/main/ipc-security.ts`).
* **Bounded attachments.** Attachment writes accept only PNG data within the shared byte, structure and decoded-dimension limits, and the image must decode through the platform decoder before bytes are stored (`src/electron/main/ipc-security.ts`, `src/electron/main/png-decoder.ts`).
* **Bounded clipboard image reads.** PNG clipboard blobs exceeding the attachment byte limit are rejected before `arrayBuffer()` copies their bytes into application memory (`src/infrastructure/main/clipboard.ts`). This does not bound memory allocated internally by Electron or macOS while obtaining the clipboard blob.
* **Notes export and import paths.** The renderer's notes export and import requests take no arguments. Only the native save and open panels in the main process choose files, the renderer receives file names and counts but no path it could send back, and Show in Finder reveals only a Replaced Notes folder that the main process created (`src/electron/main/notes-archive-controller.ts`, `src/electron/main/ipc-handlers.ts`). The archive worker uses the shared ZIP reader. Before staging a referenced image, it checks the PNG structure, byte and pixel limits and checksums. It inflates the image data in bounded chunks and checks the filter and length of each scanline ([ADR 0024, decision 1](decisions/0024-desktop-notes-archive.md#decision)). The confirmation displays names and folder text as React text, never HTML. Navigation and renderer loss cancel prepared imports, including an import retained during Export Current Notes First; a replacement already committing must finish.
* **Hostile archives.** Import treats the chosen file as hostile input. The worker
  reads it in slices through Tree's own central-directory parser
  (`src/application/notes-archive/zip-reader.ts`); fflate only inflates Deflate
  data. Before any payload is read, the parser requires the end record at the end
  of the file and rejects ZIP64, encryption, comments, extra fields, split
  archives, unknown methods, names other than `document.json` and
  `attachments/<id>.png` (so no traversal, absolute, nested, directory or
  case-colliding names), sizes above the limits of PRODUCT §24.2, and entries
  outside the file or overlapping each other or the central directory.
  For each entry it reads, Tree compares the local name, flags and compression
  method with the central record. It compares the local sizes and CRC-32 too,
  unless the data descriptor flag is set. Tree feeds Deflate data to the inflater
  in 16 KiB slices. It rejects any chunk that would overflow the declared output
  size before copying it, then verifies the final size and CRC-32 against the
  central record. The size limit bounds the destination buffer. The inflater
  allocates temporary chunks separately, before Tree can check them.
  The document must pass the same validation as loading. UTF-8 decoding preserves
  any leading byte-order mark; entry-name validation rejects names with that prefix,
  and JSON parsing rejects a prefixed `document.json`.
* **Exported archives.** Export omits deleted branches and images used only by them
  ([PRODUCT §27.6](product/workspace.md#276-archive)) and uploads nothing. The
  archive is unencrypted: anyone who can read that file can read the notes, and
  copying it to a synchronized folder sends it to that service.
* **Untrusted content.** Rendering escapes node text and link attributes;
  domain normalization accepts only HTTP(S) link destinations. Clipboard HTML is
  reduced to text and link ranges rather than inserted as arbitrary markup.
  Break-tag recognition uses non-overlapping whitespace runs to avoid quadratic
  backtracking on malformed clipboard HTML; a focused regression test bounds its processing time.
  Stored documents are validated when loaded; invalid stored data is not replaced
  with a new sample document. The renderer installs the `src/renderer/external-drop.ts`
  window-capture guard before initialization: native drops and `insertFromDrop` edits
  are rejected before Chromium inserts them, including outside the editor. Tree's internal node
  movement uses pointer events and does not pass through this native drop path.
* **Content security policy.** The production renderer loads a restrictive CSP that still permits the application's own scripts, styles, and attachment object URLs, and denies child frames, workers, and media. Chromium ignores `frame-ancestors` when the policy is delivered by a meta element.

Attachment limits and PNG chunk rules are owned by the implementing modules and
`docs/ARCHITECTURE.md`. Shared domain code remains independent of React, Electron,
Node, filesystem and DOM APIs; ESLint enforces the import boundaries.

## Desktop distribution

The macOS release workflow uses electron-builder; `npm run build` alone produces unpackaged
output. The production packaging configuration enforces these distribution controls:

* Disable the `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`, and
  `EnableNodeCliInspectArguments` Electron fuses.
* Enable `OnlyLoadAppFromAsar` and ASAR archive integrity validation.
* Disable the `GrantFileProtocolExtraPrivileges` fuse. The renderer no longer loads from `file://`,
  so the extra `file:` privileges only widen what a compromised renderer could reach.
* Sign and notarize the macOS application with the hardened runtime. Keep entitlements minimal and
  do not grant `allow-unsigned-executable-memory`, `allow-dyld-environment-variables`, or
  `disable-library-validation`.

These controls protect against using the bundled, signed Electron binary to run arbitrary Node.js
code or inject code into the main process with `NODE_OPTIONS`, which would bypass every renderer-side
control documented here. The release workflow checks fuse values in the packaged binary and
tests its renderer through Chromium CDP, without enabling the Node inspector. See
[Releasing](releasing.md) for the signing, audit and publication gates.

The release workflow builds the exact validated source SHA, reserves an immutable
version tag and owned draft, and verifies Developer ID signatures, stapled tickets
and Gatekeeper acceptance for the app and DMG before upload. Missing signing
credentials or failed verification stop upload and publication. Existing assets are never replaced.
Publication rechecks source validation, tag/SHA and ownership, requires exactly the
DMG, ZIP and metadata, and matches their GitHub asset digests against original signer
outputs before publishing the draft. Signing credentials and release-write
access are privileged trust roots. Reservation, signing, application verification
and upload run on separate fresh GitHub-hosted runners. Only signing receives
Apple credentials; it never launches Tree and has no repository write permission.
Verification extracts and runs the DMG and ZIP applications without signing secrets or
write permissions. Its subprocess environment is allowlisted and it publishes no
artifact or shared cache consumed by privileged jobs. The release workflows disable
automatic npm caching in their setup-node steps. The separate
source validation workflow can use an npm download cache. Upload independently fetches
the immutable signer artifact and checks the signer-provided SHA-256 of each file after the
verification job succeeds; files from the test runner never become release assets.
These boundaries still trust source maintainers, signing tools and GitHub.
The desktop updater checks stable releases from the configured GitHub repository
in the main process. It downloads the package only when the user requests it.
It sends no notes, accepts no renderer-provided feed URLs, and
does not expand renderer network permissions. ZIP hashes and macOS code signatures
are checked before installation. Explicit Restart and Install saves work before native staging;
ordinary quit does not start it. GitHub release access and the Apple signing identity
are update trust roots.

An active ruleset on `main` blocks force pushes and deletion of the branch. This
reduces the risk of rewritten history. It does not require review of ordinary
commits or make a compromised writer harmless.

## Network egress and content disclosure

The application runs from local resources and does not run a network
service. Its [updater](#desktop-distribution) contacts the configured GitHub repository.
Tree does not upload notes or attachments in the background and sends no
telemetry of its own. User-invoked features can disclose content:

* **Open an external hyperlink.** The renderer requests the link with
  `noopener,noreferrer`, for both primary-modifier click and Vim Normal Enter, and
  Electron hands the HTTP(S) URL to the operating system through
  `src/electron/main/index.ts`. The URL may itself contain document content.
* **Clipboard use.** Copying makes selected content available to other applications
  through the system clipboard. Electron accesses it through validated IPC.
* **Claude answers (local desktop development only, off by default).** Production builds
  cannot start Claude Code, even with a saved opt-in or a direct IPC request.
  When enabled in development, `Cmd+P` sends the selected node's text to
  Anthropic through the installed Claude Code CLI and the user's subscription login
  (`src/electron/main/agent-runner.ts`). Claude may read and search Jira, Confluence, the
  third-party sources connected to the Atlassian site, Google Docs, Google Drive and Slack,
  including private channels and direct messages, through a fixed list of claude.ai connector
  tools. The only other tool it may use, ToolSearch, loads the definitions of connected tools.
  The answer, which can hold text of those sources, is saved in the notes. The process runs with the
  user's operating-system authority and is not a sandbox boundary.
  `docs/PRODUCT.md` §28.4 owns the tool list and
  [ADR 0037](decisions/0037-fixed-allow-list-for-claude-answers.md) the remaining risks.

**Accepted risk: renderer-initiated external URLs.** The main process opens
every HTTP(S) URL that the renderer passes to `window.open`. It does not check that a
user action caused the request, and it asks for no confirmation
(`src/electron/main/window.ts`). JavaScript running in a compromised renderer could
therefore put document content into a URL and open it in the system browser. The
Product Owner accepted this risk on 2026-10-19: the security review found no
renderer-injection path, and the renderer cannot read local files except through
validated IPC. A destination allowlist would not reduce the risk, because the renderer
controls the document's link destinations. A native confirmation before each external
link would close this channel but add a step to every link. Reconsider that
confirmation if a renderer-injection path is found or the renderer starts to display
untrusted markup.

The editor disables spellchecking in `src/renderer/NodeInput.tsx`, and the main
process calls `setSpellCheckerEnabled(false)` on the renderer session
(`src/electron/main/window.ts`). With the spellchecker off, Electron on Windows and Linux does not download Hunspell dictionaries
from its Google-hosted CDN.

## Agent execution threat model

This section covers the development agents that modify or validate the repository. It is separate from the application's runtime security model above. Agents can execute repository-controlled scripts, so the repository and its dependencies are treated as trusted inputs for normal development. A malicious repository change could otherwise use an allowed build or test command to act with the agent process's host privileges.

Autonomous runs should use a dedicated workspace with the least credentials possible. Do not expose production credentials, personal documents, SSH keys, signing keys, or other unrelated sensitive data to an agent session. Keep network access disabled for roles that do not need it, and treat a network-enabled agent or package-install command as a privileged operation requiring explicit review.

The protections differ by tool:

| Tool and role | Mechanically enforced boundary | Prompt-only boundary |
| --- | --- | --- |
| Codex primary | `workspace-write`, approval-on-request, and configured network access; the sandbox limits filesystem scope but does not restrict individual shell commands | repository workflow, command safety, and role behavior |
| Codex planner, reviewer and product researcher | Role defaults specify a read-only sandbox. Session permissions can override it. | Inspection only, no edits or tests. The planner and product researcher may use web research. The reviewer may not. |
| Codex product verifier | Role defaults specify project-scoped `workspace-write` with network disabled. The sandbox does not restrict which command runs. | Documented test and build command list and no-edits rule |
| Claude Code primary and subagents | configured macOS sandbox for ordinary Bash commands, restricted network domains and selected secret environment variables; explicitly excluded workflows run outside the sandbox under permission rules; role definitions grant the planner, reviewer and product researcher no shell or file-editing tool | shared role behavior, the product verifier's no-edits rule and command list, and restrictions beyond the configured sandbox, permission patterns and tool grants |

Check the actual session permissions before relying on role defaults. See [known limitations](AGENT_ROLES.md#7-known-limitations) for observed overrides. These boundaries reduce accidental access and unsafe tool use. They do not make execution of malicious repository code safe. The primary agent remains responsible for reviewing the repository, validation commands, and generated changes before commit.

## Verification

External GitHub Actions in every workflow are pinned to full commit SHAs.
Dependabot proposes weekly updates for review; version comments retain the
corresponding major release. The workflow security test rejects unpinned actions.

Runtime and publication checks are mapped below. Repository settings, account
security and desktop signing credentials also need operational verification;
local tests do not establish those controls.

| Control | Focused tests | Real-boundary tests |
| --- | --- | --- |
| Notes archive export and hostile-archive parsing | `src/application/notes-archive/export-notes.test.ts`, `src/application/notes-archive/zip-reader.test.ts` and `import-notes.test.ts` (malformed-archive corpus), `src/infrastructure/archive/*.test.ts`, ESLint fflate import restrictions | `e2e/electron/notes-export.spec.ts`, `e2e/electron/notes-import.spec.ts` |
| Desktop draft ownership, credentials and packaging policy | `scripts/release-draft.test.mts`, `scripts/release-guard.test.mts`, `scripts/release-security.test.mts` | `publish-macos-release.yml`: packaged fuse readback, CDP smoke, Developer ID signatures, notarization tickets and Gatekeeper checks before upload; complete GitHub asset set matched against original signer digests before automatic publication |
| Renderer isolation | `src/electron/main/window.test.ts` checks the window settings | `e2e/electron/fixtures.ts` launches Electron with `--no-sandbox` on Linux CI. Those runs cannot verify sandbox enforcement. |
| Restricted navigation and external links | `src/electron/main/window.test.ts`; `src/renderer/node-input-pointer-handlers.test.ts` and `src/renderer/editor-input-handlers.test.ts` check the `noopener,noreferrer` request | `e2e/electron/csp.spec.ts`, `e2e/electron/hyperlink.spec.ts` |
| Renderer session permission requests, checks and device permissions | `src/electron/main/window.test.ts` | No dedicated Electron E2E case. |
| Renderer network egress | `src/electron/main/window.test.ts` | `e2e/electron/csp.spec.ts` checks rejection of an external request. |
| Disabled spellchecker | `src/electron/main/window.test.ts`, `src/renderer/NodeInput.test.tsx` | `e2e/electron/spellcheck.spec.ts` |
| Claude answers process and tool controls | `src/electron/main/agent-runner.test.ts` | `e2e/electron/claude-answers.spec.ts` checks the IPC and process path using a fake CLI. The [owner-run check](DEVELOPMENT.md#agent-processes-in-tests) verifies selected behavior of the installed CLI separately. |
| Renderer origin and local-file reads | `src/electron/main/renderer-protocol.test.ts`, `src/electron/main/window.test.ts` | `e2e/electron/csp.spec.ts` |
| Trusted IPC callers and payload validation | `src/electron/main/ipc-security.test.ts`, `src/electron/main/ipc-handlers.test.ts` | `e2e/electron/attachment-validation.spec.ts` |
| Desktop notes export and import paths and hostile archives | `src/electron/main/ipc-handlers.test.ts` (argument-free notes requests), `src/electron/main/notes-archive-controller.test.ts`, `src/infrastructure/main/notes-archive/desktop-import-job.test.ts` | `e2e/electron/notes-archive-boundary.spec.ts`, `notes-import.spec.ts`, `notes-import-dialog.spec.ts` |
| Persisted-state validation on save | `src/domain/document.test.ts`, `src/electron/main/ipc-security.test.ts` | `e2e/electron/persistence.spec.ts`, `e2e/electron/persistence-reliability.spec.ts` |
| Attachment validation and decoding | `src/electron/main/ipc-security.test.ts`, `src/electron/main/png-decoder.test.ts` | `e2e/electron/attachment-validation.spec.ts` |
| Content security policy | production build plugin | `e2e/electron/csp.spec.ts` |
| Rejected native drops | `src/renderer/external-drop.test.ts` | `e2e/electron/external-drop.spec.ts` |
| Domain and layer import boundaries | `eslint.config.mjs` import restrictions | lint step of `npm run check` |

`npm run check:full` includes the browser component tests through `npm run check`,
but not the Electron smoke tests or the Linux Electron container subset.
See the [full validation scope](DEVELOPMENT.md#9-full-validation).
The final step runs `npm run audit`. A registry connectivity failure must be reported
rather than treated as a clean audit. Between runs, a workflow audits dependencies every eight hours at high severity
or above and Dependabot proposes updates; `docs/DEVELOPMENT.md` describes both.
The `Scan code with CodeQL` workflow analyzes the workflow files and the JavaScript and
TypeScript source daily and on manual dispatch and reports to GitHub code scanning. The
validation and release workflows do not wait for it.
