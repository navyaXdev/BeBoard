import * as THREE from 'three';
import type { BoardBounds } from '../types/board';
import {
  DRAWING_BOARD_MARGIN,
  MAX_POINTS_PER_STROKE,
  type StrokePoint,
} from '../types/drawing';
import { BOARD_FRONT_Z } from '../types/note';

export const BOARD_DRAWING_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

/**
 * Intersects a Three.js world ray cleanly onto the physical board front plane (`z = BOARD_FRONT_Z`)
 * and returns `{ x, y }` world coordinates, or `null` if parallel/behind camera.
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
 * Clamps a world-space point strictly inside the current board boundaries minus frame & stroke radius margin.
 */
export function clampPointToBoardBounds(
  x: number,
  y: number,
  bounds: BoardBounds,
  strokeWidth: number
): StrokePoint {
  const halfW = Math.max(0.005, strokeWidth * 0.5);
  const margin = DRAWING_BOARD_MARGIN + halfW;
  const minX = bounds.left + margin;
  const maxX = bounds.right - margin;
  const minY = bounds.bottom + margin;
  const maxY = bounds.top - margin;

  const clampedX =
    minX > maxX ? (bounds.left + bounds.right) / 2 : Math.max(minX, Math.min(maxX, x));
  const clampedY =
    minY > maxY ? (bounds.bottom + bounds.top) / 2 : Math.max(minY, Math.min(maxY, y));

  return { x: clampedX, y: clampedY };
}

export function shouldAppendStrokePoint(
  prev: StrokePoint | undefined,
  next: StrokePoint,
  strokeWidth: number
): boolean {
  if (!prev) return true;
  const minStep = Math.max(0.008, Math.min(0.045, strokeWidth * 0.25));
  return Math.hypot(next.x - prev.x, next.y - prev.y) >= minStep;
}

/**
 * Applies Chaikin corner-cutting curve smoothing while strictly preserving start and end anchors.
 */
export function smoothStrokePoints(
  points: ReadonlyArray<StrokePoint>,
  passes = 2
): StrokePoint[] {
  if (points.length <= 2) {
    return points.map((p) => ({ x: p.x, y: p.y }));
  }

  let cur: StrokePoint[] = points.map((p) => ({ x: p.x, y: p.y }));
  for (let pass = 0; pass < passes; pass++) {
    if (cur.length >= MAX_POINTS_PER_STROKE * 2) break;
    const next: StrokePoint[] = [{ x: cur[0].x, y: cur[0].y }];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i];
      const b = cur[i + 1];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    const last = cur[cur.length - 1];
    next.push({ x: last.x, y: last.y });
    cur = next;
  }
  return cur;
}

const CAP_SEGMENTS = 8;

export interface RibbonWriteResult {
  vertexCount: number;
  indexCount: number;
}

/**
 * Estimates maximum vertex/index counts for pre-allocating a live stroke BufferGeometry.
 */
export function estimateRibbonMaxCounts(maxSmoothPoints: number): {
  maxVertices: number;
  maxIndices: number;
} {
  // 2 verts per spine point + start cap + end cap
  const maxVertices = maxSmoothPoints * 2 + (CAP_SEGMENTS + 2) * 2;
  const maxIndices = maxSmoothPoints * 6 + CAP_SEGMENTS * 6;
  return { maxVertices, maxIndices };
}

/**
 * Writes a flat, miter-clamped 3D stroke ribbon with round endcaps into typed arrays.
 * UV.x tracks normalized arc length (`arcLen / width`) and UV.y spans `[0, 1]` across thickness.
 */
export function writeStrokeRibbonToBuffers(
  rawPoints: ReadonlyArray<StrokePoint>,
  strokeWidth: number,
  outPos: Float32Array,
  outUv: Float32Array,
  outIndex: Uint32Array | Uint16Array,
  smoothPasses = 2
): RibbonWriteResult {
  if (rawPoints.length === 0) {
    return { vertexCount: 0, indexCount: 0 };
  }

  const maxAllowedVerts = Math.floor(outPos.length / 3);
  const maxAllowedIdx = outIndex.length;
  const hw = Math.max(0.004, strokeWidth * 0.5);
  const wUnit = Math.max(0.008, hw * 2);

  // Single-point tap -> render crisp round circle dot
  if (rawPoints.length === 1) {
    const p = rawPoints[0];
    if (maxAllowedVerts < CAP_SEGMENTS + 3 || maxAllowedIdx < CAP_SEGMENTS * 3) {
      return { vertexCount: 0, indexCount: 0 };
    }
    // Center vertex at index 0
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

  const pts = smoothStrokePoints(rawPoints, smoothPasses);
  if (pts.length < 2) {
    return { vertexCount: 0, indexCount: 0 };
  }

  let vCount = 0;
  let iCount = 0;

  const pushVertex = (x: number, y: number, u: number, v: number): number => {
    if (vCount >= maxAllowedVerts) return maxAllowedVerts - 1;
    const base3 = vCount * 3;
    const base2 = vCount * 2;
    outPos[base3] = x;
    outPos[base3 + 1] = y;
    outPos[base3 + 2] = 0;
    outUv[base2] = u;
    outUv[base2 + 1] = v;
    return vCount++;
  };

  const pushTri = (a: number, b: number, c: number) => {
    if (iCount + 3 > maxAllowedIdx) return;
    outIndex[iCount++] = a;
    outIndex[iCount++] = b;
    outIndex[iCount++] = c;
  };

  // Start round semicircle cap
  const t0x = pts[1].x - pts[0].x;
  const t0y = pts[1].y - pts[0].y;
  const len0 = Math.hypot(t0x, t0y) || 1;
  const dir0x = t0x / len0;
  const dir0y = t0y / len0;
  const baseAngle0 = Math.atan2(-dir0y, -dir0x);
  const startCenter = pushVertex(pts[0].x, pts[0].y, 0, 0.5);
  let prevCapV = -1;
  for (let s = 0; s <= CAP_SEGMENTS; s++) {
    const a = baseAngle0 - Math.PI / 2 + (s / CAP_SEGMENTS) * Math.PI;
    const cv = pushVertex(
      pts[0].x + Math.cos(a) * hw,
      pts[0].y + Math.sin(a) * hw,
      0,
      0.5 + 0.5 * (Math.cos(a) * -dir0y + Math.sin(a) * dir0x)
    );
    if (prevCapV !== -1) {
      pushTri(startCenter, prevCapV, cv);
    }
    prevCapV = cv;
  }

  // Spine ribbon quads with miter clamping
  let arcLen = 0;
  let prevLeft = -1;
  let prevRight = -1;

  for (let i = 0; i < pts.length; i++) {
    if (vCount + 4 >= maxAllowedVerts || iCount + 12 >= maxAllowedIdx) break;

    if (i > 0) {
      arcLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }

    let nx = 0;
    let ny = 1;
    let miterScale = 1;

    if (i === 0) {
      nx = -dir0y;
      ny = dir0x;
    } else if (i === pts.length - 1) {
      const dx = pts[i].x - pts[i - 1].x;
      const dy = pts[i].y - pts[i - 1].y;
      const dl = Math.hypot(dx, dy) || 1;
      nx = -dy / dl;
      ny = dx / dl;
    } else {
      const ax = pts[i].x - pts[i - 1].x;
      const ay = pts[i].y - pts[i - 1].y;
      const al = Math.hypot(ax, ay) || 1;
      const bx = pts[i + 1].x - pts[i].x;
      const by = pts[i + 1].y - pts[i].y;
      const bl = Math.hypot(bx, by) || 1;

      const n1x = -ay / al;
      const n1y = ax / al;
      const n2x = -by / bl;
      const n2y = bx / bl;
      const mx = n1x + n2x;
      const my = n1y + n2y;
      const ml = Math.hypot(mx, my);
      if (ml < 1e-4) {
        nx = n1x;
        ny = n1y;
      } else {
        nx = mx / ml;
        ny = my / ml;
        const dot = nx * n1x + ny * n1y;
        miterScale = dot > 0.25 ? Math.min(1.85, 1 / dot) : 1.85;
      }
    }

    const u = arcLen / wUnit;
    const rx = nx * hw * miterScale;
    const ry = ny * hw * miterScale;
    const lv = pushVertex(pts[i].x + rx, pts[i].y + ry, u, 1);
    const rv = pushVertex(pts[i].x - rx, pts[i].y - ry, u, 0);

    if (prevLeft !== -1 && prevRight !== -1) {
      pushTri(prevLeft, prevRight, lv);
      pushTri(prevRight, rv, lv);
    }
    prevLeft = lv;
    prevRight = rv;
  }

  // End round semicircle cap
  const nLast = pts.length - 1;
  const texEnd = pts[nLast].x - pts[nLast - 1].x;
  const teyEnd = pts[nLast].y - pts[nLast - 1].y;
  const lenEnd = Math.hypot(texEnd, teyEnd) || 1;
  const dirEx = texEnd / lenEnd;
  const dirEy = teyEnd / lenEnd;
  const baseAngleEnd = Math.atan2(dirEy, dirEx);
  const endU = arcLen / wUnit;
  const endCenter = pushVertex(pts[nLast].x, pts[nLast].y, endU, 0.5);
  let prevEndV = -1;
  for (let s = 0; s <= CAP_SEGMENTS; s++) {
    const a = baseAngleEnd - Math.PI / 2 + (s / CAP_SEGMENTS) * Math.PI;
    const cv = pushVertex(
      pts[nLast].x + Math.cos(a) * hw,
      pts[nLast].y + Math.sin(a) * hw,
      endU,
      0.5 + 0.5 * (Math.cos(a) * -dirEy + Math.sin(a) * dirEx)
    );
    if (prevEndV !== -1) {
      pushTri(endCenter, prevEndV, cv);
    }
    prevEndV = cv;
  }

  return { vertexCount: vCount, indexCount: iCount };
}

/**
 * Builds an exact-sized static THREE.BufferGeometry for one committed board stroke.
 */
export function buildStaticStrokeGeometry(
  rawPoints: ReadonlyArray<StrokePoint>,
  strokeWidth: number
): THREE.BufferGeometry {
  const smoothedCount =
    rawPoints.length <= 2 ? rawPoints.length : rawPoints.length * 4 + 4;
  const { maxVertices, maxIndices } = estimateRibbonMaxCounts(smoothedCount);

  const tmpPos = new Float32Array(maxVertices * 3);
  const tmpNorm = new Float32Array(maxVertices * 3);
  const tmpUv = new Float32Array(maxVertices * 2);
  const tmpIdx = new Uint32Array(maxIndices);

  const { vertexCount, indexCount } = writeStrokeRibbonToBuffers(
    rawPoints,
    strokeWidth,
    tmpPos,
    tmpUv,
    tmpIdx,
    2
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

export interface DrawingStrokeSession {
  start: (params: {
    pointerId: number;
    button: number;
    pointerType: string;
    isPrimary: boolean;
    x: number;
    y: number;
    bounds: BoardBounds;
    strokeWidth: number;
  }) => boolean;
  registerExtraPointerDown: (pointerId: number) => boolean; // returns true if stroke cancelled for pinch
  move: (params: {
    pointerId: number;
    x: number;
    y: number;
    bounds: BoardBounds;
    strokeWidth: number;
  }) => boolean;
  finish: (params: {
    pointerId: number;
    x: number;
    y: number;
    bounds: BoardBounds;
    strokeWidth: number;
  }) => StrokePoint[] | null;
  cancel: (pointerId?: number) => boolean;
  getPoints: () => ReadonlyArray<StrokePoint>;
  getActivePointerId: () => number | null;
}

/**
 * Pure pointer session controller for freehand strokes:
 * rejects right/middle/non-primary/pinch touches, clamps samples strictly to bounds,
 * and cleans up cleanly on pointer cancellation or canvas exit.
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
      const clamped = clampPointToBoardBounds(p.x, p.y, p.bounds, p.strokeWidth);
      activePointerId = p.pointerId;
      points = [clamped];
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
      const clamped = clampPointToBoardBounds(p.x, p.y, p.bounds, p.strokeWidth);
      const last = points[points.length - 1];
      if (!shouldAppendStrokePoint(last, clamped, p.strokeWidth)) {
        return false;
      }
      points.push(clamped);
      return true;
    },
    finish: (p) => {
      if (activePointerId === null || p.pointerId !== activePointerId) return null;
      const clamped = clampPointToBoardBounds(p.x, p.y, p.bounds, p.strokeWidth);
      const last = points[points.length - 1];
      if (
        points.length < MAX_POINTS_PER_STROKE &&
        last &&
        Math.hypot(clamped.x - last.x, clamped.y - last.y) >= 0.002
      ) {
        points.push(clamped);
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
