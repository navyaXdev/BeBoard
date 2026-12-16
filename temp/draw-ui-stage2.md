# BeBoard Draw UI — Stage 2 Missing Excalidraw Style Properties Report

Per the Step 0 audit, the Draw Dock **only renders controls for properties that actually exist in `src/types/drawing.ts` today**. The following Excalidraw-compatible style properties are currently **missing** from the BeBoard data model and rendering pipeline, and should remain absent from the Properties Panel until implemented in Stage 2 in the recommended order below.

---

## Recommended Implementation Order

### 1. Shape & Freehand Stroke Style (`'solid' | 'dashed' | 'dotted'`)
- **Current state:** Only `ArrowAnnotation.lineStyle` supports `'solid' | 'dashed' | 'dotted'`; `ShapeAnnotation` (`rect`, `circle`, `ellipse`, `star`, `triangle`, `diamond`, `line`) and `FreehandStroke` always render solid outlines/ribbons.
- **Data-model change (`src/types/drawing.ts`):**
  - Rename/generalize `StrokeLineStyle = 'solid' | 'dashed' | 'dotted'`.
  - Add optional `strokeStyle?: StrokeLineStyle` to `ShapeAnnotation` (and optionally `FreehandStroke` if desired, or keep stroke style scoped to shapes + arrows + lines).
- **Migration (`useDrawingsStore.ts`):** Missing or invalid `strokeStyle` defaults to `'solid'` (existing saved shapes/strokes remain identical).
- **Rendering impact (`annotationGeometry.ts`, `DrawingsLayer.tsx`):**
  - Extract and reuse `appendDashedOrDottedPath` (already implemented for `ArrowAnnotation` in `annotationGeometry.ts`) inside `buildShapeOutlineGeometry` for closed polygons and `'line'`.
  - Include `shape.strokeStyle` in `CommittedShapeMesh` `useMemo` dependencies.
- **Tests:** Dash/dot vertex tessellation and bounds/hit-testing on open/closed shapes (`annotationGeometry.test.ts`), persistence round-trip (`useDrawingsStore.test.ts`), panel applicability (`'line'` & closed shapes vs `'freehand'`).

### 2. Rectangle Corner Roundness (`'sharp' | 'rounded'`)
- **Current state:** All `ShapeAnnotation` rectangles (`'rect'`) and `'paper'`/`'highlight'` text boxes have fixed geometry (rectangles are sharp 90° corners; `textBoxTextures.ts` hardcodes rounded canvas corners on paper/highlight). `ShapeAnnotation` has no `roundness` field.
- **Data-model change:** Add optional `edges?: 'sharp' | 'rounded'` (or `roundness?: number`) on `ShapeAnnotation` (applicable primarily to `'rect'`, `'diamond'`, and/or `TextAnnotation` bg cards).
- **Migration:** Missing value defaults to `'sharp'` on existing `'rect'`/`'diamond'` shapes so saved boards never alter geometry unexpectedly.
- **Rendering impact:**
  - `buildShapeOutlinePoints` / `buildShapeOutlineGeometry` & `buildShapeFillGeometry`: generate quadratic corner arcs for `'rect'` (and rounded vertices for `'diamond'`) with smooth UV/ribbon miter continuity.
  - `hitTestAnnotation`: update perimeter/inside checks if corners clip visibly, though rectangle box hit-testing with tolerance covers most cases.
- **Tests:** Rounded corner point count, finite +Z normals, fill triangulation validity, rotation + resize behavior, storage migration.

### 3. Shape Fill Style (`'solid' | 'hachure' | 'cross-hatch'`)
- **Current state:** `ShapeAnnotation.fillColor` renders exclusively as a uniform translucent fill (`MeshBasicMaterial` at `opacity * 0.42`).
- **Data-model change:** Add optional `fillStyle?: 'solid' | 'hachure' | 'cross-hatch'` on `ShapeAnnotation` (`shapeSupportsFill(shape) === true`).
- **Migration:** Missing/invalid `fillStyle` on saved filled shapes defaults to `'solid'`.
- **Rendering impact:**
  - Two viable GPU approaches on green felt:
    1. **Geometry line clipping (`buildShapeFillGeometry` / secondary `LineSegments` / thin ribbon quads):** clip diagonal hatch segments (45° for `hachure`, 45° + 135° for `cross-hatch`) against the unrotated shape polygon (circle/ellipse/rect/diamond/triangle/star) before applying center `rotation`, keeping sharp crisp vector strokes at every zoom without texture memory cost.
    2. Or **world-space shader hatch** on the fill mesh `ShaderMaterial` so resizing/zooming never stretches or blurs lines.
  - Vector geometry / shader approach preserves mipmap sharpness and keeps memory near zero.
- **Tests:** Hatch line generation clipping inside polygons (`rect`, `circle`, `triangle`, `star`), `'solid'` fallback migration, no fill rendered when `fillColor === null`.

### 4. Sloppiness / Sketch Roughness (`0 | 1 | 2` — Architect / Artist / Cartoonist)
- **Current state:** Shapes and arrows render mathematically clean straight/bezier geometry; only `chalk`/`pencil` freehand strokes have a textured alphaMap (`drawingMaterials.ts`).
- **Data-model change:** Add optional `roughness?: 0 | 1 | 2` (with optional deterministic `seed?: number`) on `ShapeAnnotation` and `ArrowAnnotation` (and optionally `FreehandStroke` grain intensity).
- **Migration:** Missing `roughness` defaults to `0` (exact clean geometry — preserves existing boards verbatim).
- **Rendering impact:**
  - Deterministic PRNG seeded by `ann.id` / `seed` generating subtle multi-pass offset splines along polygon edges and arrow curves (matching Excalidraw / `roughjs` style), cached inside `useMemo` per `ShapeAnnotation`/`ArrowAnnotation`.
  - Keep `seed` stable during drag/move so sketchy lines do not "boil" (shimmer randomly) while dragging objects.
- **Tests:** Deterministic output for same `(id, coords, roughness)`, `roughness === 0` backward-compatibility check, valid indexed meshes with finite bounds.

### 5. Unified Opacity Defaults for Next Created Item (Optional Minor Enhancement)
- **Current state:** `opacity` **already exists** on every annotation (`FreehandStroke`, `ShapeAnnotation`, `ArrowAnnotation`, `TextAnnotation`) and can be edited on selected items, though there is no pre-creation default `activeOpacity` slider in `useDrawingsStore.ts` (each tool starts at its preset default: `0.96` shape/arrow/pen, `0.92` chalk, `0.84` pencil, `1.0` textbox).
- **Data-model change:** Zero schema change needed; only UI/store `activeOpacity` default if desired.

---

## Stage 2 UI Gate Rule
Do **not** display **Fill style**, **Stroke style (on shapes/strokes)**, **Edges / Roundness**, or **Sloppiness** in the Draw Dock Properties Panel until the corresponding item above is implemented end-to-end in schema, migration, 3D geometry/renderer, and Vitest tests.
