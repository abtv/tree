# Automatic browser publication

The source is `abtv/tree`; the application destination is
<https://tree-editor.github.io>, owned by the separate
`tree-editor/tree-editor.github.io` repository. `test-and-build-app.yml` validates source main pushes and dispatches
`release-new-app-version.yml` only for a new version. PRs check code but cannot publish or receive publishing secrets.

## Release checks

The release workflow verifies the successful source validation run for the same
source commit. It reuses that run's tested browser artifact instead of repeating
its checks, which are listed under [GitHub Actions](../../docs/DEVELOPMENT_REFERENCE.md#github-actions).
Failed, missing, skipped or canceled checks block publication.
The memory suite enforces sampled growth and footprint budgets; see [detection limits](../../docs/DEVELOPMENT.md#what-the-memory-suite-can-detect).
Demo also waits for successful validation.
Browser publication requires the full Chromium E2E suite on Linux arm64 and the
[cross-platform smoke checks](../../docs/DEVELOPMENT_REFERENCE.md#cross-platform-smoke-checks),
which include real Safari on macOS. Google Chrome verification, full Safari E2E
and browser parity remain later work. The demo workflow publishes to its existing media site.

Signing and transfer both reject cancellation and require their direct
prerequisite to succeed.

The browser job builds and tests `out/web/` once. An artifact named with source
SHA and run attempt contains exactly those files and a per-file SHA256 manifest. After the
gate succeeds, a separate signing job authenticates retained old assets and
commits every current and retained file's size/hash to one complete manifest.
It signs the exact manifest through GitHub OIDC/Sigstore using `actions/attest`.
The signed manifest plus detached bundle independently authenticate the package;
target-provided hashes or a green source run alone are insufficient. Only the
later transfer job receives the App key. Nothing rebuilds from a moving branch.

## One-time repository setup

These steps assume an existing publication on the target's main branch.
The [version check](../../scripts/web-release/version.mts) reads the previous
`provenance.json` there and looks up `package.json` at the source commit it names.
Missing or invalid metadata stops the check. An empty target needs separate
initialization before this workflow can compare versions.

Configure GitHub through its UI. In the target repository, open Settings → Pages
and select GitHub Actions before adding the workflow. Copy `deploy-web-app.yml` from this
directory to target `.github/workflows/deploy-web-app.yml`. Copy `dependabot.yml` to target
`.github/dependabot.yml`. The old four-file `.github/scripts/web-release/` copy
from commit `1e5bd76` is obsolete; remove it in the same normal target commit.
Do not amend or reset that earlier commit. Preserve README and application data.
The workflow-only update does not publish a package.

For an existing installation, replace `pages.yml` with `deploy-web-app.yml` in
one target commit. Do not leave both files installed: both would deploy on the
same package push. The transfer step accepts either installed path, but source
deployment verification waits only for `deploy-web-app.yml` runs, so
publication fails until the rename is installed. Both obtain verifier tools from
source main. The publisher cannot
rename the protected target workflow itself.

Current signatures require `release-new-app-version.yml`. Provenance identifies the exact
successful `test-and-build-app.yml` run and its `Check release version` gate. This identity
stays stable across release retries. Retention alone accepts historical `release-web-app.yml`
and `release.yml` signers, with the same repository, main ref, source digest and hosted-runner constraints.

Release tools now use `.mts` and run directly on the pinned Node 24 runtime.
The `cli.mjs`, `publish.mjs`, and `verify-target.mjs` entry points remain as small
compatibility launchers for previously installed workflows. Updating the target
workflow to the current template is not required for this filename migration.

The protected target workflow reads `refs/heads/main` from `abtv/tree` with
`git ls-remote`, then checks out the verifier at that exact commit. The signed manifest must
name the same source SHA. It never executes target scripts, local Actions or
target dependency metadata. Source main maintainers are the explicit trust root;
a target-only publisher cannot choose the tool SHA. No publisher-selected ref or
manifest URL is used for executable code.

In source Settings → Environments, create `web-publication` with a deployment
branch policy allowing only main. In target Settings → Environments, ensure
`github-pages` permits only main. Preserve existing protection rules. If an
environment requires review, that review still applies; do not remove it to bypass
approval. No GitHub CLI authorization or automatic repository setup script is used.

## One-time GitHub App setup

1. Create a GitHub App in the `tree-editor` organization settings. Use a unique
   name such as `tree-editor-web-publisher`, homepage <https://tree-editor.github.io>,
   and disable its webhook. It needs no OAuth callback or user authorization flow.
2. Give it only repository **Contents: Read and write**; Metadata read is automatic.
   Do not grant Actions, Workflows, Pages or administration write permissions.
3. Install it on **Only select repositories → tree-editor.github.io**.
4. Generate its private key. Do not commit it or paste it into a chat.
5. In `abtv/tree` → Settings → Environments → `web-publication`, create environment
   variable **WEB_PUBLISH_APP_ID** with its numeric App ID. Create environment
   secret **WEB_PUBLISH_APP_PRIVATE_KEY** containing the complete PEM private key.
6. Keep the App installed and its key valid. Rotate/revoke the key through GitHub
   settings when needed, updating the environment secret directly.

The gated transfer job obtains a short-lived installation token restricted to
that single repository. The ordinary source `GITHUB_TOKEN` cannot write the target.
App-triggered target pushes can trigger the Pages workflow. These are GitHub's
[App authentication](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/making-authenticated-api-requests-with-a-github-app-in-a-github-actions-workflow)
and [workflow trigger](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
mechanisms. The private key is a publishing credential; protect source main and
review trusted workflow changes. No repository secret is needed for PR checks.
The App's lack of Workflows write is mandatory. Each transfer creates a uniquely
named temporary probe branch and first writes an ordinary file through the
Contents API. It then attempts to add a harmless dispatch-only workflow on that
same branch with the same token and requires a recognized permission denial.
The accepted HTTP 403 messages are GitHub's documented `Resource not accessible
by integration` or its explicit refusal naming the workflow and missing
`workflows` permission. Rate limits, missing resources and unrecognized responses
stop publication; an HTTP status alone is not proof. See GitHub's
[REST permission-error documentation](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#resource-not-accessible).
It removes the probe branch before
transferring the package. If workflow write succeeds or any other error/cleanup
failure occurs, publication stops; main and the live release are untouched by
the probe. Contents write alone can
alter target scripts, which is why the workflow never executes them. Public-repo
file-path push rules are not assumed available. Optional main rulesets can block
force pushes/deletion; do not give the App a blanket bypass of protections.

Actions reachable in source publication and the target template are pinned to
full commit SHAs verified in the official action repositories. Source Dependabot
already monitors Actions; install the target configuration above as well. Review
updates before merging. The template in this repository is updated deliberately
when target pins or workflow logic change; no automatic cross-repository workflow
administration permission is granted to the publisher.

## First activation and normal use

**Before publishing:** localhost and the HTTPS destination have separate browser
storage. Existing localhost notes stay there and do not move automatically. Do
not clear that site's storage. There is no account, synchronization or automatic
migration in this version. **Export Notes…** in the localhost menu downloads
the live notes as a ZIP archive. Keep it before relying on the new site.
The ZIP omits deleted branches and images used only by them. **Import Notes…**
on the new site replaces its notes with that archive after confirmation.
In Chromium, **Back Up to Folder…** can keep a separate folder copy; its handle
and permissions belong to that profile and origin. Changing origins does not
transfer the backup choice; **Restore from Folder…** on the new site reads such
a folder. A [folder backup](../../docs/product/workspace.md#276-archive)
also copies any deleted branches already stored in the document, even though
the browser has no Archive. Use one folder for one profile on one computer;
sharing a writable backup through iCloud Drive can cause conflicting writers.

After access setup, push the intended source commits to main. In source Actions,
wait for **Test and build app**, then **Release new app version**. The **Publish web app**
job waits for target **Deploy web app** and verifies hosted bytes. The target
workflow's read-only verification job independently authenticates the manifest
with `gh attestation verify --bundle`, enforcing source repository,
signer workflow, main ref, source digest and GitHub-hosted runner. It verifies every
file, the source gate/run/attempt, and both current heads. A separate Pages/OIDC
write job checks heads again and deploys only the verified artifact; it has no
checkout or repository script execution. A final read-only job checks hosted bytes.
Inspect its final
hosted-file verification and open the HTTPS site in Chrome. Use a separate test
profile for synthetic edits when verifying hosted persistence.

The source publisher replaces `site/` with exactly the complete authenticated set,
plus root `provenance.json` and `provenance.sigstore.json`, in a normal fast-forward
target commit. Its implementation cannot replace `.github/` or README; GitHub
additionally denies workflow writes to the Contents-only token. Previously published
hashed assets remain available only after authenticating the old manifest/bundle
and verifying their bytes before the new manifest is signed. Unlisted target files
are removed by the whole-tree replacement, and target verification rejects extras.
Only JavaScript, CSS, PNG and font assets are accepted; HTML/SVG assets are rejected.
At the root, besides `index.html`, `.nojekyll` and the exact Service Worker name `sw.js`, only the exact installable-app
names `manifest.webmanifest`, `icon-192.png`, `icon-512.png` and
`apple-touch-icon.png` are accepted; they are current-only, like `index.html`.
Transfer and target verification treat candidate files as data. They neither
extract an archive nor execute transferred JavaScript. The source browser gate
runs the built package before transfer.
The verifier parses HTML with the locked `parse5` dependency. It checks parsed
`src` and `href` attributes, including unquoted values and template contents;
only HTML anchors pointing exactly to `https://github.com/abtv/tree` or
`https://github.com/abtv/tree/blob/main/LICENSE` are exempt from package-reference
checks. This is not an HTML sanitizer or a check of every
network access that trusted JavaScript or CSS can initiate.
Signing, transfer and target verification install the trusted source lockfile with
`npm ci --ignore-scripts`; candidate files never supply dependencies or install scripts.
If the installed hosting workflow does not install those dependencies, update it
to the current `deploy-web-app.yml` template.
Schema 2 manifests record up to three asset sets, newest first: the current build
and two previous distinct builds transferred to the target repository. Repeating
the same set does not consume a slot; returning to a retained set moves it to the
front. Shared assets occupy one file. Preparation omits assets outside these sets
before signing; there is no separate deletion against the active site. A schema 1
manifest remains verifiable and its entire asset list becomes one legacy set,
which normal retention eventually evicts. No target workflow update is needed:
it obtains the verifier from source main.

The 128-file, 10 MiB-per-file and 25 MiB-total limits still apply to the complete
retained package. If three sets exceed them, publication fails before transfer;
it does not silently evict another set. Retention counts target transfers, not days
or successful Pages deployments. Very old tabs or cached HTML may reference an
evicted asset and need a reload. Only the current HTML is retained, so these sets
are not a full-release rollback archive. Retention does not change browser note
storage. Manually deleting files from an already
signed package makes verification fail; it does not prune the authenticated manifest.

## Failures and ordering

The hosting workflow resolves the trusted verifier checkout and runs its final
pre-deployment head checks with `git ls-remote`. These Git reads need no credential
and do not count against the anonymous REST budget described below. The verifier's
separate source validation still checks the source head and run through the REST API.
Earlier deployments stopped at the anonymous REST read of the source head without
logging its HTTP status. Each Git read makes one attempt with a 15-second timeout,
receives no token, follows no redirect and ignores user and system Git
configuration. It accepts only output
that is exactly one `refs/heads/main` line. A failed read, malformed output or a
superseded candidate stops the job immediately; rerun the failed job after a
temporary network failure. The deploy job reads the source head first and the
hosting head last, immediately before deployment. Failures use a fixed message
with only Git's exit status or the process error code, never Git or remote output.
Each job carries its own copy of the inline reader, which a test keeps identical,
and no check depends on a job name; the deploy job still checks out and executes
no repository code. Install the updated workflow in the hosting repository to
apply this change; updating this template alone does not change the installed
workflow or rerun a failed deployment.

The web GitHub API client retries reads and immutable Git blob/tree/commit creation
at most three times after the initial request, only for HTTP 500, 502, 503, 504,
fetch connection failures, timeouts or identified rate limits. HTTP 429 always
indicates a rate limit; HTTP 403 requires `Retry-After`, an exhausted
`x-ratelimit-remaining` header or a recognized GitHub rate-limit message.
Ordinary transient delays increase from 1 to 2 to 4 seconds, with up to one
second of random jitter; `Retry-After` may lengthen those delays to 60 seconds.
Rate limits honor both `Retry-After` and the primary limit's `x-ratelimit-reset`.
Without timing metadata, a secondary limit waits at least one minute. Repeated
rate limits increase the wait exponentially. Each retry loop stops rather than
scheduling a wait past its 90-second deadline. Invalid timing metadata or a
longer required wait stops the operation without shortening GitHub's delay.
Diagnostics identify rate limits without printing remote response text.
See GitHub's [rate-limit recovery rules](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit).
Replayed commit creation can leave unused Git objects but never appends another release
commit to main. The client does not blindly retry temporary permission-probe
branch creation, Contents writes or cleanup. Their failures still stop publication.
Authorization errors, conflicts and trust/verification failures are
not retried or treated as permission-denial evidence.

Source release jobs read the public hosting repository over Git, not the REST
API. GitHub-hosted runners share outbound addresses, so another tenant can
exhaust the anonymous REST budget of 60 requests per hour before a release job
starts. Version detection, retained-asset preparation and hosted verification
resolve the hosting branch with `git ls-remote` and read files from a temporary
shallow fetch of that exact commit. Git transport needs no credential and does
not count against REST limits. The reader ignores user and system Git
configuration and accepts only fixed read paths. Like the Contents API, it
returns file contents only for regular files. Branch resolution and fetches
retry timeouts and Git failures twice, after one and two seconds; a missing
branch fails immediately. Failures are reported without Git diagnostics, and
the existing entry, size and digest checks then apply. The authenticated
transfer still uses the target-only token.
Each side reads the other repository's public REST data with its own
`GITHUB_TOKEN`, which has its own per-repository quota and grants no access to
the other repository. Source deployment polling reads the hosting repository's
public Actions runs, at most 20 polls. The hosting verify job reads the source
head, validation run and job list for the source gate; an earlier anonymous
version of these reads stopped a deployment on the shared rate limit. GitHub
does not document a token for another owner's public data. If GitHub refuses it
with HTTP 401, 403 or 404, that read is repeated anonymously and the remaining
reads stay anonymous. Rate limits and other failures stop the job instead. The
hosting workflow passes its token to the verifier that it checks out from
source main, so a verifier change needs no workflow reinstallation.

After a transient branch-update error, transfer reads main before repeating the
same non-forced update. The expected new SHA means the write already succeeded;
the original parent permits retry; another SHA stops publication. If that read
fails, subsequent attempts must resolve it before issuing another write. These
reads also wait when the update hit a rate limit. Retries do not expand token
permissions or repeat the whole publication job.

After transfer, the source verifies provenance and deployment at the exact target
commit returned by the write, avoiding a stale branch-head read immediately after
publication. A retry that skips transfer resolves the existing target head instead.
Both paths retain signature, validation identity, hosted-byte and final-head checks.

A failed check, missing credential, invalid digest, stale source/target head,
rejected target update or failed pre-deployment verification leaves the live
release unchanged. Target commits and source history remain append-only. Branch
updates never use force. Source and target publication are serialized; queued
older candidates are rejected using current heads. A new source push can supersede
a checked candidate, in which case its transfer/deployment fails closed.

The reusable smoke and Electron E2E workflows group runs by suite, caller
(`github.workflow`) and pull request number or branch ref. A newer run in
the same group cancels the older run. Different callers and suites stay
independent. The reusable web E2E workflow has no concurrency group of its
own. The release workflow uses `app-release-main` and preserves in-flight
publication.

The public source run metadata includes the current attempt and successful gate.
If those reads fail after bounded retries, the deployment stops. The verifier uses
the hosting job's token with the public-read fallback described above. It needs no
separate source-reading credential.

A stolen target-only publisher token cannot sign arbitrary bytes or change the
protected workflow/source tools. It can still delete files, replay an old signed
release or otherwise stop publication; authenticity does not guarantee availability
or preserve all compatibility assets against a malicious writer. Source maintainers,
target workflow administrators, GitHub/Sigstore and hosted runners remain trusted.

After switching Pages, hosted checks compare every runtime file's bytes with the
signed manifest and retry boundedly for CDN propagation. The `.nojekyll` control
file is checked before deployment but need not be publicly served. A failure at this stage reports
an already-switched release; it cannot promise automatic rollback. Investigate the
target Actions log and ship a verified forward correction. To restore an earlier
version, restore the corresponding source code in a new source commit and let it
pass the same checks; do not force-reset target history or bypass the gate.

Missing credentials can be added without source edits. Use **Re-run failed jobs** on
`Release new app version`. Completed Web/macOS work is preserved. If transfer succeeded
but target deployment failed, follow the target-run link, rerun failed jobs there, then
retry the source Web job. The App remains Contents-only; it cannot rerun target Actions.
The source authenticates the existing transferred package and never retransfers the same
version. When an E2E or other validation prerequisite fails in `Test and build app`,
follow the [validation retry procedure](../../docs/releasing.md#signing-and-packaging).

Both platforms share the immutable `v<version>` tag reserved before either publishes.
Web candidate checks, preflight and transfer require that tag to match the validated
source. Tag reservation, same-version skips and recovery after main advances follow
[macOS releases, Create a release](../../docs/releasing.md#create-a-release).

After modifying trusted target workflow/scripts, copy and commit the reviewed files again. The
setup commit itself does not publish a package; a later valid transfer does.

Before calling activation secure, run a real signed source publication and hosted
check. Then open target Actions → Deploy web app → Run workflow on main and enable
`rejection_probe`. This read-only run first authenticates the valid package, corrupts
one file in its isolated checkout, confirms rejection, and restores the local copy.
It uploads no deployable artifact and skips deployment, leaving the live site intact.
The ordinary source transfer already verifies workflow-write denial using its
temporary probe branch. These are real-boundary acceptance checks; local mocked
tests and configured permission labels do not replace their successful results.

An implementation tested only locally is **prepared**, not an operationally
verified deployment. Record the first real source run, target run and hosted
verification before claiming the automation works. GitHub's
[Pages Actions guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
describes the target's Pages permissions and environment.
