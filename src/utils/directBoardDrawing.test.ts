import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBoardStore } from '../store/useBoardStore';
import {
  resolveEffectiveHazePadRatio,
  resolveEffectiveMaterialOverride,
  useDrawingMaterialsStore,
} from '../store/useDrawingMaterialsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { DEFAULT_BOUNDS } from '../types/board';
import { BOARD_FRONT_Z } from '../types/note';
import {
  acquireAnnotationMaterial,
  clearAnnotationMaterialCacheForTests,
  getAnnotationMaterialCacheStats,
  releaseAnnotationMaterial,
} from './annotationMaterialFactory';
import {
  LAYER_Z_MIN,
  LAYER_Z_SPAN,
  computeNextTopLayerSlot,
  layerSlot,
} from './layerOrder';
import {
  buildStaticStrokeGeometry,
  createDrawingStrokeSession,
  estimateRibbonMaxCounts,
  intersectRayWithBoardPlane,
  writeSingleCoverageRibbonToBuffers,
} from './strokeGeometry';

function installMockStorage() {
  const map = new Map<string, string>();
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
  vi.stubGlobal('window', {
    localStorage: storage,
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  });
}

describe('Direct-to-Board Drawing Rendering', () => {
  beforeEach(() => {
    installMockStorage();
    clearAnnotationMaterialCacheForTests();
    useDrawingMaterialsStore.getState().resetAll();
    useBoardStore.setState({ boardType: 'chalkboard', bounds: { ...DEFAULT_BOUNDS } });
    useDrawingsStore.setState({ strokes: [], selectedStrokeId: null, past: [], future: [] });
  });

  it('places live stroke and arrow previews at the exact committed layerSlot z and renderOrder (never floating at overlayZ)', () => {
    const oldFloatingOverlayZ = LAYER_Z_MIN + LAYER_Z_SPAN + 0.018;

    for (const existingCount of [0, 1, 5, 25, 100]) {
      const previewStroke = computeNextTopLayerSlot(existingCount, 'annotation');
      const committedStroke = layerSlot(existingCount, 'annotation', existingCount + 1);
      expect(previewStroke.z).toBe(committedStroke.z);
      expect(previewStroke.baseRenderOrder).toBe(committedStroke.baseRenderOrder);
      // Strictly above board front surface (0.001) & planning grid (0.004), never floating at overlayZ (0.319)
      expect(previewStroke.z).toBeGreaterThan(BOARD_FRONT_Z + 0.01);
      expect(previewStroke.z).toBeGreaterThan(0.004);
      expect(previewStroke.z).toBeLessThan(oldFloatingOverlayZ - 0.015);

      const previewArrow = computeNextTopLayerSlot(existingCount, 'arrow');
      const committedArrow = layerSlot(existingCount, 'arrow', existingCount + 1);
      expect(previewArrow.z).toBe(committedArrow.z);
      expect(previewArrow.baseRenderOrder).toBe(committedArrow.baseRenderOrder);
    }

    // Empty board sits right on LAYER_Z_MIN (0.015u), eliminating the 0.300u drop on pointer-up
    expect(computeNextTopLayerSlot(0, 'annotation').z).toBeCloseTo(LAYER_Z_MIN, 6);
  });

  it('raycasts angled pointer rays accurately onto the active stroke Z plane with zero parallax mismatch', () => {
    const targetSlot = computeNextTopLayerSlot(0, 'annotation');
    const origin = new THREE.Vector3(3.5, -2.0, 12.0);
    const targetOnStrokePlane = new THREE.Vector3(1.0, 0.5, targetSlot.z);
    const dir = targetOnStrokePlane.clone().sub(origin).normalize();
    const ray = new THREE.Ray(origin, dir);

    const hitOnStroke = intersectRayWithBoardPlane(ray, new THREE.Vector3(), targetSlot.z)!;
    const hitOnBoardFront = intersectRayWithBoardPlane(ray, new THREE.Vector3())!;

    // On targetSlot.z, hit matches exact intended world point (0.000000 error)
    expect(hitOnStroke.x).toBeCloseTo(1.0, 5);
    expect(hitOnStroke.y).toBeCloseTo(0.5, 5);
    // Demonstrates the parallax difference that previously caused cursor-to-ink drift on angled views
    expect(Math.hypot(hitOnBoardFront.x - hitOnStroke.x, hitOnBoardFront.y - hitOnStroke.y)).toBeGreaterThan(0.001);
  });

  it('keeps pointer down/move/up coordinates identical between live session and finalized stroke', () => {
    const session = createDrawingStrokeSession();
    const targetZ = computeNextTopLayerSlot(0, 'annotation').z;
    expect(targetZ).toBeCloseTo(LAYER_Z_MIN, 6);

    const started = session.start({
      pointerId: 1,
      button: 0,
      pointerType: 'mouse',
      isPrimary: true,
      x: -2.0,
      y: 0.4,
      bounds: DEFAULT_BOUNDS,
      strokeThickness: 0.08,
    });
    expect(started).toBe(true);
    expect(
      session.move({ pointerId: 1, x: -0.5, y: 0.8, bounds: DEFAULT_BOUNDS, strokeThickness: 0.08 })
    ).toBe(true);
    expect(
      session.move({ pointerId: 1, x: 1.2, y: 0.1, bounds: DEFAULT_BOUNDS, strokeThickness: 0.08 })
    ).toBe(true);

    const livePtsSnapshot = session.getPoints().map((p) => ({ ...p }));
    const finishedPts = session.finish({
      pointerId: 1,
      x: 2.0,
      y: -0.2,
      bounds: DEFAULT_BOUNDS,
      strokeThickness: 0.08,
    })!;
    expect(finishedPts.slice(0, livePtsSnapshot.length)).toEqual(livePtsSnapshot);

    const committed = useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      points: finishedPts,
      bounds: DEFAULT_BOUNDS,
      color: '#F2F0E6',
      thickness: 0.08,
      opacity: 0.95,
      smoothing: 0.45,
      pressureSensitive: false,
      grainSeed: 42.5,
      grainOffset: 0,
      preservePoints: true,
    })!;

    // Zero coordinate shift after commitStroke
    expect(committed.points).toEqual(finishedPts);
    expect(committed.grainSeed).toBe(42.5);
    expect(committed.grainOffset).toBe(0);

    // Undo / Redo still work cleanly
    useDrawingsStore.getState().undo();
    expect(useDrawingsStore.getState().strokes).toHaveLength(0);
    useDrawingsStore.getState().redo();
    expect(useDrawingsStore.getState().strokes).toHaveLength(1);
    expect(useDrawingsStore.getState().strokes[0].points).toEqual(finishedPts);
  });

  it('produces identical live preview and finalized geometry & material overrides on both board types', () => {
    const pts = [
      { x: -2, y: 0 },
      { x: -0.5, y: 0.35 },
      { x: 1.5, y: -0.25 },
    ];
    useDrawingMaterialsStore.getState().setChalkParam('hazePadRatio', 0.28);
    useDrawingMaterialsStore.getState().setMarkerParam('densityVariation', 0.26);

    for (const boardType of ['chalkboard', 'whiteboard'] as const) {
      const matState = useDrawingMaterialsStore.getState();
      const hazePadRatio = resolveEffectiveHazePadRatio(
        boardType,
        matState.chalk,
        matState.comparisonMode,
        'pen'
      );
      const ovr = resolveEffectiveMaterialOverride(
        boardType,
        matState.chalk,
        matState.marker,
        matState.comparisonMode,
        'pen'
      );

      const { maxVertices, maxIndices } = estimateRibbonMaxCounts(64);
      const pos = new Float32Array(maxVertices * 3);
      const uv = new Float32Array(maxVertices * 2);
      const coord = new Float32Array(maxVertices * 2);
      const meta = new Float32Array(maxVertices * 3);
      const idx = new Uint16Array(maxIndices);

      const liveRes = writeSingleCoverageRibbonToBuffers(pts, 0.08, pos, uv, idx, {
        tool: 'pen',
        smoothing: 0.45,
        pressureSensitive: false,
        grainSeed: 77,
        grainOffset: 0,
        opacity: 0.9,
        hazePadRatio,
        outStrokeCoord: coord,
        outStrokeMeta: meta,
      });

      const finalGeom = buildStaticStrokeGeometry(pts, 0.08, {
        tool: 'pen',
        smoothing: 0.45,
        pressureSensitive: false,
        grainSeed: 77,
        grainOffset: 0,
        opacity: 0.9,
        hazePadRatio,
      });

      const fPos = finalGeom.getAttribute('position');
      const fCoord = finalGeom.getAttribute('aStrokeCoord');
      expect(liveRes.vertexCount).toBe(fPos.count);
      for (let i = 0; i < liveRes.vertexCount; i++) {
        expect(pos[i * 3]).toBeCloseTo(fPos.getX(i), 5);
        expect(pos[i * 3 + 1]).toBeCloseTo(fPos.getY(i), 5);
        expect(coord[i * 2]).toBeCloseTo(fCoord.getX(i), 5);
        expect(coord[i * 2 + 1]).toBeCloseTo(fCoord.getY(i), 5);
      }

      const mat = acquireAnnotationMaterial(boardType, 'pen', '#F2F0E6', ovr);
      expect(mat.material.userData.isChalk).toBe(boardType === 'chalkboard');
      releaseAnnotationMaterial(mat.key);
      finalGeom.dispose();
    }

    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(0);
    expect(getAnnotationMaterialCacheStats().totalRefs).toBe(0);
  });
});
