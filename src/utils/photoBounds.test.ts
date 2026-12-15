import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { MAX_NOTE_CHARS } from '../types/note';
import {
  MAX_PHOTO_CAPTION_CHARS,
  PHOTO_MAX_WIDTH,
  PHOTO_MIN_WIDTH,
  type PinnedPhoto,
  getPhotoDimensions,
} from '../types/photo';
import { useBoardStore } from '../store/useBoardStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import {
  canInteractWithPhotoBody,
  canInteractWithPhotoCornerHandle,
  resolveHighestPriorityHit,
} from './inputPriority';
import {
  clampBoundsForItems,
  clampPhotoCaption,
  clampPhotoResizeToBoard,
  clampPhotoToBoard,
  getRotatedPhotoHalfExtents,
} from './photoBounds';
import {
  Z_RENORMALIZE_THRESHOLD,
  allocateNextZIndex,
  compareBoardItemsByZ,
  computeCombinedStackRanks,
  computeRenormalizedZMap,
  resetZOrderWatermarkForTests,
  shouldRenormalizeZ,
} from './zOrder';

function makePhoto(overrides: Partial<PinnedPhoto> = {}): PinnedPhoto {
  return {
    id: 'photo-1',
    imageId: 'img-1',
    caption: '',
    x: 0,
    y: 0,
    width: 3.2,
    aspect: 4 / 3,
    rotation: 0,
    zIndex: 1,
    createdAt: 1000,
    ...overrides,
  };
}

describe('photoBounds clamping, scaling, caption & fixed world coordinates', () => {
  beforeEach(() => {
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
      draggingHandle: null,
    });
    useNotesStore.setState({ notes: [] });
    usePhotosStore.setState({ photos: [] });
  });

  it('clamps a rotated (-3deg / +3deg) photo inside board bounds and preserves proportional scaling limits', () => {
    const tilt = (3 * Math.PI) / 180;
    const width = 3.2;
    const aspect = 4 / 3;
    const ext = getRotatedPhotoHalfExtents(width, aspect, tilt);

    const clampedRight = clampPhotoToBoard(
      100,
      100,
      width,
      aspect,
      tilt,
      DEFAULT_BOUNDS
    );
    expect(clampedRight.x).toBeCloseTo(DEFAULT_BOUNDS.right - ext.halfW - 0.22);
    expect(clampedRight.y).toBeCloseTo(DEFAULT_BOUNDS.top - ext.halfH - 0.22);

    // Min/max width limits + board size cap (16x9 board: height <= 9 - 0.44 = 8.56)
    const minScaled = clampPhotoResizeToBoard(
      0,
      0,
      0.5,
      aspect,
      tilt,
      DEFAULT_BOUNDS
    );
    expect(minScaled.width).toBe(PHOTO_MIN_WIDTH);

    const maxScaled = clampPhotoResizeToBoard(
      0,
      0,
      12,
      aspect,
      tilt,
      { left: -20, right: 20, bottom: -20, top: 20 }
    );
    expect(maxScaled.width).toBe(PHOTO_MAX_WIDTH);

    // Tall photo capped so it fits inside 9-unit board height
    const boardFitScaled = clampPhotoResizeToBoard(
      0,
      0,
      12,
      1,
      tilt,
      DEFAULT_BOUNDS
    );
    const scaledExt = getRotatedPhotoHalfExtents(boardFitScaled.width, 1, tilt);
    expect(scaledExt.halfH * 2).toBeLessThanOrEqual(9 - 0.44 + 1e-4);
  });

  it('keeps photo world coordinates unchanged when resizing any edge and clamps board against photos + notes', () => {
    const photo = makePhoto({ id: 'p-fixed', x: 5.5, y: 1.5, width: 3.2, aspect: 1 });
    usePhotosStore.setState({ photos: [photo] });

    const noteId = useNotesStore.getState().createNoteAt(-5.5, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(noteId, 'Pin clue');

    // Expand East edge
    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(12, 0);
    useBoardStore.getState().endDrag();
    expect(usePhotosStore.getState().photos[0].x).toBe(5.5);
    expect(usePhotosStore.getState().photos[0].y).toBe(1.5);

    // Shrink East edge inward -> clamped so photo stays inside board, West stays at -8
    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(0, 0);
    const shrunkEast = useBoardStore.getState().bounds;
    expect(shrunkEast.left).toBe(-8);
    expect(shrunkEast.right).toBeGreaterThanOrEqual(
      5.5 + getPhotoDimensions(3.2, 1).width / 2
    );
    useBoardStore.getState().endDrag();

    // Direct combine helper check for note + photo envelope
    const combined = clampBoundsForItems(
      { left: -4, right: 4, top: 3, bottom: -3 },
      useNotesStore.getState().notes,
      [photo]
    );
    expect(combined.left).toBeLessThan(-5.5);
    expect(combined.right).toBeGreaterThan(5.5);
  });

  it('enforces the 80-character plain-text caption limit', () => {
    const longCaption = 'A'.repeat(110);
    expect(clampPhotoCaption(longCaption)).toHaveLength(MAX_PHOTO_CAPTION_CHARS);
    expect(MAX_PHOTO_CAPTION_CHARS).toBe(80);
    expect(MAX_NOTE_CHARS).toBe(280);
    expect(clampPhotoCaption('line 1\nline 2')).toBe('line 1 line 2');
  });
});

describe('Shared zIndex ordering, renormalization & pointer input priority', () => {
  it('shares monotonically increasing zIndex between notes & photos with stable tie-breaks and 1..N renormalization', () => {
    resetZOrderWatermarkForTests(0);
    const z1 = allocateNextZIndex();
    const z2 = allocateNextZIndex();
    expect(z2).toBeGreaterThan(z1);

    // Tie-break order: zIndex, then createdAt, then id
    const items = [
      { id: 'b', zIndex: 5, createdAt: 100 },
      { id: 'a', zIndex: 5, createdAt: 100 },
      { id: 'c', zIndex: 5, createdAt: 50 },
      { id: 'd', zIndex: 3, createdAt: 999 },
    ];
    expect(items.sort(compareBoardItemsByZ).map((i) => i.id)).toEqual([
      'd',
      'c',
      'a',
      'b',
    ]);

    const { ranks } = computeCombinedStackRanks(
      [{ id: 'note-1', zIndex: 2, createdAt: 100 }],
      [{ id: 'photo-1', zIndex: 3, createdAt: 200 }]
    );
    expect(ranks.get('note-1')).toBe(0);
    expect(ranks.get('photo-1')).toBe(1);

    // Renormalization triggers when zIndex exceeds threshold
    const bigNotes = [{ id: 'n1', zIndex: Z_RENORMALIZE_THRESHOLD + 5, createdAt: 10 }];
    const bigPhotos = [{ id: 'p1', zIndex: 20, createdAt: 5 }];
    expect(shouldRenormalizeZ([...bigNotes, ...bigPhotos])).toBe(true);
    const map = computeRenormalizedZMap(bigNotes, bigPhotos);
    expect(map.get('p1')).toBe(1);
    expect(map.get('n1')).toBe(2);
  });

  it('enforces pointer priority: board handles > selected photo corner handles > photo/note bodies > camera', () => {
    expect(
      resolveHighestPriorityHit([
        { layer: 'camera', id: 'cam' },
        { layer: 'photo-body', id: 'p1' },
        { layer: 'photo-corner-handle', id: 'nw' },
        { layer: 'board-handle', id: 'e' },
      ])
    ).toEqual({ layer: 'board-handle', id: 'e' });

    expect(
      resolveHighestPriorityHit([
        { layer: 'camera', id: 'cam' },
        { layer: 'photo-body', id: 'p1' },
        { layer: 'photo-corner-handle', id: 'se' },
      ])
    ).toEqual({ layer: 'photo-corner-handle', id: 'se' });

    expect(
      canInteractWithPhotoCornerHandle({ isSelected: false, draggingBoardHandle: null })
    ).toBe(false);
    expect(
      canInteractWithPhotoCornerHandle({ isSelected: true, draggingBoardHandle: 'e' })
    ).toBe(false);
    expect(
      canInteractWithPhotoBody({ draggingBoardHandle: null, resizingPhotoId: 'p1' })
    ).toBe(false);
  });
});
