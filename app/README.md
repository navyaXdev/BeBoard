# BeBoard Desktop (`app/`)

This directory is the dedicated workspace for **BeBoard Desktop** (Electron for Windows 10 & 11).

All desktop-specific source code, build configs, packaging metadata, scripts, icons, tests, docs, and generated outputs live here. The existing React/Vite web application in `src/` and `public/` remains untouched and independently runnable via `npm run dev` / `npm run build`.

## Structure

- `electron/` — Main process, sandboxed preload, custom `app://beboard/` protocol resolver, security policies, rotating logger, IPC shared constants/factory, and unpackaged smoke runner.
- `scripts/` — `build-electron.mjs`, `electron-dev.mjs`, `generate-icon.py`.
- `config/` — `tsconfig.electron.json`, `vite.electron.config.ts`, `electron-builder.yml`.
- `assets/icons/` — Multi-resolution Windows `icon.ico` and `512×512` `icon.png`.
- `tests/electron/` — Vitest unit tests for pure desktop security and protocol modules.
- `docs/desktop.md` — Architecture, security model, storage locations, troubleshooting, and future native filesystem plan.
- `dist-electron/` *(generated, gitignored)* — Bundled CommonJS Electron outputs (`main.cjs`, `preload.cjs`, `smoke.cjs`).
- `release/` *(generated, gitignored)* — Packaged Windows binaries and NSIS installer artifacts.
- `temp/` *(generated, gitignored)* — Throwaway smoke-test userData, screenshots, and QA notes.
