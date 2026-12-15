import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  DEFAULT_NOTE_FORMAT,
  MAX_NOTE_CHARS,
  NOTE_SIZE_DIMENSIONS,
  NOTE_BOARD_MARGIN,
  getEffectiveFontStyle,
} from '../types/note';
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

describe('useNotesStore, migration, formatting & duplicate', () => {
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

  it('migrates legacy notes without new fields and handles invalid formatting values cleanly', () => {
    expect(loadNotesFromStorage()).toEqual([]);

    installMockStorage({ [NOTES_STORAGE_KEY]: '{not-valid-json' });
    expect(loadNotesFromStorage()).toEqual([]);

    installMockStorage({
      [NOTES_STORAGE_KEY]: JSON.stringify([
        { bad: 'shape' },
        // Legacy note with zero formatting fields
        {
          id: 'legacy-1',
          text: 'a'.repeat(300),
          color: 'yellow',
          x: 1,
          y: -1,
          rotation: 0.01,
          zIndex: 1,
          createdAt: 123,
        },
        // Note with invalid formatting values (e.g. textSize: "huge")
        {
          id: 'invalid-opts-1',
          text: 'Suspect A',
          color: 'pink',
          x: -2,
          y: 2,
          rotation: -0.02,
          zIndex: 2,
          createdAt: 456,
          textSize: 'huge',
          fontFamily: 'comic-sans',
          bold: 'yes',
          italic: 42,
          textColor: 'neon-green',
          align: 'justify',
          noteSize: 'giant',
        },
      ]),
    });

    const loaded = loadNotesFromStorage();
    expect(loaded).toHaveLength(2);

    expect(loaded[0]).toMatchObject({
      id: 'legacy-1',
      color: 'yellow',
      x: 1,
      y: -1,
      ...DEFAULT_NOTE_FORMAT,
    });
    expect(loaded[0].text.length).toBe(MAX_NOTE_CHARS);

    expect(loaded[1]).toMatchObject({
      id: 'invalid-opts-1',
      color: 'pink',
      x: -2,
      y: 2,
      ...DEFAULT_NOTE_FORMAT,
    });
  });

  it('enforces 280 chars and deletes empty notes when editing finishes', () => {
    const id = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().updateNoteText(id, 'x'.repeat(320));
    expect(useNotesStore.getState().notes[0].text.length).toBe(MAX_NOTE_CHARS);

    useNotesStore.getState().finishEditing(id, '   ');
    expect(useNotesStore.getState().notes).toHaveLength(0);
    expect(useNotesStore.getState().editingNoteId).toBeNull();
  });

  it('preserves bold/italic values when switching through a font that does not support them', () => {
    const id = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().updateNote(id, {
      fontFamily: 'barlow-condensed',
      bold: true,
      italic: true,
    });

    // Switch to Permanent Marker (supports neither bold nor italic)
    useNotesStore.getState().updateNote(id, { fontFamily: 'permanent-marker' });
    const markerNote = useNotesStore.getState().notes[0];
    expect(markerNote.bold).toBe(true);
    expect(markerNote.italic).toBe(true);
    expect(
      getEffectiveFontStyle(markerNote.fontFamily, markerNote.bold, markerNote.italic)
    ).toMatchObject({ effectiveBold: false, effectiveItalic: false });

    // Switch back to IBM Plex Mono -> saved bold & italic are restored automatically
    useNotesStore.getState().updateNote(id, { fontFamily: 'ibm-plex-mono' });
    const monoNote = useNotesStore.getState().notes[0];
    expect(
      getEffectiveFontStyle(monoNote.fontFamily, monoNote.bold, monoNote.italic)
    ).toMatchObject({ effectiveBold: true, effectiveItalic: true });
  });

  it('clamps note position inward when resized to Large near an edge without jumping board or other notes', () => {
    const otherId = useNotesStore.getState().createNoteAt(-4, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(otherId, 'Other clue');

    // Place edge note right at Medium limit near right edge (x = 8 - 1.2 - 0.22 = 6.58)
    const edgeId = useNotesStore.getState().createNoteAt(6.58, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(edgeId, 'Edge clue');

    const boundsBefore = { ...useBoardStore.getState().bounds };
    const otherBefore = { ...useNotesStore.getState().notes[0] };

    // Change edge note to Large -> moves inward just enough to fit inside board
    useNotesStore.getState().updateNote(edgeId, { noteSize: 'large' }, boundsBefore);

    const edgeAfter = useNotesStore.getState().notes.find((n) => n.id === edgeId)!;
    const expectedMaxX =
      boundsBefore.right -
      (NOTE_SIZE_DIMENSIONS.large.width / 2 + NOTE_BOARD_MARGIN);
    expect(edgeAfter.x).toBeCloseTo(expectedMaxX);
    expect(useBoardStore.getState().bounds).toEqual(boundsBefore);
    expect(useNotesStore.getState().notes[0].x).toBe(otherBefore.x);
    expect(useNotesStore.getState().notes[0].y).toBe(otherBefore.y);
  });

  it('duplicates note with draft text saved, offset inside bounds, and formatting preserved', () => {
    const origId = useNotesStore.getState().createNoteAt(6.5, -3.0, DEFAULT_BOUNDS);
    useNotesStore.getState().updateNote(origId, {
      color: 'blue',
      fontFamily: 'ibm-plex-mono',
      textSize: 'l',
      bold: true,
      italic: true,
      textColor: 'red',
      align: 'center',
      noteSize: 'large',
    }, DEFAULT_BOUNDS);

    const copyId = useNotesStore
      .getState()
      .duplicateNote(origId, DEFAULT_BOUNDS, 'Edited live text');

    expect(copyId).toBeTruthy();
    const state = useNotesStore.getState();
    expect(state.notes).toHaveLength(2);
    expect(state.selectedNoteId).toBe(copyId);
    expect(state.editingNoteId).toBeNull();

    const orig = state.notes.find((n) => n.id === origId)!;
    const copy = state.notes.find((n) => n.id === copyId)!;
    expect(orig.text).toBe('Edited live text');
    expect(copy.text).toBe('Edited live text');
    expect(copy.color).toBe('blue');
    expect(copy.fontFamily).toBe('ibm-plex-mono');
    expect(copy.textSize).toBe('l');
    expect(copy.bold).toBe(true);
    expect(copy.italic).toBe(true);
    expect(copy.textColor).toBe('red');
    expect(copy.align).toBe('center');
    expect(copy.noteSize).toBe('large');
    expect(Math.hypot(copy.x - orig.x, copy.y - orig.y)).toBeGreaterThanOrEqual(0.5);

    const maxEdgeX =
      DEFAULT_BOUNDS.right -
      (NOTE_SIZE_DIMENSIONS.large.width / 2 + NOTE_BOARD_MARGIN);
    const minEdgeY =
      DEFAULT_BOUNDS.bottom +
      (NOTE_SIZE_DIMENSIONS.large.height / 2 + NOTE_BOARD_MARGIN);
    expect(copy.x).toBeLessThanOrEqual(maxEdgeX + 1e-6);
    expect(copy.y).toBeGreaterThanOrEqual(minEdgeY - 1e-6);
  });

  it('prevents board resize from shrinking past a note and skips undo history on clamped no-ops', () => {
    const id = useNotesStore.getState().createNoteAt(6.0, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(id, 'Pinned clue');
    const savedNote = useNotesStore.getState().notes[0];

    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(12, 0);
    useBoardStore.getState().endDrag();
    expect(useNotesStore.getState().notes[0].x).toBe(savedNote.x);
    expect(useNotesStore.getState().notes[0].y).toBe(savedNote.y);

    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(-2, 0);
    const clampedBounds = useBoardStore.getState().bounds;
    expect(clampedBounds.left).toBe(-8);
    expect(clampedBounds.right).toBe(8);
    useBoardStore.getState().endDrag();

    const pastBefore = useBoardStore.getState().past.length;
    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(-4, 0);
    useBoardStore.getState().endDrag();
    expect(useBoardStore.getState().past.length).toBe(pastBefore);
  });
});
