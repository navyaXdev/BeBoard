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
- **Texture residency & budget (`src/utils/documentTextures.ts`):**
  - Document cache budget is **`36 MiB`** (paired with `96 MiB` notes + `96 MiB` photos = `228 MiB < 250 MiB`).
  - Keep current, previous, and next page textures cached **only** for the selected stack; non-selected stacks keep only their current page (`1024 px` if large on screen, otherwise `512 px`), and never evict visible current pages.
  - Only **one** `2048 px` page texture may exist at a time, debounced `250 ms` after selection/zoom settles, capped at `4,200,000` canvas pixels (`1..2048 px` per side).

## Data Model, Storage & Orphan Rule
- **Metadata (`localStorage`):** `DocumentFile` (`"beboard.documents.v1"`, max `20` files, title max `60` chars) and `PinnedDocument` (`"beboard.pinneddocs.v1"`, max `30` stacks, `1–20` ordered unique pages, fixed world `x, y`, width `2.0..8.0`, clamped first-page ratio `0.4..2.5` for sheet + manila tab, `-2°..+2°`). Validate per entry and drop only invalid ones.
- **IndexedDB (`"beboard-documents"`):** Completely separate from photo DB `"beboard"`. Stores `"pdfs"` and `"thumbs"` behind `DocumentBlobStore` (`save`, `load`, `delete`, `listIds`).
- **Save order & orphans:** Write blob first, then metadata (delete blob on metadata failure). Startup orphan cleanup deletes blobs/thumbs strictly older than `10` minutes **only** when `"beboard.documents.v1"` parsed cleanly. Check `navigator.storage.estimate()` (< `2 × size + 50 MB` warning).
- Deleting a board stack removes only that stack; deleting a library file confirms first and cascades to its stacks and ropes.

## Page Picker & Flip Rules
- **Picker (`PagePickerDialog.tsx`):** `~120 px` lazy thumbnails via `IntersectionObserver`, click toggles + maintains numbered order badges, keyboard-accessible order tray, range parser (`"1-3, 5, 8"`, validated on Enter/blur/Apply), `20`-page cap (`"Max 20 pages"`), focus trap returning focus to `DOC` key, `Escape` closes picker only.
- **Flipping (`useDocumentFlipStore.ts`, `PinnedDocument.tsx`):** Page index starts at `0` on load (not persisted) and lives outside `useDocumentsStore` so flipping never triggers `localStorage` writes or note/photo re-renders. `580 ms` lifted peel-and-slide (`<= 35%` height, clamped inside top board bounds, `depthWrite: false`, unpickable while animating, instant under `prefers-reduced-motion`). Extra clicks mid-flip are ignored; no wrap-around; `[` / `PageUp` = Prev, `]` / `PageDown` = Next.

## Rope & Board Integration
- `'document'` is registered in `src/types/rope.ts` and `src/utils/connectables.ts` using the fixed top-center push-pin anchor (unchanged across page flips).
- Deleting a stack or library file emits `notifyItemDeleted('document', stackId)`; duplicates never copy ropes; `useRopesStore.runStartupDanglingCleanup` waits for **all three** stores (`notes`, `photos`, `documents`) to parse cleanly.
- Sheet + top manila tab rotated extents are clamped in `documentBounds.ts` and combined into `useBoardStore` via `clampBoundsForItems` (`noteBounds` / `photoBounds`).
