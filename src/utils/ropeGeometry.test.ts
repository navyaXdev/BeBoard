import { describe, expect, it } from 'vitest';
import { BOARD_FRONT_Z, NEW_NOTE_FORMAT, type StickyNote } from '../types/note';
import type { PinnedPhoto } from '../types/photo';
import {
  ROPE_PIN_ATTACH_Z_OFFSET,
  buildLiveConnectableSnapshot,
  computeNotePinAnchor,
  computePhotoPinAnchor,
  makeConnectableKey,
} from './connectables';
import { canSelectRopeHitTube, resolveHighestPriorityHit } from './inputPriority';
import {
  ROPE_CONSTANT_LIFT_Z,
  ROPE_MAX_SAG_UNITS,
  ROPE_TAUT_MAX_SAG_UNITS,
  computeMaxCrossedSurfaceZ,
  computeRopeMidTargetZ,
  computeRopePointAt,
  computeRopeSag,
} from './ropeGeometry';
import { LAYER_Z_MIN } from './layerOrder';

function makeNote(
  id: string,
  size: StickyNote['noteSize'],
  rotation: number,
  x = 0,
  y = 0
): StickyNote {
  return {
    id,
    text: 'Test',
    color: 'yellow',
    x,
    y,
    rotation,
    zIndex: 1,
    createdAt: 1,
    ...NEW_NOTE_FORMAT,
    noteSize: size,
    runs: [],
    blocks: [{ type: 'text', checked: false }],
  };
}

function makePhoto(id: string, width: number, aspect: number, rotation: number): PinnedPhoto {
  return {
    id,
    imageId: 'img-1',
    caption: '',
    x: 2,
    y: 1,
    width,
    aspect,
    rotation,
    zIndex: 2,
    createdAt: 2,
  };
}

describe('connectables registry anchors, ropeGeometry curves & pointer priority', () => {
  it('computes accurate rotated world pin anchors for notes (all 3 sizes) and photos', () => {
    const deg3 = (3 * Math.PI) / 180;
    const negDeg3 = (-3 * Math.PI) / 180;

    for (const size of ['small', 'medium', 'large'] as const) {
      const upright = computeNotePinAnchor(makeNote('u', size, 0), 0);
      const tiltPos = computeNotePinAnchor(makeNote('p', size, deg3), 0);
      const tiltNeg = computeNotePinAnchor(makeNote('n', size, negDeg3), 0);

      expect(upright.x).toBeCloseTo(0, 6);
      expect(upright.y).toBeGreaterThan(0);
      // Positive CCW rotation tilts top pin slightly to -X
      expect(tiltPos.x).toBeLessThan(0);
      expect(tiltNeg.x).toBeGreaterThan(0);
      expect(tiltPos.z).toBeCloseTo(
        LAYER_Z_MIN + ROPE_PIN_ATTACH_Z_OFFSET,
        6
      );
    }

    const photo = makePhoto('ph', 4.0, 1.5, deg3);
    const snap = buildLiveConnectableSnapshot([], [photo]);
    const phAnchor = snap.anchorsByKey.get(makeConnectableKey('photo', 'ph'))!;
    expect(phAnchor.kind).toBe('photo');
    expect(phAnchor.x).toBeLessThan(photo.x); // Tilted CCW at top center -> left of x
    expect(phAnchor.y).toBeGreaterThan(photo.y);
    expect(computePhotoPinAnchor(photo, 0).x).toBeCloseTo(phAnchor.x, 6);
  });

  it('caps downward sag cleanly, keeps taut ropes nearly straight, and arches safely above crossed items without count-scaled lift', () => {
    const shortSag = computeRopeSag(0, 0, 2, 0, 'slack');
    const longSag = computeRopeSag(-25, 0, 25, 0, 'slack');
    const tautSag = computeRopeSag(-25, 0, 25, 0, 'taut');

    expect(shortSag).toBeGreaterThan(0.1);
    expect(longSag).toBe(ROPE_MAX_SAG_UNITS);
    expect(tautSag).toBeLessThanOrEqual(ROPE_TAUT_MAX_SAG_UNITS);
    expect(tautSag).toBeGreaterThan(0);

    // Tall intermediate note sitting across chord must still sit under the rope span
    const tallMiddleNote = makeNote('mid', 'large', 0, 0, 0);
    const snap = buildLiveConnectableSnapshot([
      makeNote('a', 'medium', 0, -5, 0),
      makeNote('b', 'medium', 0, 5, 0),
      tallMiddleNote,
    ], []);
    const a = snap.anchorsByKey.get(makeConnectableKey('note', 'a'))!;
    const b = snap.anchorsByKey.get(makeConnectableKey('note', 'b'))!;
    const crossedZ = computeMaxCrossedSurfaceZ(
      a.x,
      a.y,
      b.x,
      b.y,
      shortSag,
      snap.surfaceItems,
      'a',
      'b'
    );
    const midTargetZ = computeRopeMidTargetZ(a, b, crossedZ);
    expect(midTargetZ).toBeGreaterThanOrEqual(crossedZ + ROPE_CONSTANT_LIFT_Z - 1e-6);

    const midPt = computeRopePointAt(a, b, 0.5, computeRopeSag(a.x, a.y, b.x, b.y, 'slack'), midTargetZ);
    expect(midPt.z).toBeGreaterThan(BOARD_FRONT_Z);
    expect(midPt.z).toBeGreaterThanOrEqual(crossedZ + ROPE_CONSTANT_LIFT_Z - 1e-6);
    expect(midPt.y).toBeLessThan(a.y); // Gravity sag downward
  });

  it('enforces pointer priority order: board handles > selected photo corner handles > rope hit tube > item bodies, and lets items win in rope mode', () => {
    // Board handle beats everything
    expect(
      resolveHighestPriorityHit([
        { layer: 'note-body', id: 'n1' },
        { layer: 'rope-hit-tube', id: 'r1' },
        { layer: 'photo-corner-handle', id: 'p1' },
        { layer: 'board-handle', id: 'e' },
      ])?.layer
    ).toBe('board-handle');

    // Selected photo corner handle beats rope hit tube
    expect(
      resolveHighestPriorityHit([
        { layer: 'rope-hit-tube', id: 'r1' },
        { layer: 'photo-corner-handle', id: 'p1' },
        { layer: 'photo-body', id: 'p1' },
      ])?.layer
    ).toBe('photo-corner-handle');

    // Rope hit tube beats underlying note/photo body in normal mode
    expect(
      resolveHighestPriorityHit([
        { layer: 'note-body', id: 'n1' },
        { layer: 'rope-hit-tube', id: 'r1' },
        { layer: 'photo-body', id: 'p1' },
      ])?.layer
    ).toBe('rope-hit-tube');

    // In rope mode, items win and rope hit tubes are ignored
    expect(
      resolveHighestPriorityHit(
        [
          { layer: 'rope-hit-tube', id: 'r1' },
          { layer: 'note-body', id: 'n1' },
        ],
        { ropeMode: true }
      )?.layer
    ).toBe('note-body');

    expect(
      canSelectRopeHitTube({
        ropeMode: true,
        draggingBoardHandle: null,
        resizingPhotoId: null,
      })
    ).toBe(false);
    expect(
      canSelectRopeHitTube({
        ropeMode: false,
        draggingBoardHandle: null,
        resizingPhotoId: null,
        hasHigherPriorityHandleHit: true,
      })
    ).toBe(false);
    expect(
      canSelectRopeHitTube({
        ropeMode: false,
        draggingBoardHandle: null,
        resizingPhotoId: null,
        hasHigherPriorityHandleHit: false,
      })
    ).toBe(true);
  });
});
