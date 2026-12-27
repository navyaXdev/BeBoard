import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  DRAWINGS_STORAGE_KEY,
  DRAW_PREFS_STORAGE_KEY,
  type DrawingStroke,
  type StrokePoint,
} from '../types/drawing';
import {
  loadDrawPrefsFromStorage,
  loadDrawingsFromStorage,
  useDrawingsStore,
} from '../store/useDrawingsStore';
import { useThemeStore } from '../store/useThemeStore';
import {
  CHALK_PALETTE,
  CHALKBOARD_SURFACE_HEX,
  MARKER_ORANGE_CANDIDATES,
  MARKER_PALETTE,
  WHITEBOARD_SURFACE_HEX,
  computeColorContrastRatio,
  getAnnotationMaterialConfig,
  hashStringToSeed,
  isLowContrastOnBoard,
  resolveStrokeSeed,
} from './annotationMaterialConfig';
import {
  acquireAnnotationMaterial,
  clearAnnotationMaterialCacheForTests,
  getAnnotationMaterialCacheStats,
  getAnnotationMaterialRefCount,
  releaseAnnotationMaterial,
} from './annotationMaterialFactory';
import { eraseStrokesWithCapsule } from './eraserEngine';
import {
  buildStaticStrokeGeometry,
  computePolylineArcLengths,
  computeStrokeSpine,
  estimateRibbonMaxCounts,
  findHitStroke,
  getStrokeBoundingBox,
  writeSingleCoverageRibbonToBuffers,
  writeStrokeRibbonToBuffers,
} from './strokeGeometry';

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

interface Pt {
  x: number;
  y: number;
}

function triArea(a: Pt, b: Pt, c: Pt): number {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5;
}

function clipPolyHalfPlane(poly: Pt[], a: Pt, b: Pt): Pt[] {
  const out: Pt[] = [];
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const len = Math.hypot(ex, ey);
  if (len < 1e-10) return out;
  const cross = (p: Pt) => (ex * (p.y - a.y) - ey * (p.x - a.x)) / len;
  const eps = 1e-6;
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const dc = cross(cur);
    const dp = cross(prev);
    const curIn = dc >= -eps;
    const prevIn = dp >= -eps;
    if (curIn !== prevIn) {
      const denom = dp - dc;
      if (Math.abs(denom) > 1e-12) {
        const t = Math.max(0, Math.min(1, dp / denom));
        out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
      }
    }
    if (curIn) out.push(cur);
  }
  return out;
}

function triOverlapArea(t1: [Pt, Pt, Pt], t2: [Pt, Pt, Pt]): number {
  let poly: Pt[] = [t1[0], t1[1], t1[2]];
  const signed =
    (t2[1].x - t2[0].x) * (t2[2].y - t2[0].y) -
    (t2[1].y - t2[0].y) * (t2[2].x - t2[0].x);
  const clip = signed >= 0 ? t2 : [t2[0], t2[2], t2[1]];
  for (let i = 0; i < 3; i++) {
    poly = clipPolyHalfPlane(poly, clip[i], clip[(i + 1) % 3]);
    if (poly.length < 3) return 0;
  }
  let area = 0;
  for (let i = 1; i < poly.length - 1; i++) {
    area += triArea(poly[0], poly[i], poly[i + 1]);
  }
  return area;
}

function measureSelfOverlap(geom: THREE.BufferGeometry): {
  tris: number;
  overlapPairs: number;
  overlapArea: number;
} {
  const pos = geom.getAttribute('position');
  const idx = geom.getIndex();
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  const tris: Array<[Pt, Pt, Pt]> = [];
  for (let i = 0; i < triCount; i++) {
    const i0 = idx ? idx.getX(i * 3) : i * 3;
    const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    const a = { x: pos.getX(i0), y: pos.getY(i0) };
    const b = { x: pos.getX(i1), y: pos.getY(i1) };
    const c = { x: pos.getX(i2), y: pos.getY(i2) };
    if (triArea(a, b, c) > 1e-10) tris.push([a, b, c]);
  }
  let overlapPairs = 0;
  let overlapArea = 0;
  for (let i = 0; i < tris.length; i++) {
    for (let j = i + 1; j < tris.length; j++) {
      const a = triOverlapArea(tris[i], tris[j]);
      if (a > 1e-7) {
        overlapPairs++;
        overlapArea += a;
      }
    }
  }
  return { tris: tris.length, overlapPairs, overlapArea };
}

describe('Task 04 Stage 1 — Material-Aware Freehand Rendering', () => {
  beforeEach(() => {
    installMockStorage();
    clearAnnotationMaterialCacheForTests();
  });

  it('selects renderer config by boardType only, independent of light/dark UI theme', () => {
    useThemeStore.setState({ theme: 'light' });
    const chalkLight = getAnnotationMaterialConfig('chalkboard');
    const whiteLight = getAnnotationMaterialConfig('whiteboard');

    useThemeStore.setState({ theme: 'dark' });
    const chalkDark = getAnnotationMaterialConfig('chalkboard');
    const whiteDark = getAnnotationMaterialConfig('whiteboard');

    expect(chalkLight).toEqual(chalkDark);
    expect(whiteLight).toEqual(whiteDark);
    expect(getAnnotationMaterialConfig.length).toBe(1);

    // Distinct board-aware UI labels without changing stored tool values ('pen' | 'sketch')
    expect(chalkLight.toolLabels).toEqual({ pen: 'Chalk', sketch: 'Soft Chalk' });
    expect(whiteLight.toolLabels).toEqual({ pen: 'Fine Marker', sketch: 'Broad Marker' });
    expect(chalkLight.rendererKind).toBe('chalk');
    expect(whiteLight.rendererKind).toBe('marker');
    expect(chalkLight.colorPipeline).toBe('unlit-exact-srgb');
    expect(whiteLight.colorPipeline).toBe('unlit-exact-srgb');
  });

  it('produces deterministic seeds and loads legacy strokes & prefs without migration errors', () => {
    const s1 = hashStringToSeed('stroke-abc-123');
    const s2 = hashStringToSeed('stroke-abc-123');
    const s3 = hashStringToSeed('stroke-xyz-999');
    expect(s1).toBe(s2);
    expect(s1).not.toBe(s3);
    expect(resolveStrokeSeed({ id: 'legacy-1' })).toBe(hashStringToSeed('legacy-1'));
    expect(resolveStrokeSeed({ id: 'legacy-1', grainSeed: 42.5 })).toBe(42.5);

    // Legacy stroke JSON without grainSeed / grainOffset
    installMockStorage({
      [DRAWINGS_STORAGE_KEY]: JSON.stringify([
        {
          id: 'old-stroke',
          tool: 'sketch',
          color: '#F4DF7D',
          thickness: 0.08,
          opacity: 0.9,
          points: [
            { x: -1, y: 0 },
            { x: 1, y: 0.5 },
          ],
          smoothing: 0.78,
          pressureSensitive: true,
          zIndex: 1,
          createdAt: 1000,
        },
      ]),
      [DRAW_PREFS_STORAGE_KEY]: JSON.stringify({
        penSettings: {
          color: '#7CC6FE',
          thickness: 0.07,
          opacity: 1,
          smoothing: 0.45,
          pressureSensitive: true,
        },
        sketchSettings: {
          color: '#F6D860',
          thickness: 0.1,
          opacity: 0.92,
          smoothing: 0.78,
          pressureSensitive: true,
        },
        eraserThickness: 0.35,
      }),
    });

    const loaded = loadDrawingsFromStorage();
    expect(loaded.parsedOk).toBe(true);
    expect(loaded.strokes).toHaveLength(1);
    expect(loaded.strokes[0].tool).toBe('sketch');
    expect(loaded.strokes[0].grainSeed).toBeUndefined();
    expect(loaded.strokes[0].grainOffset).toBeUndefined();

    const prefs = loadDrawPrefsFromStorage();
    expect(prefs.byBoard?.chalkboard?.penSettings.color).toBe('#7CC6FE');
    expect(prefs.byBoard?.whiteboard?.penSettings.color).toBe('#1B1F24');
    expect(prefs.eraserThickness).toBeCloseTo(0.35, 4);
  });

  it('preserves exact grainOffset and grainSeed across eraser splits within 1e-3', () => {
    const orig: DrawingStroke = {
      id: 'grain-parent',
      tool: 'sketch',
      color: '#F2F0E6',
      thickness: 0.08,
      opacity: 0.95,
      points: [
        { x: -4, y: 0 },
        { x: -2, y: 0.8 },
        { x: 0, y: -0.4 },
        { x: 2, y: 0.6 },
        { x: 4, y: 0 },
      ],
      smoothing: 0.78,
      pressureSensitive: false,
      zIndex: 1,
      createdAt: 10,
      grainSeed: 314.15,
      grainOffset: 1.25,
    };

    const origSpine = computeStrokeSpine(orig.points, orig.smoothing);
    const origArc = computePolylineArcLengths(origSpine);

    // Erase straight down through x = 0 cutting the middle cleanly into 2 fragments
    const { strokes: fragments, changed } = eraseStrokesWithCapsule(
      [orig],
      { x: 0, y: -2 },
      { x: 0, y: 2 },
      0.6
    );
    expect(changed).toBe(true);
    expect(fragments.length).toBe(2);

    for (const frag of fragments) {
      expect(frag.grainSeed).toBe(314.15);
      const fragSpine = computeStrokeSpine(frag.points, frag.smoothing);
      const fragArc = computePolylineArcLengths(fragSpine);
      // Every surviving interior vertex that matches an original spine vertex must agree within 1e-3
      for (let i = 0; i < fragSpine.length; i++) {
        const fp = fragSpine[i];
        const fragGrainX = (frag.grainOffset ?? 0) + fragArc[i];
        const matchIdx = origSpine.findIndex(
          (op) => Math.hypot(op.x - fp.x, op.y - fp.y) < 1e-5
        );
        if (matchIdx >= 0) {
          const origGrainX = (orig.grainOffset ?? 0) + origArc[matchIdx];
          expect(Math.abs(fragGrainX - origGrainX)).toBeLessThan(1e-3);
        }
      }
    }
  });

  it('keeps clean hit geometry unpadded while visual chalk mesh carries dust haze pad', () => {
    const stroke: DrawingStroke = {
      id: 'haze-test',
      tool: 'pen',
      color: '#F2F0E6',
      thickness: 0.1,
      opacity: 1,
      points: [
        { x: -2, y: 0 },
        { x: 2, y: 0 },
      ],
      smoothing: 0,
      pressureSensitive: false,
      zIndex: 1,
      createdAt: 1,
    };

    const chalkPad = getAnnotationMaterialConfig('chalkboard').tools.pen.hazePadRatio;
    expect(chalkPad).toBeGreaterThan(0);

    const visualGeom = buildStaticStrokeGeometry(stroke.points, stroke.thickness, {
      tool: stroke.tool,
      smoothing: 0,
      pressureSensitive: false,
      hazePadRatio: chalkPad,
    });
    const hitGeom = buildStaticStrokeGeometry(stroke.points, stroke.thickness, {
      tool: stroke.tool,
      smoothing: 0,
      pressureSensitive: false,
      hazePadRatio: 0,
    });

    const getMaxAbsY = (g: THREE.BufferGeometry) => {
      const p = g.getAttribute('position');
      let m = 0;
      for (let i = 0; i < p.count; i++) m = Math.max(m, Math.abs(p.getY(i)));
      return m;
    };

    const hitHalfY = getMaxAbsY(hitGeom);
    const visHalfY = getMaxAbsY(visualGeom);
    expect(hitHalfY).toBeCloseTo(stroke.thickness * 0.5, 4);
    expect(visHalfY).toBeCloseTo(stroke.thickness * 0.5 * (1 + chalkPad), 4);
    expect(visHalfY).toBeGreaterThan(hitHalfY);

    // Hit-testing and bounding boxes stay on unpadded logical stroke thickness
    const bb = getStrokeBoundingBox(stroke);
    expect(bb.maxY).toBeCloseTo(0.06, 4);
    expect(findHitStroke([stroke], 0, 0.5, 0.02)).toBeNull();
    expect(findHitStroke([stroke], 0, 0.04, 0.02)?.id).toBe(stroke.id);

    visualGeom.dispose();
    hitGeom.dispose();
  });

  it('ref-counts shared materials by (boardType, tool, color), disposes at zero, and uses 0B grain textures', () => {
    const a = acquireAnnotationMaterial('chalkboard', 'pen', '#F2F0E6');
    const b = acquireAnnotationMaterial('chalkboard', 'pen', '#f2f0e6');
    expect(a.key).toBe(b.key);
    expect(a.material).toBe(b.material);
    expect(getAnnotationMaterialRefCount(a.key)).toBe(2);
    expect(getAnnotationMaterialCacheStats().grainTextureBytes).toBe(0);

    // Acquire new board material BEFORE releasing old (board switch zero-flash ordering)
    const c = acquireAnnotationMaterial('whiteboard', 'pen', '#F2F0E6');
    expect(c.key).not.toBe(a.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(2);

    releaseAnnotationMaterial(a.key);
    expect(getAnnotationMaterialRefCount(a.key)).toBe(1);
    releaseAnnotationMaterial(b.key);
    expect(getAnnotationMaterialRefCount(a.key)).toBe(0);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(1);

    releaseAnnotationMaterial(c.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(0);
    expect(getAnnotationMaterialCacheStats().disposedCount).toBe(2);
  });

  it('eliminates triangle self-overlap across all 5 stress cases', () => {
    const cases: Array<[string, StrokePoint[], number, number]> = [
      ['sharp-90', [{ x: -1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }], 0.24, 0],
      ['hairpin', [{ x: -1, y: 0 }, { x: 0.4, y: 0 }, { x: -1, y: 0.08 }], 0.24, 0],
      ['width>segLen', [{ x: 0, y: 0 }, { x: 0.05, y: 0 }, { x: 0.09, y: 0.05 }, { x: 0.14, y: 0 }], 0.30, 0],
      ['single-dot', [{ x: 0, y: 0 }], 0.24, 0],
      ['very-short', [{ x: 0, y: 0 }, { x: 0.02, y: 0.01 }], 0.24, 0],
    ];

    for (const [name, pts, w, smooth] of cases) {
      const g = buildStaticStrokeGeometry(pts, w, { smoothing: smooth });
      const m = measureSelfOverlap(g);
      console.log(`AFTER ${name}: tris=${m.tris} overlapPairs=${m.overlapPairs} overlapArea=${m.overlapArea.toFixed(6)}`);
      expect(m.tris).toBeGreaterThan(0);
      expect(m.overlapPairs).toBe(0);
      expect(m.overlapArea).toBeCloseTo(0, 6);
      g.dispose();
    }
  });

  it('meets contrast targets for chalk & marker palettes and flags low-contrast swaps', () => {
    for (const sw of CHALK_PALETTE) {
      expect(computeColorContrastRatio(sw.hex, CHALKBOARD_SURFACE_HEX)).toBeGreaterThanOrEqual(4.5);
    }
    for (const sw of MARKER_PALETTE) {
      expect(computeColorContrastRatio(sw.hex, WHITEBOARD_SURFACE_HEX)).toBeGreaterThanOrEqual(3.0);
    }
    for (const cand of MARKER_ORANGE_CANDIDATES) {
      expect(computeColorContrastRatio(cand.hex, WHITEBOARD_SURFACE_HEX)).toBeGreaterThanOrEqual(3.0);
    }
    // Cross-board low-contrast warnings
    expect(isLowContrastOnBoard('#1B1F24', 'chalkboard', 3.0)).toBe(true);
    expect(isLowContrastOnBoard('#F2F0E6', 'whiteboard', 3.0)).toBe(true);
    expect(isLowContrastOnBoard('#F2F0E6', 'chalkboard', 3.0)).toBe(false);
    expect(isLowContrastOnBoard('#1B1F24', 'whiteboard', 3.0)).toBe(false);
  });

  it('tracks independent per-board default brush colors in useDrawingsStore', () => {
    useDrawingsStore.getState().hydrateFromStorage();
    useDrawingsStore.getState().updateToolSettings('pen', { color: '#8EC9F2' }, 'chalkboard');
    useDrawingsStore.getState().updateToolSettings('pen', { color: '#1555B0' }, 'whiteboard');

    expect(useDrawingsStore.getState().getBrushSettingsForBoard('chalkboard', 'pen').color).toBe('#8EC9F2');
    expect(useDrawingsStore.getState().getBrushSettingsForBoard('whiteboard', 'pen').color).toBe('#1555B0');

    // Stored stroke colors remain untouched across board pref updates
    const st = useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      color: '#F2F0E6',
      points: [
        { x: -1, y: 0 },
        { x: 1, y: 0 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;
    expect(st.color).toBe('#F2F0E6');
    expect(st.grainSeed).toBeDefined();
    expect(st.grainOffset).toBe(0);
  });

  it('verifies watertightness (zero lost area) across 5 stress cases and a 1200-pt wiggly stroke', () => {
    const pointInTri = (px: number, py: number, t: [Pt, Pt, Pt]): boolean => {
      const c1 = (t[1].x - t[0].x) * (py - t[0].y) - (t[1].y - t[0].y) * (px - t[0].x);
      const c2 = (t[2].x - t[1].x) * (py - t[1].y) - (t[2].y - t[1].y) * (px - t[1].x);
      const c3 = (t[0].x - t[2].x) * (py - t[2].y) - (t[0].y - t[2].y) * (px - t[2].x);
      const hasNeg = c1 < -1e-7 || c2 < -1e-7 || c3 < -1e-7;
      const hasPos = c1 > 1e-7 || c2 > 1e-7 || c3 > 1e-7;
      return !(hasNeg && hasPos);
    };

    const extractTris = (pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, idx: THREE.BufferAttribute | null, count: number): Array<[Pt, Pt, Pt]> => {
      const tris: Array<[Pt, Pt, Pt]> = [];
      for (let i = 0; i < count; i += 3) {
        const i0 = idx ? idx.getX(i) : i;
        const i1 = idx ? idx.getX(i + 1) : i + 1;
        const i2 = idx ? idx.getX(i + 2) : i + 2;
        const a = { x: pos.getX(i0), y: pos.getY(i0) };
        const b = { x: pos.getX(i1), y: pos.getY(i1) };
        const c = { x: pos.getX(i2), y: pos.getY(i2) };
        if (triArea(a, b, c) > 1e-10) tris.push([a, b, c]);
      }
      return tris;
    };

    const checkWatertight = (name: string, pts: StrokePoint[], w: number, smooth: number) => {
      const { maxVertices, maxIndices } = estimateRibbonMaxCounts(Math.max(64, pts.length * 4));
      const rawPos = new Float32Array(maxVertices * 3);
      const rawUv = new Float32Array(maxVertices * 2);
      const rawIdx = new Uint32Array(maxIndices);
      const rawRes = writeStrokeRibbonToBuffers(pts, w, rawPos, rawUv, rawIdx, { smoothing: smooth });
      const rawTris = extractTris(
        new THREE.BufferAttribute(rawPos.subarray(0, rawRes.vertexCount * 3), 3),
        new THREE.BufferAttribute(rawIdx.subarray(0, rawRes.indexCount), 1),
        rawRes.indexCount
      );

      const cleanGeom = buildStaticStrokeGeometry(pts, w, { smoothing: smooth });
      const cleanTris = extractTris(
        cleanGeom.getAttribute('position'),
        cleanGeom.getIndex(),
        cleanGeom.getIndex()!.count
      );

      // Compute exact union coverage check on a deterministic grid across ALL cases
      // (including 1200-pt wiggly whose inner sine bends genuinely self-overlap in rawTris,
      // making rawTris sum area larger than the true single-coverage union area).
      const useGridWindow = pts.length > 10;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      if (useGridWindow) {
        // Test exact bounding region across 2 full sine crests/troughs (high curvature)
        minX = -4.0; maxX = -0.5; minY = -1.6; maxY = 1.6;
      } else {
        for (const t of rawTris) for (const p of t) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
      }
      const steps = useGridWindow ? 80 : 60;
      let missed = 0;
      let rawHits = 0;
      for (let gy = 0; gy < steps; gy++) {
        const py = minY + ((gy + 0.5) / steps) * (maxY - minY);
        for (let gx = 0; gx < steps; gx++) {
          const px = minX + ((gx + 0.5) / steps) * (maxX - minX);
          const inRaw = rawTris.some((t) => pointInTri(px, py, t));
          if (!inRaw) continue;
          rawHits++;
          const inClean = cleanTris.some((t) => pointInTri(px, py, t));
          if (!inClean) missed++;
        }
      }
      expect(rawHits).toBeGreaterThan(0);
      expect(missed).toBe(0);
      console.log(`WATERTIGHT ${name}: gridHits=${rawHits} missed=${missed} cleanTris=${cleanTris.length}`);
      cleanGeom.dispose();
    };

    checkWatertight('sharp-90', [{ x: -1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }], 0.24, 0);
    checkWatertight('hairpin', [{ x: -1, y: 0 }, { x: 0.4, y: 0 }, { x: -1, y: 0.08 }], 0.24, 0);
    checkWatertight('width>segLen', [{ x: 0, y: 0 }, { x: 0.05, y: 0 }, { x: 0.09, y: 0.05 }, { x: 0.14, y: 0 }], 0.3, 0);
    checkWatertight('single-dot', [{ x: 0, y: 0 }], 0.24, 0);
    checkWatertight('very-short', [{ x: 0, y: 0 }, { x: 0.02, y: 0.01 }], 0.24, 0);

    const wiggly: StrokePoint[] = Array.from({ length: 1200 }, (_, i) => ({
      x: -6 + (i / 1199) * 12,
      y: Math.sin(i * 0.06) * 1.4,
    }));
    checkWatertight('1200-pt-wiggly', wiggly, 0.08, 0.45);
  });

  it('aligns live preview single-coverage path and raycasts strictly unpadded hit geometry', () => {
    const pts: StrokePoint[] = [
      { x: -1, y: 0 },
      { x: 0.4, y: 0 },
      { x: -1, y: 0.08 },
    ];
    const { maxVertices, maxIndices } = estimateRibbonMaxCounts(64);
    const pos = new Float32Array(maxVertices * 3);
    const uv = new Float32Array(maxVertices * 2);
    const coord = new Float32Array(maxVertices * 2);
    const meta = new Float32Array(maxVertices * 3);
    const idx = new Uint32Array(maxIndices);
    const res = writeSingleCoverageRibbonToBuffers(pts, 0.24, pos, uv, idx, {
      smoothing: 0,
      grainSeed: 7,
      opacity: 0.85,
      outStrokeCoord: coord,
      outStrokeMeta: meta,
    });
    const liveGeom = new THREE.BufferGeometry();
    liveGeom.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, res.vertexCount * 3), 3));
    liveGeom.setIndex(new THREE.BufferAttribute(idx.subarray(0, res.indexCount), 1));
    expect(measureSelfOverlap(liveGeom).overlapPairs).toBe(0);
    liveGeom.dispose();

    // Raycast test: hitGeom (unpadded) vs padded haze band
    const chalkPad = getAnnotationMaterialConfig('chalkboard').tools.pen.hazePadRatio;
    const hitGeom = buildStaticStrokeGeometry([{ x: -2, y: 0 }, { x: 2, y: 0 }], 0.1, {
      smoothing: 0,
      hazePadRatio: 0,
    });
    const visGeom = buildStaticStrokeGeometry([{ x: -2, y: 0 }, { x: 2, y: 0 }], 0.1, {
      smoothing: 0,
      hazePadRatio: chalkPad,
    });
    const hitMesh = new THREE.Mesh(hitGeom);
    const visMesh = new THREE.Mesh(visGeom);
    const rc = new THREE.Raycaster();
    // Probe inside outer haze band (y = 0.058 lies between core halfW=0.05 and padded 0.064)
    rc.set(new THREE.Vector3(0, 0.058, 2), new THREE.Vector3(0, 0, -1));
    expect(rc.intersectObject(visMesh).length).toBeGreaterThan(0);
    expect(rc.intersectObject(hitMesh).length).toBe(0);
    // Probe inside core (y = 0.03)
    rc.set(new THREE.Vector3(0, 0.03, 2), new THREE.Vector3(0, 0, -1));
    expect(rc.intersectObject(hitMesh).length).toBeGreaterThan(0);
    hitGeom.dispose();
    visGeom.dispose();

    // Optional material override stays isolated in cache key & disposes cleanly
    const base = acquireAnnotationMaterial('chalkboard', 'pen', '#F2F0E6');
    const tuned = acquireAnnotationMaterial('chalkboard', 'pen', '#F2F0E6', { grainStrength: 0.9 });
    expect(tuned.key).not.toBe(base.key);
    releaseAnnotationMaterial(base.key);
    releaseAnnotationMaterial(tuned.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(0);
  });
});
