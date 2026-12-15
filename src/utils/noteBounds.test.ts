import { describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS, type BoardBounds, type HandleId } from '../types/board';
import {
  DEFAULT_NOTE_FORMAT,
  MAX_NOTE_CHARS,
  NOTE_BOARD_MARGIN,
  NOTE_SIZE_DIMENSIONS,
  type NoteSize,
  type StickyNote,
} from '../types/note';
import {
  clampBoundsForNotes,
  clampNoteText,
  clampNoteToBoard,
  findNoteSpawnPosition,
} from './noteBounds';
import { computeNoteTextLayout } from './noteTextLayout';

function makeNote(overrides: Partial<StickyNote> = {}): StickyNote {
  return {
    id: 'n1',
    text: 'Clue A',
    color: 'yellow',
    x: 0,
    y: 0,
    rotation: 0,
    zIndex: 1,
    createdAt: 1000,
    ...DEFAULT_NOTE_FORMAT,
    ...overrides,
  };
}

describe('noteBounds & real-size clamping', () => {
  it('enforces the 280-character limit', () => {
    const over = 'a'.repeat(350);
    const clamped = clampNoteText(over);
    expect(clamped.length).toBe(MAX_NOTE_CHARS);
    expect(clampNoteText('short')).toBe('short');
  });

  it('clamps small, medium, and large notes accurately at edges and corners', () => {
    const sizes: NoteSize[] = ['small', 'medium', 'large'];

    for (const noteSize of sizes) {
      const { width, height } = NOTE_SIZE_DIMENSIONS[noteSize];
      const marginX = width / 2 + NOTE_BOARD_MARGIN;
      const marginY = height / 2 + NOTE_BOARD_MARGIN;

      // Edge clamps (right and bottom)
      const rightEdge = clampNoteToBoard(100, 0, DEFAULT_BOUNDS, noteSize);
      expect(rightEdge.x).toBeCloseTo(DEFAULT_BOUNDS.right - marginX);
      expect(rightEdge.y).toBe(0);

      const bottomEdge = clampNoteToBoard(0, -100, DEFAULT_BOUNDS, noteSize);
      expect(bottomEdge.x).toBe(0);
      expect(bottomEdge.y).toBeCloseTo(DEFAULT_BOUNDS.bottom + marginY);

      // Corner clamps (top-left and bottom-right)
      const topLeft = clampNoteToBoard(-100, 100, DEFAULT_BOUNDS, noteSize);
      expect(topLeft.x).toBeCloseTo(DEFAULT_BOUNDS.left + marginX);
      expect(topLeft.y).toBeCloseTo(DEFAULT_BOUNDS.top - marginY);

      const bottomRight = clampNoteToBoard(100, -100, DEFAULT_BOUNDS, noteSize);
      expect(bottomRight.x).toBeCloseTo(DEFAULT_BOUNDS.right - marginX);
      expect(bottomRight.y).toBeCloseTo(DEFAULT_BOUNDS.bottom + marginY);
    }
  });

  it('clamps board resize using each note real size (small, medium, large)', () => {
    const largeNearRight = makeNote({ x: 5.5, y: 0, noteSize: 'large' });
    // Large width = 3.2 -> half = 1.6 + 0.22 = 1.82 -> right >= 7.32 -> snapped 8
    const shrunkEast = clampBoundsForNotes(
      { left: -8, right: 2, top: 4.5, bottom: -4.5 },
      [largeNearRight],
      'e'
    );
    expect(shrunkEast.left).toBe(-8);
    expect(shrunkEast.right).toBe(8);

    // Same x=5.5 with Small (1.8u -> half = 0.9 + 0.22 = 1.12 -> right >= 6.62 -> snapped 7)
    const smallNearRight = makeNote({ x: 5.5, y: 0, noteSize: 'small' });
    const shrunkEastSmall = clampBoundsForNotes(
      { left: -8, right: 2, top: 4.5, bottom: -4.5 },
      [smallNearRight],
      'e'
    );
    expect(shrunkEastSmall.left).toBe(-8);
    expect(shrunkEastSmall.right).toBe(7);

    // Symmetric resize respects large note
    const symmetricShrink = clampBoundsForNotes(
      { left: -4, right: 4, top: 2.5, bottom: -2.5 },
      [largeNearRight]
    );
    expect(symmetricShrink.right).toBeGreaterThanOrEqual(
      largeNearRight.x + NOTE_SIZE_DIMENSIONS.large.width / 2 + NOTE_BOARD_MARGIN
    );
  });

  it('keeps note world x and y unchanged when any board side or corner is resized', () => {
    const note = makeNote({ x: 1.5, y: -0.75, noteSize: 'large' });
    const handles: HandleId[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

    for (const handle of handles) {
      const candidate: BoardBounds = {
        left: handle.includes('w') ? -12 : DEFAULT_BOUNDS.left,
        right: handle.includes('e') ? 12 : DEFAULT_BOUNDS.right,
        top: handle.includes('n') ? 7.5 : DEFAULT_BOUNDS.top,
        bottom: handle.includes('s') ? -7.5 : DEFAULT_BOUNDS.bottom,
      };
      const nextBounds = clampBoundsForNotes(candidate, [note], handle);
      const clamped = clampNoteToBoard(note.x, note.y, nextBounds, note.noteSize);
      expect(clamped.x).toBe(note.x);
      expect(clamped.y).toBe(note.y);
    }
  });

  it('clamps off-board spawn target and offsets stacked notes', () => {
    const offBoard = findNoteSpawnPosition(50, -50, DEFAULT_BOUNDS, [], 'large');
    const marginX = NOTE_SIZE_DIMENSIONS.large.width / 2 + NOTE_BOARD_MARGIN;
    const marginY = NOTE_SIZE_DIMENSIONS.large.height / 2 + NOTE_BOARD_MARGIN;
    expect(offBoard.x).toBeCloseTo(DEFAULT_BOUNDS.right - marginX);
    expect(offBoard.y).toBeCloseTo(DEFAULT_BOUNDS.bottom + marginY);

    const existing = [makeNote({ x: 0, y: 0 })];
    const second = findNoteSpawnPosition(0, 0, DEFAULT_BOUNDS, existing);
    expect(Math.hypot(second.x, second.y)).toBeGreaterThanOrEqual(0.5);
  });

  it('flags reduced=true only when fixed text size overflows and clears when it fits again', () => {
    const longText = 'Evidence trail '.repeat(18); // ~270 chars
    const overflow = computeNoteTextLayout({
      text: longText,
      textSize: 'xl',
      noteSize: 'small',
      fontFamily: 'caveat',
    });
    expect(overflow.reduced).toBe(true);
    expect(overflow.fontSizePx).toBeLessThan(overflow.targetSizePx);

    const fitsAgain = computeNoteTextLayout({
      text: 'Short clue',
      textSize: 'xl',
      noteSize: 'small',
      fontFamily: 'caveat',
    });
    expect(fitsAgain.reduced).toBe(false);
    expect(fitsAgain.fontSizePx).toBe(fitsAgain.targetSizePx);
  });
});
