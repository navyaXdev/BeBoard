import {
  type BoardBounds,
  type HandleId,
  MAX_BOARD_HEIGHT,
  MAX_BOARD_WIDTH,
  MIN_BOARD_HEIGHT,
  MIN_BOARD_WIDTH,
  SNAP_UNIT,
  clampNumber,
} from '../types/board';
import {
  MAX_NOTE_CHARS,
  NOTE_BOARD_MARGIN,
  NOTE_HEIGHT,
  NOTE_WIDTH,
  type StickyNote,
} from '../types/note';

export function clampNoteText(text: string): string {
  return text.slice(0, MAX_NOTE_CHARS);
}

export function getNoteSafeBounds(bounds: BoardBounds) {
  const halfW = NOTE_WIDTH / 2 + NOTE_BOARD_MARGIN;
  const halfH = NOTE_HEIGHT / 2 + NOTE_BOARD_MARGIN;
  const minX = bounds.left + halfW;
  const maxX = bounds.right - halfW;
  const minY = bounds.bottom + halfH;
  const maxY = bounds.top - halfH;
  return { minX, maxX, minY, maxY, halfW, halfH };
}

export function clampNoteToBoard(
  x: number,
  y: number,
  bounds: BoardBounds
): { x: number; y: number } {
  const { minX, maxX, minY, maxY } = getNoteSafeBounds(bounds);
  const clampedX =
    minX > maxX ? (bounds.left + bounds.right) / 2 : clampNumber(x, minX, maxX);
  const clampedY =
    minY > maxY ? (bounds.bottom + bounds.top) / 2 : clampNumber(y, minY, maxY);
  return { x: clampedX, y: clampedY };
}

export function getNotesRequiredEnvelope(notes: StickyNote[]) {
  const halfW = NOTE_WIDTH / 2 + NOTE_BOARD_MARGIN;
  const halfH = NOTE_HEIGHT / 2 + NOTE_BOARD_MARGIN;

  let minLeft = Infinity;
  let maxRight = -Infinity;
  let minBottom = Infinity;
  let maxTop = -Infinity;

  for (const n of notes) {
    minLeft = Math.min(minLeft, n.x - halfW);
    maxRight = Math.max(maxRight, n.x + halfW);
    minBottom = Math.min(minBottom, n.y - halfH);
    maxTop = Math.max(maxTop, n.y + halfH);
  }

  return { minLeft, maxRight, minBottom, maxTop };
}

/**
 * Clamps candidate board bounds so the board never shrinks past any existing note.
 * When `handle` is provided, only the dragged edge(s) are adjusted, leaving the opposite edge fixed.
 */
export function clampBoundsForNotes(
  candidate: BoardBounds,
  notes: StickyNote[],
  handle?: HandleId
): BoardBounds {
  if (notes.length === 0) return candidate;

  const env = getNotesRequiredEnvelope(notes);
  let { left, right, top, bottom } = candidate;

  if (handle) {
    if (handle.includes('e')) {
      const minW = Math.ceil((env.maxRight - left) / SNAP_UNIT) * SNAP_UNIT;
      const clampedW = clampNumber(
        Math.max(right - left, minW),
        MIN_BOARD_WIDTH,
        MAX_BOARD_WIDTH
      );
      right = left + clampedW;
    }

    if (handle.includes('w')) {
      const minW = Math.ceil((right - env.minLeft) / SNAP_UNIT) * SNAP_UNIT;
      const clampedW = clampNumber(
        Math.max(right - left, minW),
        MIN_BOARD_WIDTH,
        MAX_BOARD_WIDTH
      );
      left = right - clampedW;
    }

    if (handle.includes('n')) {
      const minH = Math.ceil((env.maxTop - bottom) / SNAP_UNIT) * SNAP_UNIT;
      const clampedH = clampNumber(
        Math.max(top - bottom, minH),
        MIN_BOARD_HEIGHT,
        MAX_BOARD_HEIGHT
      );
      top = bottom + clampedH;
    }

    if (handle.includes('s')) {
      const minH = Math.ceil((top - env.minBottom) / SNAP_UNIT) * SNAP_UNIT;
      const clampedH = clampNumber(
        Math.max(top - bottom, minH),
        MIN_BOARD_HEIGHT,
        MAX_BOARD_HEIGHT
      );
      bottom = top - clampedH;
    }

    return { left, right, top, bottom };
  }

  // Symmetric resize (SizePanel inputs / presets): ensure all notes remain inside bounds
  if (left > env.minLeft) {
    const reqW = Math.ceil((right - env.minLeft) / SNAP_UNIT) * SNAP_UNIT;
    const clampedW = clampNumber(reqW, MIN_BOARD_WIDTH, MAX_BOARD_WIDTH);
    left = right - clampedW;
  }
  if (right < env.maxRight) {
    const reqW = Math.ceil((env.maxRight - left) / SNAP_UNIT) * SNAP_UNIT;
    const clampedW = clampNumber(reqW, MIN_BOARD_WIDTH, MAX_BOARD_WIDTH);
    right = left + clampedW;
  }
  if (bottom > env.minBottom) {
    const reqH = Math.ceil((top - env.minBottom) / SNAP_UNIT) * SNAP_UNIT;
    const clampedH = clampNumber(reqH, MIN_BOARD_HEIGHT, MAX_BOARD_HEIGHT);
    bottom = top - clampedH;
  }
  if (top < env.maxTop) {
    const reqH = Math.ceil((env.maxTop - bottom) / SNAP_UNIT) * SNAP_UNIT;
    const clampedH = clampNumber(reqH, MIN_BOARD_HEIGHT, MAX_BOARD_HEIGHT);
    top = bottom + clampedH;
  }

  return { left, right, top, bottom };
}

/**
 * Finds an uncluttered world position near (targetX, targetY) inside the board bounds.
 */
export function findNoteSpawnPosition(
  targetX: number,
  targetY: number,
  bounds: BoardBounds,
  existingNotes: StickyNote[]
): { x: number; y: number } {
  const base = clampNoteToBoard(targetX, targetY, bounds);
  const threshold = 0.55;

  const isFree = (cx: number, cy: number) =>
    existingNotes.every((n) => Math.hypot(n.x - cx, n.y - cy) >= threshold);

  if (isFree(base.x, base.y)) {
    return base;
  }

  const step = 0.52;
  for (let ring = 1; ring <= 8; ring++) {
    const offsets: Array<[number, number]> = [
      [ring * step, -ring * step * 0.7],
      [-ring * step, -ring * step * 0.7],
      [ring * step, ring * step * 0.7],
      [-ring * step, ring * step * 0.7],
      [ring * step * 1.2, 0],
      [-ring * step * 1.2, 0],
      [0, -ring * step],
      [0, ring * step],
    ];
    for (const [dx, dy] of offsets) {
      const candidate = clampNoteToBoard(base.x + dx, base.y + dy, bounds);
      if (isFree(candidate.x, candidate.y)) {
        return candidate;
      }
    }
  }

  return base;
}
