import {
  type BoardAnnotation,
  ERASER_SIZE_PRESETS,
  type EraserSizePreset,
  type FreehandStroke,
  type StrokePoint,
} from '../types/drawing';

const MIN_ERASER_WORLD_RADIUS = 0.045;
const MAX_ERASER_WORLD_RADIUS = 1.8;

/**
 * Computes a zoom-predictable world-unit eraser radius from camera distance and vertical FOV,
 * ensuring small details can be erased cleanly zoomed in and sweeping strokes feels responsive zoomed out.
 */
export function computeEffectiveEraserRadius(
  presetId: EraserSizePreset,
  cameraDistance?: number,
  verticalFovDeg = 42
): number {
  const preset =
    ERASER_SIZE_PRESETS.find((p) => p.id === presetId) ?? ERASER_SIZE_PRESETS[1];
  if (
    typeof cameraDistance !== 'number' ||
    !Number.isFinite(cameraDistance) ||
    cameraDistance <= 0
  ) {
    return preset.fallbackWorldRadius;
  }
  const halfFovRad = (Math.max(10, Math.min(120, verticalFovDeg)) * Math.PI) / 360;
  const visibleHeight = 2 * cameraDistance * Math.tan(halfFovRad);
  const raw = visibleHeight * preset.screenFraction;
  return Math.max(MIN_ERASER_WORLD_RADIUS, Math.min(MAX_ERASER_WORLD_RADIUS, raw));
}

export function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { distSq: number; t: number } {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-10) {
    const dx = px - ax;
    const dy = py - ay;
    return { distSq: dx * dx + dy * dy, t: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return { distSq: dx * dx + dy * dy, t };
}

/**
 * Computes exact parametric interval [t0, t1] within [0, 1] where segment AB lies inside circle (cx, cy, r).
 */
function segmentCircleIntersectionInterval(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  r: number
): [number, number] | null {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;

  const a = dx * dx + dy * dy;
  if (a <= 1e-10) {
    return fx * fx + fy * fy <= r * r ? [0, 1] : null;
  }

  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;

  const sqrtD = Math.sqrt(disc);
  const t1 = (-b - sqrtD) / (2 * a);
  const t2 = (-b + sqrtD) / (2 * a);
  const clampedStart = Math.max(0, t1);
  const clampedEnd = Math.min(1, t2);
  if (clampedEnd <= clampedStart + 1e-6) return null;
  return [clampedStart, clampedEnd];
}

function mergeSortedIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  if (intervals.length <= 1) return intervals;
  intervals.sort((u, v) => u[0] - v[0]);
  const merged: Array<[number, number]> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = intervals[i];
    if (cur[0] <= prev[1] + 1e-5) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}

function computePolylineLength(pts: ReadonlyArray<StrokePoint>): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

function createSplitId(baseId: string, partIndex: number): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return `${baseId}#${partIndex}-${suffix}`;
}

/**
 * Partially erases a single FreehandStroke along a swept circular capsule between `segA` and `segB`.
 * Returns:
 * - `[stroke]` (exact original reference) if untouched
 * - `[]` if wholly erased or reduced to a negligible sub-threshold splinter
 * - split `FreehandStroke[]` segments preserving original `tool`, `color`, `size`, `opacity`, and `createdAt`
 */
export function eraseStrokeWithSweptCapsule(
  stroke: FreehandStroke,
  segA: StrokePoint,
  segB: StrokePoint,
  eraserRadius: number
): { result: FreehandStroke[]; changed: boolean } {
  const effectiveR = Math.max(0.01, eraserRadius + stroke.size * 0.42);

  // Sample centers along the swept drag segment closely enough to form a continuous capsule
  const sweepDx = segB.x - segA.x;
  const sweepDy = segB.y - segA.y;
  const sweepLen = Math.hypot(sweepDx, sweepDy);
  const stepMax = Math.max(0.008, eraserRadius * 0.35);
  const steps = Math.max(1, Math.ceil(sweepLen / stepMax));

  const capsuleCenters: StrokePoint[] = [];
  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    capsuleCenters.push({
      x: segA.x + sweepDx * t,
      y: segA.y + sweepDy * t,
    });
  }

  // Handle single-point dots
  if (stroke.points.length === 1) {
    const p = stroke.points[0];
    const hit = pointToSegmentDistanceSq(p.x, p.y, segA.x, segA.y, segB.x, segB.y);
    if (hit.distSq <= effectiveR * effectiveR) {
      return { result: [], changed: true };
    }
    return { result: [stroke], changed: false };
  }

  let anyErased = false;
  const survivingRuns: StrokePoint[][] = [];
  let activeRun: StrokePoint[] = [];

  for (let i = 0; i < stroke.points.length - 1; i++) {
    const a = stroke.points[i];
    const b = stroke.points[i + 1];
    const clipped: Array<[number, number]> = [];

    for (let c = 0; c < capsuleCenters.length; c++) {
      const center = capsuleCenters[c];
      const iv = segmentCircleIntersectionInterval(
        a.x,
        a.y,
        b.x,
        b.y,
        center.x,
        center.y,
        effectiveR
      );
      if (iv) clipped.push(iv);
    }

    if (clipped.length === 0) {
      // Entire segment survives cleanly
      if (activeRun.length === 0) {
        activeRun.push({ x: a.x, y: a.y });
      }
      activeRun.push({ x: b.x, y: b.y });
      continue;
    }

    anyErased = true;
    const merged = mergeSortedIntervals(clipped);

    // Collect complement surviving intervals in [0, 1]
    let cursor = 0;
    const keepIntervals: Array<[number, number]> = [];
    for (const [killStart, killEnd] of merged) {
      if (killStart > cursor + 1e-4) {
        keepIntervals.push([cursor, killStart]);
      }
      cursor = Math.max(cursor, killEnd);
    }
    if (cursor < 1 - 1e-4) {
      keepIntervals.push([cursor, 1]);
    }

    const dx = b.x - a.x;
    const dy = b.y - a.y;

    for (const [k0, k1] of keepIntervals) {
      const p0 = { x: a.x + dx * k0, y: a.y + dy * k0 };
      const p1 = { x: a.x + dx * k1, y: a.y + dy * k1 };

      if (k0 <= 1e-4 && activeRun.length > 0) {
        // Continues seamlessly from previous segment
        activeRun.push(p1);
      } else {
        if (activeRun.length >= 2) {
          survivingRuns.push(activeRun);
        }
        activeRun = [p0, p1];
      }

      if (k1 < 1 - 1e-4) {
        if (activeRun.length >= 2) {
          survivingRuns.push(activeRun);
        }
        activeRun = [];
      }
    }

    if (keepIntervals.length === 0) {
      if (activeRun.length >= 2) {
        survivingRuns.push(activeRun);
      }
      activeRun = [];
    }
  }

  if (activeRun.length >= 2) {
    survivingRuns.push(activeRun);
  }

  if (!anyErased) {
    return { result: [stroke], changed: false };
  }

  // Drop tiny negligible fragments below stroke visual scale to prevent orphan dots after erasing
  const minFragmentLen = Math.max(0.015, stroke.size * 0.35);
  const cleaned: FreehandStroke[] = [];
  for (let idx = 0; idx < survivingRuns.length; idx++) {
    const run = survivingRuns[idx];
    if (run.length < 2) continue;
    if (computePolylineLength(run) < minFragmentLen) continue;
    cleaned.push({
      id: cleaned.length === 0 && survivingRuns.length === 1 ? stroke.id : createSplitId(stroke.id, idx),
      kind: 'freehand',
      tool: stroke.tool,
      color: stroke.color,
      size: stroke.size,
      opacity: stroke.opacity,
      points: run,
      createdAt: stroke.createdAt,
    });
  }

  return { result: cleaned, changed: true };
}

/**
 * Applies partial swept-capsule erasing across an annotation list.
 * Erases ONLY `kind === 'freehand'` strokes; shapes, arrows, and text boxes remain untouched.
 */
export function eraseAnnotationsWithCapsule(
  annotations: ReadonlyArray<BoardAnnotation>,
  segA: StrokePoint,
  segB: StrokePoint,
  eraserRadius: number
): { annotations: BoardAnnotation[]; changed: boolean } {
  let anyChanged = false;
  const next: BoardAnnotation[] = [];

  for (const item of annotations) {
    if (item.kind !== 'freehand') {
      next.push(item);
      continue;
    }
    const { result, changed } = eraseStrokeBySweptWrapper(
      item,
      segA,
      segB,
      eraserRadius
    );
    if (changed) anyChanged = true;
    for (const seg of result) {
      next.push(seg);
    }
  }

  return anyChanged
    ? { annotations: next, changed: true }
    : { annotations: annotations as BoardAnnotation[], changed: false };
}

function eraseStrokeBySweptWrapper(
  stroke: FreehandStroke,
  segA: StrokePoint,
  segB: StrokePoint,
  eraserRadius: number
) {
  return eraseStrokeWithSweptCapsule(stroke, segA, segB, eraserRadius);
}
