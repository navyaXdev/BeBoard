import { describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  ARROW_STYLE_PRESETS,
  type ArrowAnnotation,
  type FreehandStroke,
  type ShapeAnnotation,
  type TextAnnotation,
} from '../types/drawing';
import {
  buildArrowGeometry,
  computeArrowPathPoints,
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
  type BoardAttachableTarget,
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

  it('attaches arrows magnetically to sticky notes, pinned photos, and pinned documents, follows movement, and cleans up deletions', () => {
    const noteTarget: BoardAttachableTarget = {
      targetKind: 'note',
      targetId: 'note-1',
      cx: -3,
      cy: 1,
      width: 2.4,
      height: 2.4,
      rotation: 0,
    };
    const photoTarget: BoardAttachableTarget = {
      targetKind: 'photo',
      targetId: 'photo-1',
      cx: 4,
      cy: -1,
      width: 3.2,
      height: 2.8,
      rotation: 0,
    };
    const docTarget: BoardAttachableTarget = {
      targetKind: 'document',
      targetId: 'doc-1',
      cx: 0,
      cy: -3,
      width: 2.6,
      height: 3.4,
      rotation: 0,
    };

    const extraTargets = [noteTarget, photoTarget, docTarget];

    // Snap start to East edge of sticky note (-3 + 1.2 = -1.8, y = 1)
    const sSnap = findMagneticAttachment(-1.75, 1.02, [], 0.4, undefined, extraTargets);
    expect(sSnap).not.toBeNull();
    expect(sSnap!.targetKind).toBe('note');
    expect(sSnap!.targetId).toBe('note-1');
    expect(sSnap!.x).toBeCloseTo(-1.8, 5);

    // Snap end to West edge of pinned photo (4 - 1.6 = 2.4, y = -1)
    const eSnap = findMagneticAttachment(2.38, -1.0, [], 0.4, undefined, extraTargets);
    expect(eSnap).not.toBeNull();
    expect(eSnap!.targetKind).toBe('photo');
    expect(eSnap!.targetId).toBe('photo-1');
    expect(eSnap!.x).toBeCloseTo(2.4, 5);

    const arrow: ArrowAnnotation = {
      id: 'arr-board-items',
      kind: 'arrow',
      x1: sSnap!.x,
      y1: sSnap!.y,
      x2: eSnap!.x,
      y2: eSnap!.y,
      color: '#D95B4E',
      strokeWidth: 0.05,
      headStyle: 'filled',
      opacity: 0.96,
      startBinding: sSnap!.binding,
      endBinding: eSnap!.binding,
      createdAt: 1000,
    };

    // Move photo and resize doc, rotate note -> arrow follows automatically
    const movedPhoto: BoardAttachableTarget = { ...photoTarget, cx: 5, cy: 2, width: 4.0 };
    const rotatedNote: BoardAttachableTarget = { ...noteTarget, rotation: Math.PI / 2 };
    const synced = syncBoundArrows([arrow], [rotatedNote, movedPhoto, docTarget]);
    expect(synced.changed).toBe(true);

    const updated = synced.annotations[0] as ArrowAnnotation;
    // Note rotated +90deg: East local (+1.2, 0) becomes North (-3, 1 + 1.2 = 2.2)
    expect(updated.x1).toBeCloseTo(-3, 4);
    expect(updated.y1).toBeCloseTo(2.2, 4);
    // Moved/widened photo West edge (5 - 2.0 = 3.0, y = 2)
    expect(updated.x2).toBeCloseTo(3.0, 4);
    expect(updated.y2).toBeCloseTo(2.0, 4);

    // Delete sticky note -> startBinding clears safely while preserving arrow's last coordinates
    const afterNoteDelete = syncBoundArrows([updated], [movedPhoto, docTarget]);
    const finalArrow = afterNoteDelete.annotations[0] as ArrowAnnotation;
    expect(finalArrow.startBinding).toBeNull();
    expect(finalArrow.x1).toBeCloseTo(-3, 4);
    expect(finalArrow.y1).toBeCloseTo(2.2, 4);
    expect(finalArrow.endBinding?.targetKind).toBe('photo');
    expect(finalArrow.endBinding?.targetId).toBe('photo-1');
  });

  it('builds geometry and hit-tests all arrow route styles, line patterns, and independent arrowheads', () => {
    for (const preset of ARROW_STYLE_PRESETS) {
      for (const strokeWidth of [0.028, 0.11]) {
        const ann: ArrowAnnotation = {
          id: `arr-${preset.id}-${strokeWidth}`,
          kind: 'arrow',
          x1: -2,
          y1: -1,
          x2: 2,
          y2: 1,
          color: '#F4F1EA',
          strokeWidth,
          headStyle: preset.endHead === 'open' ? 'open' : 'filled',
          startHead: preset.startHead,
          endHead: preset.endHead,
          routeStyle: preset.routeStyle,
          lineStyle: preset.lineStyle,
          opacity: 0.96,
          createdAt: 1000,
        };

        const geom = buildArrowGeometry(ann);
        expect(geom.getAttribute('position').count).toBeGreaterThan(0);
        expect(geom.getAttribute('normal').getZ(0)).toBe(1);
        geom.dispose();

        const pts = computeArrowPathPoints(ann);
        if (preset.routeStyle === 'curved') {
          expect(pts.length).toBeGreaterThan(10);
          // Midpoint of curved arc lifts perpendicularly off chord midpoint (0, 0)
          const mid = pts[Math.floor(pts.length / 2)];
          expect(Math.hypot(mid.x, mid.y)).toBeGreaterThan(0.2);
          expect(hitTestAnnotation(ann, mid.x, mid.y, 0.16)).toBe(true);
        } else if (preset.routeStyle === 'elbow') {
          expect(pts.length).toBe(4);
          // Corner vertex on elbow bend hits accurately
          expect(hitTestAnnotation(ann, pts[1].x, pts[1].y, 0.16)).toBe(true);
        }
      }
    }
  });
});
