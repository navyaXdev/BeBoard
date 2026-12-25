import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  DEFAULT_ERASER_THICKNESS,
  DEFAULT_PEN_SETTINGS,
  DEFAULT_SKETCH_SETTINGS,
  DRAWINGS_STORAGE_KEY,
  MAX_ERASER_THICKNESS,
  MAX_STROKE_THICKNESS,
  MIN_ERASER_THICKNESS,
  MIN_STROKE_THICKNESS,
  clampEraserThickness,
  computeEraserPreviewDiameterPx,
} from '../types/drawing';
import { BOARD_FRONT_Z, NEW_NOTE_FORMAT } from '../types/note';
import { eraseStrokesWithCapsule } from '../utils/eraserEngine';
import { buildLayersPanelRows } from '../utils/layersPanelModel';
import {
  buildStaticStrokeGeometry,
  clampPointToBoardBounds,
  createDrawingStrokeSession,
  findHitStroke,
  intersectRayWithBoardPlane,
} from '../utils/strokeGeometry';
import { resetZOrderWatermarkForTests } from '../utils/zOrder';
import { useBoardStore } from './useBoardStore';
import { useDrawingsStore } from './useDrawingsStore';
import { useLayerHistoryStore } from './useLayerHistoryStore';
import { useNotesStore } from './useNotesStore';

function installMockStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  } as Storage;
  vi.stubGlobal('window', { localStorage: storage });
  return map;
}

describe('BeBoard Freehand Drawing System (Pen, Sketch, Eraser)', () => {
  beforeEach(() => {
    installMockStorage();
    resetZOrderWatermarkForTests();
    useBoardStore.setState({ bounds: { ...DEFAULT_BOUNDS }, past: [], future: [] });
    useNotesStore.setState({ notes: [], selectedNoteId: null });
    useLayerHistoryStore.setState({ past: [], future: [], hoveredLayerItem: null });
    useDrawingsStore.setState({
      strokes: [],
      past: [],
      future: [],
      metadataParsedOk: true,
      isDrawOpen: false,
      interactionMode: 'pen',
      lastBrushTool: 'pen',
      selectedStrokeId: null,
      draggingStrokeId: null,
      isDrawingActive: false,
      gestureBeforeSnapshot: null,
      statusMessage: null,
      penSettings: { ...DEFAULT_PEN_SETTINGS },
      sketchSettings: { ...DEFAULT_SKETCH_SETTINGS },
      eraserThickness: 0.26,
      recentColors: [],
    });
  });

  it('creates Pen and Sketch strokes, preserves existing stroke thicknesses when tool defaults change, and builds +Z geometries', () => {
    const store = useDrawingsStore.getState();

    // Create a Pen stroke with default thickness & custom color + pressure
    store.updateToolSettings('pen', { color: '#7CC6FE', thickness: 0.09, opacity: 0.95 });
    const penStroke = store.commitStroke({
      tool: 'pen',
      points: [
        { x: -3, y: 1, pressure: 0.4 },
        { x: -1, y: 1.5, pressure: 0.8 },
        { x: 1, y: 1, pressure: 0.6 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;

    expect(penStroke.tool).toBe('pen');
    expect(penStroke.color).toBe('#7CC6FE');
    expect(penStroke.thickness).toBeCloseTo(0.09, 4);

    // Changing pen tool defaults afterward must NOT mutate existing strokes
    store.updateToolSettings('pen', { thickness: 0.22, color: '#E05A47' });
    const existingPen = useDrawingsStore.getState().strokes.find((s) => s.id === penStroke.id)!;
    expect(existingPen.thickness).toBeCloseTo(0.09, 4);
    expect(existingPen.color).toBe('#7CC6FE');

    // Create a Sketch stroke with stronger smoothing & sketch thickness
    store.updateToolSettings('sketch', { color: '#F4DF7D', thickness: 0.12, smoothing: 0.85 });
    const sketchStroke = store.commitStroke({
      tool: 'sketch',
      points: [
        { x: -2, y: -1, pressure: 0.3 },
        { x: 0, y: -0.5, pressure: 0.7 },
        { x: 2, y: -1.2, pressure: 0.9 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;

    expect(sketchStroke.tool).toBe('sketch');
    expect(sketchStroke.smoothing).toBeCloseTo(0.85, 4);

    // Build real 3D geometry for both Pen and Sketch and assert +Z normals
    for (const s of [existingPen, sketchStroke]) {
      const geom = buildStaticStrokeGeometry(s.points, s.thickness, {
        tool: s.tool,
        smoothing: s.smoothing,
        pressureSensitive: s.pressureSensitive,
      });
      const normAttr = geom.getAttribute('normal');
      expect(geom.getAttribute('position').count).toBeGreaterThan(4);
      for (let i = 0; i < normAttr.count; i++) {
        expect(normAttr.getZ(i)).toBeCloseTo(1, 5);
      }
      geom.dispose();
    }

    // Clamp bounds for numeric thickness boundaries
    store.updateToolSettings('pen', { thickness: 99 });
    expect(useDrawingsStore.getState().penSettings.thickness).toBe(MAX_STROKE_THICKNESS);
    store.updateToolSettings('pen', { thickness: 0.0001 });
    expect(useDrawingsStore.getState().penSettings.thickness).toBe(MIN_STROKE_THICKNESS);
  });

  it('partially erases strokes into valid surviving segments, erases multiple strokes atomically, and preserves unaffected strokes & items', () => {
    // Also place a sticky note on board to confirm erasing never touches board items
    useNotesStore.setState({
      notes: [
        {
          id: 'safe-note',
          text: 'Must survive eraser',
          color: 'yellow',
          x: 0,
          y: 0,
          rotation: 0,
          zIndex: 1,
          createdAt: 1,
          ...NEW_NOTE_FORMAT,
          runs: [],
          blocks: [],
        },
      ],
    });

    const store = useDrawingsStore.getState();
    store.setEraserThickness(0.4);
    expect(useDrawingsStore.getState().eraserThickness).toBeCloseTo(0.4, 4);

    store.setEraserThickness(9.0);
    expect(useDrawingsStore.getState().eraserThickness).toBe(MAX_ERASER_THICKNESS);
    store.setEraserThickness(0.001);
    expect(useDrawingsStore.getState().eraserThickness).toBe(MIN_ERASER_THICKNESS);
    store.setEraserThickness(0.4);

    // Horizontal stroke A (-4..+4 at y=1) -> will be split in half!
    const strokeA = store.commitStroke({
      tool: 'pen',
      color: '#F2F0E6',
      thickness: 0.06,
      points: [
        { x: -4, y: 1 },
        { x: 4, y: 1 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;

    // Horizontal stroke B (-1..+1 at y=0) -> inside eraser vertical pass, wholly wiped!
    store.commitStroke({
      tool: 'sketch',
      color: '#F4DF7D',
      thickness: 0.06,
      points: [
        { x: -0.2, y: 0 },
        { x: 0.2, y: 0 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;

    // Untouched stroke C far away at y=-3
    const strokeC = store.commitStroke({
      tool: 'pen',
      color: '#7AE582',
      thickness: 0.06,
      points: [
        { x: -3, y: -3 },
        { x: 3, y: -3 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;

    // Erase across x = 0 from y = -1 to y = 2 in ONE gesture
    store.beginEraseGesture();
    store.applyEraseSegment({ x: 0, y: -1 }, { x: 0, y: 2 });
    const committed = store.endEraseGesture();
    expect(committed).toBe(true);

    const remaining = useDrawingsStore.getState().strokes;
    // strokeA split into 2 pieces + untouched strokeC = 3 strokes (strokeB erased!)
    expect(remaining.length).toBe(3);

    const splitA = remaining.filter((s) => s.color === '#F2F0E6');
    expect(splitA).toHaveLength(2);
    expect(splitA[0].points[0].x).toBeCloseTo(-4, 3);
    expect(splitA[0].points[1].x).toBeLessThan(-0.15);
    expect(splitA[1].points[0].x).toBeGreaterThan(0.15);
    expect(splitA[1].points[1].x).toBeCloseTo(4, 3);

    const untouchedC = remaining.find((s) => s.id === strokeC.id)!;
    expect(untouchedC.points[0]).toEqual({ x: -3, y: -3 });
    expect(untouchedC.points[1]).toEqual({ x: 3, y: -3 });

    // Sticky note completely untouched
    expect(useNotesStore.getState().notes).toHaveLength(1);
    expect(strokeA.id).toBeTruthy();

    // Pure capsule sanity check
    const pureRes = eraseStrokesWithCapsule(
      [untouchedC],
      { x: 0, y: 2 },
      { x: 0, y: 3 },
      0.3
    );
    expect(pureRes.changed).toBe(false);
    expect(pureRes.strokes[0]).toBe(untouchedC);

    // Undo restores all 3 original pre-erase strokes atomically; Redo re-applies erase
    expect(useDrawingsStore.getState().undo()).toBe(true);
    expect(useDrawingsStore.getState().strokes).toHaveLength(3);
    expect(useDrawingsStore.getState().strokes.find((s) => s.id === strokeA.id)?.points).toHaveLength(2);

    expect(useDrawingsStore.getState().redo()).toBe(true);
    expect(useDrawingsStore.getState().strokes.filter((s) => s.color === '#F2F0E6')).toHaveLength(2);
  });

  it('supports 0.1u to 5.0u eraser sizing, safe clamping, proportional preview scaling, and full 2.5u radius erase', () => {
    expect(MIN_ERASER_THICKNESS).toBe(0.1);
    expect(MAX_ERASER_THICKNESS).toBe(5.0);
    expect(DEFAULT_ERASER_THICKNESS).toBe(0.26);

    const store = useDrawingsStore.getState();
    expect(useDrawingsStore.getState().eraserThickness).toBeCloseTo(0.26, 4);

    // Decimal values inside range
    store.setEraserThickness(1.35);
    expect(useDrawingsStore.getState().eraserThickness).toBeCloseTo(1.35, 4);
    store.setEraserThickness(3.75);
    expect(useDrawingsStore.getState().eraserThickness).toBeCloseTo(3.75, 4);
    store.setEraserThickness(5.0);
    expect(useDrawingsStore.getState().eraserThickness).toBe(5.0);

    // Clamping out-of-range & ignoring NaN/Infinity safely
    store.setEraserThickness(-2);
    expect(useDrawingsStore.getState().eraserThickness).toBe(0.1);
    store.setEraserThickness(99);
    expect(useDrawingsStore.getState().eraserThickness).toBe(5.0);
    store.setEraserThickness(Number.NaN);
    expect(useDrawingsStore.getState().eraserThickness).toBe(5.0);
    store.setEraserThickness(Number.POSITIVE_INFINITY);
    expect(useDrawingsStore.getState().eraserThickness).toBe(5.0);

    expect(clampEraserThickness(Number.NaN, 1.2)).toBe(1.2);
    expect(clampEraserThickness(-5)).toBe(0.1);
    expect(clampEraserThickness(12)).toBe(5.0);
    expect(clampEraserThickness(2.45)).toBe(2.45);

    // Proportional preview scaling without clipping at 5.0u
    const pxMin = computeEraserPreviewDiameterPx(0.1, 8, 84);
    const pxMid = computeEraserPreviewDiameterPx(2.55, 8, 84);
    const pxMax = computeEraserPreviewDiameterPx(5.0, 8, 84);
    expect(pxMin).toBe(8);
    expect(pxMid).toBe(46);
    expect(pxMax).toBe(84);
    expect(pxMin).toBeLessThan(pxMid);
    expect(pxMid).toBeLessThan(pxMax);

    // At 5.0u diameter (radius = 2.5u), erasing at (0,0) wipes stroke within radius 2.5u
    // while leaving a thin stroke at y = 2.75u (> 2.5 + 0.04*0.42) completely untouched.
    const innerStroke = store.commitStroke({
      tool: 'pen',
      color: '#F2F0E6',
      thickness: 0.04,
      points: [
        { x: -1.5, y: 2.0 },
        { x: 1.5, y: 2.0 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;
    const outerStroke = store.commitStroke({
      tool: 'pen',
      color: '#7AE582',
      thickness: 0.04,
      points: [
        { x: -1.5, y: 2.75 },
        { x: 1.5, y: 2.75 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;

    store.beginEraseGesture();
    store.applyEraseSegment({ x: 0, y: 0 }, { x: 0, y: 0 });
    expect(store.endEraseGesture()).toBe(true);

    const remaining = useDrawingsStore.getState().strokes;
    expect(remaining.some((s) => s.id === innerStroke.id)).toBe(false);
    expect(remaining.some((s) => s.id === outerStroke.id)).toBe(true);
  });

  it('supports editing selected strokes with Undo/Redo, persistence, board resize invariance, and layer ordering', () => {
    const store = useDrawingsStore.getState();
    const s1 = store.commitStroke({
      tool: 'pen',
      color: '#F2F0E6',
      thickness: 0.06,
      points: [
        { x: -2, y: 2 },
        { x: 2, y: 2 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;
    const s2 = store.commitStroke({
      tool: 'sketch',
      color: '#F4DF7D',
      thickness: 0.09,
      points: [
        { x: -2, y: 1.5 },
        { x: 2, y: 1.5 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;

    // Update color & thickness on selected stroke -> undoable!
    store.updateSelectedStroke(s1.id, { color: '#E05A47', thickness: 0.14 });
    expect(useDrawingsStore.getState().strokes[0].color).toBe('#E05A47');
    expect(useDrawingsStore.getState().strokes[0].thickness).toBeCloseTo(0.14, 4);

    expect(useDrawingsStore.getState().undo()).toBe(true);
    expect(useDrawingsStore.getState().strokes[0].color).toBe('#F2F0E6');
    expect(useDrawingsStore.getState().redo()).toBe(true);
    expect(useDrawingsStore.getState().strokes[0].color).toBe('#E05A47');

    // Layers Panel rows + Bring to Front / Send to Back
    const rowsBefore = buildLayersPanelRows({
      notes: [],
      photos: [],
      docs: [],
      docFiles: [],
      textBoxes: [],
      annotations: useDrawingsStore.getState().strokes,
    });
    expect(rowsBefore).toHaveLength(2);
    expect(rowsBefore[0].id).toBe(s2.id);
    expect(rowsBefore[0].subtitle).toBe('Drawing');
    expect(rowsBefore[0].label).toContain('Sketch Stroke');

    useLayerHistoryStore.getState().reorderItems([{ kind: 'annotation', id: s1.id }], 'front');
    const rowsAfterFront = buildLayersPanelRows({
      notes: [],
      photos: [],
      docs: [],
      docFiles: [],
      textBoxes: [],
      annotations: useDrawingsStore.getState().strokes,
    });
    expect(rowsAfterFront[0].id).toBe(s1.id);

    // Hit testing picks topmost stroke at overlapping point
    const hit = findHitStroke(useDrawingsStore.getState().strokes, 0, 1.75, 0.35);
    expect(hit?.id).toBe(s1.id);

    // Board resize must NOT shift or distort stored stroke world points
    useBoardStore.setState({ bounds: { left: -12, right: 12, top: 8, bottom: -8 } });
    expect(useDrawingsStore.getState().strokes[0].points[0]).toEqual({ x: -2, y: 2 });

    // Storage reload preserves strokes and resets panel closed
    useDrawingsStore.getState().openDrawPanel('sketch');
    expect(window.localStorage.getItem(DRAWINGS_STORAGE_KEY)).toContain(s1.id);
    useDrawingsStore.getState().hydrateFromStorage();
    expect(useDrawingsStore.getState().isDrawOpen).toBe(false);
    expect(useDrawingsStore.getState().strokes).toHaveLength(2);
    expect(useDrawingsStore.getState().strokes[0].color).toBe('#E05A47');
  });

  it('converts raycasting coordinates accurately onto BOARD_FRONT_Z and cancels incomplete strokes safely on pointercancel/pinch', () => {
    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    cam.position.set(0, 0, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();

    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(0, 0), cam);
    const centerHit = intersectRayWithBoardPlane(rc.ray)!;
    expect(centerHit.x).toBeCloseTo(0, 5);
    expect(centerHit.y).toBeCloseTo(0, 5);

    const parallelRay = new THREE.Ray(
      new THREE.Vector3(0, 0, BOARD_FRONT_Z + 1),
      new THREE.Vector3(1, 0, 0)
    );
    expect(intersectRayWithBoardPlane(parallelRay)).toBeNull();

    // Clamping keeps points neatly inside board margin
    const clamped = clampPointToBoardBounds(50, -50, DEFAULT_BOUNDS, 0.1);
    expect(clamped.x).toBeLessThan(DEFAULT_BOUNDS.right);
    expect(clamped.y).toBeGreaterThan(DEFAULT_BOUNDS.bottom);

    // Session lifecycle: reject non-primary/right-click, abort cleanly on cancel & 2nd-touch pinch
    const session = createDrawingStrokeSession();
    expect(
      session.start({
        pointerId: 1,
        button: 2,
        pointerType: 'mouse',
        isPrimary: true,
        x: 0,
        y: 0,
        bounds: DEFAULT_BOUNDS,
        strokeThickness: 0.06,
      })
    ).toBe(false);

    expect(
      session.start({
        pointerId: 1,
        button: 0,
        pointerType: 'touch',
        isPrimary: true,
        x: -1,
        y: 0,
        pressure: 0.7,
        bounds: DEFAULT_BOUNDS,
        strokeThickness: 0.06,
      })
    ).toBe(true);
    session.move({
      pointerId: 1,
      x: 1,
      y: 0,
      pressure: 0.8,
      bounds: DEFAULT_BOUNDS,
      strokeThickness: 0.06,
    });
    expect(session.getPoints()).toHaveLength(2);

    // 2nd finger down triggers pinch abort -> discards incomplete stroke!
    expect(session.registerExtraPointerDown(2)).toBe(true);
    expect(session.getActivePointerId()).toBeNull();
    expect(session.getPoints()).toHaveLength(0);
    expect(
      session.finish({
        pointerId: 1,
        x: 1.5,
        y: 0,
        bounds: DEFAULT_BOUNDS,
        strokeThickness: 0.06,
      })
    ).toBeNull();

    // Explicit cancel clears mid-stroke cleanly
    expect(
      session.start({
        pointerId: 3,
        button: 0,
        pointerType: 'pen',
        isPrimary: true,
        x: 0,
        y: 1,
        pressure: 0.65,
        bounds: DEFAULT_BOUNDS,
        strokeThickness: 0.06,
      })
    ).toBe(true);
    expect(session.cancel(3)).toBe(true);
    expect(session.getActivePointerId()).toBeNull();
  });
});
