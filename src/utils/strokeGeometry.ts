import * as THREE from 'three';
import type { BoardBounds } from '../types/board';
import {
  DRAWING_BOARD_MARGIN,
  type DrawingStroke,
  MAX_POINTS_PER_STROKE,
  type StrokePoint,
  type StrokeToolKind,
} from '../types/drawing';
import { BOARD_FRONT_Z } from '../types/note';

export const BOARD_DRAWING_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

const SCRATCH_DRAWING_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

/**
 * Intersects a Three.js world ray cleanly onto a board-parallel Z plane
 * (defaulting to `BOARD_FRONT_Z`, or the active stroke's exact `layerSlot.z`
 * so live drawing tracks the exact rendered ink plane with zero parallax shift).
 */
export function intersectRayWithBoardPlane(
  ray: THREE.Ray,
  scratchVec: THREE.Vector3 = new THREE.Vector3(),
  planeZ: number = BOARD_FRONT_Z
): StrokePoint | null {
  const plane =
    planeZ === BOARD_FRONT_Z
      ? BOARD_DRAWING_PLANE
      : SCRATCH_DRAWING_PLANE.setComponents(0, 0, 1, -planeZ);
  const hit = ray.intersectPlane(plane, scratchVec);
  if (!hit || !Number.isFinite(hit.x) || !Number.isFinite(hit.y)) {
    return null;
  }
  return { x: hit.x, y: hit.y };
}

/**
 * Clamps a world-space point inside the current board boundaries minus frame & stroke radius margin.
 */
export function clampPointToBoardBounds(
  x: number,
  y: number,
  bounds: BoardBounds,
  strokeThickness: number
): { x: number; y: number } {
  const halfW = Math.max(0.005, strokeThickness * 0.5);
  const margin = DRAWING_BOARD_MARGIN + halfW;
  const minX = bounds.left + margin;
  const maxX = bounds.right - margin;
  const minY = bounds.bottom + margin;
  const maxY = bounds.top - margin;

  return {
    x: minX > maxX ? (bounds.left + bounds.right) / 2 : Math.max(minX, Math.min(maxX, x)),
    y: minY > maxY ? (bounds.bottom + bounds.top) / 2 : Math.max(minY, Math.min(maxY, y)),
  };
}

export function normalizeStrokePressure(rawPressure: number | undefined): number | undefined {
  if (typeof rawPressure !== 'number' || !Number.isFinite(rawPressure)) return undefined;
  const clamped = Math.max(0.15, Math.min(1.0, rawPressure));
  return Math.round(clamped * 100) / 100;
}

export function shouldAppendStrokePoint(
  prev: StrokePoint | undefined,
  next: StrokePoint,
  strokeThickness: number,
  prevPrev?: StrokePoint
): boolean {
  if (!prev) return true;
  const dist = Math.hypot(next.x - prev.x, next.y - prev.y);
  // Base step scales naturally with brush thickness so slow circular scribbles never spam
  // hundreds of redundant collinear points while keeping curves smooth and gap-free.
  const baseStep = Math.max(0.016, Math.min(0.06, strokeThickness * 0.38));
  if (!prevPrev) {
    return dist >= baseStep;
  }

  const v1x = prev.x - prevPrev.x;
  const v1y = prev.y - prevPrev.y;
  const v2x = next.x - prev.x;
  const v2y = next.y - prev.y;
  const l1 = Math.hypot(v1x, v1y);
  const l2 = Math.hypot(v2x, v2y);
  if (l1 < 1e-6 || l2 < 1e-6) {
    return dist >= baseStep;
  }

  // Cosine of turn angle: tighten step on sharp corners/curves, relax on straight runs.
  const cosTurn = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
  const minStep =
    cosTurn < 0.88
      ? Math.max(0.012, baseStep * 0.62) // sharp corner or tight loop (> ~28 deg)
      : cosTurn > 0.992
        ? baseStep * 1.38 // nearly straight segment (< ~7 deg)
        : baseStep;
  return dist >= minStep;
}

function perpDist(pt: StrokePoint, a: StrokePoint, b: StrokePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
  return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
}

/**
 * Light Ramer-Douglas-Peucker simplification that preserves sharp corners and stylus pressure data.
 */
export function simplifyStrokePoints(
  points: ReadonlyArray<StrokePoint>,
  tolerance: number
): StrokePoint[] {
  if (points.length <= 2) {
    return points.map((p) => ({ ...p }));
  }

  let maxD = 0;
  let splitIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDist(points[i], first, last);
    if (d > maxD) {
      maxD = d;
      splitIdx = i;
    }
  }

  if (maxD > tolerance) {
    const left = simplifyStrokePoints(points.slice(0, splitIdx + 1), tolerance);
    const right = simplifyStrokePoints(points.slice(splitIdx), tolerance);
    return [...left.slice(0, -1), ...right];
  }
  return [{ ...first }, { ...last }];
}

function lerpPressure(a: number | undefined, b: number | undefined, t: number): number | undefined {
  if (a === undefined && b === undefined) return undefined;
  const pa = a ?? 0.5;
  const pb = b ?? 0.5;
  return pa + (pb - pa) * t;
}

/**
 * Applies Chaikin corner-cutting smoothing while strictly preserving endpoints and interpolating pressure.
 */
export function smoothStrokePoints(
  points: ReadonlyArray<StrokePoint>,
  passes = 2
): StrokePoint[] {
  if (points.length <= 2 || passes <= 0) {
    return points.map((p) => ({ ...p }));
  }

  let cur: StrokePoint[] = points.map((p) => ({ ...p }));
  const safePasses = Math.max(0, Math.min(4, Math.round(passes)));
  for (let pass = 0; pass < safePasses; pass++) {
    if (cur.length >= MAX_POINTS_PER_STROKE * 2) break;
    const next: StrokePoint[] = [{ ...cur[0] }];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i];
      const b = cur[i + 1];
      next.push({
        x: a.x * 0.75 + b.x * 0.25,
        y: a.y * 0.75 + b.y * 0.25,
        pressure: lerpPressure(a.pressure, b.pressure, 0.25),
      });
      next.push({
        x: a.x * 0.25 + b.x * 0.75,
        y: a.y * 0.25 + b.y * 0.75,
        pressure: lerpPressure(a.pressure, b.pressure, 0.75),
      });
    }
    next.push({ ...cur[cur.length - 1] });
    cur = next;
  }
  return cur;
}

/**
 * Canonical smoothing-pass mapping shared identically by geometry generation AND eraser
 * grain-offset calculation so fragments inherit exact arc-length coordinates.
 */
export function smoothingToPasses(smoothing: number): number {
  return smoothing <= 0.1 ? 0 : smoothing <= 0.45 ? 1 : smoothing <= 0.8 ? 2 : 3;
}

/**
 * Canonical smoothed polyline spine shared identically by ribbon rendering AND eraser splitting.
 */
export function computeStrokeSpine(
  rawPoints: ReadonlyArray<StrokePoint>,
  smoothing: number
): StrokePoint[] {
  if (rawPoints.length === 0) return [];
  if (rawPoints.length === 1) return [{ ...rawPoints[0] }];
  const deduped: StrokePoint[] = [{ ...rawPoints[0] }];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = deduped[deduped.length - 1];
    const cur = rawPoints[i];
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) > 1e-6) {
      deduped.push({ ...cur });
    }
  }
  if (deduped.length < 2) return deduped;
  return smoothStrokePoints(deduped, smoothingToPasses(smoothing));
}

/**
 * Canonical cumulative world-space arc-length array along a polyline.
 * Used identically by `writeStrokeRibbonToBuffers`, `buildStaticStrokeGeometry`, and `eraserEngine`.
 */
export function computePolylineArcLengths(
  points: ReadonlyArray<StrokePoint>
): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 1; i < points.length; i++) {
    out[i] =
      out[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return out;
}

const CAP_SEGMENTS = 8;

export interface RibbonWriteResult {
  vertexCount: number;
  indexCount: number;
}

export interface StrokeRibbonOptions {
  tool?: StrokeToolKind;
  smoothing?: number;
  pressureSensitive?: boolean;
  /** Cumulative world arc-length offset inherited from erased parent stroke (default 0) */
  grainOffset?: number;
  /** Deterministic object seed passed via `aStrokeMeta.y` (default 0) */
  grainSeed?: number;
  /** Stroke opacity passed via `aStrokeMeta.x` (default 1) */
  opacity?: number;
  /** Extra visual-only outward ribbon pad as fraction of half-width for chalk powder haze (default 0) */
  hazePadRatio?: number;
  /** Optional target buffer for `aStrokeCoord` (`vec2`: arcLenWorld, acrossNorm) */
  outStrokeCoord?: Float32Array;
  /** Optional target buffer for `aStrokeMeta` (`vec3`: opacity, seed, strokeWidth) */
  outStrokeMeta?: Float32Array;
}

export function estimateRibbonMaxCounts(maxSmoothPoints: number): {
  maxVertices: number;
  maxIndices: number;
} {
  const maxVertices = maxSmoothPoints * 2 + (CAP_SEGMENTS + 2) * 2 + 8;
  const maxIndices = maxSmoothPoints * 6 + CAP_SEGMENTS * 6 + 24;
  return { maxVertices, maxIndices };
}

function resolvePointHalfWidth(
  tool: StrokeToolKind,
  baseHalfWidth: number,
  point: StrokePoint,
  arcFraction: number,
  pressureSensitive: boolean
): number {
  let hw = baseHalfWidth;
  if (pressureSensitive && point.pressure !== undefined) {
    const pressureFactor = 0.55 + point.pressure * 0.85;
    hw *= pressureFactor;
  }
  if (tool === 'sketch') {
    const taperStart = Math.min(1, arcFraction / 0.08);
    const taperEnd = Math.min(1, (1 - arcFraction) / 0.08);
    const taper = 0.52 + 0.48 * Math.min(taperStart, taperEnd);
    const organic = 0.92 + 0.08 * Math.sin(arcFraction * Math.PI * 12);
    hw *= taper * organic;
  }
  return Math.max(0.003, hw);
}

function writeMetaAndCoord(
  v: number,
  arc: number,
  across: number,
  opacity: number,
  seed: number,
  strokeWidth: number,
  outStrokeCoord?: Float32Array,
  outStrokeMeta?: Float32Array
): void {
  if (outStrokeCoord) {
    outStrokeCoord[v * 2] = arc;
    outStrokeCoord[v * 2 + 1] = across;
  }
  if (outStrokeMeta) {
    outStrokeMeta[v * 3] = opacity;
    outStrokeMeta[v * 3 + 1] = seed;
    outStrokeMeta[v * 3 + 2] = strokeWidth;
  }
}

/**
 * Writes a continuous +Z-facing ribbon with smooth external round caps and exact
 * stroke-local grain coordinates (`aStrokeCoord` = `[arcLenWorld, acrossNorm]`,
 * `aStrokeMeta` = `[opacity, seed, strokeWidth]`) into pre-allocated buffers.
 * Zero allocations during live pointermove!
 */
export function writeStrokeRibbonToBuffers(
  rawPoints: ReadonlyArray<StrokePoint>,
  strokeThickness: number,
  outPos: Float32Array,
  outUv: Float32Array,
  outIndex: Uint32Array | Uint16Array,
  options: StrokeRibbonOptions = {}
): RibbonWriteResult {
  if (rawPoints.length === 0) {
    return { vertexCount: 0, indexCount: 0 };
  }

  const tool = options.tool ?? 'pen';
  const smoothing = options.smoothing ?? (tool === 'sketch' ? 0.78 : 0.45);
  const pressureSensitive = options.pressureSensitive ?? true;
  const grainOffset = Number.isFinite(options.grainOffset) ? options.grainOffset! : 0;
  const grainSeed = Number.isFinite(options.grainSeed) ? options.grainSeed! : 0;
  const opacity = Number.isFinite(options.opacity) ? options.opacity! : 1;
  const hazePadRatio = Math.max(0, Number.isFinite(options.hazePadRatio) ? options.hazePadRatio! : 0);
  const outerScale = 1 + hazePadRatio;
  const outStrokeCoord = options.outStrokeCoord;
  const outStrokeMeta = options.outStrokeMeta;

  const maxAllowedVerts = Math.floor(outPos.length / 3);
  const maxAllowedIdx = outIndex.length;
  const baseHalfW = Math.max(0.004, strokeThickness * 0.5);
  const wUnit = Math.max(0.008, baseHalfW * 2);

  const spine = computeStrokeSpine(rawPoints, smoothing);

  // Single-dot stroke (or collapsed zero-length stroke)
  if (spine.length === 1) {
    const p = spine[0];
    const hw = resolvePointHalfWidth(tool, baseHalfW, p, 0.5, pressureSensitive) * outerScale;
    const ringCount = 12;
    if (maxAllowedVerts < ringCount + 2 || maxAllowedIdx < ringCount * 3) {
      return { vertexCount: 0, indexCount: 0 };
    }
    outPos[0] = p.x;
    outPos[1] = p.y;
    outPos[2] = 0;
    outUv[0] = 0.5;
    outUv[1] = 0.5;
    writeMetaAndCoord(0, grainOffset, 0, opacity, grainSeed, strokeThickness, outStrokeCoord, outStrokeMeta);

    let v = 1;
    let idx = 0;
    for (let i = 0; i <= ringCount; i++) {
      const a = (i / ringCount) * Math.PI * 2;
      const dx = Math.cos(a) * hw;
      const dy = Math.sin(a) * hw;
      outPos[v * 3] = p.x + dx;
      outPos[v * 3 + 1] = p.y + dy;
      outPos[v * 3 + 2] = 0;
      outUv[v * 2] = 0.5 + 0.5 * Math.cos(a);
      outUv[v * 2 + 1] = 0.5 + 0.5 * Math.sin(a);
      writeMetaAndCoord(
        v,
        grainOffset + Math.cos(a) * (hw / outerScale),
        outerScale,
        opacity,
        grainSeed,
        strokeThickness,
        outStrokeCoord,
        outStrokeMeta
      );
      if (i > 0) {
        outIndex[idx++] = 0;
        outIndex[idx++] = v - 1;
        outIndex[idx++] = v;
      }
      v++;
    }
    return { vertexCount: v, indexCount: idx };
  }

  const cumLen = computePolylineArcLengths(spine);
  const totalLen = Math.max(1e-5, cumLen[spine.length - 1]);

  let v = 0;
  let idx = 0;
  const maxBodySpine = Math.min(
    spine.length,
    Math.floor((maxAllowedVerts - (CAP_SEGMENTS + 2) * 2) / 2)
  );
  if (maxBodySpine < 2) {
    return { vertexCount: 0, indexCount: 0 };
  }

  const firstDirRawX = spine[1].x - spine[0].x;
  const firstDirRawY = spine[1].y - spine[0].y;
  const firstLen = Math.hypot(firstDirRawX, firstDirRawY) || 1;
  const startTx = firstDirRawX / firstLen;
  const startTy = firstDirRawY / firstLen;
  const startCoreHw = resolvePointHalfWidth(tool, baseHalfW, spine[0], 0, pressureSensitive);
  const startHw = startCoreHw * outerScale;

  // Start round cap strictly OUTSIDE the start normal plane (+Z CCW)
  const startCenterIdx = v++;
  outPos[startCenterIdx * 3] = spine[0].x;
  outPos[startCenterIdx * 3 + 1] = spine[0].y;
  outPos[startCenterIdx * 3 + 2] = 0;
  outUv[startCenterIdx * 2] = 0;
  outUv[startCenterIdx * 2 + 1] = 0.5;
  writeMetaAndCoord(
    startCenterIdx,
    grainOffset,
    0,
    opacity,
    grainSeed,
    strokeThickness,
    outStrokeCoord,
    outStrokeMeta
  );

  const startBaseAngle = Math.atan2(startTy, startTx) + Math.PI * 0.5;
  for (let c = 0; c <= CAP_SEGMENTS; c++) {
    const theta = (c / CAP_SEGMENTS) * Math.PI;
    const a = startBaseAngle + theta;
    const vi = v++;
    outPos[vi * 3] = spine[0].x + Math.cos(a) * startHw;
    outPos[vi * 3 + 1] = spine[0].y + Math.sin(a) * startHw;
    outPos[vi * 3 + 2] = 0;
    outUv[vi * 2] = -Math.sin(theta) * 0.5;
    outUv[vi * 2 + 1] = 0.5 + 0.5 * Math.cos(theta);
    // Uniform radial magnitude along semicircular cap prevents the across=0 tip pinch / flat end
    writeMetaAndCoord(
      vi,
      grainOffset - Math.sin(theta) * startCoreHw,
      outerScale,
      opacity,
      grainSeed,
      strokeThickness,
      outStrokeCoord,
      outStrokeMeta
    );
    if (c > 0 && idx + 3 <= maxAllowedIdx) {
      outIndex[idx++] = startCenterIdx;
      outIndex[idx++] = vi - 1;
      outIndex[idx++] = vi;
    }
  }

  const bodyStartVert = v;
  let lastNx = -startTy;
  let lastNy = startTx;

  for (let i = 0; i < maxBodySpine; i++) {
    const cur = spine[i];
    const prev = i > 0 ? spine[i - 1] : cur;
    const next = i < maxBodySpine - 1 ? spine[i + 1] : cur;

    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    if (tLen > 1e-6) {
      tx /= tLen;
      ty /= tLen;
      lastNx = -ty;
      lastNy = tx;
    }

    const coreHw = resolvePointHalfWidth(
      tool,
      baseHalfW,
      cur,
      cumLen[i] / totalLen,
      pressureSensitive
    );
    const hw = coreHw * outerScale;
    const arcWorld = grainOffset + cumLen[i];
    const u = cumLen[i] / wUnit;

    const lv = v++;
    const rv = v++;
    outPos[lv * 3] = cur.x + lastNx * hw;
    outPos[lv * 3 + 1] = cur.y + lastNy * hw;
    outPos[lv * 3 + 2] = 0;
    outUv[lv * 2] = u;
    outUv[lv * 2 + 1] = 0;
    writeMetaAndCoord(
      lv,
      arcWorld,
      outerScale,
      opacity,
      grainSeed,
      strokeThickness,
      outStrokeCoord,
      outStrokeMeta
    );

    outPos[rv * 3] = cur.x - lastNx * hw;
    outPos[rv * 3 + 1] = cur.y - lastNy * hw;
    outPos[rv * 3 + 2] = 0;
    outUv[rv * 2] = u;
    outUv[rv * 2 + 1] = 1;
    writeMetaAndCoord(
      rv,
      arcWorld,
      -outerScale,
      opacity,
      grainSeed,
      strokeThickness,
      outStrokeCoord,
      outStrokeMeta
    );

    if (i > 0 && idx + 6 <= maxAllowedIdx) {
      const pL = bodyStartVert + (i - 1) * 2;
      const pR = pL + 1;
      outIndex[idx++] = pL;
      outIndex[idx++] = pR;
      outIndex[idx++] = rv;
      outIndex[idx++] = pL;
      outIndex[idx++] = rv;
      outIndex[idx++] = lv;
    }
  }

  // End round cap strictly OUTSIDE the end normal plane (+Z CCW)
  const lastIdx = maxBodySpine - 1;
  const endPt = spine[lastIdx];
  const prevEnd = spine[lastIdx - 1];
  const endDx = endPt.x - prevEnd.x;
  const endDy = endPt.y - prevEnd.y;
  const endLen = Math.hypot(endDx, endDy) || 1;
  const endTx = endDx / endLen;
  const endTy = endDy / endLen;
  const endCoreHw = resolvePointHalfWidth(
    tool,
    baseHalfW,
    endPt,
    cumLen[lastIdx] / totalLen,
    pressureSensitive
  );
  const endHw = endCoreHw * outerScale;
  const endArcWorld = grainOffset + cumLen[lastIdx];

  if (v + CAP_SEGMENTS + 2 <= maxAllowedVerts && idx + CAP_SEGMENTS * 3 <= maxAllowedIdx) {
    const endCenterIdx = v++;
    outPos[endCenterIdx * 3] = endPt.x;
    outPos[endCenterIdx * 3 + 1] = endPt.y;
    outPos[endCenterIdx * 3 + 2] = 0;
    outUv[endCenterIdx * 2] = cumLen[lastIdx] / wUnit;
    outUv[endCenterIdx * 2 + 1] = 0.5;
    writeMetaAndCoord(
      endCenterIdx,
      endArcWorld,
      0,
      opacity,
      grainSeed,
      strokeThickness,
      outStrokeCoord,
      outStrokeMeta
    );

    const endBaseAngle = Math.atan2(endTy, endTx) - Math.PI * 0.5;
    for (let c = 0; c <= CAP_SEGMENTS; c++) {
      const theta = (c / CAP_SEGMENTS) * Math.PI;
      const a = endBaseAngle + theta;
      const vi = v++;
      outPos[vi * 3] = endPt.x + Math.cos(a) * endHw;
      outPos[vi * 3 + 1] = endPt.y + Math.sin(a) * endHw;
      outPos[vi * 3 + 2] = 0;
      outUv[vi * 2] = cumLen[lastIdx] / wUnit + Math.sin(theta) * 0.5;
      outUv[vi * 2 + 1] = 0.5 - 0.5 * Math.cos(theta);
      // Uniform radial magnitude along semicircular cap prevents the across=0 tip pinch / flat end
      writeMetaAndCoord(
        vi,
        endArcWorld + Math.sin(theta) * endCoreHw,
        outerScale,
        opacity,
        grainSeed,
        strokeThickness,
        outStrokeCoord,
        outStrokeMeta
      );
      if (c > 0) {
        outIndex[idx++] = endCenterIdx;
        outIndex[idx++] = vi - 1;
        outIndex[idx++] = vi;
      }
    }
  }

  return { vertexCount: v, indexCount: idx };
}

// ---------------------------------------------------------------------------
// Single-coverage non-overlapping triangle clip pass (eliminates dark seams
// on sharp turns, hairpins, and width > segmentLength strokes while keeping
// exact interpolated `aStrokeCoord`, `uv`, and `aStrokeMeta`).
// ---------------------------------------------------------------------------

interface ClippedVertex {
  x: number;
  y: number;
  u: number;
  v: number;
  arc: number;
  across: number;
}

interface Tri2D {
  verts: [ClippedVertex, ClippedVertex, ClippedVertex];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function triSignedArea2(a: ClippedVertex, b: ClippedVertex, c: ClippedVertex): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function makeTri2D(a: ClippedVertex, b: ClippedVertex, c: ClippedVertex): Tri2D | null {
  const s = triSignedArea2(a, b, c);
  if (Math.abs(s) < 1e-8) return null;
  const v1 = s >= 0 ? b : c;
  const v2 = s >= 0 ? c : b;
  return {
    verts: [a, v1, v2],
    minX: Math.min(a.x, v1.x, v2.x),
    maxX: Math.max(a.x, v1.x, v2.x),
    minY: Math.min(a.y, v1.y, v2.y),
    maxY: Math.max(a.y, v1.y, v2.y),
  };
}

function lerpVertex(a: ClippedVertex, b: ClippedVertex, t: number): ClippedVertex {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    u: a.u + (b.u - a.u) * t,
    v: a.v + (b.v - a.v) * t,
    arc: a.arc + (b.arc - a.arc) * t,
    across: a.across + (b.across - a.across) * t,
  };
}

function clipPolyEdge(
  poly: ClippedVertex[],
  ea: ClippedVertex,
  eb: ClippedVertex,
  keepInside: boolean
): ClippedVertex[] {
  const out: ClippedVertex[] = [];
  if (poly.length === 0) return out;
  const ex = eb.x - ea.x;
  const ey = eb.y - ea.y;
  const len = Math.hypot(ex, ey);
  if (len < 1e-10) return out;
  const side = (p: ClippedVertex) => (ex * (p.y - ea.y) - ey * (p.x - ea.x)) / len;
  const eps = 1e-7;

  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const dc = side(cur);
    const dp = side(prev);
    const curIn = keepInside ? dc >= -eps : dc <= eps;
    const prevIn = keepInside ? dp >= -eps : dp <= eps;

    if (curIn !== prevIn) {
      const denom = dp - dc;
      if (Math.abs(denom) > 1e-12) {
        const t = Math.max(0, Math.min(1, dp / denom));
        out.push(lerpVertex(prev, cur, t));
      }
    }
    if (curIn) {
      out.push(cur);
    }
  }
  return out;
}

function subtractTriangle(candidate: Tri2D, existing: Tri2D): Tri2D[] {
  if (
    candidate.maxX <= existing.minX + 1e-7 ||
    candidate.minX >= existing.maxX - 1e-7 ||
    candidate.maxY <= existing.minY + 1e-7 ||
    candidate.minY >= existing.maxY - 1e-7
  ) {
    return [candidate];
  }

  let rem: ClippedVertex[] = [candidate.verts[0], candidate.verts[1], candidate.verts[2]];
  const pieces: ClippedVertex[][] = [];

  for (let e = 0; e < 3; e++) {
    const ea = existing.verts[e];
    const eb = existing.verts[(e + 1) % 3];
    const outside = clipPolyEdge(rem, ea, eb, false);
    if (outside.length >= 3) {
      pieces.push(outside);
    }
    rem = clipPolyEdge(rem, ea, eb, true);
    if (rem.length < 3) {
      // No interior intersection at all -> keep original candidate untouched
      return [candidate];
    }
  }

  // Verify the intersecting core actually has positive area before splitting
  let interArea = 0;
  for (let i = 1; i < rem.length - 1; i++) {
    interArea += Math.abs(triSignedArea2(rem[0], rem[i], rem[i + 1]));
  }
  if (interArea * 0.5 < 1e-7) {
    return [candidate];
  }

  const out: Tri2D[] = [];
  for (const poly of pieces) {
    for (let i = 1; i < poly.length - 1; i++) {
      const tri = makeTri2D(poly[0], poly[i], poly[i + 1]);
      if (tri) out.push(tri);
    }
  }
  return out;
}

function deduplicateRibbonOverlaps(
  positions: Float32Array,
  uvs: Float32Array,
  strokeCoords: Float32Array,
  indices: Uint32Array | Uint16Array,
  indexCount: number,
  opacity: number,
  seed: number,
  strokeWidth: number
): {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  strokeCoords: Float32Array;
  strokeMeta: Float32Array;
  indices: Uint16Array | Uint32Array;
  hadOverlap: boolean;
} {
  const triCount = Math.floor(indexCount / 3);
  if (triCount === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      strokeCoords: new Float32Array(0),
      strokeMeta: new Float32Array(0),
      indices: new Uint16Array(0),
      hadOverlap: false,
    };
  }

  // Uniform-grid spatial hash: O(N) broad phase instead of O(N^2) so 800 strokes &
  // 1200-pt wiggly live strokes stay fast.
  const cellSize = Math.max(0.08, strokeWidth * 2.5);
  const invCell = 1 / cellSize;
  const grid = new Map<number, number[]>();
  const hashCell = (cx: number, cy: number) => ((cx + 32768) << 16) ^ (cy + 32768);

  const insertTri = (triIdx: number, t: Tri2D) => {
    const x0 = Math.floor(t.minX * invCell);
    const x1 = Math.floor(t.maxX * invCell);
    const y0 = Math.floor(t.minY * invCell);
    const y1 = Math.floor(t.maxY * invCell);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const key = hashCell(cx, cy);
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(triIdx);
      }
    }
  };

  const accepted: Tri2D[] = [];
  let seenStamp = new Int32Array(Math.max(256, triCount * 4 + 256));
  let stamp = 0;
  let hadOverlap = false;
  // Only engage dense-pile bounding for large multi-lap scribbles (> 300 tris);
  // all normal strokes, sharp turns, hairpins, arrows, and shapes keep exact 0.000000 overlap.
  const isDensePile = triCount > 300;
  const maxAcceptedBudget = isDensePile
    ? Math.max(256, Math.ceil(triCount * 3.0) + 128)
    : Number.POSITIVE_INFINITY;
  const maxPendingPerTri = isDensePile ? 10 : Number.POSITIVE_INFINITY;

  const ensureStampSize = (idx: number) => {
    if (idx < seenStamp.length) return;
    const grown = new Int32Array(Math.max(seenStamp.length * 2, idx + 256));
    grown.set(seenStamp);
    seenStamp = grown;
  };

  const readVert = (vi: number): ClippedVertex => ({
    x: positions[vi * 3],
    y: positions[vi * 3 + 1],
    u: uvs[vi * 2],
    v: uvs[vi * 2 + 1],
    arc: strokeCoords[vi * 2],
    across: strokeCoords[vi * 2 + 1],
  });

  for (let t = 0; t < triCount; t++) {
    const baseTri = makeTri2D(
      readVert(indices[t * 3]),
      readVert(indices[t * 3 + 1]),
      readVert(indices[t * 3 + 2])
    );
    if (!baseTri) continue;

    // Dense self-overlapping pile guard: keep geometry strictly watertight without
    // letting repeated circular laps explode exponentially into 15,000+ sliver triangles.
    if (accepted.length >= maxAcceptedBudget) {
      const idxNew = accepted.length;
      accepted.push(baseTri);
      ensureStampSize(idxNew);
      insertTri(idxNew, baseTri);
      continue;
    }

    // Gather candidate existing triangles from overlapping spatial hash cells
    stamp++;
    const x0 = Math.floor(baseTri.minX * invCell);
    const x1 = Math.floor(baseTri.maxX * invCell);
    const y0 = Math.floor(baseTri.minY * invCell);
    const y1 = Math.floor(baseTri.maxY * invCell);
    const candidates: number[] = [];
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = grid.get(hashCell(cx, cy));
        if (!bucket) continue;
        for (let b = 0; b < bucket.length; b++) {
          const exIdx = bucket[b];
          ensureStampSize(exIdx);
          if (seenStamp[exIdx] === stamp) continue;
          seenStamp[exIdx] = stamp;
          candidates.push(exIdx);
        }
      }
    }

    let pending: Tri2D[] = [baseTri];
    for (let c = 0; c < candidates.length && pending.length > 0; c++) {
      if (pending.length >= maxPendingPerTri) break;
      const ex = accepted[candidates[c]];
      const nextPending: Tri2D[] = [];
      for (let p = 0; p < pending.length; p++) {
        const cur = pending[p];
        if (nextPending.length >= maxPendingPerTri) {
          nextPending.push(cur);
          continue;
        }
        const sub = subtractTriangle(cur, ex);
        if (sub.length !== 1 || sub[0] !== cur) {
          hadOverlap = true;
        }
        for (let k = 0; k < sub.length; k++) {
          nextPending.push(sub[k]);
        }
      }
      pending = nextPending;
    }

    for (let p = 0; p < pending.length; p++) {
      const idxNew = accepted.length;
      accepted.push(pending[p]);
      ensureStampSize(idxNew);
      insertTri(idxNew, pending[p]);
    }
  }

  const vertCount = accepted.length * 3;
  const outPos = new Float32Array(vertCount * 3);
  const outNorm = new Float32Array(vertCount * 3);
  const outUv = new Float32Array(vertCount * 2);
  const outCoord = new Float32Array(vertCount * 2);
  const outMeta = new Float32Array(vertCount * 3);
  const IndexArray = vertCount <= 65535 ? Uint16Array : Uint32Array;
  const outIdx = new IndexArray(vertCount);

  let vi = 0;
  for (let t = 0; t < accepted.length; t++) {
    const tri = accepted[t].verts;
    for (let k = 0; k < 3; k++) {
      const vert = tri[k];
      outPos[vi * 3] = vert.x;
      outPos[vi * 3 + 1] = vert.y;
      outPos[vi * 3 + 2] = 0;
      outNorm[vi * 3 + 2] = 1;
      outUv[vi * 2] = vert.u;
      outUv[vi * 2 + 1] = vert.v;
      outCoord[vi * 2] = vert.arc;
      outCoord[vi * 2 + 1] = vert.across;
      outMeta[vi * 3] = opacity;
      outMeta[vi * 3 + 1] = seed;
      outMeta[vi * 3 + 2] = strokeWidth;
      outIdx[vi] = vi;
      vi++;
    }
  }

  return {
    positions: outPos,
    normals: outNorm,
    uvs: outUv,
    strokeCoords: outCoord,
    strokeMeta: outMeta,
    indices: outIdx,
    hadOverlap,
  };
}

export interface RawTriangleInput {
  x: number;
  y: number;
  u: number;
  v: number;
  arc: number;
  across: number;
}

/**
 * Shared single-coverage helper for arrows, shapes, and open heads.
 * Eliminates internal overlapping triangles using the same O(N) spatial-hash clipper
 * as freehand strokes, preserving interpolated `aStrokeCoord` and `aStrokeMeta`.
 */
export function buildSingleCoverageGeometryFromTriangles(
  rawTris: ReadonlyArray<[RawTriangleInput, RawTriangleInput, RawTriangleInput]>,
  opacity: number,
  seed: number,
  strokeWidth: number
): { geometry: THREE.BufferGeometry | null; hadOverlap: boolean } {
  if (rawTris.length === 0) return { geometry: null, hadOverlap: false };
  const vertCount = rawTris.length * 3;
  const tmpPos = new Float32Array(vertCount * 3);
  const tmpUv = new Float32Array(vertCount * 2);
  const tmpCoord = new Float32Array(vertCount * 2);
  const tmpIdx = new Uint32Array(vertCount);

  let vi = 0;
  for (let i = 0; i < rawTris.length; i++) {
    const tri = rawTris[i];
    for (let k = 0; k < 3; k++) {
      const vt = tri[k];
      tmpPos[vi * 3] = vt.x;
      tmpPos[vi * 3 + 1] = vt.y;
      tmpPos[vi * 3 + 2] = 0;
      tmpUv[vi * 2] = vt.u;
      tmpUv[vi * 2 + 1] = vt.v;
      tmpCoord[vi * 2] = vt.arc;
      tmpCoord[vi * 2 + 1] = vt.across;
      tmpIdx[vi] = vi;
      vi++;
    }
  }

  const clean = deduplicateRibbonOverlaps(
    tmpPos,
    tmpUv,
    tmpCoord,
    tmpIdx,
    vertCount,
    opacity,
    seed,
    strokeWidth
  );
  if (clean.positions.length === 0) return { geometry: null, hadOverlap: clean.hadOverlap };

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(clean.positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(clean.normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(clean.uvs, 2));
  geom.setAttribute('aStrokeCoord', new THREE.BufferAttribute(clean.strokeCoords, 2));
  geom.setAttribute('aStrokeMeta', new THREE.BufferAttribute(clean.strokeMeta, 3));
  geom.setIndex(new THREE.BufferAttribute(clean.indices, 1));
  geom.computeBoundingSphere();
  return { geometry: geom, hadOverlap: clean.hadOverlap };
}

/**
 * Subtracts `maskTris` (e.g. a shape outline) from `targetTris` (e.g. a shape fill)
 * so fill and outline NEVER double-blend at opacity < 1, returning exact +Z CCW BufferGeometry.
 */
export function buildMaskedPolygonGeometry(
  targetTris: ReadonlyArray<[RawTriangleInput, RawTriangleInput, RawTriangleInput]>,
  maskTris: ReadonlyArray<[RawTriangleInput, RawTriangleInput, RawTriangleInput]>,
  opacity: number,
  seed: number,
  strokeWidth: number
): THREE.BufferGeometry | null {
  if (targetTris.length === 0) return null;

  const mask2D: Tri2D[] = [];
  for (const t of maskTris) {
    const tri = makeTri2D(t[0], t[1], t[2]);
    if (tri) mask2D.push(tri);
  }

  const cellSize = Math.max(0.12, strokeWidth * 2.5);
  const invCell = 1 / cellSize;
  const grid = new Map<number, number[]>();
  const hashCell = (cx: number, cy: number) => ((cx + 32768) << 16) ^ (cy + 32768);
  for (let i = 0; i < mask2D.length; i++) {
    const m = mask2D[i];
    const x0 = Math.floor(m.minX * invCell);
    const x1 = Math.floor(m.maxX * invCell);
    const y0 = Math.floor(m.minY * invCell);
    const y1 = Math.floor(m.maxY * invCell);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const key = hashCell(cx, cy);
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(i);
      }
    }
  }

  const seenStamp = new Int32Array(mask2D.length + 16);
  let stamp = 0;
  const outTris: Tri2D[] = [];

  for (const raw of targetTris) {
    const baseTri = makeTri2D(raw[0], raw[1], raw[2]);
    if (!baseTri) continue;
    if (mask2D.length === 0) {
      outTris.push(baseTri);
      continue;
    }

    stamp++;
    const x0 = Math.floor(baseTri.minX * invCell);
    const x1 = Math.floor(baseTri.maxX * invCell);
    const y0 = Math.floor(baseTri.minY * invCell);
    const y1 = Math.floor(baseTri.maxY * invCell);
    const cands: number[] = [];
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = grid.get(hashCell(cx, cy));
        if (!bucket) continue;
        for (let b = 0; b < bucket.length; b++) {
          const idx = bucket[b];
          if (seenStamp[idx] === stamp) continue;
          seenStamp[idx] = stamp;
          cands.push(idx);
        }
      }
    }

    let pending: Tri2D[] = [baseTri];
    for (let c = 0; c < cands.length && pending.length > 0; c++) {
      const m = mask2D[cands[c]];
      const next: Tri2D[] = [];
      for (let p = 0; p < pending.length; p++) {
        const sub = subtractTriangle(pending[p], m);
        for (let k = 0; k < sub.length; k++) next.push(sub[k]);
      }
      pending = next;
    }
    for (let p = 0; p < pending.length; p++) outTris.push(pending[p]);
  }

  if (outTris.length === 0) return null;
  const vertCount = outTris.length * 3;
  const outPos = new Float32Array(vertCount * 3);
  const outNorm = new Float32Array(vertCount * 3);
  const outUv = new Float32Array(vertCount * 2);
  const outCoord = new Float32Array(vertCount * 2);
  const outMeta = new Float32Array(vertCount * 3);
  const IndexArray = vertCount <= 65535 ? Uint16Array : Uint32Array;
  const outIdx = new IndexArray(vertCount);

  let vi = 0;
  for (let t = 0; t < outTris.length; t++) {
    const tri = outTris[t].verts;
    for (let k = 0; k < 3; k++) {
      const vt = tri[k];
      outPos[vi * 3] = vt.x;
      outPos[vi * 3 + 1] = vt.y;
      outPos[vi * 3 + 2] = 0;
      outNorm[vi * 3 + 2] = 1;
      outUv[vi * 2] = vt.u;
      outUv[vi * 2 + 1] = vt.v;
      outCoord[vi * 2] = vt.arc;
      outCoord[vi * 2 + 1] = vt.across;
      outMeta[vi * 3] = opacity;
      outMeta[vi * 3 + 1] = seed;
      outMeta[vi * 3 + 2] = strokeWidth;
      outIdx[vi] = vi;
      vi++;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  geom.setAttribute('aStrokeCoord', new THREE.BufferAttribute(outCoord, 2));
  geom.setAttribute('aStrokeMeta', new THREE.BufferAttribute(outMeta, 3));
  geom.setIndex(new THREE.BufferAttribute(outIdx, 1));
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Single-coverage ribbon writer for pre-allocated live preview buffers.
 * Runs exact triangle overlap elimination on short/medium strokes (`<= 300` tris) so
 * turns/hairpins stay seamless during drawing, and switches to the compact indexed
 * ribbon fast path on dense multi-lap active scribbles to maintain 60 FPS pointer tracking.
 * On pointer-up, `buildStaticStrokeGeometry` performs the bounded single-coverage pass once.
 */
const MAX_LIVE_DEDUP_INDICES = 900;

export function writeSingleCoverageRibbonToBuffers(
  rawPoints: ReadonlyArray<StrokePoint>,
  strokeThickness: number,
  outPos: Float32Array,
  outUv: Float32Array,
  outIndex: Uint32Array | Uint16Array,
  options: StrokeRibbonOptions = {}
): RibbonWriteResult {
  const baseRes = writeStrokeRibbonToBuffers(
    rawPoints,
    strokeThickness,
    outPos,
    outUv,
    outIndex,
    options
  );
  if (
    baseRes.indexCount === 0 ||
    baseRes.indexCount > MAX_LIVE_DEDUP_INDICES ||
    !options.outStrokeCoord ||
    !options.outStrokeMeta
  ) {
    return baseRes;
  }

  const opacity = Number.isFinite(options.opacity) ? options.opacity! : 1;
  const seed = Number.isFinite(options.grainSeed) ? options.grainSeed! : 0;
  const clean = deduplicateRibbonOverlaps(
    outPos,
    outUv,
    options.outStrokeCoord,
    outIndex,
    baseRes.indexCount,
    opacity,
    seed,
    strokeThickness
  );
  if (!clean.hadOverlap) {
    return baseRes;
  }

  const maxVerts = Math.floor(outPos.length / 3);
  const maxIdx = outIndex.length;
  const vertCount = Math.floor(clean.positions.length / 3);
  if (vertCount > maxVerts || clean.indices.length > maxIdx) {
    return baseRes;
  }

  outPos.set(clean.positions);
  outUv.set(clean.uvs);
  options.outStrokeCoord.set(clean.strokeCoords);
  options.outStrokeMeta.set(clean.strokeMeta);
  outIndex.set(clean.indices);
  return { vertexCount: vertCount, indexCount: clean.indices.length };
}

/**
 * Builds static committed stroke geometry with single-coverage overlap elimination
 * and stroke-local shader attributes (`aStrokeCoord`, `aStrokeMeta`).
 */
export function buildStaticStrokeGeometry(
  rawPoints: ReadonlyArray<StrokePoint>,
  strokeThickness: number,
  options: StrokeRibbonOptions = {}
): THREE.BufferGeometry {
  const smoothing = options.smoothing ?? (options.tool === 'sketch' ? 0.78 : 0.45);
  const smoothedMult = smoothing > 0.8 ? 8 : smoothing > 0.45 ? 4 : 2;
  const smoothedCount =
    rawPoints.length <= 2 ? rawPoints.length : rawPoints.length * smoothedMult + 8;
  const { maxVertices, maxIndices } = estimateRibbonMaxCounts(smoothedCount);

  const tmpPos = new Float32Array(maxVertices * 3);
  const tmpUv = new Float32Array(maxVertices * 2);
  const tmpCoord = new Float32Array(maxVertices * 2);
  const tmpMeta = new Float32Array(maxVertices * 3);
  const tmpIdx = new Uint32Array(maxIndices);

  const opacity = Number.isFinite(options.opacity) ? options.opacity! : 1;
  const seed = Number.isFinite(options.grainSeed) ? options.grainSeed! : 0;

  const { vertexCount, indexCount } = writeStrokeRibbonToBuffers(
    rawPoints,
    strokeThickness,
    tmpPos,
    tmpUv,
    tmpIdx,
    {
      ...options,
      outStrokeCoord: tmpCoord,
      outStrokeMeta: tmpMeta,
    }
  );

  const geom = new THREE.BufferGeometry();
  if (vertexCount === 0 || indexCount === 0) {
    return geom;
  }

  // Eliminate self-overlap (hairpins, sharp folds, width > segLen) via O(N) spatial hash.
  // When no overlap exists, keep compact indexed ribbon directly (saves 3x verts & memory!).
  const clean = deduplicateRibbonOverlaps(
    tmpPos,
    tmpUv,
    tmpCoord,
    tmpIdx,
    indexCount,
    opacity,
    seed,
    strokeThickness
  );

  if (!clean.hadOverlap) {
    const normArr = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i++) normArr[i * 3 + 2] = 1;
    geom.setAttribute('position', new THREE.BufferAttribute(tmpPos.slice(0, vertexCount * 3), 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(tmpUv.slice(0, vertexCount * 2), 2));
    geom.setAttribute('aStrokeCoord', new THREE.BufferAttribute(tmpCoord.slice(0, vertexCount * 2), 2));
    geom.setAttribute('aStrokeMeta', new THREE.BufferAttribute(tmpMeta.slice(0, vertexCount * 3), 3));
    const IndexArray = vertexCount <= 65535 ? Uint16Array : Uint32Array;
    geom.setIndex(new THREE.BufferAttribute(new IndexArray(tmpIdx.subarray(0, indexCount)), 1));
    geom.computeBoundingSphere();
    return geom;
  }

  geom.setAttribute('position', new THREE.BufferAttribute(clean.positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(clean.normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(clean.uvs, 2));
  geom.setAttribute('aStrokeCoord', new THREE.BufferAttribute(clean.strokeCoords, 2));
  geom.setAttribute('aStrokeMeta', new THREE.BufferAttribute(clean.strokeMeta, 3));
  geom.setIndex(new THREE.BufferAttribute(clean.indices, 1));
  geom.computeBoundingSphere();
  return geom;
}

export function getStrokeBoundingBox(stroke: Pick<DrawingStroke, 'points' | 'thickness'>): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  centerX: number;
  centerY: number;
} {
  if (stroke.points.length === 0) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, centerX: 0, centerY: 0 };
  }
  const pad = Math.max(0.02, stroke.thickness * 0.6);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of stroke.points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  minX -= pad;
  maxX += pad;
  minY -= pad;
  maxY += pad;
  return {
    minX,
    maxX,
    minY,
    maxY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  };
}

export function translateStrokePointsClamped(
  points: ReadonlyArray<StrokePoint>,
  dx: number,
  dy: number,
  bounds: BoardBounds,
  strokeThickness: number
): StrokePoint[] {
  if (points.length === 0) return [];
  const halfW = Math.max(0.005, strokeThickness * 0.5);
  const margin = DRAWING_BOARD_MARGIN + halfW;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const availMinDx = bounds.left + margin - minX;
  const availMaxDx = bounds.right - margin - maxX;
  const availMinDy = bounds.bottom + margin - minY;
  const availMaxDy = bounds.top - margin - maxY;

  const safeDx =
    availMinDx > availMaxDx ? 0 : Math.max(availMinDx, Math.min(availMaxDx, dx));
  const safeDy =
    availMinDy > availMaxDy ? 0 : Math.max(availMinDy, Math.min(availMaxDy, dy));

  return points.map((p) => ({
    x: p.x + safeDx,
    y: p.y + safeDy,
    ...(p.pressure !== undefined ? { pressure: p.pressure } : {}),
  }));
}

export function findHitStroke(
  strokes: ReadonlyArray<DrawingStroke>,
  worldX: number,
  worldY: number,
  extraHitRadius = 0.14
): DrawingStroke | null {
  const ordered = [...strokes].sort(
    (a, b) => b.zIndex - a.zIndex || b.createdAt - a.createdAt
  );
  for (const stroke of ordered) {
    const r = Math.max(0.05, stroke.thickness * 0.65 + extraHitRadius);
    const rSq = r * r;
    const pts = stroke.points;
    if (pts.length === 1) {
      const dx = worldX - pts[0].x;
      const dy = worldY - pts[0].y;
      if (dx * dx + dy * dy <= rSq) return stroke;
      continue;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const lenSq = vx * vx + vy * vy;
      const t =
        lenSq <= 1e-10
          ? 0
          : Math.max(0, Math.min(1, ((worldX - a.x) * vx + (worldY - a.y) * vy) / lenSq));
      const px = a.x + t * vx;
      const py = a.y + t * vy;
      const dx = worldX - px;
      const dy = worldY - py;
      if (dx * dx + dy * dy <= rSq) return stroke;
    }
  }
  return null;
}

export interface DrawingStrokeSession {
  start: (params: {
    pointerId: number;
    button: number;
    pointerType: string;
    isPrimary: boolean;
    x: number;
    y: number;
    pressure?: number;
    bounds: BoardBounds;
    strokeThickness: number;
  }) => boolean;
  registerExtraPointerDown: (pointerId: number) => boolean;
  move: (params: {
    pointerId: number;
    x: number;
    y: number;
    pressure?: number;
    bounds: BoardBounds;
    strokeThickness: number;
  }) => boolean;
  finish: (params: {
    pointerId: number;
    x: number;
    y: number;
    pressure?: number;
    bounds: BoardBounds;
    strokeThickness: number;
  }) => StrokePoint[] | null;
  cancel: (pointerId?: number) => boolean;
  getPoints: () => ReadonlyArray<StrokePoint>;
  getActivePointerId: () => number | null;
}

export function createDrawingStrokeSession(): DrawingStrokeSession {
  let activePointerId: number | null = null;
  const activeTouches = new Set<number>();
  let points: StrokePoint[] = [];

  return {
    start: (p) => {
      if (!p.isPrimary) return false;
      if (p.pointerType === 'mouse' && p.button !== 0) return false;
      if (activePointerId !== null) return false;
      if (p.pointerType === 'touch') {
        activeTouches.add(p.pointerId);
        if (activeTouches.size > 1) {
          activePointerId = null;
          points = [];
          return false;
        }
      }
      const clamped = clampPointToBoardBounds(p.x, p.y, p.bounds, p.strokeThickness);
      const normP = p.pointerType === 'mouse' ? undefined : normalizeStrokePressure(p.pressure);
      activePointerId = p.pointerId;
      points = [normP !== undefined ? { ...clamped, pressure: normP } : clamped];
      return true;
    },
    registerExtraPointerDown: (pointerId) => {
      activeTouches.add(pointerId);
      if (activeTouches.size > 1 && activePointerId !== null) {
        activePointerId = null;
        points = [];
        return true;
      }
      return false;
    },
    move: (p) => {
      if (activePointerId === null || p.pointerId !== activePointerId) return false;
      if (points.length >= MAX_POINTS_PER_STROKE) return false;
      const clamped = clampPointToBoardBounds(p.x, p.y, p.bounds, p.strokeThickness);
      const last = points[points.length - 1];
      const prevPrev = points.length >= 2 ? points[points.length - 2] : undefined;
      if (!shouldAppendStrokePoint(last, clamped, p.strokeThickness, prevPrev)) {
        return false;
      }
      const normP = normalizeStrokePressure(p.pressure);
      points.push(
        normP !== undefined && (last?.pressure !== undefined || Math.abs(normP - 0.5) > 0.04)
          ? { ...clamped, pressure: normP }
          : clamped
      );
      return true;
    },
    finish: (p) => {
      if (activePointerId === null || p.pointerId !== activePointerId) return null;
      const clamped = clampPointToBoardBounds(p.x, p.y, p.bounds, p.strokeThickness);
      const last = points[points.length - 1];
      if (
        points.length < MAX_POINTS_PER_STROKE &&
        last &&
        Math.hypot(clamped.x - last.x, clamped.y - last.y) >= 0.002
      ) {
        const normP = normalizeStrokePressure(p.pressure);
        points.push(
          normP !== undefined && last.pressure !== undefined
            ? { ...clamped, pressure: normP }
            : clamped
        );
      }
      const completed = points.slice();
      activePointerId = null;
      activeTouches.delete(p.pointerId);
      points = [];
      return completed.length > 0 ? completed : null;
    },
    cancel: (pointerId) => {
      if (pointerId !== undefined) {
        activeTouches.delete(pointerId);
      } else {
        activeTouches.clear();
      }
      if (
        pointerId !== undefined &&
        activePointerId !== null &&
        pointerId !== activePointerId
      ) {
        return false;
      }
      const had = activePointerId !== null || points.length > 0;
      activePointerId = null;
      points = [];
      return had;
    },
    getPoints: () => points,
    getActivePointerId: () => activePointerId,
  };
}
