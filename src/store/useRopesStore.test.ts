import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { NEW_NOTE_FORMAT, type StickyNote } from '../types/note';
import type { PinnedPhoto } from '../types/photo';
import { MAX_ROPES, ROPES_STORAGE_KEY, type Rope } from '../types/rope';
import { useBoardStore } from './useBoardStore';
import { NOTES_STORAGE_KEY, useNotesStore } from './useNotesStore';
import { PHOTOS_STORAGE_KEY } from '../types/photo';
import { usePhotosStore } from './usePhotosStore';
import {
  ensureRopesCascadeSubscription,
  loadRopesFromStorage,
  useRopesStore,
} from './useRopesStore';
import { computeNotePinAnchor, computePhotoPinAnchor } from '../utils/connectables';

function installMockLocalStorage(initial: Record<string, string> = {}): Record<string, string> {
  const store: Record<string, string> = { ...initial };
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        store[k] = String(v);
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    },
  };
  return store;
}

function makeNote(id: string, x: number, y: number, rotation = 0): StickyNote {
  return {
    id,
    text: `Note ${id}`,
    color: 'yellow',
    x,
    y,
    rotation,
    zIndex: 1,
    createdAt: 1000,
    ...NEW_NOTE_FORMAT,
    runs: [],
    blocks: [{ type: 'text', checked: false }],
  };
}

function makePhoto(id: string, x: number, y: number, rotation = 0): PinnedPhoto {
  return {
    id,
    imageId: `img-${id}`,
    caption: `Photo ${id}`,
    x,
    y,
    width: 3.2,
    aspect: 4 / 3,
    rotation,
    zIndex: 2,
    createdAt: 1001,
  };
}

describe('useRopesStore validation, rules, cascade, dangling & resize invariance', () => {
  beforeEach(() => {
    installMockLocalStorage();
    ensureRopesCascadeSubscription();
    useBoardStore.setState({ bounds: { ...DEFAULT_BOUNDS } });
    useNotesStore.setState({
      notes: [],
      metadataParsedOk: true,
      selectedNoteId: null,
      editingNoteId: null,
      draggingNoteId: null,
    });
    usePhotosStore.setState({
      photos: [],
      metadataParsedOk: true,
      selectedPhotoId: null,
      focusedPhotoId: null,
      draggingPhotoId: null,
      resizingPhotoId: null,
      editingCaptionPhotoId: null,
      confirmDeletePhotoId: null,
    });
    useRopesStore.setState({
      ropes: [],
      metadataParsedOk: true,
      ropeMode: false,
      pendingFrom: null,
      isRopeDragging: false,
      dragPreviewPoint: null,
      selectedRopeId: null,
      editingLabelRopeId: null,
      statusMessage: null,
    });
  });

  it('validates localStorage ropes per entry, keeping valid ropes and dropping invalid, self, or duplicate entries', () => {
    installMockLocalStorage({ [ROPES_STORAGE_KEY]: 'not valid json{{{' });
    const badJson = loadRopesFromStorage();
    expect(badJson.parsedOk).toBe(false);
    expect(badJson.ropes).toEqual([]);

    const mixed: unknown[] = [
      // Valid
      {
        id: 'r1',
        fromKind: 'note',
        fromId: 'n1',
        toKind: 'photo',
        toId: 'p1',
        color: 'red',
        thickness: 'medium',
        slack: 'slack',
        label: 'Clue link',
        createdAt: 1000,
      },
      // Duplicate reversed pair -> drop!
      {
        id: 'r-dup-rev',
        fromKind: 'photo',
        fromId: 'p1',
        toKind: 'note',
        toId: 'n1',
        color: 'blue',
        thickness: 'thin',
        slack: 'taut',
        label: 'Duplicate',
        createdAt: 1001,
      },
      // Self connection -> drop!
      {
        id: 'r-self',
        fromKind: 'note',
        fromId: 'n1',
        toKind: 'note',
        toId: 'n1',
        color: 'red',
        thickness: 'medium',
        slack: 'slack',
        label: '',
        createdAt: 1002,
      },
      // Invalid color enum -> drop!
      {
        id: 'r-bad-color',
        fromKind: 'note',
        fromId: 'n1',
        toKind: 'note',
        toId: 'n2',
        color: 'neon-pink',
        thickness: 'medium',
        slack: 'slack',
        label: '',
        createdAt: 1003,
      },
      // Valid second rope with overlong label clamped to 30 chars
      {
        id: 'r2',
        fromKind: 'note',
        fromId: 'n2',
        toKind: 'photo',
        toId: 'p1',
        color: 'white',
        thickness: 'thick',
        slack: 'taut',
        label: '123456789012345678901234567890-EXTRA',
        createdAt: 1004,
      },
    ];

    installMockLocalStorage({ [ROPES_STORAGE_KEY]: JSON.stringify(mixed) });
    const loaded = loadRopesFromStorage();
    expect(loaded.parsedOk).toBe(true);
    expect(loaded.ropes.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(loaded.ropes[1].label.length).toBe(30);
  });

  it('rejects self-connections, reverse/same duplicate pairs, and enforces the 150 rope cap', () => {
    const store = useRopesStore.getState();

    // Self-connection
    const selfId = store.createRope(
      { kind: 'note', id: 'n1' },
      { kind: 'note', id: 'n1' }
    );
    expect(selfId).toBeNull();
    expect(useRopesStore.getState().statusMessage).toBe(
      'Cannot connect an item to itself'
    );

    // Valid connection
    const okId = store.createRope(
      { kind: 'note', id: 'n1' },
      { kind: 'photo', id: 'p1' }
    );
    expect(okId).toBeTruthy();

    // Duplicate reverse connection
    const dupId = store.createRope(
      { kind: 'photo', id: 'p1' },
      { kind: 'note', id: 'n1' }
    );
    expect(dupId).toBeNull();
    expect(useRopesStore.getState().statusMessage).toBe('Already connected');

    // Fill up to MAX_ROPES (150)
    const seeded: Rope[] = [];
    for (let i = 0; i < MAX_ROPES; i++) {
      seeded.push({
        id: `bulk-${i}`,
        fromKind: 'note',
        fromId: `a-${i}`,
        toKind: 'note',
        toId: `b-${i}`,
        color: 'red',
        thickness: 'medium',
        slack: 'slack',
        label: '',
        createdAt: i + 1,
      });
    }
    useRopesStore.setState({ ropes: seeded, statusMessage: null });

    const overId = useRopesStore
      .getState()
      .createRope({ kind: 'note', id: 'extra-1' }, { kind: 'note', id: 'extra-2' });
    expect(overId).toBeNull();
    expect(useRopesStore.getState().statusMessage).toBe('Rope limit reached');
  });

  it('cascades deletion from notes & photos cleanly, clears pending/label edit state, and never copies ropes on duplicate', async () => {
    const n1 = makeNote('n1', -2, 0);
    const n2 = makeNote('n2', 2, 0);
    const p1 = makePhoto('p1', 0, 2);

    useNotesStore.setState({ notes: [n1, n2] });
    usePhotosStore.setState({ photos: [p1] });

    const rNoteNote = useRopesStore
      .getState()
      .createRope({ kind: 'note', id: 'n1' }, { kind: 'note', id: 'n2' })!;
    const rNotePhoto = useRopesStore
      .getState()
      .createRope({ kind: 'note', id: 'n2' }, { kind: 'photo', id: 'p1' })!;

    expect(useRopesStore.getState().ropes).toHaveLength(2);

    // Duplicating a connected note must NOT copy its ropes
    const copyNoteId = useNotesStore.getState().duplicateNote('n2', DEFAULT_BOUNDS);
    expect(copyNoteId).toBeTruthy();
    expect(useRopesStore.getState().ropes).toHaveLength(2);

    // Duplicating a connected photo must NOT copy its ropes
    const copyPhotoId = usePhotosStore.getState().duplicatePhoto('p1', DEFAULT_BOUNDS);
    expect(copyPhotoId).toBeTruthy();
    expect(useRopesStore.getState().ropes).toHaveLength(2);

    // Selecting/editing label of a rope + pendingFrom set to n1 -> deleting n1 clears them & removes rope
    useRopesStore.getState().setPendingFrom({ kind: 'note', id: 'n1' });
    useRopesStore.getState().selectRope(rNoteNote);
    useRopesStore.getState().startEditingRopeLabel(rNoteNote);

    useNotesStore.getState().deleteNote('n1');
    expect(useRopesStore.getState().ropes.map((r) => r.id)).toEqual([rNotePhoto]);
    expect(useRopesStore.getState().pendingFrom).toBeNull();
    expect(useRopesStore.getState().selectedRopeId).toBeNull();
    expect(useRopesStore.getState().editingLabelRopeId).toBeNull();

    // Calling ensureRopesCascadeSubscription repeatedly never creates duplicate handlers
    const unsubA = ensureRopesCascadeSubscription();
    const unsubB = ensureRopesCascadeSubscription();
    await usePhotosStore.getState().deletePhoto('p1');
    expect(useRopesStore.getState().ropes).toHaveLength(0);
    unsubA();
    unsubB();
  });

  it('runs dangling cleanup ONLY after notes and photos stores finished loading validly', () => {
    const n1 = makeNote('n1', -2, 0);
    const p1 = makePhoto('p1', 2, 0);
    const storage = installMockLocalStorage({
      [NOTES_STORAGE_KEY]: JSON.stringify([n1]),
      [PHOTOS_STORAGE_KEY]: JSON.stringify([p1]),
      [ROPES_STORAGE_KEY]: JSON.stringify([
        {
          id: 'r-ok',
          fromKind: 'note',
          fromId: 'n1',
          toKind: 'photo',
          toId: 'p1',
          color: 'red',
          thickness: 'medium',
          slack: 'slack',
          label: '',
          createdAt: 1,
        },
        {
          id: 'r-dangling',
          fromKind: 'note',
          fromId: 'n1',
          toKind: 'photo',
          toId: 'missing-photo',
          color: 'red',
          thickness: 'medium',
          slack: 'slack',
          label: '',
          createdAt: 2,
        },
      ]),
    });

    useRopesStore.getState().hydrateRopes();

    // Case 1: notes failed to load -> keep ALL ropes, remove 0
    expect(useRopesStore.getState().runStartupDanglingCleanup(false, true)).toBe(0);
    expect(useRopesStore.getState().ropes).toHaveLength(2);

    // Case 2: photos failed to load -> keep ALL ropes, remove 0
    expect(useRopesStore.getState().runStartupDanglingCleanup(true, false)).toBe(0);
    expect(useRopesStore.getState().ropes).toHaveLength(2);

    // Case 3: both stores finish hydrating cleanly -> now dangling cleanup removes r-dangling!
    useNotesStore.getState().hydrateNotes();
    usePhotosStore.setState({ photos: [p1], metadataParsedOk: true });
    const removed = useRopesStore
      .getState()
      .runStartupDanglingCleanup(
        useNotesStore.getState().metadataParsedOk,
        usePhotosStore.getState().metadataParsedOk
      );
    expect(removed).toBe(1);
    expect(useRopesStore.getState().ropes.map((r) => r.id)).toEqual(['r-ok']);
    expect(JSON.parse(storage[ROPES_STORAGE_KEY])).toHaveLength(1);
  });

  it('keeps rope item IDs and anchor world coordinates completely invariant across board edge resizes', () => {
    const n1 = makeNote('n1', -2.5, 1.2, 0.04);
    const p1 = makePhoto('p1', 3.0, -0.8, -0.03);
    useNotesStore.setState({ notes: [n1] });
    usePhotosStore.setState({ photos: [p1] });

    const ropeId = useRopesStore
      .getState()
      .createRope({ kind: 'note', id: 'n1' }, { kind: 'photo', id: 'p1' })!;

    const anchorNoteBefore = computeNotePinAnchor(n1, 0);
    const anchorPhotoBefore = computePhotoPinAnchor(p1, 1);

    // Resize every side outward and inward cleanly (bounds never move items)
    useBoardStore.getState().setDimensions(24, 14);
    useBoardStore.getState().setDimensions(12, 8);
    useBoardStore.getState().setDimensions(30, 20);

    const ropeAfter = useRopesStore.getState().ropes.find((r) => r.id === ropeId)!;
    expect(ropeAfter.fromKind).toBe('note');
    expect(ropeAfter.fromId).toBe('n1');
    expect(ropeAfter.toKind).toBe('photo');
    expect(ropeAfter.toId).toBe('p1');

    const noteAfter = useNotesStore.getState().notes.find((n) => n.id === 'n1')!;
    const photoAfter = usePhotosStore.getState().photos.find((p) => p.id === 'p1')!;
    const anchorNoteAfter = computeNotePinAnchor(noteAfter, 0);
    const anchorPhotoAfter = computePhotoPinAnchor(photoAfter, 1);

    expect(anchorNoteAfter.x).toBeCloseTo(anchorNoteBefore.x, 6);
    expect(anchorNoteAfter.y).toBeCloseTo(anchorNoteBefore.y, 6);
    expect(anchorPhotoAfter.x).toBeCloseTo(anchorPhotoBefore.x, 6);
    expect(anchorPhotoAfter.y).toBeCloseTo(anchorPhotoBefore.y, 6);
  });
});
