# Colors and Appearance

### 8.11 Colors and Appearance

#### 8.11.1 Color Ownership and Palettes

The renderer stylesheets `src/renderer/styles.css` and its imported `gray.css` own every color value as a CSS custom property declared once under `:root` and overridden for the dark appearance in the single `@media (prefers-color-scheme: dark)` `:root` block; Gray and White share Dayfox overrides in `gray.css` and each declares its own `--color-background`; rules reference the properties through `var()`, and no color literal appears outside a custom-property declaration. `src/renderer/desktop-workspace.css`, which the renderer entry imports, declares the desktop workspace properties the same way under `:root[data-desktop]`, with its own dark override block.

One `--highlight-background`/`--highlight-foreground` pair per appearance is shared by the whole-node Visual selection, character `::selection`, deliberate Normal-mode text selections, selected hyperlinks, and the character and whole-node Visual badges. The other mode badges use their own palette rules (PRODUCT.md §20.5). A Normal-mode selection wider than the one-character block caret is a deliberate selection; `use-node-input-bindings.ts` marks the input with `node-input-text-selected` on `selectionchange` so it takes the highlight pair while the block caret keeps the ink pair.

Values that do not adapt to the dark appearance are declared once without an override. The dark palette is adapted from the Zenburn Emacs port (`zenburn-emacs`, see PRODUCT.md §20.5). Tree rows and the editable current-parent heading expose absolute document depth as `data-color-depth`; zero-specificity dark appearance rules apply the depth palette without changing relative indentation (`data-depth` and `--row-depth`). `App.tsx` derives the heading depth and list color offset from the location path; `NodeList.tsx` adds that offset to each row's relative depth. The light palette is original (see PRODUCT.md §20.5). Its dot grid is a `radial-gradient` on `.scroll-viewport` painted with `--color-grid-dot`, which the dark block and the desktop stylesheet set to `transparent`, so the desktop window draws no grid; `appearanceBackgroundColor` in `src/shared/appearance.ts` mirrors each palette's `--color-background` for the native window (§8.11.4). The committed Playwright screenshot baselines are the pixel oracle for these styles.

The color-ownership guard inspects the shared, desktop and Dayfox stylesheets and rejects literal named/system colors as well as hex and color-function values outside custom properties. `transparent`, `currentColor` and CSS inheritance/reset keywords are valid references.

#### 8.11.2 Semantic Presentation

Semantic presentation belongs to shared renderer rules, not individual palettes. Theme styles override semantic CSS custom properties; they must not fork completion or search-match rules by surface. Global Search uses `.node-search-match` for result matches; `desktop-workspace.css` draws them with the `--workspace-match` fill and the `--workspace-match-ink` text color, without an underline. `appearanceCommands` in `command-registry.ts` supplies the appearance command list and its value type. Product semantics and any explicit palette exceptions are owned by PRODUCT.md §20.5.

#### 8.11.3 Desktop Appearance Preference

The desktop appearance choice is persisted by the main process. The View > Appearance menu (`application-menu.ts`) and validated appearance IPC share the same service, which saves it with `createAppearancePreferenceStore` (`window-state.ts`, file `appearance.json` beside the document data; a missing or unknown value reads as `system`) and sets `nativeTheme.themeSource` (`gray` and `white` map to `light`). The main process caches the selected value, so theme notifications require no disk reads. This drives both the renderer's `prefers-color-scheme` block and the `nativeTheme` `updated` event that `followWindowAppearance` listens to. At startup the saved value is applied before the window is created, and `system` leaves `themeSource` untouched. Appearance changes notify the renderer through the preload API (§7.2.1). The renderer sets `data-appearance` and the CSS color scheme together before mounting the editor. The desktop HTML does not declare a color-scheme meta tag, which would let Chromium paint its generic dark canvas before Tree's styles apply. The native window owns the initial surface, including during renderer reload; the desktop document surface stays transparent while the appearance read is pending.

Performance assessment (PRODUCT.md §22.1): every appearance choice, including Gray and White, uses the same preference write and the same startup IPC read. An appearance change performs one preference write and no sync. Theme changes perform no document traversal, do no work on typing or navigation paths, and keep constant-size preference state.

The desktop renderer starts one bundled-font request in parallel with its startup reads. The first React mount waits for that font request to settle, while the native window keeps its appearance color. Failure does not block the mount. This adds no document work, IPC, writes, syncs, or recurring input-path cost. It moves the existing font read before the first visible editor frame.

#### 8.11.4 Native Window Surface

The document background is the exception to renderer color ownership: `appearanceBackgroundColor` in `src/shared/appearance.ts` repeats each palette's `--color-background` value for the native window surface, which the stylesheets do not paint. `src/electron/main/window.ts` uses it for Electron's `backgroundColor` at construction, follows `nativeTheme` updates with `setBackgroundColor`, and removes the listener on `closed`. The real-Electron appearance tests compare the native surface with the renderer in all appearances to prevent these values drifting.

#### 8.11.5 Startup Reads of Vim and Float on Top

The desktop renderer subscribes to Vim, Float on Top and compact-window (§16.3) changes before reading their initial values. Each preference retains its latest value and revision across the first React render. A newer native or local choice invalidates the outstanding read. The Vim read uses the startup wait (§16.3). The pin and compact-window reads are independent of that wait. Each preference uses one subscription and its IPC read, with no writes or document traversal of its own.
