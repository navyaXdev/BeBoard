import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildArrowMeshData } from './arrowGeometry';
import {
  TEXTBOX_TEXTURE_BUDGET_BYTES,
  acquireBoardTextBoxTexture,
  buildBoardTextBoxTextureKey,
  clearBoardTextBoxTextureCacheForTests,
  getBoardTextBoxTextureCacheBytes,
  getBoardTextBoxTextureCacheSize,
  getBoardTextBoxTextureRefCount,
  releaseBoardTextBoxTexture,
  selectTextBoxResolutionTier,
} from './boardTextBoxTextures';
import {
  acquireAnnotationFillMaterial,
  acquireAnnotationMaterial,
  clearAnnotationMaterialCacheForTests,
  getAnnotationMaterialCacheStats,
  releaseAnnotationMaterial,
} from './annotationMaterialFactory';
import {
  OFFICIAL_CHALK_DEFAULTS,
  OFFICIAL_MARKER_DEFAULTS,
  getAnnotationMaterialConfig,
} from './annotationMaterialConfig';
import { buildBuiltInShapeGeometries } from './shapeGeometry';
import { buildStaticStrokeGeometry } from './strokeGeometry';

interface Pt {
  x: number;
  y: number;
}

const triArea = (a: Pt, b: Pt, c: Pt) =>
  Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5;

function clipHalf(poly: Pt[], a: Pt, b: Pt): Pt[] {
  const out: Pt[] = [];
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const len = Math.hypot(ex, ey);
  if (len < 1e-10) return out;
  const cross = (p: Pt) => (ex * (p.y - a.y) - ey * (p.x - a.x)) / len;
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const dc = cross(cur);
    const dp = cross(prev);
    const ci = dc >= -1e-6;
    const pi = dp >= -1e-6;
    if (ci !== pi && Math.abs(dp - dc) > 1e-12) {
      const t = Math.max(0, Math.min(1, dp / (dp - dc)));
      out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
    }
    if (ci) out.push(cur);
  }
  return out;
}

function triOverlap(t1: [Pt, Pt, Pt], t2: [Pt, Pt, Pt]): number {
  let poly: Pt[] = [t1[0], t1[1], t1[2]];
  const s =
    (t2[1].x - t2[0].x) * (t2[2].y - t2[0].y) -
    (t2[1].y - t2[0].y) * (t2[2].x - t2[0].x);
  const clip = s >= 0 ? t2 : [t2[0], t2[2], t2[1]];
  for (let i = 0; i < 3; i++) {
    poly = clipHalf(poly, clip[i], clip[(i + 1) % 3]);
    if (poly.length < 3) return 0;
  }
  let area = 0;
  for (let i = 1; i < poly.length - 1; i++) {
    area += triArea(poly[0], poly[i], poly[i + 1]);
  }
  return area;
}

function extractTris(geoms: Array<THREE.BufferGeometry | null>): Array<[Pt, Pt, Pt]> {
  const out: Array<[Pt, Pt, Pt]> = [];
  for (const g of geoms) {
    if (!g) continue;
    const pos = g.getAttribute('position');
    const idx = g.getIndex();
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;
      const a = { x: pos.getX(i0), y: pos.getY(i0) };
      const b = { x: pos.getX(i1), y: pos.getY(i1) };
      const c = { x: pos.getX(i2), y: pos.getY(i2) };
      if (triArea(a, b, c) > 1e-10) out.push([a, b, c]);
    }
  }
  return out;
}

function measureOverlap(geoms: Array<THREE.BufferGeometry | null>) {
  const tris = extractTris(geoms);
  let pairs = 0;
  let area = 0;
  for (let i = 0; i < tris.length; i++) {
    for (let j = i + 1; j < tris.length; j++) {
      const a = triOverlap(tris[i], tris[j]);
      if (a > 1e-7) {
        pairs++;
        area += a;
      }
    }
  }
  return { tris: tris.length, pairs, area };
}

function createFakeCanvasEnv() {
  const mockCtx = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    setLineDash: vi.fn(),
    measureText: (s: string) => ({ width: s.length * 10 }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4).fill(255),
    }),
    putImageData: vi.fn(),
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textBaseline: 'top',
    textAlign: 'left',
    globalAlpha: 1,
  };
  vi.stubGlobal('document', {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => mockCtx,
    }),
  });
}

describe('Task 04 Stage 2 — Arrows, Shapes, Dashes & Text Boxes', () => {
  beforeEach(() => {
    clearBoardTextBoxTextureCacheForTests();
    clearAnnotationMaterialCacheForTests();
    vi.unstubAllGlobals();
  });

  it('eliminates internal overlap on arrows (elbow, filled head, open head) and shapes (fill + outline)', () => {
    const elbowArrow = buildArrowMeshData(
      {
        nodes: [
          { id: 'a', x: -2, y: 0 },
          { id: 'b', x: 0, y: 0 },
          { id: 'c', x: 0, y: 2 },
        ],
        segments: [
          { id: 's1', kind: 'straight' },
          { id: 's2', kind: 'straight' },
        ],
        strokeWidth: 0.14,
        dashStyle: 'solid',
        lineCap: 'round',
        lineJoin: 'round',
        startHead: 'none',
        endHead: 'triangle',
        intermediateHead: 'none',
        arrowheadSize: 1.1,
      },
      { opacity: 0.8, seed: 11 }
    );
    const mElbow = measureOverlap([
      elbowArrow.shaftGeom,
      elbowArrow.headFillGeom,
      elbowArrow.headStrokeGeom,
    ]);
    console.log(`AFTER arrow-elbow-triangle: tris=${mElbow.tris} pairs=${mElbow.pairs} area=${mElbow.area.toFixed(6)}`);
    expect(mElbow.pairs).toBe(0);
    expect(mElbow.area).toBeCloseTo(0, 6);
    expect(elbowArrow.shaftGeom!.getAttribute('aStrokeCoord')).toBeDefined();
    expect(elbowArrow.shaftGeom!.getAttribute('aStrokeMeta')).toBeDefined();

    const openArrow = buildArrowMeshData(
      {
        nodes: [
          { id: 'a', x: -2, y: 0 },
          { id: 'b', x: 2, y: 0 },
        ],
        segments: [{ id: 's1', kind: 'straight' }],
        strokeWidth: 0.14,
        dashStyle: 'solid',
        lineCap: 'round',
        lineJoin: 'miter',
        startHead: 'open',
        endHead: 'open',
        intermediateHead: 'none',
        arrowheadSize: 1.1,
      },
      { opacity: 0.8, seed: 17 }
    );
    const mOpen = measureOverlap([
      openArrow.shaftGeom,
      openArrow.headFillGeom,
      openArrow.headStrokeGeom,
    ]);
    console.log(`AFTER arrow-double-open: tris=${mOpen.tris} pairs=${mOpen.pairs} area=${mOpen.area.toFixed(6)}`);
    expect(mOpen.pairs).toBe(0);
    expect(mOpen.area).toBeCloseTo(0, 6);

    const rectShape = buildBuiltInShapeGeometries('rectangle', 3, 2, {
      strokeWidth: 0.14,
      strokeDash: 'solid',
      cornerRadiusRatio: 0.15,
      arrowheadScale: 1,
      curveAmount: 0,
      opacity: 0.8,
      hasOutline: true,
      hazePadRatio: 0,
    });
    const mRect = measureOverlap([rectShape.fillGeom, rectShape.strokeGeom]);
    console.log(`AFTER shape-rect-fill+outline: tris=${mRect.tris} pairs=${mRect.pairs} area=${mRect.area.toFixed(6)}`);
    expect(mRect.pairs).toBe(0);
    expect(mRect.area).toBeCloseTo(0, 6);
    expect(rectShape.strokeGeom!.getAttribute('aStrokeCoord')).toBeDefined();

    const circleShape = buildBuiltInShapeGeometries('circle', 2.4, 2.4, {
      strokeWidth: 0.14,
      strokeDash: 'solid',
      cornerRadiusRatio: 0.15,
      arrowheadScale: 1,
      curveAmount: 0,
      opacity: 0.8,
      hasOutline: true,
      hazePadRatio: 0,
    });
    const mCircle = measureOverlap([circleShape.fillGeom, circleShape.strokeGeom]);
    console.log(`AFTER shape-circle-fill+outline: tris=${mCircle.tris} pairs=${mCircle.pairs} area=${mCircle.area.toFixed(6)}`);
    expect(mCircle.pairs).toBe(0);
    expect(mCircle.area).toBeCloseTo(0, 6);

    for (const g of [
      elbowArrow.shaftGeom,
      elbowArrow.headFillGeom,
      elbowArrow.headStrokeGeom,
      openArrow.shaftGeom,
      openArrow.headFillGeom,
      openArrow.headStrokeGeom,
      rectShape.fillGeom,
      rectShape.strokeGeom,
      circleShape.fillGeom,
      circleShape.strokeGeom,
    ]) {
      g?.dispose();
    }
  });

  it('advances aStrokeCoord.x continuously across dashed gaps for both shapes and arrows', () => {
    const dashedShape = buildBuiltInShapeGeometries('rectangle', 4, 2, {
      strokeWidth: 0.1,
      strokeDash: 'dashed',
      cornerRadiusRatio: 0,
      arrowheadScale: 1,
      curveAmount: 0,
      hasOutline: true,
    });
    const sCoord = dashedShape.strokeGeom!.getAttribute('aStrokeCoord');
    let maxArcShape = 0;
    for (let i = 0; i < sCoord.count; i++) {
      maxArcShape = Math.max(maxArcShape, sCoord.getX(i));
    }
    // Perimeter is 12u: continuous arc across dashes+gaps must span well past one dash (> 6u)
    expect(maxArcShape).toBeGreaterThan(8.0);
    dashedShape.fillGeom?.dispose();
    dashedShape.strokeGeom?.dispose();

    const dashedArrow = buildArrowMeshData({
      nodes: [
        { id: 'd0', x: -3, y: 0 },
        { id: 'd1', x: 3, y: 0 },
      ],
      segments: [{ id: 'ds0', kind: 'straight' }],
      strokeWidth: 0.1,
      dashStyle: 'dashed',
      lineCap: 'round',
      lineJoin: 'round',
      startHead: 'none',
      endHead: 'none',
      intermediateHead: 'none',
      arrowheadSize: 1,
    });
    const aCoord = dashedArrow.shaftGeom!.getAttribute('aStrokeCoord');
    let maxArcArrow = 0;
    for (let i = 0; i < aCoord.count; i++) {
      maxArcArrow = Math.max(maxArcArrow, aCoord.getX(i));
    }
    expect(maxArcArrow).toBeGreaterThan(5.0);
    dashedArrow.shaftGeom?.dispose();
  });

  it('includes boardType in TextBox cache key, enforces tier hysteresis, and keeps LRU from evicting in-use textures', () => {
    createFakeCanvasEnv();

    const baseBox = {
      text: 'Evidence note',
      color: '#F2F0E6',
      fontFamily: 'barlow-condensed' as const,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      blocks: [{ type: 'text' as const, checked: false }],
      textStyle: 'normal' as const,
      align: 'left' as const,
      backgroundColor: null,
      borderStyle: 'none' as const,
      borderColor: '#F2F0E6',
      textStrokeColor: null,
      runs: [],
      fontSize: 0.25,
      width: 2.0,
      height: 0.8,
    };

    const chalkKey = buildBoardTextBoxTextureKey(baseBox, 0, { boardType: 'chalkboard', pxPerUnit: 256 });
    const whiteKey = buildBoardTextBoxTextureKey(baseBox, 0, { boardType: 'whiteboard', pxPerUnit: 256 });
    const hiKey = buildBoardTextBoxTextureKey(baseBox, 0, { boardType: 'chalkboard', pxPerUnit: 512 });
    expect(chalkKey).not.toBe(whiteKey);
    expect(chalkKey).not.toBe(hiKey);

    // Tier hysteresis (+-15% band prevents boundary thrashing)
    expect(selectTextBoxResolutionTier(256, 256)).toBe(256);
    expect(selectTextBoxResolutionTier(290, 256)).toBe(256); // inside +15%
    expect(selectTextBoxResolutionTier(320, 256)).toBe(384); // crosses +15%
    expect(selectTextBoxResolutionTier(230, 384)).toBe(384); // inside -15%
    expect(selectTextBoxResolutionTier(200, 384)).toBe(256); // crosses -15%
    expect(selectTextBoxResolutionTier(450, 384)).toBe(512);
    expect(selectTextBoxResolutionTier(340, 512)).toBe(512);
    expect(selectTextBoxResolutionTier(310, 512)).toBe(384);

    // LRU cap: pinned (refCount > 0) texture MUST survive eviction when budget overflows
    const pinned = acquireBoardTextBoxTexture(
      { ...baseBox, text: 'Pinned box', width: 4.0, height: 2.0 },
      4,
      0,
      { boardType: 'chalkboard', pxPerUnit: 512 }
    );
    expect(pinned.texture).not.toBeNull();
    expect(getBoardTextBoxTextureRefCount(pinned.key)).toBe(1);

    // Create & immediately release several large textures exceeding 24 MiB budget
    for (let i = 0; i < 6; i++) {
      const tmp = acquireBoardTextBoxTexture(
        { ...baseBox, text: `Disposable ${i}`, width: 4.0, height: 2.0 },
        4,
        0,
        { boardType: 'whiteboard', pxPerUnit: 512 }
      );
      releaseBoardTextBoxTexture(tmp.key, false);
    }

    expect(getBoardTextBoxTextureRefCount(pinned.key)).toBe(1);
    expect(getBoardTextBoxTextureCacheBytes()).toBeLessThanOrEqual(
      TEXTBOX_TEXTURE_BUDGET_BYTES + 12 * 1024 * 1024
    );
    // Clean up pinned texture -> cache empties completely
    releaseBoardTextBoxTexture(pinned.key, false);
    expect(getBoardTextBoxTextureRefCount(pinned.key)).toBe(0);
    expect(getBoardTextBoxTextureCacheSize()).toBe(0);
  });

  it('keeps chalk fill and marker fill materials distinct, ref-counted, and properly disposed', () => {
    const cf = acquireAnnotationFillMaterial('chalkboard', '#C9A46A');
    const mf = acquireAnnotationFillMaterial('whiteboard', '#C9A46A');
    expect(cf.key).not.toBe(mf.key);
    expect(cf.material.userData.isChalk).toBe(true);
    expect(mf.material.userData.isChalk).toBe(false);
    expect(cf.material.customProgramCacheKey()).toBe('beboard-chalk-fill-v2');
    expect(mf.material.customProgramCacheKey()).toBe('beboard-marker-fill-v2');
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(2);

    releaseAnnotationMaterial(cf.key);
    releaseAnnotationMaterial(mf.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(0);
  });

  it('prevents dark seam overlap on chalkboard padded filled shapes (strict 0 overlap)', () => {
    const chalkPad = getAnnotationMaterialConfig('chalkboard').tools.pen.hazePadRatio;
    const chalkRect = buildBuiltInShapeGeometries('rounded-rectangle', 2.4, 1.4, {
      strokeWidth: 0.12,
      strokeDash: 'solid',
      cornerRadiusRatio: 0.18,
      arrowheadScale: 1,
      curveAmount: 0,
      opacity: 0.8,
      hasOutline: true,
      hazePadRatio: chalkPad,
    });
    const chalkCoreStroke = buildBuiltInShapeGeometries('rounded-rectangle', 2.4, 1.4, {
      strokeWidth: 0.12,
      strokeDash: 'solid',
      cornerRadiusRatio: 0.18,
      arrowheadScale: 1,
      curveAmount: 0,
      opacity: 0.8,
      hasOutline: true,
      hazePadRatio: 0,
    });
    // Fill must have strictly ZERO overlap with the 1.0x core outline (no 0.92x dark seam!)
    const m = measureOverlap([chalkRect.fillGeom, chalkCoreStroke.strokeGeom]);
    expect(m.pairs).toBe(0);
    expect(m.area).toBeCloseTo(0, 6);

    chalkRect.fillGeom?.dispose();
    chalkRect.strokeGeom?.dispose();
    chalkCoreStroke.fillGeom?.dispose();
    chalkCoreStroke.strokeGeom?.dispose();
  });

  it('keeps uniform radial across distance on semicircular caps (no flat tip pinch)', () => {
    const geom = buildStaticStrokeGeometry(
      [
        { x: -1, y: 0 },
        { x: 1, y: 0 },
      ],
      0.2,
      { smoothing: 0, hazePadRatio: 0.12 }
    );
    const pos = geom.getAttribute('position');
    const coord = geom.getAttribute('aStrokeCoord');
    const outerScale = 1.12;
    let tipVerts = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      // Outer cap apexes extend past x = -1 and x = +1
      if ((x < -1.08 || x > 1.08) && Math.abs(y) < 0.08) {
        tipVerts++;
        expect(Math.abs(coord.getY(i))).toBeCloseTo(outerScale, 4);
      }
    }
    expect(tipVerts).toBeGreaterThanOrEqual(2);
    geom.dispose();

    const arrow = buildArrowMeshData(
      {
        nodes: [
          { id: 'r0', x: -1, y: 0 },
          { id: 'r1', x: 1, y: 0 },
        ],
        segments: [{ id: 'rs0', kind: 'straight' }],
        strokeWidth: 0.2,
        dashStyle: 'solid',
        lineCap: 'round',
        lineJoin: 'round',
        startHead: 'none',
        endHead: 'none',
        intermediateHead: 'none',
        arrowheadSize: 1,
      },
      { hazePadRatio: 0.12 }
    );
    const aPos = arrow.shaftGeom!.getAttribute('position');
    const aCoord = arrow.shaftGeom!.getAttribute('aStrokeCoord');
    let aTipVerts = 0;
    for (let i = 0; i < aPos.count; i++) {
      const x = aPos.getX(i);
      const y = aPos.getY(i);
      if ((x < -1.08 || x > 1.08) && Math.abs(y) < 0.08) {
        aTipVerts++;
        expect(Math.abs(aCoord.getY(i))).toBeCloseTo(outerScale, 4);
      }
    }
    expect(aTipVerts).toBeGreaterThanOrEqual(2);
    arrow.shaftGeom?.dispose();
  });

  it('uses rotated FBM v2 shaders without discard, sign() jumps, or tonemapping', () => {
    const chalk = acquireAnnotationMaterial('chalkboard', 'pen', '#F2F0E6');
    const marker = acquireAnnotationMaterial('whiteboard', 'pen', '#1B1F24');
    const chalkFill = acquireAnnotationFillMaterial('chalkboard', '#8EC9F2');
    const markerFill = acquireAnnotationFillMaterial('whiteboard', '#1555B0');

    expect(chalk.material.customProgramCacheKey()).toBe('beboard-chalk-v2');
    expect(marker.material.customProgramCacheKey()).toBe('beboard-marker-v2');
    expect(chalkFill.material.customProgramCacheKey()).toBe('beboard-chalk-fill-v2');
    expect(markerFill.material.customProgramCacheKey()).toBe('beboard-marker-fill-v2');

    for (const mat of [chalk.material, marker.material, chalkFill.material, markerFill.material]) {
      const codeOnly = mat.fragmentShader.replace(/\/\/[^\n]*/g, '');
      expect(mat.toneMapped).toBe(false);
      expect(codeOnly).toContain('rotatedFbm3');
      expect(codeOnly).toContain('#include <colorspace_fragment>');
      expect(codeOnly).not.toContain('<tonemapping_fragment>');
      expect(codeOnly).not.toContain('sign(across)');
      expect(codeOnly).not.toContain('discard;');
    }

    releaseAnnotationMaterial(chalk.key);
    releaseAnnotationMaterial(marker.key);
    releaseAnnotationMaterial(chalkFill.key);
    releaseAnnotationMaterial(markerFill.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(0);
  });

  it('keeps small chalkboard text legible with coherent finish and skips opaque backgrounds', () => {
    let capturedAlpha: Uint8ClampedArray | null = null;
    const mockCtx = {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      strokeText: vi.fn(),
      setLineDash: vi.fn(),
      measureText: (s: string) => ({ width: s.length * 10 }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(255),
      }),
      putImageData: vi.fn((img: { data: Uint8ClampedArray }) => {
        capturedAlpha = new Uint8ClampedArray(img.data);
      }),
      shadowColor: '',
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      textBaseline: 'top',
      textAlign: 'left',
      globalAlpha: 1,
    };
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => mockCtx,
      }),
    });

    const base = {
      text: 'Small label',
      color: '#F2F0E6',
      fontFamily: 'barlow-condensed' as const,
      bold: true,
      italic: false,
      underline: false,
      strike: false,
      blocks: [{ type: 'text' as const, checked: false }],
      textStyle: 'normal' as const,
      align: 'left' as const,
      backgroundColor: null as string | null,
      borderStyle: 'none' as const,
      borderColor: '#F2F0E6',
      textStrokeColor: null,
      runs: [],
      fontSize: 0.16,
      width: 1.5,
      height: 0.5,
    };

    const res = acquireBoardTextBoxTexture(base, 4, 0, {
      boardType: 'chalkboard',
      pxPerUnit: 256,
      textGrainOverride: 0.23,
    });
    expect(capturedAlpha).not.toBeNull();
    let minAlpha = 255;
    for (let i = 3; i < capturedAlpha!.length; i += 4) {
      if (capturedAlpha![i] < minAlpha) minAlpha = capturedAlpha![i];
    }
    // Small glyphs retain >= 80% opacity even under chalk finish
    expect(minAlpha).toBeGreaterThanOrEqual(204);
    releaseBoardTextBoxTexture(res.key, false);

    // Opaque card background skips grain modulation completely
    mockCtx.putImageData.mockClear();
    const cardRes = acquireBoardTextBoxTexture(
      { ...base, backgroundColor: '#1E3E30' },
      4,
      0,
      { boardType: 'chalkboard', pxPerUnit: 256, textGrainOverride: 0.23 }
    );
    expect(mockCtx.putImageData).not.toHaveBeenCalled();
    releaseBoardTextBoxTexture(cardRes.key, false);
  });

  it('exposes exact approved official chalk and marker defaults as the single source of truth', () => {
    const expectedChalk = {
      grainStrength: 0.34,
      baseCoverage: 1.0,
      edgeBreakup: 0.16,
      hazeOpacity: 0.35,
      hazePadRatio: 0.34,
      microWavelength: 0.014,
      fillStreakStrength: 0.0,
      textGrainStrength: 0.23,
    };
    const expectedMarker = {
      densityVariation: 0.2,
      edgeBreakup: 0.065,
      overlapDarken: 0.19,
      fillStreakStrength: 0.2,
    };
    expect(OFFICIAL_CHALK_DEFAULTS).toEqual(expectedChalk);
    expect(OFFICIAL_MARKER_DEFAULTS).toEqual(expectedMarker);

    const chalkCfg = getAnnotationMaterialConfig('chalkboard').tools.pen;
    const markerCfg = getAnnotationMaterialConfig('whiteboard').tools.pen;
    expect(chalkCfg.grainStrength).toBe(expectedChalk.grainStrength);
    expect(chalkCfg.baseCoverage).toBe(expectedChalk.baseCoverage);
    expect(chalkCfg.edgeBreakup).toBe(expectedChalk.edgeBreakup);
    expect(chalkCfg.hazeOpacity).toBe(expectedChalk.hazeOpacity);
    expect(chalkCfg.hazePadRatio).toBe(expectedChalk.hazePadRatio);
    expect(chalkCfg.microWavelength).toBe(expectedChalk.microWavelength);
    expect(chalkCfg.fillStreakStrength).toBe(expectedChalk.fillStreakStrength);
    expect(chalkCfg.textGrainStrength).toBe(expectedChalk.textGrainStrength);

    expect(markerCfg.densityVariation).toBe(expectedMarker.densityVariation);
    expect(markerCfg.edgeBreakup).toBe(expectedMarker.edgeBreakup);
    expect(markerCfg.overlapDarken).toBe(expectedMarker.overlapDarken);
    expect(markerCfg.fillStreakStrength).toBe(expectedMarker.fillStreakStrength);
    expect(getAnnotationMaterialConfig('whiteboard').palette[4].hex).toBe('#C2590A');
  });
});
