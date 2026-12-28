# BeBoard Desktop (Windows 10 & 11)

BeBoard Desktop wraps the existing React/Vite web application inside **Electron 45.8.2** (packaged via **electron-builder 26.18.0**). All desktop source code, build configs, scripts, icons, tests, and generated outputs live strictly inside `app/`.

## 1. Architecture & Origins

- **Production renderer origin:** `app://beboard/` served by `protocol.handle('app', ...)` directly from `app.asar/dist/` (never `file://`).
  - Privileged scheme flags: `standard: true`, `secure: true`, `supportFetchAPI: true`, `corsEnabled: true` (registered before `app.whenReady()`).
  - Strict request validation (`app/electron/protocolResolver.ts`): GET/HEAD only, host `beboard` only, blocks `..`, encoded `%2e`, double-encoded traversal, `\`, `%5c`, drive letters, UNC paths, null bytes, and any path escaping `dist/`.
  - Serves `application/wasm` for `.wasm`, `application/octet-stream` for `.bcmap`/`.pfb`, adds `X-Content-Type-Options: nosniff` on all responses, and attaches CSP on HTML responses.
- **Development origin:** `http://localhost:<port>` passed via `VITE_DEV_SERVER_URL` from `app/scripts/electron-dev.mjs`. Ignored completely in packaged builds and rejected unless loopback `http:`.
- **Single instance:** `app.requestSingleInstanceLock()` ensures only one BeBoard instance owns IndexedDB/LevelDB files; a second launch restores and focuses the existing window.
- **Process isolation:** `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`, `devTools: !app.isPackaged`.

## 2. Security Policies & Documented Exceptions

- **Navigation & popups:** `will-navigate` and `will-redirect` block any origin other than the active app origin. `setWindowOpenHandler` denies every popup and forwards validated `https:` URLs (length `<= 2048`, no credentials, no control chars) to `shell.openExternal`. `will-attach-webview` is always blocked.
- **Permissions (deny-by-default):**
  - `setPermissionCheckHandler` & `setPermissionRequestHandler` allow **`fullscreen` only**, strictly for the main frame and allowed app origin (used by `Toolbar.tsx`'s `requestFullscreen()`).
  - Clipboard uses DOM `paste` events only — async `clipboard-read` is **denied**.
  - `setDevicePermissionHandler` always returns `false`.
- **Production CSP (`app://beboard/` HTML responses):**
  ```
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval' 'sha256-Ynt6nsRBs+Kak2GRCVMYhy+QX17WqXQOXM6h3AfFxr0=';
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:;
  font-src 'self' data:;
  connect-src 'self';
  worker-src 'self' blob:;
  object-src 'none';
  base-uri 'none';
  form-action 'none';
  frame-ancestors 'none'
  ```
  - **Documented CSP exception:** `'sha256-Ynt6nsRBs+Kak2GRCVMYhy+QX17WqXQOXM6h3AfFxr0='` in `script-src` allows ONLY the immutable inline theme-initialization `<script>` in `index.html` (avoiding `'unsafe-inline'`). If that inline script in `index.html` ever changes, update its hash in `app/electron/security.ts`.
  - `'wasm-unsafe-eval'` is required for PDF.js WASM decoders (`openjpeg.wasm`, etc.).
  - `blob:` is permitted in `img-src` and `worker-src` for local object URLs and the bundled PDF.js worker.
  - Dev mode does not attach CSP so Vite HMR works.
- **Electron Fuses (`app/config/electron-builder.yml`):**
  - `runAsNode: false`
  - `enableCookieEncryption: true`
  - `enableNodeOptionsEnvironmentVariable: false`
  - `enableNodeCliInspectArguments: false`
  - `onlyLoadAppFromAsar: true`
  - `grantFileProtocolExtraPrivileges: false`
- **IPC (`app/electron/shared/ipcChannels.ts`):**
  - `desktop:get-app-info` → `{ appVersion, platform, isPackaged }`
  - `desktop:open-external` → `{ url }` (HTTPS-only validation, rate-limited to 5 calls per 10 seconds)
  - Every handler validates `senderFrame`, `mainFrame`, main window match, and allowed origin.
  - Preload exposes ONE frozen object: `window.beboardDesktop = { isDesktop: true, platform, getAppInfo(), openExternal(url) }`.

## 3. NPM Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Web-only Vite dev server (unchanged) |
| `npm run build` | Web-only TypeScript check + Vite build (unchanged) |
| `npm run build:electron` | Bundles `app/dist-electron/{main,preload,smoke}.cjs` |
| `npm run electron:dev` | Builds Electron bundles, starts Vite via JS API, launches Electron against loopback dev URL |
| `npm run electron:start` | Builds Electron bundles and runs unpackaged `main.cjs` against `app://beboard/` (`dist/`) |
| `npm run electron:smoke` | Runs two-pass automated smoke test against `app://beboard/` using throwaway `app/temp/` userData |
| `npm run desktop:pack` | Builds web + Electron and packages unpacked Windows dir at `app/release/win-unpacked/` |
| `npm run desktop:dist` | Builds NSIS x64 installer artifact in `app/release/` (`--publish never`) — never run automatically |

## 4. Storage Behavior & Locations

- **Production userData:** `%APPDATA%\BeBoard` (never inside the install directory).
- **Development userData:** `%APPDATA%\BeBoard (Dev)` (kept completely separate from production).
- **Logs:** `%APPDATA%\BeBoard\logs\main.log` (rotated at ~1 MB with one backup `main.1.log`; zero telemetry or personal case data).
- **Browser vs Desktop separation:** Data created in a web browser (any origin) does **not** automatically appear in BeBoard Desktop, and Dev (`http://localhost:*`) and Production (`app://beboard/`) origins store separate data. Move cases between browser and desktop using `.beboard` export and import.
- **Uninstall safety:** `deleteAppDataOnUninstall: false` in `app/config/electron-builder.yml` guarantees uninstalling never removes a user's cases.

## 5. Limitations (Task 01)

- **Unsigned Windows build:** SmartScreen may warn on first run until a code-signing certificate is configured in a future release task.
- **No auto-update:** Automatic update checks and update notices are out of scope for Task 01.
- **No SQLite / native filesystem workspace yet:** Storage remains Chromium `localStorage` + IndexedDB under the stable `app://beboard/` origin.

## 6. Troubleshooting

- **WebGL / GPU crash:** If a user's GPU driver fails to create a WebGL2 context, BeBoard shows a fallback notice pointing to `%APPDATA%\BeBoard\logs\main.log`. As a troubleshooting aid only, launching with `BEBOARD_DISABLE_GPU=1` calls `app.disableHardwareAcceleration()` before `app.whenReady()` (off by default).
- **Shell `ELECTRON_RUN_AS_NODE=1`:** Some IDE/agent terminals set `ELECTRON_RUN_AS_NODE=1`, which makes `electron.exe` run as plain Node.js. `app/scripts/electron-dev.mjs` and `app/scripts/run-smoke.mjs` automatically strip it before spawning Electron.
- **`winCodeSign` symlink error during packaging:** If `electron-builder` ever reports a symlink/privilege failure while extracting `winCodeSign` on Windows, enable **Windows Developer Mode** (or run the build from an elevated shell). Do **not** set `signAndEditExecutable: false`, as that drops the embedded `.exe` icon.

## 7. Future Plan: Native Filesystem Storage

A later desktop task can introduce an IPC-backed `ProjectFileStore` behind the existing `workspaceStorage.ts` / `projectFormat.ts` interfaces:
- Store each case as a real directory or `.beboard` file under a user-chosen folder (e.g., `Documents\BeBoard Cases\`).
- Keep atomic write-temp-then-rename saves, optional file-association open (`beboard://` / `.beboard` double-click), and OS native Open/Save dialogs.
- Use Electron `utilityProcess` (since `runAsNode` fuse is disabled) if a background SQLite index is added later.
