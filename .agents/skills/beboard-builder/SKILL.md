---
name: beboard-builder
description: Guides development of BeBoard, a 3D green investigation and planning board built with React, TypeScript and React Three Fiber. Use when planning, building, fixing or testing any BeBoard feature, including the 3D board, resizing, pinned notes, images, strings, saving, login or backend.
---

# BeBoard Builder

## Product
A web-based 3D investigation and planning board. Users pin notes, images and
plans on a resizable green board and connect them with strings.

## Roadmap (build one step at a time)
1. 3D green board that the user can resize. Save size in localStorage.
2. (Sticky notes, photos, ropes, and PDF documents implemented; next: 3D document drawer, then undo and redo, then text cards and a case title) Pin, move, edit, and delete notes, photos, PDF document stacks, and connecting ropes.
3. Backend, login, database, image/document storage and multiple boards.
4. Sharing and live teamwork.

Work only on the step the user asks for. Never start the next step on your own.

## Tech stack
- Frontend: React, TypeScript, Vite, Tailwind CSS
- 3D: Three.js, @react-three/fiber, @react-three/drei
- State: Zustand
- Backend (Step 3 onward): Supabase (PostgreSQL, Auth, Storage, Realtime)
- Testing: Vitest for logic, browser testing for interaction

Ask before adding any other major library or changing the stack.

## Board rules
- Store the board as bounds: left, right, top, bottom, in world units.
- Dragging one edge changes only that edge. Pinned items never move on resize.
- Default 16 x 9, minimum 8 x 5, maximum 60 x 40, snap to 1 unit.
- Textures tile and never stretch. Frame thickness stays constant.
- Disable camera controls during any drag.
- Every change to the board supports undo and redo.

## Notes
- Data model (`src/types/note.ts`, `src/store/useNotesStore.ts`): `id`, `text` (plain text, max `280` chars and max `12` logical lines separated by `"\n"`), `runs` (`ColorRun[]` of `{ start, end, color }` for non-default text ranges), `blocks` (`NoteBlock[]`, one `{ type: 'text' | 'bullet' | 'number' | 'check', checked: boolean }` per logical line; list markers/numbers/boxes are NEVER stored in `text` and do not count toward the `280`-char limit; `checked` is valid only for `'check'`; numbered list numbers `1, 2, 3...` are computed at draw time across consecutive `'number'` lines), `color`, `x`, `y`, `rotation`, `zIndex`, `createdAt`, plus formatting fields (`textSize`, `fontFamily`, `bold`, `italic`, `textColor`, `align`, `noteSize`), saved in `localStorage` (`"beboard.notes.v1"`) with empty-array fallback. **New-note defaults** (`NEW_NOTE_FORMAT` in `createNoteAt` only): `noteSize: 'large'` (`3.2u`), `bold: true` (Caveat `700`), `textColor: '#2B2118'`, `textSize: 'auto'`; existing saved notes never alter their stored size, colour, or bold flags.
- Normalization & migration rules: `normalizeRuns` keeps `runs` sorted, non-overlapping, clamped `[0, text.length]`, merged, and stripped when equal to `textColor`. `normalizeBlocks` guarantees `blocks.length === lineCount`, fills invalid entries with `{ type: 'text', checked: false }`, and keeps `checked: false` on non-check lines. Legacy notes without `runs` or `blocks` (or with invalid values) migrate cleanly (`runs: []`, `'text'` blocks, `medium`, `bold: false`) — never dropped. Up to `8` recent custom colours live in `"beboard.colors.v1"`. Font switches preserve saved `bold`/`italic` values even while disabled.
- Auto-fit readability, texture resolution & memory budget (`noteTextLayout.ts`, `noteTextures.ts`, `StickyNote.tsx`):
  - `Auto` selects the **largest** font size that fits all text inside the note's text area (respecting wrapping, list indents, top-right progress badge, and `12` lines), capped at `40%` of text-area height per line and refusing avoidable mid-word breaks unless a single token exceeds width at minimum font size. Fixed sizes (`S`, `M`, `L`, `XL`) scale proportionally and shrink only on overflow (`reduced`). Layouts are cached in `getCachedNoteTextLayout` (`200`-entry LRU cache keyed by `(text, runs, blocks, font, size, bold, italic, align, noteSize)`) and shared identically by both the 3D texture drawer and the WYSIWYG editor.
  - Dynamic mipmapped `CanvasTexture` LOD with `LinearMipmapLinearFilter`, `LinearFilter`, and max `16x` anisotropic filtering under a **`96 MiB` (`100.7 MB`)** GPU cache budget (paired with the `96 MiB` photo texture budget for a combined worst-case `192 MiB < 220 MiB` cap): `1024×1024` (`~5.59 MB` with mipmaps) for selected, edited, and close (`>= 175px`) notes; `384×384` (`~0.79 MB` with mipmaps) for distant/small notes; off-screen notes outside the frustum dispose their texture and redraw when visible again; `canvasSize` and `hideText` are included in the cache key.
- WYSIWYG note editor & live preview (`src/components/ui/NoteEditorOverlay.tsx`, `src/utils/editorDom.ts`, `src/utils/noteBlocks.ts`):
  - The editing surface is an unrotated physical square note card matching the selected note's paper colour/top band/grain/curl/push-pin, scaling exact `getCachedNoteTextLayout` geometry (`cardScale = cardPx / canvasSize`, `letter-spacing: 0`, `font-kerning: normal`, `text-rendering: geometricPrecision`) cleanly so `contentEditable` caret/selection offsets and native `Ctrl+Z` stay invariant across `100%` / `150%` / `200%` viewport-fitted editor zoom.
  - All form controls live outside the paper: formatting bar attached above the card, slim control strip (paper swatches, `chars / 280`, `lines / 12`, `"text reduced"`, Zoom, `Done`) below the card, and a desktop (`>= 768px`) single-canvas **"Board preview"** thumbnail drawn via `renderNotePreviewToCanvas` at real camera scale (`projectWorldToScreen`) without entering the 3D texture cache.
  - Layout recomputes are debounced to `~80 ms` while typing (without rewriting `innerHTML`); loaded webfonts trigger `bumpLayoutFontCacheVersion()` via `document.fonts.load`. While editing, the 3D note draws ONE cached blank-paper (`hideText: true`) texture + brass outline and redraws the full note once editing finishes (disposing textures if empty/deleted).
  - Uncontrolled custom `contentEditable` `[data-beboard-line]` rows pair with a synchronized non-editable gutter drawing bullets, computed numbers, and `role="checkbox"` toggles (`onMouseDown` `preventDefault` + `Space` toggle). List types (`bullet`, `number`, `check`) apply to touched lines (collapsed = own line; selection ending at line start excludes that last line); list lines always stay left-aligned while `align` applies to `'text'` lines only. Honest limitation: browser `Ctrl+Z` undoes typing inside `contentEditable`, NOT programmatic colour-run changes, list-button toggles, or auto-converted markdown triggers (`"- "`, `"* "`, `"1. "`, `"[] "`).
- Board click-to-toggle & Zoom to note (`StickyNote.tsx`, `CameraRig.tsx`, `useCameraStore.ts`): `computeNoteTextLayout` emits local-coordinate checkbox hit rectangles (`worldPointToNoteLocal`). Checked lines draw at `55%` opacity + strikethrough (low-contrast checks always use full-strength ink vs real paper hex `#F4DF7D`, `#F2B5BE`, `#F5BC7A`, `#F3EFE4`, `#B9DAF0`). Clicking `< 4px` (and `< 500ms`, delayed `250ms` so double-click/double-tap cancels and opens the editor) toggles a checkbox directly on the board and persists to `localStorage` without selecting the note, changing `zIndex`, opening the editor, or starting a camera move. Clicking the selected note's **"Zoom to note"** button or pressing `Z` smoothly transitions the camera (using a separate `2.0` min zoom floor + Z-clearance in `Top-Down`, cancelling on manual input, instant under `prefers-reduced-motion`) to frame the note at `~40%` screen width while preserving the current viewing angle across all mouse modes and board edges.
- Notes are stored in board world units (fixed world coordinates, never offsets from board center), so resizing any edge never moves a note.
- Shortcut guard: while editing a note (`editingNoteId !== null`, `INPUT`, `TEXTAREA`, `SELECT`, or `isContentEditable` / `[contenteditable="true"]`), NO app shortcuts (`1`–`6`, `G`, `N`, `Z`, `Delete`, `Backspace`, `Ctrl+Z`, `Ctrl+Y`) fire; `Z` is additionally ignored when the colour popover or Views popover is open, while dragging any handle/note, or when no note is selected. `Escape` closes picker/popover first before finishing editing. `Delete` removes a selected note (never `Backspace`).
- Real-size clamp (`clampNoteToBoard`, `clampBoundsForNotes`): note dragging, changing a note to `small`/`medium`/`large` near an edge, and board handle/Size-panel shrinking all clamp using each note's real `noteSize` dimensions (`1.8u`, `2.4u`, `3.2u`), keeping the opposite board edge fixed and skipping undo history on clamped no-ops.

## Photos
- Data model & storage (`src/types/photo.ts`, `src/store/usePhotosStore.ts`, `src/utils/imageStorage.ts`): metadata (`id`, `imageId`, `caption` max `80` chars, fixed world `x, y`, proportional `width` `1.6..8.0`, `aspect`, `rotation` `-3°..+3°`, `zIndex`, `createdAt`) lives in `localStorage` (`"beboard.photos.v1"`). Binary image blobs live in IndexedDB (`db: "beboard"`, `store: "images"`) behind `ImageBlobStore` (`save`, `load`, `delete`, `listIds`, `listRecords`) for future Step 3 swap.
- Save atomicity, reference counting & orphan safety: write image blob FIRST, then metadata; if metadata save fails, delete the blob and show `"Could not save the photo"`. Duplicate photos share `imageId` via reference counting (`canDeleteImageBlob`). Startup orphan cleanup runs ONLY when `"beboard.photos.v1"` parsed cleanly and deletes orphaned blobs strictly older than `10` minutes. Calls `navigator.storage.estimate()` (< 50 MB warning) and `navigator.storage.persist()` once after first save.
- Validation & processing (`src/utils/imageProcessor.ts`): inspect real header bytes (`inspectImageHeader`: JPEG `SOF`, PNG `IHDR`, WebP `RIFF..WEBP` `VP8`/`VP8L`/`VP8X`), reject SVG/GIF/HEIC/others, cap file size at `15 MB` and `16,000,000` pixels before `createImageBitmap`, allow up to `5` files per batch and `60` photos max, limit decoding to `2` concurrent images, apply EXIF orientation (`createImageBitmap` with `<img>` fallback), resize longest side `<= 1600 px`, and re-encode to WebP `0.85` (or white-backed JPEG `0.85`), stripping EXIF/GPS and closing bitmaps/canvases/URLs immediately.
- 3D look, LOD budget & interactions (`PinnedPhoto.tsx`, `PhotosLayer.tsx`, `photoTextures.ts`, `PhotoOverlays.tsx`): Polaroid card with bottom `Caveat` caption (`<= 80` chars), push-pin, contact shadow, `LinearMipmapLinearFilter` + anisotropy, `"Loading..."` / `"Image missing"` placeholder, and **`96 MiB`** texture budget (`1024px` high-res when selected/close, `512px` distant, frustum disposal). Pointer priority (`inputPriority.ts`): board resize handles > selected photo corner handles (`>= 24px` hit radius) > photo/note bodies > camera.
- Shared `zIndex`, fixed world coords, keyboard & resize clamp (`zOrder.ts`, `photoBounds.ts`): notes and photos share a global monotonic `zIndex` with `(zIndex, createdAt, id)` tie-break (`1..N` startup renormalization above `10,000`). Photos stay in fixed world coordinates, clamp inside bounds using real rotated extents (`clampBoundsForItems` combines notes & photos in `useBoardStore.ts`), support `P` / drop / clipboard paste (ignored when typing), `Z` zoom-to-photo, `Tab` focus with caption `aria-label`, Arrow/Shift+Arrow nudging, caption editor, and focus-trapped `Delete` confirm dialog. Never inject captions/filenames as HTML or load external URLs.

## Ropes
- Data model & registry (`src/types/rope.ts`, `src/store/useRopesStore.ts`, `src/utils/connectables.ts`): Ropes store item IDs (`fromKind`, `fromId`, `toKind`, `toId`) — NEVER coordinates — along with `color` (`red: #B3261E` default, `black`, `blue`, `green`, `yellow`, `white`), `thickness` (`thin: 0.016u`, `medium: 0.026u`, `thick: 0.040u`), `slack` (`slack` / `taut`), `label` (max `30` chars plain text), and `createdAt`, persisted under `localStorage` key `"beboard.ropes.v1"`. Per-entry validation drops only invalid items, self-connections, and duplicate undirected pairs while keeping the rest intact.
- Connectable registry (`src/utils/connectables.ts`): All pin existence checks and live anchor lookups (`x, y, z` from real item size, rotation, and live drag/resize state) go through `CONNECTABLE_REGISTRY`. To add a new connectable item kind later, extend `ConnectableKind` in `src/types/rope.ts`, register a `ConnectableAdapter` in `CONNECTABLE_REGISTRY`, and emit `notifyItemDeleted(kind, id)` on deletion — zero changes to rope code required.
- Limits, cascade & dangling cleanup: No self-connections, no duplicate pairs in either direction, and max `150` ropes (`"Rope limit reached"`, `"Already connected"`, `"Cannot connect an item to itself"`). Deleting a note (including auto-deleting an empty note) or photo immediately deletes attached ropes via `subscribeItemDeleted` (duplicating an item NEVER copies ropes) and clears `pendingFrom` or active label edits if needed. Startup dangling-rope cleanup runs ONLY after both `useNotesStore` and `usePhotosStore` finish loading AND both report `metadataParsedOk === true`; if either store failed to load, stored ropes are preserved and missing ones simply skipped during rendering.
- 3D rendering & labels (`src/utils/ropeGeometry.ts`, `ConnectedRope.tsx`, `RopesLayer.tsx`): Constant small physical Z lift (`0.055u` pin shaft attachment, `0.048u` constant arch clearance above crossed items, never scaled by item/rope count) ordered via `renderOrder` (`400 + ropeOrder * 3`) and `polygonOffset`. Pre-allocated fixed-topology rope tube & contact-shadow geometries update in-place with zero per-frame allocation during drag/rotation/resize/scaling. Labels render strictly as cached 3D `CanvasTexture` paper tags (`Caveat` bold, keyed by `(text, color)` and disposed on delete, hidden below `~10px` screen height) — NEVER HTML.
- Input priority, Rope mode & shortcuts (`inputPriority.ts`, `Toolbar.tsx`, `RopeOverlays.tsx`, `App.tsx`): Pointer priority in normal mode is `board resize handles > selected item corner handles > rope hit tube > item bodies`, with hit tubes inset slightly from pins so items remain easy to grab; in Rope mode (`R` / `ROPE` button), items win over ropes so item hit proxies support both click-click and drag-to-connect without dragging/resizing/editing items or moving the camera. Shortcut `R` ignores `Ctrl`/`Meta`/`Alt` (`P`, `N`, `Z`, `G` share `!mod && !altKey`), `Escape` exits Rope mode before View/overlay handlers, `Delete` removes selected ropes immediately (`Backspace` never deletes), and typing in the rope label `<input>` guards all app shortcuts.

## Documents
- PDF library & pinned page stacks (`src/types/document.ts`, `useDocumentsStore.ts`, `PinnedDocument.tsx`): Follow `.agents/skills/beboard-documents/SKILL.md` for all PDF document rules (pdfjs-dist setup, security options, single render queue, `36 MiB` texture budget with camera-aware adaptive LOD `512/1024/2048/3072 px` + direct PDF rasterization paired with `96 MiB` notes + `96 MiB` photos, `"beboard-documents"` IndexedDB isolation, page picker, flip state machine, and rope/bounds integration).
- Selection & deselection (`PinnedDocument.tsx`, `Board.tsx`, `documentBounds.ts`, `App.tsx`): Single click on an unselected stack selects immediately; clicking the same selected stack again uses `createDocumentClickController` (`420ms` double-click protection) to toggle off cleanly without toolbar flicker, while drags (`moved > 8px`), toolbar button clicks (`stopPropagation` on `pointerDown`/`pointerUp`/`click`/`doubleClick`), and double-clicks/double-taps (`openViewer`) never trigger accidental deselection. Empty green board clicks (`Board.tsx`), switching to another Note/Photo/Rope, and pressing `Escape` (when no viewer/editor/dialog/rope-mode/ViewsPopover is active) call `clearDocumentSelection()` without modifying document data or activating the global `DOC` tool.

## Viewers
- Read-only full-screen viewers (`useViewerStore.ts`, `ViewerModal.tsx`, `NoteViewer.tsx`, `PhotoViewer.tsx`, `DocumentViewer.tsx`, `viewerMath.ts`):
  - **Triggers:** Double-click / double-tap on a note, photo, or document stack opens its read-only viewer (never opens the note editor or photo caption input). Double-clicking the empty board still focuses the camera; double-clicking a note checkbox opens the note viewer while canceling/leaving the checkbox unchanged. Selected items also expose a `"View"` key and shortcut `Enter` (`shouldTriggerViewShortcut` in `shortcutGuard.ts`, ignored when typing, modal/dialog open, Rope mode, dragging, or modifier pressed).
  - **Shell & Accessibility (`ViewerModal.tsx`):** Single active viewer (`useViewerStore`) rendered at a time with FLIP transform+opacity animation from the item's projected screen rect (`290ms` open / `230ms` close with `cubic-bezier(0.23, 1, 0.32, 1)`, off-screen fallback fade+scale, instant under `prefers-reduced-motion`). Modal `role="dialog"`, `aria-modal`, keyboard `Tab` focus trap, `Escape`/backdrop close restoring focus cleanly, `touch-action: none` inside content, `ctrl+wheel` browser zoom blocked, and all board shortcuts paused while `activeViewer !== null`.
  - **Note & Photo Viewers:** `NoteViewer` shows the note straight (`0°`) up to `~80%` smaller viewport side (`<= 720 px`), rendered DPR-crisp via `renderNotePreviewToCanvas`, with `Close` and `Edit` (`Edit` closes viewer and opens `NoteEditorOverlay`). `PhotoViewer` loads the stored `Blob`, awaits `img.decode()`, revokes ObjectURLs/clears `img.src` on close, renders plain-text caption + `alt={caption || 'Photo'}`, supports wheel/pinch/button zoom (`Fit`..`min(6x, 3x native)`), `Fit <-> 2x` double-click, clamped drag & arrow pan, `Close`, and `Caption`.
  - **Document Viewer (`DocumentViewer.tsx`, `pagePeel.ts`):** Custom zero-dependency single-page diagonal fold peel (`0.4..2.5` aspects, Fit `prev`/`current`/`next` `<= 2M px` each, debounced `250ms` zoomed high-res current page up to `3000px`/`9M px` desktop or `2048px`/`4.2M px` small screen/`<= 4 GB` RAM, board page continuity on open & close via `setPageIndexImmediate` without flipping or writing `localStorage`).

## Camera
- Presets (keys `1`–`6`, startup is always `Angled`; `Reset` & `Fit` return to `Angled`):
  1. `Front` (`0°` azimuth, `0°` elevation)
  2. `Angled` (`11°` azimuth, `-6°` elevation — default)
  3. `Top-Down` (`0°` azimuth, `86°` overhead elevation with board top pointing up and no gimbal flip)
  4. `Left` (`-35°` azimuth)
  5. `Right` (`+35°` azimuth)
  6. `Close-Up` (centered zoom scaled to board bounds)
- Presets are computed from board bounds (`8×5` to `60×40`), easing smoothly over `700ms` (or instant under `prefers-reduced-motion`) and cancelling immediately on manual drag/wheel.
- Mouse modes (persisted in `localStorage` with `'pan'` fallback): `Pan` (left-drag pans, right-drag orbits), `Orbit` (left-drag orbits, right/middle-drag pans), `Locked` (rotation disabled; left-drag pans, keeps current view). Scroll/pinch zoom, double-click focus, orbit limits (never behind board or below floor), and resize-handle priority work in every mode.

## Visual style
Matte dark green surface, chalk texture, bevelled wooden frame, warm top light,
soft shadows on a wall. It should feel like a real physical object.

## UI theme
- Theme: "Detective Game HUD" — unified aged manila paper & dark ink detective desk interface across all four 2D surfaces (top-left dossier tab, Size panel, bottom toolbar, and Field Controls note) using shared CSS tokens.
- Palette: aged manila paper (`#D8C49A`) with subtle grain, dashed dark-brown inner stitch (`#8A6F4D`), brass corner rivets (`#C9A46A`), raised cream paper keys (`#EADBB8`, hover `#F3E7C8`), dark ink (`#2B2118`) text/icons/outlines, muted ink (`#5B4735`) group labels, disabled text (`#B9A57C`), and muted stamp red (`#8E2F25` for small markers only).
- Physical layering (CSS-only: layered box-shadows, gradients, and SVG filters; no external images or heavy UI libraries): inner bevel highlights, thin dashed dark-brown borders inside deck padding, brass corner rivets, curled paper shadows, and raised cream keys that lift on hover (`1–2px`) and sink `2px` when pressed; disabled buttons look dim and flat; active toggle buttons (`Grid` when grid is on, `Size` when panel is open, `Fullscreen` when active) use solid dark ink `#2B2118` fill with `#EADBB8` cream text/icons and a small `#8E2F25` marker.
- Toolbar and Field Controls share the same paper surface and key style.
- Components: pinned dossier tab at top-left (`~-1deg` rotation); paper bottom control deck with inline group labels (`[VIEW] ... | [BOARD] ... | [TOOLS] ...`), `#8A6F4D` dividers, zero scrollbars on the toolbar, and fixed `#2B2118`/`#EADBB8` hover+focus tooltips positioned `12px` above the deck showing real shortcuts only; sliding right Size panel (`200–300ms` transform/opacity) with stacked index-card presets; brass live-size drag badge; and a matching paper Field Controls note (`1366px+`) with equal-width single-line cream key-caps and `Caveat` dark-ink action words.
- Fonts (bundled locally with `@fontsource`, zero external links): `"Oswald"` (bold, uppercase, letter-spaced) for headings and button labels; `"Barlow Condensed"` for numbers, tooltips, and small labels; `"Caveat"` reserved strictly for the Field Controls action words/title.
- Accessibility & layout: `>= 4.5:1` text contrast, reachable controls with `aria-label`s and closable Size panel at `375px`, `2px` dark-ink `focus-visible` outlines (`2px` offset), animations on `transform` and `opacity` only while respecting `prefers-reduced-motion`.
- Theme changes must not touch the 3D scene.

### Spacing rules
- No scrollbars on the toolbar at any screen size; max deck width `calc(100vw - 24px)`.
- Control deck (`>= 800px`): single row, `12px` vertical / `20px` horizontal padding, centered `20px` above bottom edge, `10px` button gap, `20px` group gap with centered divider, inline `12px` Barlow Condensed group labels (button text shown at `>= 1024px`).
- Buttons & labels: `44px` minimum height (`44×44px` icon-only; `16px` horizontal padding with text), `20px` icons, `14px` Oswald labels (`0.08em` tracking); active marker sits clear below button text.
- Tablet & mobile (`< 800px`, including `375px` & `768px`): hide group/button text labels, keep icon-only buttons `>= 40px`, and wrap onto a centered second row with `flex-wrap` (never horizontal scrolling, `<= ~15%` screen height).
- Help note & dossier badge: `13px` board size text with generous dossier padding; paper Field Controls note (`>= 1366px`, `>= 24px` clear of deck) uses equal-width `white-space: nowrap` key-caps with `8px` row / `12px` column gaps.
- Size panel: `10px` gaps, `44px` minimum buttons, and minimum `14px` labels.

## Drawing & Annotations
- Canonical state (`useDrawingsStore.ts`): `annotations: BoardAnnotation[]` is the single source of truth (never duplicate `strokes` in state; use `selectFreehandStrokes` when freehand-only items are needed). `selectedAnnotationIds: string[]` is the canonical multi-selection list (`selectPrimaryAnnotationId` derived helper).
- Schema & attachments (`src/types/drawing.ts`): `FreehandStroke` (`pen | pencil | chalk`), `ShapeAnnotation` (`rect | circle | ellipse | line | star | triangle | diamond`, optional `rotation`), `ArrowAnnotation` (`routeStyle`: `straight | curved | elbow`; `lineStyle`: `solid | dashed | dotted`; independent `startHead` / `endHead`: `none | filled | open`; optional `startBinding`/`endBinding` `{ targetKind, targetId, localX, localY, anchor }`), and `TextAnnotation` (`transparent | paper | highlight`, optional `rotation`).
- Smart connections, snapping & handles (`snapEngine.ts`, `annotationGeometry.ts`, `annotationHitTest.ts`): arrows magnetically attach onto compatible shapes, text boxes, Sticky Notes, Pinned Photos, and Pinned PDF Documents (`targetKind`: `'annotation' | 'note' | 'photo' | 'document'`), automatically following attached targets across moves, edge/corner resizes, and rotations (`syncBoundArrows` + `ensureDrawingsBoardItemSyncSubscription`), and cleanly detaching broken bindings on deletion while preserving the arrow's last world position. Alignment guides + optional `0.25u` grid snap (`Alt` while dragging temporarily bypasses snapping). Supports auto-select after shape/arrow creation (`toolLocked` toggle), click-to-select from normal board mode, `Shift+click`, marquee box selection, `Ctrl+D` duplication, layer ordering, and stationary right-click `AnnotationContextMenu`.
- Direct Board Text (`TextBoxEditorOverlay.tsx`): Excalidraw-style borderless inline `<textarea>` projected directly onto the annotation's 3D board bounds (no floating modal/card) with `TextBoxAnchorTracker` tracking live camera movement while `DrawingToolbarPopover` provides contextual formatting controls (`Font`, `Size`, `B/I`, `Align`, `Transparent/Paper/Highlight`, `Colour`) without stealing editor focus.
- World coordinates & stacking: stored in fixed world units across `DRAWING_SURFACE_Z = 0.006` (strokes), `SHAPES_SURFACE_Z = 0.0075`, `ARROWS_SURFACE_Z = 0.0085`, `TEXTBOX_SURFACE_Z = 0.0095`, and `SELECTION_OVERLAY_Z = 0.011`, behind pinned notes/photos/documents (`0.019+`). Board resizing never shifts or distorts annotation coordinates.
- Eraser (`eraserEngine.ts`): zoom-predictable effective world radius (`computeEffectiveEraserRadius`) mirrored directly on the circular cursor mesh; uses swept-capsule vs. stroke-segment intersection to partially split touched `FreehandStroke`s cleanly while preserving style, dropping tiny splinters, and ignoring pinned items/shapes/arrows/textboxes. Each drag batches into 1 undo step.
- Persistence & separate undo/redo: saved under `"beboard.drawings.v1"` with per-entry validation migrating Phase 1/2 data cleanly without overwriting storage on load, quota error safety (`statusMessage`), and dedicated `undoStroke()` / `redoStroke()` actions isolated from `Ctrl+Z` / `Ctrl+Y` board-size history.
- Rendering, preview & cleanup: imperative Three.js mesh refs (`DrawingsLayer.tsx`) handle live creation, multi-object group translation, bound-arrow sync, alignment guides, marquee selection, and resize/rotate previews without per-move React renders. Ref-counted materials/textures (`drawingMaterials.ts`, `textBoxTextures.ts`) dispose cleanly when `refCount === 0`.
- Shortcuts & isolation (`shortcutGuard.ts`, `App.tsx`, `TextBoxEditorOverlay.tsx`): `Delete`/`Backspace` deletes `selectedAnnotationIds` (`Backspace` never deletes notes/photos/PDFs/ropes); `Ctrl+D` duplicates annotations; `Ctrl+A` selects all in select mode; `Escape` closes context menus, deselects, or exits active tool behind viewers/dialogs/inputs/editors.

## Work process
1. Read the existing code before changing it.
2. Write a short plan and wait for approval.
3. Make small changes, one feature at a time.
4. Run `npm run build` after every change (plus type checks and tests).
5. Test in the browser with mouse and touch. If browser testing fails, say so and give the user a manual checklist.
6. Report what changed, what was tested and what is still broken.

## Definition of done
- No TypeScript or console errors.
- Resizing works from all 4 edges and all 4 corners.
- Size is still correct after page reload.
- Smooth on a normal laptop (target 60 FPS).

## Do not
- Do not build features outside the current step.
- Do not put secret keys in frontend code or commit them.
- Do not delete user data or files without asking.
- Do not say something works unless you tested it.
