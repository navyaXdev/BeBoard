import { clampNumber, type BoardBounds, type HandleId } from '../types/board';
import type { StickyNote } from '../types/note';
import type { BoardArrow } from '../types/arrow';
import type { PinnedDocument } from '../types/document';
import { type BoardShape, SHAPE_BOARD_MARGIN } from '../types/shape';
import {
  MAX_PHOTO_CAPTION_CHARS,
  PHOTO_BOARD_MARGIN,
  PHOTO_MAX_WIDTH,
  PHOTO_MIN_WIDTH,
  type PinnedPhoto,
  getPhotoDimensions,
} from '../types/photo';
import { getDocumentsRequiredEnvelope } from './documentBounds';
import {
  type RequiredBoardEnvelope,
  clampBoundsAgainstEnvelope,
  getNotesRequiredEnvelope,
  mergeBoardEnvelopes,
} from './noteBounds';
import { getRotatedShapeHalfExtents } from './shapeBounds';
import { getArrowsRequiredEnvelope } from './arrowBounds';

export function clampPhotoCaption(caption: string): string {
  return caption.replace(/[\r\n]+/g, ' ').slice(0, MAX_PHOTO_CAPTION_CHARS);
}

/**
 * Computes world-space half-extents of a rotated polaroid print.
 */
export function getRotatedPhotoHalfExtents(
  width: number,
  aspect: number,
  rotationRad: number
): { halfW: number; halfH: number; width: number; height: number } {
  const dims = getPhotoDimensions(width, aspect);
  const cos = Math.abs(Math.cos(rotationRad));
  const sin = Math.abs(Math.sin(rotationRad));
  return {
    halfW: (dims.width / 2) * cos + (dims.height / 2) * sin,
    halfH: (dims.width / 2) * sin + (dims.height / 2) * cos,
    width: dims.width,
    height: dims.height,
  };
}

/**
 * Clamps a photo's world center (x, y) strictly inside board bounds minus margin
 * using its real width, height (via aspect) and rotation.
 */
export function clampPhotoToBoard(
  x: number,
  y: number,
  width: number,
  aspect: number,
  rotationRad: number,
  bounds: BoardBounds
): { x: number; y: number } {
  const ext = getRotatedPhotoHalfExtents(width, aspect, rotationRad);
  const padX = ext.halfW + PHOTO_BOARD_MARGIN;
  const padY = ext.halfH + PHOTO_BOARD_MARGIN;

  const minX = bounds.left + padX;
  const maxX = bounds.right - padX;
  const minY = bounds.bottom + padY;
  const maxY = bounds.top - padY;

  return {
    x: minX > maxX ? (bounds.left + bounds.right) / 2 : clampNumber(x, minX, maxX),
    y: minY > maxY ? (bounds.bottom + bounds.top) / 2 : clampNumber(y, minY, maxY),
  };
}

/**
 * Clamps proportional photo scaling to [1.6..8.0] AND guarantees the rotated print
 * fits cleanly inside current board width and height while keeping its position valid.
 */
export function clampPhotoResizeToBoard(
  x: number,
  y: number,
  desiredWidth: number,
  aspect: number,
  rotationRad: number,
  bounds: BoardBounds
): { width: number; x: number; y: number } {
  const dimsUnit = getPhotoDimensions(1, aspect);
  const cos = Math.abs(Math.cos(rotationRad));
  const sin = Math.abs(Math.sin(rotationRad));

  const unitRotatedWidth = dimsUnit.width * cos + dimsUnit.height * sin;
  const unitRotatedHeight = dimsUnit.width * sin + dimsUnit.height * cos;

  const availW = Math.max(0.5, bounds.right - bounds.left - PHOTO_BOARD_MARGIN * 2);
  const availH = Math.max(0.5, bounds.top - bounds.bottom - PHOTO_BOARD_MARGIN * 2);

  const maxWForBoard = Math.min(
    PHOTO_MAX_WIDTH,
    availW / Math.max(0.1, unitRotatedWidth),
    availH / Math.max(0.1, unitRotatedHeight)
  );
  const effectiveMin = Math.min(PHOTO_MIN_WIDTH, maxWForBoard);
  const width = clampNumber(desiredWidth, effectiveMin, maxWForBoard);
  const clampedPos = clampPhotoToBoard(x, y, width, aspect, rotationRad, bounds);

  return { width, x: clampedPos.x, y: clampedPos.y };
}

export function getPhotosRequiredEnvelope(
  photos: ReadonlyArray<PinnedPhoto>
): RequiredBoardEnvelope {
  let minLeft = Infinity;
  let maxRight = -Infinity;
  let minBottom = Infinity;
  let maxTop = -Infinity;

  for (const p of photos) {
    const ext = getRotatedPhotoHalfExtents(p.width, p.aspect, p.rotation);
    const halfW = ext.halfW + PHOTO_BOARD_MARGIN;
    const halfH = ext.halfH + PHOTO_BOARD_MARGIN;
    minLeft = Math.min(minLeft, p.x - halfW);
    maxRight = Math.max(maxRight, p.x + halfW);
    minBottom = Math.min(minBottom, p.y - halfH);
    maxTop = Math.max(maxTop, p.y + halfH);
  }

  return { minLeft, maxRight, minBottom, maxTop };
}

export function getShapesRequiredEnvelope(
  shapes: ReadonlyArray<BoardShape>
): RequiredBoardEnvelope {
  let minLeft = Infinity;
  let maxRight = -Infinity;
  let minBottom = Infinity;
  let maxTop = -Infinity;

  for (const sh of shapes) {
    const ext = getRotatedShapeHalfExtents(sh.width, sh.height, sh.rotation);
    const halfW = ext.halfW + SHAPE_BOARD_MARGIN;
    const halfH = ext.halfH + SHAPE_BOARD_MARGIN;
    minLeft = Math.min(minLeft, sh.x - halfW);
    maxRight = Math.max(maxRight, sh.x + halfW);
    minBottom = Math.min(minBottom, sh.y - halfH);
    maxTop = Math.max(maxTop, sh.y + halfH);
  }

  return { minLeft, maxRight, minBottom, maxTop };
}

/**
 * Combined board resize clamp ensuring the board never shrinks past any sticky note,
 * pinned photo, pinned document stack, or shape.
 */
export function clampBoundsForItems(
  candidate: BoardBounds,
  notes: StickyNote[],
  photos: PinnedPhoto[],
  handle?: HandleId,
  docs: PinnedDocument[] = [],
  shapes: BoardShape[] = [],
  arrows: BoardArrow[] = []
): BoardBounds {
  if (
    notes.length === 0 &&
    photos.length === 0 &&
    docs.length === 0 &&
    shapes.length === 0 &&
    arrows.length === 0
  ) {
    return candidate;
  }
  const notesPhotos = mergeBoardEnvelopes(
    getNotesRequiredEnvelope(notes),
    getPhotosRequiredEnvelope(photos)
  );
  const withDocs = mergeBoardEnvelopes(
    notesPhotos,
    getDocumentsRequiredEnvelope(docs)
  );
  const withShapes = mergeBoardEnvelopes(withDocs, getShapesRequiredEnvelope(shapes));
  const merged = mergeBoardEnvelopes(withShapes, getArrowsRequiredEnvelope(arrows));
  return clampBoundsAgainstEnvelope(candidate, merged, handle);
}

/**
 * Finds an uncluttered world spawn position near (targetX, targetY) inside bounds
 * without overlapping existing notes or photos exactly.
 */
export function findPhotoSpawnPosition(
  targetX: number,
  targetY: number,
  width: number,
  aspect: number,
  rotationRad: number,
  bounds: BoardBounds,
  existingItems: ReadonlyArray<{ x: number; y: number }>
): { x: number; y: number } {
  const base = clampPhotoToBoard(targetX, targetY, width, aspect, rotationRad, bounds);
  const tooClose = (x: number, y: number) =>
    existingItems.some((item) => Math.hypot(item.x - x, item.y - y) < 0.65);

  if (!tooClose(base.x, base.y)) return base;

  for (let ring = 1; ring <= 14; ring++) {
    const step = ring * 0.55;
    for (let angleIdx = 0; angleIdx < 8; angleIdx++) {
      const angle = (angleIdx * Math.PI) / 4;
      const cand = clampPhotoToBoard(
        base.x + Math.cos(angle) * step,
        base.y + Math.sin(angle) * step,
        width,
        aspect,
        rotationRad,
        bounds
      );
      if (!tooClose(cand.x, cand.y)) return cand;
    }
  }

  return base;
}
