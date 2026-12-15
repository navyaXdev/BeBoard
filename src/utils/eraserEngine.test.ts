import { describe, expect, it } from 'vitest';
import type { BoardAnnotation, FreehandStroke, ShapeAnnotation } from '../types/drawing';
import {
  computeEffectiveEraserRadius,
  eraseAnnotationsWithCapsule,
  eraseStrokeWithSweptCapsule,
} from './eraserEngine';

function makeStroke(
  id: string,
  points: Array<{ x: number; y: number }>,
  size = 0.05
): FreehandStroke {
  return {
    id,
    kind: 'freehand',
    tool: 'chalk',
    color: '#F4F1EA',
    size,
    opacity: 0.92,
    points,
    createdAt: 1000,
  };
}

describe('eraserEngine', () => {
  it('computes zoom-predictable world radii and respects clamps', () => {
    const closeR = computeEffectiveEraserRadius('medium', 4, 42);
    const farR = computeEffectiveEraserRadius('medium', 40, 42);
    expect(farR).toBeGreaterThan(closeR);
    expect(computeEffectiveEraserRadius('small', 0.1, 42)).toBeGreaterThanOrEqual(0.045);
    expect(computeEffectiveEraserRadius('large', 500, 42)).toBeLessThanOrEqual(1.8);
    expect(computeEffectiveEraserRadius('medium', undefined)).toBe(0.28);
  });

  it('partially erases middle of stroke cleanly, splitting into two segments preserving styling', () => {
    const stroke = makeStroke('s1', [
      { x: -3, y: 0 },
      { x: 3, y: 0 },
    ]);

    const res = eraseStrokeWithSweptCapsule(
      stroke,
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      0.5
    );

    expect(res.changed).toBe(true);
    expect(res.result).toHaveLength(2);
    const [leftSeg, rightSeg] = res.result;

    // Distinct IDs, preserved properties
    expect(leftSeg.id).not.toBe(rightSeg.id);
    expect(leftSeg.tool).toBe('chalk');
    expect(leftSeg.color).toBe('#F4F1EA');
    expect(leftSeg.size).toBe(0.05);
    expect(leftSeg.opacity).toBe(0.92);

    // Untouched ends retained, erased middle gap cleared cleanly
    expect(leftSeg.points[0].x).toBeCloseTo(-3, 5);
    expect(leftSeg.points[leftSeg.points.length - 1].x).toBeLessThan(-0.45);
    expect(rightSeg.points[0].x).toBeGreaterThan(0.45);
    expect(rightSeg.points[rightSeg.points.length - 1].x).toBeCloseTo(3, 5);
  });

  it('catches multiple intersecting strokes along a continuous swept capsule without skipping', () => {
    const sA = makeStroke('a', [
      { x: -2, y: -2 },
      { x: -2, y: 2 },
    ]);
    const sB = makeStroke('b', [
      { x: 0, y: -2 },
      { x: 0, y: 2 },
    ]);
    const sC = makeStroke('c', [
      { x: 2, y: -2 },
      { x: 2, y: 2 },
    ]);
    const shape: ShapeAnnotation = {
      id: 'shape-1',
      kind: 'shape',
      shape: 'rect',
      x1: -1,
      y1: -1,
      x2: 1,
      y2: 1,
      strokeColor: '#E6B84C',
      strokeWidth: 0.05,
      fillColor: null,
      opacity: 0.96,
      createdAt: 1000,
    };

    const all: BoardAnnotation[] = [sA, sB, sC, shape];

    // Fast sweep across X = [-3 -> +3] at Y = 0
    const res = eraseAnnotationsWithCapsule(
      all,
      { x: -3, y: 0 },
      { x: 3, y: 0 },
      0.35
    );

    expect(res.changed).toBe(true);
    // 3 strokes each split into 2 segments = 6 freehand + 1 untouched shape
    expect(res.annotations.filter((a) => a.kind === 'freehand')).toHaveLength(6);
    expect(res.annotations.find((a) => a.id === 'shape-1')).toBe(shape);
  });

  it('removes whole small strokes and negligible fragments cleanly', () => {
    const tinyDot = makeStroke('dot', [{ x: 0.1, y: 0.1 }], 0.04);
    const shortStub = makeStroke('stub', [
      { x: 0, y: 0 },
      { x: 0.2, y: 0 },
    ]);

    const res = eraseAnnotationsWithCapsule(
      [tinyDot, shortStub],
      { x: 0, y: 0 },
      { x: 0.25, y: 0 },
      0.25
    );
    expect(res.changed).toBe(true);
    expect(res.annotations).toHaveLength(0);
  });
});
