import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { DRAWING_BOARD_MARGIN } from '../types/drawing';
import { BOARD_FRONT_Z } from '../types/note';
import {
  buildStaticStrokeGeometry,
  clampPointToBoardBounds,
  createDrawingStrokeSession,
  estimateRibbonMaxCounts,
  intersectRayWithBoardPlane,
  shouldAppendStrokePoint,
  smoothStrokePoints,
  writeStrokeRibbonToBuffers,
} from './strokeGeometry';

describe('strokeGeometry', () => {
  it('intersects rays accurately onto the physical board front plane', () => {
    const ray = new THREE.Ray(
      new THREE.Vector3(2.5, -1.25, 8),
      new THREE.Vector3(0, 0, -1)
    );
    const hit = intersectRayWithBoardPlane(ray);
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeCloseTo(2.5, 5);
    expect(hit!.y).toBeCloseTo(-1.25, 5);

    const angledDir = new THREE.Vector3(1.5 - 3, 2 - 4, BOARD_FRONT_Z - 10).normalize();
    const angledRay = new THREE.Ray(new THREE.Vector3(3, 4, 10), angledDir);
    const angledHit = intersectRayWithBoardPlane(angledRay);
    expect(angledHit).not.toBeNull();
    expect(angledHit!.x).toBeCloseTo(1.5, 4);
    expect(angledHit!.y).toBeCloseTo(2, 4);

    // Parallel ray never hits plane
    const parallelRay = new THREE.Ray(
      new THREE.Vector3(0, 0, 5),
      new THREE.Vector3(1, 0, 0)
    );
    expect(intersectRayWithBoardPlane(parallelRay)).toBeNull();
  });

  it('clamps stroke points cleanly inside all four board boundaries minus margin and radius', () => {
    const strokeWidth = 0.08;
    const margin = DRAWING_BOARD_MARGIN + strokeWidth * 0.5;

    const left = clampPointToBoardBounds(-100, 0, DEFAULT_BOUNDS, strokeWidth);
    const right = clampPointToBoardBounds(100, 0, DEFAULT_BOUNDS, strokeWidth);
    const top = clampPointToBoardBounds(0, 100, DEFAULT_BOUNDS, strokeWidth);
    const bottom = clampPointToBoardBounds(0, -100, DEFAULT_BOUNDS, strokeWidth);

    expect(left.x).toBeCloseTo(DEFAULT_BOUNDS.left + margin, 5);
    expect(right.x).toBeCloseTo(DEFAULT_BOUNDS.right - margin, 5);
    expect(top.y).toBeCloseTo(DEFAULT_BOUNDS.top - margin, 5);
    expect(bottom.y).toBeCloseTo(DEFAULT_BOUNDS.bottom + margin, 5);
  });

  it('smooths curves while keeping start and end anchors intact and filtering jitter', () => {
    expect(shouldAppendStrokePoint(undefined, { x: 0, y: 0 }, 0.06)).toBe(true);
    expect(shouldAppendStrokePoint({ x: 0, y: 0 }, { x: 0.002, y: 0.002 }, 0.06)).toBe(
      false
    );
    expect(shouldAppendStrokePoint({ x: 0, y: 0 }, { x: 0.04, y: 0 }, 0.06)).toBe(true);

    const pts = [
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 0 },
    ];
    const smoothed = smoothStrokePoints(pts, 2);
    expect(smoothed.length).toBeGreaterThan(pts.length);
    expect(smoothed[0]).toEqual(pts[0]);
    expect(smoothed[smoothed.length - 1]).toEqual(pts[pts.length - 1]);
  });

  it('builds finite indexed BufferGeometry with +Z normals for single dots and multi-point strokes', () => {
    const dotGeom = buildStaticStrokeGeometry([{ x: 1, y: -2 }], 0.06);
    const dotPos = dotGeom.getAttribute('position') as THREE.BufferAttribute;
    const dotNorm = dotGeom.getAttribute('normal') as THREE.BufferAttribute;
    expect(dotPos.count).toBeGreaterThan(3);
    expect(dotGeom.index?.count ?? 0).toBeGreaterThan(0);
    for (let i = 0; i < dotNorm.count; i++) {
      expect(dotNorm.getZ(i)).toBe(1);
    }
    dotGeom.dispose();

    const lineGeom = buildStaticStrokeGeometry(
      [
        { x: -3, y: -1 },
        { x: -1, y: 0.5 },
        { x: 1, y: -0.5 },
        { x: 3, y: 1.5 },
      ],
      0.08
    );
    const pos = lineGeom.getAttribute('position') as THREE.BufferAttribute;
    const uv = lineGeom.getAttribute('uv') as THREE.BufferAttribute;
    expect(pos.count).toBeGreaterThan(10);
    expect(lineGeom.index?.count ?? 0).toBeGreaterThan(12);
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(uv.getX(i))).toBe(true);
      expect(Number.isFinite(uv.getY(i))).toBe(true);
    }
    lineGeom.dispose();

    // Live buffer writer respects pre-allocated buffer caps cleanly
    const est = estimateRibbonMaxCounts(200);
    const outPos = new Float32Array(est.maxVertices * 3);
    const outUv = new Float32Array(est.maxVertices * 2);
    const outIdx = new Uint16Array(est.maxIndices);
    const res = writeStrokeRibbonToBuffers(
      [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.5 },
        { x: 1.2, y: 0.1 },
      ],
      0.06,
      outPos,
      outUv,
      outIdx,
      2
    );
    expect(res.vertexCount).toBeGreaterThan(0);
    expect(res.indexCount).toBeGreaterThan(0);
  });

  it('rejects right/middle/non-primary/pinch pointers and cancels cleanly when pointer drops', () => {
    const session = createDrawingStrokeSession();

    // Right-click & middle-click & non-primary rejected
    expect(
      session.start({
        pointerId: 1,
        pointerType: 'mouse',
        button: 2,
        isPrimary: true,
        x: 0,
        y: 0,
        bounds: DEFAULT_BOUNDS,
        strokeWidth: 0.06,
      })
    ).toBe(false);

    expect(
      session.start({
        pointerId: 1,
        pointerType: 'mouse',
        button: 1,
        isPrimary: true,
        x: 0,
        y: 0,
        bounds: DEFAULT_BOUNDS,
        strokeWidth: 0.06,
      })
    ).toBe(false);

    expect(
      session.start({
        pointerId: 2,
        pointerType: 'touch',
        button: 0,
        isPrimary: false,
        x: 0,
        y: 0,
        bounds: DEFAULT_BOUNDS,
        strokeWidth: 0.06,
      })
    ).toBe(false);

    // Primary left drag starts, clamps out-of-bounds movement, and handles cancel
    expect(
      session.start({
        pointerId: 10,
        pointerType: 'mouse',
        button: 0,
        isPrimary: true,
        x: 0,
        y: 0,
        bounds: DEFAULT_BOUNDS,
        strokeWidth: 0.06,
      })
    ).toBe(true);

    expect(
      session.move({
        pointerId: 10,
        x: 999,
        y: -999,
        bounds: DEFAULT_BOUNDS,
        strokeWidth: 0.06,
      })
    ).toBe(true);
    const pts = session.getPoints();
    expect(pts[pts.length - 1].x).toBeLessThan(DEFAULT_BOUNDS.right);
    expect(pts[pts.length - 1].y).toBeGreaterThan(DEFAULT_BOUNDS.bottom);

    // Pinch gesture (second finger down during touch stroke) aborts cleanly
    const touchSession = createDrawingStrokeSession();
    expect(
      touchSession.start({
        pointerId: 20,
        pointerType: 'touch',
        button: 0,
        isPrimary: true,
        x: 0,
        y: 0,
        bounds: DEFAULT_BOUNDS,
        strokeWidth: 0.06,
      })
    ).toBe(true);
    expect(touchSession.registerExtraPointerDown(21)).toBe(true);
    expect(touchSession.getActivePointerId()).toBeNull();
    expect(touchSession.getPoints()).toEqual([]);

    // Primary mouse stroke finishes cleanly via finish()
    const finished = session.finish({
      pointerId: 10,
      x: 2.2,
      y: 1.5,
      bounds: DEFAULT_BOUNDS,
      strokeWidth: 0.06,
    });
    expect(finished).not.toBeNull();
    expect(finished!.length).toBeGreaterThanOrEqual(2);

    // Cancellation resets state
    expect(
      session.start({
        pointerId: 13,
        pointerType: 'mouse',
        button: 0,
        isPrimary: true,
        x: 0,
        y: 0,
        bounds: DEFAULT_BOUNDS,
        strokeWidth: 0.06,
      })
    ).toBe(true);
    expect(session.cancel(13)).toBe(true);
    expect(session.getActivePointerId()).toBeNull();
  });
});
