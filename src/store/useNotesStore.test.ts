import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { MAX_NOTE_CHARS } from '../types/note';
import {
  NOTES_STORAGE_KEY,
  loadNotesFromStorage,
  useNotesStore,
} from './useNotesStore';
import { useBoardStore } from './useBoardStore';

function installMockStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('window', { localStorage: mockLocalStorage });
  return store;
}

describe('useNotesStore & localStorage fallback', () => {
  beforeEach(() => {
    installMockStorage();
    useNotesStore.setState({
      notes: [],
      selectedNoteId: null,
      editingNoteId: null,
      draggingNoteId: null,
    });
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
    });
  });

  it('falls back to an empty array without throwing when localStorage is missing or invalid', () => {
    expect(loadNotesFromStorage()).toEqual([]);

    installMockStorage({ [NOTES_STORAGE_KEY]: '{not-valid-json' });
    expect(loadNotesFromStorage()).toEqual([]);

    installMockStorage({
      [NOTES_STORAGE_KEY]: JSON.stringify([
        { bad: 'shape' },
        {
          id: 'valid-1',
          text: 'a'.repeat(300),
          color: 'yellow',
          x: 1,
          y: -1,
          rotation: 0.01,
          zIndex: 1,
          createdAt: 123,
        },
      ]),
    });
    const loaded = loadNotesFromStorage();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('valid-1');
    expect(loaded[0].text.length).toBe(MAX_NOTE_CHARS);
  });

  it('enforces 280 chars and deletes empty notes when editing finishes', () => {
    const id = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().updateNoteText(id, 'x'.repeat(320));
    expect(useNotesStore.getState().notes[0].text.length).toBe(MAX_NOTE_CHARS);

    useNotesStore.getState().finishEditing(id, '   ');
    expect(useNotesStore.getState().notes).toHaveLength(0);
    expect(useNotesStore.getState().editingNoteId).toBeNull();
  });

  it('prevents board resize from shrinking past a note and skips undo history on clamped no-ops', () => {
    const id = useNotesStore.getState().createNoteAt(6.0, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(id, 'Pinned clue');
    const savedNote = useNotesStore.getState().notes[0];

    // Resize every side outward and confirm note's fixed world (x, y) never moves
    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(12, 0);
    useBoardStore.getState().endDrag();
    expect(useNotesStore.getState().notes[0].x).toBe(savedNote.x);
    expect(useNotesStore.getState().notes[0].y).toBe(savedNote.y);

    // Shrink east handle inward past the note -> clamped to keep note fully inside
    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(-2, 0);
    const clampedBounds = useBoardStore.getState().bounds;
    expect(clampedBounds.left).toBe(-8);
    expect(clampedBounds.right).toBe(8); // clamped from 20 down to 8, not past note at x=6
    useBoardStore.getState().endDrag();

    // Now try shrinking further inward from the already-clamped right=8 -> bounds don't change, so undo stack must not grow
    const pastBefore = useBoardStore.getState().past.length;
    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(-4, 0);
    useBoardStore.getState().endDrag();
    expect(useBoardStore.getState().past.length).toBe(pastBefore);
  });
});
