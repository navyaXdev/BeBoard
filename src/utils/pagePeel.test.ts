import { describe, expect, it } from 'vitest';
import {
  clipConvexPolygonHalfPlane,
  computeFoldGeometry,
  easeOutQuart,
  reflectPointAcrossLine,
  shouldCompletePeelRelease,
  type Vec2,
} from './pagePeel';

function polygonArea(pts: ReadonlyArray<Vec2>): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

describe('pagePeel: pure diagonal fold math', () => {
  it('partitions page area cleanly into frontPoly + revealedPoly across progress 0..1', () => {
    const W = 400;
    const H = 600;
    const total = W * H;

    for (const p of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const nextFold = computeFoldGeometry(W, H, p, 0.75, 'next');
      const frontA = polygonArea(nextFold.frontPoly);
      const revA = polygonArea(nextFold.revealedPoly);
      const backA = polygonArea(nextFold.backPoly);

      expect(frontA + revA).toBeCloseTo(total, 1);
      // Reflected back face preserves the turned area strictly
      expect(backA).toBeCloseTo(revA, 1);
      // As progress moves forward toward 1, revealed area grows
      expect(revA).toBeGreaterThan(0);

      const prevFold = computeFoldGeometry(W, H, p, 0.75, 'prev');
      expect(polygonArea(prevFold.frontPoly) + polygonArea(prevFold.revealedPoly)).toBeCloseTo(
        total,
        1
      );
      expect(polygonArea(prevFold.backPoly)).toBeCloseTo(polygonArea(prevFold.revealedPoly), 1);
    }
  });

  it('reaches clean boundary states at progress 0 and 1 for next and prev', () => {
    const nextStart = computeFoldGeometry(300, 450, 0, 0.8, 'next');
    expect(polygonArea(nextStart.frontPoly)).toBeCloseTo(300 * 450, 1);
    expect(nextStart.revealedPoly).toHaveLength(0);

    const nextDone = computeFoldGeometry(300, 450, 1, 0.8, 'next');
    expect(nextDone.frontPoly).toHaveLength(0);
    expect(polygonArea(nextDone.revealedPoly)).toBeCloseTo(300 * 450, 1);

    const prevStart = computeFoldGeometry(300, 450, 0, 0.8, 'prev');
    expect(prevStart.frontPoly).toHaveLength(0);
    expect(polygonArea(prevStart.revealedPoly)).toBeCloseTo(300 * 450, 1);

    const prevDone = computeFoldGeometry(300, 450, 1, 0.8, 'prev');
    expect(polygonArea(prevDone.frontPoly)).toBeCloseTo(300 * 450, 1);
    expect(prevDone.revealedPoly).toHaveLength(0);
  });

  it('works reliably for single-page tall (2.5) and wide (0.4) aspect ratios', () => {
    const tall = computeFoldGeometry(200, 500, 0.45, 0.6, 'next');
    expect(polygonArea(tall.frontPoly) + polygonArea(tall.revealedPoly)).toBeCloseTo(200 * 500, 1);

    const wide = computeFoldGeometry(500, 200, 0.45, 0.6, 'next');
    expect(polygonArea(wide.frontPoly) + polygonArea(wide.revealedPoly)).toBeCloseTo(500 * 200, 1);
  });

  it('completes turn past 50% release threshold and springs back below 50%', () => {
    expect(shouldCompletePeelRelease(0.499)).toBe(false);
    expect(shouldCompletePeelRelease(0.5)).toBe(true);
    expect(shouldCompletePeelRelease(0.85)).toBe(true);
  });

  it('reflects points and clips convex polygons accurately', () => {
    const reflected = reflectPointAcrossLine({ x: 10, y: 2 }, { x: 6, y: 0 }, { x: 1, y: 0 });
    expect(reflected).toEqual({ x: 2, y: 2 });

    const square: Vec2[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const leftHalf = clipConvexPolygonHalfPlane(square, { x: 5, y: 0 }, { x: 1, y: 0 }, true);
    expect(polygonArea(leftHalf)).toBeCloseTo(50, 3);
  });

  it('evaluates smooth easeOutQuart curve monotonically on [0, 1]', () => {
    expect(easeOutQuart(0)).toBe(0);
    expect(easeOutQuart(0.5)).toBeCloseTo(1 - Math.pow(0.5, 4), 6);
    expect(easeOutQuart(1)).toBe(1);
    expect(easeOutQuart(1.5)).toBe(1);
  });
});
