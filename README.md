<div align="center">

  <img src="public/branding/beboard-logo-full.png" alt="BeBoard logo" width="180" />

  <h1>BeBoard</h1>

  <p><strong>Your Ideas. Your Evidence. One Board.</strong></p>

  <p>
    An interactive 3D investigation and planning workspace for organizing notes, photos,
    PDF documents, drawings, shapes, arrows, and connecting strings across a physical-feeling
    chalkboard or white magnetic board.
  </p>

  <p>
    <a href="https://github.com/navyaXdev/BeBoard/stargazers"><img src="https://img.shields.io/github/stars/navyaXdev/BeBoard?style=flat-square&color=1E5440" alt="GitHub Stars" /></a>
    <a href="https://github.com/navyaXdev/BeBoard/network/members"><img src="https://img.shields.io/github/forks/navyaXdev/BeBoard?style=flat-square&color=1E5440" alt="GitHub Forks" /></a>
    <a href="https://github.com/navyaXdev/BeBoard/issues"><img src="https://img.shields.io/github/issues/navyaXdev/BeBoard?style=flat-square&color=8A6F4D" alt="GitHub Issues" /></a>
    <img src="https://img.shields.io/badge/version-0.1.0-1E5440?style=flat-square" alt="Version 0.1.0" />
  </p>

  <p>
    <img src="https://img.shields.io/badge/React-19-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Three.js-R3F-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js and React Three Fiber" />
    <img src="https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron 45" />
    <img src="https://img.shields.io/badge/Vitest-5-6E9F18?style=flat-square&logo=vitest&logoColor=white" alt="Vitest 5" />
  </p>

  <p>
    <a href="#what-is-beboard">Overview</a> ·
    <a href="#key-features">Features</a> ·
    <a href="#getting-started">Getting Started</a> ·
    <a href="#desktop-application-windows">Desktop App</a> ·
    <a href="#project-file-format-beboard">.beboard Format</a> ·
    <a href="#roadmap">Roadmap</a>
  </p>

</div>

---

## Application Preview

<div align="center">
  <img src="docs/assets/cases-home.png" alt="BeBoard Case Management Homepage" width="900" />
  <br />
  <sub><em>BeBoard Case Management Homepage — captured directly from the running BeBoard Desktop build.</em></sub>
</div>

> **Note:** Additional screenshots of the live 3D board, pinned PDF stacks, drawings, and Dark UI theme are not yet checked into the repository and can be added to `docs/assets/` after capture.

---

## What is BeBoard?

**BeBoard** turns flat digital planning into a spatial, tactile 3D board. Instead of scattering research across folders, tabs, and disconnected note apps, you manage each investigation or project as an independent case workspace with its own board, media, annotations, and layout.

Everything works locally—whether you run BeBoard in a desktop/tablet browser or inside the Windows Electron desktop application—and projects export cleanly as portable `.beboard` archives.

- **Local-first by design:** No mandatory cloud account or external network dependency is required to create, edit, or save projects.
- **Physical clarity:** Pinned items keep fixed world coordinates when you resize the board, and textures tile without stretching.
- **Independent themes & surfaces:** Switch between **Light** and **Dark** UI themes without changing a case's **Green Chalkboard** or **White Magnetic Board** surface.

---

## Key Features

### Core Workspace (Browser & Desktop)

- **Case Management Homepage:** Create, rename, search, filter (`All`, `Recent`, `Favorites`, `Archived`), duplicate, delete, import, and export independent case workspaces.
- **Interactive 3D Board & Room:** Enclosed 3D detective room environment with a resizable board (`8×5` up to `60×40` world units), bevelled wooden frame, grid toggle, and 6 camera presets (`Front`, `Angled`, `Top-Down`, `Left`, `Right`, `Close-Up`) with `Pan`, `Orbit`, and `Locked` mouse modes.
- **Two Board Surfaces:** **Green Chalkboard** and **White Magnetic Board**, sharing one coordinate system and persistence model.
- **Material-Aware Freehand Drawing:** Board-matched shaders render **Chalk / Soft Chalk** on the chalkboard and **Fine Marker / Broad Marker** on the whiteboard, with a swept-capsule partial eraser and customizable material settings.
- **Sticky Notes:** Rich-text notes with color runs, bullets, numbered lists, interactive 3D checkboxes, auto-fit typography, WYSIWYG editor, zoom-to-note (`Z`), and a read-only viewer.
- **Pinned Photos:** Drag-and-drop, file picker, or clipboard paste with header-byte validation, EXIF-stripping WebP/JPEG processing, captions, push-pins, and zoomable read-only viewer.
- **Pinned PDF Document Stacks:** Fully local `pdfjs-dist` rendering (zero CDN fetches), lazy page picker, range selection, 3D page-turning animation, and a diagonal-fold single-page read-only viewer.
- **Shapes, Arrows & Text Boxes:** 20 built-in geometric vector shapes, sanitized custom SVG uploads, 7 arrow creation modes with branching and magnetic boundary snapping, and transparent board text boxes with rich styling and checklists.
- **Connecting Ropes:** Pin-to-pin string connections (6 colors, 3 thicknesses, slack/taut modes, paper tag labels) with automatic cascade cleanup when connected items are deleted.
- **Layers, Multi-Selection & History:** Shared cross-object Layers Panel with drag-and-drop reordering, multi-selection, group/ungroup operations, and Undo/Redo history.
- **Light & Dark UI Themes:** Complete aged-manila Light theme and matching Dark theme, independent of board surface type.
- **Portable `.beboard` Archives:** Export and import complete case workspaces including board state, drawings, annotations, images, and PDF documents.
- **Responsive Device Policy:** Built for desktop, laptop, and tablet devices; unsupported phones receive a dedicated restriction screen without downloading the 3D workspace bundle.

### Desktop-Only Features (Windows Electron)

| Capability | Details |
| --- | --- |
| **Native `.beboard` Storage** | Open, save, save as, import, and export directly via native Windows dialogs (`app/electron/storage/`). |
| **Atomic Saves & Backups** | Temp-file + `fsync` + rename writes with a per-path write mutex and up to **5** rolling valid backups per project. |
| **Debounced Autosave** | Automatically saves edits on bound `.beboard` files and flushes pending work when returning home or closing. |
| **Recent Desktop Files** | Tracks up to 25 recent project paths with live availability checks and safe metadata-only removal. |
| **Native Windows Menu & Shortcuts** | `File`, `Edit`, `View`, `Window`, and `Help` menus with Windows accelerators (`Ctrl+N`, `Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+I`, `Ctrl+E`, `F11`, `Ctrl+±/0`, etc.). |
| **Window Management** | Persists size, position, and maximized state safely across displays, plus unsaved-changes close confirmation. |
| **Built-In Desktop Dialogs** | **About BeBoard**, **Release Notes**, **Desktop Quick Reference**, and **Software Updates** dialogs. |
| **Security Hardening** | Isolated `app://beboard/` origin, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, SHA-256 CSP, approved-path IPC allowlist, and Electron fuses. |

---

## Who Is BeBoard For?

- **Investigators & Analysts:** Connect clues, notes, photos, and PDF evidence with strings, arrows, and labeled regions.
- **Researchers & Writers:** Spread source documents, excerpts, and outlines across one spatial board instead of juggling folders.
- **Students & Educators:** Diagram topics, sketch directly on a chalkboard or whiteboard, and organize lecture PDFs visually.
- **Developers & Architects:** Sketch system flows, annotate components, and maintain isolated architecture boards per project.
- **Project Planners:** Group milestones, checklists, references, and visual notes inside portable local project files.

---

## Technology Stack

Verified directly against [`package.json`](package.json):

| Layer | Packages |
| --- | --- |
| **UI & Framework** | React `19.3.1`, React DOM `19.3.1`, TypeScript `7.0.2`, Vite `8.4.3`, Tailwind CSS `4.3.5` |
| **3D & Graphics** | Three.js `0.187.0`, `@react-three/fiber` `9.8.2`, `@react-three/drei` `10.7.9` |
| **State Management** | Zustand `5.1.0` |
| **Documents** | `pdfjs-dist` `6.5.438` (bundled local worker, offline assets) |
| **Icons & Fonts** | `lucide-react` `1.91.0`, `@fontsource/{barlow-condensed,caveat,ibm-plex-mono,oswald,permanent-marker}` |
| **Desktop & Updates** | Electron `45.8.2`, `electron-builder` `26.18.0`, `electron-updater` `6.8.11` |
| **Testing** | Vitest `5.1.2` |

---

## Getting Started

### Prerequisites

- **Node.js** `22+` (development verified on Node `26.x`)
- **npm**
- **Windows 10 / 11 (x64)** for Electron desktop packaging and NSIS installer builds
- A **WebGL2-capable** browser or GPU driver

### Clone & Install

```bash
git clone https://github.com/navyaXdev/BeBoard.git
cd BeBoard
npm install
```

### Run Web Development Server

```bash
npm run dev
```

### Run Windows Desktop (Development Mode)

```bash
npm run electron:dev
```

### Production Build & Preview (Web)

```bash
npm run build
npm run preview
```

---

## Desktop Application (Windows)

BeBoard Desktop lives cleanly isolated inside [`app/`](app/) and wraps the existing React/Vite application inside **Electron 45.8.2** with **NSIS** packaging.

- **Security Model:** Serves production assets from `app.asar` over a custom `app://beboard/` scheme (never `file://`), enforces strict IPC sender validation, exposes a single frozen `window.beboardDesktop` bridge (no `ipcRenderer`, `autoUpdater`, or arbitrary filesystem access), and blocks unsafe URLs and permissions by default.
- **Release & Update Integration:** Configured for GitHub Releases (`navyaXdev/BeBoard`, stable channel, `autoDownload: false`, `autoInstallOnAppQuit: false`, `verifyUpdateCodeSignature: true`). Remote release notes are sanitized as plain text.
- **Pre-Release Status:** No public GitHub Release installer has been published yet. Windows Authenticode code signing, isolated manual VM install/upgrade/uninstall QA, and live auto-update verification against a published release are **pending**.

### Local Desktop Build Commands

```bash
npm run build:electron            # Bundle main, preload, and smoke scripts
npm run electron:start            # Launch unpackaged Electron against dist/
npm run electron:smoke            # Run two-pass headless Electron smoke test
npm run desktop:validate          # Run release preflight checks
npm run desktop:pack              # Build unpacked Windows x64 directory (--publish never)
npm run desktop:dist              # Build NSIS installer, blockmap & latest.yml (--publish never)
npm run desktop:verify-artifacts  # Validate generated installer, SHA-512 & app.asar
```

---

## Project File Format (`.beboard`)

BeBoard uses a self-contained **`.beboard` v1 ZIP archive** shared identically between the browser and desktop versions:

```text
example-case.beboard
├── manifest.json            # Format ID, schemaVersion (1), projectId, caseName, timestamps, asset list
├── project/
│   ├── case.json            # Case metadata
│   ├── board.json           # Board bounds, surface type, camera preset
│   ├── drawings.json        # Freehand strokes & drawing preferences
│   ├── annotations.json     # Notes, photos, documents, ropes, text boxes, shapes, arrows, groups
│   └── materials.json       # Custom chalk / dry-erase marker material settings
└── assets/
    ├── images/              # Embedded photo blobs
    ├── documents/           # Embedded PDF blobs
    └── thumbnails/          # Cached PDF thumbnails
```

### Integrity & Safety

- Validates ZIP structure, CRC-32 checksums, entry count limits, single-file and total uncompressed byte caps (including actual inflated byte tracking), duplicate entry paths, encrypted entries, multi-disk archives, and path traversal / Unix symlink entries.
- **Browser-to-Desktop Migration:** Browser storage and Desktop storage (`%APPDATA%\BeBoard`) are intentionally separate. Export a case as `.beboard` in your browser, then open or import it in BeBoard Desktop.

---

## Project Structure

```text
BeBoard/
├── src/                        # Shared React 19 + Three.js application
│   ├── components/
│   │   ├── board/              # 3D board, layers, frame, lighting, camera rig
│   │   ├── cases/              # Case management homepage, dialogs & active case bar
│   │   ├── environment/        # Enclosed 3D detective room & camera limits
│   │   └── ui/                 # Toolbars, inspectors, editors, dialogs & viewers
│   ├── store/                  # 21 Zustand stores (board, items, history, themes, cases)
│   ├── types/                  # TypeScript models for all layers & .beboard format
│   └── utils/                  # Geometry, shaders, PDF/image loaders, archive & bridge helpers
├── public/                     # Static branding assets & favicon
├── app/                        # Isolated Windows Electron desktop workspace
│   ├── electron/               # Main process, preload, menu, security, protocol, updater
│   │   ├── shared/             # Typed IPC channels, version/release metadata, shortcuts
│   │   └── storage/            # Atomic .beboard I/O, validator, backups, recents, IPC
│   ├── renderer/               # Desktop dialogs (About, Updates, Release Notes, Docs, ErrorBoundary)
│   ├── config/                 # Electron Vite, TypeScript, builder & CI workflow template
│   ├── scripts/                # Build, dev, smoke, icon, preflight & artifact validation scripts
│   ├── assets/icons/           # Multi-resolution icon.ico & 512×512 icon.png
│   ├── tests/                  # Desktop security, storage, autosave, updater & pipeline tests
│   └── docs/                   # Desktop architecture documentation (desktop.md)
├── docs/assets/                # Tracked README preview screenshots
├── index.html                  # App entry HTML & theme-init script
├── package.json                # Dependencies & scripts (version 0.1.0)
├── vite.config.ts              # Vite config + local offline pdfjs-dist asset plugin
└── vitest.config.ts            # Vitest config (src/ and app/tests/)
```

---

## Development & Testing

```bash
npx tsc -b --pretty false   # Type-check app, node, and electron TS configs
npx vitest run              # Run automated test suite
npm run build               # Verify TypeScript + Vite production build
npm run build:electron      # Bundle Electron main, preload & smoke outputs
npm run electron:smoke      # Automated two-pass Electron runtime & security check
```

Latest verified test run: **61 test files, 411 tests passing** (Vitest `5.1.2`).

---

## Roadmap

### Implemented
- Interactive 3D board with Green Chalkboard and White Magnetic Board surfaces
- Enclosed 3D detective room environment and Light/Dark UI themes
- Freehand chalk/marker rendering, partial eraser, and customizable material settings
- Sticky notes, pinned photos, pinned PDF document stacks, and connecting ropes
- 20 geometric shapes, custom SVG upload, 7 arrow modes, magnetic snapping, and text boxes
- Layers Panel, multi-selection, group/ungroup, and global Undo/Redo
- Independent case workspaces and portable `.beboard` v1 ZIP import/export
- Windows Electron foundation, native `.beboard` storage, rolling backups, native menus, window state persistence, and security hardening
- GitHub Releases `electron-updater` integration (provider configured, user-controlled flow) and NSIS build/validation pipeline

### In Progress / Pending Release Verification
- Windows EV/OV Authenticode code signing (`WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`)
- Manual isolated Windows VM install, upgrade, and uninstall QA
- First public GitHub Release (`v0.1.0`) and live auto-update verification against a published higher release
- Additional 3D board screenshots for README preview

### Planned
- Cloud synchronization and user authentication
- Multi-user sharing and real-time collaboration
- Expanded documentation and licensing definition

---

## Contributing

Contributions are welcome once project licensing is finalized. In the meantime, standard workflow applies:

1. Fork the repository.
2. Create a feature branch (`git checkout -b feat/your-change`).
3. Make focused changes following existing architecture and conventions.
4. Run `npx tsc -b --pretty false`, `npx vitest run`, and `npm run build` (plus `npm run electron:smoke` for desktop changes).
5. Open a pull request describing what changed and how you verified it.

---

## License

No `LICENSE` file is currently present in this repository. All rights remain with the repository author until an explicit license is added.

---

## Acknowledgements

Built with [React](https://react.dev/), [Three.js](https://threejs.org/), [React Three Fiber](https://r3f.docs.pmnd.rs/), [Drei](https://drei.docs.pmnd.rs/), [Zustand](https://zustand-demo.pmnd.rs/), [PDF.js](https://mozilla.github.io/pdf.js/), [Electron](https://www.electronjs.org/), [electron-builder](https://www.electron.build/), [Tailwind CSS](https://tailwindcss.com/), [Vite](https://vite.dev/), and [Vitest](https://vitest.dev/).

---

<div align="center">
  <img src="public/branding/beboard-logo-small.png" alt="BeBoard" width="64" />
  <br />
  <strong>BeBoard</strong> — <em>Your Ideas. Your Evidence. One Board.</em>
  <br />
  <a href="https://github.com/navyaXdev/BeBoard">github.com/navyaXdev/BeBoard</a>
</div>
