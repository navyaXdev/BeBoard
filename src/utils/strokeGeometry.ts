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

/**
 * Intersects a Three.js world ray cleanly onto the physical board front plane (`z = BOARD_FRONT_Z`)
 * and returns `{ x, y }` world coordinates, or `null` if parallel or behind the camera.
 */
export function intersectRayWithBoardPlane(
  ray: THREE.Ray,
  scratchVec: THREE.Vector3 = new THREE.Vector3()
): StrokePoint | null {
  const hit = ray.intersectPlane(BOARD_DRAWING_PLANE, scratchVec);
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
  // Standard browsers report 0 or 0.5 on non-pressure mice; preserve actual normalized stylus/touch range
  const clamped = Math.max(0.15, Math.min(1.0, rawPressure));
  return Math.round(clamped * 100) / 100;
}

export function shouldAppendStrokePoint(
  prev: StrokePoint | undefined,
  next: StrokePoint,
  strokeThickness: number
): boolean {
  if (!prev) return true;
  const minStep = Math.max(0.008, Math.min(0.042, strokeThickness * 0.24));
  return Math.hypot(next.x - prev.x, next.y - prev.y) >= minStep;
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

const CAP_SEGMENTS = 8;

export interface RibbonWriteResult {
  vertexCount: number;
  indexCount: number;
}

export function estimateRibbonMaxCounts(maxSmoothPoints: number): {
  maxVertices: number;
  maxIndices: number;
} {
  const maxVertices = maxSmoothPoints * 2 + (CAP_SEGMENTS + 2) * 2;
  const maxIndices = maxSmoothPoints * 6 + CAP_SEGMENTS * 6;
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
    // Map normalized pressure [0.15..1.0] smoothly around 1.0x
    const pressureFactor = 0.55 + point.pressure * 0.85;
    hw *= pressureFactor;
  }
  if (tool === 'sketch') {
    // Natural hand-sketched entry/exit taper + organic subtle cadence
    const taperStart = Math.min(1, arcFraction / 0.08);
    const taperEnd = Math.min(1, (1 - arcFraction) / 0.08);
    const taper = 0.52 + 0.48 * Math.min(taperStart, taperEnd);
    const organic = 0.92 + 0.08 * Math.sin(arcFraction * Math.PI * 12);
    hw *= taper * organic;
  }
  return Math.max(0.003, hw);
}

/**
 * Writes a continuous variable-width +Z-facing ribbon with smooth round caps into pre-allocated buffers.
 */
export function writeStrokeRibbonToBuffers(
  rawPoints: ReadonlyArray<StrokePoint>,
  strokeThickness: number,
  outPos: Float32Array,
  outUv: Float32Array,
  outIndex: Uint32Array | Uint16Array,
  options: {
    tool?: StrokeToolKind;
    smoothing?: number;
    pressureSensitive?: boolean;
  } = {}
): RibbonWriteResult {
  if (rawPoints.length === 0) {
    return { vertexCount: 0, indexCount: 0 };
  }

  const tool = options.tool ?? 'pen';
  const smoothing = options.smoothing ?? (tool === 'sketch' ? 0.78 : 0.45);
  const pressureSensitive = options.pressureSensitive ?? true;
  const smoothPasses =
    smoothing <= 0.1 ? 0 : smoothing <= 0.45 ? 1 : smoothing <= 0.8 ? 2 : 3;

  const maxAllowedVerts = Math.floor(outPos.length / 3);
  const maxAllowedIdx = outIndex.length;
  const baseHalfW = Math.max(0.004, strokeThickness * 0.5);
  const wUnit = Math.max(0.008, baseHalfW * 2);

  if (rawPoints.length === 1) {
    const p = rawPoints[0];
    const hw = resolvePointHalfWidth(tool, baseHalfW, p, 0.5, pressureSensitive);
    if (maxAllowedVerts < CAP_SEGMENTS + 3 || maxAllowedIdx < CAP_SEGMENTS * 3) {
      return { vertexCount: 0, indexCount: 0 };
    }
    outPos[0] = p.x;
    outPos[1] = p.y;
    outPos[2] = 0;
    outUv[0] = 0.5;
    outUv[1] = 0.5;

    const ringCount = 12;
    let v = 1;
    let idx = 0;
    for (let i = 0; i <= ringCount; i++) {
      const a = (i / ringCount) * Math.PI * 2;
      outPos[v * 3] = p.x + Math.cos(a) * hw;
      outPos[v * 3 + 1] = p.y + Math.sin(a) * hw;
      outPos[v * 3 + 2] = 0;
      outUv[v * 2] = 0.5 + 0.4 * Math.cos(a);
      outUv[v * 2 + 1] = 0.5;
      if (i > 0) {
        outIndex[idx++] = 0;
        outIndex[idx++] = v - 1;
        outIndex[idx++] = v;
      }
      v++;
    }
    return { vertexCount: v, indexCount: idx };
  }

  const spine = smoothStrokePoints(rawPoints, smoothPasses);
  if (spine.length < 2) {
    return { vertexCount: 0, indexCount: 0 };
  }

  // Compute cumulative arc length once for UVs and sketch entry/exit tapering
  const cumLen = new Float32Array(spine.length);
  for (let i = 1; i < spine.length; i++) {
    cumLen[i] =
      cumLen[i - 1] + Math.hypot(spine[i].x - spine[i - 1].x, spine[i].y - spine[i - 1].y);
  }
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
  const startHw = resolvePointHalfWidth(tool, baseHalfW, spine[0], 0, pressureSensitive);

  // Start round cap (+Z CCW)
  const startCenterIdx = v++;
  outPos[startCenterIdx * 3] = spine[0].x;
  outPos[startCenterIdx * 3 + 1] = spine[0].y;
  outPos[startCenterIdx * 3 + 2] = 0;
  outUv[startCenterIdx * 2] = 0;
  outUv[startCenterIdx * 2 + 1] = 0.5;

  const startBaseAngle = Math.atan2(startTy, startTx) + Math.PI * 0.5;
  for (let c = 0; c <= CAP_SEGMENTS; c++) {
    const a = startBaseAngle + (c / CAP_SEGMENTS) * Math.PI;
    const vi = v++;
    outPos[vi * 3] = spine[0].x + Math.cos(a) * startHw;
    outPos[vi * 3 + 1] = spine[0].y + Math.sin(a) * startHw;
    outPos[vi * 3 + 2] = 0;
    outUv[vi * 2] = 0;
    outUv[vi * 2 + 1] = 0.5 + 0.5 * Math.sin(a - startBaseAngle);
    if (c > 0 && idx + 3 <= maxAllowedIdx) {
      outIndex[idx++] = startCenterIdx;
      outIndex[idx++] = vi - 1;
      outIndex[idx++] = vi;
    }
  }

  let bodyStartVert = v;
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

    const hw = resolvePointHalfWidth(
      tool,
      baseHalfW,
      cur,
      cumLen[i] / totalLen,
      pressureSensitive
    );
    const u = cumLen[i] / wUnit;

    const lv = v++;
    const rv = v++;
    outPos[lv * 3] = cur.x + lastNx * hw;
    outPos[lv * 3 + 1] = cur.y + lastNy * hw;
    outPos[lv * 3 + 2] = 0;
    outUv[lv * 2] = u;
    outUv[lv * 2 + 1] = 0;

    outPos[rv * 3] = cur.x - lastNx * hw;
    outPos[rv * 3 + 1] = cur.y - lastNy * hw;
    outPos[rv * 3 + 2] = 0;
    outUv[rv * 2] = u;
    outUv[rv * 2 + 1] = 1;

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

  // End round cap (+Z CCW)
  const lastIdx = maxBodySpine - 1;
  const endPt = spine[lastIdx];
  const prevEnd = spine[lastIdx - 1];
  const endDx = endPt.x - prevEnd.x;
  const endDy = endPt.y - prevEnd.y;
  const endLen = Math.hypot(endDx, endDy) || 1;
  const endTx = endDx / endLen;
  const endTy = endDy / endLen;
  const endHw = resolvePointHalfWidth(
    tool,
    baseHalfW,
    endPt,
    cumLen[lastIdx] / totalLen,
    pressureSensitive
  );

  if (v + CAP_SEGMENTS + 2 <= maxAllowedVerts && idx + CAP_SEGMENTS * 3 <= maxAllowedIdx) {
    const endCenterIdx = v++;
    outPos[endCenterIdx * 3] = endPt.x;
    outPos[endCenterIdx * 3 + 1] = endPt.y;
    outPos[endCenterIdx * 3 + 2] = 0;
    outUv[endCenterIdx * 2] = cumLen[lastIdx] / wUnit;
    outUv[endCenterIdx * 2 + 1] = 0.5;

    const endBaseAngle = Math.atan2(endTy, endTx) - Math.PI * 0.5;
    for (let c = 0; c <= CAP_SEGMENTS; c++) {
      const a = endBaseAngle + (c / CAP_SEGMENTS) * Math.PI;
      const vi = v++;
      outPos[vi * 3] = endPt.x + Math.cos(a) * endHw;
      outPos[vi * 3 + 1] = endPt.y + Math.sin(a) * endHw;
      outPos[vi * 3 + 2] = 0;
      outUv[vi * 2] = cumLen[lastIdx] / wUnit;
      outUv[vi * 2 + 1] = 0.5;
      if (c > 0) {
        outIndex[idx++] = endCenterIdx;
        outIndex[idx++] = vi - 1;
        outIndex[idx++] = vi;
      }
    }
  }

  return { vertexCount: v, indexCount: idx };
}

export function buildStaticStrokeGeometry(
  rawPoints: ReadonlyArray<StrokePoint>,
  strokeThickness: number,
  options: {
    tool?: StrokeToolKind;
    smoothing?: number;
    pressureSensitive?: boolean;
  } = {}
): THREE.BufferGeometry {
  const smoothedMult =
    (options.smoothing ?? 0.45) > 0.8 ? 8 : (options.smoothing ?? 0.45) > 0.45 ? 4 : 2;
  const smoothedCount =
    rawPoints.length <= 2 ? rawPoints.length : rawPoints.length * smoothedMult + 8;
  const { maxVertices, maxIndices } = estimateRibbonMaxCounts(smoothedCount);

  const tmpPos = new Float32Array(maxVertices * 3);
  const tmpNorm = new Float32Array(maxVertices * 3);
  const tmpUv = new Float32Array(maxVertices * 2);
  const tmpIdx = new Uint32Array(maxIndices);

  const { vertexCount, indexCount } = writeStrokeRibbonToBuffers(
    rawPoints,
    strokeThickness,
    tmpPos,
    tmpUv,
    tmpIdx,
    options
  );

  const geom = new THREE.BufferGeometry();
  if (vertexCount === 0 || indexCount === 0) {
    return geom;
  }

  for (let i = 0; i < vertexCount; i++) {
    tmpNorm[i * 3 + 2] = 1;
  }

  geom.setAttribute('position', new THREE.BufferAttribute(tmpPos.slice(0, vertexCount * 3), 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(tmpNorm.slice(0, vertexCount * 3), 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(tmpUv.slice(0, vertexCount * 2), 2));
  const IndexArray = vertexCount <= 65535 ? Uint16Array : Uint32Array;
  geom.setIndex(new THREE.BufferAttribute(new IndexArray(tmpIdx.subarray(0, indexCount)), 1));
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
  // Iterate front-to-back (highest zIndex first)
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

/**
 * Pure pointer session controller for freehand strokes:
 * rejects right/middle/non-primary/pinch touches, clamps samples to bounds,
 * preserves stylus/touch pressure when reported, and clears safely on cancel/Escape.
 */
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
      if (!shouldAppendStrokePoint(last, clamped, p.strokeThickness)) {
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
