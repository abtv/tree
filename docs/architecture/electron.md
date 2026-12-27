# Electron Integration and Process Boundaries

## 16. Electron Integration

Electron-specific behavior belongs outside the domain.

Electron is responsible for desktop functionality such as:

* creating and managing the application window;
* persisting and restoring the main window's size and position;
* persisting the main window's always-on-top preference and applying it through `BrowserWindow.setAlwaysOnTop`;
* persisting the Vim editing preference that the renderer reads at startup and writes when it is toggled;
* persisting the desktop note size across launches and window reloads;
* persisting the appearance choice (`system`, `light`, `dark`, `gray`, or `white`) and applying the native scheme and renderer palette;
* application activation;
* global or main-process keyboard shortcuts where required;
* integration with macOS;
* communication between the main and renderer processes;
* access to desktop APIs.

The domain must not import Electron APIs.

### 16.1 Renderer Origin, Session and Navigation Guards

The main process resolves the renderer URL once. Packaged builds always use the packaged renderer document and ignore `ELECTRON_RENDERER_URL`; unpackaged builds may use that variable for the development renderer. Window loading, navigation checks, and trusted IPC caller validation all use the same resolved URL.

The renderer uses Electron's default session. The main process denies permission requests, permission checks, and device permissions on that session, and blocks network requests except for `devtools:`, `blob:`, and `data:` URLs and the resolved renderer origin. No `file:` URL is allowed.

The packaged renderer is served from the privileged standard scheme `app://tree/` rather than from `file://`, because a `file:` document origin can read any local file the user can read. The main entry registers the scheme before the app is ready and installs its handler before the first window loads; both are defined in `src/electron/main/renderer-protocol.ts`. The handler maps a request path inside the built renderer directory to a known asset type and answers a network error for anything else, including dot or encoded-separator segments that would leave the directory. A network error, unlike an HTTP error page, makes a missing renderer document fail the window load, so the main process reports the failure and quits. That quit skips the renderer save handshake: a renderer that never loaded holds no document and cannot confirm a save. The request filter compares the renderer's scheme and host rather than its WHATWG origin, because a custom scheme's origin serializes as an opaque `null`. External HTTP(S) links are handed to the operating system through `shell.openExternal`; they do not use the renderer session.

The main process installs navigation and window-open guards for every web contents as it is created. Main-frame, subframe, and redirected navigation are restricted to the resolved renderer document, and webview attachment is denied. The production content security policy denies child frames, workers, and media. It also declares `frame-ancestors 'none'`, but Chromium ignores that directive when delivered through a meta element, so it is not an enforced control in this delivery mode.

### 16.2 About Dialog

About Tree uses `src/renderer/about-dialog.ts`. One eagerly mounted HTML dialog shares the editor's renderer and palette; opening does not create a BrowserWindow or load another document. The command panel opens it locally. The native menu sends an argument-free `aboutRequested` notification; the renderer reports open state through trusted, boolean-validated `setRendererModalOpen` IPC. Navigation and renderer loss reset the main-process state (§16.4). Escape, Close and a backdrop click close the dialog synchronously and restore focus and directed selection. Cmd+0 and second-instance activation keep the dialog open in the same main window. The application icon is a bundled PNG.

The main process rebuilds the application menu on opening and closing. Main-window menu commands are disabled and guarded while About is open; blocked checkbox callbacks restore menu checks from the unchanged preferences. About, Quit and Appearance remain available.

Performance assessment (PRODUCT.md §22.1): the dialog has fixed DOM and listeners. It causes no document traversal and no persistence except the command history write (§13.4).

### 16.3 Window State and Preferences

The desktop creates each main window hidden. Electron's `ready-to-show` can arrive while the document is still loading. The first show also requires `tree:first-content-ready` from the current window's trusted main frame, with no arguments. After React commits the editor, load error or render fallback, the desktop entry allows a paint between successive animation callbacks before sending that signal. Neither a second launch nor the shortcut bypasses this wait. Navigation invalidates pending content readiness. After presentation, reloads cannot show or refocus the window. If the renderer process dies before presentation, Tree quits through the existing renderer-loss path (§16.1 and PRODUCT.md §21).

This adds one notification per desktop document load and constant state per window. There is no additional document traversal, typing work, disk write or filesystem sync.

Only position and size pass from saved geometry to the window constructor. A failed desktop preload before presentation follows the same startup failure path as a missing renderer document, because the editor cannot access the document or respond to save requests without the bridge.

Window geometry is persisted with a short debounce, so moving or resizing the window does not perform a synchronous disk write for every event. The pending geometry is flushed when the window closes.

`Cmd+0` runs `handleWindowShortcut` in `index.ts`. When Tree is not focused, it surfaces the window as a second launch does. A focused full-screen window stays in place. For other focused windows, `nextWindowPlacement` in `window.ts` compares the actual bounds with the ordered `windowPlacements` and returns the next one. Main therefore keeps no placement counter, and a window moved by hand starts again at the first placement. A new placement is one more entry in that list. An entry with `compactSize` locks resizing and floats.

`sizeBeforeCompact` exists only while the window is compact. It holds the size to restore, prevents geometry saves and refuses Float on Top changes. The preference file keeps the user's choice, which main reads again on leaving. Main sends `tree:compact-window-changed`, and a new renderer document reads `tree:get-compact-window`. The renderer then removes the pin and disables its command. A placement change makes no disk write of its own, does no document work and retains constant state.

The hidden title bar has no window buttons (`setWindowButtonVisibility(false)` on macOS). macOS takes every press in a native drag region, so the location path is outside it and `window-drag.ts` moves the window from there. A press on the path leaves focus in the editor. The path is not selectable, because on macOS a secondary press selects the nearest word and would take the editor's caret. After 4px the drag sends `tree:drag-window` with `start`, then `move` for each pointer event. Main accepts only these two phases from the trusted renderer and reads the cursor itself, so the renderer supplies no coordinates. Each move is one native position change. Geometry saves stay debounced.

The always-on-top preference is stored as one validated boolean in `window-always-on-top.json` in the data directory (`createBooleanPreferenceStore` in `window-state.ts`). The toolbar pin and command panel toggle the live renderer preference through `BooleanPreference` in `editing-preferences.ts` before requesting the native change. A failure of the current request reads the actual window state and applies it only while that request's preference revision is current. The native Window > Float on Top item changes the setting in main and sends `tree:always-on-top-changed` to the renderer. Toggling it performs one small write and one native window update. It does no work on document editing or navigation paths and retains constant state per outstanding request. An installation without the preference file defaults to an unpinned window.

The Vim editing preference uses the same boolean preference store (`createBooleanPreferenceStore` in `window-state.ts`) in its own file, `vim-enabled.json`, beside the document data. It is user preference, not document state, so it is not part of `document.json`, the autosave policy, or the save-failure lock; a missing or malformed file reads as disabled. The renderer requests it through `tree:get-vim-enabled` before its first render, so the editor never draws a frame in the wrong editing mode, and writes it through `tree:set-vim-enabled`, whose main-process handler accepts only a boolean. The Edit > Vim Editing checkbox writes it in main and sends `tree:vim-enabled-changed` to the renderer. Toggling performs one small write and no document save, adds one boolean check per editor keydown, and retains no growing structure.

The desktop stores the note size in `note-size.json` in the profile data directory. The renderer reads it through `tree:get-note-size` alongside other startup preferences. The store and `tree:set-note-size` accept only whole pixel sizes in the range defined by PRODUCT.md §20.3. An unreadable preference uses the default. A failed write leaves the current size usable.

### 16.4 Renderer-Reported State and Events

`RendererState` in `src/electron/main/renderer-state.ts` holds what the current renderer reports through trusted IPC: the notes menu state, the enabled standard editing command IDs, whether a modal surface such as About is open, and whether the renderer blocks an app update. `index.ts` reads these values for the application menu and the update guards. A reported menu state that equals the stored one causes no menu rebuild. Main-frame navigation and renderer loss call `reset`, which returns all values to their initial state before the menu is rebuilt and a pending update or notes operation is cancelled; closing the window clears only the modal flag.

Standard editing publishes only changed availability lists through `setOutlineMenuState`. Main accepts a bounded list of distinct known IDs. It checks availability, Vim and modal state again before sending an `outlineCommand`. Navigation clears the list. The renderer revalidates the target on dispatch. The channel carries no note text or branch data.

Every event that `index.ts` sends to the main window goes through `RendererState`; the quit handshake in `bootstrap.ts` and replies to an IPC caller send separately. `send` requires a main window that is not destroyed. `sendToLoaded` also requires a loaded main frame. It carries the Search, standard editing and About commands, because a renderer that is still loading has no listener for them, and the main-process tests require those commands to be dropped then. The other events use `send`. Preference changes, update and notes progress need no loaded renderer, because a loading renderer reads the current values when it starts. The notes menu command and the update save request are gated instead by state that only a running renderer reports (`canExport`, `canImport`, and `canInstallUpdate`, which the update guard reads together with its loaded-window check), which `reset` clears on navigation. The update result falls back to the recovery path when it cannot be sent.

---

## 17. Process Boundaries

The application consists conceptually of:

```text id="2jpnm1"
Electron Main Process
        │
        │ IPC
        ▼
Renderer Process
        │
        ▼
React UI
        │
        ▼
Application
        │
        ▼
Domain
```

Electron-specific capabilities must cross the process boundary through explicit APIs rather than being accessed directly from arbitrary React components.

The renderer should not gain unrestricted access to Node.js or filesystem APIs.

Electron rejects a failed `ipcRenderer.invoke` with its own text around the main-process error: `Error invoking remote method '<channel>': Error: <reason>`. The preload calls every handler through one `invoke` helper in `src/electron/preload/index.ts`, which removes `Error invoking remote method '<channel>': ` and a following `Error: `, so a desktop request that fails with a plain `Error` rejects with the main-process message alone, and the renderer shows it as the reason of a save error or operation error. Another error class keeps its name, for example `SyntaxError: <reason>`. The channel is not part of the message, and there are no per-channel error codes. A rejection that is not an `Error` passes unchanged. contextBridge passes only the message to the renderer.

The shared bottom status bar renders operation messages independently of document changes. In standard desktop notes it overlays the viewport and collapses when empty. Its message producers stay mounted.

### 17.1 Image Recognition

Image recognition (PRODUCT.md §15.1) uses a Swift executable launched by Electron main through `execFile`, without a shell. The renderer sends only a validated attachment ID; main reads its local bytes and pipes them to the helper. Vision decoding and OCR run in that process, which returns bounded JSON text entries, including empty spacing markers. The application owns queueing and source-identity checks, and stores the result only as hidden attachment search text through the domain enrichment. No native API or filesystem dependency enters the domain. Main cancels work on renderer loss/reload and quit. The packaged helper lives in `Contents/Helpers`; development builds use `out/native`. See [ADR 0025](../decisions/0025-apple-vision-image-to-text.md).

`image-to-text-queue.ts` owns pending identities and an explicit idle/draining state with one active job. Job kinds distinguish automatic indexing and reindexing. Admission, permanent source invalidation, reindex owner transfer and nested shutdown suspension go through this owner; pending pruning never removes the active job. `EditorStore` owns native execution, metadata/history enrichment and saving, and their await and publication order.

Performance assessment (PRODUCT.md §22.1): the queue owner retains no image bytes or document snapshots and performs no writes or syncs. It traverses the document only to admit a reindex and to find the new owner of a reindex job whose node lost its image. Queue and store scale guards cover unique-image retention and sequential execution.
