import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  DEFAULT_NOTE_FORMAT,
  MAX_NOTE_CHARS,
  NOTE_BOARD_MARGIN,
  NOTE_SIZE_DIMENSIONS,
  getEffectiveFontStyle,
} from '../types/note';
import { RECENT_COLORS_STORAGE_KEY } from '../utils/noteColors';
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

describe('useNotesStore, migration, custom colours & duplicate', () => {
  beforeEach(() => {
    installMockStorage();
    useNotesStore.setState({
      notes: [],
      recentColors: [],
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

  it('migrates legacy notes without textColor/formatting fields, maps old colour names, keeps valid HEX, and handles invalid values', () => {
    expect(loadNotesFromStorage()).toEqual([]);

    installMockStorage({ [NOTES_STORAGE_KEY]: '{not-valid-json' });
    expect(loadNotesFromStorage()).toEqual([]);

    installMockStorage({
      [NOTES_STORAGE_KEY]: JSON.stringify([
        { bad: 'shape' },
        // Note saved before formatting update (no textColor at all)
        {
          id: 'legacy-no-fmt',
          text: 'a'.repeat(300),
          color: 'yellow',
          x: 1,
          y: -1,
          rotation: 0.01,
          zIndex: 1,
          createdAt: 123,
        },
        // Legacy named textColor values
        {
          id: 'legacy-blue',
          text: 'Blue note',
          color: 'white',
          x: 0,
          y: 0,
          rotation: 0,
          zIndex: 2,
          createdAt: 200,
          textColor: 'blue',
        },
        {
          id: 'legacy-red',
          text: 'Red note',
          color: 'white',
          x: 0,
          y: 0,
          rotation: 0,
          zIndex: 3,
          createdAt: 201,
          textColor: 'red',
        },
        {
          id: 'legacy-black',
          text: 'Black note',
          color: 'white',
          x: 0,
          y: 0,
          rotation: 0,
          zIndex: 4,
          createdAt: 202,
          textColor: 'black',
        },
        // Already-valid HEX kept & normalized
        {
          id: 'valid-hex',
          text: 'Custom hex',
          color: 'white',
          x: 0,
          y: 0,
          rotation: 0,
          zIndex: 5,
          createdAt: 203,
          textColor: ' #3a7d44 ',
        },
        // Invalid formatting & invalid textColor
        {
          id: 'invalid-opts-1',
          text: 'Suspect A',
          color: 'pink',
          x: -2,
          y: 2,
          rotation: -0.02,
          zIndex: 6,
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
    expect(loaded).toHaveLength(6);

    expect(loaded[0]).toMatchObject({
      id: 'legacy-no-fmt',
      ...DEFAULT_NOTE_FORMAT,
      textColor: '#2B2118',
    });
    expect(loaded[0].text.length).toBe(MAX_NOTE_CHARS);

    expect(loaded[1].textColor).toBe('#1F4E9C');
    expect(loaded[2].textColor).toBe('#B3261E');
    expect(loaded[3].textColor).toBe('#111111');
    expect(loaded[4].textColor).toBe('#3A7D44');
    expect(loaded[5]).toMatchObject({
      id: 'invalid-opts-1',
      ...DEFAULT_NOTE_FORMAT,
      textColor: '#2B2118',
    });
  });

  it('stores custom applied colours in beboard.colors.v1 and ignores presets and invalid hex', () => {
    const storage = installMockStorage();
    const id = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);

    expect(useNotesStore.getState().applyCustomTextColor(id, 'not-hex')).toBe(false);
    expect(useNotesStore.getState().notes[0].textColor).toBe('#2B2118');

    expect(useNotesStore.getState().applyCustomTextColor(id, '3a7d44')).toBe(true);
    expect(useNotesStore.getState().notes[0].textColor).toBe('#3A7D44');
    expect(useNotesStore.getState().recentColors).toEqual(['#3A7D44']);
    expect(JSON.parse(storage.get(RECENT_COLORS_STORAGE_KEY)!)).toEqual(['#3A7D44']);

    // Applying a preset updates note textColor without polluting My colours
    expect(useNotesStore.getState().applyCustomTextColor(id, '#1F4E9C')).toBe(true);
    expect(useNotesStore.getState().notes[0].textColor).toBe('#1F4E9C');
    expect(useNotesStore.getState().recentColors).toEqual(['#3A7D44']);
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

    useNotesStore.getState().updateNote(id, { fontFamily: 'permanent-marker' });
    const markerNote = useNotesStore.getState().notes[0];
    expect(markerNote.bold).toBe(true);
    expect(markerNote.italic).toBe(true);
    expect(
      getEffectiveFontStyle(markerNote.fontFamily, markerNote.bold, markerNote.italic)
    ).toMatchObject({ effectiveBold: false, effectiveItalic: false });

    useNotesStore.getState().updateNote(id, { fontFamily: 'ibm-plex-mono' });
    const monoNote = useNotesStore.getState().notes[0];
    expect(
      getEffectiveFontStyle(monoNote.fontFamily, monoNote.bold, monoNote.italic)
    ).toMatchObject({ effectiveBold: true, effectiveItalic: true });
  });

  it('clamps note position inward when resized to Large near an edge without jumping board or other notes', () => {
    const otherId = useNotesStore.getState().createNoteAt(-4, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(otherId, 'Other clue');

    const edgeId = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().updateNote(edgeId, { noteSize: 'medium' }, DEFAULT_BOUNDS);
    useNotesStore.getState().moveNoteTo(edgeId, 6.58, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(edgeId, 'Edge clue');

    const boundsBefore = { ...useBoardStore.getState().bounds };
    const otherBefore = { ...useNotesStore.getState().notes[0] };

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

  it('duplicates note with draft text and custom HEX colour saved, offset inside bounds', () => {
    const origId = useNotesStore.getState().createNoteAt(6.5, -3.0, DEFAULT_BOUNDS);
    useNotesStore.getState().updateNote(
      origId,
      {
        color: 'blue',
        fontFamily: 'ibm-plex-mono',
        textSize: 'l',
        bold: true,
        italic: true,
        textColor: '#B3261E',
        align: 'center',
        noteSize: 'large',
      },
      DEFAULT_BOUNDS
    );

    const copyId = useNotesStore
      .getState()
      .duplicateNote(origId, DEFAULT_BOUNDS, 'Edited live text', '#4477AA');

    expect(copyId).toBeTruthy();
    const state = useNotesStore.getState();
    expect(state.notes).toHaveLength(2);
    expect(state.selectedNoteId).toBe(copyId);
    expect(state.editingNoteId).toBeNull();
    expect(state.recentColors[0]).toBe('#4477AA');

    const orig = state.notes.find((n) => n.id === origId)!;
    const copy = state.notes.find((n) => n.id === copyId)!;
    expect(orig.text).toBe('Edited live text');
    expect(copy.text).toBe('Edited live text');
    expect(copy.textColor).toBe('#4477AA');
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

  it('migrates missing or invalid runs to empty arrays and duplicates existing runs', () => {
    const legacyNotes = [
      {
        id: 'legacy-no-runs',
        text: 'Old note without runs',
        color: 'yellow',
        x: 0,
        y: 0,
        rotation: 0,
        zIndex: 1,
        createdAt: 1000,
      },
      {
        id: 'corrupt-runs',
        text: 'Hello world',
        color: 'pink',
        x: 1,
        y: 1,
        rotation: 0,
        zIndex: 2,
        createdAt: 2000,
        textColor: '#2B2118',
        runs: 'invalid-runs-value',
      },
    ];
    installMockStorage({
      [NOTES_STORAGE_KEY]: JSON.stringify(legacyNotes),
    });

    const loaded = loadNotesFromStorage();
    expect(loaded).toHaveLength(2);
    expect(loaded[0].runs).toEqual([]);
    expect(loaded[1].runs).toEqual([]);

    // Now test duplicating a note with coloured runs and enforcing the 280 plain-text limit
    const longPrefix = 'A'.repeat(275);
    const id = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    const longRuns = [{ start: 2, end: 8, color: '#B3261E' }];
    useNotesStore
      .getState()
      .finishEditing(id, `${longPrefix}1234567890`, '#2B2118', longRuns);

    const saved = useNotesStore.getState().notes.find((n) => n.id === id)!;
    expect(saved.text.length).toBe(MAX_NOTE_CHARS);
    expect(saved.runs).toEqual(longRuns);

    const copyId = useNotesStore
      .getState()
      .duplicateNote(id, DEFAULT_BOUNDS, saved.text, saved.textColor, saved.runs);
    const copy = useNotesStore.getState().notes.find((n) => n.id === copyId)!;
    expect(copy.runs).toEqual(longRuns);
    expect(copy.runs).not.toBe(saved.runs);
  });

  it('migrates missing or invalid blocks, copies blocks on duplicate, caps 12 lines, and toggles checks without selecting', () => {
    const legacy = [
      {
        id: 'legacy-no-blocks',
        text: 'Line 1\nLine 2',
        color: 'yellow',
        x: 0,
        y: 0,
        rotation: 0,
        zIndex: 1,
        createdAt: 1000,
      },
      {
        id: 'corrupt-blocks',
        text: 'A\nB',
        color: 'blue',
        x: 1,
        y: 0,
        rotation: 0,
        zIndex: 2,
        createdAt: 2000,
        blocks: [{ type: 'invalid', checked: true }, { type: 'bullet', checked: true }],
      },
    ];
    const storage = installMockStorage({
      [NOTES_STORAGE_KEY]: JSON.stringify(legacy),
    });

    const loaded = loadNotesFromStorage();
    expect(loaded[0].blocks).toEqual([
      { type: 'text', checked: false },
      { type: 'text', checked: false },
    ]);
    expect(loaded[1].blocks).toEqual([
      { type: 'text', checked: false },
      { type: 'bullet', checked: false },
    ]);

    // Populate store with a checklist note
    useNotesStore.setState({ notes: loaded, selectedNoteId: null, editingNoteId: null });
    const id = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    const blocks = [
      { type: 'check' as const, checked: false },
      { type: 'check' as const, checked: true },
    ];
    const fifteenLines = Array.from({ length: 15 }, (_, i) => `Row ${i + 1}`).join('\n');
    useNotesStore
      .getState()
      .finishEditing(id, fifteenLines, '#2B2118', [], blocks);

    const saved = useNotesStore.getState().notes.find((n) => n.id === id)!;
    expect(saved.text.split('\n')).toHaveLength(12);
    expect(saved.blocks).toHaveLength(12);

    // Clear selection and edit mode, then toggle line 0 on board
    useNotesStore.setState({ selectedNoteId: null, editingNoteId: null });
    const prevZ = saved.zIndex;
    useNotesStore.getState().toggleNoteCheck(id, 0);

    const stateAfter = useNotesStore.getState();
    const toggledNote = stateAfter.notes.find((n) => n.id === id)!;
    expect(toggledNote.blocks[0].checked).toBe(true);
    expect(toggledNote.zIndex).toBe(prevZ);
    expect(stateAfter.selectedNoteId).toBeNull();
    expect(stateAfter.editingNoteId).toBeNull();
    expect(storage.get(NOTES_STORAGE_KEY)).toContain('"checked":true');

    // Duplicate copies blocks deeply
    const copyId = useNotesStore
      .getState()
      .duplicateNote(
        id,
        DEFAULT_BOUNDS,
        toggledNote.text,
        toggledNote.textColor,
        toggledNote.runs,
        toggledNote.blocks
      );
    const copy = useNotesStore.getState().notes.find((n) => n.id === copyId)!;
    expect(copy.blocks).toEqual(toggledNote.blocks);
    expect(copy.blocks).not.toBe(toggledNote.blocks);
  });

  it('defaults NEW notes to Large and bold Caveat 700 while preserving existing saved notes untouched', () => {
    installMockStorage({
      [NOTES_STORAGE_KEY]: JSON.stringify([
        {
          id: 'existing-note-1',
          text: 'Saved earlier',
          color: 'yellow',
          x: 0,
          y: 0,
          rotation: 0,
          zIndex: 1,
          createdAt: 1000,
          textSize: 'auto',
          fontFamily: 'caveat',
          bold: false,
          italic: false,
          textColor: '#2B2118',
          align: 'left',
          noteSize: 'medium',
        },
        {
          id: 'legacy-note-2',
          text: 'Older note without formatting',
          color: 'pink',
          x: 2,
          y: 1,
          rotation: 0,
          zIndex: 2,
          createdAt: 1500,
        },
      ]),
    });

    const loaded = loadNotesFromStorage();
    expect(loaded[0]).toMatchObject({
      noteSize: 'medium',
      bold: false,
      textColor: '#2B2118',
      textSize: 'auto',
    });
    expect(loaded[1]).toMatchObject({
      noteSize: 'medium',
      bold: false,
      textColor: '#2B2118',
      textSize: 'auto',
    });

    // Newly created notes default to Large (3.2u) and bold Caveat (#2B2118)
    const newId = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    const created = useNotesStore.getState().notes.find((n) => n.id === newId)!;
    expect(created.noteSize).toBe('large');
    expect(created.bold).toBe(true);
    expect(created.fontFamily).toBe('caveat');
    expect(created.textColor).toBe('#2B2118');
    expect(created.textSize).toBe('auto');
  });
});
