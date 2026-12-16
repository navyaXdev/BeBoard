# BeBoard Draw UI — Step 0 Codebase Audit

**Status:** Read-only code inspection complete (`0` application code edits).  
**Browser verification:** Not run (audit phase; only source code and test suites inspected).

---

## a. Annotation Data Model & Supported Style Properties

Verified in `src/types/drawing.ts`, `src/store/useDrawingsStore.ts`, `src/utils/annotationGeometry.ts`, `src/utils/drawingMaterials.ts`, and `src/utils/textBoxTextures.ts`:

| Annotation Type (`kind` / `tool` / `shape`) | Stroke Colour | Fill / Background | Fill Style (hachure / cross-hatch) | Stroke Width | Stroke Style (dashed / dotted) | Opacity | Corner Roundness | Arrowheads | Arrow Route Type | Font Family | Font / Text Size | Text Align | Bold / Italic | Rotation |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Pen** (`freehand`, `'pen'`) | `color` (`#RRGGBB`, default `#F4F1EA`) | No | No | `size` (`0.018..0.22`) | No | `opacity` (`0.1..1`, default `0.96`) | No | No | No | No | No | No | No | No |
| **Pencil** (`freehand`, `'pencil'`) | `color` (`#RRGGBB`, default `#EADBB8`) | No | No | `size` (`0.018..0.22`) | No | `opacity` (`0.1..1`, default `0.84`) | No | No | No | No | No | No | No | No |
| **Chalk** (`freehand`, `'chalk'`) | `color` (`#RRGGBB`, default `#F4F1EA`) | No | No | `size` (`0.018..0.22`) | No | `opacity` (`0.1..1`, default `0.92`) | No | No | No | No | No | No | No | No |
| **Rectangle** (`shape`, `'rect'`) | `strokeColor` (`#RRGGBB`) | `fillColor` (`string \| null`, rendered at `opacity * 0.42`) | No | `strokeWidth` (`0.018..0.22`) | No | `opacity` (`0.1..1`, default `0.96`) | No | No | No | No | No | No | No | `rotation` (optional radians) |
| **Circle** (`shape`, `'circle'`) | `strokeColor` | `fillColor` (`string \| null`) | No | `strokeWidth` | No | `opacity` (`0.1..1`, default `0.96`) | No | No | No | No | No | No | No | `rotation` (optional radians) |
| **Ellipse** (`shape`, `'ellipse'`) | `strokeColor` | `fillColor` (`string \| null`) | No | `strokeWidth` | No | `opacity` (`0.1..1`, default `0.96`) | No | No | No | No | No | No | No | `rotation` (optional radians) |
| **Triangle** (`shape`, `'triangle'`) | `strokeColor` | `fillColor` (`string \| null`) | No | `strokeWidth` | No | `opacity` (`0.1..1`, default `0.96`) | No | No | No | No | No | No | No | `rotation` (optional radians) |
| **Diamond** (`shape`, `'diamond'`) | `strokeColor` | `fillColor` (`string \| null`) | No | `strokeWidth` | No | `opacity` (`0.1..1`, default `0.96`) | No | No | No | No | No | No | No | `rotation` (optional radians) |
| **Star** (`shape`, `'star'`) | `strokeColor` | `fillColor` (`string \| null`) | No | `strokeWidth` | No | `opacity` (`0.1..1`, default `0.96`) | No | No | No | No | No | No | No | `rotation` (optional radians) |
| **Line** (`shape`, `'line'`) | `strokeColor` | No (`fillColor` forced `null` via `shapeSupportsFill('line') === false`) | No | `strokeWidth` | No | `opacity` (`0.1..1`, default `0.96`) | No | No | No | No | No | No | No | No (uses `start`/`end` endpoint handles) |
| **Arrow** (`arrow`) | `color` (`#RRGGBB`) | No | No | `strokeWidth` (`0.018..0.22`) | **Yes**: `lineStyle`: `'solid' \| 'dashed' \| 'dotted'` | `opacity` (`0.1..1`, default `0.96`) | No | **Yes**: `startHead` & `endHead`: `'none' \| 'filled' \| 'open'` (plus legacy `headStyle`) | **Yes**: `routeStyle`: `'straight' \| 'curved' \| 'elbow'` | No | No | No | No | No (uses `start`/`end` endpoint handles) |
| **Text Box** (`textbox`) | `color` (`#RRGGBB`, text ink) | **Yes**: `bgStyle`: `'transparent' \| 'paper' \| 'highlight'` | No | No | No | `opacity` (`0.1..1`, default `1`) | No | No | No | `fontFamily`: `'caveat' \| 'barlow-condensed' \| 'ibm-plex-mono' \| 'oswald'` | `fontSize`: `'s' \| 'm' \| 'l' \| 'xl'` | `align`: `'left' \| 'center' \| 'right'` | `bold`: `boolean`, `italic`: `boolean` (font-gated: `Caveat` & `Oswald` lack italic files) | `rotation` (optional radians) |

### Additional Model / Rendering Notes
- **Defaults:** Text boxes have no `strokeWidth` or `strokeStyle`; Lines have no `fillColor` or `rotation`; Freehand strokes have no `rotation` or corner resize handles (`getAnnotationHandles` returns `[]` for `'freehand'`).
- **Opacity:** Exists on **all** annotation types (`FreehandStroke`, `ShapeAnnotation`, `ArrowAnnotation`, `TextAnnotation`). Currently UI only exposes opacity presets (`50%`, `75%`, `100%`) when a selection is active in `DrawingToolbarPopover.tsx`, not in tool defaults.
- **Arrow presets:** `ARROW_STYLE_PRESETS` exposes 8 presets (`straight`, `double`, `open`, `dashed`, `dotted`, `curved`, `elbow`, `plain-line`). Note that `'plain-line'` sets `startHead: 'none', endHead: 'none'` on an `arrow` object, whereas `shape: 'line'` is a separate `ShapeAnnotation` without dashed/dotted `lineStyle`.
- **Palette & contrast against real dark-green board (`#153125` base in `src/utils/textures.ts`):**
  - Existing `DRAWING_COLORS`: `#F4F1EA` (`12.43:1`), `#E6B84C` (`7.56:1`), `#D95B4E` (`3.71:1` — below 4.5:1), `#5A94CC` (`4.37:1` — below 4.5:1), `#7CB98C` (`6.13:1`), `#231C16` (`1.20:1` — suitable only on `'paper'` text boxes).
  - Proposed chalk-friendly palette vs `#153125`:
    - `#F2F0E6` (Chalk White): **12.27:1**
    - `#F6D860` (Yellow): **9.95:1**
    - `#F29DB8` (Pink): **6.87:1**
    - `#8EC9F2` (Sky): **7.87:1**
    - `#F2A65A` (Orange): **6.93:1**
    - `#A8E0B0` (Mint): **9.32:1**
    All 6 proposed swatches exceed **6.8:1** on the green board (`>= 4.5:1`).
  - Existing custom colour utilities (`src/utils/noteColors.ts`, `beboard.colors.v1`) implement `#RGB`/`#RRGGBB` validation, normalization, recent custom color persistence (up to 8), and contrast calculation. Note: `NoteEditorOverlay.tsx` includes the custom colour popover UI inline.

---

## b. Phase 3 Implementation Status

Verified directly in codebase — **Phase 3 and its Additional Requirements are already implemented**:

| Feature | Exists in Code? | Location | Notes |
|---|---|---|---|
| **Multi-select** (`Shift+click`, `selectedAnnotationIds`) | **Yes** | `useDrawingsStore.ts`, `DrawingsLayer.tsx` | Canonical `selectedAnnotationIds: string[]`, `toggleAnnotationSelection`, `setSelectedAnnotationIds` |
| **Marquee box selection** | **Yes** | `DrawingsLayer.tsx`, `annotationHitTest.ts` | Dragging empty board in `select` mode draws marquee box + `pickAnnotationsInRect` (`Shift` merges) |
| **Rotation handle** | **Yes** | `annotationGeometry.ts`, `DrawingsLayer.tsx` | Closed shapes & text boxes (`Shift` snaps to 15° steps); disabled on freehand, line, arrow |
| **Arrow bindings** | **Yes** | `snapEngine.ts`, `useDrawingsStore.ts`, `DrawingsLayer.tsx` | Magnetic boundary snapping (`n/ne/e/se/s/sw/w/nw/center`) to shapes, text boxes, Sticky Notes, Photos, and PDFs; live tracking across moves/resizes/rotations and safe deletion cleanup |
| **Context menu** | **Yes** | `AnnotationContextMenu.tsx`, `DrawingsLayer.tsx` | Stationary right-click in `select` mode (`> 5px` move treats right-drag as camera orbit) |
| **Grid snapping & alignment guides** | **Yes** | `snapEngine.ts`, `drawing.ts` | `gridSnapEnabled` (`0.25u` `BOARD_GRID_SNAP_STEP`) + neighbor edge/center guides (`Alt` temporarily bypasses) |
| **Layer ordering** | **Yes** | `useDrawingsStore.ts` | `reorderSelectedAnnotations('front' \| 'back' \| 'forward' \| 'backward')` + undo step |
| **Direct inline Text Box** | **Yes** | `TextBoxEditorOverlay.tsx`, `DrawingsLayer.tsx` | Camera-tracked bare `<textarea>` projected directly onto board |
| **`Ctrl+D` Duplicate** | **Yes** | `shortcutGuard.ts`, `useDrawingsStore.ts` | Duplicates selection (`+0.35, -0.35u` clamped to board), remaps internal annotation arrow bindings |
| **`Ctrl+A` Select All** | **Yes** | `shortcutGuard.ts`, `useDrawingsStore.ts` | `selectAllAnnotations()`, currently active only when `activeTool === 'select'` |
| **`Delete` / `Backspace`** | **Yes** | `shortcutGuard.ts`, `App.tsx` | Both delete `selectedAnnotationIds`; `Backspace` never deletes notes, photos, docs, or ropes |

**Not yet built (part of this Draw Dock redesign, UI/UX/state only):**
- Top-center Draw Dock & left contextual Properties Panel (`beboard.drawui.v1` persistence, collapsible panel)
- Hand tool (`H`) & hold-`Space` temporary Hand navigation
- Eyedropper tool (`I`, annotation-property color sampling — no pixel reading)
- Copy Style / Paste Style (`Ctrl+Alt+C`, `Ctrl+Alt+V`)
- Floating compact Duplicate / Delete mini-bar near selection
- `"?"` Shortcuts dialog & pure `src/utils/drawShortcuts.ts` conflict module + `Alt+1..6` camera preset remap while Dock is open
- Mixed-value aggregation indicator (`"Mixed"`) for multi-selection

**Recommendation:** **Proceed directly with the Draw Dock.** Because Phase 3's entire geometry, selection, snapping, text, arrow-style, and persistence stack is already complete and tested, the Draw Dock does NOT need to wait for anything.

---

## c. Current Tool State Machine, Camera Modes, Rope Mode & Popover Behaviour

1. **Tool Activation (`useDrawingsStore.ts`, `Toolbar.tsx`, `Board.tsx`):**
   - `activeTool: DrawingTool | null` (`null | 'select' | 'pen' | 'pencil' | 'chalk' | 'eraser' | 'rect' | 'circle' | 'ellipse' | 'line' | 'star' | 'triangle' | 'diamond' | 'arrow' | 'textbox'`).
   - Clicking `Draw` in `Toolbar.tsx` calls `handleToggleDrawMode`: disables `ropeMode`, closes `ViewsPopover`, clears note/photo/doc/rope selection, and sets `activeTool` to `'chalk'` (if `null`) or `null` (if active).
   - **Auto-return:** `commitShape`, `commitArrow`, and `commitTextBox` switch `activeTool` to `'select'` (with the new item selected) unless `toolLocked === true`. `commitStroke` keeps the active freehand tool active.
   - Clicking an annotation in idle board mode (`activeTool === null && !ropeMode`) inside `Board.tsx` switches `activeTool` to `'select'` and selects that annotation (which currently also pops open `DrawingToolbarPopover` at the bottom!).
   - Currently there is no separate `isDockOpen` boolean: `activeTool !== null` both enables the drawing catch plane (`DrawingsLayer.tsx:1998`) and opens `DrawingToolbarPopover`. Because introducing **Hand (`H`)** requires the Dock to stay open while temporarily panning/orbiting via normal mouse controls, separating Dock open state (or keeping Dock active alongside `'hand'`) cleanly models Hand + Dock vs Idle board.

2. **Escape Priority (`App.tsx:241-286` + component listeners):**
   - Priority order today:
     1. Full-screen viewers (`ViewerModal`, `NoteViewer`, `PhotoViewer`, `DocumentViewer`) — owns all keys when `activeViewer !== null`.
     2. Open overlays/dialogs (`editingNoteId`, `editingCaptionPhotoId`, `confirmDeletePhotoId`, `editingLabelRopeId`, `editingTextBoxId`, Document dialogs/pickers, or typing inputs). (`TextBoxEditorOverlay` catches `Escape` in capture phase to finish typing).
     3. `ropeMode` -> sets `ropeMode = false`.
     4. `annotationContextMenu !== null` -> closes context menu (`AnnotationContextMenu` also catches `Escape` in capture phase).
     5. `!isViewsOpen && selectedAnnotationIds.length > 0` -> clears annotation selection.
     6. `!isViewsOpen && activeTool !== null` -> sets `activeTool = null` (**exits Draw mode completely**).
     7. `!isViewsOpen && selectedDocumentId !== null` -> clears document selection.
   - Note: `ViewsPopover` listens to `Escape` in bubble phase (`stopPropagation` only works if capture didn't eat it; `!isViewsOpen` guards items 5–7). Under the new Draw Dock design, **Escape must never close the Dock**; instead, while the Dock is open, Escape cancels an in-progress drag/gesture -> closes any open menu/dialog -> returns from temporary/toggle tool (`hand`/`eraser`/creation tool) to previous/`select` -> deselects annotations.

3. **Camera Mouse Modes (`CameraRig.tsx:504-590`):**
   - `OrbitControls` `mouseButtons`:
     - When `activeDrawTool === null`: obeys `mouseMode` (`pan`: `LEFT=PAN, RIGHT=ROTATE`; `orbit`: `LEFT=ROTATE, RIGHT=PAN`; `locked`: `LEFT=PAN, RIGHT=PAN` with `enableRotate=false`).
     - When `activeDrawTool !== null`: sets `LEFT=undefined` and `touches.ONE=undefined`, while preserving `MIDDLE=PAN`, `RIGHT=ROTATE` (in Pan mode) / `PAN` (in Orbit/Locked), `touches.TWO=DOLLY_PAN`, wheel zoom, and `enableRotate={mouseMode !== 'locked'}`.
   - `OrbitControls` `enabled` becomes `false` whenever `isDrawingStroke` (or any board handle / note / photo / doc / rope drag) is active.
   - Note for new **Hand** / held **Space**: `DrawingsLayer`'s catch plane must bypass drawing interaction (`return` early without `stopPropagation`) when `activeTool === 'hand'` or temporary `Space`-hand is held, and `CameraRig.tsx` must treat `isHandActive` just like `activeDrawTool === null` for `LEFT`/`touches.ONE` so Hand strictly follows `mouseMode` (pans in `pan`/`locked`, orbits in `orbit`).

4. **Rope Mode Interaction (`Toolbar.tsx`, `App.tsx`, `DrawingsLayer.tsx`):**
   - `useRopesStore.ts` manages `ropeMode`. Toggling Rope (`R` or toolbar button) clears `activeTool = null`; opening Draw clears `ropeMode = false`. Both `Board.tsx` and `DrawingsLayer.tsx` block drawing actions while `ropeMode` is active.
   - **Rule to enforce with Draw Dock:** Mutual exclusion of interactive board modes — opening the Draw Dock or selecting any Draw tool sets `ropeMode = false` (and clears `pendingFrom`); activating Rope mode closes the Draw Dock (and resets `activeTool = null`, `editingTextBoxId = null`). Wait: what if `tool === null` / idle click selects an annotation on `Board.tsx`? It opens the Draw Dock with `'select'` tool, while in Rope mode `Board.tsx` (`!useRopesStore.getState().ropeMode`) will not auto-enter Draw Select.

5. **How `DrawingToolbarPopover` Opens Today:**
   - Rendered inside `Toolbar.tsx` (`<DrawingToolbarPopover anchorRef={drawBtnRef} deckRef={deckRef} />`) whenever `activeTool !== null`.
   - Uses `computeDrawingPopoverLayout` (fixed above bottom deck with 12px margins + `ResizeObserver` on deck) containing tools, shortcuts toggle, undo/redo, snap/lock toggles, and contextual properties all in one vertical card. Replacing it with a top-center **Draw Dock** + left **Properties Panel** (+ bottom-center or contextual **Actions** & hints) separates navigation/tools from styling cleanly and avoids crowding the bottom deck.

---

## d. Every Keyboard Shortcut in Use & Excalidraw Conflicts

Verified across `App.tsx`, `shortcutGuard.ts`, `Toolbar.tsx`, `ViewsPopover.tsx`, `TextBoxEditorOverlay.tsx`, `NoteEditorOverlay.tsx`, `PhotoOverlays.tsx`, `DocumentOverlays.tsx`, `DocumentsDialog.tsx`, `PagePickerDialog.tsx`, `ViewerModal.tsx`, `NoteViewer.tsx`, `PhotoViewer.tsx`, `DocumentViewer.tsx`, `SizePanel.tsx`, and `RopeOverlays.tsx`:

### Global App Shortcuts (`App.tsx`)
| Key | Current Behaviour | Guarded When | Conflicts With Draw Dock? |
|---|---|---|---|
| `1` – `6` (no mod/Alt) | Camera Presets (`1` Front, `2` Angled, `3` Top-Down, `4` Left, `5` Right, `6` Close-Up) | Viewers, editors, dialogs, inputs, dragging | **CONFLICT** -> Excalidraw `1` Select, `2` Rect, `3` Diamond, `4` Ellipse, `5` Arrow, `6` Line. Moves to `Alt+1..Alt+6` while Dock open. |
| `R` (no mod/Alt) | Toggle Rope connection mode | Same | **CONFLICT** -> Rectangle (`R` or `2`). Suspended while Dock open. |
| `D` (no mod/Alt) | Open PDF Documents Library | Same | **CONFLICT** -> Diamond (`D` or `3`). Suspended while Dock open. |
| `P` (no mod/Alt) | Open Photo Picker | Same | **CONFLICT** -> Draw (`P` or `7`). Suspended while Dock open (Image in Dock uses `9`). |
| `N` (no mod/Alt) | Create new Sticky Note at board center | Same | No conflict (Wait: check if `N` stays board shortcut — yes, Dock doesn't bind `N`). |
| `G` (no mod/Alt) | Toggle planning grid | Viewers, editors, dialogs, inputs | No conflict (`G` remains active). |
| `Z` (no mod/Alt) | Zoom to selected Note / Photo / Document | Viewers, editors, dialogs, inputs, `isColorPopoverOpen`, `isViewsOpen`, dragging | No conflict (`Z` remains active when Note/Photo/Doc selected; check `shouldTriggerNoteZoomShortcut`). |
| `[` / `]` / `PageUp` / `PageDown` | Flip PDF page when document stack selected | Viewers, editors, dialogs, inputs, dragging | No conflict. |
| `Enter` | Open read-only Viewer for selected Note/Photo/Document | Viewers, `editingNoteId`, dialogs, inputs, `ropeMode`, dragging | No conflict (`Alt/Ctrl/Shift` not held; when annotation or textbox editing needed, `Enter` in Draw Select on textbox could enter text edit or only work for Note/Photo/Doc — preserve `Enter` on Note/Photo/Doc when no annotation/input focused). |
| `Delete` | Delete selected Rope / Annotations / Document / Photo / Note | Viewers, editors, dialogs, inputs, dragging | Matches Excalidraw Delete! |
| `Backspace` | Delete selected Annotations ONLY (never Note/Photo/Doc/Rope) | Viewers, editors, dialogs, inputs, dragging | Matches Excalidraw Backspace! |
| `Ctrl+Z` / `Cmd+Z` | Global **Board-Size** Undo (Shift = Redo) | Viewers, editors, dialogs, inputs | Preserved untouched (`Ctrl+Z` / `Ctrl+Y` remain Board Size undo/redo). |
| `Ctrl+Y` / `Cmd+Y` | Global **Board-Size** Redo | Same | Preserved untouched. |
| `Ctrl+D` / `Cmd+D` | Duplicate selected annotations | Viewers, dialogs, inputs, open editors, dragging | Compatible! |
| `Ctrl+A` / `Cmd+A` | Select all annotations (`activeTool === 'select'`) | Same + `activeTool === 'select'` | Compatible (extend to work whenever Dock is open & in Select / or switch to Select + select all!). |
| `Escape` | Priority chain closing viewers/popovers/menus/selection/tool | Inside viewer/editor handled locally | Must NOT close the Draw Dock; cancels gesture -> closes menu -> returns to previous/Select -> deselects. |

### Modal / Local Component Shortcuts (Unchanged & Guarded)
- **ViewerModal / NoteViewer / PhotoViewer / DocumentViewer:** `Escape` close, `Tab` focus trap, Photo/Doc zoom/pan/page-turn keys (only when `activeViewer !== null`).
- **NoteEditorOverlay / TextBoxEditorOverlay / RopeOverlays / SizePanel / PhotoOverlays:** `Escape`, `Enter` inside inputs/contentEditable.
- **Proposed New Draw-Dock-Only Keys (when Dock is open & not typing/modal/dragging):**
  - `Q` (Lock), `H` (Hand toggle), `Space` (hold temporary Hand), `V` or `1` (Select), `R` or `2` (Rectangle), `D` or `3` (Diamond), `O` or `4` (Ellipse), `A` or `5` (Arrow), `L` or `6` (Line), `P` or `7` (Draw brush: pen/pencil/chalk), `T` or `8` (Text), `9` (Image picker), `E` or `0` (Eraser toggle), `I` (Eyedropper), `?` (Shortcuts dialog), `Ctrl+Alt+C` (Copy style — free), `Ctrl+Alt+V` (Paste style — free), `Alt+1`..`Alt+6` (Camera Presets while Dock is open).
  - None of `Q`, `H`, `V`, `O`, `A`, `L`, `T`, `E`, `I`, `0`, `7`–`9`, `Space`, `?`, `Ctrl+Alt+C`, `Ctrl+Alt+V`, or `Alt+1..6` conflict with any existing app key! (Note: `Alt+Drag` disables snapping while dragging pointer — `Alt+1..6` is a `keydown` on digit keys without pointer conflict.)

---

## e. Existing Tests Covering Drawing & Annotations

Verified by inspecting test files (`24` test files / `163` total passing tests across workspace in previous run):
1. `src/store/useDrawingsStore.test.ts` (`12` tests): canonical `annotations` store vs legacy `strokes`, fixed world coordinates across all 4 board resize handles, separate drawing undo/redo vs board-size undo/redo, Phase 1/2 storage migration & quota error handling, TextBox CRUD/persistence, multi-select + bound duplication + layer ordering + smart bindings persistence, `resolveAnnotationShortcutAction` guards (`Delete`/`Backspace`/`Ctrl+D`/`Ctrl+A`), auto-select + `toolLocked`, batched eraser undo/cancel, material/texture ref-counting & disposal, direct text live-draft undo batching & rich arrow persistence, live Sticky Note binding sync & deletion cleanup.
2. `src/utils/snapEngine.test.ts` (`6` tests): magnetic attachment targets vs freehand ignore, live move/resize/rotation tracking + delete detach, alignment guides + grid snap + `Alt` bypass, 8 handles + rotate + rotated hit-test + marquee + group move, Note/Photo/Document arrow bindings, rich arrow geometry & curved/elbow hit-testing.
3. `src/utils/annotationGeometry.test.ts` (`4` tests): shape bounds clamping + aspect-locked circle, outline/fill geometry for all 7 shapes, filled/open arrow geometry & endpoint handles, TextBox clamping/wrapping/texture ref-count disposal.
4. `src/utils/eraserEngine.test.ts` (`4` tests): zoom-scaled radius, stroke splitting preserving style, swept-capsule continuous erasing ignoring non-freehand shapes, tiny fragment removal.
5. `src/utils/strokeGeometry.test.ts` (`5` tests): ray-plane intersection, bounds clamping, point smoothing/jitter filtering, ribbon BufferGeometry + normal/UV generation, pointer capture/pinch/right-middle reject/cancel.
6. `src/components/ui/DrawingToolbarPopover.test.ts` (`5` tests): `computeDrawingPopoverLayout` viewport placement, safe margins, flips, and small-viewport maxHeight without clipping.

**Coverage gap identified:** No tests yet exist for `drawShortcuts.ts` (Dock-open/closed conflict resolution, modifier/typing guards), Dock tool state machine (`previousTool` restoration on Hand/Eraser toggle, temporary `Space` hand, `Eyedropper`, Escape ordering, Rope mutual exclusion), Properties Panel section applicability & multi-select `"Mixed"` state calculation, or `beboard.drawui.v1` persistence.
