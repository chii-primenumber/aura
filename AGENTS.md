# Aura Project Guidelines (AGENTS.md)

Rules and engineering conventions for all AI coding agents working in this repository.

## Product Identity
- **App name**: **Aura** (desktop folders, file cabinets, and mobile-style desktop widgets on a unified grid).
- **Executable**: `Aura.exe` (single executable; `shell/menu.cpp` and `HKCU\...\Run\Aura` all point directly to `Aura.exe`).
- **Icon**: Warm coral-rose Akane squircle with 3 asymmetric frosted-white bento tiles (`src-tauri/icons/icon.ico` + `create_tray_rgba_icon()` in `src-tauri/src/main.rs`). Always keep `println!("cargo:rerun-if-changed=icons/icon.ico");` in `src-tauri/build.rs`.

## UI & Copy Discipline (Mandatory)
1. **No redundant micro-copy / explanatory subtitles**:
   - Do **not** add filler subtitles, marketing taglines, or redundant explanatory small text beneath dialog titles, section headings, or controls (e.g., no `"Material You · 动态壁纸配色"`, no `"选择桌面图标或浏览本地应用与文件"`).
   - Titles, icons, and labels must be self-explanatory and crisp. Only show secondary text when it conveys dynamic, genuinely useful state (such as a live counter, error message, or shortcut key).
2. **Material Design 3 + Dynamic Wallpaper Color**:
   - All chrome (Settings, Context Menu, Pickers, Dialogs, Snackbars) uses **Google Material Design 3** tokens (`--md-sys-color-*`) generated dynamically from the active monitor's wallpaper via `src/utils/md3Theme.ts`.
3. **Desktop Surface & Visual Fidelity**:
   - Desktop folder cards have **no** outer CSS `box-shadow` (would be hard-clipped by Win32 `SetWindowRgn`). Keep lighting inside the surface via inset rims/highlights.
   - Do **not** put `backdrop-filter` on fullscreen modal scrims (`.md3-scrim`), because inside a transparent WebView2 window it blurs our own desktop cards and creates a gray halo.
   - Large folder bottom-right 2×2 mini clusters have **no** background box behind the 4 mini icons; align them flush with the large icon size (HyperOS style).
   - Support full transparency down to `0%` opacity and `0px` blur, plus a zero-refraction `clear` (`纯透`) material.
4. **No Raw Chromium / WebView2 Native Pickers or Unstyled Form Popups (Mandatory)**:
   - **Never** use raw browser `<input type="date">`, `<input type="time">`, `<input type="datetime-local">`, `<input type="month">`, or `<input type="week">`. WebView2 renders sharp, white, unstyled Chromium popups that clash with Aura's Material 3 and glass surfaces.
   - Always use Aura's custom material-aware popover pickers (`src/components/PlannerDatePicker.tsx`, `src/components/PlannerTimePicker.tsx`, or new siblings following the same pattern):
     - Portal popovers to `document.body` with `data-planner-popover`, `data-dark`, and `data-material` (`liquid` / `clear` / `frost` / `google` / `aurora` / `ceramic`) so Escape handling, viewport flip/clamping, and material tokens all match.
     - Use `.p-date-popover` / `--dp-*` tokens (or `--md-sys-color-*` tokens) with `tabular-nums`, rounded MD3 silhouettes, and click-outside + `Escape` dismissal.
   - **Never** expose default Chromium scrollbars (`overflow: auto` without custom chrome). Always use `<ScrollArea>` / `<HorizontalScrollArea>`, keep fixed headers/close buttons **outside** `<ScrollArea>`, and reserve right-side gutter padding so floating scroll tracks never overlap close buttons or trailing action controls.
   - **Calendar & Week Start Consistency**: Never hardcode Monday-first weekday arrays or `idx >= 5` weekend checks. Always derive headers, weekend flags, and leading day offsets from `settings.weekStartsOn` (`'monday' | 'sunday'`) via `getWeekdayHeaders` and `getWeekStartOffset` in `src/utils/planner.ts`.
   - Avoid unstyled native OS/Chromium inputs in new UI (prefer MD3 switches, segmented pills, `data-aura-tip` tooltips, and custom popovers over raw browser chrome).

## Windows / Win32 Engineering Invariants
1. **Desktop Z-order**:
   - Dragging a desktop card uses `set_drag_active` (expands hit region only; NEVER calls `bring_top` or `set_focus`).
   - `win32.rs` enforces `KEEP_BOTTOM` via `WM_MOUSEACTIVATE -> MA_NOACTIVATE` and `WM_WINDOWPOSCHANGING -> HWND_BOTTOM` whenever pinned to desktop with no modal open.
2. **Modal Exit Region Timing**:
   - All animated modals (`SettingsModal`, `ContextMenu`, `DesktopPickerModal`, `ExpandedFolderOverlay`, `ExpandedWeatherOverlay`, `WidgetGalleryModal`, rename dialog) must use `useModalPresence` (with synchronous `justClosed` + `onExitComplete` + 2-rAF flush) so `SetWindowRgn` never shrinks while a scrim is still fading out.
3. **Per-Monitor Wallpaper**:
   - Always resolve the active monitor's wallpaper and fit position via `IDesktopWallpaper` (`win32::get_monitor_wallpaper`), never only the global `HKCU\Control Panel\Desktop\WallPaper` registry value.
4. **Normal Integrity & Single-Instance IPC**:
   - Always launch `Aura.exe` at normal user (medium) integrity (e.g. via `explorer.exe`), never elevated, so Explorer context menus and OLE drag-and-drop are not blocked by UIPI.
   - Keep `ProgrammaticAccessOnly` on the legacy HKCU shell key when the Win11 MSIX `AuraFolders.DesktopMenu` package is installed to prevent duplicate classic context menu entries.
5. **Explorer Reveal**:
   - Use `SHOpenFolderAndSelectItems` (with `.lnk` target resolution) rather than `Command::arg("/select,...")` so Explorer never falls back to Documents.

## Incremental Build, Frontend HMR & Cache Reuse (Mandatory)
Always prefer incremental compilation, frontend hot module replacement (HMR), and warm build caches over full rebuilds, full bundling, or installer packaging:

1. **Frontend HMR First (Avoid Repeated Full Builds)**:
   - When iterating on `src/` UI, layout, or animation changes, use Vite's dev server with HMR (`npx vite --port 5189 --strictPort` with `/?preview=...`, or `npm run tauri:dev` when native IPC is required) instead of running `npm run build` + `cargo build --release` after every edit.
   - Only run `npm run build` and relink `Aura.exe` once verification is complete and you are ready to deploy.
2. **Preserve & Reuse Rust Incremental Caches**:
   - Keep `[profile.release]` in `src-tauri/Cargo.toml` configured for incremental builds (`incremental = true`, `lto = false`, `codegen-units = 16`, `opt-level = "s"`, `strip = true`). Do **not** switch back to fat `lto = true` / `codegen-units = 1` for routine development.
   - Do **not** run `cargo clean`, delete `src-tauri/target/`, or churn compiler/profile flags that invalidate cached crates.
   - During Rust edits, iterate with fast `cargo check` and targeted `cargo test <module>` first; only run incremental `cargo build --release` when deploying.
3. **Minimal-Scope Builds & No Unnecessary Bundling/Installation**:
   - For Rust-only edits (no `src/` changes and `dist/` already current), skip `npm run build` and run only incremental `cargo build --release`.
   - Never run full Tauri bundle/installer builds (`tauri build`, MSI/NSIS/MSIX installers) unless the user explicitly requests an installer package. Deploy directly by copying the incrementally built `src-tauri/target/release/aura-folders.exe` to `Aura.exe`.

## Non-Intrusive Testing & Verification Workflow
When the user is actively using the desktop (e.g., watching video or working in another app), do **not** hijack the mouse/keyboard, steal focus, or prematurely restart the live `Aura.exe`. Use the following isolated workflow:

1. **Background Incremental Builds & Targeted Tests**:
   - Run targeted tests (`npm test`, `cd src-tauri && cargo check` / `cargo test <filter>`) and incremental `cargo build --release` freely in the background; Cargo writes to `src-tauri/target/release/aura-folders.exe` without touching the running root `Aura.exe`.
2. **Isolated Browser Visual & Animation QA (`?preview` Bridge + HMR)**:
   - Prefer Vite dev server with HMR (`npx vite --port 5189 --strictPort`) — or `npx vite preview --port 5189 --strictPort` only when explicitly verifying a built `dist/` bundle — and inspect `http://localhost:5189/?preview=weather` (supports `&mode=bubble`; defaults to `hyperos`) inside an isolated webview/headless browser (e.g., the `browser` subagent) instead of desktop GUI automation.
   - `installBrowserPreviewBridge` in `src/bridge/tauriBridge.ts` enables an in-memory mock `window.aura` bridge strictly when `!isTauri()` and `?preview` is present in the URL (zero impact on the packaged Tauri binary). Tauri-only listeners in `src/App.tsx` and `onNativeFileDrop` are guarded outside Tauri. Extend this preview bridge when adding new widgets or modals so they stay testable in isolation.
   - Always stop the temporary Vite dev/preview server once verification finishes.
   - **Caveat**: Browser preview uses `wallpaper.url = null`, so `<WallpaperGlass />` renders without a real wallpaper image (underlying sibling cards can appear through transparent bubbles in preview, whereas desktop `Aura.exe` composites the real monitor wallpaper).
3. **Non-Intrusive Live Process & Win32 Checks**:
   - Verify live state read-only via `Get-Process -Name Aura`, `%APPDATA%\Aura\state.json`, and Win32 `EnumWindows` (`IsWindowVisible`, `WS_EX_TOPMOST`, `GetWindowRect`) without changing window focus or taking full-desktop screenshots while the user is active.
4. **Direct `Aura.exe` Deployment**:
   - Once incremental builds and isolated QA pass, deploy directly without waiting for user confirmation (restarting `Aura.exe` in the background does not disturb foreground apps).
   - Deploy by stopping `Aura`, copying `src-tauri/target/release/aura-folders.exe` to `Aura.exe`, and launching at normal user (medium) integrity via `Start-Process explorer.exe -ArgumentList 'E:\AuraFolders\Aura.exe'`.
