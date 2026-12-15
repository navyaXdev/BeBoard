import { describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS, type BoardBounds, type HandleId } from '../types/board';
import {
  MAX_NOTE_CHARS,
  NOTE_BOARD_MARGIN,
  NOTE_HEIGHT,
  NOTE_WIDTH,
  type StickyNote,
} from '../types/note';
import {
  clampBoundsForNotes,
  clampNoteText,
  clampNoteToBoard,
  findNoteSpawnPosition,
} from './noteBounds';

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
    ...overrides,
  };
}

describe('noteBounds pure logic', () => {
  it('enforces the 280-character limit', () => {
    const over = 'a'.repeat(350);
    const clamped = clampNoteText(over);
    expect(clamped.length).toBe(MAX_NOTE_CHARS);
    expect(clampNoteText('short')).toBe('short');
  });

  it('clamps note positions inside board bounds minus frame margin and half-size', () => {
    const marginX = NOTE_WIDTH / 2 + NOTE_BOARD_MARGIN;
    const marginY = NOTE_HEIGHT / 2 + NOTE_BOARD_MARGIN;

    const topRight = clampNoteToBoard(50, 50, DEFAULT_BOUNDS);
    expect(topRight.x).toBeCloseTo(DEFAULT_BOUNDS.right - marginX);
    expect(topRight.y).toBeCloseTo(DEFAULT_BOUNDS.top - marginY);

    const bottomLeft = clampNoteToBoard(-50, -50, DEFAULT_BOUNDS);
    expect(bottomLeft.x).toBeCloseTo(DEFAULT_BOUNDS.left + marginX);
    expect(bottomLeft.y).toBeCloseTo(DEFAULT_BOUNDS.bottom + marginY);
  });

  it('clamps board resize against notes while keeping opposite edge fixed', () => {
    // Note placed near the right edge at x = 6.0 (requires right >= 6 + 1.42 = 7.42 -> snapped 8)
    const noteRight = makeNote({ x: 6.0, y: 0 });

    const shrunkEast = clampBoundsForNotes(
      { left: -8, right: 2, top: 4.5, bottom: -4.5 },
      [noteRight],
      'e'
    );
    expect(shrunkEast.left).toBe(-8); // opposite edge strictly fixed
    expect(shrunkEast.right).toBe(8); // clamped to snapped integer >= 7.42

    // Note placed near the left edge at x = -6.0 (requires left <= -7.42 -> snapped -8)
    const noteLeft = makeNote({ x: -6.0, y: 0 });
    const shrunkWest = clampBoundsForNotes(
      { left: -2, right: 8, top: 4.5, bottom: -4.5 },
      [noteLeft],
      'w'
    );
    expect(shrunkWest.right).toBe(8); // opposite edge strictly fixed
    expect(shrunkWest.left).toBe(-8);

    // Note placed near the top edge at y = 2.8 (requires top >= 2.8 + 1.42 = 4.22 -> snapped 4.5)
    const noteTop = makeNote({ x: 0, y: 2.8 });
    const shrunkNorth = clampBoundsForNotes(
      { left: -8, right: 8, top: 1.5, bottom: -4.5 },
      [noteTop],
      'n'
    );
    expect(shrunkNorth.bottom).toBe(-4.5);
    expect(shrunkNorth.top).toBe(4.5);

    // Symmetric resize attempt (SizePanel) also preserves note inside bounds
    const symmetricShrink = clampBoundsForNotes(
      { left: -4, right: 4, top: 2.5, bottom: -2.5 },
      [noteRight]
    );
    expect(symmetricShrink.right).toBeGreaterThanOrEqual(
      noteRight.x + NOTE_WIDTH / 2 + NOTE_BOARD_MARGIN
    );
  });

  it('keeps note world x and y unchanged when any board side or corner is resized', () => {
    const note = makeNote({ x: 1.5, y: -0.75 });
    const handles: HandleId[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

    for (const handle of handles) {
      const candidate: BoardBounds = {
        left: handle.includes('w') ? -12 : DEFAULT_BOUNDS.left,
        right: handle.includes('e') ? 12 : DEFAULT_BOUNDS.right,
        top: handle.includes('n') ? 7.5 : DEFAULT_BOUNDS.top,
        bottom: handle.includes('s') ? -7.5 : DEFAULT_BOUNDS.bottom,
      };
      const nextBounds = clampBoundsForNotes(candidate, [note], handle);
      // Verify note remains strictly inside resized board without changing note.x or note.y
      const clamped = clampNoteToBoard(note.x, note.y, nextBounds);
      expect(clamped.x).toBe(note.x);
      expect(clamped.y).toBe(note.y);
    }
  });

  it('clamps off-board spawn target to nearest board point and offsets stacked notes', () => {
    const offBoard = findNoteSpawnPosition(50, -50, DEFAULT_BOUNDS, []);
    const marginX = NOTE_WIDTH / 2 + NOTE_BOARD_MARGIN;
    const marginY = NOTE_HEIGHT / 2 + NOTE_BOARD_MARGIN;
    expect(offBoard.x).toBeCloseTo(DEFAULT_BOUNDS.right - marginX);
    expect(offBoard.y).toBeCloseTo(DEFAULT_BOUNDS.bottom + marginY);

    const existing = [makeNote({ x: 0, y: 0 })];
    const second = findNoteSpawnPosition(0, 0, DEFAULT_BOUNDS, existing);
    expect(Math.hypot(second.x - 0, second.y - 0)).toBeGreaterThanOrEqual(0.5);
  });
});
