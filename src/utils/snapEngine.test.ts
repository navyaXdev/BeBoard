import { describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import type {
  ArrowAnnotation,
  FreehandStroke,
  ShapeAnnotation,
  TextAnnotation,
} from '../types/drawing';
import {
  moveAnnotationsGroupWithinBounds,
  resizeAnnotationWithHandle,
  rotateAnnotationToWorldPoint,
} from './annotationGeometry';
import {
  hitTestAnnotation,
  hitTestAnnotationHandle,
  pickAnnotationsInRect,
} from './annotationHitTest';
import {
  computeDragSnap,
  findMagneticAttachment,
  getTargetAnchorsWorld,
  syncBoundArrows,
} from './snapEngine';

function makeRect(id: string, x1: number, y1: number, x2: number, y2: number, rotation = 0): ShapeAnnotation {
  return {
    id,
    kind: 'shape',
    shape: 'rect',
    x1,
    y1,
    x2,
    y2,
    strokeColor: '#E6B84C',
    strokeWidth: 0.05,
    fillColor: null,
    opacity: 0.96,
    rotation,
    createdAt: 1000,
  };
}

function makeText(id: string, x: number, y: number, w = 2, h = 1): TextAnnotation {
  return {
    id,
    kind: 'textbox',
    x,
    y,
    width: w,
    height: h,
    text: 'Clue',
    fontSize: 'm',
    fontFamily: 'caveat',
    color: '#231C16',
    bold: false,
    italic: false,
    align: 'left',
    bgStyle: 'paper',
    opacity: 1,
    createdAt: 1000,
  };
}

describe('snapEngine & Phase 3 rotation/handles/marquee', () => {
  it('snaps arrow endpoints magnetically to compatible targets and ignores freehand strokes', () => {
    const rect = makeRect('r1', -4, -1, -2, 1);
    const stroke: FreehandStroke = {
      id: 'st-1',
      kind: 'freehand',
      tool: 'pen',
      color: '#F4F1EA',
      size: 0.04,
      opacity: 0.96,
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
      createdAt: 1000,
    };

    // East anchor of r1 is at (-2, 0)
    const snap = findMagneticAttachment(-1.88, 0.05, [stroke, rect], 0.35);
    expect(snap).not.toBeNull();
    expect(snap!.targetId).toBe('r1');
    expect(snap!.anchor).toBe('e');
    expect(snap!.x).toBeCloseTo(-2, 5);
    expect(snap!.y).toBeCloseTo(0, 5);

    // Near freehand stroke only -> must NOT attach
    expect(findMagneticAttachment(0.5, 0.05, [stroke], 0.35)).toBeNull();
  });

  it('keeps connected arrow endpoints synchronized across target move, resize, and rotation, and cleans up on delete', () => {
    const rect = makeRect('box-a', -4, -1, -2, 1);
    const text = makeText('txt-b', 3, 0, 2, 1);

    const rectSnap = findMagneticAttachment(-2, 0, [rect], 0.4)!;
    const textSnap = findMagneticAttachment(2, 0, [text], 0.4)!;

    const arrow: ArrowAnnotation = {
      id: 'arr-1',
      kind: 'arrow',
      x1: rectSnap.x,
      y1: rectSnap.y,
      x2: textSnap.x,
      y2: textSnap.y,
      color: '#D95B4E',
      strokeWidth: 0.05,
      headStyle: 'filled',
      opacity: 0.96,
      startBinding: rectSnap.binding,
      endBinding: textSnap.binding,
      createdAt: 1000,
    };

    // 1. Move target rect & resize target text box
    const movedRect = { ...rect, x1: rect.x1 - 1, x2: rect.x2 - 1, y1: rect.y1 + 2, y2: rect.y2 + 2 };
    const resizedText = resizeAnnotationWithHandle(text, 'w', 1.5, 0, DEFAULT_BOUNDS);
    const synced1 = syncBoundArrows([movedRect, resizedText, arrow]);
    expect(synced1.changed).toBe(true);

    const updatedArrow = synced1.annotations[2] as ArrowAnnotation;
    expect(updatedArrow.x1).toBeCloseTo(-3, 5); // new East edge of movedRect
    expect(updatedArrow.y1).toBeCloseTo(2, 5);
    expect(updatedArrow.x2).toBeCloseTo(1.5, 5); // new West edge of resizedText

    // 2. Rotate target rect 90 degrees CW around center (-4, 2) -> East edge rotates to South (-4, 1)
    const rotatedRect = { ...movedRect, rotation: -Math.PI / 2 };
    const synced2 = syncBoundArrows([rotatedRect, resizedText, updatedArrow]);
    const rotArrow = synced2.annotations[2] as ArrowAnnotation;
    expect(rotArrow.x1).toBeCloseTo(-4, 4);
    expect(rotArrow.y1).toBeCloseTo(1, 4);

    // 3. Delete target rect -> cleans up startBinding safely without breaking arrow
    const syncedAfterDelete = syncBoundArrows([resizedText, rotArrow]);
    const orphanSafeArrow = syncedAfterDelete.annotations[1] as ArrowAnnotation;
    expect(orphanSafeArrow.startBinding).toBeNull();
    expect(orphanSafeArrow.endBinding?.targetId).toBe('txt-b');
  });

  it('computes edge/center alignment guides, grid snap, and respects Alt bypass', () => {
    const res = computeDragSnap({
      movingBox: { minX: 1.05, maxX: 2.65, minY: 0, maxY: 2 },
      staticBoxes: [{ minX: 1.0, maxX: 2.0, minY: -3, maxY: -1 }],
      snapThreshold: 0.14,
      gridSnapEnabled: true,
      gridStep: 0.25,
      disabled: false,
    });

    expect(res.dx).toBeCloseTo(-0.05, 5); // aligns minX to 1.0
    expect(res.guides).toHaveLength(1);
    expect(res.guides[0].axis).toBe('x');
    expect(res.guides[0].coord).toBeCloseTo(1.0, 5);

    const bypassed = computeDragSnap({
      movingBox: { minX: 1.05, maxX: 2.65, minY: 0, maxY: 2 },
      staticBoxes: [{ minX: 1.0, maxX: 2.0, minY: -3, maxY: -1 }],
      snapThreshold: 0.14,
      gridSnapEnabled: true,
      gridStep: 0.25,
      disabled: true,
    });
    expect(bypassed).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it('supports 8 edge/corner handles, rotate handle, rotated hit-test, marquee rect, and group move', () => {
    const rect = makeRect('r1', -1, -1, 1, 1);
    const rotated = rotateAnnotationToWorldPoint(rect, 1, 1, true); // ~-45 deg snapped to 15 deg steps
    expect(rotated.rotation).toBeCloseTo(-Math.PI / 4, 5);

    // Rotate handle & edge handles work even when rotated
    const eastAnchor = getTargetAnchorsWorld(rotated).find((a) => a.anchor === 'e')!;
    expect(hitTestAnnotationHandle(rotated, eastAnchor.x, eastAnchor.y, 0.25)).toBe('e');
    expect(hitTestAnnotation(rotated, eastAnchor.x, eastAnchor.y, 0.15)).toBe(true);

    // Resize rotated West edge slightly inward
    const resizedRotated = resizeAnnotationWithHandle(rotated, 'n', 0, 2, DEFAULT_BOUNDS);
    expect(resizedRotated.rotation).toBeCloseTo(-Math.PI / 4, 5);

    // Marquee rectangle picks intersecting annotations
    const txt = makeText('t1', 4, 2, 2, 1);
    expect(pickAnnotationsInRect([rotated, txt], -2, -2, 2, 2)).toEqual(['r1']);
    expect(pickAnnotationsInRect([rotated, txt], -2, -2, 6, 4)).toEqual(['r1', 't1']);

    // Multi-object group move preserves exact relative distance between objects even clamped to board edge
    const groupRes = moveAnnotationsGroupWithinBounds([rect, txt], 50, 0, DEFAULT_BOUNDS);
    const movedRect = groupRes.items[0] as ShapeAnnotation;
    const movedTxt = groupRes.items[1] as TextAnnotation;
    const rectCenterX = (movedRect.x1 + movedRect.x2) / 2;
    expect(movedTxt.x - rectCenterX).toBeCloseTo(4 - 0, 5);
  });
});
