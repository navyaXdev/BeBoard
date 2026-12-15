---
name: beboard-documents
description: Use for any work on PDF documents, PDF upload/drop, page selection, document stacks on the board, page flipping, or the future 3D document drawer in BeBoard.
---

# BeBoard PDF Documents Guide

## Before Touching `pdfjs-dist` Code
- **Read the installed type definitions first:** Always check `node_modules/pdfjs-dist/types/src/` and `node_modules/pdfjs-dist/package.json` before calling any PDF.js API. Never write PDF.js options from memory.
- Current installed version (`6.5.438`): `isEvalSupported` was removed in v6.x and does NOT exist on `DocumentInitParameters`.

## Worker, Security & Asset Serving
- **Worker:** Bundled locally via Vite using `import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'` assigned to `GlobalWorkerOptions.workerSrc`.
- **Static assets (`vite.config.ts`):** Serve ONLY the fixed allowlist of `pdfjs-dist` folders (`cmaps`, `standard_fonts`, `wasm`, `iccs`) scanned at plugin setup via an explicit `Map` (never build file paths from request URLs). Respect `BASE_URL`, send `application/wasm` for `.wasm`, and copy into `dist/pdfjs/` on build. Zero CDN or network fetches.
- **`getDocument` options:** Pass `{ data: new Uint8Array(await blob.arrayBuffer()), enableXfa: false, disableAutoFetch: true, disableStream: true, disableRange: true, disableWorkerRendering: true, maxImageSize: 16_777_216, verbosity: VerbosityLevel.ERRORS, cMapUrl, cMapPacked: true, standardFontDataUrl, iccUrl, wasmUrl }`.
- **Rasterized-only rendering:** Render pages onto a solid `#FFFFFF` white canvas via `page.render({ canvas, viewport, background: 'rgb(255, 255, 255)', annotationMode: AnnotationMode.ENABLE })`. Never mount HTML `TextLayer` / `AnnotationLayer` / `XfaLayer` and never fetch URLs from inside PDFs or render document titles/filenames as HTML.
- **Buffer detachment safety:** Always store the original `File`/`Blob` in IndexedDB and pass a fresh `Uint8Array` copy to `getDocument` on every open.
- **Failures & timeout:** Reject encrypted PDFs via `loadingTask.onPassword` (`"Password-protected PDFs are not supported yet"`), cancel loads past `30s`, reject `> 40 MB` or `> 300` pages, and inspect `%PDF-` in the first `1024` bytes.

## Render Queue, Open-Doc LRU & Memory Budget
- **Single render queue (`src/utils/pdfLoader.ts`):** Render strictly ONE page at a time, prioritized for visible content, calling `page.cleanup()` after every render and canceling queued/running `RenderTask`s on close/scroll/abort.
- **Open documents LRU:** Keep at most `3` `PDFDocumentProxy` instances open at once; evict LRU cleanly with `doc.cleanup(false)` + `loadingTask.destroy()`.
- **Texture residency & adaptive board LOD (`src/utils/documentTextures.ts`, `PinnedDocument.tsx`):**
  - Document cache budget is **`36 MiB`** (paired with `96 MiB` notes + `96 MiB` photos = `228 MiB < 250 MiB`).
  - Camera-aware board LOD computes projected **physical pixel long side** (`width`, `height`, `rotation`, perspective projection, and `dpr`) via `computeProjectedDocumentPhysicalPx` with zero per-frame React `setState`, quantized across `512` → `1024` → `2048` → `3072 px` with hysteresis (`280/360`, `720/900`, `1400/1750 px`), `gl.capabilities.maxTextureSize` clamping, and a `200 ms` zoom settle debounce.
  - Board-only close-up (`3072 px`, `<= 5,600,000 px` area ≈ `28.48 MiB` with mipmaps) renders via single-canvas direct PDF.js rasterization (`computeDirectSheetRenderPlan` — zero `0.95x` intermediate downsample blur when matching sheet aspect; 1:1 integer blit otherwise) while leaving general `pdfLoader.ts` defaults (`2048 px / 4.2M px`) unchanged.
  - Synchronous cache hits use `acquireCachedDocumentPageTexture` (retain before release); lower-res cached textures for newly turned pages swap cleanly without stale content or white flash, outdated async renders abort on page/zoom change, and `refCount > 0` textures are never evicted. Under tight memory (`>= 72%` of `36 MiB`), unselected secondary stacks cap predictably at `<= 1024 px`.

## Data Model, Storage & Orphan Rule
- **Metadata (`localStorage`):** `DocumentFile` (`"beboard.documents.v1"`, max `20` files, title max `60` chars) and `PinnedDocument` (`"beboard.pinneddocs.v1"`, max `30` stacks, `1–20` ordered unique pages, fixed world `x, y`, width `2.0..8.0`, clamped first-page ratio `0.4..2.5` for sheet + manila tab, `-2°..+2°`). Validate per entry and drop only invalid ones.
- **IndexedDB (`"beboard-documents"`):** Completely separate from photo DB `"beboard"`. Stores `"pdfs"` and `"thumbs"` behind `DocumentBlobStore` (`save`, `load`, `delete`, `listIds`).
- **Save order & orphans:** Write blob first, then metadata (delete blob on metadata failure). Startup orphan cleanup deletes blobs/thumbs strictly older than `10` minutes **only** when `"beboard.documents.v1"` parsed cleanly. Check `navigator.storage.estimate()` (< `2 × size + 50 MB` warning).
- Deleting a board stack removes only that stack; deleting a library file confirms first and cascades to its stacks and ropes.

## Page Picker & Flip Rules
- **Picker (`PagePickerDialog.tsx`):** `~120 px` lazy thumbnails via `IntersectionObserver`, click toggles + maintains numbered order badges, keyboard-accessible order tray, range parser (`"1-3, 5, 8"`, validated on Enter/blur/Apply), `20`-page cap (`"Max 20 pages"`), focus trap returning focus to `DOC` key, `Escape` closes picker only.
- **Flipping (`useDocumentFlipStore.ts`, `documentPageTurn.ts`, `PinnedDocument.tsx`):** Page index starts at `0` on load (not persisted) and lives outside `useDocumentsStore` so flipping never triggers `localStorage` writes or note/photo re-renders. Uses a shared subdivided `24×32` plane (`getDocTurnPlaneGeometry()`) + `MeshStandardMaterial` with `onBeforeCompile` (`PAGE_TURN_PROGRAM_KEY` shared shader program) over `780 ms` (`easeInOutPageTurn`): `Next` curls the outgoing page `0 → 1`, `Prev` reverses seamlessly `1 → 0`, front faces keep the sRGB-lit page texture while back faces (`!gl_FrontFacing`) show `#FAF7F0` paper shaded along curved normals, and an analytic soft shadow quad (`depthWrite: false`, `renderOrder + 2`) tracks the crease. Waits up to `1000 ms` for page textures (placeholder fallback if exceeded, never blank; upgrades cleanly mid-turn) and enforces `computePageTurnClearance` across notes, photos, docs, ropes, and frame bounds (`top` calendar hinge → `left` sideways hinge → `compact` zero-overhang roll → `none`). Instant under `prefers-reduced-motion`; idle stacks unmount turn meshes; shared geometry/shadow texture are ref-counted. `[` / `PageUp` = Prev, `]` / `PageDown` = Next.

## Rope & Board Integration
- `'document'` is registered in `src/types/rope.ts` and `src/utils/connectables.ts` using the fixed top-center push-pin anchor (unchanged across page flips).
- Deleting a stack or library file emits `notifyItemDeleted('document', stackId)`; duplicates never copy ropes; `useRopesStore.runStartupDanglingCleanup` waits for **all three** stores (`notes`, `photos`, `documents`) to parse cleanly.
- Sheet + top manila tab rotated extents are clamped in `documentBounds.ts` and combined into `useBoardStore` via `clampBoundsForItems` (`noteBounds` / `photoBounds`).

## Read-Only Document Viewer & Page Peel
- **Single-page canvas peel (`src/utils/pagePeel.ts`, `DocumentViewer.tsx`):** Zero external page-turn dependency (`page-flip` is NOT used). Uses a pure diagonal-fold polygon solver (`computeFoldGeometry` clipped against convex half-planes, with aspect-preserving `drawContainedPage` for mixed-aspect turns) with shaded fold crease, soft drop shadow onto the revealed page underneath, subtle back-of-page shading, pointer-capture drag from bottom-right/right edge (next) or left edge (prev), `>= 50%` release completion (else spring back), interruptible dragging, and `680ms` `easeOutQuart` RAF settle (zero idle RAF loop, instant under `prefers-reduced-motion`). Always single-page mode, never two-page spread.
- **True 100% Zoom, Multi-Aspect Layout & High-Res Caps (`viewerMath.ts`, `pdfLoader.ts`):** Zoom `100%` equals PDF.js `scale=1` (1 PDF point = 1 CSS px at 72 DPI) via `computeDocPageFitMetrics`. Available content space below the measured header bar (`ViewerModal` `onContentSpaceChange`) expands dynamically on zoom via `computeDocClipAndPanBounds` so all 4 corners are reachable with zero cropping or blank margins. Each page uses its natural point dimensions (`inspectPdfPageDimensions`) without synthetic margins. Keep at most 3 `Fit`-sized page canvases (`current`, `prev`, `next`, `<= 2M px` each); ONLY the current zoomed page renders at high resolution (`3000 px` / `9M px` desktop, `2048 px` / `4.2M px` small screen/low-RAM) directly into `displayCanvas` backing resolution (never downsampled back to Fit).
- **Modal Isolation & Continuity:** When any viewer opens, `<Html>` selection bars, handles, and rope badges hide while `activeViewer !== null`, board wrapper becomes `inert`, and global `DocumentsDialog`/`PagePickerDialog` close cleanly. Viewer opens at the stack's live `useDocumentFlipStore` page index and calls `setPageIndexImmediate` on close with zero animation and zero `localStorage` write. Keyboard: `ArrowLeft`/`ArrowRight`/`PageUp`/`PageDown`/`Home`/`End`, `+`/`-`/`0`/`Fit`, `Escape` close, and `aria-live="polite"` `"Page X of Y"` status.
