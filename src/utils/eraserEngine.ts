import type { DrawingStroke, StrokePoint } from '../types/drawing';

function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-10) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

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

function lerpOptPressure(
  a: number | undefined,
  b: number | undefined,
  t: number
): number | undefined {
  if (a === undefined && b === undefined) return undefined;
  const pa = a ?? 0.5;
  const pb = b ?? 0.5;
  return Math.round((pa + (pb - pa) * t) * 100) / 100;
}

function createSplitStrokeId(baseId: string, partIndex: number): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return `${baseId}#${partIndex}-${suffix}`;
}

/**
 * Partially erases a `DrawingStroke` along a swept circular capsule `(segA, segB)` at `eraserRadius`.
 * Untouched strokes return the exact same object reference (`changed: false`); partially erased
 * strokes split into valid surviving fragments retaining tool/style/pressure/layer rank cleanly.
 */
export function eraseStrokeWithSweptCapsule(
  stroke: DrawingStroke,
  segA: StrokePoint,
  segB: StrokePoint,
  eraserRadius: number
): { result: DrawingStroke[]; changed: boolean } {
  const effectiveR = Math.max(0.01, eraserRadius + stroke.thickness * 0.42);

  const sweepDx = segB.x - segA.x;
  const sweepDy = segB.y - segA.y;
  const sweepLen = Math.hypot(sweepDx, sweepDy);
  const stepMax = Math.max(0.008, eraserRadius * 0.35);
  const steps = Math.max(1, Math.ceil(sweepLen / stepMax));

  const capsuleCenters: Array<{ x: number; y: number }> = [];
  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    capsuleCenters.push({
      x: segA.x + sweepDx * t,
      y: segA.y + sweepDy * t,
    });
  }

  if (stroke.points.length === 1) {
    const p = stroke.points[0];
    const distSq = pointToSegmentDistanceSq(p.x, p.y, segA.x, segA.y, segB.x, segB.y);
    if (distSq <= effectiveR * effectiveR) {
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
      if (activeRun.length === 0) {
        activeRun.push({ ...a });
      }
      activeRun.push({ ...b });
      continue;
    }

    anyErased = true;
    const merged = mergeSortedIntervals(clipped);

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
      const p0: StrokePoint = {
        x: a.x + dx * k0,
        y: a.y + dy * k0,
        ...(lerpOptPressure(a.pressure, b.pressure, k0) !== undefined
          ? { pressure: lerpOptPressure(a.pressure, b.pressure, k0) }
          : {}),
      };
      const p1: StrokePoint = {
        x: a.x + dx * k1,
        y: a.y + dy * k1,
        ...(lerpOptPressure(a.pressure, b.pressure, k1) !== undefined
          ? { pressure: lerpOptPressure(a.pressure, b.pressure, k1) }
          : {}),
      };

      if (k0 <= 1e-4 && activeRun.length > 0) {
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

  const minFragmentLen = Math.max(0.015, stroke.thickness * 0.35);
  const cleaned: DrawingStroke[] = [];
  for (let idx = 0; idx < survivingRuns.length; idx++) {
    const run = survivingRuns[idx];
    if (run.length < 2) continue;
    if (computePolylineLength(run) < minFragmentLen) continue;
    cleaned.push({
      ...stroke,
      id:
        cleaned.length === 0 && survivingRuns.length === 1
          ? stroke.id
          : createSplitStrokeId(stroke.id, idx),
      points: run,
    });
  }

  return { result: cleaned, changed: true };
}

/**
 * Erases ONLY `DrawingStroke[]` items across a swept eraser segment.
 * Other board objects (Notes, Photos, Documents, TextBoxes, Shapes, Arrows) are never affected.
 */
export function eraseStrokesWithCapsule(
  strokes: ReadonlyArray<DrawingStroke>,
  segA: StrokePoint,
  segB: StrokePoint,
  eraserThickness: number
): { strokes: DrawingStroke[]; changed: boolean } {
  const eraserRadius = Math.max(0.02, eraserThickness * 0.5);
  let anyChanged = false;
  const next: DrawingStroke[] = [];

  for (const stroke of strokes) {
    const { result, changed } = eraseStrokeWithSweptCapsule(
      stroke,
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
    ? { strokes: next, changed: true }
    : { strokes: strokes as DrawingStroke[], changed: false };
}
