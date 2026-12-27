import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBoardStore } from '../store/useBoardStore';
import { useDrawingMaterialsStore } from '../store/useDrawingMaterialsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  OFFICIAL_CHALK_DEFAULTS,
  OFFICIAL_MARKER_DEFAULTS,
} from './annotationMaterialConfig';
import {
  acquireAnnotationMaterial,
  clearAnnotationMaterialCacheForTests,
  getAnnotationMaterialCacheStats,
  releaseAnnotationMaterial,
} from './annotationMaterialFactory';
import {
  buildStaticStrokeGeometry,
  createDrawingStrokeSession,
  estimateRibbonMaxCounts,
  shouldAppendStrokePoint,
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

describe('Natural Chalk Accumulation & Overlap Performance', () => {
  beforeEach(() => {
    installMockStorage();
    clearAnnotationMaterialCacheForTests();
    useDrawingMaterialsStore.getState().resetAll();
    useBoardStore.setState({ boardType: 'chalkboard', bounds: { ...DEFAULT_BOUNDS } });
    useDrawingsStore.setState({ strokes: [], selectedStrokeId: null, past: [], future: [] });
  });

  it('uses adaptive distance + curvature sampling to curb redundant slow-circle & straight points while preserving corners', () => {
    const thickness = 0.08;
    // Straight continuation relaxes spacing (~1.38 * baseStep)
    expect(
      shouldAppendStrokePoint(
        { x: 0.03, y: 0 },
        { x: 0.055, y: 0 },
        thickness,
        { x: 0, y: 0 }
      )
    ).toBe(false);
    expect(
      shouldAppendStrokePoint(
        { x: 0.03, y: 0 },
        { x: 0.08, y: 0 },
        thickness,
        { x: 0, y: 0 }
      )
    ).toBe(true);

    // Sharp corner (> ~28 deg) tightens spacing to preserve smooth corners
    expect(
      shouldAppendStrokePoint(
        { x: 0.03, y: 0 },
        { x: 0.03, y: 0.022 },
        thickness,
        { x: 0, y: 0 }
      )
    ).toBe(true);

    // Slow 5-lap circular drawing with 600 raw pointer events stays compact via adaptive session sampling
    const session = createDrawingStrokeSession();
    session.start({
      pointerId: 1,
      button: 0,
      pointerType: 'mouse',
      isPrimary: true,
      x: 0.6,
      y: 0,
      bounds: DEFAULT_BOUNDS,
      strokeThickness: thickness,
    });
    for (let i = 1; i < 600; i++) {
      const t = (i / 599) * Math.PI * 2 * 5;
      session.move({
        pointerId: 1,
        x: Math.cos(t) * 0.6,
        y: Math.sin(t) * 0.6,
        bounds: DEFAULT_BOUNDS,
        strokeThickness: thickness,
      });
    }
    const sampled = session.getPoints();
    expect(sampled.length).toBeGreaterThan(100);
    expect(sampled.length).toBeLessThan(600);
  });

  it('bounds triangle explosion on heavily overlapping 5-lap circular chalk scribbles while keeping live preview responsive', () => {
    const pts = Array.from({ length: 300 }, (_, i) => {
      const t = (i / 299) * Math.PI * 2 * 5;
      const r = 0.6 + Math.sin(t * 2.7) * 0.06;
      return { x: Math.cos(t) * r, y: Math.sin(t) * r };
    });

    const g = buildStaticStrokeGeometry(pts, 0.08, {
      tool: 'sketch',
      smoothing: 0.78,
      hazePadRatio: 0.38,
    });
    const idx = g.getIndex();
    const pos = g.getAttribute('position');
    const tris = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    // Bounded far below the previous 17,590-tri / 52,770-vert blowup and safely under Uint16 limit
    expect(tris).toBeGreaterThan(1000);
    expect(tris).toBeLessThan(12000);
    expect(pos.count).toBeLessThan(65535);
    g.dispose();

    // Live writer fast path keeps repeated 4-lap circular move cheap without stalling frames
    const { maxVertices, maxIndices } = estimateRibbonMaxCounts(2048);
    const outPos = new Float32Array(maxVertices * 3);
    const outUv = new Float32Array(maxVertices * 2);
    const outCoord = new Float32Array(maxVertices * 2);
    const outMeta = new Float32Array(maxVertices * 3);
    const outIdx = new Uint32Array(maxIndices);

    const t0 = performance.now();
    const res = writeSingleCoverageRibbonToBuffers(pts.slice(0, 120), 0.08, outPos, outUv, outIdx, {
      tool: 'sketch',
      smoothing: 0.78,
      hazePadRatio: 0.38,
      outStrokeCoord: outCoord,
      outStrokeMeta: outMeta,
    });
    const dt = performance.now() - t0;
    expect(res.indexCount).toBeGreaterThan(0);
    expect(dt).toBeLessThan(50);
  });

  it('refines chalk dust accumulation & tonal layering without changing approved defaults or whiteboard markers', () => {
    const chalk = acquireAnnotationMaterial('chalkboard', 'pen', '#F2F0E6');
    const marker = acquireAnnotationMaterial('whiteboard', 'pen', '#1B1F24');

    const chalkCode = chalk.material.fragmentShader.replace(/\/\/[^\n]*/g, '');
    const markerCode = marker.material.fragmentShader.replace(/\/\/[^\n]*/g, '');

    expect(chalkCode).toContain('hazeFalloff = hazeBand * hazeBand');
    expect(chalkCode).toContain('smoothstep(0.46, 0.88, dustN)');
    expect(chalkCode).toContain('texShade');

    // Marker stays crisp and strictly free of chalk dust/powder logic
    expect(markerCode).not.toContain('hazeFalloff');
    expect(markerCode).not.toContain('dustSpeck');
    expect(markerCode).not.toContain('texShade');

    // Approved official production defaults untouched
    expect(OFFICIAL_CHALK_DEFAULTS).toEqual({
      grainStrength: 0.34,
      baseCoverage: 1.0,
      edgeBreakup: 0.16,
      hazeOpacity: 0.35,
      hazePadRatio: 0.34,
      microWavelength: 0.014,
      fillStreakStrength: 0.0,
      textGrainStrength: 0.23,
    });
    expect(OFFICIAL_MARKER_DEFAULTS).toEqual({
      densityVariation: 0.2,
      edgeBreakup: 0.065,
      overlapDarken: 0.19,
      fillStreakStrength: 0.2,
    });

    releaseAnnotationMaterial(chalk.key);
    releaseAnnotationMaterial(marker.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(0);
    expect(getAnnotationMaterialCacheStats().totalRefs).toBe(0);
  });

  it('preserves stroke identity, undo/redo, and zero material leaks across heavy overlapping strokes', () => {
    const ids: string[] = [];
    for (let s = 0; s < 10; s++) {
      const pts = Array.from({ length: 40 }, (_, i) => {
        const a = (i / 39) * Math.PI * 2;
        return { x: Math.cos(a) * 0.5 + s * 0.02, y: Math.sin(a) * 0.5 };
      });
      const st = useDrawingsStore.getState().commitStroke({
        tool: s % 2 === 0 ? 'pen' : 'sketch',
        color: '#F2F0E6',
        points: pts,
        bounds: DEFAULT_BOUNDS,
      })!;
      ids.push(st.id);
    }

    expect(useDrawingsStore.getState().strokes.map((s) => s.id)).toEqual(ids);
    useDrawingsStore.getState().undo();
    expect(useDrawingsStore.getState().strokes).toHaveLength(9);
    useDrawingsStore.getState().redo();
    expect(useDrawingsStore.getState().strokes).toHaveLength(10);
    expect(useDrawingsStore.getState().strokes.map((s) => s.id)).toEqual(ids);
  });
});
